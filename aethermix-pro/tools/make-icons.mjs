/**
 * Generate AetherMix Pro PWA PNG icons without dependencies (minimal PNG encoder using node:zlib).
 * Usage: node tools/make-icons.mjs
 */
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

// Design mirrors icons/icon.svg: dark rounded square with cyan level bars and a green centre line.
const BARS = [[76, 216, 80], [128, 176, 160], [180, 116, 280], [232, 196, 120], [284, 86, 340], [336, 156, 200], [388, 226, 60]];
function inRoundedRect(x, y, x0, y0, w, h, r) {
  if (x < x0 || y < y0 || x > x0 + w || y > y0 + h) return false;
  const cx = Math.max(x0 + r, Math.min(x, x0 + w - r));
  const cy = Math.max(y0 + r, Math.min(y, y0 + h - r));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
function render(size, maskable) {
  const px = Buffer.alloc(size * size * 4);
  const ss = 3; // supersampling
  const scale = maskable ? 0.78 : 1; // keep artwork inside the maskable safe zone
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const ux = ((x + (sx + 0.5) / ss) / size) * 512;
          const uy = ((y + (sy + 0.5) / ss) / size) * 512;
          // background
          let cr = 0, cg = 0, cb = 0, ca = 0;
          const inside = maskable ? true : inRoundedRect(ux, uy, 0, 0, 512, 512, 96);
          if (inside) {
            const t = (ux + uy) / 1024;
            cr = 20 - 8 * t; cg = 26 - 10 * t; cb = 38 - 14 * t; ca = 255;
            const dx = (ux - 256) / scale + 256;
            const dy = (uy - 256) / scale + 256;
            for (const [bx, by, bh] of BARS) {
              if (inRoundedRect(dx, dy, bx, by, 28, bh, 14)) { cr = 0; cg = 210; cb = 255; }
            }
            if (dx >= 60 && dx <= 452 && Math.abs(dy - 256) <= 3) { cr = 46 * 0.55 + cr * 0.45; cg = 229 * 0.55 + cg * 0.45; cb = 157 * 0.55 + cb * 0.45; }
          }
          r += cr * ca; g += cg * ca; b += cb * ca; a += ca;
        }
      }
      const i = (y * size + x) * 4;
      px[i] = a ? Math.round(r / a) : 0;
      px[i + 1] = a ? Math.round(g / a) : 0;
      px[i + 2] = a ? Math.round(b / a) : 0;
      px[i + 3] = Math.round(a / (ss * ss));
    }
  }
  return encodePng(size, size, px);
}

mkdirSync(new URL("../icons/", import.meta.url), { recursive: true });
const out = (name, buf) => writeFileSync(new URL("../icons/" + name, import.meta.url), buf);
out("icon-192.png", render(192, false));
out("icon-512.png", render(512, false));
out("icon-maskable-512.png", render(512, true));
console.log("icons written");
