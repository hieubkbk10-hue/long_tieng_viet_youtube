import { CAPTURE_MODES, MSG } from '../lib/constants.js';
import { getSettings, saveSettings } from '../lib/storage.js';

const launcherView = document.getElementById('launcher-view');
const progressView = document.getElementById('progress-view');
const errorBox = document.getElementById('error-box');

const progressStatus = document.getElementById('progress-status');
const progressPct = document.getElementById('progress-pct');
const progressBar = document.getElementById('progress-bar');

const btnCancel = document.getElementById('btn-cancel');
const btnHistory = document.getElementById('btn-history');
const btnOptions = document.getElementById('btn-options');
const btnTileDiff = document.getElementById('btn-tile-diff');

const chipSticky = document.getElementById('chip-sticky');
const chipLazy = document.getElementById('chip-lazy');
const chipPii = document.getElementById('chip-pii');
const chipOneClick = document.getElementById('chip-oneclick');

let currentDelaySec = 0;

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.classList.remove('hidden');
}

function clearError() {
  errorBox.textContent = '';
  errorBox.classList.add('hidden');
}

function showProgress(job) {
  clearError();
  launcherView.classList.add('hidden');
  progressView.classList.remove('hidden');
  const pct = Math.max(0, Math.min(100, Number(job.progress) || 0));
  progressStatus.textContent = job.statusText || 'Đang chụp...';
  progressPct.textContent = `${pct}%`;
  progressBar.style.width = `${pct}%`;
}

function showLauncher() {
  progressView.classList.add('hidden');
  launcherView.classList.remove('hidden');
}

function syncChip(el, active) {
  el.classList.toggle('active', Boolean(active));
  el.setAttribute('aria-pressed', String(Boolean(active)));
}

function syncDelayUI(sec) {
  currentDelaySec = Number(sec) || 0;
  document.querySelectorAll('#delay-group .seg-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.delay) === currentDelaySec);
  });
}

async function triggerMode(mode) {
  clearError();

  const isOverlayMode =
    mode === CAPTURE_MODES.REGION ||
    mode === CAPTURE_MODES.ELEMENT ||
    mode === CAPTURE_MODES.SCROLL_CONTAINER ||
    mode === CAPTURE_MODES.ZAP_CLEAN;

  const shouldCloseForCountdown = currentDelaySec > 0 && !isOverlayMode;

  if (!isOverlayMode && !shouldCloseForCountdown) {
    showProgress({
      progress: 5,
      statusText: mode === CAPTURE_MODES.VISIBLE ? 'Đang chụp màn hình...' : 'Đang khởi động...'
    });
  }

  try {
    const res = await chrome.runtime.sendMessage({
      type: MSG.START_CAPTURE,
      mode,
      delaySec: isOverlayMode ? 0 : currentDelaySec
    });
    if (res && !res.ok) {
      showLauncher();
      showError(res.error || 'Không thể chụp trang này.');
      return;
    }
    if (isOverlayMode || shouldCloseForCountdown) {
      window.close();
    }
  } catch (err) {
    showLauncher();
    showError(err?.message || 'Lỗi kết nối extension.');
  }
}

async function init() {
  const settings = await getSettings();

  syncDelayUI(settings.captureDelaySec || 0);
  syncChip(chipSticky, settings.hideStickyElements);
  syncChip(chipLazy, settings.waitLazyImages);
  syncChip(chipPii, settings.autoRedactPii);
  syncChip(chipOneClick, settings.oneClickFullPage);

  document.querySelectorAll('#delay-group .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sec = Number(btn.dataset.delay) || 0;
      syncDelayUI(sec);
      saveSettings({ captureDelaySec: sec });
    });
  });

  const wireChip = (el, key) => {
    el.addEventListener('click', async () => {
      const next = !el.classList.contains('active');
      syncChip(el, next);
      await saveSettings({ [key]: next });
    });
  };
  wireChip(chipSticky, 'hideStickyElements');
  wireChip(chipLazy, 'waitLazyImages');
  wireChip(chipPii, 'autoRedactPii');
  wireChip(chipOneClick, 'oneClickFullPage');

  document.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => triggerMode(btn.dataset.mode));
  });

  const openHistory = () => {
    chrome.runtime.sendMessage({ type: MSG.OPEN_HISTORY });
    window.close();
  };
  btnHistory.addEventListener('click', openHistory);
  btnTileDiff.addEventListener('click', openHistory);

  btnOptions.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: MSG.OPEN_OPTIONS });
    window.close();
  });

  btnCancel.addEventListener('click', async () => {
    btnCancel.disabled = true;
    btnCancel.textContent = 'Đang hủy...';
    await chrome.runtime.sendMessage({ type: MSG.CANCEL_CAPTURE }).catch(() => {});
    btnCancel.disabled = false;
    btnCancel.textContent = 'Hủy chụp';
    showLauncher();
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || !message.type) return;
    if (message.type === MSG.CAPTURE_PROGRESS) showProgress(message);
    else if (message.type === MSG.CAPTURE_DONE) window.close();
    else if (message.type === MSG.CAPTURE_ERROR) {
      btnCancel.disabled = false;
      btnCancel.textContent = 'Hủy chụp';
      showLauncher();
      if (!message.cancelled && message.error) showError(message.error);
    }
  });

  const status = await chrome.runtime.sendMessage({ type: MSG.GET_STATUS }).catch(() => ({}));
  if (status && status.activeJob) {
    showProgress(status.activeJob);
    return;
  }

  if (settings.oneClickFullPage) {
    triggerMode(CAPTURE_MODES.FULL_PAGE);
  }
}

init();
