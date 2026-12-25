/**
 * Writes metadata into a JPEG blob: an EXIF segment (ImageDescription, Software, XPKeywords: ASCII/UCS-2) and an XMP packet
 * (UTF-8: description, keywords, source URL), so the visible animals, the recognised reef life (corals, sponges, weeds) and the game's address
 * travel with the picture.
 */
import { labelRel } from './periscope.js';
const enc = new TextEncoder();
const ascii = (s) => enc.encode(String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[^\x20-\x7e]/g, '?'));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function exifSegment({ description, software, keywords, comment }) {
  const z = (b) => { const o = new Uint8Array(b.length + 1); o.set(b); return o; };   // NUL-terminated ASCII
  const d = z(ascii(description)), sw = z(ascii(software)), cm = ascii(comment), uc = new Uint8Array(8 + cm.length), kw = new Uint8Array((keywords.length + 1) * 2);
  uc.set(enc.encode('ASCII\0\0\0')); uc.set(cm, 8);   // UserComment: 8-byte character code, then the text
  for (let i = 0; i < keywords.length; i++) { const c = keywords.charCodeAt(i); kw[i * 2] = c & 255; kw[i * 2 + 1] = c >> 8; }
  // IFD0 (ImageDescription, Software, pointer to the Exif IFD, XPKeywords) then the Exif IFD (UserComment); values over 4 bytes follow both IFDs
  const n0 = 4, ifd0 = 8, exif = ifd0 + 2 + n0 * 12 + 4, data = exif + 2 + 12 + 4, chunks = []; let at = data;
  const alloc = (b) => { const o = at; chunks.push(b); at += b.length; if (b.length & 1) { chunks.push(new Uint8Array(1)); at++; } return o; };
  const e0 = [[0x010e, 2, d.length, alloc(d)], [0x0131, 2, sw.length, alloc(sw)], [0x8769, 4, 1, exif], [0x9c9e, 1, kw.length, alloc(kw)]], e1 = [[0x9286, 7, uc.length, alloc(uc)]];
  const tiff = new Uint8Array(at), dv = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49, 42, 0]); dv.setUint32(4, ifd0, true);
  for (const [base, ents] of [[ifd0, e0], [exif, e1]]) {
    dv.setUint16(base, ents.length, true);
    ents.forEach((e, i) => { const p = base + 2 + i * 12; dv.setUint16(p, e[0], true); dv.setUint16(p + 2, e[1], true); dv.setUint32(p + 4, e[2], true); dv.setUint32(p + 8, e[3], true); });
  }
  let o = data; for (const c of chunks) { tiff.set(c, o); o += c.length; }
  const head = enc.encode('Exif\0\0'), body = new Uint8Array(head.length + tiff.length); body.set(head); body.set(tiff, head.length);
  return app1(body);
}
/** the pricing JSON must fit the XMP packet (one APP1 segment: 64 KB): drop the constant tables, then the cheapest subjects, until it is <= PRICING_CAP bytes once escaped */
export const PRICING_CAP = 48 * 1024;
const escText = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const size = (s) => enc.encode(escText(s)).length;
export function pricingJson(p) {
  let s = JSON.stringify(p); if (size(s) <= PRICING_CAP) return s;
  const q = { ...p, consts: { ...p.consts, LANDMARK_VALUE: undefined, RUIN_VALUE: undefined, FLORA_VALUE: undefined } }, cut = {};
  for (const k of ['subjects', 'flora', 'scenic']) if (Array.isArray(q[k])) q[k] = q[k].slice().sort((a, b) => (b.amt || 0) - (a.amt || 0));
  for (;;) {
    s = JSON.stringify({ ...q, truncated: cut }); if (size(s) <= PRICING_CAP) return s;
    const k = ['subjects', 'flora', 'scenic'].reduce((m, x) => (q[x] && q[x].length > (q[m] ? q[m].length : -1) ? x : m), 'subjects');
    if (!q[k] || !q[k].length) return null;
    cut[k] = (cut[k] ?? q[k].length); q[k] = q[k].slice(0, q[k].length >> 1);
  }
}
/** one readable line for EXIF UserComment / the description: what the picture was worth and why */
export function pricingLine(p) {
  const f = (a, n) => (a || []).slice().sort((x, y) => y.amt - x.amt).slice(0, n).map((x) => `${x.name || x.kind || x.type}${x.n > 1 ? ' x' + x.n : ''} ${Math.round(x.amt)}`);
  const parts = [...f(p.subjects, 4), ...f(p.flora, 2), ...f(p.scenic, 2)], mult = (p.mult || []).map(([l, m]) => `${l} x${m.toFixed(2)}`);
  const i = p.inputs, lift = (i && i.periscope) || 0, rl = i && i.rel !== undefined ? labelRel(i.rel, lift) : 0;   // with the periscope out the line speaks for the hull (like the album text), not for the mast head
  const where = !i ? '' : rl > 0.3 ? `${rl.toFixed(1)} m above the waves` : rl >= -0.3 ? 'at the surface' : `${Math.round(lift ? -rl : i.depth)} m`;   // old pricing JSON without `rel`: depth only
  return `Value ${p.value} pearls (composition ${p.key}): ${parts.join(', ') || 'seascape'}${mult.length ? '; ' + mult.join(', ') : ''}; ${p.inputs ? `${p.inputs.rel === undefined ? Math.round(p.inputs.depth) + ' m' : where}, ${p.inputs.phase}, blur ${p.inputs.blur}` : ''}`.replace(/[;,\s]+$/, '');
}
const NS_DRIFT = 'https://lordvlad.github.io/drift-sub/ns/1.0/';
function xmpSegment({ description, keywords, url, created, pricing }) {
  const pj = pricing ? pricingJson(pricing) : null;
  const xml = `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">`
    + `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:drift="${NS_DRIFT}" xmp:CreatorTool="Drift" xmp:BaseURL="${esc(url)}" xmp:CreateDate="${esc(created)}">`
    + `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Drift</rdf:li></rdf:Alt></dc:title><dc:description><rdf:Alt><rdf:li xml:lang="x-default">${esc(description)}</rdf:li></rdf:Alt></dc:description>`
    + `<dc:subject><rdf:Bag>${keywords.map((k) => `<rdf:li>${esc(k)}</rdf:li>`).join('')}</rdf:Bag></dc:subject><dc:source>${esc(url)}</dc:source>`
    + (pj ? `<drift:pricing>${escText(pj)}</drift:pricing>` : '') + `</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
  const head = enc.encode('http://ns.adobe.com/xap/1.0/\0'), x = enc.encode(xml), body = new Uint8Array(head.length + x.length); body.set(head); body.set(x, head.length);
  return app1(body);
}
function app1(body) { const n = body.length + 2, seg = new Uint8Array(4 + body.length); seg[0] = 0xff; seg[1] = 0xe1; seg[2] = n >> 8; seg[3] = n & 255; seg.set(body, 4); return seg; }

/** meta: { animals: [names], flora: [names], url, created: Date, pricing?: scorePhoto().breakdown } -> new Blob (image/jpeg); returns the input blob unchanged if it is not a JPEG */
export async function addJpegMeta(blob, meta) {
  try {
    const buf = new Uint8Array(await blob.arrayBuffer());
    if (buf[0] !== 0xff || buf[1] !== 0xd8) return blob;
    const animals = (meta.animals || []).filter(Boolean), flora = (meta.flora || []).filter(Boolean), url = meta.url || '', keywords = [...animals, ...flora];
    const line = meta.pricing ? pricingLine(meta.pricing) : '';
    const description = 'Drift snapshot. ' + (animals.length ? `Visible animals: ${animals.join(', ')}. ` : '') + (flora.length ? `Reef life: ${flora.join(', ')}. ` : '') + (line ? line + '. ' : '') + url;
    const segs = [exifSegment({ description, software: `Drift ${url}`, keywords: keywords.join(';'), comment: line }), xmpSegment({ description, keywords, url, created: (meta.created || new Date()).toISOString(), pricing: meta.pricing })];
    let at = 2; if (buf[2] === 0xff && buf[3] === 0xe0) at = 4 + ((buf[4] << 8) | buf[5]);   // keep JFIF first
    return new Blob([buf.subarray(0, at), ...segs, buf.subarray(at)], { type: 'image/jpeg' });
  } catch { return blob; }
}
