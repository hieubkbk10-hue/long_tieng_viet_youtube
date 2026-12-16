import { DEFAULT_SETTINGS, LANGUAGES, MSG, STORAGE_KEYS } from '../lib/constants.js';

const state = {
  tabId: null,
  host: '',
  restricted: false,
  pageMode: 'original',
  autoDomain: false,
  settings: { ...DEFAULT_SETTINGS },
  vocab: [],
  quickResult: null
};

const els = {
  selTargetLang: document.getElementById('selTargetLang'),
  errorBox: document.getElementById('errorBox'),
  btnBilingualHero: document.getElementById('btnBilingualHero'),
  heroCtaTitle: document.getElementById('heroCtaTitle'),
  segBtns: Array.from(document.querySelectorAll('.seg-btn')),
  btnAutoDomain: document.getElementById('btnAutoDomain'),
  quickInput: document.getElementById('quickInput'),
  quickResultWrap: document.getElementById('quickResultWrap'),
  quickOutput: document.getElementById('quickOutput'),
  quickLangBadge: document.getElementById('quickLangBadge'),
  btnQuickSpeak: document.getElementById('btnQuickSpeak'),
  btnQuickSlow: document.getElementById('btnQuickSlow'),
  btnQuickCopy: document.getElementById('btnQuickCopy'),
  btnQuickSave: document.getElementById('btnQuickSave'),
  chipAltHover: document.getElementById('chipAltHover'),
  chipTripleSpace: document.getElementById('chipTripleSpace'),
  chipYtSubs: document.getElementById('chipYtSubs'),
  chipSelection: document.getElementById('chipSelection'),
  vocabCount: document.getElementById('vocabCount'),
  vocabSearch: document.getElementById('vocabSearch'),
  btnExportVocab: document.getElementById('btnExportVocab'),
  vocabList: document.getElementById('vocabList'),
  engineBadge: document.getElementById('engineBadge'),
  selEngine: document.getElementById('selEngine'),
  aiKeyRow: document.getElementById('aiKeyRow'),
  inpApiKey: document.getElementById('inpApiKey'),
  selInputLang: document.getElementById('selInputLang'),
  selTone: document.getElementById('selTone'),
  chipProtectCode: document.getElementById('chipProtectCode'),
  toast: document.getElementById('toast')
};

let toastTimer = null;
let quickTimer = null;

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 1800);
}

function showError(msg) {
  if (!msg) {
    els.errorBox.classList.add('hidden');
    els.errorBox.textContent = '';
    return;
  }
  els.errorBox.textContent = msg;
  els.errorBox.classList.remove('hidden');
}

function populateLangSelects() {
  for (const select of [els.selTargetLang, els.selInputLang]) {
    select.textContent = '';
    for (const lang of LANGUAGES) {
      const opt = document.createElement('option');
      opt.value = lang.code;
      opt.textContent = lang.label;
      select.appendChild(opt);
    }
  }
}

function speakText(text, langCode = 'en', rate = 1.0) {
  if (!window.speechSynthesis || !text) return;
  window.speechSynthesis.cancel();
  const utt = new SpeechSynthesisUtterance(text.slice(0, 400));
  const map = { en: 'en-US', vi: 'vi-VN', ja: 'ja-JP', 'zh-CN': 'zh-CN', ko: 'ko-KR' };
  utt.lang = map[langCode] || langCode || 'en-US';
  utt.rate = rate;
  window.speechSynthesis.speak(utt);
}

function renderUI() {
  const s = state.settings;
  els.selTargetLang.value = s.targetLang;
  els.selInputLang.value = s.inputTargetLang;
  els.selEngine.value = s.engine;
  els.inpApiKey.value = s.apiKey;
  els.selTone.value = s.tone;

  els.aiKeyRow.classList.toggle('hidden', s.engine === 'free');
  const engineLabels = { free: 'Miễn phí', gemini: 'Gemini', openai: 'OpenAI', deepseek: 'DeepSeek' };
  els.engineBadge.textContent = engineLabels[s.engine] || 'Miễn phí';

  els.chipAltHover.classList.toggle('active', s.altHoverTranslate);
  els.chipTripleSpace.classList.toggle('active', s.tripleSpaceInput);
  els.chipYtSubs.classList.toggle('active', s.youtubeBilingual);
  els.chipSelection.classList.toggle('active', s.selectionPopup);
  els.chipProtectCode.classList.toggle('active', s.protectCode);

  els.heroCtaTitle.textContent =
    state.pageMode === 'bilingual' ? 'Đang Dịch Song Ngữ (Bấm để tắt)' : 'Dịch Song Ngữ Trang Này';

  els.segBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === state.pageMode));
  els.btnAutoDomain.classList.toggle('active', state.autoDomain);
  els.btnAutoDomain.disabled = state.restricted || !state.host;

  renderVocab();
}

function renderVocab() {
  const q = els.vocabSearch.value.trim().toLowerCase();
  const filtered = state.vocab.filter(
    (v) => !q || v.source.toLowerCase().includes(q) || v.translated.toLowerCase().includes(q)
  );
  els.vocabCount.textContent = String(state.vocab.length);
  els.vocabList.textContent = '';

  if (filtered.length === 0) {
    els.vocabList.innerHTML =
      '<div class="empty-note">Chưa có từ vựng nào. Bôi đen chữ trên web rồi bấm ★ để lưu.</div>';
    return;
  }

  for (const item of filtered) {
    const row = document.createElement('div');
    row.className = 'vocab-item';

    const txt = document.createElement('div');
    txt.className = 'vocab-text';
    const src = document.createElement('span');
    src.className = 'vocab-src';
    src.textContent = item.phonetic ? `${item.source} (${item.phonetic})` : item.source;
    const dst = document.createElement('span');
    dst.className = 'vocab-dst';
    dst.textContent = item.translated;
    txt.append(src, dst);

    const btns = document.createElement('div');
    btns.className = 'vocab-btns';

    const spk = document.createElement('button');
    spk.type = 'button';
    spk.className = 'tiny-btn';
    spk.textContent = '🔊';
    spk.addEventListener('click', () => speakText(item.source, item.sourceLang || 'en', 1.0));

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'tiny-btn';
    del.textContent = '×';
    del.addEventListener('click', async () => {
      const res = await chrome.runtime.sendMessage({ type: MSG.DELETE_VOCAB_ITEM, id: item.id });
      if (res?.ok) {
        state.vocab = res.vocab;
        renderVocab();
      }
    });

    btns.append(spk, del);
    row.append(txt, btns);
    els.vocabList.appendChild(row);
  }
}

async function updateSettings(partial) {
  const res = await chrome.runtime.sendMessage({ type: MSG.SAVE_SETTINGS, settings: partial });
  if (res?.ok) {
    state.settings = res.settings;
    renderUI();
  }
}

async function sendPageMode(mode) {
  if (state.restricted || !state.tabId) {
    showError('Không thể dịch trên trang hệ thống Chrome.');
    return;
  }
  showError('');
  try {
    let res = await chrome.tabs.sendMessage(state.tabId, { type: MSG.SET_PAGE_MODE, mode }).catch(() => null);
    if (!res) {
      await chrome.scripting.insertCSS({ target: { tabId: state.tabId }, files: ['content/translator.css'] }).catch(() => {});
      await chrome.scripting.executeScript({ target: { tabId: state.tabId }, files: ['content/translator.js'] });
      res = await chrome.tabs.sendMessage(state.tabId, { type: MSG.SET_PAGE_MODE, mode });
    }
    if (res?.ok) {
      state.pageMode = res.mode;
      renderUI();
    }
  } catch {
    showError('Hãy tải lại trang web (F5) rồi thử lại.');
  }
}

async function runQuickTranslate() {
  const text = els.quickInput.value.trim();
  if (!text) {
    els.quickResultWrap.classList.add('hidden');
    state.quickResult = null;
    return;
  }
  els.quickResultWrap.classList.remove('hidden');
  els.quickOutput.textContent = 'Đang dịch...';

  const res = await chrome.runtime.sendMessage({
    type: MSG.TRANSLATE_TEXT,
    text,
    options: { autoFlip: true, includeDict: text.length <= 80 }
  });
  if (!res?.ok) {
    els.quickOutput.textContent = res?.error || 'Không thể dịch lúc này.';
    return;
  }
  state.quickResult = {
    source: text,
    translated: res.translated,
    phonetic: res.phonetic || '',
    detectedLang: res.detectedLang || 'auto',
    targetLang: res.targetLang || state.settings.targetLang
  };
  els.quickOutput.textContent = res.translated;
  els.quickLangBadge.textContent = `${state.quickResult.detectedLang.toUpperCase()} → ${state.quickResult.targetLang.toUpperCase()}`;
}

function bindEvents() {
  els.btnBilingualHero.addEventListener('click', () => sendPageMode('toggle-bilingual'));
  els.segBtns.forEach((b) => b.addEventListener('click', () => sendPageMode(b.dataset.mode)));

  els.btnAutoDomain.addEventListener('click', async () => {
    if (!state.host) return;
    const stored = await chrome.storage.local.get([STORAGE_KEYS.AUTO_DOMAINS]);
    const map = stored[STORAGE_KEYS.AUTO_DOMAINS] || {};
    state.autoDomain = !state.autoDomain;
    if (state.autoDomain) {
      map[state.host] = true;
      await chrome.storage.local.set({ [STORAGE_KEYS.AUTO_DOMAINS]: map });
      await sendPageMode('bilingual');
      showToast(`Sẽ tự dịch ${state.host}`);
    } else {
      delete map[state.host];
      await chrome.storage.local.set({ [STORAGE_KEYS.AUTO_DOMAINS]: map });
      renderUI();
      showToast(`Đã tắt tự dịch ${state.host}`);
    }
  });

  els.quickInput.addEventListener('input', () => {
    clearTimeout(quickTimer);
    quickTimer = setTimeout(runQuickTranslate, 220);
  });

  els.btnQuickSpeak.addEventListener('click', () => {
    if (state.quickResult) speakText(state.quickResult.source, state.quickResult.detectedLang, 1.0);
  });
  els.btnQuickSlow.addEventListener('click', () => {
    if (state.quickResult) speakText(state.quickResult.source, state.quickResult.detectedLang, 0.7);
  });
  els.btnQuickCopy.addEventListener('click', () => {
    if (!state.quickResult?.translated) return;
    navigator.clipboard.writeText(state.quickResult.translated).catch(() => {});
    showToast('Đã sao chép bản dịch');
  });
  els.btnQuickSave.addEventListener('click', async () => {
    if (!state.quickResult?.translated) return;
    const res = await chrome.runtime.sendMessage({
      type: MSG.SAVE_VOCAB_ITEM,
      item: {
        source: state.quickResult.source,
        translated: state.quickResult.translated,
        phonetic: state.quickResult.phonetic,
        sourceLang: state.quickResult.detectedLang,
        targetLang: state.quickResult.targetLang
      }
    });
    if (res?.ok) {
      state.vocab = res.vocab;
      renderVocab();
      showToast('Đã lưu vào Sổ Từ Vựng');
    }
  });

  els.selTargetLang.addEventListener('change', () => updateSettings({ targetLang: els.selTargetLang.value }));
  els.selInputLang.addEventListener('change', () => updateSettings({ inputTargetLang: els.selInputLang.value }));
  els.selEngine.addEventListener('change', () => updateSettings({ engine: els.selEngine.value }));
  els.inpApiKey.addEventListener('change', () => {
    updateSettings({ apiKey: els.inpApiKey.value });
    showToast('Đã lưu API Key cục bộ');
  });
  els.selTone.addEventListener('change', () => updateSettings({ tone: els.selTone.value }));

  els.chipAltHover.addEventListener('click', () => updateSettings({ altHoverTranslate: !state.settings.altHoverTranslate }));
  els.chipTripleSpace.addEventListener('click', () => updateSettings({ tripleSpaceInput: !state.settings.tripleSpaceInput }));
  els.chipYtSubs.addEventListener('click', () => updateSettings({ youtubeBilingual: !state.settings.youtubeBilingual }));
  els.chipSelection.addEventListener('click', () => updateSettings({ selectionPopup: !state.settings.selectionPopup }));
  els.chipProtectCode.addEventListener('click', () => updateSettings({ protectCode: !state.settings.protectCode }));

  function bindAcc(btnId, bodyId) {
    const btn = document.getElementById(btnId);
    const body = document.getElementById(bodyId);
    btn.addEventListener('click', () => {
      const hidden = body.classList.toggle('hidden');
      btn.classList.toggle('open', !hidden);
    });
  }
  bindAcc('btnToggleVocab', 'vocabBody');
  bindAcc('btnToggleAi', 'aiBody');

  els.vocabSearch.addEventListener('input', renderVocab);
  els.btnExportVocab.addEventListener('click', () => {
    if (state.vocab.length === 0) return showToast('Sổ từ vựng đang trống');
    const lines = ['Source,Phonetic,Translation,From,To'];
    for (const v of state.vocab) {
      const esc = (s) => `"${String(s || '').replace(/"/g, '""')}"`;
      lines.push([esc(v.source), esc(v.phonetic), esc(v.translated), esc(v.sourceLang), esc(v.targetLang)].join(','));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'transpro-vocab.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Đã xuất transpro-vocab.csv');
  });
}

async function init() {
  populateLangSelects();
  bindEvents();

  const [setRes, vocRes, [tab], autoData] = await Promise.all([
    chrome.runtime.sendMessage({ type: MSG.GET_SETTINGS }),
    chrome.runtime.sendMessage({ type: MSG.GET_VOCAB }),
    chrome.tabs.query({ active: true, currentWindow: true }),
    chrome.storage.local.get([STORAGE_KEYS.AUTO_DOMAINS])
  ]);

  if (setRes?.ok) state.settings = setRes.settings;
  if (vocRes?.ok) state.vocab = vocRes.vocab;

  if (tab?.id && tab.url && /^https?:\/\//.test(tab.url)) {
    state.tabId = tab.id;
    try {
      state.host = new URL(tab.url).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      state.host = '';
    }
    state.autoDomain = Boolean(state.host && autoData?.[STORAGE_KEYS.AUTO_DOMAINS]?.[state.host]);
    const pageStatus = await chrome.tabs.sendMessage(tab.id, { type: MSG.GET_PAGE_STATUS }).catch(() => null);
    if (pageStatus?.ok) {
      state.pageMode = pageStatus.mode || 'original';
    }
  } else {
    state.restricted = true;
  }

  renderUI();
}

init();
