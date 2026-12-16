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
  rawItems: [],
  filteredItems: [],
  selectedIds: new Set(),
  kindFilter: 'all',
  prefs: { ...DEFAULT_PREFS },
  lightboxItem: null
};

const mediaGrid = document.getElementById('media-grid');
const loadingBox = document.getElementById('loading-box');
const emptyBox = document.getElementById('empty-box');
const errorBox = document.getElementById('error-box');

const btnToggleAll = document.getElementById('btn-toggle-all');
const btnCopyLinks = document.getElementById('btn-copy-links');
const btnDlSeparate = document.getElementById('btn-dl-separate');
const btnDlZip = document.getElementById('btn-dl-zip');

const lightbox = document.getElementById('lightbox');
const lbMeta = document.getElementById('lb-meta');
const lbBody = document.getElementById('lb-body');
const lbCopyImg = document.getElementById('lb-copy-img');
const toastEl = document.getElementById('toast');

let toastTimer = null;
function showToast(msg, ms = 2200) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), ms);
}

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.classList.remove('hidden');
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
    dedupeMedia: state.prefs.dedupeMedia
  };
  const all = processMediaItems(state.rawItems, { ...baseOpts, kindFilter: 'all' });
  document.getElementById('cnt-all').textContent = String(all.length);
  document.getElementById('cnt-image').textContent = String(all.filter((i) => i.kind === MEDIA_KINDS.IMAGE).length);
  document.getElementById('cnt-video').textContent = String(all.filter((i) => i.kind === MEDIA_KINDS.VIDEO).length);
  document.getElementById('cnt-svg').textContent = String(all.filter((i) => i.kind === MEDIA_KINDS.SVG).length);
}

function updateFooter() {
  const selectedCount = state.filteredItems.filter((it) => state.selectedIds.has(itemKey(it))).length;
  btnDlSeparate.disabled = selectedCount === 0;
  btnDlZip.disabled = selectedCount === 0;
  btnDlZip.textContent = `Tải ZIP (${selectedCount})`;
  btnDlSeparate.textContent = selectedCount > 0 ? `Tải rời (${selectedCount})` : 'Tải rời';

  const allSelected = state.filteredItems.length > 0 && selectedCount === state.filteredItems.length;
  btnToggleAll.textContent = allSelected ? 'Bỏ chọn' : 'Chọn tất';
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
      showToast('Đã tải file SVG!');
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
    showToast(err?.message || 'Lỗi khi tải file.');
  }
}

function openLightbox(item) {
  state.lightboxItem = item;
  const dims = item.width && item.height ? `${item.width} × ${item.height} px • ` : '';
  lbMeta.textContent = `${dims}${item.ext.toUpperCase()}${item.hdUpgraded ? ' • HD gốc' : ''}`;
  lbBody.innerHTML = '';

  if (item.kind === MEDIA_KINDS.VIDEO) {
    const v = document.createElement('video');
    v.src = item.downloadUrl;
    if (item.poster) v.poster = item.poster;
    v.controls = true;
    v.autoplay = true;
    v.muted = true;
    lbBody.appendChild(v);
    lbCopyImg.classList.add('hidden');
  } else {
    const img = document.createElement('img');
    img.src = item.downloadUrl;
    img.onerror = () => {
      if (item.originalUrl && img.src !== item.originalUrl) img.src = item.originalUrl;
    };
    lbBody.appendChild(img);
    lbCopyImg.classList.remove('hidden');
  }
  lightbox.classList.remove('hidden');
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
    sortBy: state.prefs.sortBy
  });

  mediaGrid.innerHTML = '';
  loadingBox.classList.add('hidden');
  emptyBox.classList.toggle('hidden', state.filteredItems.length > 0);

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
        vp.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg>`;
        thumbWrap.appendChild(vp);
      }
      const play = document.createElement('div');
      play.className = 'play-badge';
      play.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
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
          dimEl.textContent = `${item.width}×${item.height}`;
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
      hd.textContent = 'HD';
      thumbWrap.appendChild(hd);
    }

    // Hover 1-click actions
    const actions = document.createElement('div');
    actions.className = 'card-actions';

    const btnDl = document.createElement('button');
    btnDl.className = 'mini-act';
    btnDl.title = 'Tải ngay';
    btnDl.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
    btnDl.addEventListener('click', (e) => { e.stopPropagation(); downloadOne(item, idx); });

    const btnView = document.createElement('button');
    btnView.className = 'mini-act';
    btnView.title = 'Xem lớn';
    btnView.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
    btnView.addEventListener('click', (e) => { e.stopPropagation(); openLightbox(item); });

    actions.append(btnDl);
    if (item.kind !== MEDIA_KINDS.VIDEO) {
      const btnCopy = document.createElement('button');
      btnCopy.className = 'mini-act';
      btnCopy.title = 'Copy ảnh';
      btnCopy.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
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
    actions.append(btnView);
    thumbWrap.appendChild(actions);

    const foot = document.createElement('div');
    foot.className = 'card-foot';

    const dimEl = document.createElement('span');
    dimEl.className = 'dim-text';
    dimEl.textContent = item.width && item.height
      ? `${item.width}×${item.height}`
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
      updateFooter();
    });

    mediaGrid.appendChild(card);
  });

  updateFooter();
}

async function runScan(deep = false) {
  errorBox.classList.add('hidden');
  emptyBox.classList.add('hidden');
  mediaGrid.innerHTML = '';
  loadingBox.classList.remove('hidden');
  loadingBox.querySelector('span').textContent = deep
    ? 'Đang cuộn trang quét lazy-load...'
    : 'Đang quét ảnh & video...';

  try {
    const res = await chrome.runtime.sendMessage({
      type: deep ? MSG.DEEP_SCAN_TAB : MSG.SCAN_ACTIVE_TAB
    });
    if (!res || !res.ok) {
      loadingBox.classList.add('hidden');
      showError(res?.error || 'Không thể quét trang hiện tại.');
      return;
    }
    state.pageUrl = res.pageUrl || '';
    state.rawItems = res.items || [];
    state.selectedIds.clear();
    renderGrid();
  } catch (err) {
    loadingBox.classList.add('hidden');
    showError(err?.message || 'Lỗi kết nối.');
  }
}

function syncPrefsUI() {
  document.getElementById('chip-hide-small').classList.toggle('active', state.prefs.hideSmallIcons);
  document.getElementById('chip-hd-only').classList.toggle('active', state.prefs.hdOnly);
  document.getElementById('chip-upgrade-hd').classList.toggle('active', state.prefs.upgradeHdUrl);
  document.querySelectorAll('#format-group .fmt-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.fmt === state.prefs.convertFormat);
  });
}

async function init() {
  const stored = await chrome.storage.local.get('ivd_prefs');
  state.prefs = { ...DEFAULT_PREFS, ...(stored.ivd_prefs || {}) };
  syncPrefsUI();

  // Header actions
  document.getElementById('btn-picker').addEventListener('click', async () => {
    const res = await chrome.runtime.sendMessage({ type: MSG.START_PICKER });
    if (res?.ok) window.close();
    else showError(res?.error || 'Không thể chọn trên trang này.');
  });
  document.getElementById('btn-deep-scan').addEventListener('click', () => runScan(true));
  document.getElementById('btn-empty-deep').addEventListener('click', () => runScan(true));
  document.getElementById('btn-expand').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: MSG.OPEN_GALLERY });
    window.close();
  });

  // Kind tabs
  document.querySelectorAll('#kind-tabs .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.kindFilter = btn.dataset.kind;
      document.querySelectorAll('#kind-tabs .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      renderGrid();
    });
  });

  // Smart chips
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

  // Format selector
  document.querySelectorAll('#format-group .fmt-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.prefs.convertFormat = btn.dataset.fmt;
      syncPrefsUI();
      await savePrefs();
    });
  });

  // Footer batch actions
  btnToggleAll.addEventListener('click', () => {
    const allSel = state.filteredItems.every((it) => state.selectedIds.has(itemKey(it)));
    if (allSel) {
      state.filteredItems.forEach((it) => state.selectedIds.delete(itemKey(it)));
    } else {
      state.filteredItems.forEach((it) => state.selectedIds.add(itemKey(it)));
    }
    renderGrid();
  });

  btnCopyLinks.addEventListener('click', async () => {
    const selected = state.filteredItems.filter((it) => state.selectedIds.has(itemKey(it)));
    const target = selected.length > 0 ? selected : state.filteredItems;
    const text = target.map((it) => it.downloadUrl).filter((u) => /^https?:\/\//i.test(u)).join('\n');
    if (!text) { showToast('Không có URL để copy.'); return; }
    await navigator.clipboard.writeText(text);
    showToast(`Đã copy ${text.split('\n').length} link!`);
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
    if (res?.ok) showToast(`Đang tải ${res.done} file vào thư mục MediaGrab!`);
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
      showToast(`Đã tải ZIP (${res.packed} file)!`);
    } catch (err) {
      showToast(err?.message || 'Không thể đóng gói ZIP.');
    } finally {
      updateFooter();
    }
  });

  // Lightbox events
  const closeLb = () => {
    lightbox.classList.add('hidden');
    lbBody.innerHTML = '';
    state.lightboxItem = null;
  };
  document.getElementById('lb-close').addEventListener('click', closeLb);
  document.getElementById('lb-backdrop').addEventListener('click', closeLb);
  document.getElementById('lb-copy-url').addEventListener('click', async () => {
    if (!state.lightboxItem) return;
    await navigator.clipboard.writeText(state.lightboxItem.downloadUrl);
    showToast('Đã copy URL!');
  });
  lbCopyImg.addEventListener('click', async () => {
    if (!state.lightboxItem) return;
    try {
      await copyMediaImageToClipboard(state.lightboxItem);
      showToast('Đã copy ảnh!');
    } catch {
      showToast('Không thể copy ảnh này.');
    }
  });
  document.getElementById('lb-download').addEventListener('click', () => {
    if (state.lightboxItem) downloadOne(state.lightboxItem, 0);
  });

  runScan(false);
}

init();
