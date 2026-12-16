/**
 * CSS X-Ray Pro — Background Service Worker (Manifest V3)
 * Handles keyboard shortcuts (Alt+Shift+I, Alt+Shift+K) and clean injection.
 */

const DEFAULT_OPTIONS = {
  showBoxModel: true,
  showTailwind: true,
  showRuler: true
};

async function getStoredOptions() {
  const data = await chrome.storage.local.get(['xrayOptions']);
  return { ...DEFAULT_OPTIONS, ...(data.xrayOptions || {}) };
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

function isRestrictedUrl(url = '') {
  return (
    !url ||
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('https://chrome.google.com/webstore')
  );
}

async function ensureContentInjected(tabId) {
  try {
    const state = await chrome.tabs.sendMessage(tabId, { type: 'XRAY_GET_STATE' });
    return state;
  } catch {
    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ['content/xray.css']
    });
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content/xray.js']
    });
    return { active: false };
  }
}

async function toggleXrayOnTab(tabId) {
  const options = await getStoredOptions();
  await ensureContentInjected(tabId);
  return chrome.tabs.sendMessage(tabId, { type: 'XRAY_TOGGLE', options });
}

async function saveColorHistory(colorInfo) {
  if (!colorInfo || !colorInfo.hex) return;
  const { pickedColors = [] } = await chrome.storage.local.get(['pickedColors']);
  const filtered = pickedColors.filter((c) => c.hex !== colorInfo.hex);
  const next = [{ ...colorInfo, pickedAt: Date.now() }, ...filtered].slice(0, 12);
  await chrome.storage.local.set({ pickedColors: next });
}

chrome.commands.onCommand.addListener(async (command) => {
  const tab = await getActiveTab();
  if (!tab || !tab.id || isRestrictedUrl(tab.url)) return;

  if (command === 'toggle-xray') {
    await toggleXrayOnTab(tab.id);
    return;
  }

  if (command === 'pick-eyedropper') {
    await ensureContentInjected(tab.id);
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'XRAY_RUN_EYEDROPPER' });
    if (res?.ok && res.color) {
      await saveColorHistory(res.color);
    }
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return;

  if (msg.type === 'BG_TOGGLE_XRAY') {
    (async () => {
      const tab = await getActiveTab();
      if (!tab || !tab.id || isRestrictedUrl(tab.url)) {
        sendResponse({ ok: false, error: 'Không thể chạy X-Ray trên trang hệ thống này.' });
        return;
      }
      const res = await toggleXrayOnTab(tab.id);
      sendResponse({ ok: true, active: !!res?.active });
    })();
    return true;
  }

  if (msg.type === 'BG_GET_XRAY_STATE') {
    (async () => {
      const tab = await getActiveTab();
      if (!tab || !tab.id || isRestrictedUrl(tab.url)) {
        sendResponse({ ok: false, active: false, restricted: true });
        return;
      }
      try {
        const res = await chrome.tabs.sendMessage(tab.id, { type: 'XRAY_GET_STATE' });
        sendResponse({ ok: true, active: !!res?.active });
      } catch {
        sendResponse({ ok: true, active: false });
      }
    })();
    return true;
  }

  if (msg.type === 'BG_SYNC_OPTIONS') {
    (async () => {
      const tab = await getActiveTab();
      if (!tab || !tab.id || isRestrictedUrl(tab.url)) {
        sendResponse({ ok: true });
        return;
      }
      try {
        await chrome.tabs.sendMessage(tab.id, {
          type: 'XRAY_UPDATE_OPTIONS',
          options: msg.options
        });
      } catch {
        // Content script not injected yet; options already persisted in storage
      }
      sendResponse({ ok: true });
    })();
    return true;
  }
});
