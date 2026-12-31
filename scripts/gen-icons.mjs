// Generates the extension icons (16/32/48/128 px PNG) with zero deps:
// per-pixel render of the SOLWALL "sun above the wall" mark + minimal PNG encoder.

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");
mkdirSync(outDir, { recursive: true });

// ---- PNG encoding ----

const CRC_TABLE = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- artwork: same shapes as Logo in src/popup/icons.tsx, on a 32-unit grid ----

const GOLD = [255, 185, 56];
const INK = [33, 24, 4];
const STONES = [[5, 18, 15, 22], [17, 18, 27, 22], [5, 24, 11, 28], [13, 24, 27, 28]];

function inside(x, y) {
  const dx = Math.max(7 - x, x - 25, 0);
  const dy = Math.max(7 - y, y - 25, 0);
  if (Math.hypot(dx, dy) > 7) return null;
  if (y <= 16 && Math.hypot(x - 16, y - 16) <= 8) return INK;
  return STONES.some(([x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1) ? INK : GOLD;
}

function render(size) {
  const px = Buffer.alloc(size * size * 4);
  const N = 8; // samples per axis, for clean edges at 16 px
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      let hits = 0;
      for (let s = 0; s < N * N; s++) {
        const c = inside(((x + ((s % N) + 0.5) / N) * 32) / size, ((y + (Math.floor(s / N) + 0.5) / N) * 32) / size);
        if (!c) continue;
        hits++;
        c.forEach((v, k) => (sum[k] += v));
      }
      if (!hits) continue;
      const i = (y * size + x) * 4;
      sum.forEach((v, k) => (px[i + k] = Math.round(v / hits)));
      px[i + 3] = Math.round((hits / (N * N)) * 255);
    }
  }
  return px;
}

for (const size of [16, 32, 48, 128]) {
  writeFileSync(path.join(outDir, `icon${size}.png`), encodePng(size, render(size)));
}
console.log("icons written -> public/icons/");
