import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import {
  nearestTailwindColor,
  formatColorFormats,
  pxToTwSpacing,
  computedStylesToTailwind,
  computeElementDistances
} from '../lib/tailwind-mapper.js';

const ROOT = path.resolve(process.cwd());

test('manifest.json is valid MV3 with required permissions, commands and assets', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage']);
  assert.equal(manifest.background.type, 'module');
  assert.equal(manifest.commands['toggle-xray'].suggested_key.default, 'Alt+Shift+I');
  assert.equal(manifest.commands['pick-eyedropper'].suggested_key.default, 'Alt+Shift+K');

  const filesToCheck = [
    manifest.action.default_popup,
    manifest.background.service_worker,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    'lib/theme.css',
    'lib/tailwind-mapper.js',
    'content/xray.css',
    'content/xray.js',
    'popup/popup.css',
    'popup/popup.js'
  ];

  for (const rel of filesToCheck) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing asset: ${rel}`);
  }
});

test('PNG icons have valid headers and exact dimensions', () => {
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  for (const size of [16, 32, 48, 128]) {
    const buf = fs.readFileSync(path.join(ROOT, 'icons', `icon-${size}.png`));
    assert.ok(buf.subarray(0, 8).equals(pngSig), `Invalid PNG signature for icon-${size}.png`);
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    assert.equal(width, size);
    assert.equal(height, size);
  }
});

test('all JS and MJS files pass Node syntax check', () => {
  const jsFiles = [
    'lib/tailwind-mapper.js',
    'background/service-worker.js',
    'content/xray.js',
    'popup/popup.js',
    'scripts/generate-icons.mjs',
    'tests/core.test.mjs'
  ];
  for (const rel of jsFiles) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'pipe' });
  }
});

test('content/xray.css enforces pointer-events: none !important on #css-xray-root', () => {
  const css = fs.readFileSync(path.join(ROOT, 'content/xray.css'), 'utf8');
  assert.match(css, /#css-xray-root\s*\{[\s\S]*pointer-events:\s*none\s*!important;/);
});

test('nearestTailwindColor matches exact and nearby Tailwind v4 colors', () => {
  const blue = nearestTailwindColor('#2563EB');
  assert.equal(blue.token, 'blue-600');
  assert.equal(blue.exact, true);
  assert.equal(blue.distance, 0);

  const slate = nearestTailwindColor('#1E293B');
  assert.equal(slate.token, 'slate-800');
  assert.equal(slate.exact, true);

  const nearBlue = nearestTailwindColor('rgb(36, 101, 232)');
  assert.equal(nearBlue.token, 'blue-600');
  assert.ok(nearBlue.distance < 5);

  const formatted = formatColorFormats('#2563eb');
  assert.equal(formatted.hex, '#2563EB');
  assert.equal(formatted.rgb, 'rgb(37, 99, 235)');
  assert.equal(formatted.tailwind, 'blue-600');
  assert.match(formatted.hsl, /^hsl\(\d+, \d+%, \d+%\)$/);
});

test('pxToTwSpacing and computedStylesToTailwind produce crisp Tailwind utilities', () => {
  assert.equal(pxToTwSpacing(16, 'px'), 'px-4');
  assert.equal(pxToTwSpacing('8px', 'py'), 'py-2');
  assert.equal(pxToTwSpacing(13, 'p'), 'p-3');
  assert.equal(pxToTwSpacing(19, 'p'), 'p-5');
  assert.equal(pxToTwSpacing(26, 'p'), 'p-[26px]');

  const classes = computedStylesToTailwind({
    fontSize: '14px',
    fontWeight: '600',
    color: 'rgb(30, 41, 59)',
    backgroundColor: 'rgb(255, 255, 255)',
    paddingTop: '8px',
    paddingBottom: '8px',
    paddingLeft: '16px',
    paddingRight: '16px',
    marginTop: '0px',
    marginRight: '0px',
    marginBottom: '0px',
    marginLeft: '0px',
    borderTopLeftRadius: '8px'
  });

  assert.deepEqual(classes, [
    'text-sm',
    'font-semibold',
    'text-slate-800',
    'bg-white',
    'px-4',
    'py-2',
    'rounded-lg'
  ]);
});

test('computeElementDistances computes nested insets and separated Figma gaps accurately', () => {
  // Nested box: inner sits 16px top/bottom, 24px left/right inside outer
  const nested = computeElementDistances(
    { left: 100, top: 100, right: 300, bottom: 200, width: 200, height: 100 },
    { left: 124, top: 116, right: 276, bottom: 184, width: 152, height: 68 }
  );
  assert.equal(nested.relation, 'nested');
  assert.equal(nested.lines.length, 4);
  const byId = Object.fromEntries(nested.lines.map((l) => [l.id, l.distance]));
  assert.equal(byId['inset-top'], 16);
  assert.equal(byId['inset-bottom'], 16);
  assert.equal(byId['inset-left'], 24);
  assert.equal(byId['inset-right'], 24);

  // Horizontally separated sibling boxes (gap = 20px)
  const sibling = computeElementDistances(
    { left: 50, top: 100, right: 150, bottom: 140, width: 100, height: 40 },
    { left: 170, top: 100, right: 270, bottom: 140, width: 100, height: 40 }
  );
  assert.equal(sibling.relation, 'separated');
  assert.equal(sibling.lines.length, 1);
  assert.equal(sibling.lines[0].orientation, 'h');
  assert.equal(sibling.lines[0].distance, 20);
  assert.equal(sibling.lines[0].label, '20px');

  // Diagonally separated boxes (gap-x = 30px, gap-y = 40px)
  const diag = computeElementDistances(
    { left: 0, top: 0, right: 100, bottom: 50, width: 100, height: 50 },
    { left: 130, top: 90, right: 230, bottom: 140, width: 100, height: 50 }
  );
  assert.equal(diag.relation, 'separated');
  const diagMap = Object.fromEntries(diag.lines.map((l) => [l.id, l.distance]));
  assert.equal(diagMap['gap-x'], 30);
  assert.equal(diagMap['gap-y'], 40);
  assert.ok(diag.guides.length >= 2);
});
