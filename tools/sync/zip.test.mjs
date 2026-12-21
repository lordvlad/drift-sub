import { describe, test, expect } from 'bun:test';
import { MemoryDriver } from '../../src/sync/driver.js';
import { crc32, makeZip, makeZipStored, readZip, zipFolder, unzipToFolder, saveBlobAs, pickZipFile } from '../../src/sync/zip.js';

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);
const rejects = async (p, re) => { try { await p; } catch (e) { expect(e.message).toMatch(re); return; } throw new Error('did not reject'); };
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

describe('crc32', () => {
  test('known values', () => {
    expect(crc32(new Uint8Array(0))).toBe(0);
    expect(crc32(enc('123456789'))).toBe(0xCBF43926);
    expect(crc32(enc('The quick brown fox jumps over the lazy dog'))).toBe(0x414FA339);
  });
});

describe('zip round trip', () => {
  test('empty file, small, unicode name, 5 MB', async () => {
    const big = new Uint8Array(5 * 1024 * 1024); let s = 12345; for (let i = 0; i < big.length; i++) { s = (s * 1103515245 + 12345) >>> 0; big[i] = s >>> 24; }
    const entries = [
      { name: 'empty.bin', bytes: new Uint8Array(0) },
      { name: 'a.json', bytes: enc('{"a":1}') },
      { name: 'Ünï/çödé-日本語-🐋.txt', bytes: enc('wal') },
      { name: 'chunks/big.bin', bytes: big },
    ];
    const z = await makeZip(entries);
    const back = await readZip(z);
    expect(back.map((e) => e.name)).toEqual(entries.map((e) => e.name));
    for (let i = 0; i < entries.length; i++) expect(same(back[i].bytes, entries[i].bytes)).toBe(true);
  });
  test('output is deterministic and the sync variant matches', async () => {
    const e = [{ name: 'a.json', bytes: enc('x') }];
    expect(same(await makeZip(e), makeZipStored(e))).toBe(true);
  });
  test('deflate entry: json shrinks, jpeg-like stays stored', async () => {
    const json = enc(JSON.stringify(Array.from({ length: 2000 }, (_, i) => ({ id: i, k: 'fauna:orca', stars: 3 }))));
    const bin = new Uint8Array(4000); for (let i = 0; i < bin.length; i++) bin[i] = (i * 7919) & 255;
    const entries = [{ name: 'log-a-1.jsonl', bytes: json }, { name: 'chunks/x.bin', bytes: bin }, { name: 'tiny.json', bytes: enc('') }];
    const plain = await makeZip(entries), packed = await makeZip(entries, { deflate: true });
    expect(packed.length).toBeLessThan(plain.length - json.length / 2);
    const back = await readZip(packed);
    for (let i = 0; i < entries.length; i++) expect(same(back[i].bytes, entries[i].bytes)).toBe(true);
    // the deflated entry carries method 8 in its central record, the others 0
    const text = new TextDecoder('latin1').decode(packed), cd = text.indexOf('PK\x01\x02');
    expect(packed[cd + 10]).toBe(8);
  });
  test('reads an archive written with a data descriptor (flag bit 3, local sizes 0)', async () => {
    const z = makeZipStored([{ name: 'a.txt', bytes: enc('hello') }]);
    z[6] |= 0x08; // local flags: data descriptor
    z.fill(0, 14, 26); // crc and sizes of the local header are zero, the central directory holds the truth
    expect(dec((await readZip(z))[0].bytes)).toBe('hello');
  });
  test('directory entries are skipped', async () => {
    const z = makeZipStored([{ name: 'dir/', bytes: new Uint8Array(0) }, { name: 'dir/a.txt', bytes: enc('1') }]);
    expect((await readZip(z)).map((e) => e.name)).toEqual(['dir/a.txt']);
  });
  test('zip with trailing comment and junk-free EOCD search', async () => {
    const z = makeZipStored([{ name: 'a.txt', bytes: enc('1') }]);
    const c = new Uint8Array(z.length + 5); c.set(z); c[z.length - 2] = 5; c.set(enc('hello'), z.length); // comment length 5
    expect(dec((await readZip(c))[0].bytes)).toBe('1');
  });
  test('reads a zip made by the system zip tool (deflate, data descriptors absent)', async () => {
    const proc = Bun.spawnSync(['sh', '-c', 'cd $(mktemp -d) && printf "hello hello hello hello" > a.txt && mkdir sub && printf "xyz" > sub/b.bin && zip -q -r - a.txt sub']);
    if (proc.exitCode !== 0) return; // no zip binary on this machine
    const back = await readZip(new Uint8Array(proc.stdout));
    expect(back.map((e) => e.name).sort()).toEqual(['a.txt', 'sub/b.bin']);
    expect(dec(back.find((e) => e.name === 'a.txt').bytes)).toBe('hello hello hello hello');
  });
});

describe('malformed input', () => {
  test('corrupted data fails the crc', async () => {
    const z = makeZipStored([{ name: 'a.txt', bytes: enc('hello world') }]);
    z[30 + 5 + 3] ^= 0xFF;
    await rejects(readZip(z), /^zip: bad crc/);
  });
  test('truncated at every length never hangs and always rejects', async () => {
    const z = makeZipStored([{ name: 'a.txt', bytes: enc('hello world') }, { name: 'b.txt', bytes: enc('second') }]);
    for (let n = 0; n < z.length; n++) await rejects(readZip(z.slice(0, n)), /zip:/);
  });
  test('garbage', async () => {
    await rejects(readZip(new Uint8Array(0)), /zip:/);
    await rejects(readZip(enc('not a zip file at all, just some text, long enough')), /zip:/);
    const junk = new Uint8Array(1000).fill(0x50);
    await rejects(readZip(junk), /zip:/);
  });
  test('random corruption of the header area never throws anything but zip errors', async () => {
    const z = makeZipStored([{ name: 'a.txt', bytes: enc('hello world') }, { name: 'dir/b.txt', bytes: enc('second') }]);
    let s = 7;
    for (let k = 0; k < 400; k++) {
      const c = z.slice(); s = (s * 1103515245 + 12345) >>> 0;
      c[s % c.length] = (s >>> 8) & 255;
      try { await readZip(c); } catch (e) { expect(e.message).toMatch(/^zip:/); }
    }
  });
  test('central directory pointing out of bounds', async () => {
    const z = makeZipStored([{ name: 'a.txt', bytes: enc('hi') }]);
    const dv = new DataView(z.buffer); dv.setUint32(z.length - 6, 0xFFFFFF00, true);
    await rejects(readZip(z), /zip:/);
  });
  test('entry count larger than the directory', async () => {
    const z = makeZipStored([{ name: 'a.txt', bytes: enc('hi') }]);
    const dv = new DataView(z.buffer); dv.setUint16(z.length - 12, 500, true); dv.setUint16(z.length - 10, 500, true);
    await rejects(readZip(z), /zip:/);
  });
  test('maxBytes rejects a zip bomb, also when the central directory lies', async () => {
    const zeros = new Uint8Array(3 * 1024 * 1024);
    const z = await makeZip([{ name: 'z.json', bytes: zeros }], { deflate: true });
    expect(z.length).toBeLessThan(20000);
    await rejects(readZip(z, { maxBytes: 1024 * 1024 }), /zip bomb|larger than/);
    // declared size smaller than the real inflated size
    const dv = new DataView(z.buffer);
    const cd = z.length - 22 - (46 + 6), liar = z.slice();
    expect(dv.getUint32(cd, true)).toBe(0x02014b50);
    new DataView(liar.buffer).setUint32(cd + 24, 1000, true);
    await rejects(readZip(liar), /zip:/);
    expect((await readZip(z))[0].bytes.length).toBe(zeros.length);
  });
});

describe('zipFolder / unzipToFolder', () => {
  const fill = async () => {
    const d = new MemoryDriver('src');
    await d.create('snap-a-1.json', enc('{"s":1}'));
    await d.append('log-a-1.jsonl', enc('{"seq":1}\n'));
    await d.create('chunks/h1.bin', Uint8Array.from([1, 2, 3]));
    await d.create('chunks/h2.bin', new Uint8Array(0));
    return d;
  };
  test('folder -> zip -> folder', async () => {
    const src = await fill(), prog = [];
    const z = await zipFolder(src, { onProgress: (p) => prog.push(p.done + '/' + p.total) });
    expect(prog).toEqual(['1/4', '2/4', '3/4', '4/4']);
    expect((await readZip(z)).map((e) => e.name).sort()).toEqual(['DriftSync/chunks/h1.bin', 'DriftSync/chunks/h2.bin', 'DriftSync/log-a-1.jsonl', 'DriftSync/snap-a-1.json']);
    const dst = new MemoryDriver('dst');
    expect(await unzipToFolder(z, dst)).toBe(4);
    expect([...dst.files.keys()].sort()).toEqual([...src.files.keys()].sort());
    for (const [k, f] of src.files) expect(same(dst.files.get(k).bytes, f.bytes)).toBe(true);
  });
  test('existing files are kept (EEXIST ignored)', async () => {
    const z = await zipFolder(await fill());
    const dst = new MemoryDriver('dst'); await dst.create('snap-a-1.json', enc('mine'));
    expect(await unzipToFolder(z, dst)).toBe(3);
    expect(dec(dst.files.get('snap-a-1.json').bytes)).toBe('mine');
  });
  test('any single top-level folder name is stripped; no wrapper works too', async () => {
    const a = new MemoryDriver(); await unzipToFolder(makeZipStored([{ name: 'My Backup/snap-a-1.json', bytes: enc('1') }, { name: 'My Backup/chunks/c.bin', bytes: enc('2') }]), a);
    expect([...a.files.keys()].sort()).toEqual(['chunks/c.bin', 'snap-a-1.json']);
    const b = new MemoryDriver(); await unzipToFolder(makeZipStored([{ name: 'snap-a-1.json', bytes: enc('1') }, { name: 'chunks/c.bin', bytes: enc('2') }]), b);
    expect([...b.files.keys()].sort()).toEqual(['chunks/c.bin', 'snap-a-1.json']);
    const c = new MemoryDriver(); await unzipToFolder(makeZipStored([{ name: 'chunks/c.bin', bytes: enc('2') }]), c);
    expect([...c.files.keys()]).toEqual(['chunks/c.bin']);
  });
  test('malicious and foreign names are ignored', async () => {
    const z = makeZipStored([
      { name: 'DriftSync/snap-a-1.json', bytes: enc('ok') },
      { name: 'DriftSync/../evil.json', bytes: enc('x') },
      { name: 'DriftSync/chunks/../../evil2.json', bytes: enc('x') },
      { name: '../evil3.json', bytes: enc('x') },
      { name: '/abs/evil4.json', bytes: enc('x') },
      { name: 'DriftSync/snap-a-1 (conflicted copy).json', bytes: enc('x') },
      { name: 'DriftSync/snap-a-1 (1).json', bytes: enc('x') },
      { name: 'DriftSync/a/b/c.json', bytes: enc('x') },
      { name: 'DriftSync/.hidden', bytes: enc('x') },
      { name: 'DriftSync\\winpath.json', bytes: enc('ok2') },
      { name: '__MACOSX/DriftSync/._snap-a-1.json', bytes: enc('x') },
    ]);
    const d = new MemoryDriver();
    expect(await unzipToFolder(z, d)).toBe(2);
    expect([...d.files.keys()].sort()).toEqual(['snap-a-1.json', 'winpath.json']);
  });
  test('a zip bomb is refused before anything is written', async () => {
    const z = await makeZip([{ name: 'DriftSync/a.json', bytes: new Uint8Array(2 * 1024 * 1024) }], { deflate: true });
    const d = new MemoryDriver();
    await rejects(unzipToFolder(z, d, { maxBytes: 1000 }), /zip bomb|larger than/);
    expect(d.files.size).toBe(0);
  });
  test('driver errors other than EEXIST propagate', async () => {
    const z = await zipFolder(await fill()); const d = new MemoryDriver(); d.inject.full = true;
    await expect(unzipToFolder(z, d)).rejects.toMatchObject({ code: 'ENOSPC' });
  });
});

describe('browser glue is inert at import', () => {
  test('exported but not run', () => {
    expect(typeof saveBlobAs).toBe('function');
    expect(typeof pickZipFile).toBe('function');
    expect(typeof document).toBe('undefined');
  });
});
