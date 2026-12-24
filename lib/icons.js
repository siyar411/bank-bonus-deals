// Draws the app's icons (teal tile with a white bank building) as PNG files if they're missing,
// so the app needs no image files to be shipped. Uses only Node's built-in zlib.
const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');

const TEAL = [15, 118, 110];

function crc32(buf) {
  if (zlib.crc32) return zlib.crc32(buf) >>> 0;
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

// shape(x, y) on a 0..1 square returns 'bg' | 'fg' | null (transparent)
function draw(size, rounded) {
  const r = rounded ? 0.22 : 0;
  const inTile = (x, y) => {
    const cx = Math.min(Math.max(x, r), 1 - r), cy = Math.min(Math.max(y, r), 1 - r);
    return r === 0 || (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  const isFg = (x, y) => {                                        // a simple bank building
    if (y >= 0.2 && y <= 0.38 && Math.abs(x - 0.5) <= (y - 0.2) / 0.18 * 0.3) return true;   // roof
    if (y >= 0.4 && y <= 0.44 && Math.abs(x - 0.5) <= 0.28) return true;                     // beam
    if (y >= 0.46 && y <= 0.68 && [0.32, 0.5, 0.68].some((c) => Math.abs(x - c) <= 0.045)) return true; // columns
    if (y >= 0.7 && y <= 0.78 && Math.abs(x - 0.5) <= 0.32) return true;                      // base
    return false;
  };
  const S = 4, raw = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      let a = 0, fg = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const x = (px + (sx + 0.5) / S) / size, y = (py + (sy + 0.5) / S) / size;
        if (inTile(x, y)) { a++; if (isFg(x, y)) fg++; }
      }
      const o = py * (size * 4 + 1) + 1 + px * 4, t = fg / (a || 1);
      for (let i = 0; i < 3; i++) raw[o + i] = Math.round(TEAL[i] * (1 - t) + 255 * t);
      raw[o + 3] = Math.round((a / (S * S)) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function ensureIcons(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const list = [['icon-192.png', 192, true], ['icon-512.png', 512, true], ['maskable-512.png', 512, false],
    ['apple-touch-icon.png', 180, false], ['favicon-32.png', 32, true]];
  for (const [name, size, rounded] of list) {
    const f = path.join(dir, name);
    if (!fs.existsSync(f)) fs.writeFileSync(f, draw(size, rounded));
  }
}
module.exports = { ensureIcons };
