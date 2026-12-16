(() => {
  if (window.__VBP_DOM_AUDIO_LOADED__) return;
  window.__VBP_DOM_AUDIO_LOADED__ = true;

  const GOLDEN_VIDEO_DEFAULT = {
    volume: 135,
    muted: false,
    preset: 'custom',
    bass: 2.5,
    mid: 2.5,
    treble: 2,
    balance: 0,
    mono: false,
    limiter: true,
    autoLeveler: true,
    cleanVoice: true,
    delayMs: 0,
    karaoke: false,
    pitchSemitones: 0
  };

  let audioCtx = null;
  let inputBus = null;
  let normalGain = null;
  let karaokeGain = null;
  let delayNode = null;
  let hpFilter = null;
  let hum50 = null;
  let hum60 = null;
  let voiceClarity = null;
  let deEss = null;
  let levelerNode = null;
  let gainNode = null;
  let bassNode = null;
  let midNode = null;
  let trebleNode = null;
  let pannerNode = null;
  let compressorNode = null;
  let analyserNode = null;
  let sampleBuf = null;
  let observer = null;
  let active = false;
  let autoVideoEnabled = false;
  let autoProfile = { ...GOLDEN_VIDEO_DEFAULT };
  let currentConfig = null;
  let pitchApplied = false;
  const hookedElements = new WeakSet();

  function clamp(v, min, max) {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;
  }

  function isSafeSource(el) {
    if (!el) return false;
    if (el.srcObject) return true;
    const src = el.currentSrc || el.getAttribute('src') || '';
    if (!src) return true;
    if (src.startsWith('blob:') || src.startsWith('data:')) return true;
    if (el.crossOrigin) return true;
    try {
      const resolved = new URL(src, window.location.href);
      return resolved.origin === window.location.origin;
    } catch {
      return false;
    }
  }

  function ensureGraph() {
    if (audioCtx) {
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return;
    }
    audioCtx = new AudioContext();
    inputBus = audioCtx.createGain();
    const stageBus = audioCtx.createGain();

    // Normal vs Karaoke (Mid-Side L-R + Bass preserve <140Hz)
    normalGain = audioCtx.createGain();
    normalGain.gain.value = 1;

    karaokeGain = audioCtx.createGain();
    karaokeGain.gain.value = 0;

    const splitter = audioCtx.createChannelSplitter(2);
    const invertR = audioCtx.createGain();
    invertR.gain.value = -1;
    const sideSum = audioCtx.createGain();
    sideSum.gain.value = 0.85;

    const bassKeepFilter = audioCtx.createBiquadFilter();
    bassKeepFilter.type = 'lowpass';
    bassKeepFilter.frequency.value = 140;
    const bassKeepGain = audioCtx.createGain();
    bassKeepGain.gain.value = 0.55;

    // Bluetooth Delay
    delayNode = audioCtx.createDelay(2.0);
    delayNode.delayTime.value = 0;

    // Clean Voice Filters
    hpFilter = audioCtx.createBiquadFilter();
    hpFilter.type = 'highpass';
    hpFilter.frequency.value = 10;
    hpFilter.Q.value = 0.7;

    hum50 = audioCtx.createBiquadFilter();
    hum50.type = 'peaking';
    hum50.frequency.value = 50;
    hum50.Q.value = 10;
    hum50.gain.value = 0;

    hum60 = audioCtx.createBiquadFilter();
    hum60.type = 'peaking';
    hum60.frequency.value = 60;
    hum60.Q.value = 10;
    hum60.gain.value = 0;

    voiceClarity = audioCtx.createBiquadFilter();
    voiceClarity.type = 'peaking';
    voiceClarity.frequency.value = 2800;
    voiceClarity.Q.value = 1.2;
    voiceClarity.gain.value = 0;

    deEss = audioCtx.createBiquadFilter();
    deEss.type = 'highshelf';
    deEss.frequency.value = 7500;
    deEss.gain.value = 0;

    // Auto-Leveler
    levelerNode = audioCtx.createDynamicsCompressor();

    // Main Gain
    gainNode = audioCtx.createGain();

    // 3-Band EQ
    bassNode = audioCtx.createBiquadFilter();
    bassNode.type = 'lowshelf';
    bassNode.frequency.value = 115;

    midNode = audioCtx.createBiquadFilter();
    midNode.type = 'peaking';
    midNode.frequency.value = 1200;
    midNode.Q.value = 1.1;

    trebleNode = audioCtx.createBiquadFilter();
    trebleNode.type = 'highshelf';
    trebleNode.frequency.value = 6000;

    pannerNode = audioCtx.createStereoPanner();
    compressorNode = audioCtx.createDynamicsCompressor();

    analyserNode = audioCtx.createAnalyser();
    analyserNode.fftSize = 512;
    analyserNode.smoothingTimeConstant = 0.72;
    sampleBuf = new Float32Array(analyserNode.fftSize);

    // Wire Karaoke + Normal router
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

    // Wire main studio chain
    stageBus.connect(delayNode);
    delayNode.connect(hpFilter);
    hpFilter.connect(hum50);
    hum50.connect(hum60);
    hum60.connect(voiceClarity);
    voiceClarity.connect(deEss);
    deEss.connect(levelerNode);
    levelerNode.connect(gainNode);
    gainNode.connect(bassNode);
    bassNode.connect(midNode);
    midNode.connect(trebleNode);
    trebleNode.connect(pannerNode);
    pannerNode.connect(compressorNode);
    compressorNode.connect(analyserNode);
    analyserNode.connect(audioCtx.destination);
  }

  function applyPitchToElements(semitones = 0) {
    const st = Math.round(clamp(semitones, -6, 6));
    if (st === 0 && !pitchApplied) return;
    const rate = st === 0 ? 1 : Number(Math.pow(2, st / 12).toFixed(4));
    document.querySelectorAll('video, audio').forEach((el) => {
      try {
        if ('preservesPitch' in el) el.preservesPitch = st === 0;
        if ('webkitPreservesPitch' in el) el.webkitPreservesPitch = st === 0;
        el.playbackRate = rate;
      } catch {
        // ignore
      }
    });
    pitchApplied = st !== 0;
  }

  function hookMediaElement(el, { strictCorsGuard = false } = {}) {
    if (!el || hookedElements.has(el)) return false;
    if (strictCorsGuard && !isSafeSource(el)) return false;
    try {
      ensureGraph();
      const src = audioCtx.createMediaElementSource(el);
      src.connect(inputBus);
      hookedElements.add(el);
      return true;
    } catch {
      return false;
    }
  }

  function scanAndHookAll({ strictCorsGuard = false } = {}) {
    let count = 0;
    document.querySelectorAll('video, audio').forEach((el) => {
      if (hookMediaElement(el, { strictCorsGuard })) count += 1;
    });
    if (currentConfig && currentConfig.pitchSemitones) {
      applyPitchToElements(currentConfig.pitchSemitones);
    }
    return count;
  }

  function applyConfig(cfg, { strictCorsGuard = false } = {}) {
    ensureGraph();
    scanAndHookAll({ strictCorsGuard });
    if (!observer) {
      observer = new MutationObserver(() => scanAndHookAll({ strictCorsGuard: autoVideoEnabled && !active }));
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }

    const now = audioCtx.currentTime;
    const tau = 0.015;
    const vol = clamp(cfg.volume, 0, 1000);
    const isNight = cfg.preset === 'night';
    const useLeveler = Boolean(cfg.autoLeveler) || isNight;

    // 1. Karaoke crossfade
    normalGain.gain.setTargetAtTime(cfg.karaoke ? 0 : 1, now, tau);
    karaokeGain.gain.setTargetAtTime(cfg.karaoke ? 1 : 0, now, tau);

    // 2. Bluetooth Delay
    delayNode.delayTime.setTargetAtTime(clamp(cfg.delayMs || 0, 0, 1000) / 1000, now, 0.02);

    // 3. Clean Voice filters
    const clean = Boolean(cfg.cleanVoice);
    hpFilter.frequency.setTargetAtTime(clean ? 85 : 10, now, tau);
    hum50.gain.setTargetAtTime(clean ? -14 : 0, now, tau);
    hum60.gain.setTargetAtTime(clean ? -14 : 0, now, tau);
    voiceClarity.gain.setTargetAtTime(clean ? 3.5 : 0, now, tau);
    deEss.gain.setTargetAtTime(clean ? -2.5 : 0, now, tau);

    // 4. Auto-Leveler compressor
    levelerNode.threshold.setTargetAtTime(isNight ? -30 : useLeveler ? -24 : 0, now, tau);
    levelerNode.knee.setTargetAtTime(isNight ? 24 : useLeveler ? 22 : 0, now, tau);
    levelerNode.ratio.setTargetAtTime(isNight ? 10 : useLeveler ? 7 : 1, now, tau);
    levelerNode.attack.setTargetAtTime(isNight ? 0.005 : useLeveler ? 0.008 : 0.003, now, tau);
    levelerNode.release.setTargetAtTime(isNight ? 0.24 : useLeveler ? 0.25 : 0.1, now, tau);

    // 5. Gain + Makeup
    const baseGain = cfg.muted ? 0 : vol / 100;
    const makeup = !cfg.muted && vol > 0 ? (isNight ? 1.45 : useLeveler ? 1.38 : 1) : 1;
    gainNode.gain.setTargetAtTime(baseGain * makeup, now, tau);

    if (cfg.mono) {
      gainNode.channelCount = 1;
      gainNode.channelCountMode = 'explicit';
    } else {
      gainNode.channelCount = 2;
      gainNode.channelCountMode = 'max';
    }

    // 6. 3-Band EQ & Balance
    bassNode.gain.setTargetAtTime(clamp(cfg.bass, -12, 12), now, tau);
    midNode.gain.setTargetAtTime(clamp(cfg.mid, -12, 12), now, tau);
    trebleNode.gain.setTargetAtTime(clamp(cfg.treble, -12, 12), now, tau);
    pannerNode.pan.setTargetAtTime(clamp(cfg.balance, -100, 100) / 100, now, tau);

    // 7. 3-Tier Protective Limiter
    const isUltra = !isNight && cfg.limiter && vol > 600;
    const threshold = isNight ? -28 : isUltra ? -10 : cfg.limiter ? (vol > 250 ? -6 : -3) : 0;
    const knee = isNight ? 24 : isUltra ? 10 : cfg.limiter ? 12 : 0;
    const ratio = isNight ? 10 : isUltra ? 18 : cfg.limiter ? 14 : 1;
    const attack = isNight ? 0.005 : isUltra ? 0.001 : cfg.limiter ? 0.002 : 0.003;
    const release = isNight ? 0.22 : isUltra ? 0.14 : cfg.limiter ? 0.12 : 0.1;
    compressorNode.threshold.setTargetAtTime(threshold, now, tau);
    compressorNode.knee.setTargetAtTime(knee, now, tau);
    compressorNode.ratio.setTargetAtTime(ratio, now, tau);
    compressorNode.attack.setTargetAtTime(attack, now, tau);
    compressorNode.release.setTargetAtTime(release, now, tau);

    // 8. Pitch Shift on DOM media elements
    applyPitchToElements(cfg.pitchSemitones || 0);

    currentConfig = cfg;
    active = true;
  }

  function resetToUnity() {
    applyPitchToElements(0);
    if (!audioCtx || !gainNode) {
      active = false;
      currentConfig = null;
      return;
    }
    const now = audioCtx.currentTime;
    const tau = 0.015;
    normalGain.gain.setTargetAtTime(1, now, tau);
    karaokeGain.gain.setTargetAtTime(0, now, tau);
    delayNode.delayTime.setTargetAtTime(0, now, tau);
    hpFilter.frequency.setTargetAtTime(10, now, tau);
    hum50.gain.setTargetAtTime(0, now, tau);
    hum60.gain.setTargetAtTime(0, now, tau);
    voiceClarity.gain.setTargetAtTime(0, now, tau);
    deEss.gain.setTargetAtTime(0, now, tau);
    levelerNode.threshold.setTargetAtTime(0, now, tau);
    levelerNode.ratio.setTargetAtTime(1, now, tau);
    gainNode.gain.setTargetAtTime(1, now, tau);
    gainNode.channelCount = 2;
    gainNode.channelCountMode = 'max';
    bassNode.gain.setTargetAtTime(0, now, tau);
    midNode.gain.setTargetAtTime(0, now, tau);
    trebleNode.gain.setTargetAtTime(0, now, tau);
    pannerNode.pan.setTargetAtTime(0, now, tau);
    compressorNode.threshold.setTargetAtTime(0, now, tau);
    compressorNode.ratio.setTargetAtTime(1, now, tau);
    active = false;
    currentConfig = null;
  }

  function getVuLevel() {
    if (!active || !analyserNode || !audioCtx || audioCtx.state !== 'running') return 0;
    analyserNode.getFloatTimeDomainData(sampleBuf);
    let sumSq = 0;
    for (let i = 0; i < sampleBuf.length; i++) sumSq += sampleBuf[i] * sampleBuf[i];
    const rms = Math.sqrt(sumSq / sampleBuf.length);
    return Math.round(clamp(Math.pow(rms * 2.2, 0.72) * 100, 0, 100));
  }

  // ============================================================================
  // 0-CLICK AUTO-VIDEO ENGINE (Activates automatically when user turns on Auto mode)
  // ============================================================================

  function tryAutoAttachForVideo(el) {
    if (!autoVideoEnabled) return;
    if (!el || el.tagName !== 'VIDEO') return;
    if (!isSafeSource(el)) return;

    const alreadyActive = active;
    applyConfig(currentConfig || autoProfile, { strictCorsGuard: true });
    if (!alreadyActive) {
      chrome.runtime
        .sendMessage({
          type: 'VBP_DOM_AUTO_ATTACHED',
          config: currentConfig || autoProfile
        })
        .catch(() => {});
    }
  }

  function resolveAutoProfile(storageData) {
    const host = (window.location.hostname || '').replace(/^www\./, '').toLowerCase();
    const rememberDomain = storageData.vbp_remember_domain !== false;
    const domainPresets = storageData.vbp_domain_presets || {};
    if (rememberDomain && host && domainPresets[host]) {
      return { ...GOLDEN_VIDEO_DEFAULT, ...domainPresets[host] };
    }
    return { ...GOLDEN_VIDEO_DEFAULT };
  }

  function initAutoVideoWatcher() {
    chrome.storage.local
      .get(['vbp_auto_video', 'vbp_remember_domain', 'vbp_domain_presets'])
      .then((data) => {
        autoVideoEnabled = Boolean(data.vbp_auto_video);
        autoProfile = resolveAutoProfile(data);
        if (autoVideoEnabled) {
          document.querySelectorAll('video').forEach((v) => {
            if (!v.paused && !v.ended) tryAutoAttachForVideo(v);
          });
        }
      })
      .catch(() => {});

    document.addEventListener(
      'playing',
      (e) => {
        if (e.target && e.target.tagName === 'VIDEO') {
          tryAutoAttachForVideo(e.target);
        }
      },
      true
    );

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.vbp_auto_video) {
        autoVideoEnabled = Boolean(changes.vbp_auto_video.newValue);
        if (autoVideoEnabled) {
          document.querySelectorAll('video').forEach((v) => {
            if (!v.paused && !v.ended) tryAutoAttachForVideo(v);
          });
        }
      }
    });
  }

  initAutoVideoWatcher();

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.target !== 'dom-audio') return;

    if (message.type === 'VBP_DOM_UPDATE') {
      try {
        applyConfig(message.config, { strictCorsGuard: false });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Lỗi DOM Audio.' });
      }
      return;
    }

    if (message.type === 'VBP_DOM_PITCH') {
      try {
        applyPitchToElements(message.pitchSemitones || 0);
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Lỗi chỉnh tông giọng.' });
      }
      return;
    }

    if (message.type === 'VBP_DOM_RESET') {
      resetToUnity();
      sendResponse({ ok: true });
      return;
    }

    if (message.type === 'VBP_DOM_VU') {
      sendResponse({ level: getVuLevel(), active });
      return;
    }
  });
})();
