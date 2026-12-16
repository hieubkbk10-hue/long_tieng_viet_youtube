import { DEFAULT_AUDIO_CONFIG, EQ_PRESETS, MAX_DELAY_MS, MAX_VOLUME_PERCENT } from './constants.js';

/**
 * Pure audio DSP math helpers (clamping, gain conversion, compressor curves,
 * auto-leveler, pitch shift, CORS safety check, VU scaling).
 */

export function clamp(val, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeAudioConfig(partial = {}, base = DEFAULT_AUDIO_CONFIG) {
  const merged = { ...DEFAULT_AUDIO_CONFIG, ...base, ...partial };
  return {
    volume: Math.round(clamp(merged.volume, 0, MAX_VOLUME_PERCENT)),
    muted: Boolean(merged.muted),
    preset: String(merged.preset || 'flat'),
    bass: Math.round(clamp(merged.bass, -12, 12) * 2) / 2,
    mid: Math.round(clamp(merged.mid, -12, 12) * 2) / 2,
    treble: Math.round(clamp(merged.treble, -12, 12) * 2) / 2,
    balance: Math.round(clamp(merged.balance, -100, 100)),
    mono: Boolean(merged.mono),
    limiter: Boolean(merged.limiter),
    autoLeveler: Boolean(merged.autoLeveler),
    cleanVoice: Boolean(merged.cleanVoice),
    delayMs: Math.round(clamp(merged.delayMs, 0, MAX_DELAY_MS) / 25) * 25,
    karaoke: Boolean(merged.karaoke),
    pitchSemitones: Math.round(clamp(merged.pitchSemitones, -6, 6))
  };
}

/**
 * Applies a named EQ preset cleanly while preserving volume, balance, mono, and extras.
 */
export function applyPresetToConfig(current, presetId) {
  const p = EQ_PRESETS[presetId];
  if (!p) return sanitizeAudioConfig(current);
  return sanitizeAudioConfig(
    {
      preset: p.id,
      bass: p.bass,
      mid: p.mid,
      treble: p.treble,
      limiter: p.limiter
    },
    current
  );
}

/**
 * Converts UI volume (0..1000%) + mute flag into linear GainNode multiplier (0..10.0).
 */
export function volumePercentToGain(volumePct, muted = false) {
  if (muted) return 0;
  return clamp(volumePct, 0, MAX_VOLUME_PERCENT) / 100;
}

/**
 * Converts semitone offset (-6..+6) to HTMLMediaElement playbackRate multiplier.
 */
export function semitonesToPlaybackRate(semitones = 0) {
  const st = clamp(semitones, -6, 6);
  if (st === 0) return 1;
  return Number(Math.pow(2, st / 12).toFixed(4));
}

/**
 * Computes Smart Auto-Leveler stage parameters (evens out quiet videos & loud ads).
 */
export function computeAutoLevelerParams({ autoLeveler = false, preset = 'flat' } = {}) {
  if (preset === 'night') {
    return {
      enabled: true,
      threshold: -30,
      knee: 24,
      ratio: 10,
      attack: 0.005,
      release: 0.24,
      makeupGain: 1.45
    };
  }
  if (autoLeveler) {
    return {
      enabled: true,
      threshold: -24,
      knee: 22,
      ratio: 7,
      attack: 0.008,
      release: 0.25,
      makeupGain: 1.38
    };
  }
  return {
    enabled: false,
    threshold: 0,
    knee: 0,
    ratio: 1,
    attack: 0.003,
    release: 0.1,
    makeupGain: 1
  };
}

/**
 * Returns optimal DynamicsCompressorNode settings for anti-clipping limiter vs Night Mode.
 */
export function computeCompressorParams({ limiter = true, preset = 'flat', volume = 100 } = {}) {
  const isNight = preset === 'night';
  if (isNight) {
    // Strong leveling: boosts quiet speech & clamps sudden explosions/ads
    return { threshold: -28, knee: 24, ratio: 10, attack: 0.005, release: 0.22 };
  }
  if (!limiter) {
    // Effectively bypassed transparent ceiling
    return { threshold: 0, knee: 0, ratio: 1, attack: 0.003, release: 0.1 };
  }
  // 3-tier protective brickwall limiter tightens smoothly at >250% and >600% up to 1000%
  if (volume > 600) {
    return { threshold: -10, knee: 10, ratio: 18, attack: 0.001, release: 0.14 };
  }
  const threshold = volume > 250 ? -6 : -3;
  return { threshold, knee: 12, ratio: 14, attack: 0.002, release: 0.12 };
}

/**
 * Computes normalized VU level (0..100) from time-domain Float32Array samples.
 */
export function computeRmsVuPercent(timeDomainSamples) {
  if (!timeDomainSamples || timeDomainSamples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < timeDomainSamples.length; i++) {
    const s = timeDomainSamples[i];
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / timeDomainSamples.length);
  // Perceptual curve so normal speech reads ~40-65% and loud peaks hit 90-100%
  return Math.round(clamp(Math.pow(rms * 2.2, 0.72) * 100, 0, 100));
}

export function isDefaultPassiveConfig(cfg) {
  return (
    !cfg.muted &&
    cfg.volume === 100 &&
    cfg.bass === 0 &&
    cfg.mid === 0 &&
    cfg.treble === 0 &&
    cfg.balance === 0 &&
    !cfg.mono &&
    !cfg.autoLeveler &&
    !cfg.cleanVoice &&
    (cfg.delayMs || 0) === 0 &&
    !cfg.karaoke &&
    (cfg.pitchSemitones || 0) === 0 &&
    cfg.preset === 'flat'
  );
}

/**
 * Guards against Web Audio CORS silent-tainting when hooking <video>/<audio> in DOM mode.
 * Safe when: MSE blob: URL, MediaStream srcObject, data: URL, same-origin URL, or crossOrigin attr set.
 */
export function isSafeDomAudioSource({
  currentSrc = '',
  pageOrigin = '',
  crossOrigin = null,
  hasSrcObject = false
} = {}) {
  if (hasSrcObject) return true;
  if (!currentSrc) return true;
  if (currentSrc.startsWith('blob:') || currentSrc.startsWith('data:')) return true;
  if (crossOrigin) return true;
  try {
    const resolved = new URL(currentSrc, pageOrigin || undefined);
    return Boolean(pageOrigin && resolved.origin === pageOrigin);
  } catch {
    return false;
  }
}

export function extractDomainKey(url = '') {
  try {
    const u = new URL(url);
    if (!u.protocol.startsWith('http')) return '';
    return u.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

export function formatBadgeText(cfg) {
  if (!cfg) return '';
  if (cfg.muted || cfg.volume === 0) return 'MUTE';
  if (isDefaultPassiveConfig(cfg)) return '';
  return `${cfg.volume}`;
}

export function formatRemainingTime(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
