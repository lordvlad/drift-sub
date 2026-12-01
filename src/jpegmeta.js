/**
 * Writes metadata into a JPEG blob: an EXIF segment (ImageDescription, Software, XPKeywords: ASCII/UCS-2) and an XMP packet
 * (UTF-8: description, keywords, source URL), so the visible animals, the recognised reef life (corals, sponges, weeds) and the game's address
 * travel with the picture.
 */
const enc = new TextEncoder();
const ascii = (s) => enc.encode(String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[^\x20-\x7e]/g, '?'));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function exifSegment({ description, software, keywords }) {
  const d = ascii(description), sw = ascii(software), kw = new Uint8Array((keywords.length + 1) * 2);
  for (let i = 0; i < keywords.length; i++) { const c = keywords.charCodeAt(i); kw[i * 2] = c & 255; kw[i * 2 + 1] = c >> 8; }
  const ents = [[0x010e, 2, d.length + 1, d], [0x0131, 2, sw.length + 1, sw], [0x9c9e, 1, kw.length, kw]];
  const ifdLen = 2 + ents.length * 12 + 4; let off = 8 + ifdLen, dataLen = 0; for (const e of ents) dataLen += e[3].length + (e[1] === 2 ? 1 : 0) + ((e[3].length + 1) & 1);
  const tiff = new Uint8Array(8 + ifdLen + dataLen), dv = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49, 42, 0]); dv.setUint32(4, 8, true); dv.setUint16(8, ents.length, true);
  ents.forEach((e, i) => {
    const p = 10 + i * 12; dv.setUint16(p, e[0], true); dv.setUint16(p + 2, e[1], true); dv.setUint32(p + 4, e[2], true); dv.setUint32(p + 8, off, true);
    tiff.set(e[3], off); off += e[3].length + (e[1] === 2 ? 1 : 0); if (off & 1) off++;
  });
  const head = enc.encode('Exif\0\0'), body = new Uint8Array(head.length + tiff.length); body.set(head); body.set(tiff, head.length);
  return app1(body);
}
function xmpSegment({ description, keywords, url, created }) {
  const xml = `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">`
    + `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="Drift" xmp:BaseURL="${esc(url)}" xmp:CreateDate="${esc(created)}">`
    + `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Drift</rdf:li></rdf:Alt></dc:title><dc:description><rdf:Alt><rdf:li xml:lang="x-default">${esc(description)}</rdf:li></rdf:Alt></dc:description>`
    + `<dc:subject><rdf:Bag>${keywords.map((k) => `<rdf:li>${esc(k)}</rdf:li>`).join('')}</rdf:Bag></dc:subject><dc:source>${esc(url)}</dc:source></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
  const head = enc.encode('http://ns.adobe.com/xap/1.0/\0'), x = enc.encode(xml), body = new Uint8Array(head.length + x.length); body.set(head); body.set(x, head.length);
  return app1(body);
}
function app1(body) { const n = body.length + 2, seg = new Uint8Array(4 + body.length); seg[0] = 0xff; seg[1] = 0xe1; seg[2] = n >> 8; seg[3] = n & 255; seg.set(body, 4); return seg; }

/** meta: { animals: [names], flora: [names], url, created: Date } -> new Blob (image/jpeg); returns the input blob unchanged if it is not a JPEG */
export async function addJpegMeta(blob, meta) {
  try {
    const buf = new Uint8Array(await blob.arrayBuffer());
    if (buf[0] !== 0xff || buf[1] !== 0xd8) return blob;
    const animals = (meta.animals || []).filter(Boolean), flora = (meta.flora || []).filter(Boolean), url = meta.url || '', keywords = [...animals, ...flora];
    const description = 'Drift snapshot. ' + (animals.length ? `Visible animals: ${animals.join(', ')}. ` : '') + (flora.length ? `Reef life: ${flora.join(', ')}. ` : '') + url;
    const segs = [exifSegment({ description, software: `Drift ${url}`, keywords: keywords.join(';') }), xmpSegment({ description, keywords, url, created: (meta.created || new Date()).toISOString() })];
    let at = 2; if (buf[2] === 0xff && buf[3] === 0xe0) at = 4 + ((buf[4] << 8) | buf[5]);   // keep JFIF first
    return new Blob([buf.subarray(0, at), ...segs, buf.subarray(at)], { type: 'image/jpeg' });
  } catch { return blob; }
}
