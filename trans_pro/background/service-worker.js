import { DEFAULT_SETTINGS, MSG, STORAGE_KEYS } from '../lib/constants.js';
import {
  buildAuthHeaders,
  buildCacheKey,
  createTranslationCache,
  extractOpenAiText,
  isAiEngineConfigured,
  joinBatchTexts,
  normalizeOpenAiEndpoint,
  parseGtxResponse,
  parseModelsList,
  polishTranslation,
  protectTechnicalTokens,
  resolveSmartTargetLang,
  restoreTechnicalTokens,
  sanitizeSettings,
  splitBatchResult,
  stripReasoningTags
} from '../lib/translator-core.js';

const cache = createTranslationCache(800);

const MENU_TRANSLATE_SEL = 'tp-translate-selection';
const MENU_TOGGLE_BILINGUAL = 'tp-toggle-bilingual';

async function getSettings() {
  const data = await chrome.storage.local.get([STORAGE_KEYS.SETTINGS]);
  return sanitizeSettings(data[STORAGE_KEYS.SETTINGS] || DEFAULT_SETTINGS);
}

async function saveSettings(partial) {
  const cur = await getSettings();
  const next = sanitizeSettings(partial, cur);
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
  return next;
}

// ============================================================================
// TRANSLATION ENGINES (Free Ultra-Fast GTX + Optional Gemini/OpenAI/DeepSeek)
// ============================================================================

async function callFreeGtx(text, sourceLang = 'auto', targetLang = 'vi', { includeDict = false } = {}) {
  const params = new URLSearchParams({
    client: 'gtx',
    sl: sourceLang || 'auto',
    tl: targetLang || 'vi',
    dt: 't',
    q: text
  });
  let url = `https://translate.googleapis.com/translate_a/single?${params.toString()}`;
  if (includeDict) {
    url += '&dt=bd&dt=rm';
  }

  const res = await fetch(url, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`GTX HTTP ${res.status}`);
  }
  const data = await res.json();
  return parseGtxResponse(data);
}

function buildAiSystemPrompt(targetLang, tone) {
  const toneGuide =
    tone === 'dev'
      ? 'Keep all programming terms, code identifiers, API names, and technical concepts accurate and natural for software engineers.'
      : tone === 'formal'
        ? 'Use polite, clear, professional wording suitable for business emails and documentation.'
        : 'Use natural, fluent everyday phrasing like a native speaker.';
  return `You are a fast, precise translator. Translate the user text into language code "${targetLang}". ${toneGuide} Preserve placeholders like [[TP_0]] and separator lines like <<<TP_SEP_9182>>> verbatim. Output ONLY the translated text without quotes, explanations, or markdown wrappers.`;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(`Hết thời gian chờ (${Math.round(timeoutMs / 1000)}s).`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function readErrorSnippet(res) {
  try {
    const raw = await res.text();
    if (!raw) return '';
    try {
      const json = JSON.parse(raw);
      const msg = json?.error?.message || json?.message || json?.error || '';
      if (typeof msg === 'string' && msg.trim()) return msg.trim().slice(0, 140);
    } catch {
      // Fall back to plain text snippet
    }
    return raw.trim().slice(0, 140);
  } catch {
    return '';
  }
}

function getProviderEndpoint(settings, resource = 'chat/completions') {
  const { engine, apiBaseUrl } = settings;
  if (engine === 'custom') {
    return normalizeOpenAiEndpoint(apiBaseUrl, resource);
  }
  if (engine === 'deepseek') {
    return normalizeOpenAiEndpoint('https://api.deepseek.com/v1', resource);
  }
  if (engine === 'openai') {
    return normalizeOpenAiEndpoint('https://api.openai.com/v1', resource);
  }
  return '';
}

function getDefaultModelForEngine(engine) {
  if (engine === 'gemini') return 'gemini-2.0-flash';
  if (engine === 'deepseek') return 'deepseek-chat';
  if (engine === 'openai') return 'gpt-4o-mini';
  return 'default';
}

async function callAiProvider(text, targetLang, settings) {
  const { engine, apiKey, aiModel, apiAuthMode, tone } = settings;
  if (!isAiEngineConfigured(settings)) {
    throw new Error(
      engine === 'custom'
        ? 'Chưa nhập Base URL hoặc API Key cho Custom API.'
        : 'Chưa nhập API Key.'
    );
  }

  const sysPrompt = buildAiSystemPrompt(targetLang, tone);

  if (engine === 'gemini') {
    const model = aiModel || getDefaultModelForEngine(engine);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: sysPrompt }] },
        contents: [{ role: 'user', parts: [{ text }] }],
        generationConfig: { temperature: 0.2 }
      })
    });
    if (!res.ok) {
      const detail = await readErrorSnippet(res);
      throw new Error(`Gemini HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    }
    const json = await res.json();
    const out = stripReasoningTags(json?.candidates?.[0]?.content?.parts?.[0]?.text || '');
    if (!out) throw new Error('Gemini trả về trống.');
    return { text: out, modelUsed: model };
  }

  const endpoint = getProviderEndpoint(settings, 'chat/completions');
  if (!endpoint) throw new Error('Base URL không hợp lệ (cần bắt đầu bằng http:// hoặc https://).');

  const model = aiModel || getDefaultModelForEngine(engine);
  const authMode = engine === 'custom' ? apiAuthMode : 'bearer';
  const headers = {
    'Content-Type': 'application/json',
    ...buildAuthHeaders(apiKey, authMode)
  };

  const res = await fetchWithTimeout(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: sysPrompt },
        { role: 'user', content: text }
      ]
    })
  });
  if (!res.ok) {
    const detail = await readErrorSnippet(res);
    throw new Error(`${engine} HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
  }
  const json = await res.json();
  const out = extractOpenAiText(json);
  if (!out) throw new Error(`${engine} trả về trống.`);
  return { text: out, modelUsed: String(json?.model || model) };
}

async function listAiModels(overridePartial = null) {
  const cur = await getSettings();
  const settings = overridePartial ? sanitizeSettings(overridePartial, cur) : cur;
  const { engine, apiKey, apiAuthMode } = settings;

  if (engine === 'free') {
    return { ok: false, error: 'Động cơ Miễn phí không dùng danh sách model.' };
  }

  if (engine === 'gemini') {
    if (!apiKey) return { ok: false, error: 'Chưa nhập Gemini API Key.' };
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
    const res = await fetchWithTimeout(url, { method: 'GET' }, 12000);
    if (!res.ok) {
      const detail = await readErrorSnippet(res);
      return { ok: false, error: `Gemini HTTP ${res.status}${detail ? `: ${detail}` : ''}` };
    }
    const json = await res.json();
    const models = parseModelsList(json);
    return { ok: true, models };
  }

  const endpoint = getProviderEndpoint(settings, 'models');
  if (!endpoint) return { ok: false, error: 'Base URL không hợp lệ.' };

  const authMode = engine === 'custom' ? apiAuthMode : 'bearer';
  if (authMode !== 'none' && !apiKey) {
    return { ok: false, error: 'Chưa nhập API Key.' };
  }

  const res = await fetchWithTimeout(
    endpoint,
    { method: 'GET', headers: buildAuthHeaders(apiKey, authMode) },
    12000
  );
  if (!res.ok) {
    const detail = await readErrorSnippet(res);
    return { ok: false, error: `HTTP ${res.status}${detail ? `: ${detail}` : ''}` };
  }
  const json = await res.json();
  const models = parseModelsList(json);
  return { ok: true, models, endpoint };
}

async function testAiConnection(overridePartial = null) {
  const cur = await getSettings();
  const settings = overridePartial ? sanitizeSettings(overridePartial, cur) : cur;
  const started = Date.now();
  try {
    const sample = 'Hello! Build faster web apps with React.';
    const res = await callAiProvider(sample, settings.targetLang || 'vi', settings);
    return {
      ok: true,
      engine: settings.engine,
      modelUsed: res.modelUsed,
      latencyMs: Date.now() - started,
      translated: polishTranslation(res.text, settings.targetLang || 'vi')
    };
  } catch (err) {
    return {
      ok: false,
      engine: settings.engine,
      latencyMs: Date.now() - started,
      error: err?.message || 'Không kết nối được tới API.'
    };
  }
}

async function translateSingle(rawText, options = {}) {
  const text = String(rawText || '').trim();
  if (!text) return { ok: false, error: 'Nội dung trống.' };

  const settings = await getSettings();
  const targetLang =
    options.targetLang ||
    (options.autoFlip
      ? resolveSmartTargetLang(text, settings.targetLang, settings.inputTargetLang)
      : settings.targetLang);
  const sourceLang = options.sourceLang || 'auto';
  const includeDict = Boolean(options.includeDict) && text.length <= 120;
  const useProtect = options.protectCode ?? settings.protectCode;
  const useAi = isAiEngineConfigured(settings) && !options.forceFree;

  const cacheKey = buildCacheKey(settings, useAi, sourceLang, targetLang, includeDict, text);
  const hit = cache.get(cacheKey);
  if (hit) return { ok: true, ...hit, cached: true };

  const { masked, tokens } = useProtect ? protectTechnicalTokens(text) : { masked: text, tokens: [] };

  let result = null;
  let engineUsed = 'free';
  let modelUsed = '';
  let fallbackUsed = false;
  let aiError = '';

  if (useAi) {
    try {
      const aiRes = await callAiProvider(masked, targetLang, settings);
      result = {
        translated: polishTranslation(restoreTechnicalTokens(aiRes.text, tokens), targetLang),
        detectedLang: sourceLang,
        phonetic: '',
        dict: []
      };
      engineUsed = settings.engine;
      modelUsed = aiRes.modelUsed;
      // If user selected a short word/phrase, also enrich with free dictionary/IPA in parallel silently
      if (includeDict) {
        const gtx = await callFreeGtx(text, sourceLang, targetLang, { includeDict: true }).catch(() => null);
        if (gtx) {
          result.phonetic = gtx.phonetic;
          result.dict = gtx.dict;
          result.detectedLang = gtx.detectedLang;
        }
      }
    } catch (err) {
      // Seamless automatic fallback to free engine so user is never blocked
      engineUsed = 'free';
      fallbackUsed = true;
      aiError = err?.message || 'Lỗi gọi AI API.';
    }
  }

  if (!result) {
    const gtx = await callFreeGtx(masked, sourceLang, targetLang, { includeDict });
    result = {
      translated: polishTranslation(restoreTechnicalTokens(gtx.translated, tokens), targetLang),
      detectedLang: gtx.detectedLang,
      phonetic: gtx.phonetic,
      dict: gtx.dict
    };
  }

  const payload = { ...result, targetLang, engineUsed, modelUsed, fallbackUsed, aiError };
  cache.set(cacheKey, payload);
  return { ok: true, ...payload, cached: false };
}

async function translateBatch(items = [], options = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: true, translations: [] };
  }

  const settings = await getSettings();
  const targetLang = options.targetLang || settings.targetLang;
  const sourceLang = options.sourceLang || 'auto';
  const useProtect = options.protectCode ?? settings.protectCode;
  const useAi = isAiEngineConfigured(settings);

  const output = new Array(items.length).fill('');
  const pendingIndices = [];
  const pendingMasked = [];
  const pendingTokens = [];

  for (let i = 0; i < items.length; i++) {
    const clean = String(items[i] || '').trim();
    if (!clean) continue;
    const key = buildCacheKey(settings, useAi, sourceLang, targetLang, false, clean);
    const hit = cache.get(key);
    if (hit) {
      output[i] = hit.translated;
    } else {
      const { masked, tokens } = useProtect ? protectTechnicalTokens(clean) : { masked: clean, tokens: [] };
      pendingIndices.push(i);
      pendingMasked.push(masked);
      pendingTokens.push(tokens);
    }
  }

  if (pendingIndices.length === 0) {
    return { ok: true, translations: output };
  }

  const joined = joinBatchTexts(pendingMasked);
  let splitResults = null;
  let batchModelUsed = '';
  let batchEngineUsed = useAi ? settings.engine : 'free';

  try {
    let rawJoined = '';
    if (useAi) {
      const aiRes = await callAiProvider(joined, targetLang, settings);
      rawJoined = aiRes.text;
      batchModelUsed = aiRes.modelUsed;
    } else {
      const gtx = await callFreeGtx(joined, sourceLang, targetLang, { includeDict: false });
      rawJoined = gtx.translated;
    }
    splitResults = splitBatchResult(rawJoined, pendingIndices.length);
  } catch {
    splitResults = null;
    batchEngineUsed = 'free';
  }

  if (splitResults) {
    for (let j = 0; j < pendingIndices.length; j++) {
      const origIdx = pendingIndices[j];
      const restored = polishTranslation(restoreTechnicalTokens(splitResults[j], pendingTokens[j]), targetLang);
      output[origIdx] = restored;
      const clean = String(items[origIdx] || '').trim();
      const key = buildCacheKey(settings, useAi, sourceLang, targetLang, false, clean);
      cache.set(key, {
        translated: restored,
        detectedLang: sourceLang,
        phonetic: '',
        dict: [],
        targetLang,
        engineUsed: batchEngineUsed,
        modelUsed: batchModelUsed
      });
    }
    return { ok: true, translations: output, engineUsed: batchEngineUsed, modelUsed: batchModelUsed };
  }

  // Fallback: translate items concurrently in small parallel fan-out
  await Promise.all(
    pendingIndices.map(async (origIdx) => {
      const single = await translateSingle(items[origIdx], {
        sourceLang,
        targetLang,
        protectCode: useProtect
      }).catch(() => ({ ok: false, translated: items[origIdx] }));
      output[origIdx] = single.translated || items[origIdx];
    })
  );

  return { ok: true, translations: output };
}

// ============================================================================
// VOCABULARY BOOK (chrome.storage.local)
// ============================================================================

async function getVocab() {
  const data = await chrome.storage.local.get([STORAGE_KEYS.VOCAB]);
  return Array.isArray(data[STORAGE_KEYS.VOCAB]) ? data[STORAGE_KEYS.VOCAB] : [];
}

async function saveVocabItem(item) {
  const list = await getVocab();
  const norm = String(item.source || '').trim().toLowerCase();
  if (!norm) return list;
  const filtered = list.filter((x) => x.source.toLowerCase() !== norm);
  const entry = {
    id: `v_${Date.now()}`,
    source: String(item.source || '').trim(),
    translated: String(item.translated || '').trim(),
    phonetic: String(item.phonetic || '').trim(),
    sourceLang: String(item.sourceLang || 'en'),
    targetLang: String(item.targetLang || 'vi'),
    savedAt: Date.now()
  };
  const next = [entry, ...filtered].slice(0, 300);
  await chrome.storage.local.set({ [STORAGE_KEYS.VOCAB]: next });
  return next;
}

async function deleteVocabItem(id) {
  const list = await getVocab();
  const next = list.filter((x) => x.id !== id);
  await chrome.storage.local.set({ [STORAGE_KEYS.VOCAB]: next });
  return next;
}

// ============================================================================
// CONTEXT MENUS & KEYBOARD SHORTCUTS
// ============================================================================

function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_TRANSLATE_SEL,
      title: 'Dịch đoạn chọn bằng TransPro',
      contexts: ['selection']
    });
    chrome.contextMenus.create({
      id: MENU_TOGGLE_BILINGUAL,
      title: 'Dịch song ngữ trang này (Alt+Shift+T)',
      contexts: ['page', 'selection']
    });
  });
}

chrome.runtime.onInstalled.addListener(setupContextMenus);
chrome.runtime.onStartup.addListener(setupContextMenus);

async function sendToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    // Inject lazily if tab was already open before install/reload
    await chrome.scripting.insertCSS({ target: { tabId }, files: ['content/translator.css'] }).catch(() => {});
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content/translator.js'] });
    return chrome.tabs.sendMessage(tabId, message);
  }
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === MENU_TRANSLATE_SEL) {
    await sendToTab(tab.id, { type: MSG.TRANSLATE_SELECTION_NOW, text: info.selectionText || '' }).catch(() => {});
  } else if (info.menuItemId === MENU_TOGGLE_BILINGUAL) {
    await sendToTab(tab.id, { type: MSG.SET_PAGE_MODE, mode: 'toggle-bilingual' }).catch(() => {});
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  if (command === 'toggle-bilingual') {
    await sendToTab(tab.id, { type: MSG.SET_PAGE_MODE, mode: 'toggle-bilingual' }).catch(() => {});
  } else if (command === 'toggle-replace') {
    await sendToTab(tab.id, { type: MSG.SET_PAGE_MODE, mode: 'cycle' }).catch(() => {});
  }
});

// ============================================================================
// RUNTIME MESSAGE ROUTER
// ============================================================================

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return;

  if (msg.type === MSG.TRANSLATE_TEXT) {
    translateSingle(msg.text, msg.options || {})
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Lỗi dịch thuật.' }));
    return true;
  }

  if (msg.type === MSG.TRANSLATE_BATCH) {
    translateBatch(msg.items || [], msg.options || {})
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Lỗi dịch hàng loạt.' }));
    return true;
  }

  if (msg.type === MSG.GET_SETTINGS) {
    getSettings()
      .then((settings) => sendResponse({ ok: true, settings }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === MSG.SAVE_SETTINGS) {
    saveSettings(msg.settings || {})
      .then((settings) => sendResponse({ ok: true, settings }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === MSG.LIST_AI_MODELS) {
    listAiModels(msg.settings || null)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Không tải được model.' }));
    return true;
  }

  if (msg.type === MSG.TEST_AI_CONNECTION) {
    testAiConnection(msg.settings || null)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Lỗi kiểm tra API.' }));
    return true;
  }

  if (msg.type === MSG.GET_VOCAB) {
    getVocab()
      .then((vocab) => sendResponse({ ok: true, vocab }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === MSG.SAVE_VOCAB_ITEM) {
    saveVocabItem(msg.item || {})
      .then((vocab) => sendResponse({ ok: true, vocab }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === MSG.DELETE_VOCAB_ITEM) {
    deleteVocabItem(msg.id)
      .then((vocab) => sendResponse({ ok: true, vocab }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === MSG.CLEAR_VOCAB) {
    chrome.storage.local
      .set({ [STORAGE_KEYS.VOCAB]: [] })
      .then(() => sendResponse({ ok: true, vocab: [] }));
    return true;
  }
});
