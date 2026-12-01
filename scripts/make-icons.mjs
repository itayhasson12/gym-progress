// Generates the placeholder app icons in public/ with no dependencies:
// a dumbbell on a dark square, rasterized with 4x4 supersampling and written
// as opaque PNGs (iOS adds its own rounded mask to the touch icon).
//
// Run: npm run icons
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';

const OUT_DIR = new URL('../public/', import.meta.url);
const BACKGROUND = [0x16, 0x16, 0x1a];
const GLYPH = [0xfb, 0x92, 0x3c];
const ANGLE = -Math.PI / 4; // dumbbell rises to the right

// Dumbbell in a 24x24 design grid, centered on (12, 12): [x, y, w, h, radius].
const RECTS = [
  [2, 8.5, 3, 7, 1], // outer plate, left
  [5, 6, 3, 12, 1], // inner plate, left
  [8, 11, 8, 2, 0.6], // handle
  [16, 6, 3, 12, 1], // inner plate, right
  [19, 8.5, 3, 7, 1], // outer plate, right
];

function insideGlyph(u, v) {
  for (const [x, y, w, h, r] of RECTS) {
    const dx = Math.max(Math.abs(u - (x + w / 2)) - (w / 2 - r), 0);
    const dy = Math.max(Math.abs(v - (y + h / 2)) - (h / 2 - r), 0);
    if (dx * dx + dy * dy <= r * r) return true;
  }
  return false;
}

/** @param size pixels; @param glyphScale glyph grid units -> fraction of the icon */
function render(size, glyphScale) {
  const unit = size * glyphScale; // pixels per design-grid unit
  const cos = Math.cos(-ANGLE);
  const sin = Math.sin(-ANGLE);
  const SS = 4;
  const rowBytes = size * 3 + 1;
  const raw = Buffer.alloc(rowBytes * size);
  for (let py = 0; py < size; py++) {
    raw[py * rowBytes] = 0; // PNG filter type: none
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          // Sample point relative to the icon center, in grid units, rotated back.
          const x = (px + (sx + 0.5) / SS - size / 2) / unit;
          const y = (py + (sy + 0.5) / SS - size / 2) / unit;
          const u = x * cos - y * sin + 12;
          const v = x * sin + y * cos + 12;
          if (insideGlyph(u, v)) hits++;
        }
      }
      const a = hits / (SS * SS);
      const o = py * rowBytes + 1 + px * 3;
      for (let c = 0; c < 3; c++) {
        raw[o + c] = Math.round(BACKGROUND[c] * (1 - a) + GLYPH[c] * a);
      }
    }
  }
  return encodePng(size, raw);
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(size, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB (opaque)
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function svgIcon() {
  const hex = (rgb) => '#' + rgb.map((c) => c.toString(16).padStart(2, '0')).join('');
  const rects = RECTS.map(
    ([x, y, w, h, r]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/>`,
  ).join('');
  const deg = (ANGLE * 180) / Math.PI;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">` +
    `<rect width="24" height="24" rx="5.5" fill="${hex(BACKGROUND)}"/>` +
    `<g fill="${hex(GLYPH)}" transform="rotate(${deg} 12 12) translate(12 12) scale(0.8) translate(-12 -12)">` +
    rects +
    `</g></svg>\n`
  );
}

// The glyph's farthest corner is ~10.6 grid units from the center, so 0.034
// puts it at 36% of the icon size. The maskable icon is a little smaller to
// stay well inside the 40%-radius safe zone that Android may crop to.
const ICONS = [
  ['apple-touch-icon-180x180.png', 180, 0.034],
  ['pwa-192x192.png', 192, 0.034],
  ['pwa-512x512.png', 512, 0.034],
  ['maskable-512x512.png', 512, 0.031],
];

mkdirSync(OUT_DIR, { recursive: true });
for (const [name, size, scale] of ICONS) {
  writeFileSync(new URL(name, OUT_DIR), render(size, scale));
  console.log(`wrote public/${name}`);
}
writeFileSync(new URL('favicon.svg', OUT_DIR), svgIcon());
console.log('wrote public/favicon.svg');
