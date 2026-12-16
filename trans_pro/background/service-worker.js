import { DEFAULT_SETTINGS, MSG, STORAGE_KEYS } from '../lib/constants.js';
import {
  createTranslationCache,
  joinBatchTexts,
  parseGtxResponse,
  polishTranslation,
  protectTechnicalTokens,
  resolveSmartTargetLang,
  restoreTechnicalTokens,
  sanitizeSettings,
  splitBatchResult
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

async function callAiProvider(text, targetLang, settings) {
  const { engine, apiKey, aiModel, tone } = settings;
  if (!apiKey) throw new Error('Chưa nhập API Key.');

  const sysPrompt = buildAiSystemPrompt(targetLang, tone);

  if (engine === 'gemini') {
    const model = aiModel || 'gemini-2.0-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: sysPrompt }] },
        contents: [{ role: 'user', parts: [{ text }] }],
        generationConfig: { temperature: 0.2 }
      })
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const json = await res.json();
    const out = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!out.trim()) throw new Error('Gemini trả về trống.');
    return out.trim();
  }

  const isDeepSeek = engine === 'deepseek';
  const endpoint = isDeepSeek
    ? 'https://api.deepseek.com/chat/completions'
    : 'https://api.openai.com/v1/chat/completions';
  const model = aiModel || (isDeepSeek ? 'deepseek-chat' : 'gpt-4o-mini');

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: sysPrompt },
        { role: 'user', content: text }
      ]
    })
  });
  if (!res.ok) throw new Error(`${engine} HTTP ${res.status}`);
  const json = await res.json();
  const out = json?.choices?.[0]?.message?.content || '';
  if (!out.trim()) throw new Error(`${engine} trả về trống.`);
  return out.trim();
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
  const useAi = settings.engine !== 'free' && Boolean(settings.apiKey) && !options.forceFree;

  const cacheKey = `${useAi ? settings.engine : 'free'}|${settings.tone}|${sourceLang}|${targetLang}|${includeDict ? 1 : 0}|${text}`;
  const hit = cache.get(cacheKey);
  if (hit) return { ok: true, ...hit, cached: true };

  const { masked, tokens } = useProtect ? protectTechnicalTokens(text) : { masked: text, tokens: [] };

  let result = null;
  let engineUsed = 'free';

  if (useAi) {
    try {
      const aiText = await callAiProvider(masked, targetLang, settings);
      result = {
        translated: polishTranslation(restoreTechnicalTokens(aiText, tokens), targetLang),
        detectedLang: sourceLang,
        phonetic: '',
        dict: []
      };
      engineUsed = settings.engine;
      // If user selected a short word/phrase, also enrich with free dictionary/IPA in parallel silently
      if (includeDict) {
        const gtx = await callFreeGtx(text, sourceLang, targetLang, { includeDict: true }).catch(() => null);
        if (gtx) {
          result.phonetic = gtx.phonetic;
          result.dict = gtx.dict;
          result.detectedLang = gtx.detectedLang;
        }
      }
    } catch {
      // Seamless automatic fallback to free engine so user is never blocked
      engineUsed = 'free';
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

  const payload = { ...result, targetLang, engineUsed };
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
  const useAi = settings.engine !== 'free' && Boolean(settings.apiKey);

  const output = new Array(items.length).fill('');
  const pendingIndices = [];
  const pendingMasked = [];
  const pendingTokens = [];

  for (let i = 0; i < items.length; i++) {
    const clean = String(items[i] || '').trim();
    if (!clean) continue;
    const key = `${useAi ? settings.engine : 'free'}|${settings.tone}|${sourceLang}|${targetLang}|0|${clean}`;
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

  try {
    let rawJoined = '';
    if (useAi) {
      rawJoined = await callAiProvider(joined, targetLang, settings);
    } else {
      const gtx = await callFreeGtx(joined, sourceLang, targetLang, { includeDict: false });
      rawJoined = gtx.translated;
    }
    splitResults = splitBatchResult(rawJoined, pendingIndices.length);
  } catch {
    splitResults = null;
  }

  if (splitResults) {
    for (let j = 0; j < pendingIndices.length; j++) {
      const origIdx = pendingIndices[j];
      const restored = polishTranslation(restoreTechnicalTokens(splitResults[j], pendingTokens[j]), targetLang);
      output[origIdx] = restored;
      const clean = String(items[origIdx] || '').trim();
      const key = `${useAi ? settings.engine : 'free'}|${settings.tone}|${sourceLang}|${targetLang}|0|${clean}`;
      cache.set(key, { translated: restored, detectedLang: sourceLang, phonetic: '', dict: [], targetLang });
    }
    return { ok: true, translations: output };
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
