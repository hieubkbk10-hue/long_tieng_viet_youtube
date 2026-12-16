import {
  safeParseJson,
  countJsonStats,
  jsonToTypeScript,
  jsonToZod
} from '../lib/json-tools.js';

const DRAFT_KEY = 'jv_popup_draft_v1';

const SAMPLE_JSON = JSON.stringify(
  {
    status: 'ok',
    meta: { page: 1, total: 2 },
    users: [
      { id: 101, name: 'Nguyễn Minh Khang', email: 'khang@saoviet.vn', role: 'admin', active: true },
      { id: 102, name: 'Trần Thảo Vy', email: 'vy@saoviet.vn', role: 'editor', active: false, note: null }
    ]
  },
  null,
  2
);

const els = {
  jsonInput: document.getElementById('jsonInput'),
  statusPill: document.getElementById('statusPill'),
  btnOpenStudioTop: document.getElementById('btnOpenStudioTop'),
  btnPasteClip: document.getElementById('btnPasteClip'),
  btnSample: document.getElementById('btnSample'),
  btnClear: document.getElementById('btnClear'),
  btnOpenTree: document.getElementById('btnOpenTree'),
  btnCopyTs: document.getElementById('btnCopyTs'),
  btnCopyZod: document.getElementById('btnCopyZod'),
  btnOpenDiff: document.getElementById('btnOpenDiff'),
  btnFormatCopy: document.getElementById('btnFormatCopy'),
  toast: document.getElementById('toast')
};

let toastTimer = null;

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 1900);
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    showToast('Không thể truy cập Clipboard');
  }
}

function updateValidation() {
  const raw = els.jsonInput.value;
  if (!raw.trim()) {
    els.statusPill.className = 'status-pill neutral';
    els.statusPill.textContent = 'Sẵn sàng · Tự định dạng trang API JSON';
    return null;
  }
  const parsed = safeParseJson(raw);
  if (!parsed.ok) {
    els.statusPill.className = 'status-pill err';
    els.statusPill.textContent = parsed.error;
    return null;
  }
  const stats = countJsonStats(parsed.value);
  els.statusPill.className = 'status-pill ok';
  els.statusPill.textContent = `✓ JSON hợp lệ · ${stats.nodes} nút`;
  return parsed.value;
}

async function persistDraft() {
  const text = els.jsonInput.value;
  if (text.length <= 200_000) {
    await chrome.storage.local.set({ [DRAFT_KEY]: text });
  }
}

async function openStudio(mode) {
  const rawJson = els.jsonInput.value.trim();
  await chrome.runtime.sendMessage({
    type: 'OPEN_STUDIO',
    mode,
    rawJson
  });
  window.close();
}

els.jsonInput.addEventListener('input', () => {
  updateValidation();
  persistDraft();
});

els.btnPasteClip.addEventListener('click', async () => {
  try {
    const clip = await navigator.clipboard.readText();
    if (!clip.trim()) {
      showToast('Clipboard đang trống');
      return;
    }
    els.jsonInput.value = clip;
    updateValidation();
    persistDraft();
    showToast('Đã dán từ Clipboard');
  } catch {
    showToast('Hãy bấm Ctrl+V vào ô nhập');
    els.jsonInput.focus();
  }
});

els.btnSample.addEventListener('click', () => {
  els.jsonInput.value = SAMPLE_JSON;
  updateValidation();
  persistDraft();
});

els.btnClear.addEventListener('click', () => {
  els.jsonInput.value = '';
  updateValidation();
  persistDraft();
});

els.btnOpenStudioTop.addEventListener('click', () => openStudio('tree'));
els.btnOpenTree.addEventListener('click', () => openStudio('tree'));
els.btnOpenDiff.addEventListener('click', () => openStudio('diff'));

els.btnCopyTs.addEventListener('click', () => {
  const val = updateValidation();
  if (val === null) {
    if (!els.jsonInput.value.trim()) {
      openStudio('ts');
      return;
    }
    showToast('JSON chưa hợp lệ để chuyển TypeScript');
    return;
  }
  const ts = jsonToTypeScript(val, 'Root');
  copyText(ts, 'Đã copy TypeScript Interface');
});

els.btnCopyZod.addEventListener('click', () => {
  const val = updateValidation();
  if (val === null) {
    if (!els.jsonInput.value.trim()) {
      openStudio('zod');
      return;
    }
    showToast('JSON chưa hợp lệ để chuyển Zod');
    return;
  }
  const zod = jsonToZod(val, 'Root');
  copyText(zod, 'Đã copy Zod Schema');
});

els.btnFormatCopy.addEventListener('click', () => {
  const val = updateValidation();
  if (val === null) {
    showToast('Dán JSON hợp lệ trước khi định dạng');
    return;
  }
  const pretty = JSON.stringify(val, null, 2);
  els.jsonInput.value = pretty;
  updateValidation();
  persistDraft();
  copyText(pretty, 'Đã định dạng & sao chép JSON');
});

async function init() {
  const stored = await chrome.storage.local.get([DRAFT_KEY]);
  if (typeof stored[DRAFT_KEY] === 'string' && stored[DRAFT_KEY].trim()) {
    els.jsonInput.value = stored[DRAFT_KEY];
  }
  updateValidation();
}

init();
