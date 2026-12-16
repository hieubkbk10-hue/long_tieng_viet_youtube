(() => {
  // Only execute inside sub-frames hosted by Responsive Studio
  if (window === window.top) return;
  if (window.__rpSyncBridgeInstalled) return;
  window.__rpSyncBridgeInstalled = true;

  const SOURCE = 'rp-sync-bridge';
  let lastRemoteScrollAt = 0;
  let lastRemoteClickAt = 0;
  let rafPending = false;

  function getFrameId() {
    return window.name || 'rp-frame-unknown';
  }

  function computeScrollRatios() {
    const doc = document.documentElement;
    const body = document.body;
    const scrollH = Math.max(doc?.scrollHeight || 0, body?.scrollHeight || 0);
    const scrollW = Math.max(doc?.scrollWidth || 0, body?.scrollWidth || 0);
    const maxY = Math.max(0, scrollH - window.innerHeight);
    const maxX = Math.max(0, scrollW - window.innerWidth);
    const ratioY = maxY > 0 ? Math.min(1, Math.max(0, window.scrollY / maxY)) : 0;
    const ratioX = maxX > 0 ? Math.min(1, Math.max(0, window.scrollX / maxX)) : 0;
    return { ratioY, ratioX, maxY, maxX };
  }

  function buildElementSelector(target) {
    if (!target || target.nodeType !== 1) return '';
    if (target.id) {
      return `#${CSS.escape(target.id)}`;
    }
    const segments = [];
    let node = target;
    let depth = 0;
    while (node && node.nodeType === 1 && depth < 6) {
      const tag = node.tagName.toLowerCase();
      if (tag === 'html' || tag === 'body') {
        segments.unshift(tag);
        break;
      }
      if (node.id) {
        segments.unshift(`#${CSS.escape(node.id)}`);
        break;
      }
      let index = 1;
      let sibling = node.previousElementSibling;
      while (sibling) {
        if (sibling.tagName === node.tagName) index += 1;
        sibling = sibling.previousElementSibling;
      }
      segments.unshift(`${tag}:nth-of-type(${index})`);
      node = node.parentElement;
      depth += 1;
    }
    return segments.join(' > ');
  }

  window.addEventListener(
    'scroll',
    () => {
      if (Date.now() - lastRemoteScrollAt < 120) return;
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        const { ratioY, ratioX } = computeScrollRatios();
        window.parent.postMessage(
          {
            source: SOURCE,
            type: 'SCROLL',
            frameId: getFrameId(),
            ratioY,
            ratioX
          },
          '*'
        );
      });
    },
    { passive: true }
  );

  document.addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted || Date.now() - lastRemoteClickAt < 180) return;
      const clickable = e.target.closest('a, button, [role="button"], input[type="submit"], label') || e.target;
      const href = clickable?.tagName === 'A' ? clickable.getAttribute('href') : null;
      const selector = buildElementSelector(clickable);
      if (!selector && !href) return;

      window.parent.postMessage(
        {
          source: SOURCE,
          type: 'CLICK',
          frameId: getFrameId(),
          selector,
          href
        },
        '*'
      );
    },
    true
  );

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || msg.source !== SOURCE) return;
    if (msg.frameId === getFrameId()) return;

    if (msg.type === 'APPLY_SCROLL') {
      const { maxY, maxX } = computeScrollRatios();
      lastRemoteScrollAt = Date.now();
      window.scrollTo({
        top: Math.round(msg.ratioY * maxY),
        left: Math.round(msg.ratioX * maxX),
        behavior: 'auto'
      });
    } else if (msg.type === 'APPLY_CLICK') {
      lastRemoteClickAt = Date.now();
      let target = null;
      if (msg.href) {
        target = document.querySelector(`a[href="${CSS.escape(msg.href)}"]`);
      }
      if (!target && msg.selector) {
        try {
          target = document.querySelector(msg.selector);
        } catch {
          target = null;
        }
      }
      if (target && typeof target.click === 'function') {
        target.click();
      }
    }
  });
})();
