import {
  FRAME_UNLOCK_RULE_ID,
  buildFrameUnlockRule,
  normalizeStudioUrl
} from '../lib/breakpoints.js';

const STUDIO_PATH = 'studio/studio.html';

function getStudioBaseUrl() {
  return chrome.runtime.getURL(STUDIO_PATH);
}

async function enableFrameUnlockRule() {
  const origin = new URL(getStudioBaseUrl()).origin;
  const rule = buildFrameUnlockRule(origin);
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [FRAME_UNLOCK_RULE_ID],
    addRules: [rule]
  });
}

async function disableFrameUnlockRuleIfNoStudio() {
  const studioUrlPrefix = getStudioBaseUrl();
  const tabs = await chrome.tabs.query({});
  const stillOpen = tabs.some((t) => typeof t.url === 'string' && t.url.startsWith(studioUrlPrefix));
  if (!stillOpen) {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [FRAME_UNLOCK_RULE_ID]
    });
  }
}

async function openStudioForActiveTab(options = {}) {
  let targetUrl = options.url || '';

  if (!targetUrl) {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (activeTab?.url) {
      const normalized = normalizeStudioUrl(activeTab.url);
      if (normalized) {
        targetUrl = normalized;
      }
    }
  }

  await enableFrameUnlockRule();

  const params = new URLSearchParams();
  if (targetUrl) params.set('url', targetUrl);
  if (options.preset) params.set('preset', options.preset);

  const query = params.toString();
  const studioUrl = query ? `${getStudioBaseUrl()}?${query}` : getStudioBaseUrl();
  const createdTab = await chrome.tabs.create({ url: studioUrl });
  return createdTab;
}

async function toggleBreakpointBadgeOnTab(tabId) {
  let targetTabId = tabId;
  if (!targetTabId) {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab?.id || !activeTab.url || !/^https?:\/\//i.test(activeTab.url)) {
      return { ok: false, error: 'Trang hiện tại không hỗ trợ nhãn Breakpoint.' };
    }
    targetTabId = activeTab.id;
  }

  try {
    await chrome.scripting.insertCSS({
      target: { tabId: targetTabId },
      files: ['content/badge.css']
    });
    const results = await chrome.scripting.executeScript({
      target: { tabId: targetTabId },
      files: ['content/breakpoint-badge.js']
    });
    const active = Boolean(results?.[0]?.result?.active);
    return { ok: true, active };
  } catch (err) {
    return { ok: false, error: err?.message || 'Không thể gắn nhãn lên trang này.' };
  }
}

async function queryBadgeStateOnActiveTab() {
  try {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab?.id || !activeTab.url || !/^https?:\/\//i.test(activeTab.url)) {
      return { supported: false, active: false, url: activeTab?.url || '' };
    }
    const results = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      func: () => Boolean(document.getElementById('rp-breakpoint-badge-root'))
    });
    return {
      supported: true,
      active: Boolean(results?.[0]?.result),
      url: activeTab.url
    };
  } catch {
    return { supported: false, active: false, url: '' };
  }
}

async function injectSyncBridgeIntoStudio(tabId) {
  if (!tabId) return { ok: false };
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content/sync-bridge.js']
    });
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

chrome.tabs.onRemoved.addListener(() => {
  disableFrameUnlockRuleIfNoStudio().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  disableFrameUnlockRuleIfNoStudio().catch(() => {});
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'open-studio') {
    openStudioForActiveTab().catch(() => {});
  } else if (command === 'toggle-breakpoint-badge') {
    toggleBreakpointBadgeOnTab().catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  if (message.type === 'RP_OPEN_STUDIO') {
    openStudioForActiveTab({ url: message.url, preset: message.preset })
      .then((tab) => sendResponse({ ok: true, tabId: tab.id }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'RP_TOGGLE_BADGE') {
    toggleBreakpointBadgeOnTab(message.tabId)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'RP_GET_POPUP_CONTEXT') {
    queryBadgeStateOnActiveTab()
      .then((info) => sendResponse({ ok: true, ...info }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'RP_STUDIO_REGISTER') {
    enableFrameUnlockRule()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'RP_INJECT_SYNC_BRIDGE') {
    const tabId = sender.tab?.id || message.tabId;
    injectSyncBridgeIntoStudio(tabId)
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});
