// Single Source of Truth cho cấu hình mặc định và chuẩn hóa AI Pool Gateway API
(() => {
  'use strict';

  const DEFAULT_API_BASE_URL = 'https://free-api.vitrasau.info.vn/api/v1';
  const DEFAULT_API_MODEL = 'default';
  const API_SECRET_KEY = 'ltv_api_key';
  const SKIP_MUSIC_TOKEN = '[SKIP_MUSIC]';

  const DEFAULTS = {
    autoStart: true,
    dubShorts: true,
    skipVietnamese: true,
    skipMusicVideo: true,
    smartFilter: true,
    voice: '',
    pitch: 0,
    rate: 1.1,
    duckSpeaking: 0.15,
    duckGap: 0.4,
    dubVolume: 1,
    showSubs: false,
    aiEnabled: false,
    aiBaseUrl: DEFAULT_API_BASE_URL,
    aiModel: DEFAULT_API_MODEL,
  };

  function normalizeApiBaseUrl(raw) {
    let input = String(raw || '').trim();
    if (!input) return DEFAULT_API_BASE_URL;
    if (!/^https?:\/\//i.test(input)) {
      input = 'https://' + input;
    }
    try {
      const u = new URL(input);
      let path = u.pathname.replace(/\/+$/, '');
      path = path.replace(/\/chat\/completions$/i, '');
      path = path.replace(/\/models$/i, '');
      if (!path || path === '/') {
        path = '/api/v1';
      }
      return u.origin + path;
    } catch {
      return DEFAULT_API_BASE_URL;
    }
  }

  function getHealthUrl(baseUrl) {
    const normalized = normalizeApiBaseUrl(baseUrl);
    try {
      const u = new URL(normalized);
      return u.origin + '/api/health';
    } catch {
      return 'https://free-api.vitrasau.info.vn/api/health';
    }
  }

  function getOriginPattern(baseUrl) {
    const normalized = normalizeApiBaseUrl(baseUrl);
    try {
      const u = new URL(normalized);
      return u.origin + '/*';
    } catch {
      return null;
    }
  }

  async function getApiKey() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        const res = await chrome.storage.local.get(API_SECRET_KEY);
        return String(res[API_SECRET_KEY] || '').trim();
      }
    } catch {}
    return '';
  }

  async function setApiKey(key) {
    const clean = String(key || '').trim();
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({ [API_SECRET_KEY]: clean });
    }
    return clean;
  }

  const exported = {
    DEFAULT_API_BASE_URL,
    DEFAULT_API_MODEL,
    API_SECRET_KEY,
    SKIP_MUSIC_TOKEN,
    DEFAULTS,
    normalizeApiBaseUrl,
    getHealthUrl,
    getOriginPattern,
    getApiKey,
    setApiKey,
  };

  globalThis.LTVConfig = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})();
