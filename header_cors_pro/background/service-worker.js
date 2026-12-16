import { compileDnrRules, computeBadgeState, normalizeDomain } from '../lib/dnr-compiler.js';
import { loadState, saveState } from '../lib/storage.js';

let syncQueue = Promise.resolve();

async function applyDnrRulesInternal(state) {
  const compiled = compileDnrRules(state);
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((r) => r.id);

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds,
    addRules: compiled
  });

  const badge = computeBadgeState(state, compiled);
  await chrome.action.setBadgeText({ text: badge.text });
  await chrome.action.setBadgeBackgroundColor({ color: badge.color });
  if (chrome.action.setBadgeTextColor) {
    await chrome.action.setBadgeTextColor({ color: '#ffffff' });
  }

  return {
    activeCount: compiled.length,
    badgeText: badge.text
  };
}

function enqueueSync(stateOverride) {
  syncQueue = syncQueue
    .catch(() => {})
    .then(async () => {
      const state = stateOverride || (await loadState());
      return applyDnrRulesInternal(state);
    });
  return syncQueue;
}

async function getActiveTabDomain() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url) return '';
    return normalizeDomain(tab.url);
  } catch {
    return '';
  }
}

chrome.runtime.onInstalled.addListener(() => {
  enqueueSync();
});

chrome.runtime.onStartup.addListener(() => {
  enqueueSync();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes.hcp_state_v1) {
    enqueueSync(changes.hcp_state_v1.newValue);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  if (message.type === 'HCP_GET_CONTEXT') {
    Promise.all([loadState(), getActiveTabDomain()])
      .then(async ([state, activeDomain]) => {
        const compiled = compileDnrRules(state);
        sendResponse({
          ok: true,
          state,
          activeDomain,
          activeCount: compiled.length
        });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'HCP_SAVE_AND_SYNC') {
    saveState(message.state)
      .then((cleanState) => enqueueSync(cleanState).then((meta) => ({ cleanState, meta })))
      .then(({ cleanState, meta }) => {
        sendResponse({
          ok: true,
          state: cleanState,
          activeCount: meta.activeCount,
          badgeText: meta.badgeText
        });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  return false;
});
