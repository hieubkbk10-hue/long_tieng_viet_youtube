import { buildCookieSetDetails } from '../lib/jwt-and-storage.js';

const STORAGE_PROFILES_KEY = 'cs_profiles_v1';
const STORAGE_ACTIVE_KEY = 'cs_active_profile_v1';

function isInspectableUrl(url) {
  return typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'));
}

async function getAllCookiesForUrl(url) {
  const parsed = new URL(url);
  const byUrl = await chrome.cookies.getAll({ url });
  const byDomain = await chrome.cookies.getAll({ domain: parsed.hostname });
  const map = new Map();
  for (const c of [...byUrl, ...byDomain]) {
    const key = `${c.storeId || '0'}|${c.domain}|${c.path}|${c.name}`;
    if (!map.has(key)) {
      map.set(key, c);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

async function readWebStorage(tabId) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const readStore = (store) => {
        const out = [];
        try {
          for (let i = 0; i < store.length; i++) {
            const k = store.key(i);
            if (k !== null) {
              out.push({ key: k, value: store.getItem(k) ?? '' });
            }
          }
        } catch {
          // Blocked by sandboxed frame or storage restriction
        }
        return out.sort((a, b) => a.key.localeCompare(b.key));
      };
      return {
        localStorage: readStore(window.localStorage),
        sessionStorage: readStore(window.sessionStorage)
      };
    }
  });
  return results?.[0]?.result || { localStorage: [], sessionStorage: [] };
}

async function writeWebStorage(tabId, localEntries, sessionEntries, clearFirst = true) {
  await chrome.scripting.executeScript({
    target: { tabId },
    args: [localEntries || [], sessionEntries || [], clearFirst],
    func: (lsList, ssList, shouldClear) => {
      try {
        if (shouldClear) window.localStorage.clear();
        for (const item of lsList) {
          window.localStorage.setItem(item.key, item.value);
        }
      } catch {
        // Ignore storage quota / restriction
      }
      try {
        if (shouldClear) window.sessionStorage.clear();
        for (const item of ssList) {
          window.sessionStorage.setItem(item.key, item.value);
        }
      } catch {
        // Ignore storage quota / restriction
      }
    }
  });
}

async function clearCookiesForUrl(url) {
  const cookies = await getAllCookiesForUrl(url);
  let removed = 0;
  for (const c of cookies) {
    const protocol = c.secure ? 'https:' : 'http:';
    const host = (c.domain || '').replace(/^\./, '');
    const cookieUrl = `${protocol}//${host}${c.path || '/'}`;
    try {
      await chrome.cookies.remove({
        url: cookieUrl,
        name: c.name,
        storeId: c.storeId
      });
      removed++;
    } catch {
      // Continue clearing remaining cookies
    }
  }
  return removed;
}

async function getProfilesMap() {
  const data = await chrome.storage.local.get([STORAGE_PROFILES_KEY, STORAGE_ACTIVE_KEY]);
  return {
    profilesByDomain: data[STORAGE_PROFILES_KEY] || {},
    activeByDomain: data[STORAGE_ACTIVE_KEY] || {}
  };
}

async function handleSwitchProfile({ tabId, url, domain, profileId }) {
  if (!isInspectableUrl(url)) {
    throw new Error('Không thể chuyển tài khoản trên trang hệ thống này.');
  }

  const { profilesByDomain, activeByDomain } = await getProfilesMap();
  const list = profilesByDomain[domain] || [];
  const profile = list.find((p) => p.id === profileId);
  if (!profile) {
    throw new Error('Không tìm thấy hồ sơ tài khoản này.');
  }

  // 1. Clear current domain cookies
  await clearCookiesForUrl(url);

  // 2. Restore saved cookies
  let restoredCookies = 0;
  for (const c of profile.cookies || []) {
    try {
      const details = buildCookieSetDetails(c, url);
      await chrome.cookies.set(details);
      restoredCookies++;
    } catch {
      // Skip restricted/expired cookies gracefully
    }
  }

  // 3. Clear & restore localStorage + sessionStorage
  await writeWebStorage(tabId, profile.localStorage || [], profile.sessionStorage || [], true);

  // 4. Mark active profile & reload tab
  activeByDomain[domain] = profile.id;
  await chrome.storage.local.set({ [STORAGE_ACTIVE_KEY]: activeByDomain });
  await chrome.tabs.reload(tabId);

  return {
    ok: true,
    profileName: profile.name,
    restoredCookies,
    restoredLocal: (profile.localStorage || []).length,
    restoredSession: (profile.sessionStorage || []).length
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case 'GET_TAB_STATE': {
        const { tabId, url } = message;
        if (!isInspectableUrl(url)) {
          sendResponse({ ok: false, restricted: true, error: 'Trang hệ thống trình duyệt không hỗ trợ đọc Cookie/Storage.' });
          return;
        }
        const hostname = new URL(url).hostname;
        const [cookies, webStorage, stored] = await Promise.all([
          getAllCookiesForUrl(url),
          readWebStorage(tabId),
          getProfilesMap()
        ]);
        sendResponse({
          ok: true,
          domain: hostname,
          cookies,
          localStorage: webStorage.localStorage,
          sessionStorage: webStorage.sessionStorage,
          profiles: stored.profilesByDomain[hostname] || [],
          activeProfileId: stored.activeByDomain[hostname] || null
        });
        return;
      }

      case 'CLEAR_DOMAIN_COOKIES': {
        const removed = await clearCookiesForUrl(message.url);
        sendResponse({ ok: true, removed });
        return;
      }

      case 'SWITCH_PROFILE': {
        const result = await handleSwitchProfile(message);
        sendResponse(result);
        return;
      }

      default:
        sendResponse({ ok: false, error: 'Lệnh không hỗ trợ.' });
    }
  })().catch((err) => {
    sendResponse({ ok: false, error: err?.message || 'Đã xảy ra lỗi không xác định.' });
  });
  return true;
});
