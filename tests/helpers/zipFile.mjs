import { crc32, deflateRawSync } from 'node:zlib';

/**
 * A zip archive as a File. entries maps names to contents, or is a list of
 * { name, data, ...overrides }; the overrides (flags, method, crc, size, stored)
 * forge the headers of damaged and hostile archives.
 */
export function zipFile(entries, { name = 'archive.zip', comment = '', count, directoryOffset } = {}) {
  const list = Array.isArray(entries) ? entries : Object.entries(entries).map(([entryName, data]) => ({ name: entryName, data }));
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const entry of list) {
    const path = Buffer.from(entry.name);
    const data = Buffer.from(entry.data ?? '');
    const method = entry.method ?? (entry.stored ? 0 : 8);
    const packed = method === 8 ? deflateRawSync(data) : data;
    const fields = Buffer.alloc(22);
    fields.writeUInt16LE(entry.flags ?? 0x800, 0);
    fields.writeUInt16LE(method, 2);
    fields.writeUInt32LE(entry.crc ?? crc32(data), 8);
    fields.writeUInt32LE(packed.length, 12);
    fields.writeUInt32LE(entry.size ?? data.length, 16);
    fields.writeUInt16LE(path.length, 20);
    const local = Buffer.concat([Buffer.from('PK\x03\x04\x14\x00', 'latin1'), fields, Buffer.alloc(2), path, packed]);
    const tail = Buffer.alloc(16);
    tail.writeUInt32LE(entry.offset ?? offset, 12);
    directory.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00\x14\x00', 'latin1'), fields, tail, path]));
    parts.push(local);
    offset += local.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(count ?? list.length, 4);
  end.writeUInt16LE(count ?? list.length, 6);
  end.writeUInt32LE(central.length, 8);
  end.writeUInt32LE(directoryOffset ?? offset, 12);
  end.writeUInt16LE(Buffer.byteLength(comment), 16);
  return new File([...parts, central, 'PK\x05\x06', end, comment], name);
}
