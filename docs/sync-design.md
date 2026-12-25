# Device sync: design and what was built

Status: **implemented** (src/sync/, src/features/sync*.js*, android/.../SyncBridge.java). Decisions from the discussion are marked **(decided)**; the section "As built" at the end records where the implementation settled differently or more precisely than the draft. Multiplayer is described in `docs/multiplayer-plan.md`.

## Goal

Everything the player owns stays in sync between their devices, optionally. No concurrent play. No backend of ours.

## Decisions

| Topic | Decision |
|---|---|
| Scope | Everything: wallet, fleet and gear, encyclopedia progress, logbook and records, commissions state, buoys, the kept world seed, **albums, gallery, discovered map tiles**, settings that matter **(decided)** |
| Platforms | Android first, web / desktop and later Steam where the folder picker allows **(decided)** |
| Not Play Games Services | Saved Games is capped at about 3 MB, albums do not fit **(decided)** |
| Storage | A **folder the player chooses**, synced by any tool of their choice (Syncthing, Dropbox / Drive / OneDrive / Nextcloud apps, FolderSync ...). No accounts, no OAuth in the game **(decided)** |
| Android access | Storage Access Framework (`ACTION_OPEN_DOCUMENT_TREE`, persistable URI permission) behind a small native bridge in the WebView shell, framework APIs only. Cloud apps that expose a DocumentsProvider can be picked directly in the picker |
| Web / desktop | File System Access API (`showDirectoryPicker`) in Chrome / Edge; Firefox / Safari fall back to export / import of a zip |
| Concurrency | No concurrent games. A split brain (both devices changed since the last common state) shows a **pick one** dialog **(decided)** |
| Fallback | Android Auto Backup restores local storage on a new phone with no code (check that the manifest allows it and the WebView data is included) |

## What is stored where today (source of truth for the sync allow list)

- `localStorage`: `drift-*` keys (wallet, fleet via `store`, bestiary / encyclopedia progress, logbook, commissions, settings, `drift-seed`, `drift-beacons-<seed>`, `drift-regions-<seed>`, `drift-currents-<seed>`, `drift-resume-<seed>` (where the sub was left: written coarsely, its frequent device-local twin `drift-pos-<seed>` is not synced), `drift-autopilot` (the autopilot's underway / arrived record with its route: written coarsely, its 5 s twin `drift-autopilot-live` is not synced; the larger `wall` wins a pull), `drift-nav-*`, `drift-gallery`, `drift-enc-hints` ...). Inventory them with a grep of `localStorage` before building; keep an explicit allow list (device-local things such as `drift-lang`, `drift-debug*`, `drift-nav-size`, fullscreen hints stay local).
- IndexedDB: `drift-album` (src/album.js: records + image blobs), `drift-gallery` (`frames`), `drift-seamap` (`tiles`, per seed), pursuit and canyon records DBs (hidden games: synced as data, never named in UI).

## Folder layout: append-only segments (decided after discussion)

Rewriting one state file in place is the risky part: providers may truncate then write, and an app that is backgrounded mid-write leaves a corrupt state. Instead nothing is ever rewritten; every flush creates **new, immutable files**, and readers rebuild the state by replay. Sync tools do not lock and may create "conflicted copy" files, so no file is ever written by two devices.

```
DriftSync/
  snap-<device>-<seq>.json        # full small state at a point in the log (compaction output), immutable
  log-<device>-<session>.jsonl    # appended one line per flush: { seq, base, t, ops: [ {k, v} | {del: k} | {album:+id, chunk} | {frame:+id, chunk} | {tiles: chunk} ], sum }; one file per app session, sealed when the session ends
  chunks/<hash>.bin               # immutable content-addressed chunks: album / gallery images, map tile bundles
  head-<device>.json              # tiny commit pointer: { seq, snap, t, summary } (the only file a device rewrites, and it is safe to lose: see below)
```

- **Line = one flush, file = one session.** Appending a line to a JSONL file is the primary write (a new file per app session, so a sealed file is never appended to again and an old session's file can't be hurt by a provider that mishandles append). A flush writes the changed keys of the allow list (last value per key since the previous flush), new album / gallery records (referencing their chunk hashes), and map tile deltas. `seq` increases by one per device; `sum` is a checksum over the file so a half-written file is detected and ignored (readers drop a torn last line and stop at the first bad or missing seq, so a cut-off append costs at most that one line).
- **Heavy data first.** Chunks are uploaded as they are created; a segment only references chunks that already exist, so a cut-off push never leaves a reference to nothing.
- **Shutdown write is one appended line**, not a rewrite. Earlier lines can't be damaged by a cut-off append. Open the file in append mode (`"wa"` through the Android bridge: it is a documented `ContentResolver` mode that maps to `MODE_APPEND`; `keepExistingData` + seek to the end with File System Access, which commits atomically); verify once at connect time that the chosen provider really appends (write a probe file, append, read back): the framework docs define the modes, but a DocumentsProvider receives the mode string and implements it itself, so third-party behaviour is the one thing the docs cannot tell us; if it truncates or ignores append, fall back to one small new file per flush (`log-<device>-<session>-<n>.jsonl` with a single line).
- **Never rewrite a file in place.** Since Android 10 mode `"w"` no longer truncates (a shorter rewrite leaves the old tail behind, corrupting JSON), and `"wt"` is not an accepted mode for every provider (some throw `Unsupported mode: wt`). New files are created with `"w"` and written once; existing files are only ever appended to with `"wa"`.
- **`head-<device>.json`** is a convenience (fast start: where is the newest snapshot, last seq, summary counts for the pick-one dialog). It can be rebuilt by listing the directory, so a corrupt or missing head is never fatal.
- **Compaction:** after N segments or on a quiet start, a device writes `snap-<device>-<seq>.json` (state at seq) and from then on replay starts there. Old segments and chunks no longer referenced are deleted only after a grace period (and never on the other device's files) because sync tools may be slow to deliver.
- **Map tiles** are small (about 40 bytes each); tile deltas go in the segments as one batch per flush and are folded into bundle chunks (e.g. one chunk per 8 x 8 tiles of 512 m) at compaction, so the folder does not fill with tiny files.
- **Split brain** becomes natural: each device's history is a chain; the last common seq (recorded in a segment's `base` = the highest other-device seq it had incorporated) shows whether the histories diverged. No divergence = fast-forward; divergence = the pick-one dialog.
- **Rollback / recovery:** the previous snapshot and segments stay for a while, so a bad state can be recovered by replaying up to an earlier seq.
- **Costs:** more, smaller files (each file create on a cloud provider can take about a second), so coalesce flushes (debounce 20 to 30 s, only when dirty), and keep segments small. Compaction bounds the file count.

## Flow

1. **Start (online / folder reachable):** list the folder (heads are only a shortcut). Per other device take the newest snapshot plus the valid segments after it. If the other device's chain extends the last state we synced (its `base` covers our last seq) and we have no unsynced local changes, fast-forward: replay it, fetch missing chunks lazily with a progress hint. If we have local changes and the other device also changed since the last common seq: split brain dialog.
2. **During play:** mark dirty on writes; push at a calm moment (debounced 20 to 30 s after changes, and on `visibilitychange: hidden` / `pagehide`): new chunks first, then one new segment file (the segment with its checksum is the commit point), then the optional `head` pointer.
3. **Switching device:** on stop, a final push and a short "saved to folder" message (`notify`); on the other device the start pull does the rest. If the other device had not finished syncing the first one may see an older state: the revision check shows a hint "the other device has not finished syncing".
4. **Split brain dialog:** two columns (this device / other device) with last played, pearls, fleet, encyclopedia pages, pictures, map size; keep one, the other side is overwritten. A "Keep both pictures" option is a later idea (albums are append-mostly) and not part of v1.

## Open questions (original list; see "As built" for the answers)

- **Where to set it up** (see the discussion): proposal is a **Settings panel** (gear) reachable from the title screen and the top bar, with sections Sound, Language, Controls, **Sync**, **Play together** (multiplayer, later). The title screen gets one quiet entry for it as well, so a new phone can restore before the first dive.
- First run on a device with an existing folder state: offer "restore from folder" before creating a new world (the kept seed is part of the state).
- Size and speed on phones for large albums: chunked upload, background, resumable; show progress in the settings panel only.
- Encryption: v1 no (the folder is the user's); optional passphrase later.
- **Semantic ops, not key dumps:** the log records domain events (e.g. `{enc: 'fauna:orca', stars: 3, img: <chunk>}`, `{buoy: +id, x, z}`, `{wallet: 1234}`), not whole localStorage values. Encyclopedia progress is information-wise tiny (page unlocked and 0 to 3 stars is 2 bits per entry; a bitmap can carry it all) but is stored today as `drift-enc-<section>` = `{ entryId: { t, img (jpeg data URL), frac } }`, i.e. with the best-shot image inline: logging whole keys would re-write images, so the adapter splits it into the star bitmap / timestamps (log) and the image (content-addressed chunk).
- Provider quirks: write latency, partial files; use temp name then rename where the provider supports it, otherwise rely on the segment checksum being the commit point (new files only, never rewrites).
- Android WebView bridge API: `listDir`, `readFile`, `writeFile` (chunked base64 or via a local HTTP-less `shouldInterceptRequest` stream), `pickFolder`, `persistedFolder`.
- Steam build: folder picker through the desktop shell, or just the zip export.

## As built

### Allow list (`src/sync/allowlist.js`, the only state that travels)

| Where | Keys / stores | How |
|---|---|---|
| localStorage, small values | `drift-pearls`, `drift-sold`, `drift-fleet`, `drift-wardrobe`, `drift-logbook`, `drift-commissions`, `drift-gallery` (pins), `drift-enc-hints`, `drift-seed`, `drift-surfaced`, `drift-pursuit`, `drift-canyon`, `drift-dance` (hidden games' records: data only, never named in the UI), the seen-once tutorial flags `drift-vf-hint` `drift-mini-hint` `drift-dmg-hint` `drift-bow-hint` `drift-hint-mangrove`, and for the KEPT seed only `drift-beacons-<seed>`, `drift-regions-<seed>`, `drift-currents-<seed>` (the discovered ocean currents: a bounded run-length bitmap of 64 m cells, a few KB; the currents themselves are a pure function of the seed and never stored) | raw string per key; a value above 24 KB becomes a chunk |
| localStorage, entry maps with pictures | `drift-bestiary`, `drift-enc-<section>` | one log operation per entry: the small progress record in the line (`r`: t, frac, stars, istar), the JPEG data URL as a content addressed chunk (`i`, with `ic` = crc32 of the data URL so an unchanged picture is never hashed again). Snapshots can carry the 2 bits per entry star bitmap (`starsBitmap`) for counts |
| IndexedDB | `drift-album/shots`, `drift-gallery/frames`, `drift-pursuit/best`, `drift-canyon/best` | record fields in the line, every Blob field (`full`, `thumb`, `blob`) a chunk |
| IndexedDB | `drift-seamap/tiles` of the kept seed | small batches in the lines (about 40 B per tile), folded into 8 x 8 tile bundles (one chunk per 512 m square) at every snapshot |
| IndexedDB, keys | tile keys of `drift-seamap/tiles` are canonical (`<seed>:<cx>:<cz>`, cx, cz in [-624, 624): the round world has 1,248 tiles a side); a tile written from frame x + P lands on the key of x (`tileIdx` in `src/sync/state.js`), bundles never straddle the seam | the world is a torus (`src/world-size.js`), see CONTRIBUTING "Round world" |
| localStorage, per kept seed | `drift-circ-<seed>` (`{ v: 1, nx, nz, ax, az, done }`, circumnavigation counters, `src/circ.js`) | merged on normal pulls (`src/sync/merge.js`): `ax`, `az` field-wise max, `done` the larger non-zero, `nx`, `nz` from the document with the larger `ax + az`; `drift-regions-<seed>` can now hold a whole world (97,344 cells: 30-100 KB typical, 570 KB for pure noise), always a chunk |
| device local, never synced | `drift-lang`, `drift-sound`, `drift-debug`, `drift-debug-seen`, `drift-nav-size`, `drift-nav-rail`, `drift-cam-dist`, `drift-fs-dismissed`, `drift-map-layer`, `drift-map-track`, `drift-festive-note`, `drift-wikiimg`, `drift-wikide`, other seeds' keys and tiles, and the sync's own `drift-sync` | |

### Folder and chain (`src/sync/engine.js`)

- Per-line checksum (crc32 over the payload, ASCII only, so offsets are bytes), not a per-file sum. A torn last line, a bad line in the middle and a missing seq all end the replay at the last good seq; the cost is that line and everything after it.
- A device's chain is **self contained**: `snap-<dev>-<seq>.json` (a checksummed line holding the whole state) followed by contiguous `log` lines. Snapshot kinds: `first` (empty folder), `replace` (keep this device), `adopt` (restore / fast-forward / take the other side), `compact` (every 60 lines, reuses the last line's seq) and `repair`. The newest valid snapshot is used; an older one plus its lines is the fallback.
- `b` (base) on every line and snapshot is the version vector: the highest seq of every other device this chain includes. Adopting a device copies its base and adds that device. This replaces the draft's single `base`.
- Decision per other device (`assess`): ignore devices that only adopted (their newest entry is an `adopt` snapshot), devices another device includes, and devices this one includes. If the newest remaining one includes this device's head (or this device only adopted that source) and nothing here is unflushed: **fast-forward**. Otherwise **split brain** (pick one). `Keep this device` writes a `replace` snapshot whose base includes every other head, so they fast-forward to it; `Take the other device` adopts it.
- `head-<dev>.json` is replaced by delete + create (it is never needed for correctness); chunk names are 128 bit SHA-256 prefixes; own old snapshots, logs and unreferenced chunks are deleted only after 3 days, and nothing is deleted when another device's chain cannot be read.
- Connect-time probe: create a probe file, append twice, read back. A provider that ignores or truncates appends gets one new file per flush (`log-<dev>-<session>-<n>.jsonl`). After any failed append the next write goes to a new file and the chain is re-read first, so a seq is never used twice.
- Restore and fast-forward download everything first, write records and tiles, and write the localStorage keys last (a cut-off pull leaves the old keys alone), then commit with the `adopt` snapshot and reload the page.

### Start-up, hooks and timing (`src/sync/boot.js`, `manager.js`, `hooks.js`)

- `boot.js` is the first import of `main.js`. With sync off it costs one localStorage read. With sync on it checks the folder before any module reads saved state (top level await, bounded to 6 s: a slow provider continues in the background and a newer game is then only offered on the title screen, never loaded in the middle of a dive). A listing signature of the other devices' files lets an unchanged folder skip the replay.
- One place notices writes: `Storage.prototype.setItem/removeItem/clear` and `IDBObjectStore.prototype.put/add/delete/clear`, patched only while sync is on and put back on Stop. The game's save functions are untouched. A localStorage write whose value is already synced is ignored (the fleet saves every 5 s). Writes before the first dive are ignored: they are the game normalising what it loaded and would make every restored device look changed.
- Debounce 25 s after the first change (one timer, debug setting `sync.delay`). Heavy items are read, hashed and uploaded one at a time with a yield between them; the engine never blocks a frame for long.
- `visibilitychange: hidden` and `pagehide` (listeners registered after the other modules' own save-on-hide handlers): one small line built synchronously (localStorage keys and encyclopedia entries whose picture did not change). On Android it goes to native in one `appendSync` call; elsewhere it is an ordinary async append that may be cut off. Pictures and records stay dirty (the dirty ids are persisted in `drift-sync`, including the ids of a flush that is still running) and go out at the next start. An unconfirmed final write is verified against the folder at the next flush or start and its ids become dirty again; if the folder lost lines this device wrote, everything is rescanned against it before any pull.
- Status: `bus 'sync'` and quiet messages through `notify`: errors once per kind (`The sync folder is not reachable right now...`), `Back in sync` when it recovers, `Saved to the folder.` after Sync now. Retries after 1, 3, 10 minutes and when the page becomes visible. A revoked permission shows the `Allow the folder again` button (needs a user gesture).

### UI

Title screen only: one quiet round button next to the heart / source links opens the dialog (Off: Choose folder, backup file buttons; empty folder: Start syncing this device; folder with a game: summaries of both sides, Restore / Replace; this device was there before: Turn syncing on; running: folder, last synced, size, Sync now, Stop syncing; split brain at start-up: opens by itself). The backup file (zip of the same folder layout, written through the in-memory driver) is the fallback for browsers without `showDirectoryPicker` and hidden in the Android shell, which cannot save blobs.

### Android

`SyncBridge.java` (Storage Access Framework, framework APIs only) is exposed as `AndroidSync`; `src/sync/drivers/android.js` is its page side. Writes and reads move as base64 slices of at most 256 KB, one native worker thread keeps every file operation in call order, `appendSync` is the single synchronous call for the final line, `MainActivity` drains queued writes for up to 1.5 s in `onPause` / `onStop`. `AndroidManifest.xml` has `allowBackup="false"`, so the draft's "Auto Backup restores localStorage" fallback is not in place today.

### Not done / limits

- No merging; no encryption; the Keep-both-pictures idea stays a later idea.
- Concurrent play on two devices is not supported by design; a long offline stretch on both ends in a pick-one dialog.
- Tiles are never removed by a restore (the map only grows); per-seed state of seeds other than the kept one is not synced.
- Sync is not available in a browser without `showDirectoryPicker` except as the zip backup. The OPFS driver exists (`drivers/dirhandle.js`) for tests and tools but is not offered in the UI: a folder nobody else can reach is no sync.
