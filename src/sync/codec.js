/**
 * Byte and text helpers of the sync (docs/sync-design.md): checksums, hashing, base64 and the log line codec.
 * Pure functions, no DOM: the unit scripts (tools/sync/*.test.mjs) import this file under bun.
 *
 * A log line is one JSON object per line, ASCII only (non-ASCII is \u-escaped, so a character offset equals a byte offset and a reader can resume with
 * readRange), written as `<payload without its closing brace>,"x":"<crc32 of the payload>"}`. A line is valid only when that checksum matches: a torn
 * last line (the app was killed mid-append) simply fails the check and is ignored.
 */

// ---- crc32 ----
const TABLE = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
/** crc32 of a Uint8Array or of a string (latin1 / ASCII code units: log payloads are ASCII) */
export function crc32(data) {
  let c = 0xffffffff;
  if (typeof data === 'string') for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data.charCodeAt(i)) & 255] ^ (c >>> 8);
  else for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export const crcHex = (data) => crc32(data).toString(16).padStart(8, '0');

// ---- sha256 (content addressing) ----
const hex = (u8) => { let s = ''; for (let i = 0; i < u8.length; i++) s += (u8[i] + 256).toString(16).slice(1); return s; };
/** first 32 hex digits (128 bit) of the SHA-256 of the bytes: the name of a chunk (`chunks/<hash>.bin`) */
export async function chunkHash(bytes) {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return hex(new Uint8Array(d).subarray(0, 16));
}
export const HASH_RE = /^[0-9a-f]{32}$/;

// ---- base64 / data URLs ----
export function b64encode(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64decode(str) {
  const s = atob(str), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
/** 'data:image/jpeg;base64,....' -> { mime, bytes } (null when it is not a base64 data URL) */
export function parseDataUrl(url) {
  const m = /^data:([^;,]*)(;base64)?,/.exec(url || '');
  if (!m || !m[2]) return null;
  try { return { mime: m[1] || 'application/octet-stream', bytes: b64decode(url.slice(m[0].length)) }; } catch { return null; }
}
export const toDataUrl = (bytes, mime = 'image/jpeg') => 'data:' + mime + ';base64,' + b64encode(bytes);

const te = new TextEncoder(), td = new TextDecoder();
export const utf8 = (s) => te.encode(s);
export const fromUtf8 = (b) => td.decode(b);
export const jsonBytes = (v) => te.encode(JSON.stringify(v));

// ---- log lines ----
/** JSON.stringify with every non-ASCII code unit escaped */
export const asciiJson = (v) => JSON.stringify(v).replace(/[\u007f-\uffff]/g, (c) => '\\u' + (c.charCodeAt(0) + 0x10000).toString(16).slice(1));

/**
 * obj -> { text (with its trailing newline), crc (of the payload: what the next line links to as `p`) }.
 * The checksum covers the payload including every field but itself.
 */
export function encodeLine(obj) {
  const payload = asciiJson(obj), crc = crcHex(payload);
  return { text: payload.slice(0, -1) + ',"x":"' + crc + '"}\n', crc };
}
const LINE = /^(.*),"x":"([0-9a-f]{8})"\}$/s;
/** one text line -> { obj, crc } when it is a complete line with a matching checksum, else null */
export function decodeLine(line) {
  const m = LINE.exec(line);
  if (!m) return null;
  const payload = m[1] + '}';
  if (crcHex(payload) !== m[2]) return null;
  try { const obj = JSON.parse(payload); return obj && typeof obj === 'object' ? { obj, crc: m[2] } : null; } catch { return null; }
}
/**
 * Parse log bytes (latin1 view: the text is ASCII). Returns { lines: [{ obj, crc, at }], end }: the valid lines with their byte offset, and `end` = the offset
 * just after the last '\n' seen, where a reader resumes next time (a tail without newline is a line still being written: it is left for later unless it
 * is complete and valid, in which case it is returned but `end` stays before it so a later growth is re-read). Bad lines are skipped.
 */
export function parseLog(bytes, from = 0) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  const lines = []; let pos = 0, end = 0;
  while (pos < text.length) {
    const nl = text.indexOf('\n', pos);
    const stop = nl < 0 ? text.length : nl, raw = text.slice(pos, stop);
    if (raw.length) { const d = decodeLine(raw); if (d) lines.push({ ...d, at: from + pos, tail: nl < 0 }); }
    if (nl < 0) break;
    pos = nl + 1; end = pos;
  }
  return { lines, end: from + end };
}
export const latin1 = (text) => { const u = new Uint8Array(text.length); for (let i = 0; i < text.length; i++) u[i] = text.charCodeAt(i) & 255; return u; };

/** a small stable id string */
export const randomId = (n = 8) => { const a = new Uint8Array(n / 2); crypto.getRandomValues(a); return hex(a); };
