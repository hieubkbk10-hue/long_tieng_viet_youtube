import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { GOLDEN_VIDEO_PROFILE, MAX_VOLUME_PERCENT } from '../lib/constants.js';
import {
  applyPresetToConfig,
  computeAutoLevelerParams,
  computeCompressorParams,
  computeRmsVuPercent,
  extractDomainKey,
  formatBadgeText,
  formatRemainingTime,
  isDefaultPassiveConfig,
  isSafeDomAudioSource,
  sanitizeAudioConfig,
  semitonesToPlaybackRate,
  volumePercentToGain
} from '../lib/dsp-math.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('manifest.json is valid Manifest V3 with alarms, content_scripts, and existing assets', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes('tabCapture'));
  assert.ok(manifest.permissions.includes('offscreen'));
  assert.ok(manifest.permissions.includes('alarms'));
  assert.equal(manifest.content_scripts?.[0]?.js?.[0], 'content/dom-audio-fallback.js');

  const files = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...Object.values(manifest.icons || {}),
    'lib/theme.css',
    'lib/constants.js',
    'lib/dsp-math.js',
    'offscreen/audio-engine.html',
    'offscreen/audio-engine.js',
    'content/dom-audio-fallback.js',
    'popup/popup.css',
    'popup/popup.js'
  ];
  for (const rel of files) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing file: ${rel}`);
  }
});

test('all PNG icons have valid signatures and exact dimensions', () => {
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
    'offscreen/audio-engine.js',
    'content/dom-audio-fallback.js',
    'popup/popup.js',
    'lib/constants.js',
    'lib/dsp-math.js'
  ];
  for (const rel of jsFiles) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'pipe' });
  }
});

test('DSP math clamps volume up to 1000%, EQ, delay, pitch, and computes linear gain safely', () => {
  assert.equal(MAX_VOLUME_PERCENT, 1000);
  const cfg = sanitizeAudioConfig({
    volume: 1500,
    bass: 30,
    mid: -25,
    balance: -150,
    delayMs: 1450,
    pitchSemitones: 12,
    autoLeveler: true,
    cleanVoice: true,
    karaoke: true
  });
  assert.equal(cfg.volume, 1000);
  assert.equal(cfg.bass, 12);
  assert.equal(cfg.mid, -12);
  assert.equal(cfg.balance, -100);
  assert.equal(cfg.delayMs, 1000);
  assert.equal(cfg.pitchSemitones, 6);
  assert.equal(cfg.autoLeveler, true);
  assert.equal(cfg.cleanVoice, true);
  assert.equal(cfg.karaoke, true);

  assert.equal(volumePercentToGain(250, false), 2.5);
  assert.equal(volumePercentToGain(1000, false), 10);
  assert.equal(volumePercentToGain(250, true), 0);

  assert.equal(semitonesToPlaybackRate(0), 1);
  assert.ok(semitonesToPlaybackRate(6) > 1.41 && semitonesToPlaybackRate(6) < 1.42);
  assert.ok(semitonesToPlaybackRate(-6) > 0.7 && semitonesToPlaybackRate(-6) < 0.71);

  assert.equal(isDefaultPassiveConfig(sanitizeAudioConfig({})), true);
  assert.equal(isDefaultPassiveConfig(sanitizeAudioConfig({ autoLeveler: true })), false);
  assert.equal(isDefaultPassiveConfig(sanitizeAudioConfig({ delayMs: 100 })), false);
  assert.equal(isDefaultPassiveConfig(GOLDEN_VIDEO_PROFILE), false);
});

test('EQ presets, Auto-Leveler, 3-tier Limiter, CORS safety guard, VU meter and Sleep timer behave accurately', () => {
  const voice = applyPresetToConfig({ volume: 220, balance: -10, autoLeveler: true }, 'voice');
  assert.equal(voice.preset, 'voice');
  assert.equal(voice.volume, 220);
  assert.equal(voice.balance, -10);
  assert.equal(voice.autoLeveler, true);
  assert.equal(voice.mid, 6);

  const levelerOn = computeAutoLevelerParams({ autoLeveler: true, preset: 'flat' });
  assert.equal(levelerOn.enabled, true);
  assert.equal(levelerOn.threshold, -24);
  assert.ok(levelerOn.makeupGain > 1.3);

  const levelerOff = computeAutoLevelerParams({ autoLeveler: false, preset: 'flat' });
  assert.equal(levelerOff.enabled, false);
  assert.equal(levelerOff.ratio, 1);

  const nightComp = computeCompressorParams({ preset: 'night', limiter: true, volume: 150 });
  assert.equal(nightComp.threshold, -28);
  assert.equal(nightComp.ratio, 10);

  const highLimiter = computeCompressorParams({ preset: 'flat', limiter: true, volume: 400 });
  assert.equal(highLimiter.threshold, -6);
  assert.equal(highLimiter.ratio, 14);

  const ultraLimiter = computeCompressorParams({ preset: 'flat', limiter: true, volume: 850 });
  assert.equal(ultraLimiter.threshold, -10);
  assert.equal(ultraLimiter.ratio, 18);

  const bypassComp = computeCompressorParams({ preset: 'flat', limiter: false, volume: 200 });
  assert.equal(bypassComp.ratio, 1);

  // CORS safety guard for 0-click Auto-Video DOM Audio
  assert.equal(isSafeDomAudioSource({ currentSrc: 'blob:https://www.youtube.com/abc', pageOrigin: 'https://www.youtube.com' }), true);
  assert.equal(isSafeDomAudioSource({ currentSrc: 'https://site.vn/video.mp4', pageOrigin: 'https://site.vn' }), true);
  assert.equal(isSafeDomAudioSource({ currentSrc: 'https://cdn-other.com/video.mp4', pageOrigin: 'https://site.vn', crossOrigin: null }), false);
  assert.equal(isSafeDomAudioSource({ currentSrc: 'https://cdn-other.com/video.mp4', pageOrigin: 'https://site.vn', crossOrigin: 'anonymous' }), true);

  assert.equal(computeRmsVuPercent(new Float32Array(256).fill(0)), 0);
  const loudVu = computeRmsVuPercent(new Float32Array(256).fill(0.5));
  assert.ok(loudVu > 70 && loudVu <= 100);

  assert.equal(extractDomainKey('https://www.youtube.com/watch?v=123'), 'youtube.com');
  assert.equal(formatBadgeText(sanitizeAudioConfig({ volume: 100 })), '');
  assert.equal(formatBadgeText(sanitizeAudioConfig({ volume: 325 })), '325');
  assert.equal(formatBadgeText(sanitizeAudioConfig({ volume: 1000 })), '1000');
  assert.equal(formatBadgeText(sanitizeAudioConfig({ volume: 200, muted: true })), 'MUTE');
  assert.equal(formatRemainingTime(95_000), '01:35');
});
