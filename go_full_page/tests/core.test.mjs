import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';

import {
  computeAutoTrimBoundsFromRgba,
  computeCollapsedGapSegments,
  computePixelDiffBuffers,
  extractDominantPaletteFromRgba,
  findBestOverlapOffset,
  findPiiMatchesInText,
  findSmartCutRow
} from '../lib/algorithms.js';
import { formatFilename, sanitizeSegment } from '../lib/filename.js';
import { computeCanvasLayout, computeTileRects } from '../lib/stitcher.js';
import { buildPdfBytes, PAGE_SIZES_PT } from '../lib/pdf-exporter.js';

const ROOT = process.cwd();

test('manifest.json is valid Manifest V3 and all referenced assets exist', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.background?.service_worker);
  assert.ok(manifest.action?.default_popup);
  assert.ok(manifest.options_page);

  const filesToCheck = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    manifest.options_page,
    ...Object.values(manifest.icons || {}),
    ...Object.values(manifest.action.default_icon || {}),
    'lib/theme.css',
    'lib/algorithms.js',
    'content/capture-engine.js',
    'content/overlay.css',
    'editor/editor.html',
    'editor/editor.css',
    'editor/editor.js',
    'popup/popup.css',
    'popup/popup.js',
    'options/options.css',
    'options/options.js'
  ];

  for (const rel of filesToCheck) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing referenced file: ${rel}`);
  }
});

test('all PNG icons have valid PNG signatures and expected dimensions', () => {
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  for (const size of [16, 32, 48, 128]) {
    const buf = fs.readFileSync(path.join(ROOT, 'icons', `icon-${size}.png`));
    assert.deepEqual(buf.subarray(0, 8), pngSig);
    assert.equal(buf.readUInt32BE(16), size);
    assert.equal(buf.readUInt32BE(20), size);
  }
});

test('all JS files pass Node syntax check', () => {
  const jsFiles = [
    'background/service-worker.js',
    'content/capture-engine.js',
    'popup/popup.js',
    'editor/editor.js',
    'options/options.js',
    'lib/constants.js',
    'lib/filename.js',
    'lib/storage.js',
    'lib/stitcher.js',
    'lib/pdf-exporter.js',
    'lib/algorithms.js'
  ];

  for (const rel of jsFiles) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'pipe' });
  }
});

test('filename formatter handles Vietnamese titles, domains, and unsafe chars', () => {
  assert.equal(sanitizeSegment('Báo cáo Đánh giá: Q4/2026?*'), 'Bao-cao-Danh-gia-Q4-2026');

  const fixedDate = new Date(2026, 11, 16, 9, 5, 7);
  const name = formatFilename({
    template: '{domain}_{title}_{date}_{time}_{mode}',
    title: 'Đơn hàng mới #123',
    url: 'https://www.shopee.vn/orders',
    mode: 'full_page',
    extension: 'PNG',
    date: fixedDate
  });
  assert.equal(name, 'shopee.vn_Don-hang-moi-123_2026-12-16_09-05-07_full_page.png');
});

test('stitcher computes HiDPI canvas layout and safely downscales ultra-tall pages', () => {
  const normal = computeCanvasLayout({ cssWidth: 1440, cssHeight: 3200, dpr: 2 });
  assert.equal(normal.width, 2880);
  assert.equal(normal.height, 6400);
  assert.equal(normal.wasDownscaled, false);

  const huge = computeCanvasLayout({ cssWidth: 1440, cssHeight: 25000, dpr: 2, maxEdge: 16384 });
  assert.ok(huge.height <= 16384);
  assert.equal(huge.wasDownscaled, true);

  const rects = computeTileRects(
    { destX: 0, destY: 2200, cropX: 0, cropY: 300, cropW: 1200, cropH: 500, viewportW: 1200, viewportH: 800 },
    2400, 1600, 2
  );
  assert.deepEqual(rects, { sx: 0, sy: 600, sw: 2400, sh: 1000, dx: 0, dy: 4400, dw: 2400, dh: 1000 });
});

test('PDF 1.4 generator builds valid multi-page binary with accurate xref offsets', () => {
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
  const pdf = buildPdfBytes([
    {
      jpegBytes: fakeJpeg, imgWidth: 1000, imgHeight: 1400,
      pageWidthPt: PAGE_SIZES_PT.a4.width, pageHeightPt: PAGE_SIZES_PT.a4.height,
      drawX: 28, drawY: 40, drawW: 539, drawH: 754, headerText: 'https://example.com - Trang 1/2'
    },
    {
      jpegBytes: fakeJpeg, imgWidth: 1000, imgHeight: 600,
      pageWidthPt: PAGE_SIZES_PT.a4.width, pageHeightPt: PAGE_SIZES_PT.a4.height,
      drawX: 28, drawY: 450, drawW: 539, drawH: 323, headerText: 'https://example.com - Trang 2/2'
    }
  ]);

  const text = Buffer.from(pdf).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.includes('/Count 2'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));

  const m = text.match(/startxref\n(\d+)\n%%EOF/);
  assert.ok(m);
  const xrefPos = Number(m[1]);
  assert.equal(text.slice(xrefPos, xrefPos + 4), 'xref');
});

test('Algorithm 1: Smart Content-Aware Split snaps out of text rows into blank whitespace', () => {
  const w = 120;
  const h = 100;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255); // solid white background

  // Paint high-contrast simulated text band across rows 40..60 (right over targetY=50)
  for (let y = 40; y <= 60; y++) {
    for (let x = 10; x < 110; x++) {
      if ((x + y) % 3 === 0) {
        const i = (y * w + x) * 4;
        rgba[i] = 20; rgba[i + 1] = 20; rgba[i + 2] = 20;
      }
    }
  }

  const cutY = findSmartCutRow(rgba, w, h, 50, 25);
  assert.ok(cutY < 40 || cutY > 60, `Expected cut outside text band [40..60], got ${cutY}`);
});

test('Algorithm 2: Auto-Trim removes outer margins while keeping padding', () => {
  const w = 200;
  const h = 150;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255); // white canvas

  // Draw a dark blue box at x=[60..140], y=[40..110]
  for (let y = 40; y <= 110; y++) {
    for (let x = 60; x <= 140; x++) {
      const i = (y * w + x) * 4;
      rgba[i] = 37; rgba[i + 1] = 99; rgba[i + 2] = 235;
    }
  }

  const bounds = computeAutoTrimBoundsFromRgba(rgba, w, h, { tolerance: 10, keepPadding: 10 });
  assert.equal(bounds.trimmed, true);
  assert.equal(bounds.x, 50);
  assert.equal(bounds.y, 30);
  assert.equal(bounds.w, 101);
  assert.equal(bounds.h, 91);
});

test('Algorithm 3: Pixel-Overlap Seam Alignment detects exact vertical shift on textured tiles', () => {
  const w = 100;
  const h = 80;
  // Generate deterministic textured image (virtual tall page)
  const fullH = 160;
  const page = new Uint8ClampedArray(w * fullH * 4);
  for (let y = 0; y < fullH; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = Math.floor((Math.sin(x * 0.25) * Math.cos(y * 0.35) + 1) * 120);
      page[i] = v; page[i + 1] = (v * 2) % 255; page[i + 2] = 255 - v; page[i + 3] = 255;
    }
  }

  // Strip A = bottom of tile 0 (rows 32..80 -> height 48, template uses bottom 18 rows = page rows 62..80)
  const stripA = page.subarray(32 * w * 4, 80 * w * 4);
  // Tile 1 actually started at page row 48, so page row 62 appears at shift = 62 - 48 = 14 inside Strip B!
  const stripB = page.subarray(48 * w * 4, 128 * w * 4);

  const detected = findBestOverlapOffset(stripA, stripB, w, 48, 80, 18);
  assert.equal(detected, 14);

  // Flat solid white strip should return null (no false drift)
  const flatA = new Uint8ClampedArray(w * 48 * 4).fill(255);
  const flatB = new Uint8ClampedArray(w * 80 * 4).fill(255);
  assert.equal(findBestOverlapOffset(flatA, flatB, w, 48, 80, 18), null);
});

test('Algorithm 4: Visual Pixel Diff accurately counts changed pixels and percentage', () => {
  const w = 20;
  const h = 20; // 400 pixels total
  const a = new Uint8ClampedArray(w * h * 4).fill(255);
  const b = new Uint8ClampedArray(w * h * 4).fill(255);

  // Change exactly 40 pixels (10%) in image B
  for (let i = 0; i < 40; i++) {
    b[i * 4] = 0; b[i * 4 + 1] = 0; b[i * 4 + 2] = 0;
  }

  const diff = computePixelDiffBuffers(a, b, w, h, 18);
  assert.equal(diff.diffPixels, 40);
  assert.equal(diff.diffPercent, 10);
  // First pixel should be highlighted vivid red (239, 68, 68)
  assert.equal(diff.diffRgba[0], 239);
  assert.equal(diff.diffRgba[1], 68);
  assert.equal(diff.diffRgba[2], 68);
});

test('Algorithm 5: PII Detector catches emails, VN phones, cards, and API tokens', () => {
  const sample =
    'Liên hệ dev@company.vn hoặc 0912345678, khóa sk-proj-1234567890abcdef1234 và thẻ 4532 1234 5678 9012';
  const hits = findPiiMatchesInText(sample);
  const kinds = new Set(hits.map((h) => h.kind));
  assert.ok(kinds.has('email'));
  assert.ok(kinds.has('phone'));
  assert.ok(kinds.has('token'));
  assert.ok(kinds.has('card'));

  assert.equal(findPiiMatchesInText('Chào mừng đến trang chủ sản phẩm mới 2026').length, 0);
});

test('Algorithm 6: Collapse Blank Vertical Gaps shrinks giant blank runs cleanly', () => {
  const w = 80;
  const h = 300;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255); // solid white

  // Content band 1 at y=[10..40], huge blank gap y=[41..239] (199px), content band 2 at y=[240..270]
  for (let y = 10; y <= 40; y++) {
    for (let x = 5; x < 75; x += 2) {
      const i = (y * w + x) * 4;
      rgba[i] = 20; rgba[i + 1] = 20; rgba[i + 2] = 20;
    }
  }
  for (let y = 240; y <= 270; y++) {
    for (let x = 5; x < 75; x += 2) {
      const i = (y * w + x) * 4;
      rgba[i] = 37; rgba[i + 1] = 99; rgba[i + 2] = 235;
    }
  }

  const res = computeCollapsedGapSegments(rgba, w, h, { minGapPx: 120, keepGapPx: 32 });
  assert.equal(res.gapCount, 1);
  assert.ok(res.removedPx > 150, `Expected >150px removed, got ${res.removedPx}`);
  assert.equal(res.newHeight, h - res.removedPx);
});

test('Algorithm 7: Extract Dominant Color Palette finds distinct brand HEX colors', () => {
  const w = 90;
  const h = 60;
  const rgba = new Uint8ClampedArray(w * h * 4);
  const paintBand = (y0, y1, r, g, b) => {
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
      }
    }
  };
  paintBand(0, 20, 37, 99, 235);   // #2563EB Blue
  paintBand(20, 40, 239, 68, 68);  // #EF4444 Red
  paintBand(40, 60, 16, 185, 129); // #10B981 Emerald

  const palette = extractDominantPaletteFromRgba(rgba, w, h, 6);
  assert.equal(palette.length, 3);
  assert.ok(palette.includes('#2563EB'));
  assert.ok(palette.includes('#EF4444'));
  assert.ok(palette.includes('#10B981'));
});
