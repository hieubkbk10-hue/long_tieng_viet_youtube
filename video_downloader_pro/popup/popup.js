import {
  formatBytes,
  formatDuration,
  formatEta,
  formatSpeed,
  PLATFORMS,
} from '../lib/constants.js';

const state = {
  activeTab: 'detect',
  trackFilter: 'all',
  engine: { online: false, ffmpeg: false, ytdlp: false, downloadDir: '', activeTasks: 0 },
  attachSessionCookie: true,
  scan: null,
  selectedVideoIdx: 0,
  selectedTrackId: null,
  fbPrivateScan: null,
  tasks: [],
  pollTimer: null,
  toastTimer: null,
};

const $ = (id) => document.getElementById(id);

function sendMsg(msg) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (res) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(res);
    });
  });
}

function showToast(text, duration = 2600) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    el.classList.add('hidden');
  }, duration);
}

/* ==========================================================================
   Engine Status & Drawer
   ========================================================================== */

async function refreshEngineHealth() {
  try {
    const res = await sendMsg({ type: 'ENGINE_HEALTH' });
    if (res?.ok && res.engine) {
      state.engine = res.engine;
    }
  } catch {
    state.engine = { online: false, ffmpeg: false, ytdlp: false, downloadDir: '', activeTasks: 0 };
  }
  renderEngineStatus();
  if (state.scan) renderDetectedVideo();
  if (state.fbPrivateScan) renderFbPrivateResult(state.fbPrivateScan, { silent: true });
  updatePrimaryCtaLabel();
  if (state.activeTab === 'downloads') {
    await refreshTasks();
  }
}

function renderEngineStatus() {
  const pill = $('btn-engine-status');
  const label = $('engine-label');
  const drawerBody = $('engine-drawer-body');
  const { online, ffmpeg, ytdlp, downloadDir } = state.engine;

  pill.classList.toggle('is-online', online);
  pill.classList.toggle('is-offline', !online);
  label.textContent = online ? 'Rust Turbo' : 'Chế độ trình duyệt';

  drawerBody.replaceChildren();

  if (online) {
    const specs = document.createElement('div');
    specs.className = 'engine-specs';

    const p1 = document.createElement('span');
    p1.className = 'plat-pill pill-success';
    p1.textContent = 'Đa luồng 6x · Sẵn sàng';

    const p2 = document.createElement('span');
    p2.className = `plat-pill ${ffmpeg ? 'pill-success' : 'pill-warn'}`;
    p2.textContent = ffmpeg ? 'FFmpeg · Đã nối' : 'FFmpeg · Thiếu';

    const p3 = document.createElement('span');
    p3.className = `plat-pill ${ytdlp ? 'pill-success' : 'pill-generic'}`;
    p3.textContent = ytdlp ? 'yt-dlp · Sẵn sàng' : 'yt-dlp · Tùy chọn';

    specs.append(p1, p2, p3);
    drawerBody.appendChild(specs);

    if (downloadDir) {
      const dirLine = document.createElement('p');
      dirLine.textContent = `Thư mục lưu: ${downloadDir}`;
      drawerBody.appendChild(dirLine);
    }
  } else {
    const p = document.createElement('p');
    p.textContent =
      'Đang dùng trình tải mặc định của trình duyệt. Để tải đa luồng siêu nhanh và tự ghép Video HD + Âm thanh (Bilibili, YouTube, FB DASH), hãy chạy file:';
    const code = document.createElement('code');
    code.textContent = 'rust-engine\\start-engine.bat';
    drawerBody.append(p, code);
  }
}

/* ==========================================================================
   Tab Navigation
   ========================================================================== */

function switchTab(tabName) {
  state.activeTab = tabName;

  document.querySelectorAll('.seg-btn').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  $('panel-detect').classList.toggle('hidden', tabName !== 'detect');
  $('panel-fb-private').classList.toggle('hidden', tabName !== 'fb-private');
  $('panel-downloads').classList.toggle('hidden', tabName !== 'downloads');

  updateFooterVisibility();

  if (tabName === 'downloads') {
    refreshTasks();
    startTaskPolling();
  } else {
    stopTaskPollingIfIdle();
  }
}

function getActiveVideo() {
  const videos = state.scan?.videos;
  if (Array.isArray(videos) && videos.length > 0) {
    return videos[state.selectedVideoIdx] || videos[0];
  }
  return state.scan;
}

function updateFooterVisibility() {
  const activeVid = getActiveVideo();
  const { playable } = partitionPlayableTracks(activeVid?.tracks || []);
  const showFooter =
    state.activeTab === 'detect' &&
    playable.length > 0;
  $('action-footer').classList.toggle('hidden', !showFooter);
}

/* ==========================================================================
   Tab 1: Auto Detect Active Tab
   ========================================================================== */

async function scanActiveTab() {
  $('detect-loading').classList.remove('hidden');
  $('detect-empty').classList.add('hidden');
  $('detect-result').classList.add('hidden');
  $('verify-banner').classList.add('hidden');
  $('error-banner').classList.add('hidden');
  $('action-footer').classList.add('hidden');

  try {
    const res = await sendMsg({ type: 'SCAN_ACTIVE_TAB' });
    $('detect-loading').classList.add('hidden');

    if (!res?.ok) {
      $('error-text').textContent = res?.error || 'Không thể quét tab hiện tại.';
      $('error-banner').classList.remove('hidden');
      $('detect-empty').classList.remove('hidden');
      return;
    }

    state.scan = res;

    if (res.verificationRequired) {
      $('verify-banner').classList.remove('hidden');
    }

    const videos = Array.isArray(res.videos) ? res.videos : [];
    const hasTracks = videos.length > 0 || (res.tracks && res.tracks.length > 0);

    if (res.unsupported || !hasTracks) {
      $('empty-title').textContent = res.unsupported
        ? 'Hãy mở một trang web chứa video'
        : 'Chưa phát hiện video trên tab này';
      $('empty-sub').textContent = res.unsupported
        ? 'Extension không quét các trang nội bộ của Chrome (chrome://).'
        : 'Mở hoặc cuộn tới video trên YouTube, Bilibili, Facebook hoặc TikTok rồi bấm Quét lại.';
      $('detect-empty').classList.remove('hidden');
      updateFooterVisibility();
      return;
    }

    state.selectedVideoIdx = 0;
    const activeVid = getActiveVideo();
    state.selectedTrackId = activeVid?.tracks?.[0]?.id || null;
    renderDetectedVideo();
    updateFooterVisibility();
  } catch (err) {
    $('detect-loading').classList.add('hidden');
    $('error-text').textContent = err?.message || 'Lỗi kết nối background service worker.';
    $('error-banner').classList.remove('hidden');
    $('detect-empty').classList.remove('hidden');
  }
}

function canMuxDash() {
  return Boolean(state.engine.online && state.engine.ffmpeg);
}

/**
 * Splits tracks into playable-now (guaranteed Video+Audio or Audio-only) vs hidden DASH tracks
 * that require Rust Turbo Engine + FFmpeg to merge audio (never expose silent video-only tracks!).
 */
function partitionPlayableTracks(rawTracks = []) {
  const muxReady = canMuxDash();
  const playable = [];
  let hiddenDashCount = 0;

  for (const t of rawTracks) {
    if (!t) continue;
    if (!t.isAudioOnly && !t.hasAudio) continue;
    if (t.isDash && !muxReady) {
      hiddenDashCount += 1;
      continue;
    }
    playable.push(t);
  }

  return { playable, hiddenDashCount };
}

function getFilteredTracks() {
  const { playable } = partitionPlayableTracks(getActiveVideo()?.tracks || []);
  if (state.trackFilter === 'audio') return playable.filter((t) => t.isAudioOnly);
  if (state.trackFilter === 'video') return playable.filter((t) => !t.isAudioOnly);
  return playable;
}

function getSelectedTrack() {
  const { playable } = partitionPlayableTracks(getActiveVideo()?.tracks || []);
  return playable.find((t) => t.id === state.selectedTrackId) || playable[0] || null;
}

function renderVideoPicker() {
  const videos = state.scan?.videos || [];
  const wrap = $('video-picker-wrap');
  const rail = $('video-picker-rail');

  if (videos.length <= 1) {
    wrap.classList.add('hidden');
    rail.replaceChildren();
    return;
  }

  wrap.classList.remove('hidden');
  $('video-picker-label').textContent = `Đã rà thấy ${videos.length} video`;
  rail.replaceChildren();

  videos.forEach((v, idx) => {
    const isActive = idx === state.selectedVideoIdx;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `vid-chip${isActive ? ' active' : ''}`;
    chip.setAttribute('role', 'option');
    chip.setAttribute('aria-selected', String(isActive));

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'vid-chip-thumb';

    if (v.thumbnail) {
      const img = document.createElement('img');
      img.src = v.thumbnail;
      img.alt = v.title || `Video ${idx + 1}`;
      img.onerror = () => img.remove();
      thumbWrap.appendChild(img);
    } else {
      thumbWrap.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"/></svg>';
    }

    const tag = document.createElement('span');
    if (v.matchesCurrentUrl || v.isPlaying || v.isVisible) {
      tag.className = 'vid-live-tag';
      tag.textContent = v.matchesCurrentUrl ? 'Reel này' : v.isPlaying ? 'Đang phát' : 'Đang xem';
    } else {
      tag.className = 'vid-idx-tag tabular';
      tag.textContent = `#${idx + 1}`;
    }
    thumbWrap.appendChild(tag);

    const dur = formatDuration(v.duration);
    if (dur) {
      const durEl = document.createElement('span');
      durEl.className = 'vid-chip-dur tabular';
      durEl.textContent = dur;
      thumbWrap.appendChild(durEl);
    }

    const titleEl = document.createElement('span');
    titleEl.className = 'vid-chip-title';
    titleEl.textContent = v.title || `Video #${idx + 1}`;

    chip.append(thumbWrap, titleEl);
    chip.addEventListener('click', () => {
      state.selectedVideoIdx = idx;
      state.selectedTrackId = v.tracks?.[0]?.id || null;
      renderDetectedVideo();
      updateFooterVisibility();
    });

    rail.appendChild(chip);
  });
}

function renderDetectedVideo() {
  const data = getActiveVideo();
  if (!data) return;

  renderVideoPicker();

  const plat = PLATFORMS[data.platform || state.scan?.platform] || PLATFORMS.generic;
  const badge = $('platform-badge');
  badge.className = `plat-pill ${plat.badgeClass}`;
  badge.textContent = plat.label;

  const { playable, hiddenDashCount } = partitionPlayableTracks(data.tracks || []);
  $('track-count').textContent = `${playable.length} luồng có tiếng`;
  $('video-title').textContent = data.title || 'Video chưa có tiêu đề';

  if (playable.length > 0 && !playable.some((t) => t.id === state.selectedTrackId)) {
    state.selectedTrackId = playable[0].id;
  }

  const authorEl = $('video-author');
  if (data.author) {
    authorEl.textContent = data.author;
    authorEl.classList.remove('hidden');
  } else {
    authorEl.classList.add('hidden');
  }

  const thumbImg = $('video-thumb');
  const thumbFallback = $('thumb-fallback');
  if (data.thumbnail) {
    thumbImg.src = data.thumbnail;
    thumbImg.classList.remove('hidden');
    thumbFallback.classList.add('hidden');
    thumbImg.onerror = () => {
      thumbImg.classList.add('hidden');
      thumbFallback.classList.remove('hidden');
    };
  } else {
    thumbImg.classList.add('hidden');
    thumbFallback.classList.remove('hidden');
  }

  const durText = formatDuration(data.duration);
  const durEl = $('video-duration');
  if (durText) {
    durEl.textContent = durText;
    durEl.classList.remove('hidden');
  } else {
    durEl.classList.add('hidden');
  }

  const downloadMeta = {
    title: data.title,
    platform: data.platform || state.scan?.platform,
    pageUrl: state.scan?.pageUrl,
    userAgent: state.scan?.userAgent,
  };

  renderTrackList($('track-list'), getFilteredTracks(), {
    selectable: true,
    hiddenDashCount,
    onSelect: (track) => {
      state.selectedTrackId = track.id;
      renderDetectedVideo();
    },
    onQuickDownload: (track) => triggerDownload(track, downloadMeta),
  });

  $('detect-result').classList.remove('hidden');
  updateFooterVisibility();
  updatePrimaryCtaLabel();
}

function renderTrackList(container, tracks, { selectable, hiddenDashCount = 0, onSelect, onQuickDownload }) {
  container.replaceChildren();

  if (!tracks || tracks.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'dash-hint';
    empty.textContent =
      hiddenDashCount > 0
        ? `Video này có ${hiddenDashCount} bản chất lượng cao tách rời hình & tiếng. Hãy mở Rust Engine (start-engine.bat) để tự ghép FFmpeg có đầy đủ âm thanh.`
        : 'Không có luồng có âm thanh nào khớp bộ lọc này.';
    container.appendChild(empty);
    return;
  }

  for (const track of tracks) {
    const isSelected = selectable && track.id === state.selectedTrackId;
    const row = document.createElement('div');
    row.className = `track-row${isSelected ? ' selected' : ''}`;
    row.setAttribute('role', selectable ? 'radio' : 'group');
    row.setAttribute('aria-checked', String(isSelected));
    row.tabIndex = 0;

    if (selectable) {
      const radio = document.createElement('span');
      radio.className = 'radio-dot';
      row.appendChild(radio);
    }

    const info = document.createElement('div');
    info.className = 'track-info';

    const top = document.createElement('div');
    top.className = 'track-top';

    const q = document.createElement('span');
    q.className = 'track-quality tabular';
    q.textContent = track.quality || 'Tiêu chuẩn';

    const badge = document.createElement('span');
    const isHigh = ['4K', '8K', '2K', 'FHD', 'FHD+', '60FPS', 'HD'].includes(track.badge);
    badge.className = `track-badge${isHigh ? ' is-hd' : ''}`;
    badge.textContent = track.badge || track.ext?.toUpperCase() || 'MP4';

    top.append(q, badge);

    const sub = document.createElement('span');
    sub.className = 'track-sub';
    sub.textContent = track.codec || 'MP4';

    info.append(top, sub);

    const right = document.createElement('div');
    right.className = 'track-right';

    const size = document.createElement('span');
    size.className = 'track-size tabular';
    size.textContent = formatBytes(track.sizeBytes);

    const dlBtn = document.createElement('button');
    dlBtn.className = 'quick-dl-btn';
    dlBtn.type = 'button';
    dlBtn.title = `Tải nhanh ${track.quality}`;
    dlBtn.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
    dlBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onQuickDownload(track);
    });

    right.append(size, dlBtn);
    row.append(info, right);

    if (selectable) {
      row.addEventListener('click', () => onSelect(track));
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(track);
        }
      });
    }

    container.appendChild(row);
  }

  if (hiddenDashCount > 0) {
    const hint = document.createElement('div');
    hint.className = 'dash-hint';
    hint.textContent = `Đã ẩn ${hiddenDashCount} bản HD tách riêng hình/tiếng — bật Rust Engine (start-engine.bat) để tải kèm âm thanh bằng FFmpeg.`;
    container.appendChild(hint);
  }
}

function updatePrimaryCtaLabel() {
  const track = getSelectedTrack();
  const label = $('btn-download-label');
  if (!track) {
    label.textContent = 'Tải xuống';
    return;
  }
  const modeTag = state.engine.online ? 'Rust Turbo' : 'Trình duyệt';
  label.textContent = `Tải ${track.quality} · ${modeTag}`;
}

/* ==========================================================================
   Download Trigger
   ========================================================================== */

async function triggerDownload(track, sourceMeta) {
  if (!track) return;

  try {
    const res = await sendMsg({
      type: 'DOWNLOAD_TRACK',
      payload: {
        track,
        title: sourceMeta?.title || 'StreamVault Video',
        platform: sourceMeta?.platform || 'generic',
        pageUrl: sourceMeta?.pageUrl || '',
        userAgent: sourceMeta?.userAgent || navigator.userAgent,
        preferRust: true,
        attachSessionCookie: state.attachSessionCookie,
      },
    });

    if (!res?.ok) {
      showToast(res?.error || 'Tải xuống thất bại', 3600);
      return;
    }

    if (res.mode === 'rust') {
      showToast(`Đã gửi vào Rust Turbo (${track.quality})`);
      switchTab('downloads');
      await refreshTasks();
      startTaskPolling();
    } else {
      if (res.dashWarning) {
        showToast('Đang tải luồng hình qua trình duyệt (bật Rust để ghép âm thanh)', 3800);
      } else {
        showToast(`Đang tải ${track.quality} bằng trình duyệt...`);
      }
    }
  } catch (err) {
    showToast(err?.message || 'Lỗi khi bắt đầu tải', 3400);
  }
}

/* ==========================================================================
   Tab 2: Facebook Private 1-Click Auto-Fetch (Rust / Browser Session)
   ========================================================================== */

function renderFbPrivateResult(res, { silent = false } = {}) {
  const notice = $('fb-private-notice');
  const resultsEl = $('fb-private-results');
  state.fbPrivateScan = res;

  if (res.verificationRequired) {
    notice.textContent =
      'Facebook yêu cầu đăng nhập hoặc xác minh bảo mật để xem bài viết này. Hãy đăng nhập / xác minh trực tiếp trên tab Facebook rồi bấm Quét video ngay.';
    notice.classList.remove('hidden');
    return;
  }

  const { playable, hiddenDashCount } = partitionPlayableTracks(res.tracks || []);

  if (playable.length === 0 && hiddenDashCount === 0) {
    notice.textContent =
      'Không thấy luồng video công khai/riêng tư trong link này. Hãy đảm bảo bạn đã đăng nhập tài khoản có quyền xem bài viết đó.';
    notice.classList.remove('hidden');
    return;
  }

  renderTrackList(resultsEl, playable, {
    selectable: false,
    hiddenDashCount,
    onSelect: () => {},
    onQuickDownload: (track) => triggerDownload(track, state.fbPrivateScan),
  });
  resultsEl.classList.remove('hidden');

  if (!silent) {
    const via = res.fetchedVia === 'rust' ? 'Rust Turbo' : 'phiên trình duyệt';
    showToast(`Tìm thấy ${playable.length} luồng có tiếng qua ${via}!`);
  }
}

async function handleFetchFbPrivateUrl(overrideUrl) {
  const input = $('fb-url-input');
  const url = String(overrideUrl ?? input.value).trim();
  const notice = $('fb-private-notice');
  const resultsEl = $('fb-private-results');
  const loadingEl = $('fb-private-loading');
  const fetchBtn = $('btn-fb-fetch-url');

  notice.classList.add('hidden');
  resultsEl.classList.add('hidden');

  if (!/^https?:\/\/([^/]+\.)?(facebook\.com|fb\.watch|fb\.com)\//i.test(url)) {
    notice.textContent = 'Hãy dán link Facebook hợp lệ (ví dụ: https://www.facebook.com/groups/... hoặc bấm "Lấy từ tab này").';
    notice.classList.remove('hidden');
    return;
  }

  input.value = url;
  $('fb-loading-label').textContent = state.engine.online
    ? 'Rust Turbo đang kéo dữ liệu video...'
    : 'Đang đọc trang bằng phiên Facebook của bạn...';
  loadingEl.classList.remove('hidden');
  fetchBtn.disabled = true;

  try {
    const res = await sendMsg({
      type: 'FETCH_FB_PRIVATE_URL',
      url,
      userAgent: navigator.userAgent,
    });
    loadingEl.classList.add('hidden');
    fetchBtn.disabled = false;

    if (!res?.ok) {
      notice.textContent = res?.error || 'Không thể đọc link Facebook này.';
      notice.classList.remove('hidden');
      return;
    }

    renderFbPrivateResult(res);
  } catch (err) {
    loadingEl.classList.add('hidden');
    fetchBtn.disabled = false;
    notice.textContent = err?.message || 'Lỗi khi đọc đường dẫn Facebook.';
    notice.classList.remove('hidden');
  }
}

async function handleParseFbPrivate() {
  const raw = $('fb-source-input').value.trim();
  const notice = $('fb-private-notice');
  const resultsEl = $('fb-private-results');

  notice.classList.add('hidden');
  resultsEl.classList.add('hidden');

  if (raw.length < 40) {
    notice.textContent = 'Hãy dán mã nguồn HTML trang Facebook vào ô dự phòng.';
    notice.classList.remove('hidden');
    return;
  }

  try {
    const res = await sendMsg({
      type: 'PARSE_FB_PRIVATE_SOURCE',
      source: raw,
    });

    if (!res?.ok) {
      notice.textContent = res?.error || 'Không phân tích được mã nguồn.';
      notice.classList.remove('hidden');
      return;
    }

    renderFbPrivateResult(res);
  } catch (err) {
    notice.textContent = err?.message || 'Lỗi phân tích cục bộ.';
    notice.classList.remove('hidden');
  }
}

/* ==========================================================================
   Tab 3: Rust Engine Downloads Queue
   ========================================================================== */

async function refreshTasks() {
  if (!state.engine.online) {
    $('dl-offline-card').classList.remove('hidden');
    $('dl-toolbar').classList.add('hidden');
    $('dl-empty').classList.add('hidden');
    $('dl-list').replaceChildren();
    updateDlBadge(0);
    return;
  }

  $('dl-offline-card').classList.add('hidden');

  try {
    const res = await sendMsg({ type: 'ENGINE_TASKS' });
    const tasks = res?.ok ? res.tasks || [] : [];
    state.tasks = tasks;

    const activeCount = tasks.filter((t) =>
      ['queued', 'downloading', 'muxing'].includes(t.status)
    ).length;
    updateDlBadge(activeCount);

    if (tasks.length === 0) {
      $('dl-toolbar').classList.add('hidden');
      $('dl-empty').classList.remove('hidden');
      $('dl-list').replaceChildren();
      return;
    }

    $('dl-empty').classList.add('hidden');
    $('dl-toolbar').classList.remove('hidden');
    $('dl-summary').textContent = `Hàng đợi Rust (${tasks.length} mục)`;
    renderTaskCards(tasks);
  } catch {
    state.engine.online = false;
    renderEngineStatus();
    $('dl-offline-card').classList.remove('hidden');
  }
}

function updateDlBadge(activeCount) {
  const badge = $('dl-badge');
  if (activeCount > 0) {
    badge.textContent = String(activeCount);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function statusPillInfo(status) {
  switch (status) {
    case 'queued':
      return { text: 'Đang chờ', cls: 'pill-generic' };
    case 'downloading':
      return { text: 'Đang tải', cls: 'pill-facebook' };
    case 'muxing':
      return { text: 'Ghép FFmpeg', cls: 'pill-bilibili' };
    case 'done':
      return { text: 'Hoàn tất', cls: 'pill-success' };
    case 'cancelled':
      return { text: 'Đã hủy', cls: 'pill-warn' };
    case 'error':
      return { text: 'Lỗi', cls: 'pill-youtube' };
    default:
      return { text: status, cls: 'pill-generic' };
  }
}

function renderTaskCards(tasks) {
  const list = $('dl-list');
  list.replaceChildren();

  for (const t of tasks) {
    const card = document.createElement('div');
    card.className = 'dl-card';

    const top = document.createElement('div');
    top.className = 'dl-top';

    const title = document.createElement('span');
    title.className = 'dl-title';
    title.textContent = `${t.title}${t.quality ? ` · ${t.quality}` : ''}`;

    const pillMeta = statusPillInfo(t.status);
    const pill = document.createElement('span');
    pill.className = `plat-pill ${pillMeta.cls}`;
    pill.textContent = pillMeta.text;

    top.append(title, pill);

    const barTrack = document.createElement('div');
    barTrack.className = 'progress-track';
    const barFill = document.createElement('div');
    barFill.className = `progress-fill${
      t.status === 'done' ? ' is-done' : t.status === 'error' ? ' is-error' : ''
    }`;
    barFill.style.width = `${Math.max(0, Math.min(100, Number(t.percent || 0)))}%`;
    barTrack.appendChild(barFill);

    const metaRow = document.createElement('div');
    metaRow.className = 'dl-meta-row tabular';

    const leftMeta = document.createElement('span');
    if (t.status === 'downloading') {
      const sizeStr =
        t.total_bytes > 0
          ? `${formatBytes(t.downloaded_bytes)} / ${formatBytes(t.total_bytes)}`
          : formatBytes(t.downloaded_bytes);
      leftMeta.textContent = `${sizeStr} · ${formatSpeed(t.speed_bps)}`;
    } else if (t.status === 'muxing') {
      leftMeta.textContent = 'Đang ghép hình & âm thanh không giảm chất lượng...';
    } else if (t.status === 'done') {
      leftMeta.textContent = t.file_name || 'Đã lưu vào Downloads\\StreamVault';
    } else {
      leftMeta.textContent = t.platform?.toUpperCase() || '';
    }

    const rightMeta = document.createElement('span');
    if (t.status === 'downloading' && t.eta_secs != null) {
      rightMeta.textContent = `${t.percent.toFixed(0)}% · Còn ${formatEta(t.eta_secs)}`;
    } else {
      rightMeta.textContent = `${Number(t.percent || 0).toFixed(0)}%`;
    }

    metaRow.append(leftMeta, rightMeta);

    card.append(top, barTrack, metaRow);

    if (t.status === 'error' && t.error) {
      const errBox = document.createElement('div');
      errBox.className = 'dl-error-msg';
      errBox.textContent = t.error;
      card.appendChild(errBox);
    }

    const actions = document.createElement('div');
    actions.className = 'dl-actions';
    if (['queued', 'downloading', 'muxing'].includes(t.status)) {
      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'btn-danger-link';
      cancelBtn.type = 'button';
      cancelBtn.textContent = 'Hủy tải';
      cancelBtn.addEventListener('click', async () => {
        await sendMsg({ type: 'ENGINE_CANCEL_TASK', id: t.id });
        await refreshTasks();
      });
      actions.appendChild(cancelBtn);
    } else if (t.status === 'done') {
      const openBtn = document.createElement('button');
      openBtn.className = 'btn-link';
      openBtn.type = 'button';
      openBtn.textContent = 'Mở thư mục chứa file';
      openBtn.addEventListener('click', async () => {
        const res = await sendMsg({ type: 'ENGINE_OPEN_TASK', id: t.id });
        if (!res?.ok) showToast(res?.error || 'Không mở được thư mục');
      });
      actions.appendChild(openBtn);
    }

    if (actions.childElementCount > 0) {
      card.appendChild(actions);
    }

    list.appendChild(card);
  }
}

function startTaskPolling() {
  if (state.pollTimer) return;
  state.pollTimer = setInterval(async () => {
    if (!state.engine.online) return;
    await refreshTasks();
  }, 800);
}

function stopTaskPollingIfIdle() {
  const hasActive = state.tasks.some((t) =>
    ['queued', 'downloading', 'muxing'].includes(t.status)
  );
  if (!hasActive && state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

/* ==========================================================================
   Event Wiring & Bootstrap
   ========================================================================== */

function bindEvents() {
  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('btn-rescan').addEventListener('click', () => {
    switchTab('detect');
    scanActiveTab();
  });

  $('btn-empty-rescan').addEventListener('click', () => scanActiveTab());

  $('btn-goto-fb-private').addEventListener('click', () => switchTab('fb-private'));

  $('btn-engine-status').addEventListener('click', () => {
    $('engine-drawer').classList.toggle('hidden');
  });

  $('btn-close-drawer').addEventListener('click', () => {
    $('engine-drawer').classList.add('hidden');
  });

  $('btn-recheck-engine').addEventListener('click', async () => {
    await refreshEngineHealth();
    showToast(
      state.engine.online
        ? 'Đã kết nối Rust Turbo Engine!'
        : 'Chưa thấy Rust Engine chạy trên 127.0.0.1:47821'
    );
  });

  $('btn-dl-recheck').addEventListener('click', async () => {
    await refreshEngineHealth();
    if (state.engine.online) {
      showToast('Đã kết nối Rust Turbo Engine!');
      startTaskPolling();
    } else {
      showToast('Chưa thấy Rust Engine chạy — hãy mở start-engine.bat');
    }
  });

  $('chk-attach-cookie').addEventListener('change', (e) => {
    state.attachSessionCookie = Boolean(e.target.checked);
    chrome.storage.local.set({ attachSessionCookie: state.attachSessionCookie });
  });

  $('track-filters').addEventListener('click', (e) => {
    const btn = e.target.closest('.f-pill');
    if (!btn) return;
    state.trackFilter = btn.dataset.filter;
    document.querySelectorAll('.f-pill').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
    const visible = getFilteredTracks();
    if (visible.length > 0 && !visible.some((t) => t.id === state.selectedTrackId)) {
      state.selectedTrackId = visible[0].id;
    }
    renderDetectedVideo();
  });

  $('btn-copy-url').addEventListener('click', async () => {
    const track = getSelectedTrack();
    const urlToCopy = track?.videoUrl || track?.pageUrl || state.scan?.pageUrl;
    if (!urlToCopy) {
      showToast('Không có liên kết để sao chép');
      return;
    }
    try {
      await navigator.clipboard.writeText(urlToCopy);
      showToast('Đã copy liên kết video!');
    } catch {
      showToast('Không thể truy cập clipboard');
    }
  });

  $('btn-download-primary').addEventListener('click', () => {
    const track = getSelectedTrack();
    const activeVid = getActiveVideo();
    triggerDownload(track, {
      title: activeVid?.title || state.scan?.title,
      platform: activeVid?.platform || state.scan?.platform,
      pageUrl: state.scan?.pageUrl,
      userAgent: state.scan?.userAgent,
    });
  });

  $('btn-clear-tab-cache').addEventListener('click', async () => {
    await sendMsg({ type: 'CLEAR_TAB_CACHE' });
    showToast('Đã dọn danh sách cũ — đang quét lại video hiện tại...');
    await scanActiveTab();
  });

  // Smooth mouse-wheel horizontal scrolling on the multi-video rail
  $('video-picker-rail').addEventListener(
    'wheel',
    (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        $('video-picker-rail').scrollLeft += e.deltaY;
      }
    },
    { passive: false }
  );

  $('btn-fb-fetch-url').addEventListener('click', () => handleFetchFbPrivateUrl());

  $('fb-url-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleFetchFbPrivateUrl();
    }
  });

  $('btn-fb-use-tab').addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url && /^https?:\/\/([^/]+\.)?(facebook\.com|fb\.watch|fb\.com)\//i.test(tab.url)) {
      await handleFetchFbPrivateUrl(tab.url);
    } else {
      showToast('Tab đang mở không phải trang Facebook');
    }
  });

  $('btn-parse-fb').addEventListener('click', () => handleParseFbPrivate());

  $('btn-clear-fb').addEventListener('click', () => {
    $('fb-source-input').value = '';
    $('fb-private-notice').classList.add('hidden');
    $('fb-private-results').classList.add('hidden');
    $('fb-private-results').replaceChildren();
  });

  $('btn-clear-done').addEventListener('click', async () => {
    await sendMsg({ type: 'ENGINE_CLEAR_TASKS' });
    await refreshTasks();
  });
}

async function init() {
  bindEvents();
  const stored = await chrome.storage.local.get({ attachSessionCookie: true });
  state.attachSessionCookie = Boolean(stored.attachSessionCookie);
  $('chk-attach-cookie').checked = state.attachSessionCookie;

  await Promise.all([refreshEngineHealth(), scanActiveTab()]);
  if (state.engine.online) {
    await refreshTasks();
  }
}

init();
