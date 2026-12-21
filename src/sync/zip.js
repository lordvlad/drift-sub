/**
 * Minimal zip writer / reader without dependencies: the export / import fallback of the device sync (docs/sync-design.md) for browsers that have
 * no folder picker (Firefox, Safari), plus the plain "save a backup" path everywhere.
 *
 * Entries are STORED by default (the payload is mostly JPEG and other already compressed chunks); only .json / .jsonl entries are deflated, and only
 * when asked for and when the browser has raw deflate. Streams are async, so makeZip and readZip return promises.
 * No zip64: a zip beyond 4 GiB / 65535 entries is rejected with a clear error instead of written wrong.
 */
import { PATH_RE } from './driver.js';

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');
const U32 = 0xFFFFFFFF;
export const MAX_ZIP_BYTES = 4 * 1024 * 1024 * 1024;

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
/** CRC-32 (IEEE) of a Uint8Array, as an unsigned number */
export function crc32(bytes) {
  let c = U32;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ U32) >>> 0;
}

let rawDeflate; // undefined until probed
/** does this browser have CompressionStream / DecompressionStream('deflate-raw') */
export function canDeflate() {
  if (rawDeflate === undefined) {
    try { new CompressionStream('deflate-raw'); new DecompressionStream('deflate-raw'); rawDeflate = true; } catch { rawDeflate = false; }
  }
  return rawDeflate;
}
const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/** inflate raw deflate data, refusing to produce more than `limit` bytes (zip bomb guard): the stream is cancelled as soon as it is exceeded */
async function inflate(raw, limit) {
  if (!canDeflate()) throw new Error('zip: this browser cannot read deflate entries');
  const reader = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts = []; let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > limit) { reader.cancel().catch(() => {}); throw new Error('zip: entry larger than declared (zip bomb?)'); }
      parts.push(value);
    }
  } catch (e) {
    if (/^zip:/.test(e.message)) throw e;
    throw new Error('zip: bad deflate data');
  }
  const out = new Uint8Array(n); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const DEFLATE_NAME = /\.jsonl?$/i;
const yieldUi = () => new Promise((r) => setTimeout(r, 0));

function build(items) {
  if (items.length > 0xFFFF) throw new Error('zip: too many entries (' + items.length + ', limit 65535, no zip64)');
  let total = 22, off = 0;
  for (const it of items) total += 30 + it.nameBytes.length + it.data.length + 46 + it.nameBytes.length;
  if (total >= MAX_ZIP_BYTES) throw new Error('zip: archive would exceed 4 GiB (no zip64 support)');
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  for (const it of items) {
    it.offset = off;
    dv.setUint32(off, 0x04034b50, true); dv.setUint16(off + 4, 20, true); dv.setUint16(off + 6, 0x0800, true); dv.setUint16(off + 8, it.method, true);
    dv.setUint16(off + 10, 0, true); dv.setUint16(off + 12, 0x0021, true); // fixed 1980-01-01 00:00: the output is deterministic
    dv.setUint32(off + 14, it.crc, true); dv.setUint32(off + 18, it.data.length, true); dv.setUint32(off + 22, it.size, true);
    dv.setUint16(off + 26, it.nameBytes.length, true); dv.setUint16(off + 28, 0, true);
    out.set(it.nameBytes, off + 30); out.set(it.data, off + 30 + it.nameBytes.length);
    off += 30 + it.nameBytes.length + it.data.length;
  }
  const cdStart = off;
  for (const it of items) {
    dv.setUint32(off, 0x02014b50, true); dv.setUint16(off + 4, 20, true); dv.setUint16(off + 6, 20, true); dv.setUint16(off + 8, 0x0800, true);
    dv.setUint16(off + 10, it.method, true); dv.setUint16(off + 12, 0, true); dv.setUint16(off + 14, 0x0021, true);
    dv.setUint32(off + 16, it.crc, true); dv.setUint32(off + 20, it.data.length, true); dv.setUint32(off + 24, it.size, true);
    dv.setUint16(off + 28, it.nameBytes.length, true); // extra, comment, disk, internal / external attributes stay 0
    dv.setUint32(off + 42, it.offset, true);
    out.set(it.nameBytes, off + 46);
    off += 46 + it.nameBytes.length;
  }
  dv.setUint32(off, 0x06054b50, true); dv.setUint16(off + 8, items.length, true); dv.setUint16(off + 10, items.length, true);
  dv.setUint32(off + 12, off - cdStart, true); dv.setUint32(off + 16, cdStart, true);
  return out;
}

const item = (name, bytes, method, data) => {
  const nameBytes = enc.encode(name);
  if (nameBytes.length > 0xFFFF) throw new Error('zip: name too long');
  return { nameBytes, method, data, size: bytes.length, crc: crc32(bytes) };
};

/**
 * entries [{ name, bytes }] -> zip bytes. STORED unless `deflate` is set (then only .json / .jsonl entries, and only when the browser supports it;
 * an entry that does not get smaller stays STORED).
 */
export async function makeZip(entries, { deflate = false } = {}) {
  const useDeflate = deflate && canDeflate();
  const items = [];
  for (const e of entries) {
    const bytes = e.bytes instanceof Uint8Array ? e.bytes : new Uint8Array(e.bytes);
    let it;
    if (useDeflate && DEFLATE_NAME.test(e.name) && bytes.length > 0) {
      const z = await pipe(bytes, new CompressionStream('deflate-raw'));
      it = z.length < bytes.length ? item(e.name, bytes, 8, z) : item(e.name, bytes, 0, bytes);
    } else it = item(e.name, bytes, 0, bytes);
    items.push(it);
  }
  return build(items);
}
/** synchronous STORED-only variant (no deflate, no await) */
export function makeZipStored(entries) {
  return build(entries.map((e) => { const b = e.bytes instanceof Uint8Array ? e.bytes : new Uint8Array(e.bytes); return item(e.name, b, 0, b); }));
}

/**
 * zip bytes -> [{ name, bytes }] (files only, directory entries skipped). Reads sizes from the central directory (so data descriptors, flag bit 3,
 * need no special handling), verifies every CRC, and rejects malformed input and archives that would inflate beyond `maxBytes` (default 4 GiB).
 */
export async function readZip(bytes, { maxBytes = MAX_ZIP_BYTES } = {}) {
  const len = bytes.length;
  if (len < 22) throw new Error('zip: too short');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, len);
  let eocd = -1;
  for (let i = len - 22, stop = Math.max(0, len - 22 - 0xFFFF); i >= stop; i--) {
    if (dv.getUint32(i, true) === 0x06054b50 && i + 22 + dv.getUint16(i + 20, true) <= len) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip: end of central directory not found (truncated?)');
  const count = dv.getUint16(eocd + 10, true), cdSize = dv.getUint32(eocd + 12, true), cdOff = dv.getUint32(eocd + 16, true);
  if (count === 0xFFFF || cdSize === U32 || cdOff === U32) throw new Error('zip: zip64 is not supported');
  if (dv.getUint16(eocd + 4, true) !== 0 || dv.getUint16(eocd + 6, true) !== 0) throw new Error('zip: multi-disk archives are not supported');
  if (cdOff + cdSize > eocd) throw new Error('zip: bad central directory');

  const metas = []; let declared = 0, p = cdOff;
  for (let n = 0; n < count; n++) {
    if (p + 46 > eocd || dv.getUint32(p, true) !== 0x02014b50) throw new Error('zip: bad central directory entry');
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
    const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lho = dv.getUint32(p + 42, true);
    if (csize === U32 || usize === U32 || lho === U32) throw new Error('zip: zip64 is not supported');
    if (p + 46 + nl + el + cl > eocd) throw new Error('zip: bad central directory entry');
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + el + cl;
    if (name.endsWith('/')) continue; // directory
    if (flags & 1) throw new Error('zip: encrypted entry: ' + name);
    if (method !== 0 && method !== 8) throw new Error('zip: unsupported compression method ' + method + ': ' + name);
    if (method === 0 && csize !== usize) throw new Error('zip: bad size: ' + name);
    declared += usize;
    if (declared > maxBytes) throw new Error('zip: archive larger than ' + maxBytes + ' bytes (zip bomb?)');
    metas.push({ name, method, crc, csize, usize, lho });
  }

  const out = [];
  for (const m of metas) {
    if (m.lho + 30 > len || dv.getUint32(m.lho, true) !== 0x04034b50) throw new Error('zip: bad local header: ' + m.name);
    const start = m.lho + 30 + dv.getUint16(m.lho + 26, true) + dv.getUint16(m.lho + 28, true);
    if (start + m.csize > cdOff) throw new Error('zip: entry data out of bounds (truncated?): ' + m.name);
    const raw = bytes.subarray(start, start + m.csize);
    const data = m.method === 0 ? raw.slice() : await inflate(raw, m.usize);
    if (data.length !== m.usize) throw new Error('zip: bad size: ' + m.name);
    if (crc32(data) !== m.crc) throw new Error('zip: bad crc: ' + m.name);
    out.push({ name: m.name, bytes: data });
  }
  return out;
}

/**
 * Every file of a driver folder (root and chunks/) -> zip bytes, entry names `DriftSync/<path>`. Files are read one after the other with a yield
 * in between, so the frame loop keeps running. onProgress({ done, total, name }) after each file. `deflate` is passed on to makeZip.
 */
export async function zipFolder(driver, { onProgress, deflate = false } = {}) {
  const files = [];
  for (const dir of ['', 'chunks']) for (const f of await driver.list(dir)) files.push(dir ? dir + '/' + f.name : f.name);
  const entries = [];
  for (let i = 0; i < files.length; i++) {
    let bytes;
    try { bytes = await driver.read(files[i]); } catch (e) { if (e && e.code === 'ENOENT') continue; throw e; } // deleted by the sync tool meanwhile
    entries.push({ name: 'DriftSync/' + files[i], bytes });
    if (onProgress) onProgress({ done: i + 1, total: files.length, name: files[i] });
    await yieldUi();
  }
  return makeZip(entries, { deflate });
}

/**
 * Zip bytes -> files in a driver folder; returns the number of files written. A single leading top-level folder (any name) is stripped; only paths
 * that match PATH_RE are written (conflicted copies with spaces / parentheses, __MACOSX, `../x` are ignored); files that already exist are kept
 * (create never overwrites).
 */
export async function unzipToFolder(bytes, driver, { onProgress, maxBytes } = {}) {
  const all = (await readZip(bytes, maxBytes ? { maxBytes } : undefined))
    .map((e) => ({ path: e.name.replace(/\\/g, '/').replace(/^(?:\.\/)+/, ''), bytes: e.bytes }))
    .filter((e) => !e.path.startsWith('/') && !e.path.split('/').some((s) => s === '..' || s === '__MACOSX' || s === '.DS_Store'));
  let strip = false;
  if (all.length) {
    const first = all[0].path.split('/')[0];
    // a zip of just `chunks/<file>` entries has no wrapper folder: do not eat chunks/
    const wrapper = all.every((e) => e.path.includes('/') && e.path.split('/')[0] === first);
    strip = wrapper && !(first === 'chunks' && all.every((e) => e.path.split('/').length === 2));
  }
  const todo = all.map((e) => ({ path: strip ? e.path.slice(e.path.indexOf('/') + 1) : e.path, bytes: e.bytes })).filter((e) => PATH_RE.test(e.path));
  let n = 0;
  for (let i = 0; i < todo.length; i++) {
    try { await driver.create(todo[i].path, todo[i].bytes); n++; } catch (e) { if (!e || e.code !== 'EEXIST') throw e; }
    if (onProgress) onProgress({ done: i + 1, total: todo.length, name: todo[i].path });
    await yieldUi();
  }
  return n;
}

/** browser glue: offer bytes as a file download (never called at import time) */
export function saveBlobAs(bytes, filename, type = 'application/zip') {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 30000); // a big download may still be reading the blob
}

/** browser glue: let the player choose a zip file -> its bytes, or null when the dialog is cancelled */
export function pickZipFile() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.zip,application/zip'; input.style.display = 'none';
    const done = (v) => { input.remove(); resolve(v); };
    input.addEventListener('change', async () => {
      const f = input.files && input.files[0];
      if (!f) return done(null);
      try { done(new Uint8Array(await f.arrayBuffer())); } catch { done(null); }
    });
    input.addEventListener('cancel', () => done(null));
    document.body.appendChild(input);
    input.click();
  });
}
