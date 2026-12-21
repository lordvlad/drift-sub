package com.github.lordvlad.drift;

import android.app.Activity;
import android.Manifest;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.GeolocationPermissions;
import android.widget.Toast;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.InputStream;

/**
 * Minimal WebView shell around the bundled web app (assets/).
 * The assets are served from a fake https origin instead of file:// so the page can use IndexedDB/localStorage,
 * read canvas pixels and fetch its own files like it does on the web.
 * The page sees window.AndroidBridge: isApp(), setKeepScreenOn(bool), vibrate(ms), openUrl(httpsUrl),
 * saveImage(base64Jpeg, name) -> Pictures/Drift. The WebView may ask for the approximate location (wind-driven sea state).
 * window.AndroidSync (SyncBridge.java) is the optional device sync folder (Storage Access Framework); the page uses it only when sync is switched on.
 */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.drift.local";
    /** Hide status and navigation bars (kids' games, drawing apps...). */
    private static final boolean IMMERSIVE = true;
    /** Touch-heavy apps (drawing, games): no long-press selection/haptics and no pinch-zoom of the page. */
    private static final boolean KIOSK_TOUCH = true;
    private WebView web;
    /** Device sync folder (window.AndroidSync); the page only touches it when the player turns sync on. */
    private SyncBridge sync;
    /** Longest wait for queued sync writes when the Activity pauses / stops (onPause blocks the next screen, so most of it is in onStop). */
    private static final long DRAIN_PAUSE_MS = 300, DRAIN_STOP_MS = 1200;
    /** Snapshot waiting for the storage permission (Android 8/9 only). */
    private byte[] pendingImage;
    private String pendingName;
    /** Geolocation request waiting for the location permission. */
    private GeolocationPermissions.Callback pendingGeoCb;
    private String pendingGeoOrigin;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        web = new WebView(this);
        web.setLayoutParams(new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.setBackgroundColor(android.graphics.Color.parseColor("#0a3a55"));
        if (KIOSK_TOUCH) {
            web.setLongClickable(false);
            web.setOnLongClickListener(new View.OnLongClickListener() {
                @Override public boolean onLongClick(View v) { return true; }
            });
            web.setHapticFeedbackEnabled(false);
        }
        setContentView(web);
        // Targeting API 35+ (required by Google Play) makes Android draw edge-to-edge: keep the page out from under the status/navigation
        // bars and the cutout. Not needed when the bars are hidden (IMMERSIVE): the page then fills the screen.
        if (!IMMERSIVE && Build.VERSION.SDK_INT >= 35 && getApplicationInfo().targetSdkVersion >= 35) {
            web.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
                @Override public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                    android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                    v.setPadding(i.left, i.top, i.right, i.bottom);
                    return WindowInsets.CONSUMED;
                }
            });
        }

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        if (KIOSK_TOUCH) { s.setSupportZoom(false); s.setBuiltInZoomControls(false); }
        s.setUserAgentString(s.getUserAgentString() + " driftApp/1.0");

        web.setWebChromeClient(new WebChromeClient() {
            /** Only the bundled page may ask, and only for the approximate location. */
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
                if (!("https://" + HOST).equals(origin)) { cb.invoke(origin, false, false); return; }
                if (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) { cb.invoke(origin, true, false); return; }
                pendingGeoCb = cb; pendingGeoOrigin = origin;
                requestPermissions(new String[] { Manifest.permission.ACCESS_COARSE_LOCATION }, 2);
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String path = u.getPath() == null || u.getPath().equals("/") ? "index.html" : u.getPath().substring(1);
                try {
                    InputStream in = getAssets().open(path);
                    return new WebResourceResponse(mime(path), isText(path) ? "utf-8" : null, in);
                } catch (IOException e) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new java.util.HashMap<String, String>(), null);
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return !HOST.equals(req.getUrl().getHost());  // never navigate away from the app
            }
        });

        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        sync = new SyncBridge(this, web);
        web.addJavascriptInterface(sync, "AndroidSync");
        web.loadUrl("https://" + HOST + "/index.html");
        if (IMMERSIVE) hideSystemBars();
    }

    private static boolean isText(String p) {
        return p.endsWith(".html") || p.endsWith(".svg") || p.endsWith(".js") || p.endsWith(".css") || p.endsWith(".json") || p.endsWith(".webmanifest");
    }

    private static String mime(String p) {
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".js")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".webmanifest")) return "application/manifest+json";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".mp3")) return "audio/mpeg";
        if (p.endsWith(".ogg")) return "audio/ogg";
        if (p.endsWith(".wav")) return "audio/wav";
        return "application/octet-stream";
    }

    @SuppressWarnings("deprecation")
    private void hideSystemBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && IMMERSIVE) hideSystemBars();
    }

    private void toast(final String text) {
        runOnUiThread(new Runnable() { @Override public void run() { Toast.makeText(MainActivity.this, text, Toast.LENGTH_SHORT).show(); } });
    }

    private static String safeName(String name) {
        String n = name == null ? "" : name.replaceAll("[^A-Za-z0-9._-]", "");
        return n.endsWith(".jpg") ? n : "drift.jpg";
    }

    /** Android 10+: MediaStore, no permission. Android 8/9: public Pictures dir, needs WRITE_EXTERNAL_STORAGE. */
    private void saveSnapshot(byte[] jpeg, String name) throws IOException {
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            v.put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg");
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Drift");
            v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
            if (uri == null) throw new IOException("MediaStore insert failed");
            try (OutputStream out = getContentResolver().openOutputStream(uri)) { out.write(jpeg); }
            v.clear();
            v.put(MediaStore.MediaColumns.IS_PENDING, 0);
            getContentResolver().update(uri, v, null, null);
        } else {
            @SuppressWarnings("deprecation")
            File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "Drift");
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("mkdir failed");
            File f = new File(dir, name);
            try (OutputStream out = new FileOutputStream(f)) { out.write(jpeg); }
            MediaScannerConnection.scanFile(this, new String[] { f.getPath() }, new String[] { "image/jpeg" }, null);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        boolean granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
        if (requestCode == 2) {
            if (pendingGeoCb != null) pendingGeoCb.invoke(pendingGeoOrigin, granted, false);
            pendingGeoCb = null; pendingGeoOrigin = null;
            return;
        }
        final byte[] jpeg = pendingImage; final String name = pendingName;
        pendingImage = null; pendingName = null;
        if (jpeg == null) return;
        if (!granted) { toast("Speichern nicht erlaubt"); return; }
        new Thread(new Runnable() { @Override public void run() {
            try { saveSnapshot(jpeg, name); toast("Bild gespeichert"); } catch (Exception e) { toast("Speichern fehlgeschlagen"); }
        } }).start();
    }

    private class Bridge {
        @JavascriptInterface
        public boolean isApp() { return true; }

        /** The page asks to keep the screen on while it is in the foreground (e.g. a running timer). */
        @JavascriptInterface
        public void setKeepScreenOn(final boolean on) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        @JavascriptInterface
        public void vibrate(long ms) {
            try {
                Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
                if (v == null || !v.hasVibrator()) return;
                if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
                else v.vibrate(ms);
            } catch (Exception ignored) {}
        }

        /** Saves a JPEG snapshot to Pictures/Drift. Returns false while waiting for the storage permission (Android 8/9). */
        @JavascriptInterface
        public boolean saveImage(String base64, String name) {
            byte[] jpeg = Base64.decode(base64, Base64.DEFAULT);
            String n = safeName(name);
            if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                pendingImage = jpeg; pendingName = n;
                runOnUiThread(new Runnable() { @Override public void run() {
                    requestPermissions(new String[] { Manifest.permission.WRITE_EXTERNAL_STORAGE }, 1);
                } });
                return false;
            }
            try { saveSnapshot(jpeg, n); toast("Bild gespeichert"); return true; }
            catch (Exception e) { toast("Speichern fehlgeschlagen"); return false; }
        }

        /**
         * Opens an https link of the bundled page (donation page, source repository, encyclopedia references such as Wikipedia/NOAA)
         * in the system browser. Only https is accepted; the WebView itself never navigates away from the app.
         */
        @JavascriptInterface
        public void openUrl(final String url) {
            if (url == null || !url.startsWith("https://") || Uri.parse(url).getHost() == null) return;
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored) {}
                }
            });
        }
    }

    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); }
    @Override protected void onPause() {
        super.onPause();
        if (web != null) web.onPause();
        if (sync != null) sync.drain(DRAIN_PAUSE_MS);
    }
    @Override protected void onStop() {
        super.onStop();
        if (sync != null) sync.drain(DRAIN_STOP_MS);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (sync != null && sync.onActivityResult(requestCode, resultCode, data)) return;
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void onDestroy() {
        if (sync != null) { sync.detach(); sync = null; }
        if (web != null) { web.destroy(); web = null; }
        super.onDestroy();
    }
}
