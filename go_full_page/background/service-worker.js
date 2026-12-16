import {
  CAPTURE_MODES,
  CAPTURE_RATE_LIMIT_MS,
  MAX_CAPTURE_TILES,
  MSG,
  SEAM_OVERLAP_CSS_PX
} from '../lib/constants.js';
import { getSettings, savePendingSession } from '../lib/storage.js';

let lastCaptureTimestamp = 0;
let activeJob = null;
const STALE_JOB_MS = 12000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, ms, label = 'Thao tác quá thời gian chờ') {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms);
    promise.then(
      (val) => { clearTimeout(timer); resolve(val); },
      (err) => { clearTimeout(timer); reject(err); }
    );
  });
}

function isJobStale(job) {
  if (!job) return true;
  return Date.now() - (job.updatedAt || job.startedAt || 0) > STALE_JOB_MS;
}

async function clearActiveJob(tabId = null) {
  const targetTab = tabId || activeJob?.tabId;
  activeJob = null;
  await setBadge('');
  if (targetTab) {
    chrome.tabs.sendMessage(targetTab, { type: MSG.CS_RESTORE }).catch(() => {});
  }
}

// Always reset any stale badge when service worker starts or reloads
setBadge('');

function generateId() {
  return `cap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function isRestrictedUrl(url = '') {
  return (
    !url ||
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('devtools://') ||
    url.startsWith('https://chromewebstore.google.com') ||
    url.startsWith('https://chrome.google.com/webstore')
  );
}

function broadcastStatus(payload) {
  chrome.runtime.sendMessage(payload).catch(() => {});
}

async function setBadge(text, color = '#2563eb') {
  try {
    await chrome.action.setBadgeText({ text });
    if (text) await chrome.action.setBadgeBackgroundColor({ color });
  } catch {
    // ignore
  }
}

async function captureVisibleSafe(windowId) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const now = Date.now();
    const waitMs = Math.max(0, CAPTURE_RATE_LIMIT_MS - (now - lastCaptureTimestamp));
    if (waitMs > 0) await sleep(waitMs);

    try {
      lastCaptureTimestamp = Date.now();
      return await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    } catch (err) {
      const msg = String(err?.message || err);
      if (msg.includes('MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND') && attempt < 3) {
        await sleep(650 + attempt * 350);
        continue;
      }
      throw err;
    }
  }
  throw new Error('Vượt giới hạn tốc độ chụp của trình duyệt. Vui lòng thử lại.');
}

async function ensureContentScript(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: MSG.CS_PING });
    if (res && res.ok) return;
  } catch {
    // Not injected yet
  }

  await chrome.scripting.insertCSS({
    target: { tabId },
    files: ['content/overlay.css']
  });
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content/capture-engine.js']
  });
}

async function maybeRunDelayCountdown(tabId, delaySec) {
  const secs = Number(delaySec) || 0;
  if (secs <= 0) return true;
  await ensureContentScript(tabId);
  await setBadge(`${secs}s`, '#0284c7');
  const res = await chrome.tabs.sendMessage(tabId, {
    type: MSG.CS_COUNTDOWN,
    seconds: secs
  });
  await setBadge('');
  return Boolean(res && res.ok);
}

async function openEditorTab(sessionId, quickAction = 'edit') {
  const url = chrome.runtime.getURL(
    `editor/editor.html?id=${encodeURIComponent(sessionId)}&action=${encodeURIComponent(quickAction)}`
  );
  await chrome.tabs.create({ url });
}

async function openHistoryTab() {
  const url = chrome.runtime.getURL('editor/editor.html?view=history');
  await chrome.tabs.create({ url });
}

async function runVisibleCapture(tab, { quickAction = 'edit', delaySec = 0 } = {}) {
  if (isRestrictedUrl(tab.url)) {
    throw new Error('Trình duyệt không cho phép chụp trang hệ thống hoặc Chrome Web Store.');
  }

  if (delaySec > 0) {
    const ok = await maybeRunDelayCountdown(tab.id, delaySec);
    if (!ok) return;
  }

  const job = {
    id: generateId(),
    tabId: tab.id,
    mode: CAPTURE_MODES.VISIBLE,
    cancelled: false,
    startedAt: Date.now(),
    updatedAt: Date.now(),
    progress: 35,
    statusText: 'Đang chụp màn hình...'
  };
  activeJob = job;
  await setBadge('...');
  broadcastStatus({ type: MSG.CAPTURE_PROGRESS, ...job });

  try {
    let devMeta = { viewportW: tab.width || 1280, viewportH: tab.height || 720, dpr: 1 };
    let piiRects = [];
    try {
      await ensureContentScript(tab.id);
      const metaRes = await withTimeout(
        chrome.tabs.sendMessage(tab.id, { type: MSG.CS_COLLECT_META }),
        2000,
        'Hết giờ đọc metadata'
      );
      if (metaRes && metaRes.ok) {
        devMeta = metaRes.devMeta || devMeta;
        piiRects = metaRes.piiRects || [];
      }
    } catch {
      // fallback to tab dimensions
    }

    if (job.cancelled || activeJob !== job) return;
    job.updatedAt = Date.now();
    job.progress = 65;
    broadcastStatus({ type: MSG.CAPTURE_PROGRESS, ...job });

    const dataUrl = await withTimeout(
      captureVisibleSafe(tab.windowId),
      8000,
      'Trình duyệt không phản hồi khi chụp màn hình.'
    );
    await chrome.tabs.sendMessage(tab.id, { type: MSG.CS_RESTORE }).catch(() => {});

    if (job.cancelled || activeJob !== job) return;

    const sessionId = generateId();
    await savePendingSession({
      id: sessionId,
      url: tab.url,
      title: tab.title || 'Capture',
      mode: CAPTURE_MODES.VISIBLE,
      createdAt: Date.now(),
      totalWidth: devMeta.viewportW,
      totalHeight: devMeta.viewportH,
      devicePixelRatio: devMeta.dpr || 1,
      devMeta,
      piiRects,
      tiles: [
        {
          dataUrl,
          destX: 0,
          destY: 0,
          cropX: 0,
          cropY: 0,
          cropW: devMeta.viewportW,
          cropH: devMeta.viewportH,
          viewportW: devMeta.viewportW,
          viewportH: devMeta.viewportH,
          overlapPx: 0
        }
      ]
    });

    if (activeJob === job) activeJob = null;
    await setBadge('');
    broadcastStatus({ type: MSG.CAPTURE_DONE, sessionId });
    await openEditorTab(sessionId, quickAction);
  } finally {
    if (activeJob === job) {
      activeJob = null;
      await setBadge('');
    }
  }
}

async function tryFinishQuickActionInPage(tabId, action, session) {
  if (action !== 'copy' && action !== 'download') return false;
  try {
    const res = await withTimeout(
      chrome.tabs.sendMessage(tabId, {
        type: MSG.CS_FINISH_QUICK_ACTION,
        payload: {
          action,
          totalWidth: session.totalWidth,
          totalHeight: session.totalHeight,
          devicePixelRatio: session.devicePixelRatio,
          tiles: session.tiles,
          title: session.title
        }
      }),
      8000,
      'Quick action timeout'
    );
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}

async function runRegionCapture(tab, rect, { quickAction = 'edit', piiRects = [], devMeta = null } = {}) {
  const job = {
    id: generateId(),
    tabId: tab.id,
    mode: CAPTURE_MODES.REGION,
    cancelled: false,
    startedAt: Date.now(),
    updatedAt: Date.now(),
    progress: 50,
    statusText: 'Đang chụp vùng chọn...'
  };
  activeJob = job;
  await setBadge('...');

  try {
    const dataUrl = await withTimeout(
      captureVisibleSafe(tab.windowId),
      8000,
      'Trình duyệt không phản hồi khi chụp vùng chọn.'
    );
    if (job.cancelled || activeJob !== job) return;

    const sessionId = generateId();
    const session = {
      id: sessionId,
      url: tab.url,
      title: tab.title || 'Region Capture',
      mode: CAPTURE_MODES.REGION,
      createdAt: Date.now(),
      totalWidth: rect.width,
      totalHeight: rect.height,
      devicePixelRatio: rect.devicePixelRatio || 1,
      devMeta: devMeta || { viewportW: rect.viewportW, viewportH: rect.viewportH, dpr: rect.devicePixelRatio || 1 },
      piiRects,
      tiles: [
        {
          dataUrl,
          destX: 0,
          destY: 0,
          cropX: rect.x,
          cropY: rect.y,
          cropW: rect.width,
          cropH: rect.height,
          viewportW: rect.viewportW,
          viewportH: rect.viewportH,
          overlapPx: 0
        }
      ]
    };

    if (quickAction === 'copy' || quickAction === 'download') {
      const handled = await tryFinishQuickActionInPage(tab.id, quickAction, session);
      if (handled) {
        if (activeJob === job) activeJob = null;
        await setBadge('');
        broadcastStatus({ type: MSG.CAPTURE_DONE, sessionId });
        return;
      }
    }

    await savePendingSession(session);
    if (activeJob === job) activeJob = null;
    await setBadge('');
    broadcastStatus({ type: MSG.CAPTURE_DONE, sessionId });
    await openEditorTab(sessionId, quickAction);
  } finally {
    if (activeJob === job) {
      activeJob = null;
      await setBadge('');
    }
  }
}

async function runScrollingCapture(
  tab,
  targetType = 'page',
  mode = CAPTURE_MODES.FULL_PAGE,
  delaySec = 0,
  quickActionOverride = null
) {
  if (isRestrictedUrl(tab.url)) {
    throw new Error('Chrome không cho phép chụp cuộn trên trang hệ thống hoặc Chrome Web Store.');
  }

  const settings = await getSettings();
  await ensureContentScript(tab.id);

  if (delaySec > 0) {
    const ok = await maybeRunDelayCountdown(tab.id, delaySec);
    if (!ok) return;
  }

  const job = {
    id: generateId(),
    tabId: tab.id,
    mode,
    cancelled: false,
    startedAt: Date.now(),
    updatedAt: Date.now(),
    progress: 2,
    currentStep: 0,
    totalSteps: 1,
    statusText: 'Đang phân tích trang...'
  };
  activeJob = job;
  await setBadge('0%');
  broadcastStatus({ type: MSG.CAPTURE_PROGRESS, ...job });

  try {
    const plan = await withTimeout(
      chrome.tabs.sendMessage(tab.id, {
        type: MSG.CS_PREPARE_FULL,
        options: {
          targetType,
          hideStickyElements: settings.hideStickyElements,
          autoDetectScrollContainer: settings.autoDetectScrollContainer,
          waitLazyImages: settings.waitLazyImages,
          smartSeamAlign: settings.smartSeamAlign,
          overlapCssPx: SEAM_OVERLAP_CSS_PX,
          maxTiles: MAX_CAPTURE_TILES
        }
      }),
      8000,
      'Không nhận được phản hồi phân tích từ trang web.'
    );

    if (!plan || !plan.ok || !plan.steps || plan.steps.length === 0) {
      throw new Error(plan?.error || 'Không thể lập kế hoạch cuộn trang.');
    }

    const totalSteps = plan.steps.length;
    job.totalSteps = totalSteps;
    const tiles = [];

    for (let i = 0; i < totalSteps; i++) {
      if (job.cancelled || activeJob !== job) throw new Error('__CANCELLED__');

      const step = plan.steps[i];
      const pct = Math.min(95, Math.round(((i + 0.3) / totalSteps) * 100));
      job.currentStep = i + 1;
      job.progress = pct;
      job.updatedAt = Date.now();
      job.statusText = `Khung ${i + 1}/${totalSteps}...`;
      await setBadge(`${pct}%`);
      broadcastStatus({ type: MSG.CAPTURE_PROGRESS, ...job });

      await withTimeout(
        chrome.tabs.sendMessage(tab.id, {
          type: MSG.CS_SCROLL_TO,
          step: {
            scrollX: step.scrollX,
            scrollY: step.scrollY,
            isFirstTile: i === 0,
            isLastTile: i === totalSteps - 1,
            scrollDelayMs: settings.scrollDelayMs
          }
        }),
        6000,
        'Trang phản hồi chậm khi cuộn.'
      );

      if (job.cancelled || activeJob !== job) throw new Error('__CANCELLED__');

      const dataUrl = await withTimeout(
        captureVisibleSafe(tab.windowId),
        8000,
        'Trình duyệt không phản hồi khi chụp khung.'
      );
      tiles.push({
        dataUrl,
        destX: step.destX,
        destY: step.destY,
        cropX: step.cropX,
        cropY: step.cropY,
        cropW: step.cropW,
        cropH: step.cropH,
        viewportW: step.viewportW,
        viewportH: step.viewportH,
        overlapPx: step.overlapPx || 0
      });
    }

    await chrome.tabs.sendMessage(tab.id, { type: MSG.CS_RESTORE }).catch(() => {});

    job.progress = 98;
    job.updatedAt = Date.now();
    job.statusText = 'Đang mở trình chỉnh sửa...';
    await setBadge('99%');
    broadcastStatus({ type: MSG.CAPTURE_PROGRESS, ...job });

    const sessionId = generateId();
    const session = {
      id: sessionId,
      url: tab.url,
      title: tab.title || 'Full Page Capture',
      mode: plan.capturedType === 'container' ? CAPTURE_MODES.SCROLL_CONTAINER : mode,
      createdAt: Date.now(),
      totalWidth: plan.totalWidth,
      totalHeight: plan.totalHeight,
      devicePixelRatio: plan.devicePixelRatio || 1,
      devMeta: plan.devMeta || null,
      piiRects: plan.piiRects || [],
      tiles
    };

    const quickAction = quickActionOverride
      || (settings.autoDownloadAfterCapture
        ? 'download'
        : settings.autoCopyAfterCapture
          ? 'copy'
          : 'edit');

    if (quickActionOverride === 'copy' || quickActionOverride === 'download') {
      const handled = await tryFinishQuickActionInPage(tab.id, quickActionOverride, session);
      if (handled) {
        activeJob = null;
        await setBadge('');
        broadcastStatus({ type: MSG.CAPTURE_DONE, sessionId });
        return;
      }
    }

    await savePendingSession(session);
    activeJob = null;
    await setBadge('');
    broadcastStatus({ type: MSG.CAPTURE_DONE, sessionId });
    await openEditorTab(sessionId, quickAction);
  } catch (err) {
    await chrome.tabs.sendMessage(tab.id, { type: MSG.CS_RESTORE }).catch(() => {});
    activeJob = null;
    await setBadge('');

    if (err?.message === '__CANCELLED__') {
      broadcastStatus({ type: MSG.CAPTURE_ERROR, cancelled: true, error: 'Đã hủy chụp.' });
      return;
    }
    throw err;
  }
}

async function launchInteractivePicker(tab, mode) {
  if (isRestrictedUrl(tab.url)) {
    throw new Error('Không thể dùng công cụ chọn trên trang hệ thống hoặc Chrome Web Store.');
  }
  await ensureContentScript(tab.id);
  const typeMap = {
    [CAPTURE_MODES.REGION]: MSG.CS_START_REGION_PICKER,
    [CAPTURE_MODES.ELEMENT]: MSG.CS_START_ELEMENT_PICKER,
    [CAPTURE_MODES.SCROLL_CONTAINER]: MSG.CS_START_SCROLL_PICKER,
    [CAPTURE_MODES.ZAP_CLEAN]: MSG.CS_START_ZAP_MODE
  };
  await chrome.tabs.sendMessage(tab.id, { type: typeMap[mode] });
}

async function getActiveTab() {
  const [curTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (curTab) return curTab;
  const [lastTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return lastTab;
}

async function startCaptureByMode(mode, { tabOverride = null, delaySec = 0 } = {}) {
  if (activeJob && isJobStale(activeJob)) {
    await clearActiveJob();
  }
  if (activeJob) {
    throw new Error('Đang có phiên chụp chạy. Đợi xong hoặc bấm Hủy.');
  }
  const tab = tabOverride || (await getActiveTab());
  if (!tab || !tab.id) throw new Error('Không tìm thấy tab đang mở.');

  if (mode === CAPTURE_MODES.VISIBLE) {
    await runVisibleCapture(tab, { delaySec });
  } else if (mode === CAPTURE_MODES.FULL_PAGE) {
    await runScrollingCapture(tab, 'page', CAPTURE_MODES.FULL_PAGE, delaySec);
  } else if (
    mode === CAPTURE_MODES.REGION ||
    mode === CAPTURE_MODES.ELEMENT ||
    mode === CAPTURE_MODES.SCROLL_CONTAINER ||
    mode === CAPTURE_MODES.ZAP_CLEAN
  ) {
    await launchInteractivePicker(tab, mode);
  } else {
    throw new Error(`Chế độ chụp không hợp lệ: ${mode}`);
  }
}

// ============================================================================
// CONTEXT MENUS & KEYBOARD COMMANDS
// ============================================================================

function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'gfp-root', title: 'GoFullPage Pro', contexts: ['page', 'selection', 'image'] });
    chrome.contextMenus.create({ id: 'gfp-full', parentId: 'gfp-root', title: 'Chụp toàn trang', contexts: ['page', 'selection', 'image'] });
    chrome.contextMenus.create({ id: 'gfp-visible', parentId: 'gfp-root', title: 'Chụp màn hình', contexts: ['page', 'selection', 'image'] });
    chrome.contextMenus.create({ id: 'gfp-region', parentId: 'gfp-root', title: 'Kéo chọn vùng', contexts: ['page', 'selection', 'image'] });
    chrome.contextMenus.create({ id: 'gfp-element', parentId: 'gfp-root', title: 'Chọn phần tử DOM', contexts: ['page', 'selection', 'image'] });
    chrome.contextMenus.create({ id: 'gfp-scroll', parentId: 'gfp-root', title: 'Khung cuộn SPA', contexts: ['page', 'selection', 'image'] });
    chrome.contextMenus.create({ id: 'gfp-zap', parentId: 'gfp-root', title: 'Dọn rác (Zap) rồi chụp', contexts: ['page', 'selection', 'image'] });
  });
}

chrome.runtime.onInstalled.addListener(() => setupContextMenus());

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const map = {
    'gfp-full': CAPTURE_MODES.FULL_PAGE,
    'gfp-visible': CAPTURE_MODES.VISIBLE,
    'gfp-region': CAPTURE_MODES.REGION,
    'gfp-element': CAPTURE_MODES.ELEMENT,
    'gfp-scroll': CAPTURE_MODES.SCROLL_CONTAINER,
    'gfp-zap': CAPTURE_MODES.ZAP_CLEAN
  };
  const mode = map[info.menuItemId];
  if (mode) startCaptureByMode(mode, { tabOverride: tab }).catch(console.error);
});

chrome.commands.onCommand.addListener((command) => {
  const map = {
    'capture-full-page': CAPTURE_MODES.FULL_PAGE,
    'capture-visible': CAPTURE_MODES.VISIBLE,
    'capture-region': CAPTURE_MODES.REGION,
    'capture-element': CAPTURE_MODES.ELEMENT
  };
  const mode = map[command];
  if (mode) startCaptureByMode(mode).catch(console.error);
});

// ============================================================================
// RUNTIME MESSAGES
// ============================================================================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return;

  if (message.type === MSG.GET_STATUS) {
    if (activeJob && isJobStale(activeJob)) {
      clearActiveJob().then(() => sendResponse({ activeJob: null }));
      return true;
    }
    sendResponse({ activeJob });
    return;
  }

  if (message.type === MSG.CANCEL_CAPTURE || message.type === MSG.CS_USER_CANCEL) {
    const tabId = activeJob?.tabId;
    if (activeJob) activeJob.cancelled = true;
    clearActiveJob(tabId).then(() => {
      broadcastStatus({ type: MSG.CAPTURE_ERROR, cancelled: true, error: 'Đã hủy chụp.' });
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message.type === MSG.OPEN_HISTORY) {
    openHistoryTab().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === MSG.OPEN_OPTIONS) {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return;
  }

  if (message.type === MSG.START_CAPTURE) {
    startCaptureByMode(message.mode, { delaySec: Number(message.delaySec) || 0 })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => {
        broadcastStatus({ type: MSG.CAPTURE_ERROR, error: err.message || 'Lỗi chụp màn hình.' });
        sendResponse({ ok: false, error: err.message || 'Lỗi chụp màn hình.' });
      });
    return true;
  }

  if (message.type === MSG.CS_PICKER_RESULT) {
    const tab = sender.tab;
    if (!tab) return;
    if (message.pickerMode === 'region') {
      runRegionCapture(tab, message.rect, {
        quickAction: message.quickAction || 'edit',
        piiRects: message.piiRects || [],
        devMeta: message.devMeta || null
      }).catch(console.error);
    } else if (message.pickerMode === 'element') {
      runScrollingCapture(
        tab,
        'element',
        CAPTURE_MODES.ELEMENT,
        0,
        message.quickAction || 'edit'
      ).catch(console.error);
    } else if (message.pickerMode === 'scroll_container') {
      runScrollingCapture(tab, 'container', CAPTURE_MODES.SCROLL_CONTAINER).catch(console.error);
    } else if (message.pickerMode === 'zap_done') {
      if (message.captureMode === 'visible') {
        runVisibleCapture(tab).catch(console.error);
      } else {
        runScrollingCapture(tab, 'page', CAPTURE_MODES.FULL_PAGE).catch(console.error);
      }
    }
    sendResponse({ ok: true });
    return;
  }
});
