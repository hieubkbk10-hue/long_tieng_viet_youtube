import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';

import {
  DEVICE_PRESETS,
  FRAME_UNLOCK_RULE_ID,
  buildFrameUnlockRule,
  computeFrameScale,
  detectTailwindBreakpoint,
  normalizeStudioUrl
} from '../lib/breakpoints.js';

const ROOT = process.cwd();

test('manifest.json is valid Manifest V3 with required permissions, commands, and existing assets', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background?.type, 'module');

  for (const perm of [
    'activeTab',
    'scripting',
    'storage',
    'tabs',
    'declarativeNetRequest',
    'declarativeNetRequestWithHostAccess'
  ]) {
    assert.ok(manifest.permissions.includes(perm), `Missing permission: ${perm}`);
  }

  assert.equal(manifest.commands['open-studio']?.suggested_key?.default, 'Alt+Shift+R');
  assert.equal(manifest.commands['toggle-breakpoint-badge']?.suggested_key?.default, 'Alt+Shift+B');

  const filesToCheck = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...Object.values(manifest.icons || {}),
    ...Object.values(manifest.action.default_icon || {}),
    'lib/theme.css',
    'lib/breakpoints.js',
    'lib/storage.js',
    'popup/popup.css',
    'popup/popup.js',
    'studio/studio.html',
    'studio/studio.css',
    'studio/studio.js',
    'content/breakpoint-badge.js',
    'content/badge.css',
    'content/sync-bridge.js'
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
    'popup/popup.js',
    'studio/studio.js',
    'content/breakpoint-badge.js',
    'content/sync-bridge.js',
    'lib/breakpoints.js',
    'lib/storage.js'
  ];

  for (const rel of jsFiles) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'pipe' });
  }
});

test('detectTailwindBreakpoint accurately maps xs, sm, md, lg, xl, and 2xl thresholds', () => {
  assert.equal(detectTailwindBreakpoint(390).name, 'xs');
  assert.equal(detectTailwindBreakpoint(639).name, 'xs');
  assert.equal(detectTailwindBreakpoint(640).name, 'sm');
  assert.equal(detectTailwindBreakpoint(767).name, 'sm');
  assert.equal(detectTailwindBreakpoint(768).name, 'md');
  assert.equal(detectTailwindBreakpoint(1023).name, 'md');
  assert.equal(detectTailwindBreakpoint(1024).name, 'lg');
  assert.equal(detectTailwindBreakpoint(1279).name, 'lg');
  assert.equal(detectTailwindBreakpoint(1280).name, 'xl');
  assert.equal(detectTailwindBreakpoint(1535).name, 'xl');
  assert.equal(detectTailwindBreakpoint(1536).name, '2xl');
  assert.equal(detectTailwindBreakpoint(2560).name, '2xl');
});

test('computeFrameScale handles Auto Fit capping at 1.0 and explicit zoom presets', () => {
  // Desktop 1440x900 inside 720x600 space -> scaleX = 0.5, scaleY = 0.666 -> 0.5
  const fit = computeFrameScale(1440, 900, 720, 600, 'auto');
  assert.equal(fit.scale, 0.5);
  assert.equal(fit.scaledW, 720);
  assert.equal(fit.scaledH, 450);

  // Small device inside giant space should cap at 1.0 (never blurry upscale)
  const capped = computeFrameScale(390, 844, 1200, 1200, 'auto');
  assert.equal(capped.scale, 1);
  assert.equal(capped.scaledW, 390);
  assert.equal(capped.scaledH, 844);

  // Explicit 75% zoom
  const z75 = computeFrameScale(1440, 900, 500, 500, 0.75);
  assert.equal(z75.scale, 0.75);
  assert.equal(z75.scaledW, 1080);
  assert.equal(z75.scaledH, 675);

  assert.equal(DEVICE_PRESETS.mobile.width, 390);
  assert.equal(DEVICE_PRESETS.tablet.width, 768);
  assert.equal(DEVICE_PRESETS.desktop.width, 1440);
  assert.equal(DEVICE_PRESETS.desktop2k.width, 2560);
});

test('buildFrameUnlockRule scopes header removal strictly to sub_frame initiated by extension origin', () => {
  const rule = buildFrameUnlockRule('chrome-extension://abcdefghijklmnopabcdefghijklmnop');

  assert.equal(rule.id, FRAME_UNLOCK_RULE_ID);
  assert.equal(rule.action.type, 'modifyHeaders');
  assert.deepEqual(rule.condition.initiatorDomains, ['abcdefghijklmnopabcdefghijklmnop']);
  assert.deepEqual(rule.condition.resourceTypes, ['sub_frame']);

  const removed = rule.action.responseHeaders.map((h) => `${h.header}:${h.operation}`);
  assert.ok(removed.includes('x-frame-options:remove'));
  assert.ok(removed.includes('content-security-policy:remove'));
  assert.ok(removed.includes('content-security-policy-report-only:remove'));

  assert.throws(() => buildFrameUnlockRule(''));
  assert.throws(() => buildFrameUnlockRule('not-a-valid-url'));
});

test('normalizeStudioUrl prefixes http for localhost, https for domains, and blocks unsafe schemes', () => {
  assert.equal(normalizeStudioUrl('localhost:3000/login'), 'http://localhost:3000/login');
  assert.equal(normalizeStudioUrl('example.com'), 'https://example.com/');
  assert.equal(normalizeStudioUrl('https://vite.dev/guide/'), 'https://vite.dev/guide/');
  assert.equal(normalizeStudioUrl('javascript:alert(1)'), null);
  assert.equal(normalizeStudioUrl('chrome://settings'), null);
});
