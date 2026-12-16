import { DEFAULT_AUDIO_CONFIG, EQ_PRESETS, MSG } from '../lib/constants.js';
import { applyPresetToConfig, formatRemainingTime } from '../lib/dsp-math.js';

const state = {
  tab: null,
  domain: '',
  rememberDomain: true,
  autoVideo: false,
  soloActive: false,
  sleepTimer: null,
  savedDomainPreset: null,
  active: false,
  config: { ...DEFAULT_AUDIO_CONFIG },
  audioTabs: []
};

const errorBox = document.getElementById('error-box');
const statusPill = document.getElementById('status-pill');
const domainBanner = document.getElementById('domain-banner');
const domainBannerText = document.getElementById('domain-banner-text');

const btnAutoVideo = document.getElementById('btn-auto-video');
const tabNameEl = document.getElementById('tab-name');
const volReadout = document.getElementById('vol-readout');
const volSlider = document.getElementById('vol-slider');
const vuFill = document.getElementById('vu-fill');

const btnMute = document.getElementById('btn-mute');
const iconVolOn = document.getElementById('icon-vol-on');
const iconVolOff = document.getElementById('icon-vol-off');

const chipLeveler = document.getElementById('chip-leveler');
const chipClean = document.getElementById('chip-clean');
const chipLimiter = document.getElementById('chip-limiter');
const chipSolo = document.getElementById('chip-solo');
const chipMono = document.getElementById('chip-mono');
const chipRemember = document.getElementById('chip-remember');
const chipKaraoke = document.getElementById('chip-karaoke');

const eqBass = document.getElementById('eq-bass');
const eqMid = document.getElementById('eq-mid');
const eqTreble = document.getElementById('eq-treble');
const eqBalance = document.getElementById('eq-balance');

const ctrlDelay = document.getElementById('ctrl-delay');
const ctrlDelayVal = document.getElementById('ctrl-delay-val');
const ctrlPitch = document.getElementById('ctrl-pitch');
const ctrlPitchVal = document.getElementById('ctrl-pitch-val');
const extrasBadge = document.getElementById('extras-badge');
const sleepCountdown = document.getElementById('sleep-countdown');

const tabsSection = document.getElementById('tabs-section');
const tabsCount = document.getElementById('tabs-count');
const tabsList = document.getElementById('tabs-list');

let vuTimer = null;
let countdownTimer = null;

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.classList.remove('hidden');
}

function clearError() {
  errorBox.textContent = '';
  errorBox.classList.add('hidden');
}

function formatDb(v) {
  const n = Number(v) || 0;
  return `${n > 0 ? '+' : ''}${n} dB`;
}

function formatBalance(v) {
  const n = Number(v) || 0;
  if (n === 0) return 'Giữa';
  return n < 0 ? `L ${Math.abs(n)}%` : `R ${n}%`;
}

function formatPitch(st) {
  const n = Number(st) || 0;
  if (n === 0) return 'Gốc';
  return `${n > 0 ? '+' : ''}${n} st`;
}

function updateSleepCountdownUI() {
  const timer = state.sleepTimer;
  if (!timer || !timer.endTime || timer.endTime <= Date.now()) {
    state.sleepTimer = null;
    sleepCountdown.classList.add('hidden');
    document.querySelectorAll('#sleep-group .step-btn').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.mins) === 0);
    });
    return;
  }
  const rem = timer.endTime - Date.now();
  sleepCountdown.textContent = `Còn ${formatRemainingTime(rem)}`;
  sleepCountdown.classList.remove('hidden');
  document.querySelectorAll('#sleep-group .step-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.mins) === Number(timer.minutes));
  });
}

function renderUI() {
  const cfg = state.config;

  statusPill.textContent = state.autoVideo ? 'Auto' : state.active ? 'Đang bật' : 'Gốc';
  statusPill.classList.toggle('is-live', state.active || state.autoVideo);

  btnAutoVideo.classList.toggle('is-on', state.autoVideo);
  btnAutoVideo.setAttribute('aria-checked', String(state.autoVideo));

  if (state.tab) {
    tabNameEl.textContent = state.tab.title || state.domain || 'Tab hiện tại';
  }

  const isMuted = cfg.muted || cfg.volume === 0;
  volReadout.textContent = isMuted ? 'MUTE' : `${cfg.volume}%`;
  volReadout.classList.toggle('is-muted', isMuted);
  volReadout.classList.toggle('is-boosted', !isMuted && cfg.volume > 100 && cfg.volume <= 300);
  volReadout.classList.toggle('is-high', !isMuted && cfg.volume > 300 && cfg.volume <= 600);
  volReadout.classList.toggle('is-ultra', !isMuted && cfg.volume > 600);

  btnMute.classList.toggle('is-muted', isMuted);
  iconVolOn.classList.toggle('hidden', isMuted);
  iconVolOff.classList.toggle('hidden', !isMuted);

  volSlider.value = String(cfg.volume);

  document.querySelectorAll('#vol-steps .step-btn').forEach((b) => {
    const v = Number(b.dataset.vol);
    b.classList.toggle('active', (isMuted && v === 0) || (!isMuted && cfg.volume === v));
  });

  document.querySelectorAll('#preset-group .preset-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.preset === cfg.preset);
  });

  chipLeveler.classList.toggle('active', Boolean(cfg.autoLeveler));
  chipClean.classList.toggle('active', Boolean(cfg.cleanVoice));
  chipLimiter.classList.toggle('active', Boolean(cfg.limiter));
  chipSolo.classList.toggle('active', Boolean(state.soloActive));
  chipMono.classList.toggle('active', Boolean(cfg.mono));
  chipRemember.classList.toggle('active', Boolean(state.rememberDomain));
  chipKaraoke.classList.toggle('active', Boolean(cfg.karaoke));

  eqBass.value = String(cfg.bass);
  eqMid.value = String(cfg.mid);
  eqTreble.value = String(cfg.treble);
  eqBalance.value = String(cfg.balance);
  document.getElementById('eq-bass-val').textContent = formatDb(cfg.bass);
  document.getElementById('eq-mid-val').textContent = formatDb(cfg.mid);
  document.getElementById('eq-treble-val').textContent = formatDb(cfg.treble);
  document.getElementById('eq-balance-val').textContent = formatBalance(cfg.balance);

  ctrlDelay.value = String(cfg.delayMs || 0);
  ctrlDelayVal.textContent = `${cfg.delayMs || 0} ms`;
  ctrlPitch.value = String(cfg.pitchSemitones || 0);
  ctrlPitchVal.textContent = formatPitch(cfg.pitchSemitones || 0);

  const hasExtras =
    (cfg.delayMs || 0) > 0 ||
    Boolean(cfg.karaoke) ||
    (cfg.pitchSemitones || 0) !== 0 ||
    Boolean(state.sleepTimer && state.sleepTimer.endTime > Date.now());
  extrasBadge.classList.toggle('hidden', !hasExtras);
  updateSleepCountdownUI();

  if (!state.active && state.savedDomainPreset && state.domain) {
    const pLabel = EQ_PRESETS[state.savedDomainPreset.preset]?.label || 'Tùy chỉnh';
    domainBannerText.textContent = `${state.domain}: ${state.savedDomainPreset.volume}% • ${pLabel}`;
    domainBanner.classList.remove('hidden');
  } else {
    domainBanner.classList.add('hidden');
  }

  renderAudioTabs();
}

function renderAudioTabs() {
  if (!state.audioTabs || state.audioTabs.length === 0) {
    tabsSection.classList.add('hidden');
    return;
  }
  tabsSection.classList.remove('hidden');
  tabsCount.textContent = `${state.audioTabs.length} tab`;
  tabsList.innerHTML = '';

  for (const t of state.audioTabs) {
    const row = document.createElement('div');
    row.className = `tab-item${t.isCurrent ? ' is-current' : ''}`;

    const top = document.createElement('div');
    top.className = 'tab-row-top';

    if (t.favIconUrl) {
      const img = document.createElement('img');
      img.className = 'tab-fav';
      img.src = t.favIconUrl;
      img.alt = '';
      top.appendChild(img);
    }

    const title = document.createElement('span');
    title.className = 'tab-title';
    title.textContent = t.title;
    title.title = 'Nhấn để chuyển tới tab này';

    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'tab-mute-mini';
    muteBtn.textContent = t.muted || t.chromeMuted ? 'Bật' : 'Tắt';
    muteBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await chrome.runtime.sendMessage({ type: MSG.TOGGLE_TAB_MUTE, tabId: t.id });
      await loadState();
    });

    top.append(title, muteBtn);
    top.addEventListener('click', async () => {
      if (!t.isCurrent) {
        await chrome.runtime.sendMessage({ type: MSG.FOCUS_TAB, tabId: t.id });
        window.close();
      }
    });

    // Inline Mini Mixer Slider for every audible tab!
    const mixer = document.createElement('div');
    mixer.className = 'tab-row-mixer';

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'tab-mini-slider';
    slider.min = '0';
    slider.max = '1000';
    slider.step = '10';
    slider.value = String(t.muted || t.chromeMuted ? 0 : t.volume);
    slider.setAttribute('aria-label', `Âm lượng ${t.title}`);

    const pill = document.createElement('span');
    pill.className = 'tab-vol-pill';
    pill.textContent = t.muted || t.chromeMuted ? 'MUTE' : `${t.volume}%`;

    slider.addEventListener('input', () => {
      const nextVol = Number(slider.value);
      pill.textContent = nextVol === 0 ? 'MUTE' : `${nextVol}%`;
      if (t.isCurrent) {
        pushConfig({ volume: nextVol, muted: nextVol === 0 });
      } else {
        chrome.runtime
          .sendMessage({
            type: MSG.UPDATE_TAB_AUDIO,
            tabId: t.id,
            preferDom: true,
            config: { volume: nextVol, muted: nextVol === 0 }
          })
          .catch(() => {});
      }
    });

    mixer.append(slider, pill);
    row.append(top, mixer);
    tabsList.appendChild(row);
  }
}

async function acquireStreamIdIfNeeded() {
  if (state.active || !state.tab || state.tab.restricted) return null;
  if (chrome.tabCapture && typeof chrome.tabCapture.getMediaStreamId === 'function') {
    try {
      return await chrome.tabCapture.getMediaStreamId({ targetTabId: state.tab.id });
    } catch {
      return null;
    }
  }
  return null;
}

async function pushConfig(partial) {
  if (!state.tab || state.tab.restricted) {
    showError('Không thể tăng âm lượng trên trang hệ thống Chrome.');
    return;
  }
  clearError();
  state.config = { ...state.config, ...partial };
  renderUI();

  const streamId = await acquireStreamIdIfNeeded();
  const res = await chrome.runtime.sendMessage({
    type: MSG.UPDATE_TAB_AUDIO,
    tabId: state.tab.id,
    streamId,
    config: state.config
  });
  if (!res || !res.ok) {
    showError(res?.error || 'Không thể khuếch đại tab này.');
    return;
  }
  state.active = true;
  state.config = res.config;
  renderUI();
  startVuPolling();
}

function startVuPolling() {
  if (vuTimer) return;
  vuTimer = setInterval(async () => {
    if (!state.tab || !state.active) {
      vuFill.style.width = '0%';
      return;
    }
    try {
      const res = await chrome.runtime.sendMessage({ type: MSG.GET_VU_LEVEL, tabId: state.tab.id });
      vuFill.style.width = `${res?.level || 0}%`;
    } catch {
      vuFill.style.width = '0%';
    }
  }, 85);
}

function startCountdownPolling() {
  if (countdownTimer) return;
  countdownTimer = setInterval(updateSleepCountdownUI, 1000);
}

async function loadState() {
  const res = await chrome.runtime.sendMessage({ type: MSG.GET_STATE });
  if (!res || !res.ok) {
    showError(res?.error || 'Không đọc được trạng thái tab.');
    return;
  }
  state.tab = res.tab;
  state.domain = res.domain || '';
  state.rememberDomain = Boolean(res.rememberDomain);
  state.autoVideo = Boolean(res.autoVideo);
  state.soloActive = Boolean(res.soloActive);
  state.sleepTimer = res.sleepTimer || null;
  state.savedDomainPreset = res.savedDomainPreset || null;
  state.active = Boolean(res.active);
  state.config = res.config || { ...DEFAULT_AUDIO_CONFIG };
  state.audioTabs = res.audioTabs || [];

  if (state.tab?.restricted) {
    showError('Hãy mở một tab YouTube, nhạc, phim hoặc họp online để dùng Volume Boost.');
  } else {
    clearError();
  }
  renderUI();
  if (state.active) startVuPolling();
  startCountdownPolling();
}

function bindEvents() {
  btnAutoVideo.addEventListener('click', async () => {
    const nextEnabled = !state.autoVideo;
    clearError();
    const streamId = nextEnabled ? await acquireStreamIdIfNeeded() : null;
    const res = await chrome.runtime.sendMessage({
      type: MSG.TOGGLE_AUTO_VIDEO,
      enabled: nextEnabled,
      tabId: state.tab?.id || null,
      streamId
    });
    if (!res?.ok) {
      showError(res?.error || 'Không thể bật chế độ tự tối ưu.');
      return;
    }
    state.autoVideo = Boolean(res.autoVideo);
    if (res.config) {
      state.config = res.config;
      state.active = Boolean(res.active);
      startVuPolling();
    }
    renderUI();
  });

  volSlider.addEventListener('input', () => {
    const vol = Number(volSlider.value);
    pushConfig({ volume: vol, muted: vol === 0 });
  });

  document.querySelectorAll('#vol-steps .step-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const vol = Number(btn.dataset.vol);
      pushConfig({ volume: vol, muted: vol === 0 });
    });
  });

  btnMute.addEventListener('click', () => {
    const nextMuted = !(state.config.muted || state.config.volume === 0);
    const nextVol = !nextMuted && state.config.volume === 0 ? 100 : state.config.volume;
    pushConfig({ muted: nextMuted, volume: nextVol });
  });

  document.getElementById('btn-reset').addEventListener('click', async () => {
    if (!state.tab) return;
    const res = await chrome.runtime.sendMessage({
      type: MSG.RESET_TAB_AUDIO,
      tabId: state.tab.id,
      clearDomain: true
    });
    if (res?.ok) {
      state.active = false;
      state.config = res.config;
      state.savedDomainPreset = null;
      vuFill.style.width = '0%';
      await loadState();
    }
  });

  document.getElementById('btn-apply-domain').addEventListener('click', () => {
    if (state.savedDomainPreset) {
      pushConfig(state.savedDomainPreset);
    }
  });

  document.querySelectorAll('#preset-group .preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = applyPresetToConfig(state.config, btn.dataset.preset);
      pushConfig(next);
    });
  });

  chipLeveler.addEventListener('click', () => pushConfig({ autoLeveler: !state.config.autoLeveler }));
  chipClean.addEventListener('click', () => pushConfig({ cleanVoice: !state.config.cleanVoice }));
  chipLimiter.addEventListener('click', () => pushConfig({ limiter: !state.config.limiter }));
  chipMono.addEventListener('click', () => pushConfig({ mono: !state.config.mono }));
  chipKaraoke.addEventListener('click', () => pushConfig({ karaoke: !state.config.karaoke }));

  chipSolo.addEventListener('click', async () => {
    if (!state.tab?.id) return;
    const res = await chrome.runtime.sendMessage({ type: MSG.TOGGLE_SOLO_TAB, tabId: state.tab.id });
    if (res?.ok) {
      state.soloActive = Boolean(res.soloActive);
      await loadState();
    }
  });

  chipRemember.addEventListener('click', async () => {
    state.rememberDomain = !state.rememberDomain;
    await chrome.runtime.sendMessage({
      type: MSG.TOGGLE_DOMAIN_MEMORY,
      enabled: state.rememberDomain
    });
    renderUI();
  });

  // Accordion toggles
  function bindAccordion(btnId, bodyId) {
    const btn = document.getElementById(btnId);
    const body = document.getElementById(bodyId);
    btn.addEventListener('click', () => {
      const isHidden = body.classList.toggle('hidden');
      btn.classList.toggle('open', !isHidden);
    });
  }
  bindAccordion('btn-toggle-eq', 'eq-body');
  bindAccordion('btn-toggle-extras', 'extras-body');

  eqBass.addEventListener('input', () => pushConfig({ bass: Number(eqBass.value), preset: 'custom' }));
  eqMid.addEventListener('input', () => pushConfig({ mid: Number(eqMid.value), preset: 'custom' }));
  eqTreble.addEventListener('input', () => pushConfig({ treble: Number(eqTreble.value), preset: 'custom' }));
  eqBalance.addEventListener('input', () => pushConfig({ balance: Number(eqBalance.value) }));

  ctrlDelay.addEventListener('input', () => pushConfig({ delayMs: Number(ctrlDelay.value) }));
  ctrlPitch.addEventListener('input', () => pushConfig({ pitchSemitones: Number(ctrlPitch.value) }));

  document.querySelectorAll('#sleep-group .step-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!state.tab?.id) return;
      const mins = Number(btn.dataset.mins);
      const res = await chrome.runtime.sendMessage({
        type: MSG.SET_SLEEP_TIMER,
        tabId: state.tab.id,
        minutes: mins
      });
      if (res?.ok) {
        state.sleepTimer = res.sleepTimer || null;
        renderUI();
      }
    });
  });

  window.addEventListener('unload', () => {
    if (vuTimer) clearInterval(vuTimer);
    if (countdownTimer) clearInterval(countdownTimer);
  });
}

bindEvents();
loadState();
