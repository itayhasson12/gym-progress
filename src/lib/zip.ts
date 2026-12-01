// A minimal ZIP writer and reader for the backup file (no dependency).
//
// Files are stored uncompressed ("stored", method 0): photos are already JPEG
// and the JSON is small, so compression would gain little. The reader accepts
// stored entries only, which is what this writer produces. No ZIP64, so the
// whole file must stay under 4 GB. Names are UTF-8 (flag bit 11).
//
// File contents are never copied into one big buffer: the zip is a Blob built
// from the original Blobs, and reading slices the input Blob lazily.

export interface ZipInput {
  name: string;
  data: Blob;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array, crc = 0): number {
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

const MAX_SIZE = 0xffffffff;
const UTF8_FLAG = 0x0800;

function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** Builds a zip Blob from the given files. Names must be unique. */
export async function createZip(files: ZipInput[], modified: Date = new Date()): Promise<Blob> {
  const encoder = new TextEncoder();
  const { time, date } = dosDateTime(modified);
  const parts: BlobPart[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  const seen = new Set<string>();
  let offset = 0;

  for (const file of files) {
    if (seen.has(file.name)) throw new Error(`Duplicate file in zip: ${file.name}`);
    seen.add(file.name);
    const name = encoder.encode(file.name);
    const size = file.data.size;
    if (size > MAX_SIZE || offset > MAX_SIZE) throw new Error('Backup is too large (over 4 GB).');
    const crc = crc32(new Uint8Array(await file.data.arrayBuffer()));

    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, UTF8_FLAG, true);
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);

    const entry = new Uint8Array(46 + name.length);
    const cv = new DataView(entry.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true);
    cv.setUint16(8, UTF8_FLAG, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, name.length, true);
    // extra, comment, disk, internal attrs, external attrs: 0
    cv.setUint32(42, offset, true);
    entry.set(name, 46);

    parts.push(local, file.data);
    central.push(entry);
    offset += local.length + size;
  }

  const centralSize = central.reduce((sum, e) => sum + e.length, 0);
  if (files.length > 0xffff || offset + centralSize > MAX_SIZE) throw new Error('Backup is too large.');
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}

export interface ZipEntry {
  name: string;
  size: number;
  crc: number;
  /** The file's bytes, as a slice of the zip (not read yet). */
  data: Blob;
}

class ZipError extends Error {
  constructor(message: string) {
    super(`Not a valid backup file: ${message}`);
  }
}

/**
 * Lists the files in a zip. Throws if it isn't a zip this app can read.
 * Contents aren't read or checked here; use readEntry for that.
 */
export async function readZip(zip: Blob): Promise<Map<string, ZipEntry>> {
  // The end-of-central-directory record is in the last 22 + 65535 bytes.
  const tailStart = Math.max(0, zip.size - (22 + 0xffff));
  const tail = new Uint8Array(await zip.slice(tailStart).arrayBuffer());
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('not a zip file.');
  const ev = new DataView(tail.buffer, eocd, 22);
  const count = ev.getUint16(10, true);
  const centralSize = ev.getUint32(12, true);
  const centralOffset = ev.getUint32(16, true);
  if (centralOffset + centralSize > zip.size) throw new ZipError('the file is cut off.');

  const centralBytes = new Uint8Array(await zip.slice(centralOffset, centralOffset + centralSize).arrayBuffer());
  const cv = new DataView(centralBytes.buffer);
  const decoder = new TextDecoder();
  const entries = new Map<string, ZipEntry>();
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > centralBytes.length || cv.getUint32(p, true) !== 0x02014b50) throw new ZipError('damaged file list.');
    const flags = cv.getUint16(p + 8, true);
    const method = cv.getUint16(p + 10, true);
    const crc = cv.getUint32(p + 16, true);
    const compressed = cv.getUint32(p + 20, true);
    const size = cv.getUint32(p + 24, true);
    const nameLen = cv.getUint16(p + 28, true);
    const extraLen = cv.getUint16(p + 30, true);
    const commentLen = cv.getUint16(p + 32, true);
    const localOffset = cv.getUint32(p + 42, true);
    const name = decoder.decode(centralBytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue; // folder entry
    if (flags & 0x1) throw new ZipError('it is encrypted.');
    if (method !== 0 || compressed !== size) {
      throw new ZipError('it was re-compressed by another app. Use the original file exported from Gym Progress.');
    }
    const header = new DataView(await zip.slice(localOffset, localOffset + 30).arrayBuffer());
    if (header.byteLength < 30 || header.getUint32(0, true) !== 0x04034b50) throw new ZipError('damaged file entry.');
    const dataStart = localOffset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
    if (dataStart + size > zip.size) throw new ZipError('the file is cut off.');
    entries.set(name, { name, size, crc, data: zip.slice(dataStart, dataStart + size) });
  }
  return entries;
}

/** Reads one entry's bytes and checks them against its checksum. */
export async function readEntry(entry: ZipEntry): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = new Uint8Array(await entry.data.arrayBuffer());
  if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) {
    throw new ZipError(`${entry.name} is damaged.`);
  }
  return bytes;
}
