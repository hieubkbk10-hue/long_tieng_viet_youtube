import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SIZES = [16, 32, 48, 128];
const OUT_DIR = path.resolve(__dirname, '..', 'icons');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}
function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))]);
}
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax, pay = py - ay, bax = bx - ax, bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

// TransPro: Bold Diagonal Two-Tone Split (Sky Blue #0EA5E9 left + Vivid Orange #F97316 right) + BIG A / V
function samplePixel(nx, ny) {
  const bgDist = sdRoundedBox(nx, ny, 0.96, 0.96, 0.30);
  if (bgDist > 0.01) return [0, 0, 0, 0];
  const bgAlpha = Math.max(0, Math.min(1, 0.5 - bgDist * 45));

  // Diagonal split line: top-left Sky Cyan, bottom-right Bright Tangerine Orange
  const isRightHalf = nx + ny * 0.45 > 0.04;
  let r = isRightHalf ? 249 : 14;
  let g = isRightHalf ? 115 : 165;
  let b = isRightHalf ? 22 : 233;

  // Big bold "A" on top-left
  const stroke = 0.095;
  const aLeft = sdSegment(nx, ny, -0.64, 0.06, -0.38, -0.58) <= stroke;
  const aRight = sdSegment(nx, ny, -0.38, -0.58, -0.12, 0.06) <= stroke;
  const aBar = sdSegment(nx, ny, -0.56, -0.14, -0.20, -0.14) <= stroke * 0.85;

  // Big bold "V" on bottom-right
  const vLeft = sdSegment(nx, ny, 0.14, -0.04, 0.40, 0.58) <= stroke;
  const vRight = sdSegment(nx, ny, 0.40, 0.58, 0.66, -0.04) <= stroke;

  if (aLeft || aRight || aBar || vLeft || vRight) {
    r = 255; g = 255; b = 255;
  }
  return [r, g, b, bgAlpha * 255];
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const ss = 5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const [pr, pg, pb, pa] = samplePixel(((x + (sx + 0.5) / ss) / size) * 2 - 1, ((y + (sy + 0.5) / ss) / size) * 2 - 1);
          r += pr * (pa / 255); g += pg * (pa / 255); b += pb * (pa / 255); a += pa;
        }
      }
      const n = ss * ss, avgA = a / n, idx = (y * size + x) * 4;
      if (avgA > 0.01) {
        buf[idx] = Math.round(Math.min(255, (r / n) / (avgA / 255)));
        buf[idx + 1] = Math.round(Math.min(255, (g / n) / (avgA / 255)));
        buf[idx + 2] = Math.round(Math.min(255, (b / n) / (avgA / 255)));
        buf[idx + 3] = Math.round(Math.min(255, avgA));
      }
    }
  }
  return encodePng(size, size, buf);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const size of SIZES) {
  const png = renderIcon(size);
  const filePath = path.join(OUT_DIR, `icon-${size}.png`);
  fs.writeFileSync(filePath, png);
  console.log(`Generated ${filePath} (${png.length} bytes)`);
}
