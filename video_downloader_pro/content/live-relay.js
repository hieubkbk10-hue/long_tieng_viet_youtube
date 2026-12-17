/**
 * Isolated-world relay that forwards live scroll video count to service worker
 * so the extension toolbar icon badge updates automatically while scrolling.
 */
(() => {
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__streamvault !== 'LIVE_COUNT') return;
    const count = Number(data.count || 0);
    if (count > 0) {
      chrome.runtime.sendMessage({ type: 'LIVE_VIDEO_COUNT', count }).catch(() => {});
    }
  });
})();
