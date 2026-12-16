import { MSG } from '../lib/constants.js';
import {
  computeAutoLevelerParams,
  computeCompressorParams,
  computeRmsVuPercent,
  sanitizeAudioConfig,
  volumePercentToGain
} from '../lib/dsp-math.js';

/**
 * Multi-tab Studio Web Audio DSP Engine running inside Chrome's MV3 Offscreen Document.
 * Pipeline:
 *   Source -> InputBus -> [Normal | Karaoke Center-Cancel + Bass Preserve] -> StageBus
 *   -> Delay (Bluetooth Sync 0..1000ms) -> CleanVoice (HP 85Hz + 50/60Hz Hum Cut + Clarity)
 *   -> Auto-Leveler -> Pre-Gain (0..1000% + Mono) -> 3-Band EQ -> Balance -> 3-Tier Limiter -> Analyser -> Output
 */

const chains = new Map(); // tabId -> TabAudioChain

function applyConfigToChain(chain, rawConfig) {
  const cfg = sanitizeAudioConfig(rawConfig);
  const now = chain.ctx.currentTime;
  const tau = 0.015; // 15ms smooth ramp prevents audible clicks/pops

  // 1. Normal vs Karaoke (center-channel vocal removal with sub-140Hz bass keep)
  chain.normalGain.gain.setTargetAtTime(cfg.karaoke ? 0 : 1, now, tau);
  chain.karaokeGain.gain.setTargetAtTime(cfg.karaoke ? 1 : 0, now, tau);

  // 2. Bluetooth Audio Sync Delay (0 .. 1.0s)
  chain.delay.delayTime.setTargetAtTime((cfg.delayMs || 0) / 1000, now, 0.02);

  // 3. Clean Voice / Noise & Hum Filter (click-free parameter transitions)
  chain.hpFilter.frequency.setTargetAtTime(cfg.cleanVoice ? 85 : 10, now, tau);
  chain.hum50.gain.setTargetAtTime(cfg.cleanVoice ? -14 : 0, now, tau);
  chain.hum60.gain.setTargetAtTime(cfg.cleanVoice ? -14 : 0, now, tau);
  chain.voiceClarity.gain.setTargetAtTime(cfg.cleanVoice ? 3.5 : 0, now, tau);
  chain.deEss.gain.setTargetAtTime(cfg.cleanVoice ? -2.5 : 0, now, tau);

  // 4. Smart Auto-Leveler (evens quiet videos & loud ads)
  const leveler = computeAutoLevelerParams(cfg);
  chain.leveler.threshold.setTargetAtTime(leveler.threshold, now, tau);
  chain.leveler.knee.setTargetAtTime(leveler.knee, now, tau);
  chain.leveler.ratio.setTargetAtTime(leveler.ratio, now, tau);
  chain.leveler.attack.setTargetAtTime(leveler.attack, now, tau);
  chain.leveler.release.setTargetAtTime(leveler.release, now, tau);

  // 5. Pre-Gain (0..1000%) + Auto-Leveler makeup gain
  const baseGain = volumePercentToGain(cfg.volume, cfg.muted);
  const makeup = !cfg.muted && cfg.volume > 0 ? leveler.makeupGain : 1;
  chain.gain.gain.setTargetAtTime(baseGain * makeup, now, tau);

  // 6. Mono mixdown (fixes 1-ear broken videos cleanly)
  if (cfg.mono) {
    chain.gain.channelCount = 1;
    chain.gain.channelCountMode = 'explicit';
    chain.gain.channelInterpretation = 'speakers';
  } else {
    chain.gain.channelCount = 2;
    chain.gain.channelCountMode = 'max';
    chain.gain.channelInterpretation = 'speakers';
  }

  // 7. 3-Band Equalizer
  chain.bass.gain.setTargetAtTime(cfg.bass, now, tau);
  chain.mid.gain.setTargetAtTime(cfg.mid, now, tau);
  chain.treble.gain.setTargetAtTime(cfg.treble, now, tau);

  // 8. Stereo Balance (-1.0 Left .. 0 Center .. +1.0 Right)
  chain.panner.pan.setTargetAtTime(cfg.balance / 100, now, tau);

  // 9. Protective 3-Tier Brickwall Limiter / Night Mode Compressor
  const comp = computeCompressorParams(cfg);
  chain.compressor.threshold.setTargetAtTime(comp.threshold, now, tau);
  chain.compressor.knee.setTargetAtTime(comp.knee, now, tau);
  chain.compressor.ratio.setTargetAtTime(comp.ratio, now, tau);
  chain.compressor.attack.setTargetAtTime(comp.attack, now, tau);
  chain.compressor.release.setTargetAtTime(comp.release, now, tau);

  chain.config = cfg;
}

async function stopTabChain(tabId) {
  const chain = chains.get(tabId);
  if (!chain) return;
  chains.delete(tabId);

  try {
    chain.stream.getTracks().forEach((t) => t.stop());
  } catch {
    // ignore
  }
  try {
    await chain.ctx.close();
  } catch {
    // ignore
  }
}

async function initTabChain(tabId, streamId, config) {
  if (chains.has(tabId)) {
    applyConfigToChain(chains.get(tabId), config);
    return { ok: true, alreadyActive: true };
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId
      }
    },
    video: false
  });

  const ctx = new AudioContext();
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }

  const source = ctx.createMediaStreamSource(stream);
  const inputBus = ctx.createGain();
  const stageBus = ctx.createGain();

  // Normal path
  const normalGain = ctx.createGain();
  normalGain.gain.value = 1;

  // Karaoke path: Mid-Side vocal cancellation (L - R) + Low-end bass preservation (<140Hz)
  const karaokeGain = ctx.createGain();
  karaokeGain.gain.value = 0;

  const splitter = ctx.createChannelSplitter(2);
  const invertR = ctx.createGain();
  invertR.gain.value = -1;
  const sideSum = ctx.createGain();
  sideSum.gain.value = 0.85;

  const bassKeepFilter = ctx.createBiquadFilter();
  bassKeepFilter.type = 'lowpass';
  bassKeepFilter.frequency.value = 140;
  const bassKeepGain = ctx.createGain();
  bassKeepGain.gain.value = 0.55;

  // Delay (Bluetooth sync up to 2s)
  const delay = ctx.createDelay(2.0);
  delay.delayTime.value = 0;

  // Clean Voice cascade
  const hpFilter = ctx.createBiquadFilter();
  hpFilter.type = 'highpass';
  hpFilter.frequency.value = 10;
  hpFilter.Q.value = 0.7;

  const hum50 = ctx.createBiquadFilter();
  hum50.type = 'peaking';
  hum50.frequency.value = 50;
  hum50.Q.value = 10;
  hum50.gain.value = 0;

  const hum60 = ctx.createBiquadFilter();
  hum60.type = 'peaking';
  hum60.frequency.value = 60;
  hum60.Q.value = 10;
  hum60.gain.value = 0;

  const voiceClarity = ctx.createBiquadFilter();
  voiceClarity.type = 'peaking';
  voiceClarity.frequency.value = 2800;
  voiceClarity.Q.value = 1.2;
  voiceClarity.gain.value = 0;

  const deEss = ctx.createBiquadFilter();
  deEss.type = 'highshelf';
  deEss.frequency.value = 7500;
  deEss.gain.value = 0;

  // Auto-Leveler compressor
  const leveler = ctx.createDynamicsCompressor();

  // Main Boost Gain
  const gain = ctx.createGain();

  // 3-Band EQ
  const bass = ctx.createBiquadFilter();
  bass.type = 'lowshelf';
  bass.frequency.value = 115;

  const mid = ctx.createBiquadFilter();
  mid.type = 'peaking';
  mid.frequency.value = 1200;
  mid.Q.value = 1.1;

  const treble = ctx.createBiquadFilter();
  treble.type = 'highshelf';
  treble.frequency.value = 6000;

  const panner = ctx.createStereoPanner();
  const compressor = ctx.createDynamicsCompressor();

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  analyser.smoothingTimeConstant = 0.72;
  const sampleBuf = new Float32Array(analyser.fftSize);

  // Wire Karaoke + Normal parallel router
  source.connect(inputBus);
  inputBus.connect(normalGain);
  normalGain.connect(stageBus);

  inputBus.connect(splitter);
  splitter.connect(sideSum, 0);
  splitter.connect(invertR, 1);
  invertR.connect(sideSum);
  sideSum.connect(karaokeGain);

  inputBus.connect(bassKeepFilter);
  bassKeepFilter.connect(bassKeepGain);
  bassKeepGain.connect(karaokeGain);
  karaokeGain.connect(stageBus);

  // Wire main studio DSP chain
  stageBus.connect(delay);
  delay.connect(hpFilter);
  hpFilter.connect(hum50);
  hum50.connect(hum60);
  hum60.connect(voiceClarity);
  voiceClarity.connect(deEss);
  deEss.connect(leveler);
  leveler.connect(gain);
  gain.connect(bass);
  bass.connect(mid);
  mid.connect(treble);
  treble.connect(panner);
  panner.connect(compressor);
  compressor.connect(analyser);
  analyser.connect(ctx.destination);

  const chain = {
    tabId,
    stream,
    ctx,
    source,
    normalGain,
    karaokeGain,
    delay,
    hpFilter,
    hum50,
    hum60,
    voiceClarity,
    deEss,
    leveler,
    gain,
    bass,
    mid,
    treble,
    panner,
    compressor,
    analyser,
    sampleBuf,
    config: sanitizeAudioConfig(config)
  };

  stream.getAudioTracks().forEach((track) => {
    track.addEventListener('ended', () => {
      stopTabChain(tabId);
    });
  });

  chains.set(tabId, chain);
  applyConfigToChain(chain, config);
  return { ok: true };
}

function getTabVu(tabId) {
  const chain = chains.get(tabId);
  if (!chain || chain.ctx.state !== 'running') return 0;
  chain.analyser.getFloatTimeDomainData(chain.sampleBuf);
  return computeRmsVuPercent(chain.sampleBuf);
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') return;

  if (message.type === MSG.OFF_INIT_TAB) {
    initTabChain(message.tabId, message.streamId, message.config)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Không thể bắt âm thanh tab.' }));
    return true;
  }

  if (message.type === MSG.OFF_UPDATE_TAB) {
    const chain = chains.get(message.tabId);
    if (!chain) {
      sendResponse({ ok: false, needsInit: true });
      return;
    }
    if (chain.ctx.state === 'suspended') {
      chain.ctx.resume().catch(() => {});
    }
    applyConfigToChain(chain, message.config);
    sendResponse({ ok: true });
    return;
  }

  if (message.type === MSG.OFF_STOP_TAB) {
    stopTabChain(message.tabId).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === MSG.OFF_HAS_TAB) {
    sendResponse({ active: chains.has(message.tabId) });
    return;
  }

  if (message.type === MSG.OFF_GET_VU) {
    sendResponse({ level: getTabVu(message.tabId), active: chains.has(message.tabId) });
    return;
  }
});
