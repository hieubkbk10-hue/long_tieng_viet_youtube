/**
 * Quick Form Filler Pro — Background Service Worker (Manifest V3)
 * Handles keyboard shortcut (Alt+Shift+F), right-click context menu & script injection.
 */

const MENU_FILL_FIELD = 'qff-fill-single-field';
const MENU_FILL_ALL = 'qff-fill-all-form';

function isRestrictedUrl(url = '') {
  return (
    !url ||
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('https://chrome.google.com/webstore')
  );
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

async function getStoredLocale() {
  const { locale = 'vi' } = await chrome.storage.local.get(['locale']);
  return locale === 'en' ? 'en' : 'vi';
}

async function ensureFillerInjected(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'QFF_PING' });
    return true;
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content/filler.js']
    });
    return true;
  }
}

async function sendToActiveTab(message) {
  const tab = await getActiveTab();
  if (!tab || !tab.id || isRestrictedUrl(tab.url)) {
    return { ok: false, restricted: true, error: 'Không thể điền form trên trang hệ thống này.' };
  }
  await ensureFillerInjected(tab.id);
  return chrome.tabs.sendMessage(tab.id, message);
}

function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_FILL_FIELD,
      title: 'Điền nhanh trường này (Quick Form Filler)',
      contexts: ['editable']
    });
    chrome.contextMenus.create({
      id: MENU_FILL_ALL,
      title: 'Điền toàn bộ Form (Alt+Shift+F)',
      contexts: ['page', 'editable']
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  setupContextMenus();
});

chrome.runtime.onStartup.addListener(() => {
  setupContextMenus();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab || !tab.id || isRestrictedUrl(tab.url)) return;
  const locale = await getStoredLocale();
  await ensureFillerInjected(tab.id);

  if (info.menuItemId === MENU_FILL_FIELD) {
    await chrome.tabs.sendMessage(tab.id, { type: 'QFF_FILL_SINGLE', locale });
    return;
  }
  if (info.menuItemId === MENU_FILL_ALL) {
    await chrome.tabs.sendMessage(tab.id, {
      type: 'QFF_FILL_FORM',
      locale,
      includeOptional: true,
      submitAfter: false
    });
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'fill-form') return;
  const locale = await getStoredLocale();
  await sendToActiveTab({
    type: 'QFF_FILL_FORM',
    locale,
    includeOptional: true,
    submitAfter: false
  });
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type || !msg.type.startsWith('BG_')) return;

  (async () => {
    try {
      const forwardedType = msg.type.replace(/^BG_/, 'QFF_');
      const res = await sendToActiveTab({ ...msg, type: forwardedType });
      sendResponse(res);
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || 'Lỗi kết nối với trang hiện tại.' });
    }
  })();

  return true;
});
