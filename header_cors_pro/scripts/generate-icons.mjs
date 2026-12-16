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
function pointInTri(px, py, ax, ay, bx, by, cx, cy) {
  const v0x = cx - ax, v0y = cy - ay, v1x = bx - ax, v1y = by - ay, v2x = px - ax, v2y = py - ay;
  const d00 = v0x * v0x + v0y * v0y, d01 = v0x * v1x + v0y * v1y, d02 = v0x * v2x + v0y * v2y;
  const d11 = v1x * v1x + v1y * v1y, d12 = v1x * v2x + v1y * v2y;
  const inv = 1 / (d00 * d11 - d01 * d01);
  const u = (d11 * d02 - d01 * d12) * inv, v = (d00 * d12 - d01 * d02) * inv;
  return u >= 0 && v >= 0 && u + v <= 1;
}

// Header, CORS & Redirect Pro: Rich Vivid Teal (#14B8A6 -> #0F766E) + BIG Bold White/Gold Swap Arrows ⇄
function samplePixel(nx, ny) {
  const bgDist = sdRoundedBox(nx, ny, 0.96, 0.96, 0.30);
  if (bgDist > 0.01) return [0, 0, 0, 0];
  const bgAlpha = Math.max(0, Math.min(1, 0.5 - bgDist * 45));

  const t = Math.max(0, Math.min(1, (nx + ny + 2) / 4));
  let r = 20 + (13 - 20) * t;
  let g = 184 + (118 - 184) * t;
  let b = 166 + (110 - 166) * t;

  // Top arrow pointing RIGHT (white)
  const topShaft = sdRoundedBox(nx + 0.14, ny + 0.30, 0.44, 0.11, 0.05) <= 0;
  const topHead = pointInTri(nx, ny, 0.24, -0.62, 0.24, 0.02, 0.72, -0.30);

  // Bottom arrow pointing LEFT (bright lemon-mint)
  const botShaft = sdRoundedBox(nx - 0.14, ny - 0.30, 0.44, 0.11, 0.05) <= 0;
  const botHead = pointInTri(nx, ny, -0.24, -0.02, -0.24, 0.62, -0.72, 0.30);

  if (topShaft || topHead) {
    r = 255; g = 255; b = 255;
  } else if (botShaft || botHead) {
    r = 254; g = 240; b = 138;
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
