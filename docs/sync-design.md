# Device sync: design (draft, not implemented)

Status: decisions from the discussion are marked **(decided)**, the rest is open. Multiplayer is described in `docs/multiplayer-plan.md`.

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

- `localStorage`: `drift-*` keys (wallet, fleet via `store`, bestiary / encyclopedia progress, logbook, commissions, settings, `drift-seed`, `drift-beacons-<seed>`, `drift-regions-<seed>`, `drift-nav-*`, `drift-gallery`, `drift-enc-hints` ...). Inventory them with a grep of `localStorage` before building; keep an explicit allow list (device-local things such as `drift-lang`, `drift-debug*`, `drift-nav-size`, fullscreen hints stay local).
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
- **Shutdown write is one appended line**, not a rewrite. Earlier lines can't be damaged by a cut-off append. Open the file in append mode (`"wa"` through the Android bridge, `keepExistingData` + seek to the end with File System Access, which commits atomically); verify once at connect time that the chosen provider really appends (write a probe file, append, read back); if it truncates or ignores append, fall back to one small new file per flush (`log-<device>-<session>-<n>.jsonl` with a single line).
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

## Open questions

- **Where to set it up** (see the discussion): proposal is a **Settings panel** (gear) reachable from the title screen and the top bar, with sections Sound, Language, Controls, **Sync**, **Play together** (multiplayer, later). The title screen gets one quiet entry for it as well, so a new phone can restore before the first dive.
- First run on a device with an existing folder state: offer "restore from folder" before creating a new world (the kept seed is part of the state).
- Size and speed on phones for large albums: chunked upload, background, resumable; show progress in the settings panel only.
- Encryption: v1 no (the folder is the user's); optional passphrase later.
- Provider quirks: write latency, partial files; use temp name then rename where the provider supports it, otherwise rely on the segment checksum being the commit point (new files only, never rewrites).
- Android WebView bridge API: `listDir`, `readFile`, `writeFile` (chunked base64 or via a local HTTP-less `shouldInterceptRequest` stream), `pickFolder`, `persistedFolder`.
- Steam build: folder picker through the desktop shell, or just the zip export.
