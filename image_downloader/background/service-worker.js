import { DEFAULT_PREFS, MSG } from '../lib/constants.js';
import { buildMediaFilename, extractDomain } from '../lib/converter.js';
import { upgradeToHdUrl } from '../lib/url-upgrader.js';

function isRestrictedUrl(url = '') {
  return (
    !url ||
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('devtools://') ||
    url.startsWith('https://chromewebstore.google.com')
  );
}

async function getPrefs() {
  const data = await chrome.storage.local.get('ivd_prefs');
  return { ...DEFAULT_PREFS, ...(data.ivd_prefs || {}) };
}

async function getActiveTab() {
  const [cur] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (cur) return cur;
  const [last] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return last;
}

async function ensureScannerInjected(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: MSG.CS_PING });
    if (res && res.ok) return;
  } catch {
    // Inject now
  }
  await chrome.scripting.insertCSS({ target: { tabId }, files: ['content/picker.css'] });
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content/media-scanner.js'] });
}

async function scanTab(tabOverride = null, deepScroll = false) {
  const tab = tabOverride || (await getActiveTab());
  if (!tab || !tab.id) throw new Error('Không tìm thấy tab đang mở.');
  if (isRestrictedUrl(tab.url)) {
    throw new Error('Trình duyệt không cho phép quét trang hệ thống hoặc Chrome Web Store.');
  }

  await ensureScannerInjected(tab.id);
  const res = await chrome.tabs.sendMessage(tab.id, {
    type: deepScroll ? MSG.CS_DEEP_SCROLL_SCAN : MSG.CS_SCAN_MEDIA
  });

  if (!res || !res.ok) {
    throw new Error(res?.error || 'Không thể quét media trên trang này.');
  }

  const scanPayload = { ...res, tabId: tab.id };
  await chrome.storage.local.set({ ivd_last_scan: scanPayload });
  return scanPayload;
}

async function downloadSingleUrl(item, { pageUrl = '', index = 0, subfolderByDomain = true } = {}) {
  const url = item.downloadUrl || item.url;
  if (!url || url.startsWith('blob:')) {
    throw new Error('Video dạng blob stream không hỗ trợ tải trực tiếp.');
  }

  const baseName = buildMediaFilename(item, index, 'original');
  const folder = subfolderByDomain ? `MediaGrab/${extractDomain(pageUrl)}/` : '';

  try {
    return await chrome.downloads.download({
      url,
      filename: `${folder}${baseName}`,
      conflictAction: 'uniquify',
      saveAs: false
    });
  } catch (err) {
    // Fallback to originalUrl if upgraded HD URL failed
    if (item.originalUrl && item.originalUrl !== url) {
      return await chrome.downloads.download({
        url: item.originalUrl,
        filename: `${folder}${baseName}`,
        conflictAction: 'uniquify',
        saveAs: false
      });
    }
    throw err;
  }
}

async function openGalleryTab(tabOverride = null) {
  try {
    await scanTab(tabOverride, false);
  } catch {
    // Still open gallery if last scan exists
  }
  const url = chrome.runtime.getURL('gallery/gallery.html');
  await chrome.tabs.create({ url });
}

async function startPickerOnTab(tabOverride = null) {
  const tab = tabOverride || (await getActiveTab());
  if (!tab || !tab.id || isRestrictedUrl(tab.url)) {
    throw new Error('Không thể bật công cụ chọn trên trang hệ thống.');
  }
  await ensureScannerInjected(tab.id);
  await chrome.tabs.sendMessage(tab.id, { type: MSG.CS_START_PICKER });
}

// ============================================================================
// CONTEXT MENUS & COMMANDS
// ============================================================================

function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'ivd-root',
      title: 'Image & Video Downloader Pro',
      contexts: ['page', 'image', 'video']
    });
    chrome.contextMenus.create({
      id: 'ivd-download-target',
      parentId: 'ivd-root',
      title: 'Tải Ảnh / Video này (Tự nâng cấp HD)',
      contexts: ['image', 'video']
    });
    chrome.contextMenus.create({
      id: 'ivd-open-gallery',
      parentId: 'ivd-root',
      title: 'Mở Gallery quét toàn trang',
      contexts: ['page', 'image', 'video']
    });
    chrome.contextMenus.create({
      id: 'ivd-pick-media',
      parentId: 'ivd-root',
      title: 'Chọn trực tiếp Ảnh/Video trên trang',
      contexts: ['page', 'image', 'video']
    });
  });
}

chrome.runtime.onInstalled.addListener(() => setupContextMenus());

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'ivd-download-target' && info.srcUrl) {
    const prefs = await getPrefs();
    const isVideo = info.mediaType === 'video';
    const hd = !isVideo && prefs.upgradeHdUrl ? upgradeToHdUrl(info.srcUrl) : { url: info.srcUrl, upgraded: false };
    downloadSingleUrl(
      { kind: isVideo ? 'video' : 'image', url: info.srcUrl, originalUrl: info.srcUrl, downloadUrl: hd.url },
      { pageUrl: tab?.url || '', subfolderByDomain: prefs.subfolderByDomain }
    ).catch(console.error);
  } else if (info.menuItemId === 'ivd-open-gallery') {
    openGalleryTab(tab).catch(console.error);
  } else if (info.menuItemId === 'ivd-pick-media') {
    startPickerOnTab(tab).catch(console.error);
  }
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'open-gallery') openGalleryTab().catch(console.error);
  else if (command === 'pick-media') startPickerOnTab().catch(console.error);
});

// ============================================================================
// RUNTIME MESSAGES
// ============================================================================

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return;

  if (message.type === MSG.SCAN_ACTIVE_TAB) {
    scanTab(null, false)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.DEEP_SCAN_TAB) {
    scanTab(null, true)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.START_PICKER) {
    startPickerOnTab()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.OPEN_GALLERY) {
    openGalleryTab()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.GET_LAST_SCAN) {
    chrome.storage.local.get('ivd_last_scan').then((d) => sendResponse(d.ivd_last_scan || null));
    return true;
  }

  if (message.type === MSG.DOWNLOAD_ITEM) {
    getPrefs()
      .then((prefs) =>
        downloadSingleUrl(message.item, {
          pageUrl: message.pageUrl || '',
          index: message.index || 0,
          subfolderByDomain: prefs.subfolderByDomain
        })
      )
      .then((downloadId) => sendResponse({ ok: true, downloadId }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === MSG.DOWNLOAD_BATCH) {
    (async () => {
      const prefs = await getPrefs();
      let done = 0;
      let failed = 0;
      const list = message.items || [];
      for (let i = 0; i < list.length; i++) {
        try {
          await downloadSingleUrl(list[i], {
            pageUrl: message.pageUrl || '',
            index: i,
            subfolderByDomain: prefs.subfolderByDomain
          });
          done++;
        } catch {
          failed++;
        }
      }
      sendResponse({ ok: true, done, failed });
    })();
    return true;
  }

  if (message.type === MSG.CS_PICKED_MEDIA && message.item) {
    getPrefs().then((prefs) => {
      const item = message.item;
      const hd = item.kind === 'image' && prefs.upgradeHdUrl ? upgradeToHdUrl(item.url) : { url: item.url };
      downloadSingleUrl(
        { ...item, originalUrl: item.url, downloadUrl: hd.url },
        { pageUrl: message.pageUrl || '', subfolderByDomain: prefs.subfolderByDomain }
      ).catch(console.error);
    });
    sendResponse({ ok: true });
    return;
  }
});
