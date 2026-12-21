package com.github.lordvlad.drift;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.os.SystemClock;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;
import org.json.JSONObject;

/**
 * Device sync, Android side (docs/sync-design.md): the folder the player picked through the Storage Access Framework, exposed to the page as
 * window.AndroidSync (see src/sync/drivers/android.js, the only caller). Framework APIs only.
 *
 * Contract with the page:
 *  - Async calls take a request id first; the result arrives through window.__driftSync.done(id, code, payload) (evaluateJavascript on the UI
 *    thread). code is "" on success, else one of ENOENT EEXIST EACCES ENOSPC EUNAVAIL EIO and payload is a message; on success payload is a
 *    string (JSON, or "" / "1" / "0").
 *  - Large data moves as base64 in slices of at most MAX_SLICE raw bytes in BOTH directions through synchronous calls of the page's own loop
 *    (readChunk / writePush): the page yields to the event loop between slices, so neither thread freezes. Reads load the file into a native
 *    session first (readFile), writes collect into a native session first (writeBegin / writePush) and are committed by createFile / appendFile.
 *  - Every file operation runs on ONE static worker thread in call order: SAF calls can take seconds on cloud providers and must never run on
 *    the UI or the JavaBridge thread. Because the queue is shared and ordered, appendSync lands after every earlier async write of the page.
 *  - Nothing is ever rewritten: createFile opens a NEW document with "w" and writes it once (a provider that renames on collision, or returns
 *    null, is reported as EEXIST and the stray file is removed); appendFile / appendSync only open with "wa". Never "wt" / "rwt".
 *
 * Shutdown guarantee of appendSync: it returns true as soon as the bytes are queued; the worker is a non-daemon thread that is not tied to the
 * Activity, so a write that was queued completes even when the Activity pauses, stops or is destroyed (as long as the system keeps the process,
 * which it normally does for a recently used app; no wake lock is held). onPause / onStop of MainActivity additionally wait up to DRAIN_MS for the
 * queued writes (never for reads) so the common "write on the way to the background" case finishes while the process still has foreground priority.
 */
public final class SyncBridge {
    static final int PICK = 7301;
    /** raw bytes per base64 slice, both directions */
    private static final int MAX_SLICE = 256 * 1024;
    /** appendSync refuses larger payloads: it blocks a binder thread and is meant for the one small shutdown line */
    private static final int MAX_SYNC_B64 = 90000;
    private static final int MAX_SESSION = 48 * 1024 * 1024;
    /** how long a "missing" lookup trusts the last listing of a folder (a create loop must not rescan a big folder per file) */
    private static final long TRUST_MS = 2000;
    private static final long SESSION_TTL_MS = 10 * 60 * 1000;
    private static final String PREFS = "drift-sync", KEY = "tree";
    private static final String DIR_MIME = DocumentsContract.Document.MIME_TYPE_DIR;
    private static final String FILE_MIME = "application/octet-stream";
    private static final Pattern PATH_RE = Pattern.compile("^(?:chunks/)?[A-Za-z0-9][A-Za-z0-9._-]*$");
    private static final String[] COLS = {
        DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE,
        DocumentsContract.Document.COLUMN_SIZE, DocumentsContract.Document.COLUMN_LAST_MODIFIED };

    /** the single worker, static so an Activity that is recreated keeps the order of the writes of its predecessor */
    private static final ExecutorService IO = Executors.newSingleThreadExecutor(new ThreadFactory() {
        @Override public Thread newThread(Runnable r) { Thread t = new Thread(r, "drift-sync-io"); t.setDaemon(false); return t; }
    });
    private static final Object PENDING_LOCK = new Object();
    private static int pendingWrites;
    private static volatile int failedWrites;
    private static volatile String lastError = "";

    private final Activity activity;
    private volatile WebView web;
    private final ContentResolver cr;
    private final SharedPreferences prefs;
    private final AtomicInteger ids = new AtomicInteger(1);
    private final ConcurrentHashMap<Integer, Session> reads = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<Integer, Session> writes = new ConcurrentHashMap<>();
    private volatile int pickReq = -1;
    private volatile boolean pickReconnect;

    // worker thread only
    private String treeStr;
    private Uri tree;
    private String rootId;
    private Dir root, chunks;

    public SyncBridge(Activity activity, WebView web) {
        this.activity = activity; this.web = web;
        this.cr = activity.getContentResolver();
        this.prefs = activity.getSharedPreferences(PREFS, Activity.MODE_PRIVATE);
    }

    /** the Activity is going away: results are dropped, queued writes still complete */
    public void detach() { web = null; }

    /** waits for the queued writes (UI thread, from onPause / onStop) */
    public void drain(long ms) {
        long end = SystemClock.elapsedRealtime() + ms;
        synchronized (PENDING_LOCK) {
            try {
                while (pendingWrites > 0) {
                    long left = end - SystemClock.elapsedRealtime();
                    if (left <= 0) break;
                    PENDING_LOCK.wait(left);
                }
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        }
    }

    /** MainActivity.onActivityResult: true when the request was ours */
    public boolean onActivityResult(int code, int result, Intent data) {
        if (code != PICK) return false;
        final int req = pickReq; final boolean reconnect = pickReconnect;
        pickReq = -1;
        final Uri uri = result == Activity.RESULT_OK && data != null ? data.getData() : null;
        if (uri == null) { if (req >= 0) reply(req, "", ""); return true; }
        final String old = prefs.getString(KEY, null);
        if (reconnect && old != null && !uri.equals(Uri.parse(old))) {
            // another folder than the remembered one: reconnect is "grant it again", not "switch"; the player can switch with a normal pick
            if (req >= 0) reply(req, "", "");
            return true;
        }
        try {
            cr.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (Exception e) {
            if (req >= 0) { SyncError se = map(e); reply(req, se.code, se.getMessage()); }
            return true;
        }
        // a stale grant of the previous folder would only eat into the system's per-app limit (128 before Android 11, 512 after)
        if (old != null && !old.equals(uri.toString())) {
            try { cr.releasePersistableUriPermission(Uri.parse(old), Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION); } catch (Exception ignored) {}
        }
        prefs.edit().putString(KEY, uri.toString()).apply();
        if (req >= 0) async(req, false, new FreeJob() { @Override public String run() { return info(uri); } });
        return true;
    }

    // ---- JavaScript interface -----------------------------------------------------------------------------------------------------------

    /** 1 = this API; the page treats a missing method as "old APK, sync not supported" */
    @JavascriptInterface
    public int version() { return 1; }

    /** Opens the system folder picker. Payload: {"name"} or "" when cancelled. reconnect: ask again for the remembered folder (same folder only). */
    @JavascriptInterface
    public void pickFolder(final int req, final boolean reconnect) {
        if (pickReq >= 0) { reply(req, "EIO", "picker busy"); return; }
        pickReq = req; pickReconnect = reconnect;
        activity.runOnUiThread(new Runnable() { @Override public void run() {
            try {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
                String old = prefs.getString(KEY, null);
                if (reconnect && old != null) {
                    Uri t = Uri.parse(old);
                    i.putExtra(DocumentsContract.EXTRA_INITIAL_URI, DocumentsContract.buildDocumentUriUsingTree(t, DocumentsContract.getTreeDocumentId(t)));
                }
                activity.startActivityForResult(i, PICK);
            } catch (Exception e) {
                int r = pickReq; pickReq = -1;
                if (r >= 0) reply(r, "EIO", "no folder picker available");
            }
        } });
    }

    /** The remembered folder when its read+write grant is still persisted. Payload: {"name"} or "". */
    @JavascriptInterface
    public void restoreFolder(int req) {
        async(req, false, new FreeJob() { @Override public String run() {
            String s = prefs.getString(KEY, null);
            if (s == null || !granted(Uri.parse(s))) return "";
            return info(Uri.parse(s));
        } });
    }

    /** true while the remembered folder's grant is persisted (cheap, no provider access) */
    @JavascriptInterface
    public boolean folderGranted() {
        String s = prefs.getString(KEY, null);
        return s != null && granted(Uri.parse(s));
    }

    /** Forgets the folder and releases its grant. Queued writes before it still run first. */
    @JavascriptInterface
    public void forgetFolder(int req) {
        async(req, false, new FreeJob() { @Override public String run() {
            String s = prefs.getString(KEY, null);
            prefs.edit().remove(KEY).apply();
            if (s != null) {
                try { cr.releasePersistableUriPermission(Uri.parse(s), Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION); } catch (Exception ignored) {}
            }
            return "";
        } });
    }

    /** One level of FILES. dir "" or "chunks". Payload: JSON [[name, size, lastModified], ...]; [] for a missing chunks dir. */
    @JavascriptInterface
    public void list(int req, final String dir) {
        async(req, false, new Job() { @Override public String run() throws IOException {
            bind();
            long t0 = SystemClock.elapsedRealtime();
            Dir d;
            if ("chunks".equals(dir)) {
                scan(root());
                d = chunks(false);
                if (d == null) return "[]";
            } else if ("".equals(dir)) d = root();
            else throw new SyncError("EIO", "bad dir: " + dir, null);
            if (d.scanned < t0) scan(d);
            StringBuilder sb = new StringBuilder("[");
            boolean first = true;
            for (Map.Entry<String, Entry> e : d.files.entrySet()) {
                if (!first) sb.append(',');
                first = false;
                sb.append('[').append(quote(e.getKey())).append(',').append(e.getValue().size).append(',').append(e.getValue().mtime).append(']');
            }
            return sb.append(']').toString();
        } });
    }

    /** Loads a whole file into a read session. Payload: {"s": session, "n": length}; pull with readChunk, end with readDone. */
    @JavascriptInterface
    public void readFile(int req, final String path) {
        async(req, false, new Job() { @Override public String run() throws IOException { return openRead(path, 0, Long.MAX_VALUE); } });
    }

    /** Like readFile for bytes [a, b) (shorter at the end of the file). */
    @JavascriptInterface
    public void readRange(int req, final String path, final long a, final long b) {
        async(req, false, new Job() { @Override public String run() throws IOException { return openRead(path, Math.max(0, a), b); } });
    }

    /** base64 of [off, off + len) of a read session (len is clamped to MAX_SLICE); null when the session is unknown */
    @JavascriptInterface
    public String readChunk(int session, int off, int len) {
        Session s = reads.get(session);
        if (s == null || off < 0 || off > s.len()) return null;
        int n = Math.max(0, Math.min(Math.min(len, MAX_SLICE), s.len() - off));
        return Base64.encodeToString(s.data(), off, n, Base64.NO_WRAP);
    }

    @JavascriptInterface
    public void readDone(int session) { reads.remove(session); }

    /** Starts a write session (returns its id). */
    @JavascriptInterface
    public int writeBegin() {
        purge();
        int id = ids.getAndIncrement();
        writes.put(id, new Session());
        return id;
    }

    /** Adds a base64 slice to a write session; false when the session is unknown, the slice is not base64 or the session got too big. */
    @JavascriptInterface
    public boolean writePush(int session, String b64) {
        Session s = writes.get(session);
        if (s == null || b64 == null) return false;
        try {
            byte[] raw = Base64.decode(b64, Base64.DEFAULT);
            if ((long) s.len() + raw.length > MAX_SESSION) { writes.remove(session); return false; }
            s.write(raw, 0, raw.length);
            return true;
        } catch (IllegalArgumentException e) { return false; }
    }

    @JavascriptInterface
    public void writeAbort(int session) { writes.remove(session); }

    /** Writes the session as a NEW file once ("w"); EEXIST when it exists. */
    @JavascriptInterface
    public void createFile(int req, final String path, int session) {
        final Session s = writes.remove(session);
        if (s == null) { reply(req, "EIO", "unknown write session"); return; }
        async(req, true, new Job() { @Override public String run() throws IOException { create(path, s.data(), s.len()); return ""; } });
    }

    /** Appends the session to the file ("wa"), creating it when missing. */
    @JavascriptInterface
    public void appendFile(int req, final String path, int session) {
        final Session s = writes.remove(session);
        if (s == null) { reply(req, "EIO", "unknown write session"); return; }
        async(req, true, new Job() { @Override public String run() throws IOException { append(path, s.data(), s.len()); return ""; } });
    }

    /** Payload "1" / "0". */
    @JavascriptInterface
    public void exists(int req, final String path) {
        async(req, false, new Job() { @Override public String run() throws IOException { return exists(path) ? "1" : "0"; } });
    }

    /** No error when the file is already gone. */
    @JavascriptInterface
    public void deleteFile(int req, final String path) {
        async(req, true, new Job() { @Override public String run() throws IOException { remove(path); return ""; } });
    }

    /**
     * ONE synchronous call: base64 (at most ~64 KB raw) appended to `path` ("wa") by the worker, in order after everything queued before.
     * Returns true as soon as the bytes are queued, false when it cannot be queued (bad path, too big, bad base64, no folder).
     * A failure of the later write is only visible through queueState().
     */
    @JavascriptInterface
    public boolean appendSync(final String path, String b64) {
        if (path == null || b64 == null || b64.length() > MAX_SYNC_B64 || !PATH_RE.matcher(path).matches() || prefs.getString(KEY, null) == null) return false;
        final byte[] raw;
        try { raw = Base64.decode(b64, Base64.DEFAULT); } catch (IllegalArgumentException e) { return false; }
        queueWrite(new Runnable() { @Override public void run() {
            try { bind(); append(path, raw, raw.length); }
            catch (Throwable e) { SyncError se = map(e); failedWrites++; lastError = se.code + ": " + se.getMessage(); }
        } });
        return true;
    }

    /** {"pending": queued writes, "failed": appendSync writes that failed since start, "error": last such error} */
    @JavascriptInterface
    public String queueState() {
        int p; synchronized (PENDING_LOCK) { p = pendingWrites; }
        return "{\"pending\":" + p + ",\"failed\":" + failedWrites + ",\"error\":" + quote(lastError) + "}";
    }

    // ---- plumbing -----------------------------------------------------------------------------------------------------------------------

    private interface Job { String run() throws IOException; }
    /** a job that works without a remembered folder (restore, forget, the answer to a pick) */
    private interface FreeJob extends Job {}

    /** a driver error: code is one of ENOENT EEXIST EACCES ENOSPC EUNAVAIL EIO */
    private static final class SyncError extends IOException {
        final String code;
        SyncError(String code, String message, Throwable cause) { super(message, cause); this.code = code; }
    }

    private static final class Entry {
        final String id; final long size, mtime;
        Entry(String id, long size, long mtime) { this.id = id; this.size = size; this.mtime = mtime; }
    }

    /** a folder and what its last listing said */
    private static final class Dir {
        final String id;
        HashMap<String, Entry> files = new HashMap<>();
        HashMap<String, String> subdirs = new HashMap<>();
        long scanned;
        Dir(String id) { this.id = id; }
    }

    private static final class Session extends ByteArrayOutputStream {
        final long t = SystemClock.elapsedRealtime();
        Session() { super(1024); }
        byte[] data() { return buf; }
        int len() { return count; }
    }

    private void queueWrite(final Runnable r) {
        synchronized (PENDING_LOCK) { pendingWrites++; }
        IO.execute(new Runnable() { @Override public void run() {
            try { r.run(); }
            finally { synchronized (PENDING_LOCK) { pendingWrites--; PENDING_LOCK.notifyAll(); } }
        } });
    }

    private void async(final int req, boolean write, final Job job) {
        Runnable r = new Runnable() { @Override public void run() {
            String code = "", out;
            try { if (!(job instanceof FreeJob)) bind(); out = job.run(); }
            catch (Throwable e) { SyncError se = map(e); code = se.code; out = se.getMessage(); }
            reply(req, code, out);
        } };
        if (write) queueWrite(r); else IO.execute(r);
    }

    /** the remembered folder of this call (EUNAVAIL when none); resets the caches when it changed */
    private void bind() throws IOException {
        String s = prefs.getString(KEY, null);
        if (s == null) throw new SyncError("EUNAVAIL", "no folder chosen", null);
        if (!s.equals(treeStr)) {
            tree = Uri.parse(s); treeStr = s; rootId = DocumentsContract.getTreeDocumentId(tree); root = null; chunks = null;
        }
    }

    private void reply(int req, String code, String payload) {
        final String js = "window.__driftSync&&window.__driftSync.done(" + req + "," + quote(code) + "," + quote(payload) + ")";
        activity.runOnUiThread(new Runnable() { @Override public void run() {
            WebView w = web;
            if (w != null) w.evaluateJavascript(js, null);
        } });
    }

    /** a JS string literal (JSON, plus the two line separators older JS engines reject inside literals) */
    private static String quote(String s) {
        return JSONObject.quote(s == null ? "" : s).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
    }

    private void purge() {
        long now = SystemClock.elapsedRealtime();
        for (Map.Entry<Integer, Session> e : reads.entrySet()) if (now - e.getValue().t > SESSION_TTL_MS) reads.remove(e.getKey());
        for (Map.Entry<Integer, Session> e : writes.entrySet()) if (now - e.getValue().t > SESSION_TTL_MS) writes.remove(e.getKey());
    }

    private boolean granted(Uri t) {
        for (UriPermission p : cr.getPersistedUriPermissions()) {
            if (p.getUri().equals(t) && p.isReadPermission() && p.isWritePermission()) return true;
        }
        return false;
    }

    private String info(Uri t) {
        String name = null;
        try (Cursor c = cr.query(DocumentsContract.buildDocumentUriUsingTree(t, DocumentsContract.getTreeDocumentId(t)),
                new String[] { DocumentsContract.Document.COLUMN_DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) name = c.getString(0);
        } catch (Exception ignored) {}
        if (name == null) {
            // the folder cannot be queried right now (offline provider ...): still hand the grant back, the later calls report EUNAVAIL
            String id = DocumentsContract.getTreeDocumentId(t);
            name = id.substring(id.lastIndexOf('/') + 1);
            int colon = name.lastIndexOf(':');
            if (colon >= 0 && colon < name.length() - 1) name = name.substring(colon + 1);
        }
        return "{\"name\":" + quote(name) + "}";
    }

    /** Throwable -> driver error code */
    private SyncError map(Throwable e) {
        if (e instanceof SyncError) return (SyncError) e;
        String m = null;
        for (Throwable t = e; t != null; t = t.getCause()) {
            String tm = String.valueOf(t.getMessage());
            if (tm.contains("ENOSPC") || tm.matches("(?is).*(no space|quota|disk full).*")) return new SyncError("ENOSPC", tm, e);
            if (m == null && t.getMessage() != null) m = t.getMessage();
        }
        if (m == null) m = e.getClass().getSimpleName();
        if (e instanceof SecurityException) return new SyncError("EACCES", m, e);
        if (e instanceof FileNotFoundException) return new SyncError(rootReachable() ? "ENOENT" : "EUNAVAIL", m, e);
        // a provider that went away: dead binder, unknown authority / URI, IllegalState from a closed provider
        if (e instanceof android.os.RemoteException || e instanceof IllegalArgumentException || e instanceof IllegalStateException) return new SyncError("EUNAVAIL", m, e);
        return new SyncError("EIO", m, e);
    }

    private boolean rootReachable() {
        try {
            Uri t = Uri.parse(prefs.getString(KEY, ""));
            try (Cursor c = cr.query(DocumentsContract.buildDocumentUriUsingTree(t, DocumentsContract.getTreeDocumentId(t)),
                    new String[] { DocumentsContract.Document.COLUMN_DOCUMENT_ID }, null, null, null)) {
                return c != null && c.getCount() > 0;
            }
        } catch (Exception e) { return false; }
    }

    // ---- folder model (worker thread only) ----------------------------------------------------------------------------------------------

    private Uri docUri(String id) { return DocumentsContract.buildDocumentUriUsingTree(tree, id); }

    /** one query for the whole folder */
    private void scan(Dir d) throws IOException {
        HashMap<String, Entry> files = new HashMap<>();
        HashMap<String, String> subs = new HashMap<>();
        try (Cursor c = cr.query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, d.id), COLS, null, null, null)) {
            if (c == null) throw new SyncError("EUNAVAIL", "folder not reachable", null);
            while (c.moveToNext()) {
                String id = c.getString(0), name = c.getString(1);
                if (id == null || name == null) continue;
                if (DIR_MIME.equals(c.getString(2))) subs.put(name, id);
                else files.put(name, new Entry(id, c.isNull(3) ? 0 : c.getLong(3), c.isNull(4) ? 0 : c.getLong(4)));
            }
        }
        d.files = files; d.subdirs = subs; d.scanned = SystemClock.elapsedRealtime();
    }

    private Dir root() throws IOException {
        if (root == null) root = new Dir(rootId);
        if (root.scanned == 0) scan(root);
        return root;
    }

    /** the chunks folder; created on demand (lazily: a folder that never receives a chunk never gets one) */
    private Dir chunks(boolean create) throws IOException {
        Dir r = root();
        String id = r.subdirs.get("chunks");
        if (id == null && SystemClock.elapsedRealtime() - r.scanned > TRUST_MS) { scan(r); id = r.subdirs.get("chunks"); }
        if (id == null) {
            if (!create) return null;
            createDoc(r, "chunks", DIR_MIME, true);
            id = r.subdirs.get("chunks");
            if (id == null) throw new SyncError("EIO", "cannot create the chunks folder", null);
        }
        if (chunks == null || !chunks.id.equals(id)) chunks = new Dir(id);
        if (chunks.scanned == 0) scan(chunks);
        return chunks;
    }

    private static String dirOf(String path) { return path.startsWith("chunks/") ? "chunks" : ""; }
    private static String nameOf(String path) { return path.substring(path.lastIndexOf('/') + 1); }

    private static void check(String path) throws IOException {
        if (path == null || !PATH_RE.matcher(path).matches()) throw new SyncError("EIO", "bad path: " + path, null);
    }

    private Dir dirFor(String path, boolean create) throws IOException {
        return "chunks".equals(dirOf(path)) ? chunks(create) : root();
    }

    /** the cached entry, rescanning once when the name is unknown and the listing is not fresh */
    private Entry lookup(Dir d, String name) throws IOException {
        Entry e = d.files.get(name);
        if (e == null && SystemClock.elapsedRealtime() - d.scanned > TRUST_MS) { scan(d); e = d.files.get(name); }
        return e;
    }

    private boolean docExists(String id) {
        try (Cursor c = cr.query(docUri(id), new String[] { DocumentsContract.Document.COLUMN_DOCUMENT_ID }, null, null, null)) {
            return c != null && c.getCount() > 0;
        } catch (Exception e) { return false; }
    }

    /**
     * The MIME type a provider derives the display name from: with octet-stream a provider appends ".bin" to a name whose extension it maps to
     * another type ("head-a.json" would become "head-a.json.bin"), so the type follows the extension (the same table the provider uses).
     */
    private static String mimeOf(String name) {
        int dot = name.lastIndexOf('.');
        String m = dot < 0 ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(dot + 1).toLowerCase(java.util.Locale.ROOT));
        return m == null ? FILE_MIME : m;
    }

    /** Creates a document; handles the two provider quirks: null on collision, silent rename ("name (1)", ".bin" ...). Updates the folder cache. */
    private void createDoc(Dir d, String name, String mime, boolean isDir) throws IOException {
        Uri u = DocumentsContract.createDocument(cr, docUri(d.id), mime, name);
        if (u == null) {
            scan(d);
            if (d.files.containsKey(name) || d.subdirs.containsKey(name)) throw new SyncError("EEXIST", "exists: " + name, null);
            throw new SyncError("EIO", "the provider refused to create " + name, null);
        }
        String actual = null;
        try (Cursor c = cr.query(u, new String[] { DocumentsContract.Document.COLUMN_DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) actual = c.getString(0);
        } catch (Exception ignored) {}
        if (actual != null && !actual.equals(name)) {
            try { DocumentsContract.deleteDocument(cr, u); } catch (Exception ignored) {}
            scan(d);
            if (d.files.containsKey(name) || d.subdirs.containsKey(name)) throw new SyncError("EEXIST", "exists: " + name, null);
            throw new SyncError("EIO", "the provider renamed " + name + " to " + actual, null);
        }
        String id = DocumentsContract.getDocumentId(u);
        if (isDir) d.subdirs.put(name, id); else d.files.put(name, new Entry(id, 0, 0));
    }

    private void create(String path, byte[] data, int len) throws IOException {
        check(path);
        Dir d = dirFor(path, true);
        String name = nameOf(path);
        Entry e = lookup(d, name);
        if (e != null) {
            if (docExists(e.id)) throw new SyncError("EEXIST", "exists: " + path, null);
            d.files.remove(name);
        }
        createDoc(d, name, mimeOf(name), false);
        Entry made = d.files.get(name);
        try { writeAll(docUri(made.id), "w", data, len); }
        catch (Throwable t) {
            // a half-written NEW file would block the retry with EEXIST: it is ours, remove it
            try { DocumentsContract.deleteDocument(cr, docUri(made.id)); } catch (Exception ignored) {}
            d.files.remove(name);
            throw t instanceof IOException ? (IOException) t : map(t);
        }
        d.files.put(name, new Entry(made.id, len, 0));
    }

    private void append(String path, byte[] data, int len) throws IOException {
        check(path);
        Dir d = dirFor(path, true);
        String name = nameOf(path);
        Entry e = lookup(d, name);
        boolean fresh = false;
        for (int attempt = 0; ; attempt++) {
            if (e == null) { createDoc(d, name, mimeOf(name), false); e = d.files.get(name); fresh = true; }
            try { writeAll(docUri(e.id), "wa", data, len); return; }
            catch (FileNotFoundException f) {
                // a provider that does not know "wa" says so this way too
                if (String.valueOf(f.getMessage()).matches("(?is).*\\bmode\\b.*")) throw new SyncError("EIO", "append mode not supported: " + f.getMessage(), f);
                // otherwise the cached document is gone (the sync tool removed it): forget it and create the file again, once
                if (fresh || attempt > 0) throw f;
                d.files.remove(name); scan(d); e = d.files.get(name);
            }
        }
    }

    /** one open, sequential writes in slices, flush, close (the close is where cloud providers report their errors) */
    private void writeAll(Uri u, String mode, byte[] data, int len) throws IOException {
        OutputStream o;
        try { o = cr.openOutputStream(u, mode); }
        catch (IllegalArgumentException | UnsupportedOperationException ex) {
            // do not emulate append by rewriting: the engine's connect-time probe falls back to one file per flush on EIO
            throw new SyncError("EIO", "mode " + mode + " not supported by this provider", ex);
        }
        if (o == null) throw new SyncError("EIO", "the provider returned no stream", null);
        try (OutputStream out = o) {
            for (int off = 0; off < len; off += MAX_SLICE) out.write(data, off, Math.min(MAX_SLICE, len - off));
            out.flush();
        }
    }

    /** loads [a, b) into a read session */
    private String openRead(String path, long a, long b) throws IOException {
        check(path);
        Dir d = dirFor(path, false);
        Entry e = d == null ? null : lookup(d, nameOf(path));
        if (e == null) throw new SyncError("ENOENT", "not found: " + path, null);
        for (int attempt = 0; ; attempt++) {
            try {
                Session s = new Session();
                try (InputStream in = cr.openInputStream(docUri(e.id))) {
                    if (in == null) throw new SyncError("EIO", "the provider returned no stream", null);
                    long skip = a;
                    while (skip > 0) {
                        long k = in.skip(skip);
                        if (k <= 0) { if (in.read() < 0) break; k = 1; }
                        skip -= k;
                    }
                    if (skip <= 0) {
                        long want = b == Long.MAX_VALUE ? Long.MAX_VALUE : Math.max(0, b - a);
                        byte[] buf = new byte[64 * 1024];
                        while (want > 0) {
                            int n = in.read(buf, 0, (int) Math.min(buf.length, want));
                            if (n < 0) break;
                            s.write(buf, 0, n);
                            want -= n;
                            if (s.len() > MAX_SESSION) throw new SyncError("EIO", "file too large: " + path, null);
                        }
                    }
                }
                purge();
                int id = ids.getAndIncrement();
                reads.put(id, s);
                return "{\"s\":" + id + ",\"n\":" + s.len() + "}";
            } catch (FileNotFoundException f) {
                // the cached document vanished: rescan once, then it is really missing
                if (attempt > 0) throw f;
                d.files.remove(nameOf(path)); scan(d);
                e = d.files.get(nameOf(path));
                if (e == null) throw new SyncError("ENOENT", "not found: " + path, null);
            }
        }
    }

    private boolean exists(String path) throws IOException {
        check(path);
        Dir d = dirFor(path, false);
        if (d == null) return false;
        String name = nameOf(path);
        Entry e = lookup(d, name);
        if (e == null) return false;
        if (docExists(e.id)) return true;
        d.files.remove(name);
        return false;
    }

    private void remove(String path) throws IOException {
        check(path);
        Dir d = dirFor(path, false);
        if (d == null) return;
        String name = nameOf(path);
        Entry e = lookup(d, name);
        if (e == null) return;
        d.files.remove(name);
        try {
            if (!DocumentsContract.deleteDocument(cr, docUri(e.id)) && docExists(e.id)) throw new SyncError("EIO", "could not delete " + path, null);
        } catch (FileNotFoundException ignored) {}
    }
}
