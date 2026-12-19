import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  buildAuthHeaders,
  buildCacheKey,
  createTranslationCache,
  detectLikelyVietnamese,
  detectTripleSpaceTrigger,
  extractOpenAiText,
  isAiEngineConfigured,
  joinBatchTexts,
  normalizeOpenAiEndpoint,
  parseGtxResponse,
  parseModelsList,
  polishTranslation,
  protectTechnicalTokens,
  resolveSmartTargetLang,
  restoreTechnicalTokens,
  sanitizeSettings,
  shouldSkipMetadataText,
  splitBatchResult,
  stripReasoningTags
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

test('OpenAI-compatible endpoint normalization, auth headers, response & model parsers work across diverse providers', () => {
  // Base URL variants
  assert.equal(
    normalizeOpenAiEndpoint('https://example.com/v1'),
    'https://example.com/v1/chat/completions'
  );
  assert.equal(
    normalizeOpenAiEndpoint('https://example.com/v1/'),
    'https://example.com/v1/chat/completions'
  );
  assert.equal(
    normalizeOpenAiEndpoint('https://example.com/v1', 'models'),
    'https://example.com/v1/models'
  );
  assert.equal(
    normalizeOpenAiEndpoint('https://example.com/v1/chat/completions', 'models'),
    'https://example.com/v1/models'
  );
  assert.equal(
    normalizeOpenAiEndpoint('https://example.com'),
    'https://example.com/v1/chat/completions'
  );
  assert.equal(
    normalizeOpenAiEndpoint('https://openrouter.ai/api/v1'),
    'https://openrouter.ai/api/v1/chat/completions'
  );
  assert.equal(
    normalizeOpenAiEndpoint('https://api.groq.com/openai/v1/'),
    'https://api.groq.com/openai/v1/chat/completions'
  );
  assert.equal(
    normalizeOpenAiEndpoint('http://localhost:11434/v1'),
    'http://localhost:11434/v1/chat/completions'
  );
  assert.equal(normalizeOpenAiEndpoint('ftp://invalid.host/v1'), '');
  assert.equal(normalizeOpenAiEndpoint('not a url'), '');

  // Auth header modes
  assert.deepEqual(buildAuthHeaders('k_123', 'bearer'), { Authorization: 'Bearer k_123' });
  assert.deepEqual(buildAuthHeaders('k_123', 'x-api-key'), { 'x-api-key': 'k_123' });
  assert.deepEqual(buildAuthHeaders('k_123', 'both'), {
    Authorization: 'Bearer k_123',
    'x-api-key': 'k_123'
  });
  assert.deepEqual(buildAuthHeaders('k_123', 'none'), {});
  assert.deepEqual(buildAuthHeaders('', 'bearer'), {});

  // Diverse OpenAI-compatible response shapes + <think> & markdown fence stripping
  assert.equal(
    extractOpenAiText({ choices: [{ message: { content: 'Xin chào' } }] }),
    'Xin chào'
  );
  assert.equal(
    extractOpenAiText({
      choices: [{ message: { content: [{ type: 'text', text: 'Xin ' }, { type: 'text', text: 'chào' }] } }]
    }),
    'Xin chào'
  );
  assert.equal(
    extractOpenAiText({
      choices: [{ message: { content: '<think>reasoning...</think>\n```\nXin chào\n```' } }]
    }),
    'Xin chào'
  );
  assert.equal(extractOpenAiText({ choices: [{ text: 'Legacy OK' }] }), 'Legacy OK');
  assert.equal(extractOpenAiText({ output_text: 'Responses API OK' }), 'Responses API OK');
  assert.equal(stripReasoningTags('<think>abc</think>Done'), 'Done');

  // Models list parsing (OpenAI, Gemini, raw array) & filtering non-chat models
  assert.deepEqual(
    parseModelsList({
      data: [
        { id: 'default' },
        { id: 'gpt-oss-120b' },
        { id: '@cf/baai/bge-m3' },
        { id: '@cf/baai/bge-reranker-base' },
        { id: 'default' }
      ]
    }),
    ['default', 'gpt-oss-120b']
  );
  assert.deepEqual(
    parseModelsList({ models: [{ name: 'models/gemini-2.0-flash' }] }),
    ['gemini-2.0-flash']
  );

  // Settings & cache isolation
  const customCfg = sanitizeSettings({
    engine: 'custom',
    apiBaseUrl: '  https://example.com/v1  ',
    apiAuthMode: 'both',
    apiKey: '  demo_key  ',
    aiModel: '  gemini-fast  '
  });
  assert.equal(customCfg.engine, 'custom');
  assert.equal(customCfg.apiBaseUrl, 'https://example.com/v1');
  assert.equal(customCfg.apiAuthMode, 'both');
  assert.equal(customCfg.aiModel, 'gemini-fast');
  assert.equal(isAiEngineConfigured(customCfg), true);
  assert.equal(isAiEngineConfigured({ ...customCfg, apiKey: '' }), false);
  assert.equal(isAiEngineConfigured({ ...customCfg, apiKey: '', apiAuthMode: 'none' }), true);
  assert.equal(isAiEngineConfigured({ ...customCfg, apiBaseUrl: '' }), false);

  const keyA = buildCacheKey(customCfg, true, 'en', 'vi', false, 'Hello');
  const keyB = buildCacheKey({ ...customCfg, aiModel: 'gpt-oss-120b' }, true, 'en', 'vi', false, 'Hello');
  const keyC = buildCacheKey({ ...customCfg, apiBaseUrl: 'https://other.com/v1' }, true, 'en', 'vi', false, 'Hello');
  assert.notEqual(keyA, keyB);
  assert.notEqual(keyA, keyC);
});

test('manifest.json permits custom OpenAI-compatible hosts and popup contains custom API controls', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.ok(manifest.host_permissions.includes('https://*/*'));
  assert.ok(manifest.host_permissions.includes('http://*/*'));

  const html = fs.readFileSync(path.join(ROOT, 'popup', 'popup.html'), 'utf8');
  for (const id of ['inpBaseUrl', 'selAuthMode', 'inpAiModel', 'btnLoadModels', 'btnTestAi', 'aiTestStatus', 'presetChips']) {
    assert.ok(html.includes(`id="${id}"`), `Missing popup control: #${id}`);
  }
});
