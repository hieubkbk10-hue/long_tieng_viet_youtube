import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { buildMediaFilename } from '../lib/converter.js';
import { processMediaItems } from '../lib/media-filter.js';
import { detectExtensionFromUrl, upgradeToHdUrl } from '../lib/url-upgrader.js';
import { buildZipBytes, crc32 } from '../lib/zip-builder.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('manifest.json is valid Manifest V3 and all referenced assets exist', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.background?.service_worker);
  assert.ok(manifest.action?.default_popup);

  const files = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...Object.values(manifest.icons || {}),
    'lib/theme.css',
    'lib/constants.js',
    'lib/url-upgrader.js',
    'lib/zip-builder.js',
    'lib/media-filter.js',
    'lib/converter.js',
    'content/media-scanner.js',
    'content/picker.css',
    'popup/popup.css',
    'popup/popup.js',
    'gallery/gallery.html',
    'gallery/gallery.css',
    'gallery/gallery.js'
  ];

  for (const rel of files) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing file: ${rel}`);
  }
});

test('all PNG icons have valid PNG headers and expected dimensions', () => {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  for (const size of [16, 32, 48, 128]) {
    const buf = fs.readFileSync(path.join(ROOT, 'icons', `icon-${size}.png`));
    assert.deepEqual(buf.subarray(0, 8), sig);
    assert.equal(buf.readUInt32BE(16), size);
    assert.equal(buf.readUInt32BE(20), size);
  }
});

test('all JS modules pass Node syntax check', () => {
  const jsFiles = [
    'background/service-worker.js',
    'content/media-scanner.js',
    'popup/popup.js',
    'gallery/gallery.js',
    'lib/constants.js',
    'lib/url-upgrader.js',
    'lib/zip-builder.js',
    'lib/media-filter.js',
    'lib/converter.js'
  ];

  for (const rel of jsFiles) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'pipe' });
  }
});

test('Smart HD URL Upgrader upgrades major CDN & social thumbnail URLs', () => {
  const tw = upgradeToHdUrl('https://pbs.twimg.com/media/ABC123?format=jpg&name=small');
  assert.equal(tw.upgraded, true);
  assert.ok(tw.url.includes('name=orig'));

  const pin = upgradeToHdUrl('https://i.pinimg.com/236x/ab/cd/ef/pic.jpg');
  assert.equal(pin.upgraded, true);
  assert.equal(pin.url, 'https://i.pinimg.com/originals/ab/cd/ef/pic.jpg');

  const shp = upgradeToHdUrl('https://down-vn.img.susercontent.com/file/vn-11134207_tn.webp');
  assert.equal(shp.upgraded, true);
  assert.equal(shp.url, 'https://down-vn.img.susercontent.com/file/vn-11134207.webp');

  const yt = upgradeToHdUrl('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  assert.equal(yt.upgraded, true);
  assert.equal(yt.url, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg');

  const wp = upgradeToHdUrl('https://blog.example.com/wp-content/uploads/hero-300x200.jpg');
  assert.equal(wp.upgraded, true);
  assert.equal(wp.url, 'https://blog.example.com/wp-content/uploads/hero.jpg');

  assert.equal(detectExtensionFromUrl('https://cdn.example.com/clip.mp4?token=1', 'video'), 'mp4');
});

test('Pure JS ZIP Builder produces valid PKZIP archive with CRC32 and unique entry names', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);

  const zip = buildZipBytes([
    { name: 'photo.jpg', data: new TextEncoder().encode('hello-image-1') },
    { name: 'photo.jpg', data: new TextEncoder().encode('hello-image-2') },
    { name: 'clip.mp4', data: new Uint8Array([0, 1, 2, 3, 4, 5]) }
  ]);

  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // Starts with Local File Header signature PK\x03\x04
  assert.equal(view.getUint32(0, true), 0x04034b50);
  // Ends with EOCD signature PK\x05\x06 (22 bytes from end)
  const eocdOffset = zip.length - 22;
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50);
  assert.equal(view.getUint16(eocdOffset + 10, true), 3); // 3 entries

  // Duplicate filename was renamed to photo_2.jpg
  const rawAscii = Buffer.from(zip).toString('latin1');
  assert.ok(rawAscii.includes('photo.jpg'));
  assert.ok(rawAscii.includes('photo_2.jpg'));
  assert.ok(rawAscii.includes('clip.mp4'));
});

test('Media filter deduplicates normalized URLs, hides tiny icons, and keeps videos', () => {
  const raw = [
    { kind: 'image', url: 'https://images.unsplash.com/photo-1?w=400', width: 400, height: 300 },
    { kind: 'image', url: 'https://images.unsplash.com/photo-1?w=1200', width: 1200, height: 900 },
    { kind: 'image', url: 'https://site.com/icon.png', width: 24, height: 24 },
    { kind: 'video', url: 'https://cdn.site.com/demo.mp4', width: 1280, height: 720 }
  ];

  const out = processMediaItems(raw, {
    hideSmallIcons: true,
    minSizePx: 100,
    upgradeHdUrl: true,
    dedupeMedia: true,
    sortBy: 'largest'
  });

  assert.equal(out.length, 2);
  assert.equal(out[0].kind, 'video');
  assert.equal(out[1].width, 1200);
  assert.ok(out[1].downloadUrl.includes('w=2400'));
});

test('Filename builder formats Vietnamese alt text and applies converted target extension', () => {
  const name = buildMediaFilename(
    { kind: 'image', alt: 'Ảnh sản phẩm đẹp 2026', downloadUrl: 'https://cdn.shop.vn/a.webp', ext: 'webp' },
    0,
    'png'
  );
  assert.equal(name, '001_Anh-san-pham-dep-2026.png');
});
