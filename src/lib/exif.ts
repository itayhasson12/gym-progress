// Reads when a JPEG photo was taken from its EXIF data, with no dependency.
// iOS hands web pages a JPEG when a photo is picked with accept="image/*"
// (it converts HEIC), and keeps the capture date in it.

import type { EpochMs } from '../db/types';
import { jerusalemTime } from './week';

const TAG_EXIF_IFD = 0x8769;
const TAG_DATE_TIME = 0x0132; // last modified, in IFD0
const TAG_DATE_TIME_ORIGINAL = 0x9003; // when it was taken, in the Exif IFD
const TAG_OFFSET_TIME_ORIGINAL = 0x9011; // e.g. "+02:00"
const TYPE_ASCII = 2;
const TYPE_LONG = 4;

/** EXIF sits near the start of the file; no need to read a whole photo. */
const HEAD_BYTES = 256 * 1024;

/** When the photo was taken, or undefined if the file doesn't say. */
export async function readPhotoDate(file: Blob): Promise<EpochMs | undefined> {
  try {
    return parseExifDate(new DataView(await file.slice(0, HEAD_BYTES).arrayBuffer()));
  } catch {
    return undefined; // a damaged or unusual file: just no date
  }
}

/** The JPEG's EXIF capture date. Exported for tests. */
export function parseExifDate(view: DataView): EpochMs | undefined {
  const tiff = findExifTiff(view);
  if (tiff === undefined) return undefined;
  const little = view.getUint16(tiff) === 0x4949; // "II"
  const u16 = (at: number) => view.getUint16(at, little);
  const u32 = (at: number) => view.getUint32(at, little);
  if (u16(tiff + 2) !== 42) return undefined;

  /** Tag → entry offset, for one IFD. */
  const readIfd = (offset: number): Map<number, number> => {
    const entries = new Map<number, number>();
    const start = tiff + offset;
    const count = u16(start);
    for (let i = 0; i < count; i++) {
      const entry = start + 2 + i * 12;
      entries.set(u16(entry), entry);
    }
    return entries;
  };
  const ascii = (entry: number | undefined): string | undefined => {
    if (entry === undefined || u16(entry + 2) !== TYPE_ASCII) return undefined;
    const length = u32(entry + 4);
    const at = length <= 4 ? entry + 8 : tiff + u32(entry + 8);
    let text = '';
    for (let i = 0; i < length; i++) {
      const c = view.getUint8(at + i);
      if (c === 0) break;
      text += String.fromCharCode(c);
    }
    return text;
  };

  const ifd0 = readIfd(u32(tiff + 4));
  const exifPointer = ifd0.get(TAG_EXIF_IFD);
  const exif = exifPointer !== undefined && u16(exifPointer + 2) === TYPE_LONG ? readIfd(u32(exifPointer + 8)) : undefined;

  const original = toEpoch(ascii(exif?.get(TAG_DATE_TIME_ORIGINAL)), ascii(exif?.get(TAG_OFFSET_TIME_ORIGINAL)));
  return original ?? toEpoch(ascii(ifd0.get(TAG_DATE_TIME)), undefined);
}

/** Offset of the TIFF header inside the JPEG's APP1 "Exif" segment. */
function findExifTiff(view: DataView): number | undefined {
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return undefined; // not a JPEG
  let at = 2;
  while (at + 4 <= view.byteLength) {
    if (view.getUint8(at) !== 0xff) return undefined;
    const marker = view.getUint8(at + 1);
    if (marker === 0xda || marker === 0xd9) return undefined; // image data starts: no EXIF
    const length = view.getUint16(at + 2);
    const isExif =
      marker === 0xe1 &&
      at + 10 <= view.byteLength &&
      view.getUint32(at + 4) === 0x45786966 && // "Exif"
      view.getUint16(at + 8) === 0;
    if (isExif) return at + 10;
    at += 2 + length;
  }
  return undefined;
}

/**
 * "2026:11:29 18:05:12" in the camera's local time. With an offset ("+02:00")
 * that's exact; without one, it's taken as Jerusalem time.
 */
function toEpoch(text: string | undefined, offset: string | undefined): EpochMs | undefined {
  const m = text && /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(text);
  if (!m) return undefined;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  if (y < 1990 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return undefined;
  const o = offset && /^([+-])(\d{2}):(\d{2})$/.exec(offset);
  if (o) {
    const minutes = (Number(o[2]) * 60 + Number(o[3])) * (o[1] === '-' ? -1 : 1);
    return Date.UTC(y, mo - 1, d, h, mi, s) - minutes * 60_000;
  }
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  return jerusalemTime(date, h, mi) + s * 1000;
}
