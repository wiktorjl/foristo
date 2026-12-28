// Reads zip archives without a library. Only what is asked for is read from the
// file and inflated, each entry up to a limit its reader sets, so an archive
// that unpacks to far more than it claims costs nothing.

import { brand } from '../../../shared/branding.mjs';

const END = 0x06054b50, ENTRY = 0x02014b50, LOCAL = 0x04034b50;
const END_BYTES = 22;
const MAX_ENTRIES = 20_000;
const MAX_DIRECTORY_BYTES = 16 * 1024 * 1024;
const UTF8_NAMES = 1 << 11;

const damaged = (detail) => new Error(`This file is damaged: ${detail}. Nothing was imported. Save or export it again from the app that made it.`);
const bytesOf = async (blob, start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer());
const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

let crcTable;
function crc32(bytes) {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    return value;
  });
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[index]) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

function inflater() {
  try { return new DecompressionStream('deflate-raw'); }
  catch { throw new Error('This browser cannot open compressed map files. Update it, or use a current version of Chrome, Edge, Firefox or Safari.'); }
}

// Entry names use /, also from archivers that write \. A name that is absolute
// or climbs out of the archive never belongs to a map.
function cleanName(name) {
  const path = name.replaceAll('\\', '/');
  return !path || path.includes('\0') || /^(?:\/|[a-z]:)/i.test(path) || path.split('/').includes('..') ? null : path;
}

/**
 * The archive in a Blob: { names, has(name), size(name), read(name,
 * limit) }. read resolves to the entry's bytes.
 * @param {Blob} blob
 */
export async function openZip(blob) {
  // The end record is the last thing in the file, before a comment of up to 64 KiB.
  const tailStart = Math.max(0, blob.size - END_BYTES - 0xffff);
  const tail = await bytesOf(blob, tailStart, blob.size);
  const view = viewOf(tail);
  let at = tail.length - END_BYTES;
  while (at >= 0 && !(view.getUint32(at, true) === END && at + END_BYTES + view.getUint16(at + 20, true) <= tail.length)) at--;
  if (at < 0) throw damaged('the end of its zip archive is missing');
  const count = view.getUint16(at + 10, true);
  const directorySize = view.getUint32(at + 12, true);
  const directoryStart = view.getUint32(at + 16, true);
  if (count === 0xffff || directorySize === 0xffffffff || directoryStart === 0xffffffff) {
    throw new Error(`This file uses the zip64 format for very large archives, which ${brand.name} cannot read. Save it again without large attachments.`);
  }
  if (view.getUint16(at + 4, true) || view.getUint16(at + 8, true) !== count) throw damaged('it is one part of a divided zip archive');
  if (count > MAX_ENTRIES || directorySize > MAX_DIRECTORY_BYTES) throw new Error(`This archive holds more than ${MAX_ENTRIES.toLocaleString('en-US')} files, more than a mind map should. Nothing was imported.`);
  if (directoryStart + directorySize > tailStart + at) throw damaged('the list of files in its zip archive is incomplete');

  const directory = await bytesOf(blob, directoryStart, directoryStart + directorySize);
  const records = viewOf(directory);
  const entries = new Map();
  let offset = 0;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > directory.length || records.getUint32(offset, true) !== ENTRY) throw damaged('the list of files in its zip archive is broken');
    const flags = records.getUint16(offset + 8, true);
    const nameLength = records.getUint16(offset + 28, true);
    const nameBytes = directory.subarray(offset + 46, offset + 46 + nameLength);
    const name = cleanName(new TextDecoder(flags & UTF8_NAMES ? 'utf-8' : 'windows-1252').decode(nameBytes));
    const entry = { encrypted: Boolean(flags & 1), method: records.getUint16(offset + 10, true), crc: records.getUint32(offset + 16, true),
      compressed: records.getUint32(offset + 20, true), size: records.getUint32(offset + 24, true), start: records.getUint32(offset + 42, true), nameLength };
    offset += 46 + nameLength + records.getUint16(offset + 30, true) + records.getUint16(offset + 32, true);
    if (name === null || name.endsWith('/')) continue;
    // Two apps could read different ones of them.
    if (entries.has(name)) throw damaged(`it holds two files named “${name.slice(0, 80)}”`);
    entries.set(name, entry);
  }
  // Entries that share bytes are how small archives unpack to enormous ones.
  let previousEnd = 0;
  for (const entry of [...entries.values()].sort((a, b) => a.start - b.start)) {
    if (entry.start < previousEnd) throw damaged('files in its zip archive overlap');
    previousEnd = entry.start + 30 + entry.nameLength + entry.compressed;
    if (previousEnd > directoryStart) throw damaged('its zip archive is incomplete');
  }

  async function read(name, limit) {
    const entry = entries.get(name);
    if (!entry) throw damaged(`“${name}” is missing`);
    if (entry.encrypted) throw new Error('This file is protected with a password. Remove the password in the app that made it, save it, then import it again.');
    if (entry.size > limit) throw new Error(`“${name}” in this file is too large to import (more than ${Math.floor(limit / 1024 / 1024)} MB).`);
    if (entry.method !== 0 && entry.method !== 8) throw new Error(`This file uses a kind of compression that ${brand.name} cannot read. Save it again with the app that made it.`);
    const header = await bytesOf(blob, entry.start, entry.start + 30);
    if (header.length < 30 || viewOf(header).getUint32(0, true) !== LOCAL) throw damaged(`“${name}” cannot be found in its zip archive`);
    const start = entry.start + 30 + viewOf(header).getUint16(26, true) + viewOf(header).getUint16(28, true);
    const packed = blob.slice(start, start + entry.compressed);
    if (start + entry.compressed > directoryStart || (entry.method === 0 && entry.compressed !== entry.size)) throw damaged(`“${name}” is incomplete`);
    const bytes = entry.method === 0 ? new Uint8Array(await packed.arrayBuffer()) : await inflate(packed, entry.size, name);
    if (crc32(bytes) !== entry.crc) throw damaged(`“${name}” does not match its checksum`);
    return bytes;
  }
  return { names: [...entries.keys()], has: (name) => entries.has(name), size: (name) => entries.get(name)?.size ?? 0, read };
}

// Stops at the first byte beyond the size the archive declares.
async function inflate(packed, size, name) {
  const result = new Uint8Array(size);
  const reader = packed.stream().pipeThrough(inflater()).getReader();
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > size) throw damaged(`“${name}” unpacks to more than it declares`);
      result.set(value, length);
      length += value.length;
    }
  } catch (error) {
    reader.cancel().catch(() => {});
    throw error instanceof TypeError ? damaged(`“${name}” cannot be unpacked`) : error;
  }
  if (length !== size) throw damaged(`“${name}” is incomplete`);
  return result;
}
