import { describe, expect, it } from 'vitest';
import { crc32, createZip, readEntry, readZip } from './zip';

const text = (s: string) => new Blob([s]);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe('crc32', () => {
  it('matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});

describe('zip', () => {
  it('round-trips files, including UTF-8 names, empty and binary files', async () => {
    const binary = new Uint8Array(70_000).map((_, i) => (i * 31) % 256);
    const zip = await createZip([
      { name: 'backup.json', data: text('{"a":"שלום"}') },
      { name: 'files/תמונה.jpg', data: new Blob([binary]) },
      { name: 'empty.txt', data: new Blob([]) },
    ]);
    const entries = await readZip(zip);
    expect([...entries.keys()]).toEqual(['backup.json', 'files/תמונה.jpg', 'empty.txt']);
    expect(decode(await readEntry(entries.get('backup.json')!))).toBe('{"a":"שלום"}');
    expect(await readEntry(entries.get('files/תמונה.jpg')!)).toEqual(binary);
    expect((await readEntry(entries.get('empty.txt')!)).length).toBe(0);
  });

  it('starts with a local file header and ends with the end record', async () => {
    const bytes = new Uint8Array(await (await createZip([{ name: 'a', data: text('x') }])).arrayBuffer());
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect([...bytes.slice(-22, -18)]).toEqual([0x50, 0x4b, 0x05, 0x06]);
  });

  it('rejects files that are not zips', async () => {
    await expect(readZip(text('hello'))).rejects.toThrow(/not a zip/);
  });

  it('rejects a cut-off file', async () => {
    const zip = await createZip([{ name: 'a', data: text('x'.repeat(1000)) }]);
    await expect(readZip(zip.slice(0, 500))).rejects.toThrow();
  });

  it('detects damaged contents', async () => {
    const zip = new Uint8Array(await (await createZip([{ name: 'a', data: text('hello world') }])).arrayBuffer());
    zip[33] = zip[33]! ^ 0xff; // a byte inside the file data (header is 30 + 1 name byte)
    const entry = (await readZip(new Blob([zip]))).get('a')!;
    await expect(readEntry(entry)).rejects.toThrow(/damaged/);
  });

  it('refuses duplicate names', async () => {
    await expect(createZip([{ name: 'a', data: text('1') }, { name: 'a', data: text('2') }])).rejects.toThrow();
  });
});
