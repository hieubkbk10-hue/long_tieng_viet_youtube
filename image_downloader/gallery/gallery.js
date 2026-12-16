import { DEFAULT_PREFS, MEDIA_KINDS, MSG } from '../lib/constants.js';
import {
  buildMediaFilename,
  convertImageBlob,
  copyMediaImageToClipboard,
  downloadItemsAsZip,
  fetchMediaBlob,
  triggerBlobDownload
} from '../lib/converter.js';
import { processMediaItems } from '../lib/media-filter.js';

const state = {
  pageUrl: '',
  pageTitle: '',
  rawItems: [],
  filteredItems: [],
  selectedIds: new Set(),
  kindFilter: 'all',
  query: '',
  prefs: { ...DEFAULT_PREFS },
  lbIndex: -1
};

const grid = document.getElementById('gallery-grid');
const emptyState = document.getElementById('empty-state');
const pageTitleEl = document.getElementById('page-title');
const pageUrlEl = document.getElementById('page-url');
const searchInput = document.getElementById('search-input');
const sortSelect = document.getElementById('sort-select');
const btnToggleAll = document.getElementById('btn-toggle-all');
const btnDlSeparate = document.getElementById('btn-dl-separate');
const btnDlZip = document.getElementById('btn-dl-zip');

const lightbox = document.getElementById('lightbox');
const lbTitle = document.getElementById('lb-title');
const lbMeta = document.getElementById('lb-meta');
const lbStage = document.getElementById('lb-stage');
const lbOpenOrig = document.getElementById('lb-open-orig');
const lbCopyImg = document.getElementById('lb-copy-img');
const toastEl = document.getElementById('toast');

let toastTimer = null;
function showToast(msg, ms = 2400) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), ms);
}

function itemKey(item) {
  return `${item.kind}:${item.orderIndex}:${item.originalUrl || item.url}`;
}

async function savePrefs() {
  await chrome.storage.local.set({ ivd_prefs: state.prefs });
}

function updateCounts() {
  const baseOpts = {
    hideSmallIcons: state.prefs.hideSmallIcons,
    minSizePx: state.prefs.minSizePx,
    hdOnly: state.prefs.hdOnly,
    upgradeHdUrl: state.prefs.upgradeHdUrl,
    dedupeMedia: state.prefs.dedupeMedia,
    query: state.query
  };
  const all = processMediaItems(state.rawItems, { ...baseOpts, kindFilter: 'all' });
  document.getElementById('cnt-all').textContent = String(all.length);
  document.getElementById('cnt-image').textContent = String(all.filter((i) => i.kind === MEDIA_KINDS.IMAGE).length);
  document.getElementById('cnt-video').textContent = String(all.filter((i) => i.kind === MEDIA_KINDS.VIDEO).length);
  document.getElementById('cnt-svg').textContent = String(all.filter((i) => i.kind === MEDIA_KINDS.SVG).length);
}

function updateActions() {
  const count = state.filteredItems.filter((it) => state.selectedIds.has(itemKey(it))).length;
  btnDlSeparate.disabled = count === 0;
  btnDlZip.disabled = count === 0;
  btnDlZip.textContent = `Tải ZIP (${count})`;
  btnDlSeparate.textContent = count > 0 ? `Tải rời (${count})` : 'Tải rời';

  const allSel = state.filteredItems.length > 0 && count === state.filteredItems.length;
  btnToggleAll.textContent = allSel ? 'Bỏ chọn' : 'Chọn tất';
}

async function downloadOne(item, idx = 0) {
  try {
    if (item.kind !== MEDIA_KINDS.VIDEO && state.prefs.convertFormat !== 'original') {
      const raw = await fetchMediaBlob(item);
      const converted = await convertImageBlob(raw, state.prefs.convertFormat);
      triggerBlobDownload(converted, buildMediaFilename(item, idx, state.prefs.convertFormat));
      showToast(`Đã tải ${state.prefs.convertFormat.toUpperCase()}!`);
      return;
    }
    if (item.kind === MEDIA_KINDS.SVG && item.svgMarkup) {
      const blob = new Blob([item.svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
      triggerBlobDownload(blob, buildMediaFilename(item, idx, 'original'));
      showToast('Đã tải SVG!');
      return;
    }
    const res = await chrome.runtime.sendMessage({
      type: MSG.DOWNLOAD_ITEM,
      item,
      pageUrl: state.pageUrl,
      index: idx
    });
    if (res?.ok) showToast('Đang tải xuống...');
    else showToast(res?.error || 'Không thể tải file này.');
  } catch (err) {
    showToast(err?.message || 'Lỗi tải file.');
  }
}

function openLightboxAt(index) {
  if (index < 0 || index >= state.filteredItems.length) return;
  state.lbIndex = index;
  const item = state.filteredItems[index];

  lbTitle.textContent = item.alt || `${item.kind.toUpperCase()} #${index + 1}`;
  const dims = item.width && item.height ? `${item.width} × ${item.height} px • ` : '';
  lbMeta.textContent = `${dims}${item.ext.toUpperCase()}${item.hdUpgraded ? ' • HD gốc' : ''}`;
  lbOpenOrig.textContent = item.downloadUrl.startsWith('data:') ? 'Inline Data URL' : item.downloadUrl;
  lbOpenOrig.href = item.downloadUrl.startsWith('http') ? item.downloadUrl : '#';

  lbStage.innerHTML = '';
  if (item.kind === MEDIA_KINDS.VIDEO) {
    const v = document.createElement('video');
    v.src = item.downloadUrl;
    if (item.poster) v.poster = item.poster;
    v.controls = true;
    v.autoplay = true;
    lbStage.appendChild(v);
    lbCopyImg.classList.add('hidden');
  } else {
    const img = document.createElement('img');
    img.src = item.downloadUrl;
    img.onerror = () => {
      if (item.originalUrl && img.src !== item.originalUrl) img.src = item.originalUrl;
    };
    lbStage.appendChild(img);
    lbCopyImg.classList.remove('hidden');
  }
  lightbox.classList.remove('hidden');
}

function closeLightbox() {
  lightbox.classList.add('hidden');
  lbStage.innerHTML = '';
  state.lbIndex = -1;
}

function renderGrid() {
  updateCounts();
  state.filteredItems = processMediaItems(state.rawItems, {
    kindFilter: state.kindFilter,
    hideSmallIcons: state.prefs.hideSmallIcons,
    minSizePx: state.prefs.minSizePx,
    hdOnly: state.prefs.hdOnly,
    upgradeHdUrl: state.prefs.upgradeHdUrl,
    dedupeMedia: state.prefs.dedupeMedia,
    query: state.query,
    sortBy: state.prefs.sortBy
  });

  grid.innerHTML = '';
  emptyState.classList.toggle('hidden', state.filteredItems.length > 0);

  state.filteredItems.forEach((item, idx) => {
    const key = itemKey(item);
    const card = document.createElement('div');
    card.className = `media-card${state.selectedIds.has(key) ? ' selected' : ''}`;

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'thumb-wrap';

    if (item.kind === MEDIA_KINDS.VIDEO) {
      if (item.poster) {
        const img = document.createElement('img');
        img.className = 'thumb-img';
        img.src = item.poster;
        img.loading = 'lazy';
        thumbWrap.appendChild(img);
      } else {
        const vp = document.createElement('div');
        vp.className = 'video-placeholder';
        vp.innerHTML = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg>`;
        thumbWrap.appendChild(vp);
      }
      const play = document.createElement('div');
      play.className = 'play-badge';
      play.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
      thumbWrap.appendChild(play);
    } else {
      const img = document.createElement('img');
      img.className = `thumb-img${item.kind === MEDIA_KINDS.SVG ? ' is-svg' : ''}`;
      img.src = item.originalUrl || item.downloadUrl;
      img.loading = 'lazy';
      img.alt = item.alt || '';
      img.addEventListener('load', () => {
        if (!item.width && img.naturalWidth) {
          item.width = img.naturalWidth;
          item.height = img.naturalHeight;
          dimEl.textContent = `${item.width} × ${item.height}`;
        }
      });
      thumbWrap.appendChild(img);
    }

    const check = document.createElement('div');
    check.className = 'card-check';
    check.textContent = state.selectedIds.has(key) ? '✓' : '';
    thumbWrap.appendChild(check);

    if (item.hdUpgraded) {
      const hd = document.createElement('span');
      hd.className = 'badge-hd';
      hd.textContent = 'HD gốc';
      thumbWrap.appendChild(hd);
    }

    const actions = document.createElement('div');
    actions.className = 'card-actions';

    const btnDl = document.createElement('button');
    btnDl.className = 'mini-act';
    btnDl.title = 'Tải ngay';
    btnDl.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
    btnDl.addEventListener('click', (e) => { e.stopPropagation(); downloadOne(item, idx); });

    actions.append(btnDl);
    if (item.kind !== MEDIA_KINDS.VIDEO) {
      const btnCopy = document.createElement('button');
      btnCopy.className = 'mini-act';
      btnCopy.title = 'Copy ảnh';
      btnCopy.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
      btnCopy.addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          await copyMediaImageToClipboard(item);
          showToast('Đã copy ảnh vào Clipboard!');
        } catch {
          showToast('Không thể copy ảnh này.');
        }
      });
      actions.append(btnCopy);
    }

    const btnView = document.createElement('button');
    btnView.className = 'mini-act';
    btnView.title = 'Xem lớn';
    btnView.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
    btnView.addEventListener('click', (e) => { e.stopPropagation(); openLightboxAt(idx); });
    actions.append(btnView);

    thumbWrap.appendChild(actions);

    const foot = document.createElement('div');
    foot.className = 'card-foot';

    const dimEl = document.createElement('span');
    dimEl.className = 'dim-text';
    dimEl.textContent = item.width && item.height
      ? `${item.width} × ${item.height}`
      : item.duration
        ? `${item.duration}s`
        : item.source || 'media';

    const extEl = document.createElement('span');
    extEl.className = `ext-pill${item.kind === 'video' ? ' is-video' : item.kind === 'svg' ? ' is-svg' : ''}`;
    extEl.textContent = item.ext || item.kind;

    foot.append(dimEl, extEl);
    card.append(thumbWrap, foot);

    card.addEventListener('click', () => {
      if (state.selectedIds.has(key)) state.selectedIds.delete(key);
      else state.selectedIds.add(key);
      card.classList.toggle('selected', state.selectedIds.has(key));
      check.textContent = state.selectedIds.has(key) ? '✓' : '';
      updateActions();
    });

    grid.appendChild(card);
  });

  updateActions();
}

function syncPrefsUI() {
  document.getElementById('chip-hide-small').classList.toggle('active', state.prefs.hideSmallIcons);
  document.getElementById('chip-hd-only').classList.toggle('active', state.prefs.hdOnly);
  document.getElementById('chip-upgrade-hd').classList.toggle('active', state.prefs.upgradeHdUrl);
  document.getElementById('chip-dedupe').classList.toggle('active', state.prefs.dedupeMedia);
  document.getElementById('chip-subfolder').classList.toggle('active', state.prefs.subfolderByDomain);
  sortSelect.value = state.prefs.sortBy || 'largest';
  document.querySelectorAll('#format-group .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.fmt === state.prefs.convertFormat);
  });
}

async function init() {
  const [prefsData, scanData] = await Promise.all([
    chrome.storage.local.get('ivd_prefs'),
    chrome.runtime.sendMessage({ type: MSG.GET_LAST_SCAN })
  ]);

  state.prefs = { ...DEFAULT_PREFS, ...(prefsData.ivd_prefs || {}) };
  syncPrefsUI();

  if (scanData) {
    state.pageUrl = scanData.pageUrl || '';
    state.pageTitle = scanData.pageTitle || 'Gallery';
    state.rawItems = scanData.items || [];
    pageTitleEl.textContent = state.pageTitle;
    pageUrlEl.textContent = state.pageUrl.replace(/^https?:\/\//, '');
    pageUrlEl.href = state.pageUrl || '#';
  }

  // Filter & Sort events
  searchInput.addEventListener('input', () => {
    state.query = searchInput.value;
    renderGrid();
  });
  sortSelect.addEventListener('change', async () => {
    state.prefs.sortBy = sortSelect.value;
    await savePrefs();
    renderGrid();
  });

  document.querySelectorAll('#kind-tabs .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.kindFilter = btn.dataset.kind;
      document.querySelectorAll('#kind-tabs .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      renderGrid();
    });
  });

  const wireChip = (id, key) => {
    document.getElementById(id).addEventListener('click', async () => {
      state.prefs[key] = !state.prefs[key];
      syncPrefsUI();
      await savePrefs();
      renderGrid();
    });
  };
  wireChip('chip-hide-small', 'hideSmallIcons');
  wireChip('chip-hd-only', 'hdOnly');
  wireChip('chip-upgrade-hd', 'upgradeHdUrl');
  wireChip('chip-dedupe', 'dedupeMedia');
  wireChip('chip-subfolder', 'subfolderByDomain');

  document.querySelectorAll('#format-group .seg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.prefs.convertFormat = btn.dataset.fmt;
      syncPrefsUI();
      await savePrefs();
    });
  });

  btnToggleAll.addEventListener('click', () => {
    const allSel = state.filteredItems.every((it) => state.selectedIds.has(itemKey(it)));
    if (allSel) state.filteredItems.forEach((it) => state.selectedIds.delete(itemKey(it)));
    else state.filteredItems.forEach((it) => state.selectedIds.add(itemKey(it)));
    renderGrid();
  });

  document.getElementById('btn-copy-links').addEventListener('click', async () => {
    const selected = state.filteredItems.filter((it) => state.selectedIds.has(itemKey(it)));
    const target = selected.length > 0 ? selected : state.filteredItems;
    const text = target.map((it) => it.downloadUrl).filter((u) => /^https?:\/\//i.test(u)).join('\n');
    if (!text) { showToast('Không có URL để copy.'); return; }
    await navigator.clipboard.writeText(text);
    showToast(`Đã copy ${text.split('\n').length} đường dẫn!`);
  });

  btnDlSeparate.addEventListener('click', async () => {
    const selected = state.filteredItems.filter((it) => state.selectedIds.has(itemKey(it)));
    if (selected.length === 0) return;

    if (state.prefs.convertFormat !== 'original') {
      btnDlSeparate.disabled = true;
      for (let i = 0; i < selected.length; i++) {
        await downloadOne(selected[i], i);
        await new Promise((r) => setTimeout(r, 150));
      }
      btnDlSeparate.disabled = false;
      return;
    }

    const res = await chrome.runtime.sendMessage({
      type: MSG.DOWNLOAD_BATCH,
      items: selected,
      pageUrl: state.pageUrl
    });
    if (res?.ok) showToast(`Đang tải ${res.done} file!`);
  });

  btnDlZip.addEventListener('click', async () => {
    const selected = state.filteredItems.filter((it) => state.selectedIds.has(itemKey(it)));
    if (selected.length === 0) return;

    btnDlZip.disabled = true;
    try {
      const res = await downloadItemsAsZip(selected, {
        pageUrl: state.pageUrl,
        targetFormat: state.prefs.convertFormat,
        onProgress: (cur, tot) => {
          btnDlZip.textContent = `Đóng ZIP ${cur}/${tot}...`;
        }
      });
      showToast(`Đã tạo ZIP (${res.packed} file)!`);
    } catch (err) {
      showToast(err?.message || 'Lỗi đóng gói ZIP.');
    } finally {
      updateActions();
    }
  });

  // Lightbox events
  document.getElementById('lb-close').addEventListener('click', closeLightbox);
  document.getElementById('lb-backdrop').addEventListener('click', closeLightbox);
  document.getElementById('lb-prev').addEventListener('click', () => {
    if (state.lbIndex > 0) openLightboxAt(state.lbIndex - 1);
  });
  document.getElementById('lb-next').addEventListener('click', () => {
    if (state.lbIndex < state.filteredItems.length - 1) openLightboxAt(state.lbIndex + 1);
  });
  document.getElementById('lb-copy-url').addEventListener('click', async () => {
    const item = state.filteredItems[state.lbIndex];
    if (!item) return;
    await navigator.clipboard.writeText(item.downloadUrl);
    showToast('Đã copy URL!');
  });
  lbCopyImg.addEventListener('click', async () => {
    const item = state.filteredItems[state.lbIndex];
    if (!item) return;
    try {
      await copyMediaImageToClipboard(item);
      showToast('Đã copy ảnh vào Clipboard!');
    } catch {
      showToast('Không thể copy ảnh này.');
    }
  });
  document.getElementById('lb-download').addEventListener('click', () => {
    const item = state.filteredItems[state.lbIndex];
    if (item) downloadOne(item, state.lbIndex);
  });

  window.addEventListener('keydown', (e) => {
    if (lightbox.classList.contains('hidden')) return;
    if (e.key === 'Escape') closeLightbox();
    else if (e.key === 'ArrowLeft' && state.lbIndex > 0) openLightboxAt(state.lbIndex - 1);
    else if (e.key === 'ArrowRight' && state.lbIndex < state.filteredItems.length - 1) openLightboxAt(state.lbIndex + 1);
  });

  renderGrid();
}

init();
