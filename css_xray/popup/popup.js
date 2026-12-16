import { formatColorFormats } from '../lib/tailwind-mapper.js';

const DEFAULT_OPTIONS = {
  showBoxModel: true,
  showTailwind: true,
  showRuler: true
};

const els = {
  statusPill: document.getElementById('statusPill'),
  errorBox: document.getElementById('errorBox'),
  btnToggleXray: document.getElementById('btnToggleXray'),
  xrayBtnTitle: document.getElementById('xrayBtnTitle'),
  xrayBtnDesc: document.getElementById('xrayBtnDesc'),
  btnEyedropper: document.getElementById('btnEyedropper'),
  pickedCard: document.getElementById('pickedCard'),
  pickedSwatch: document.getElementById('pickedSwatch'),
  pickedHex: document.getElementById('pickedHex'),
  pickedTwBadge: document.getElementById('pickedTwBadge'),
  pickedSub: document.getElementById('pickedSub'),
  swatchBar: document.getElementById('swatchBar'),
  emptySwatch: document.getElementById('emptySwatch'),
  btnClearHistory: document.getElementById('btnClearHistory'),
  toast: document.getElementById('toast'),
  chips: Array.from(document.querySelectorAll('.toggle-chip[data-opt]')),
  copyBtns: Array.from(document.querySelectorAll('.copy-pill[data-copy]'))
};

let currentOptions = { ...DEFAULT_OPTIONS };
let pickedColors = [];
let selectedColor = null;
let toastTimer = null;

function showError(msg) {
  if (!msg) {
    els.errorBox.classList.add('hidden');
    els.errorBox.textContent = '';
    return;
  }
  els.errorBox.textContent = msg;
  els.errorBox.classList.remove('hidden');
}

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, 1700);
}

async function copyText(text, label) {
  await navigator.clipboard.writeText(text);
  showToast(`Đã chép ${label}`);
}

function renderXrayState(active) {
  if (active) {
    els.btnToggleXray.classList.add('is-on');
    els.xrayBtnTitle.textContent = 'Đang bật CSS X-Ray · Tắt';
    els.xrayBtnDesc.textContent = 'Click phần tử trên trang để khóa & đo khoảng cách';
    els.statusPill.textContent = 'Đang soi';
    els.statusPill.classList.add('is-active');
  } else {
    els.btnToggleXray.classList.remove('is-on');
    els.xrayBtnTitle.textContent = 'Bật CSS X-Ray';
    els.xrayBtnDesc.textContent = 'Soi Box Model, Tailwind & thước đo Figma';
    els.statusPill.textContent = 'Sẵn sàng';
    els.statusPill.classList.remove('is-active');
  }
}

function renderOptions() {
  for (const chip of els.chips) {
    const key = chip.dataset.opt;
    chip.classList.toggle('active', !!currentOptions[key]);
  }
}

function renderSelectedColor(colorInfo) {
  selectedColor = colorInfo;
  if (!colorInfo) {
    els.pickedCard.classList.add('hidden');
    return;
  }
  els.pickedCard.classList.remove('hidden');
  els.pickedSwatch.style.background = colorInfo.hex;
  els.pickedHex.textContent = colorInfo.hex;
  els.pickedTwBadge.textContent = colorInfo.tailwind || 'custom';
  els.pickedSub.textContent = `${colorInfo.rgb} · ${colorInfo.hsl}`;
}

function renderHistory() {
  els.swatchBar.innerHTML = '';
  const hasItems = pickedColors.length > 0;
  els.emptySwatch.classList.toggle('hidden', hasItems);
  els.btnClearHistory.classList.toggle('hidden', !hasItems);

  for (const item of pickedColors) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch-btn';
    if (selectedColor && selectedColor.hex === item.hex) {
      btn.classList.add('selected');
    }
    btn.style.background = item.hex;
    btn.title = `${item.hex}${item.tailwind ? ` (${item.tailwind})` : ''} — Click để chép`;
    btn.addEventListener('click', async () => {
      renderSelectedColor(item);
      renderHistory();
      await copyText(item.hex, `${item.hex}${item.tailwind ? ` · ${item.tailwind}` : ''}`);
    });
    els.swatchBar.appendChild(btn);
  }
}

async function persistColor(colorInfo) {
  const filtered = pickedColors.filter((c) => c.hex !== colorInfo.hex);
  pickedColors = [{ ...colorInfo, pickedAt: Date.now() }, ...filtered].slice(0, 12);
  await chrome.storage.local.set({ pickedColors });
  renderSelectedColor(pickedColors[0]);
  renderHistory();
}

els.btnToggleXray.addEventListener('click', async () => {
  showError('');
  const res = await chrome.runtime.sendMessage({ type: 'BG_TOGGLE_XRAY' });
  if (!res?.ok) {
    showError(res?.error || 'Không thể bật CSS X-Ray trên trang này.');
    return;
  }
  renderXrayState(res.active);
  if (res.active) {
    window.close();
  }
});

els.btnEyedropper.addEventListener('click', async () => {
  showError('');
  if (typeof window.EyeDropper !== 'function') {
    showError('Trình duyệt hiện tại chưa hỗ trợ API EyeDropper.');
    return;
  }
  try {
    const eyeDropper = new window.EyeDropper();
    const { sRGBHex } = await eyeDropper.open();
    const info = formatColorFormats(sRGBHex);
    if (!info) return;
    await persistColor(info);
    await copyText(info.hex, `${info.hex}${info.tailwind ? ` · ${info.tailwind}` : ''}`);
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    showError('Không thể hút màu. Hãy thử lại.');
  }
});

for (const btn of els.copyBtns) {
  btn.addEventListener('click', async () => {
    if (!selectedColor) return;
    const mode = btn.dataset.copy;
    if (mode === 'hex') {
      await copyText(selectedColor.hex, selectedColor.hex);
    } else if (mode === 'rgb') {
      await copyText(selectedColor.rgb, 'RGB');
    } else if (mode === 'hsl') {
      await copyText(selectedColor.hsl, 'HSL');
    } else if (mode === 'tailwind' && selectedColor.tailwind) {
      await copyText(`bg-${selectedColor.tailwind}`, `bg-${selectedColor.tailwind}`);
    }
  });
}

for (const chip of els.chips) {
  chip.addEventListener('click', async () => {
    const key = chip.dataset.opt;
    currentOptions = { ...currentOptions, [key]: !currentOptions[key] };
    renderOptions();
    await chrome.storage.local.set({ xrayOptions: currentOptions });
    await chrome.runtime.sendMessage({ type: 'BG_SYNC_OPTIONS', options: currentOptions });
  });
}

els.btnClearHistory.addEventListener('click', async () => {
  pickedColors = [];
  selectedColor = null;
  await chrome.storage.local.set({ pickedColors: [] });
  renderSelectedColor(null);
  renderHistory();
  showToast('Đã xóa lịch sử màu');
});

async function init() {
  const stored = await chrome.storage.local.get(['xrayOptions', 'pickedColors']);
  currentOptions = { ...DEFAULT_OPTIONS, ...(stored.xrayOptions || {}) };
  pickedColors = Array.isArray(stored.pickedColors) ? stored.pickedColors : [];

  renderOptions();
  if (pickedColors.length > 0) {
    renderSelectedColor(pickedColors[0]);
  }
  renderHistory();

  const state = await chrome.runtime.sendMessage({ type: 'BG_GET_XRAY_STATE' });
  if (state?.restricted) {
    els.statusPill.textContent = 'Trang hệ thống';
  } else {
    renderXrayState(!!state?.active);
  }
}

init();
