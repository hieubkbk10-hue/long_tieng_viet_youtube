import { DEFAULT_SETTINGS } from '../lib/constants.js';
import { formatFilename } from '../lib/filename.js';
import { clearAllHistory, getSettings, saveSettings } from '../lib/storage.js';

const CHECK_FIELDS = [
  'oneClickFullPage',
  'hideStickyElements',
  'smartSeamAlign',
  'waitLazyImages',
  'autoDetectScrollContainer',
  'autoRedactPii',
  'autoCopyAfterCapture',
  'autoDownloadAfterCapture',
  'smartContentSplit'
];

const VALUE_FIELDS = [
  'scrollDelayMs',
  'filenameTemplate',
  'defaultFormat',
  'pdfPageSize',
  'splitChunkHeight',
  'maxHistoryItems'
];

const statusBanner = document.getElementById('status-banner');
const filenameInput = document.getElementById('filenameTemplate');
const formatSelect = document.getElementById('defaultFormat');
const filenamePreview = document.getElementById('filename-preview');

let bannerTimer = null;
function showBanner(msg) {
  statusBanner.textContent = msg;
  statusBanner.classList.remove('hidden');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => statusBanner.classList.add('hidden'), 2000);
}

function updatePreview() {
  filenamePreview.textContent = formatFilename({
    template: filenameInput.value || DEFAULT_SETTINGS.filenameTemplate,
    title: 'Bao cao Q4',
    url: 'https://app.example.com/dashboard',
    mode: 'full_page',
    extension: formatSelect.value || 'png'
  });
}

function populateForm(settings) {
  for (const id of CHECK_FIELDS) {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(settings[id]);
  }
  for (const id of VALUE_FIELDS) {
    const el = document.getElementById(id);
    if (el) el.value = String(settings[id] ?? DEFAULT_SETTINGS[id]);
  }
  updatePreview();
}

function collectForm() {
  const out = {};
  for (const id of CHECK_FIELDS) {
    const el = document.getElementById(id);
    if (el) out[id] = Boolean(el.checked);
  }
  for (const id of VALUE_FIELDS) {
    const el = document.getElementById(id);
    if (el) out[id] = el.type === 'number' ? Number(el.value) : el.value;
  }
  return out;
}

async function autoSave() {
  updatePreview();
  await saveSettings(collectForm());
  showBanner('Đã tự động lưu cài đặt.');
}

async function init() {
  const settings = await getSettings();
  populateForm(settings);

  for (const id of [...CHECK_FIELDS, ...VALUE_FIELDS]) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.addEventListener('change', autoSave);
    if (el.type === 'text') el.addEventListener('input', updatePreview);
  }

  document.getElementById('btn-reset').addEventListener('click', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS });
    populateForm(DEFAULT_SETTINGS);
    showBanner('Đã khôi phục mặc định.');
  });

  document.getElementById('btn-purge-history').addEventListener('click', async () => {
    await clearAllHistory();
    showBanner('Đã xóa sạch lịch sử chụp.');
  });
}

init();
