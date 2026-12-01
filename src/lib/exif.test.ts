import { describe, expect, it } from 'vitest';
import { parseExifDate, readPhotoDate } from './exif';
import { jerusalemTime } from './week';

interface Tag {
  tag: number;
  text: string;
}

/** A minimal JPEG: SOI, an APP1 Exif segment (IFD0 + Exif IFD), SOS. */
function jpeg(opts: { little: boolean; ifd0?: Tag[]; exif?: Tag[]; before?: number[] }): DataView {
  const { little } = opts;
  const ifd0 = opts.ifd0 ?? [];
  const exif = opts.exif ?? [];
  const tiff: number[] = [];
  const u16 = (n: number) => (little ? [n & 255, n >> 8] : [n >> 8, n & 255]);
  const u32 = (n: number) => {
    const b = [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
    return little ? b.reverse() : b;
  };
  const ifdSize = (n: number) => 2 + n * 12 + 4;
  const ifd0Count = ifd0.length + (exif.length ? 1 : 0);
  const ifd0At = 8;
  const exifAt = ifd0At + ifdSize(ifd0Count);
  let dataAt = exifAt + (exif.length ? ifdSize(exif.length) : 0);
  const data: number[] = [];
  const entry = (t: Tag) => {
    const bytes = [...t.text].map((c) => c.charCodeAt(0)).concat(0);
    const out = [...u16(t.tag), ...u16(2), ...u32(bytes.length)];
    if (bytes.length <= 4) return out.concat(bytes, Array(4 - bytes.length).fill(0));
    const at = dataAt + data.length;
    data.push(...bytes);
    return out.concat(u32(at));
  };
  tiff.push(...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(ifd0At));
  const ifd0Entries = ifd0.map(entry);
  if (exif.length) ifd0Entries.push([...u16(0x8769), ...u16(4), ...u32(1), ...u32(exifAt)]);
  tiff.push(...u16(ifd0Count), ...ifd0Entries.flat(), ...u32(0));
  if (exif.length) tiff.push(...u16(exif.length), ...exif.map(entry).flat(), ...u32(0));
  dataAt = tiff.length;
  tiff.push(...data);
  const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const length = app1.length + 2;
  const bytes = [0xff, 0xd8, ...(opts.before ?? []), 0xff, 0xe1, length >> 8, length & 255, ...app1, 0xff, 0xda, 0, 2];
  return new DataView(new Uint8Array(bytes).buffer);
}

describe('parseExifDate', () => {
  it('reads DateTimeOriginal with its offset (little-endian, as iPhones write)', () => {
    const view = jpeg({
      little: true,
      exif: [
        { tag: 0x9003, text: '2026:11:29 18:05:12' },
        { tag: 0x9011, text: '+02:00' },
      ],
    });
    expect(parseExifDate(view)).toBe(Date.UTC(2026, 10, 29, 16, 5, 12));
  });

  it('reads big-endian files and takes a date without offset as Jerusalem time', () => {
    const view = jpeg({ little: false, exif: [{ tag: 0x9003, text: '2025:07:01 08:30:00' }] });
    expect(parseExifDate(view)).toBe(jerusalemTime('2025-07-01', 8, 30));
  });

  it('falls back to IFD0 DateTime, and skips other segments before APP1', () => {
    const view = jpeg({
      little: true,
      ifd0: [{ tag: 0x0132, text: '2026:01:02 10:00:00' }],
      before: [0xff, 0xe0, 0, 4, 0, 0], // a tiny APP0
    });
    expect(parseExifDate(view)).toBe(jerusalemTime('2026-01-02', 10, 0));
  });

  it('returns undefined for blank dates, no EXIF, or not a JPEG', () => {
    expect(parseExifDate(jpeg({ little: true, exif: [{ tag: 0x9003, text: '0000:00:00 00:00:00' }] }))).toBeUndefined();
    expect(parseExifDate(new DataView(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]).buffer))).toBeUndefined();
    expect(parseExifDate(new DataView(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer))).toBeUndefined();
  });

  it('never throws on a truncated file', async () => {
    const full = jpeg({ little: true, exif: [{ tag: 0x9003, text: '2026:11:29 18:05:12' }] });
    const cut = new Blob([new Uint8Array(full.buffer).slice(0, 30)]);
    await expect(readPhotoDate(cut)).resolves.toBeUndefined();
  });
});
