// Changes files inside a zip. Firefox keeps its interface in omni.ja, which is a
// zip, so this is how ra3d changes the browser's window without compiling anything.
import { crc32 } from 'node:zlib';

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;

export function listZip(zip) {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== END) end--;
  if (end < 0) throw new Error('Not a zip file');
  const entries = [];
  let at = zip.readUInt32LE(end + 16);
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    if (zip.readUInt32LE(at) !== ENTRY) throw new Error('Damaged zip directory');
    const nameLen = zip.readUInt16LE(at + 28);
    const size = 46 + nameLen + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    const record = Buffer.from(zip.subarray(at, at + size));
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    entries.push({
      name: record.toString('utf8', 46, 46 + nameLen),
      record,
      method: record.readUInt16LE(10),
      data: zip.subarray(start, start + record.readUInt32LE(20)),
    });
    at += size;
  }
  return entries;
}

function newEntry(name, data) {
  const record = Buffer.alloc(46 + Buffer.byteLength(name));
  record.writeUInt32LE(ENTRY, 0);
  record.writeUInt16LE(10, 4); // made by, and needed to read: zip 1.0
  record.writeUInt16LE(10, 6);
  record.writeUInt16LE(0x21, 14); // date: 1980-01-01, the earliest a zip can hold
  record.writeUInt16LE(Buffer.byteLength(name), 28);
  record.write(name, 46);
  return { name, record, method: 0, data };
}

/**
 * @param {Buffer} zip
 * @param {(name: string, read: () => Buffer) => Buffer|undefined} replace new content, or undefined to keep
 * @param {Record<string, Buffer>} added files the zip does not have yet
 */
export function rewriteZip(zip, replace, added = {}) {
  const [bodies, directory] = [[], []];
  let offset = 0;
  const entries = listZip(zip);
  for (const name in added) {
    if (entries.some((e) => e.name === name)) throw new Error(`${name} is already in the zip`);
    entries.push(newEntry(name, added[name]));
  }
  for (const { name, record, method, data } of entries) {
    let content = data;
    const fresh = added[name] ?? replace(name, () => {
      if (method !== 0) throw new Error(`${name} is compressed`); // omni.ja stores files as they are
      return data;
    });
    if (fresh) {
      content = fresh;
      record.writeUInt16LE(0, 10);
      record.writeUInt32LE(crc32(fresh), 16);
      record.writeUInt32LE(fresh.length, 20);
      record.writeUInt32LE(fresh.length, 24);
    }
    record.writeUInt16LE(record.readUInt16LE(8) & ~8, 8); // sizes are in the header, not after the data
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL, 0);
    record.copy(local, 4, 6, 28); // version ... uncompressed size have the same layout in both headers
    local.writeUInt16LE(nameBytes.length, 26);
    record.writeUInt32LE(offset, 42);
    bodies.push(local, nameBytes, content);
    directory.push(record);
    offset += 30 + nameBytes.length + content.length;
  }
  const dir = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...bodies, dir, end]);
}
