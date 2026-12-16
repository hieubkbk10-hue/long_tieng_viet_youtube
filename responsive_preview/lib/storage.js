const PREFS_KEY = 'rp_studio_prefs_v1';

export const DEFAULT_PREFS = {
  syncScroll: true,
  syncClick: false,
  rotated: false,
  zoom: 'auto',
  visibleDevices: {
    mobile: true,
    tablet: true,
    desktop: true
  },
  desktopModel: 'desktop', // 'desktop' (1440x900) | 'desktop2k' (2560x1440)
  lastUrl: 'https://example.com'
};

export async function loadPrefs() {
  const res = await chrome.storage.local.get(PREFS_KEY);
  const saved = res[PREFS_KEY] || {};
  return {
    ...DEFAULT_PREFS,
    ...saved,
    visibleDevices: {
      ...DEFAULT_PREFS.visibleDevices,
      ...(saved.visibleDevices || {})
    }
  };
}

export async function savePrefs(partial) {
  const current = await loadPrefs();
  const next = {
    ...current,
    ...partial,
    visibleDevices: {
      ...current.visibleDevices,
      ...(partial.visibleDevices || {})
    }
  };
  await chrome.storage.local.set({ [PREFS_KEY]: next });
  return next;
}
