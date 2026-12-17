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
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const e0x = bx - ax, e0y = by - ay;
  const e1x = cx - bx, e1y = cy - by;
  const e2x = ax - cx, e2y = ay - cy;
  const v0x = px - ax, v0y = py - ay;
  const v1x = px - bx, v1y = py - by;
  const v2x = px - cx, v2y = py - cy;

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const pq0x = v0x - e0x * clamp01((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y));
  const pq0y = v0y - e0y * clamp01((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y));
  const pq1x = v1x - e1x * clamp01((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y));
  const pq1y = v1y - e1y * clamp01((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y));
  const pq2x = v2x - e2x * clamp01((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y));
  const pq2y = v2y - e2y * clamp01((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y));

  const s = Math.sign(e0x * e2y - e0y * e2x);
  const d0 = [pq0x * pq0x + pq0y * pq0y, s * (v0x * e0y - v0y * e0x)];
  const d1 = [pq1x * pq1x + pq1y * pq1y, s * (v1x * e1y - v1y * e1x)];
  const d2 = [pq2x * pq2x + pq2y * pq2y, s * (v2x * e2y - v2y * e2x)];
  const minD0 = Math.min(d0[0], d1[0], d2[0]);
  const minD1 = Math.min(d0[1], d1[1], d2[1]);
  return -Math.sqrt(minD0) * Math.sign(minD1);
}

// StreamVault Pro Icon: Indigo-to-Cobalt squircle with overhead bevel + crisp white Play-Download emblem
function samplePixel(nx, ny) {
  const bgDist = sdRoundedBox(nx, ny, 0.94, 0.94, 0.34);
  if (bgDist > 0.02) return [0, 0, 0, 0];
  const bgAlpha = Math.max(0, Math.min(1, 0.5 - bgDist * 48));

  // Diagonal gradient: Electric Indigo (#4F46E5) -> Vivid Cobalt (#2563EB) -> Sky Accent (#0EA5E9)
  const t = Math.max(0, Math.min(1, (nx * 0.45 + ny * 0.85 + 1.1) / 2.2));
  let r = 79 + (28 - 79) * t;
  let g = 70 + (116 - 70) * t;
  let b = 229 + (242 - 229) * t;

  // Overhead light top specular sheen (Refactoring UI RUI-082)
  if (ny < -0.52 && bgDist > -0.10) {
    const rim = Math.max(0, 1 - Math.abs(bgDist + 0.04) * 16) * 0.24;
    r += (255 - r) * rim;
    g += (255 - g) * rim;
    b += (255 - b) * rim;
  }

  // Subtle radial glow behind glyph
  const glowDist = Math.hypot(nx, ny + 0.08);
  const glow = Math.max(0, 1 - glowDist * 1.15) * 0.16;
  r += (180 - r) * glow;
  g += (210 - g) * glow;
  b += (255 - b) * glow;

  // Glyph: Clean Play-frame + Bold Downward Arrow + Sleek Base Bar
  // Upper Play/Stream chevron (rounded triangle pointing right-down fused into a bold download arrow)
  const shaft = sdRoundedBox(nx, ny + 0.24, 0.145, 0.32, 0.075);
  const arrowHead = sdTriangle(nx, ny, -0.44, -0.02, 0.44, -0.02, 0.0, 0.42) - 0.045;
  const playDot = Math.hypot(nx - 0.46, ny + 0.46) - 0.105; // Accent live-stream pulse dot
  const baseTray = sdRoundedBox(nx, ny - 0.58, 0.52, 0.095, 0.085);

  const glyphDist = Math.min(shaft, arrowHead, baseTray);

  // Soft drop shadow beneath glyph
  const shadowShaft = sdRoundedBox(nx, ny + 0.16, 0.15, 0.32, 0.08);
  const shadowHead = sdTriangle(nx, ny - 0.08, -0.44, -0.02, 0.44, -0.02, 0.0, 0.42) - 0.05;
  const shadowTray = sdRoundedBox(nx, ny - 0.65, 0.52, 0.095, 0.085);
  const shadowDist = Math.min(shadowShaft, shadowHead, shadowTray);
  if (shadowDist < 0.06 && glyphDist > 0) {
    const sh = Math.max(0, (0.06 - shadowDist) / 0.06) * 0.22;
    r *= 1 - sh;
    g *= 1 - sh;
    b *= 1 - sh;
  }

  // White primary emblem
  if (glyphDist < 0.015) {
    const a = Math.max(0, Math.min(1, 0.5 - glyphDist * 55));
    r = r * (1 - a) + 255 * a;
    g = g * (1 - a) + 255 * a;
    b = b * (1 - a) + 255 * a;
  }

  // Cyan-mint turbo pulse dot (top-right)
  if (playDot < 0.015) {
    const a = Math.max(0, Math.min(1, 0.5 - playDot * 55));
    r = r * (1 - a) + 103 * a;
    g = g * (1 - a) + 232 * a;
    b = b * (1 - a) + 249 * a;
  }

  return [r, g, b, bgAlpha * 255];
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const ss = 6;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const [pr, pg, pb, pa] = samplePixel(
            ((x + (sx + 0.5) / ss) / size) * 2 - 1,
            ((y + (sy + 0.5) / ss) / size) * 2 - 1
          );
          r += pr * (pa / 255);
          g += pg * (pa / 255);
          b += pb * (pa / 255);
          a += pa;
        }
      }
      const n = ss * ss;
      const avgA = a / n;
      const idx = (y * size + x) * 4;
      if (avgA > 0.01) {
        buf[idx] = Math.round(Math.min(255, r / n / (avgA / 255)));
        buf[idx + 1] = Math.round(Math.min(255, g / n / (avgA / 255)));
        buf[idx + 2] = Math.round(Math.min(255, b / n / (avgA / 255)));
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
