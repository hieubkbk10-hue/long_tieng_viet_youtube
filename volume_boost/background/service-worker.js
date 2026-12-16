import {
  DEFAULT_AUDIO_CONFIG,
  GOLDEN_VIDEO_PROFILE,
  MAX_VOLUME_PERCENT,
  MSG
} from '../lib/constants.js';
import {
  extractDomainKey,
  formatBadgeText,
  isDefaultPassiveConfig,
  sanitizeAudioConfig
} from '../lib/dsp-math.js';

const OFFSCREEN_PATH = 'offscreen/audio-engine.html';
const SLEEP_ALARM_NAME = 'vbp_sleep_timer_end';
const SLEEP_STORAGE_KEY = 'vbp_sleep_timer';

const tabConfigs = new Map(); // tabId -> AudioConfig
const capturedTabs = new Set(); // tabIds active in Offscreen tabCapture
const domFallbackTabs = new Set(); // tabIds active in DOM Web Audio fallback
let creatingOffscreen = null;
let soloState = null; // { tabId: number, mutedTabIds: number[] }

async function ensureOffscreenDocument() {
  const existing = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)]
  });
  if (existing.length > 0) return;

  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_PATH,
        reasons: ['USER_MEDIA'],
        justification: 'Khuếch đại âm lượng, cân bằng âm thanh, lọc ồn, EQ và chống rè cho tab.'
      })
      .finally(() => {
        creatingOffscreen = null;
      });
  }
  await creatingOffscreen;
}

async function getStoragePrefs() {
  const data = await chrome.storage.local.get([
    'vbp_remember_domain',
    'vbp_domain_presets',
    'vbp_auto_video',
    SLEEP_STORAGE_KEY
  ]);
  const rawSleep = data[SLEEP_STORAGE_KEY] || null;
  const sleepTimer = rawSleep && rawSleep.endTime > Date.now() ? rawSleep : null;
  return {
    rememberDomain: data.vbp_remember_domain !== false,
    domainPresets: data.vbp_domain_presets || {},
    autoVideo: Boolean(data.vbp_auto_video),
    sleepTimer
  };
}

async function saveDomainPresetIfEnabled(tabUrl, cfg) {
  const domain = extractDomainKey(tabUrl);
  if (!domain) return;
  const { rememberDomain, domainPresets } = await getStoragePrefs();
  if (!rememberDomain) return;

  if (isDefaultPassiveConfig(cfg)) {
    if (domainPresets[domain]) {
      delete domainPresets[domain];
      await chrome.storage.local.set({ vbp_domain_presets: domainPresets });
    }
  } else {
    domainPresets[domain] = cfg;
    await chrome.storage.local.set({ vbp_domain_presets: domainPresets });
  }
}

async function updateBadge(tabId, cfg) {
  try {
    const text = formatBadgeText(cfg);
    await chrome.action.setBadgeText({ tabId, text });
    if (text) {
      const color =
        cfg.muted || cfg.volume === 0
          ? '#dc2626'
          : cfg.volume > 600
            ? '#ea580c'
            : cfg.volume > 250
              ? '#d97706'
              : '#2563eb';
      await chrome.action.setBadgeBackgroundColor({ tabId, color });
    }
  } catch {
    // Tab may have closed
  }
}

async function getActiveTab() {
  const [cur] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (cur) return cur;
  const [last] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return last;
}

function isRestrictedUrl(url = '') {
  return (
    !url ||
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('devtools://')
  );
}

async function ensureDomScript(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ['content/dom-audio-fallback.js']
  });
}

async function applyDomFallbackAudio(tabId, cfg) {
  await ensureDomScript(tabId);
  const res = await chrome.tabs.sendMessage(tabId, {
    target: 'dom-audio',
    type: 'VBP_DOM_UPDATE',
    config: cfg
  });
  if (!res || !res.ok) {
    throw new Error(res?.error || 'Không tìm thấy nguồn âm thanh trên trang này.');
  }
  domFallbackTabs.add(tabId);
}

async function syncDomPitch(tabId, pitchSemitones) {
  try {
    await ensureDomScript(tabId);
    await chrome.tabs.sendMessage(tabId, {
      target: 'dom-audio',
      type: 'VBP_DOM_PITCH',
      pitchSemitones
    });
  } catch {
    // ignore on non-media or restricted frames
  }
}

/**
 * Ensures tab audio is routed through Offscreen DSP (or seamless DOM Web Audio fallback)
 * and applies `nextConfig`.
 */
async function updateTabAudio(
  tabId,
  partialConfig,
  { saveDomain = true, streamId = null, preferDom = false } = {}
) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) throw new Error('Tab không còn tồn tại.');
  if (isRestrictedUrl(tab.url)) {
    throw new Error('Không thể khuếch đại âm thanh trên trang hệ thống Chrome.');
  }

  const prev = tabConfigs.get(tabId) || DEFAULT_AUDIO_CONFIG;
  const cfg = sanitizeAudioConfig(partialConfig, prev);

  // Use DOM Audio directly if already attached in DOM mode or requested for background mixer/auto-video
  if (domFallbackTabs.has(tabId) || (preferDom && !capturedTabs.has(tabId))) {
    await applyDomFallbackAudio(tabId, cfg);
    tabConfigs.set(tabId, cfg);
    await updateBadge(tabId, cfg);
    if (saveDomain) await saveDomainPresetIfEnabled(tab.url, cfg);
    return { ok: true, config: cfg, active: true, engine: 'dom' };
  }

  let offscreenOk = false;
  try {
    await ensureOffscreenDocument();

    let hasActive = false;
    try {
      const check = await chrome.runtime.sendMessage({
        target: 'offscreen',
        type: MSG.OFF_HAS_TAB,
        tabId
      });
      hasActive = Boolean(check && check.active);
    } catch {
      hasActive = false;
    }

    if (hasActive) {
      capturedTabs.add(tabId);
      await chrome.runtime.sendMessage({
        target: 'offscreen',
        type: MSG.OFF_UPDATE_TAB,
        tabId,
        config: cfg
      });
      offscreenOk = true;
    } else {
      const sid = streamId || (await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }));
      const initRes = await chrome.runtime.sendMessage({
        target: 'offscreen',
        type: MSG.OFF_INIT_TAB,
        tabId,
        streamId: sid,
        config: cfg
      });
      if (!initRes || !initRes.ok) {
        throw new Error(initRes?.error || 'tabCapture init failed');
      }
      capturedTabs.add(tabId);
      offscreenOk = true;
    }

    if (cfg.pitchSemitones !== prev.pitchSemitones || cfg.pitchSemitones !== 0) {
      await syncDomPitch(tabId, cfg.pitchSemitones);
    }
  } catch {
    // Seamless fallback to DOM Web Audio DSP (works on YouTube, video sites & preserves F11 fullscreen!)
    await applyDomFallbackAudio(tabId, cfg);
  }

  tabConfigs.set(tabId, cfg);
  await updateBadge(tabId, cfg);
  if (saveDomain) {
    await saveDomainPresetIfEnabled(tab.url, cfg);
  }
  return { ok: true, config: cfg, active: true, engine: offscreenOk ? 'tabCapture' : 'dom' };
}

/**
 * Cleanly stops capture on a tab and resets it back to native Chrome audio.
 */
async function resetTabAudio(tabId, { clearDomain = true } = {}) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  tabConfigs.delete(tabId);
  capturedTabs.delete(tabId);

  if (domFallbackTabs.has(tabId)) {
    domFallbackTabs.delete(tabId);
    chrome.tabs.sendMessage(tabId, { target: 'dom-audio', type: 'VBP_DOM_RESET' }).catch(() => {});
  } else {
    // Also ensure pitch rate is restored if it was altered while on tabCapture
    chrome.tabs.sendMessage(tabId, { target: 'dom-audio', type: 'VBP_DOM_PITCH', pitchSemitones: 0 }).catch(() => {});
  }

  try {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)]
    });
    if (existing.length > 0) {
      await chrome.runtime.sendMessage({
        target: 'offscreen',
        type: MSG.OFF_STOP_TAB,
        tabId
      });
    }
  } catch {
    // ignore
  }

  await updateBadge(tabId, DEFAULT_AUDIO_CONFIG);
  if (clearDomain && tab?.url) {
    await saveDomainPresetIfEnabled(tab.url, DEFAULT_AUDIO_CONFIG);
  }
  return { ok: true, config: { ...DEFAULT_AUDIO_CONFIG }, active: false };
}

// ============================================================================
// SOLO TAB (Mute all other tabs except target tab; toggle back to restore)
// ============================================================================

async function releaseSolo() {
  if (!soloState) return { ok: true, soloActive: false };
  const toRestore = soloState.mutedTabIds || [];
  soloState = null;
  await Promise.all(
    toRestore.map((id) => chrome.tabs.update(id, { muted: false }).catch(() => {}))
  );
  return { ok: true, soloActive: false };
}

async function toggleSoloTab(targetTabId) {
  if (soloState && soloState.tabId === targetTabId) {
    return releaseSolo();
  }
  if (soloState) {
    await releaseSolo();
  }

  const allTabs = await chrome.tabs.query({});
  const mutedTabIds = [];
  for (const t of allTabs) {
    if (t.id === targetTabId) continue;
    const isBoosted = capturedTabs.has(t.id) || domFallbackTabs.has(t.id);
    if ((t.audible || isBoosted) && !t.mutedInfo?.muted) {
      await chrome.tabs.update(t.id, { muted: true }).catch(() => {});
      mutedTabIds.push(t.id);
    }
  }

  // Ensure the soloed tab itself is unmuted
  await chrome.tabs.update(targetTabId, { muted: false }).catch(() => {});
  soloState = { tabId: targetTabId, mutedTabIds };
  return { ok: true, soloActive: true, mutedCount: mutedTabIds.length };
}

// ============================================================================
// SLEEP TIMER WITH SMOOTH FADE-OUT (chrome.alarms MV3 safe)
// ============================================================================

async function setSleepTimer(tabId, minutes) {
  await chrome.alarms.clear(SLEEP_ALARM_NAME);
  const mins = Number(minutes) || 0;
  if (mins <= 0) {
    await chrome.storage.local.remove([SLEEP_STORAGE_KEY]);
    return { ok: true, sleepTimer: null };
  }

  const endTime = Date.now() + mins * 60 * 1000;
  const sleepTimer = { tabId, minutes: mins, endTime };
  await chrome.storage.local.set({ [SLEEP_STORAGE_KEY]: sleepTimer });
  await chrome.alarms.create(SLEEP_ALARM_NAME, { when: endTime });
  return { ok: true, sleepTimer };
}

async function executeSleepFadeOut(tabId) {
  const isBoosted = capturedTabs.has(tabId) || domFallbackTabs.has(tabId);
  const cur = tabConfigs.get(tabId) || DEFAULT_AUDIO_CONFIG;

  if (isBoosted && !cur.muted && cur.volume > 0) {
    const steps = [0.65, 0.35, 0.12, 0];
    for (const factor of steps) {
      const nextVol = Math.round(cur.volume * factor);
      await updateTabAudio(
        tabId,
        { volume: nextVol, muted: factor === 0 },
        { saveDomain: false }
      ).catch(() => {});
      if (factor > 0) {
        await new Promise((r) => setTimeout(r, 1400));
      }
    }
  }
  await chrome.tabs.update(tabId, { muted: true }).catch(() => {});
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== SLEEP_ALARM_NAME) return;
  const data = await chrome.storage.local.get([SLEEP_STORAGE_KEY]);
  const timer = data[SLEEP_STORAGE_KEY];
  await chrome.storage.local.remove([SLEEP_STORAGE_KEY]);
  if (timer && timer.tabId) {
    await executeSleepFadeOut(timer.tabId);
  }
});

// ============================================================================
// AUDIO TABS LIST (Multi-Tab Mixer)
// ============================================================================

async function listAudioTabs(activeTabId) {
  const allTabs = await chrome.tabs.query({});
  const result = [];
  for (const t of allTabs) {
    const isBoosted = capturedTabs.has(t.id) || domFallbackTabs.has(t.id);
    if (!t.audible && !isBoosted) continue;
    const cfg = tabConfigs.get(t.id) || DEFAULT_AUDIO_CONFIG;
    result.push({
      id: t.id,
      windowId: t.windowId,
      title: t.title || 'Tab âm thanh',
      url: t.url || '',
      favIconUrl: t.favIconUrl || '',
      audible: Boolean(t.audible),
      chromeMuted: Boolean(t.mutedInfo?.muted),
      isCurrent: t.id === activeTabId,
      active: isBoosted,
      volume: cfg.volume,
      muted: cfg.muted
    });
  }
  result.sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent) || Number(b.active) - Number(a.active));
  return result;
}

// ============================================================================
// TAB LIFECYCLE & KEYBOARD SHORTCUTS
// ============================================================================

chrome.tabs.onRemoved.addListener((tabId) => {
  if (soloState && soloState.tabId === tabId) {
    releaseSolo().catch(() => {});
  }
  if (capturedTabs.has(tabId) || domFallbackTabs.has(tabId) || tabConfigs.has(tabId)) {
    resetTabAudio(tabId, { clearDomain: false }).catch(() => {});
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  const tab = await getActiveTab();
  if (!tab || !tab.id || isRestrictedUrl(tab.url)) return;

  const cur = tabConfigs.get(tab.id) || DEFAULT_AUDIO_CONFIG;
  try {
    if (command === 'volume-up') {
      await updateTabAudio(tab.id, { volume: Math.min(MAX_VOLUME_PERCENT, cur.volume + 25), muted: false });
    } else if (command === 'volume-down') {
      await updateTabAudio(tab.id, { volume: Math.max(0, cur.volume - 25), muted: false });
    } else if (command === 'toggle-mute') {
      await updateTabAudio(tab.id, { muted: !cur.muted });
    }
  } catch (err) {
    console.error('[Volume Boost Pro Command]', err);
  }
});

// ============================================================================
// RUNTIME MESSAGES
// ============================================================================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type || message.target === 'offscreen' || message.target === 'dom-audio') return;

  if (message.type === MSG.DOM_AUTO_ATTACHED) {
    const tabId = sender?.tab?.id;
    if (tabId) {
      const cfg = sanitizeAudioConfig(message.config || GOLDEN_VIDEO_PROFILE);
      domFallbackTabs.add(tabId);
      tabConfigs.set(tabId, cfg);
      updateBadge(tabId, cfg);
    }
    sendResponse({ ok: true });
    return;
  }

  if (message.type === MSG.GET_STATE) {
    (async () => {
      const tab = await getActiveTab();
      const { rememberDomain, domainPresets, autoVideo, sleepTimer } = await getStoragePrefs();
      const tabId = tab?.id || null;
      const domain = extractDomainKey(tab?.url || '');
      const savedDomainPreset = domain ? domainPresets[domain] || null : null;

      let active = domFallbackTabs.has(tabId);
      if (tabId && !active) {
        const existing = await chrome.runtime.getContexts({
          contextTypes: ['OFFSCREEN_DOCUMENT'],
          documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)]
        });
        if (existing.length > 0) {
          const check = await chrome.runtime
            .sendMessage({ target: 'offscreen', type: MSG.OFF_HAS_TAB, tabId })
            .catch(() => ({ active: false }));
          active = Boolean(check && check.active);
          if (active) capturedTabs.add(tabId);
          else capturedTabs.delete(tabId);
        }
      }

      const config = (tabId && tabConfigs.get(tabId)) || { ...DEFAULT_AUDIO_CONFIG };
      const audioTabs = await listAudioTabs(tabId);

      sendResponse({
        ok: true,
        tab: tab ? { id: tab.id, title: tab.title, url: tab.url, restricted: isRestrictedUrl(tab.url) } : null,
        domain,
        rememberDomain,
        autoVideo,
        soloActive: Boolean(soloState && soloState.tabId === tabId),
        sleepTimer: sleepTimer && (!sleepTimer.tabId || sleepTimer.tabId === tabId) ? sleepTimer : null,
        savedDomainPreset,
        active,
        config,
        audioTabs
      });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.UPDATE_TAB_AUDIO) {
    updateTabAudio(message.tabId, message.config, {
      streamId: message.streamId || null,
      preferDom: Boolean(message.preferDom)
    })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.RESET_TAB_AUDIO) {
    resetTabAudio(message.tabId, { clearDomain: Boolean(message.clearDomain) })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.TOGGLE_AUTO_VIDEO) {
    (async () => {
      const enabled = Boolean(message.enabled);
      await chrome.storage.local.set({ vbp_auto_video: enabled });

      if (enabled && message.tabId) {
        const tab = await chrome.tabs.get(message.tabId).catch(() => null);
        if (tab && !isRestrictedUrl(tab.url)) {
          const res = await updateTabAudio(message.tabId, GOLDEN_VIDEO_PROFILE, {
            streamId: message.streamId || null,
            saveDomain: false
          });
          sendResponse({ ok: true, autoVideo: true, config: res.config, active: true });
          return;
        }
      }
      sendResponse({ ok: true, autoVideo: enabled });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.TOGGLE_SOLO_TAB) {
    toggleSoloTab(message.tabId)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.SET_SLEEP_TIMER) {
    setSleepTimer(message.tabId, message.minutes)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.FOCUS_TAB) {
    chrome.tabs
      .update(message.tabId, { active: true })
      .then((t) => {
        if (t?.windowId) return chrome.windows.update(t.windowId, { focused: true });
      })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.TOGGLE_TAB_MUTE) {
    (async () => {
      const tabId = message.tabId;
      if (capturedTabs.has(tabId) || domFallbackTabs.has(tabId)) {
        const cur = tabConfigs.get(tabId) || DEFAULT_AUDIO_CONFIG;
        await updateTabAudio(tabId, { muted: !cur.muted });
      } else {
        const t = await chrome.tabs.get(tabId);
        await chrome.tabs.update(tabId, { muted: !t.mutedInfo?.muted });
      }
      sendResponse({ ok: true });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.TOGGLE_DOMAIN_MEMORY) {
    chrome.storage.local
      .set({ vbp_remember_domain: Boolean(message.enabled) })
      .then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === MSG.GET_VU_LEVEL) {
    (async () => {
      if (domFallbackTabs.has(message.tabId)) {
        const res = await chrome.tabs
          .sendMessage(message.tabId, { target: 'dom-audio', type: 'VBP_DOM_VU' })
          .catch(() => ({ level: 0, active: false }));
        sendResponse(res || { level: 0, active: false });
        return;
      }
      if (!capturedTabs.has(message.tabId)) {
        sendResponse({ level: 0, active: false });
        return;
      }
      const res = await chrome.runtime
        .sendMessage({ target: 'offscreen', type: MSG.OFF_GET_VU, tabId: message.tabId })
        .catch(() => ({ level: 0, active: false }));
      sendResponse(res || { level: 0, active: false });
    })();
    return true;
  }
});
