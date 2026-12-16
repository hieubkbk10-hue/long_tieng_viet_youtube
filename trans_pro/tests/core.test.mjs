import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  createTranslationCache,
  detectLikelyVietnamese,
  detectTripleSpaceTrigger,
  joinBatchTexts,
  parseGtxResponse,
  polishTranslation,
  protectTechnicalTokens,
  resolveSmartTargetLang,
  restoreTechnicalTokens,
  sanitizeSettings,
  shouldSkipMetadataText,
  splitBatchResult
} from '../lib/translator-core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('manifest.json is valid Manifest V3 with required permissions, commands, and existing assets', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes('storage'));
  assert.ok(manifest.permissions.includes('contextMenus'));
  assert.equal(manifest.commands['toggle-bilingual']?.suggested_key?.default, 'Alt+Shift+T');

  const files = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...Object.values(manifest.icons),
    ...manifest.content_scripts[0].js,
    ...manifest.content_scripts[0].css,
    'lib/theme.css',
    'lib/constants.js',
    'lib/translator-core.js',
    'popup/popup.css',
    'popup/popup.js'
  ];
  for (const rel of files) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing file: ${rel}`);
  }
});

test('all PNG icons have valid PNG signatures and exact dimensions', () => {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  for (const size of [16, 32, 48, 128]) {
    const buf = fs.readFileSync(path.join(ROOT, 'icons', `icon-${size}.png`));
    assert.deepEqual(buf.subarray(0, 8), sig);
    assert.equal(buf.readUInt32BE(16), size);
    assert.equal(buf.readUInt32BE(20), size);
  }
});

test('all JS and MJS files pass Node syntax check', () => {
  const files = [
    'background/service-worker.js',
    'content/translator.js',
    'lib/constants.js',
    'lib/translator-core.js',
    'popup/popup.js',
    'scripts/generate-icons.mjs',
    'tests/core.test.mjs'
  ];
  for (const rel of files) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'pipe' });
  }
});

test('content/translator.css enforces pointer-events: none !important and visible text color in replace mode', () => {
  const css = fs.readFileSync(path.join(ROOT, 'content', 'translator.css'), 'utf8');
  assert.match(css, /#tp-overlay-root\s*\{[\s\S]*pointer-events:\s*none\s*!important/);
  assert.match(css, /html\.tp-mode-replace\s+\.tp-bilingual-node\s*\{[\s\S]*color:\s*var\(--tp-color/);
});

test('Vietnamese detection and smart auto-flip resolve accurate target languages', () => {
  assert.equal(detectLikelyVietnamese('Xin chào bạn, hôm nay trời đẹp'), true);
  assert.equal(detectLikelyVietnamese('chao ban toi muon dich cau nay'), true);
  assert.equal(detectLikelyVietnamese('React hooks manage component state'), false);

  assert.equal(resolveSmartTargetLang('Xin chào thế giới', 'vi', 'en'), 'en');
  assert.equal(resolveSmartTargetLang('Hello world', 'vi', 'en'), 'vi');
});

test('protectTechnicalTokens and restoreTechnicalTokens preserve code, URLs, flags, and identifiers', () => {
  const input = 'Run `npm test` with --watch on Laravel & React using useState and user_id.';
  const { masked, tokens } = protectTechnicalTokens(input);
  assert.ok(tokens.includes('`npm test`'));
  assert.ok(tokens.includes('--watch'));
  assert.ok(tokens.includes('Laravel'));
  assert.ok(tokens.includes('React'));
  assert.ok(tokens.includes('useState'));
  assert.ok(tokens.includes('user_id'));

  const fakeTranslated = masked.replace('Run', 'Chạy').replace('with', 'với');
  const restored = restoreTechnicalTokens(fakeTranslated, tokens);
  assert.equal(restored, 'Chạy `npm test` với --watch on Laravel & React using useState and user_id.');

  assert.equal(
    polishTranslation('Tạo điểm cuối mới trong khung làm việc , gửi yêu cầu kéo .', 'vi'),
    'Tạo endpoint mới trong framework, gửi pull request.'
  );
  assert.equal(shouldSkipMetadataText('Dec 2, 2026'), true);
  assert.equal(shouldSkipMetadataText('15 min'), true);
  assert.equal(shouldSkipMetadataText('Introducing Laravel for Go'), false);
});

test('parseGtxResponse, batch join/split, triple-space trigger, settings, and LRU cache work cleanly', () => {
  const sampleGtx = [
    [['Xin chào', 'Hello', null, 'həˈlō']],
    [['exclamation', ['chào', 'a lô']]],
    'en'
  ];
  const parsed = parseGtxResponse(sampleGtx);
  assert.equal(parsed.translated, 'Xin chào');
  assert.equal(parsed.detectedLang, 'en');
  assert.equal(parsed.phonetic, 'həˈlō');
  assert.equal(parsed.dict[0].pos, 'exclamation');

  const joined = joinBatchTexts(['Line one', 'Line two']);
  assert.deepEqual(splitBatchResult(joined, 2), ['Line one', 'Line two']);
  assert.equal(splitBatchResult('corrupted single', 2), null);

  assert.equal(detectTripleSpaceTrigger('Chào bạn   '), 'Chào bạn');
  assert.equal(detectTripleSpaceTrigger('Chào bạn  '), null);
  assert.equal(detectTripleSpaceTrigger('https://google.com   '), null);

  const safe = sanitizeSettings({ engine: 'invalid', tone: 'weird', apiKey: '  sk-123  ' });
  assert.equal(safe.engine, 'free');
  assert.equal(safe.tone, 'natural');
  assert.equal(safe.apiKey, 'sk-123');

  const lru = createTranslationCache(2);
  lru.set('a', 1);
  lru.set('b', 2);
  assert.equal(lru.get('a'), 1); // refreshes 'a'
  lru.set('c', 3); // evicts 'b'
  assert.equal(lru.get('b'), undefined);
  assert.equal(lru.get('a'), 1);
  assert.equal(lru.get('c'), 3);
});
