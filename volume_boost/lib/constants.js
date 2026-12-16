export const MSG = {
  // Popup <-> Service Worker
  GET_STATE: 'VBP_GET_STATE',
  UPDATE_TAB_AUDIO: 'VBP_UPDATE_TAB_AUDIO',
  RESET_TAB_AUDIO: 'VBP_RESET_TAB_AUDIO',
  FOCUS_TAB: 'VBP_FOCUS_TAB',
  TOGGLE_TAB_MUTE: 'VBP_TOGGLE_TAB_MUTE',
  GET_VU_LEVEL: 'VBP_GET_VU_LEVEL',
  TOGGLE_DOMAIN_MEMORY: 'VBP_TOGGLE_DOMAIN_MEMORY',
  TOGGLE_AUTO_VIDEO: 'VBP_TOGGLE_AUTO_VIDEO',
  TOGGLE_SOLO_TAB: 'VBP_TOGGLE_SOLO_TAB',
  SET_SLEEP_TIMER: 'VBP_SET_SLEEP_TIMER',

  // Content Script (Auto-Video DOM Engine) -> Service Worker
  DOM_AUTO_ATTACHED: 'VBP_DOM_AUTO_ATTACHED',

  // Service Worker <-> Offscreen Audio Engine
  OFF_INIT_TAB: 'VBP_OFF_INIT_TAB',
  OFF_UPDATE_TAB: 'VBP_OFF_UPDATE_TAB',
  OFF_STOP_TAB: 'VBP_OFF_STOP_TAB',
  OFF_GET_VU: 'VBP_OFF_GET_VU',
  OFF_HAS_TAB: 'VBP_OFF_HAS_TAB'
};

export const MAX_VOLUME_PERCENT = 1000;
export const MAX_DELAY_MS = 1000;
export const SLEEP_TIMER_PRESETS = [0, 15, 30, 60];

export const DEFAULT_AUDIO_CONFIG = {
  volume: 100,       // 0 .. 1000 (%)
  muted: false,
  preset: 'flat',    // flat | voice | bass | night | cinema | custom
  bass: 0,           // -12 .. +12 dB
  mid: 0,            // -12 .. +12 dB
  treble: 0,         // -12 .. +12 dB
  balance: 0,        // -100 .. +100 (L..R)
  mono: false,
  limiter: true,     // Anti-distortion 3-tier DynamicsCompressor ON by default
  autoLeveler: false, // Smart volume normalizer (lifts quiet speech, tames loud ads)
  cleanVoice: false,  // High-pass 85Hz + 50/60Hz hum notch + voice clarity
  delayMs: 0,         // 0 .. 1000 ms Bluetooth A/V sync delay
  karaoke: false,     // Center-channel vocal removal with bass preservation
  pitchSemitones: 0   // -6 .. +6 semitones (DOM video/audio pitch shift)
};

export const GOLDEN_VIDEO_PROFILE = {
  ...DEFAULT_AUDIO_CONFIG,
  volume: 135,
  preset: 'custom',
  bass: 2.5,
  mid: 2.5,
  treble: 2,
  limiter: true,
  autoLeveler: true,
  cleanVoice: true
};

export const EQ_PRESETS = {
  flat: {
    id: 'flat',
    label: 'Mặc định',
    bass: 0,
    mid: 0,
    treble: 0,
    limiter: true,
    nightMode: false
  },
  voice: {
    id: 'voice',
    label: 'Rõ giọng',
    bass: -4,
    mid: 6,
    treble: 3,
    limiter: true,
    nightMode: false
  },
  bass: {
    id: 'bass',
    label: 'Bass+',
    bass: 7,
    mid: 0,
    treble: 1.5,
    limiter: true,
    nightMode: false
  },
  night: {
    id: 'night',
    label: 'Ban đêm',
    bass: -3,
    mid: 4,
    treble: -1,
    limiter: true,
    nightMode: true
  },
  cinema: {
    id: 'cinema',
    label: 'Phim',
    bass: 4,
    mid: 1,
    treble: 3.5,
    limiter: true,
    nightMode: false
  }
};

export const VOLUME_QUICK_STEPS = [0, 100, 200, 400, 700, 1000];
