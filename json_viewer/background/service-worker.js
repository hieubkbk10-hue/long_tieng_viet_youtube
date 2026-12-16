const PENDING_STUDIO_KEY = 'jv_pending_studio_v1';

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (message?.type === 'OPEN_STUDIO') {
      const mode = message.mode || 'tree';
      if (typeof message.rawJson === 'string' && message.rawJson.trim()) {
        await chrome.storage.local.set({
          [PENDING_STUDIO_KEY]: {
            rawJson: message.rawJson,
            mode,
            sourceUrl: message.sourceUrl || '',
            savedAt: Date.now()
          }
        });
      } else {
        await chrome.storage.local.set({
          [PENDING_STUDIO_KEY]: {
            rawJson: '',
            mode,
            sourceUrl: '',
            savedAt: Date.now()
          }
        });
      }

      const studioUrl = chrome.runtime.getURL(`studio/studio.html#${mode}`);
      await chrome.tabs.create({ url: studioUrl });
      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false, error: 'Lệnh không hỗ trợ.' });
  })().catch((err) => {
    sendResponse({ ok: false, error: err?.message || 'Không thể mở JSON Studio.' });
  });

  return true;
});
