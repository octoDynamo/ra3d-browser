import { expect, test } from 'vitest';
import { crc32 } from 'node:zlib';
import { listZip, rewriteZip } from '../scripts/zip.mjs';

function makeZip(files) {
  const [bodies, dirs] = [[], []];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const dir = Buffer.alloc(46 + name.length);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt32LE(crc32(data), 16);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE(offset, 42);
    dir.write(name, 46);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    local.write(name, 30);
    bodies.push(local, data);
    dirs.push(dir);
    offset += local.length + data.length;
  }
  const dir = Buffer.concat(dirs);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(dirs.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...bodies, dir, end]);
}
const read = (zip) => Object.fromEntries(listZip(zip).map((e) => [e.name, e.data.toString()]));

test('replaces one file and keeps the others', () => {
  const zip = makeZip({ 'a.txt': 'aaa', 'brand.ftl': 'LibreWolf', 'z.txt': 'zzz' });
  const out = rewriteZip(zip, (name, get) =>
    name === 'brand.ftl' ? Buffer.from(get().toString().replace('LibreWolf', 'ra3d')) : undefined);
  expect(read(out)).toEqual({ 'a.txt': 'aaa', 'brand.ftl': 'ra3d', 'z.txt': 'zzz' });
  expect(listZip(out)[1].record.readUInt32LE(16)).toBe(crc32(Buffer.from('ra3d')));
});
test('adds a file, and refuses to add one that is already there', () => {
  const zip = makeZip({ 'a.txt': 'aaa' });
  const out = rewriteZip(zip, () => undefined, { 'dir/new.js': Buffer.from('let x = "é";') });
  expect(read(out)).toEqual({ 'a.txt': 'aaa', 'dir/new.js': 'let x = "é";' });
  expect(listZip(out)[1].record.readUInt32LE(16)).toBe(crc32(Buffer.from('let x = "é";')));
  expect(() => rewriteZip(zip, () => undefined, { 'a.txt': Buffer.from('b') })).toThrow('already');
});
