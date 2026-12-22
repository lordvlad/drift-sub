/**
 * The sync engine (docs/sync-design.md): folder layout, replay, flush, compaction, split brain detection. DOM free; it talks to a driver (driver.js)
 * and to this device's `local` adapter (local.js), so the unit scripts run it on a MemoryDriver.
 *
 * Folder (flat, plus chunks/):
 *   snap-<dev>-<seq>.json          one checksummed line { k:'snap', dev, seq, sk, t, b, src?, st }: the whole state at `seq`; written once
 *   log-<dev>-<session>.jsonl      one line per flush { k:'log', dev, s, b, t, o:[ops] } (checksummed, see codec.js); appended; a session ends with its app run
 *   log-<dev>-<session>-<n>.jsonl  the per-flush fallback of a provider that cannot append: one line per new file
 *   chunks/<hash>.bin              immutable, content addressed: pictures, long values, map tile bundles
 *   head-<dev>.json                tiny convenience pointer { dev, seq, t, summary }; replaced (delete + create), never needed for correctness
 * `b` (base) = { <other device>: highest seq of it this chain includes }: the whole version vector. A chain is self contained: it starts with a snapshot
 * (sk: first | replace | adopt | compact | repair) and continues with contiguous seqs; a reader drops a torn last line and stops at the first missing seq.
 */
import { encodeLine, parseLog, utf8, fromUtf8, latin1, chunkHash, randomId, crcHex, jsonBytes } from './codec.js';
import { emptyState, applyOps, diffState, cloneState, encodeBundle, decodeBundle, bundleKey, tileFromWire, pruneSeeds, summarize } from './state.js';
import { SEED_KEY } from './allowlist.js';

export const SNAP_RE = /^snap-([0-9a-f]{8})-(\d+)\.json$/;
export const LOG_RE = /^log-([0-9a-f]{8})-([0-9a-f]{8})(?:-(\d+))?\.jsonl$/;
export const HEAD_RE = /^head-([0-9a-f]{8})\.json$/;
export const snapName = (dev, seq) => `snap-${dev}-${seq}.json`;
export const GRACE_MS = 3 * 24 * 3600 * 1000;   // an old snapshot / log / chunk is only deleted after this long
const COMPACT_LINES = 60;                         // snapshot after this many lines
const MAX_LINE = 4 * 1024 * 1024;                 // a line above this many bytes is split over two flushes

const maxMerge = (...maps) => { const o = {}; for (const m of maps) for (const [k, v] of Object.entries(m || {})) if (!(o[k] >= v)) o[k] = v; return o; };
const chunkPath = (h) => 'chunks/' + h + '.bin';
const tick = () => new Promise((r) => setTimeout(r, 0));

/** an engine error that carries a message class for the manager: err.code is the driver code (EUNAVAIL ...) or one of 'ECORRUPT', 'EBUSY' */
export class SyncError extends Error {
  constructor(code, message, cause) { super(message || code); this.code = code; if (cause) this.cause = cause; }
}

export class SyncEngine {
  /**
   * driver: see driver.js. local: createLocal(). dev: this device's id (8 hex). `mode`: 'append' | 'files' (result of probe(), stored by the manager).
   * onProgress({ phase, done, total }) is optional.
   */
  constructor({ driver, local, dev, mode = 'append', now = Date.now, session, onProgress } = {}) {
    this.driver = driver; this.local = local; this.dev = dev; this.mode = mode; this.now = now; this.onProgress = onProgress || (() => {});
    this.session = session || randomId(8); this.fileN = 0; this.file = null; this.fileBad = false;
    this.loaded = false; this.adoptOnly = null; this.known = emptyState(); this.seq = 0; this.maxSeen = 0; this.base = {}; this.snapSeq = 0; this.sinceSnap = 0; this.hasChain = false; this.broken = false;
    this.have = null;          // Set of chunk names known to exist in the folder
    this.lines = new Map();    // file name -> { size, lines } parse cache of immutable files
    this.peerSeen = new Map(); // dev -> chain, from the last scan
    this.pendingFinal = null;  // { seq, ids } of a synchronous final write that is not confirmed yet
    this.needSnap = null;      // a snapshot still to be written ({ sk, src })
    this.stats = { lines: 0, chunks: 0, bytes: 0 };
  }

  // ---------------------------------------------------------------- folder reading
  /** the next log file name: `log-<dev>-<session>.jsonl` (append mode) or `...-<n>.jsonl` (one file per flush, and after a failed append) */
  _nextFile() {
    let n = this.fileN++;
    if (n === 0 && this.mode === 'files') n = this.fileN++;
    return n === 0 ? `log-${this.dev}-${this.session}.jsonl` : `log-${this.dev}-${this.session}-${n}.jsonl`;
  }

  /** list the folder: Map(dev -> { snaps, logs, head }) and a signature of every file that is not this device's */
  async scan() {
    const files = await this.driver.list('');
    const devs = new Map(), other = [];
    const entry = (d) => devs.get(d) || devs.set(d, { dev: d, snaps: [], logs: [], head: null }).get(d);
    for (const f of files) {
      let m;
      if ((m = SNAP_RE.exec(f.name))) entry(m[1]).snaps.push({ ...f, seq: +m[2] });
      else if ((m = LOG_RE.exec(f.name))) entry(m[1]).logs.push({ ...f, session: m[2] });
      else if ((m = HEAD_RE.exec(f.name))) entry(m[1]).head = f;
      else continue;
      if (m[1] !== this.dev && !HEAD_RE.test(f.name)) other.push(f.name + ':' + f.size);
    }
    for (const e of devs.values()) { e.snaps.sort((a, b) => a.seq - b.seq); e.logs.sort((a, b) => (a.name < b.name ? -1 : 1)); }
    return { devs, sig: crcHex(other.sort().join('|')) };
  }

  async _lines(f) {
    const c = this.lines.get(f.name);
    if (c && c.size === f.size) return c.lines;
    const bytes = await this.driver.read(f.name);
    const lines = parseLog(bytes).lines.map((l) => l.obj);
    this.lines.set(f.name, { size: f.size, lines });
    return lines;
  }

  async _readSnap(sn) {
    let bytes; try { bytes = await this.driver.read(sn.name); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    const l = parseLog(bytes).lines[0];
    const o = l && l.obj;
    return o && o.k === 'snap' && o.seq === sn.seq && o.st ? o : null;
  }

  /**
   * Replay one device's chain: the newest valid snapshot, then the contiguous valid lines after it. null when the device has no usable snapshot.
   * { dev, seq, base, t, snap: { seq, sk, src, t }, state, max (highest valid seq seen), lines }
   */
  async chain(entry) {
    const bySeq = new Map();
    for (const f of entry.logs) {
      let lines; try { lines = await this._lines(f); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
      for (const o of lines) if (o && o.k === 'log' && o.dev === entry.dev && Number.isInteger(o.s) && Array.isArray(o.o) && !bySeq.has(o.s)) bySeq.set(o.s, o);
    }
    let max = 0; for (const s of bySeq.keys()) if (s > max) max = s;
    for (const sn of entry.snaps.slice().reverse()) {
      const o = await this._readSnap(sn);
      if (!o) continue;
      const state = o.st; for (const [k, v] of Object.entries(emptyState())) if (!state[k]) state[k] = v;
      let seq = o.seq, base = o.b || {}, t = o.t || 0, n = 0;
      while (bySeq.has(seq + 1)) { const l = bySeq.get(++seq); applyOps(state, l.o); base = l.b || base; t = l.t || t; n++; }
      return { dev: entry.dev, seq, base, t, snap: { seq: o.seq, sk: o.sk, src: o.src || null, t: o.t || 0 }, state, max: Math.max(max, o.seq), lines: n };
    }
    return null;
  }

  /** read this device's own chain from the folder: known state, seq, base. Resets everything that depended on the old reading. */
  async load() {
    const { devs, sig } = await this.scan();
    const mine = devs.get(this.dev);
    const c = mine ? await this.chain(mine) : null;
    if (c) { this.known = c.state; this.seq = c.seq; this.base = c.base; this.snapSeq = c.snap.seq; this.sinceSnap = c.lines; this.maxSeen = c.max; this.hasChain = true; this.adoptOnly = c.snap.sk === 'adopt' && c.lines === 0 ? c.snap.src : null; }
    else { this.adoptOnly = null; this.known = emptyState(); this.seq = 0; this.base = {}; this.snapSeq = 0; this.sinceSnap = 0; this.maxSeen = mine ? Math.max(0, ...mine.snaps.map((s) => s.seq)) : 0; this.hasChain = false; }
    this.broken = this.maxSeen > this.seq;   // lines after a gap or a bad snapshot exist: the next write must repair
    this.loaded = true; this.sig = sig;
    await this._chunkList();
    return c;
  }

  async _chunkList() { this.have = new Set((await this.driver.list('chunks')).map((f) => f.name)); }

  /** every item id worth rescanning: what exists here plus what the folder state holds (a deletion is found by looking at both) */
  async allIds() {
    const ids = await this.local.listAll(), k = this.known;
    for (const key of [...Object.keys(k.kv), ...Object.keys(k.big), ...Object.keys(k.enc)]) ids.push('kv:' + key);
    return [...new Set(ids)];
  }

  /** all other devices' chains (those with a usable snapshot) */
  async peers() {
    const { devs, sig } = await this.scan();
    const out = [];
    for (const e of devs.values()) { if (e.dev === this.dev) continue; const c = await this.chain(e); if (c) out.push(c); else if (e.snaps.length || e.logs.length) out.push({ dev: e.dev, bad: true, seq: 0, base: {}, t: 0 }); }
    this.peerSeen = new Map(out.map((c) => [c.dev, c]));
    return { peers: out.filter((c) => !c.bad), sig, bad: out.filter((c) => c.bad).length };
  }

  /** the devices that carry a game of their own: no adopt-only device, none that another device includes (newest first); falls back to all when nothing is left */
  heads(peers) {
    let live = peers.filter((p) => !(p.seq === p.snap.seq && p.snap.sk === 'adopt'));
    if (!live.length) live = peers.slice();
    live = live.filter((p) => !live.some((q) => q !== p && (q.base[p.dev] || 0) >= p.seq));
    return live.sort((a, b) => b.t - a.t);
  }

  /**
   * Where this device stands against the folder. dirty: there are local changes that are not in this device's chain yet.
   *   { kind: 'current' }                         nothing newer in the folder
   *   { kind: 'ff', peer }                        another device continued from this device's last state: take it
   *   { kind: 'split', peer, peers }              both sides changed since the last common state: ask the player
   * A peer that only adopted somebody's state (its newest entry is an `adopt` snapshot) carries nothing of its own and is ignored; a peer another
   * peer already includes is ignored; a peer this device already includes is ignored.
   */
  assess(peers, dirty) {
    let live = this.heads(peers).filter((p) => (this.base[p.dev] || 0) < p.seq);
    if (peers.length && !peers.some((p) => !(p.seq === p.snap.seq && p.snap.sk === 'adopt'))) live = [];   // only adopt-only devices: nothing of their own
    if (!live.length) return { kind: 'current' };
    live.sort((a, b) => b.t - a.t);
    const peer = live[0], src = this.adoptOnly;   // a device that only adopted somebody's state has nothing of its own: whoever includes that source includes it
    const includesMe = (peer.base[this.dev] || 0) >= this.seq || (!!src && (peer.dev === src.dev ? peer.seq >= src.seq : (peer.base[src.dev] || 0) >= src.seq));
    if (includesMe && !dirty) return { kind: 'ff', peer, peers: live };
    return { kind: 'split', peer, peers: live };
  }

  // ---------------------------------------------------------------- chunks
  async getChunk(h) {
    try { return await this.driver.read(chunkPath(h)); } catch (e) { if (e.code === 'ENOENT') throw new SyncError('ECORRUPT', 'chunk missing: ' + h, e); throw e; }
  }
  async _putChunks(chunks) {
    for (const [h, bytes] of chunks) {
      if (this.have.has(h + '.bin')) continue;
      try { await this.driver.create(chunkPath(h), bytes); this.stats.chunks++; this.stats.bytes += bytes.length; }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
      this.have.add(h + '.bin');
      await tick();
    }
  }

  // ---------------------------------------------------------------- writing
  /** check once per connection whether the folder's provider really appends: returns 'append' or 'files' (rethrows unreachable / denied / full) */
  async probe() {
    const name = `probe-${this.dev}.txt`;
    try { await this.driver.delete(name); } catch { /* not there */ }
    let mode = 'append';
    try {
      await this.driver.append(name, utf8('ab\n')); await this.driver.append(name, utf8('cd\n'));
      mode = fromUtf8(await this.driver.read(name)) === 'ab\ncd\n' ? 'append' : 'files';
    } catch (e) { if (e.code === 'EUNAVAIL' || e.code === 'EACCES' || e.code === 'ENOSPC') throw e; mode = 'files'; }
    try { await this.driver.delete(name); } catch { /* harmless leftover */ }
    this.mode = mode;
    return mode;
  }

  async _writeLine(text) {
    const bytes = latin1(text);
    if (this.mode === 'files') { this.file = this._nextFile(); await this.driver.create(this.file, bytes); return; }
    if (!this.file || this.fileBad) { this.file = this._nextFile(); this.fileBad = false; }
    try { await this.driver.append(this.file, bytes); } catch (e) { this.fileBad = true; throw e; }
  }

  async _ensureLoaded() { if (!this.loaded) await this.load(); }

  /**
   * Write a snapshot of `known` (kind: first | replace | adopt | compact | repair). adopt / first / replace / repair take a NEW seq; compact reuses the
   * last line's. Tile deltas are folded into bundles first. Returns the seq.
   */
  async snapshot(sk, { src, base } = {}) {
    await this._ensureLoaded();
    pruneSeeds(this.known, this.known.kv[SEED_KEY]);
    await this.foldTiles();
    const seq = sk === 'compact' ? this.seq : Math.max(this.seq, this.maxSeen) + 1;
    const b = base ? maxMerge(this.base, base) : this.base;
    const text = encodeLine({ k: 'snap', v: 1, dev: this.dev, seq, sk, t: this.now(), b, ...(src ? { src } : {}), st: this.known }).text;
    const name = snapName(this.dev, seq);
    try { await this.driver.create(name, latin1(text)); }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const have = await this._readSnap({ name, seq });   // a retry of a write whose answer was lost
      if (!have) throw new SyncError('ECORRUPT', 'snapshot exists and is unreadable: ' + name, e);
    }
    this.seq = seq; this.maxSeen = Math.max(this.maxSeen, seq); this.base = b; this.snapSeq = seq; this.sinceSnap = 0; this.hasChain = true; this.broken = false; this.needSnap = null;
    if (sk === 'adopt') this.adoptOnly = src; else if (sk !== 'compact') this.adoptOnly = null;
    this.lines.delete(name);
    await this._head();
    return seq;
  }

  /** fold the tile deltas of the known state into bundle chunks (the log keeps them as small batches until here) */
  async foldTiles() {
    const k = this.known;
    for (const [seedStr, m] of Object.entries(k.tiles)) {
      const seed = +seedStr, by = new Map();
      for (const key of Object.keys(m)) { const [cx, cz] = key.split(':').map(Number); const bk = bundleKey(cx, cz); (by.get(bk) || by.set(bk, []).get(bk)).push([cx, cz, m[key]]); }
      for (const [bk, list] of by) {
        const cur = k.tb[seed] && k.tb[seed][bk], tiles = new Map();
        if (cur) { const old = decodeBundle(await this.getChunk(cur[0])); if (!old) throw new SyncError('ECORRUPT', 'tile bundle unreadable: ' + cur[0]); for (const t of old) tiles.set(t.cx + ':' + t.cz, t); }
        for (const [cx, cz, [v, z, d]] of list) tiles.set(cx + ':' + cz, tileFromWire([cx, cz, v, z, d]));
        const bytes = encodeBundle([...tiles.values()]), h = await chunkHash(bytes);
        await this._putChunks(new Map([[h, bytes]]));
        applyOps(k, [{ t: 'tbundle', s: seed, bk, h, n: tiles.size }]);
      }
    }
  }

  async _head() {
    const name = `head-${this.dev}.json`;
    try {
      await this.driver.delete(name);
      await this.driver.create(name, jsonBytes({ v: 1, dev: this.dev, seq: this.seq, t: this.now(), summary: summarize(this.known) }));
    } catch (e) { if (e.code === 'EUNAVAIL' || e.code === 'EACCES') throw e; /* the head is a convenience */ }
  }

  /**
   * Flush dirty ids (an iterable of item ids); returns { lines }. On a failure it throws and the caller keeps every id dirty.
   * Chunks go first, then ONE appended line per round (the line with its checksum is the commit point).
   */
  async flush(ids, { fast = false } = {}) {
    await this._ensureLoaded();
    let queue = [...ids], lines = 0;
    if (this.pendingFinal) queue.push(...(await this._confirmFinal()));
    if (!this.hasChain) throw new SyncError('EBUSY', 'no chain yet: connect first');
    if (this.needSnap) await this.snapshot(this.needSnap.sk, this.needSnap);
    if (this.broken) { await this.repair(); queue = await this.allIds(); }
    while (queue.length) {
      const r = await this.local.collect(queue, this.known, { fast, onStep: async (i, n) => { this.onProgress({ phase: 'read', done: i, total: n }); if (i % 8 === 7) await tick(); } });
      if (r.chunks.size) await this._putChunks(r.chunks);
      if (r.ops.length) {
        const seq = Math.max(this.seq, this.maxSeen) + 1;
        const { text } = encodeLine({ k: 'log', dev: this.dev, s: seq, b: this.base, t: this.now(), o: r.ops });
        if (text.length > MAX_LINE) throw new SyncError('EIO', 'line too large');
        try { await this._writeLine(text); } catch (e) { this.loaded = false; this.fileBad = true; throw e; }
        applyOps(this.known, r.ops); this.seq = seq; this.maxSeen = Math.max(this.maxSeen, seq); this.sinceSnap++; this.stats.lines++; lines++; this.adoptOnly = null;
      }
      queue = r.deferred;
    }
    if (this.sinceSnap >= COMPACT_LINES) await this.compact();
    return { lines };
  }

  /** a synchronous final write is the one thing whose success is not known: verify by reading the chain; returns the ids that must become dirty again */
  async _confirmFinal() {
    const p = this.pendingFinal; this.pendingFinal = null;
    if (this.driver.settled) await this.driver.settled(4000);
    await this.load();
    return this.seq >= p.seq ? [] : p.ids;
  }

  /** after a gap, a lost file or a bad snapshot: a fresh snapshot ahead of every seq seen, then a full rescan of local state (blobs matched by size) */
  async repair() {
    await this.snapshot('repair');
    this.broken = false;
  }

  async compact() {
    await this.snapshot('compact');
    await this.gc().catch(() => {});
  }

  /**
   * Synchronous final write (page is going away): the operations that need no await go out as ONE line. appendSync (Android) hands the bytes to
   * native in one call; other drivers append asynchronously and may be cut off (the ids then stay dirty and the next start flushes them).
   * Returns the handled ids ([] when nothing was written).
   */
  finalLine(ids) {
    if (!this.loaded || !this.hasChain || this.broken || this.needSnap || this.pendingFinal) return [];
    const r = this.local.collectSync([...ids], this.known);
    if (!r.ops.length) return r.handled;
    const seq = Math.max(this.seq, this.maxSeen) + 1;
    const { text } = encodeLine({ k: 'log', dev: this.dev, s: seq, b: this.base, t: this.now(), o: r.ops });
    const bytes = latin1(text);
    if (this.mode === 'files' || !this.file || this.fileBad) { this.file = this._nextFile(); this.fileBad = false; }
    let queued = false;
    if (this.driver.appendSync) queued = this.driver.appendSync(this.file, bytes) === true;
    if (!queued) {
      const p = (this.mode === 'files' ? this.driver.create(this.file, bytes) : this.driver.append(this.file, bytes)).catch(() => { this.loaded = false; });
      this.finalPromise = p;
    }
    applyOps(this.known, r.ops); this.seq = seq; this.maxSeen = Math.max(this.maxSeen, seq); this.sinceSnap++; this.adoptOnly = null;
    this.pendingFinal = { seq, ids: r.handled.slice() };
    return r.handled;
  }

  // ---------------------------------------------------------------- state changes of the whole game
  /** full export of this device into a new chain: first connection into an empty folder, or 'keep this device' (replace). */
  async publishLocal(sk, { base } = {}) {
    await this._ensureLoaded();
    const keep = sk === 'replace' && this.hasChain ? this.known : null;
    this.known = keep || emptyState();
    const ids = await this.allIds();
    let queue = ids, done = 0;
    while (queue.length) {
      const r = await this.local.collect(queue, this.known, { fast: !!keep, onStep: async (i, n) => { this.onProgress({ phase: 'read', done: done + i, total: done + n }); if (i % 8 === 7) await tick(); } });
      if (r.chunks.size) await this._putChunks(r.chunks);
      applyOps(this.known, r.ops);
      done += r.handled.length; queue = r.deferred;
    }
    this.hasChain = true; this.broken = false;
    await this.snapshot(sk, { base });
  }

  /**
   * Take another device's state: download what is missing, write it into local storage, commit with an `adopt` snapshot. `wipe`: restore (everything is
   * written again, local extras are removed); `dirty`: ids with unflushed local edits that the target overwrites (split brain, 'take the other side').
   */
  async adopt(peer, { wipe = false, dirty = null, suppress, onProgress } = {}) {
    await this._ensureLoaded();
    const target = peer.state;
    let from = wipe ? emptyState() : this.known;
    if (dirty) {   // 'take the other side' while this device has unflushed edits: those items are written again from the target
      from = cloneState(from);
      for (const id of dirty) {
        if (id.startsWith('kv:')) { const k = id.slice(3); delete from.kv[k]; delete from.big[k]; delete from.enc[k]; }
        else if (id.startsWith('i:')) { const [, d, ...k] = id.split(':'); if (from.idb[d]) delete from.idb[d][k.join(':')]; }
        else if (id.startsWith('all:')) delete from.idb[id.slice(4)];
        else if (id === 'clear') { from.kv = {}; from.big = {}; from.enc = {}; }
      }
    }
    const ops = diffState(from, target);
    const getChunk = (h) => this.getChunk(h);
    await this.local.apply(ops, { getChunk, suppress, merge: !wipe, onProgress: async (d, n) => { (onProgress || this.onProgress)({ phase: 'apply', done: d, total: n }); await tick(); } });
    if (wipe || dirty) await this.local.prune(target, { suppress });
    this.known = cloneState(target);
    this.needSnap = { sk: 'adopt', src: { dev: peer.dev, seq: peer.seq }, base: maxMerge(peer.base, { [peer.dev]: peer.seq }) };
    this.hasChain = true; this.broken = false;
    await this.snapshot('adopt', this.needSnap);
    return { ops: ops.length };
  }

  /** keep this device: publish it as a new chain that includes every other device's current head (they will fast-forward to it) */
  async keepMine(peers) {
    const base = {}; for (const p of peers) base[p.dev] = p.seq;
    await this.publishLocal('replace', { base });
  }

  // ---------------------------------------------------------------- housekeeping
  /**
   * Delete this device's own old snapshots / logs and chunks nothing refers to any more, but only files older than GRACE_MS. Chunks count as referenced
   * by the head state of EVERY device and by this device's previous snapshot; when any other device's chain cannot be read nothing is deleted.
   */
  async gc() {
    const { devs } = await this.scan(), mine = devs.get(this.dev);
    if (!mine) return { deleted: 0 };
    const refs = new Set(), add = (s) => {
      for (const e of Object.values(s.big)) refs.add(e.h);
      for (const m of Object.values(s.enc)) for (const e of Object.values(m)) if (e.i) refs.add(e.i);
      for (const m of Object.values(s.idb)) for (const e of Object.values(m)) for (const b of Object.values(e.b || {})) refs.add(b.h);
      for (const m of Object.values(s.tb)) for (const [h] of Object.values(m)) refs.add(h);
    };
    add(this.known);
    for (const e of devs.values()) {
      if (e.dev === this.dev) continue;
      const c = await this.chain(e);
      if (!c) return { deleted: 0 };
      add(c.state);
    }
    const snaps = mine.snaps.slice().sort((a, b) => b.seq - a.seq), cut = this.now() - GRACE_MS;
    let prevSnap = null;
    if (snaps.length > 1) { prevSnap = await this._readSnap(snaps[1]); if (prevSnap) add(prevSnap.st); }
    let deleted = 0;
    const old = (f) => f.mtime && f.mtime < cut;
    for (const sn of snaps.slice(2)) if (old(sn)) { await this.driver.delete(sn.name); deleted++; }
    const keepFrom = snaps.length > 1 && prevSnap ? prevSnap.seq : 0;
    if (keepFrom) for (const f of mine.logs) {
      let max = 0; for (const o of await this._lines(f)) if (o && Number.isInteger(o.s) && o.s > max) max = o.s;
      if (max && max <= keepFrom && old(f) && f.name !== this.file) { await this.driver.delete(f.name); this.lines.delete(f.name); deleted++; }
    }
    for (const f of await this.driver.list('chunks')) {
      const h = f.name.replace(/\.bin$/, '');
      if (!refs.has(h) && old(f)) { await this.driver.delete('chunks/' + f.name); this.have.delete(f.name); deleted++; }
    }
    return { deleted };
  }

  /** summary of this device's known state */
  summary() { return summarize(this.known); }
}

export { diffState };
