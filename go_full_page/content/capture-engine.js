(() => {
  if (window.__GFP_ENGINE_LOADED__) return;
  window.__GFP_ENGINE_LOADED__ = true;

  const MSG = {
    CS_PING: 'GFP_CS_PING',
    CS_PREPARE_FULL: 'GFP_CS_PREPARE_FULL',
    CS_SCROLL_TO: 'GFP_CS_SCROLL_TO',
    CS_RESTORE: 'GFP_CS_RESTORE',
    CS_COUNTDOWN: 'GFP_CS_COUNTDOWN',
    CS_COLLECT_META: 'GFP_CS_COLLECT_META',
    CS_START_REGION_PICKER: 'GFP_CS_START_REGION_PICKER',
    CS_START_ELEMENT_PICKER: 'GFP_CS_START_ELEMENT_PICKER',
    CS_START_SCROLL_PICKER: 'GFP_CS_START_SCROLL_PICKER',
    CS_START_ZAP_MODE: 'GFP_CS_START_ZAP_MODE',
    CS_PICKER_RESULT: 'GFP_CS_PICKER_RESULT',
    CS_PICKER_CANCEL: 'GFP_CS_PICKER_CANCEL',
    CS_FINISH_QUICK_ACTION: 'GFP_CS_FINISH_QUICK_ACTION',
    CS_USER_CANCEL: 'GFP_CS_USER_CANCEL'
  };

  const PII_REGEXES = [
    { kind: 'email', regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
    { kind: 'phone', regex: /(?:\+84|0)(?:3|5|7|8|9)\d{8}\b|\+\d{1,3}[\s.-]?\(?\d{2,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4}\b/g },
    { kind: 'card', regex: /\b(?:\d[ -]*?){13,16}\b/g },
    { kind: 'token', regex: /\b(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|Bearer\s+[A-Za-z0-9._-]{16,})\b/g }
  ];

  let activeCaptureState = null;
  let activeOverlayCleanup = null;
  let zappedElements = [];

  function raf2() {
    return new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    );
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function restoreZappedElements() {
    while (zappedElements.length > 0) {
      const item = zappedElements.pop();
      try {
        if (item.prevDisplay) {
          item.el.style.setProperty('display', item.prevDisplay, item.prevPriority || '');
        } else {
          item.el.style.removeProperty('display');
        }
      } catch {
        // Element detached
      }
    }
  }

  /**
   * Scans visible DOM text nodes & input values for PII (email, phone, card, JWT/API key, password)
   * and returns bounding rects in document coordinates (or viewport coordinates when mode === 'visible').
   */
  function detectPiiRects({ originX = 0, originY = 0, relativeToViewport = false, maxRects = 80 } = {}) {
    const rects = [];
    const scrollX = relativeToViewport ? 0 : window.scrollX;
    const scrollY = relativeToViewport ? 0 : window.scrollY;

    const pushRect = (r, kind) => {
      if (rects.length >= maxRects) return;
      if (r.width < 10 || r.height < 6) return;
      const x = r.left + scrollX - originX;
      const y = r.top + scrollY - originY;
      if (x + r.width < 0 || y + r.height < 0) return;
      rects.push({
        x: Math.max(0, Math.round(x - 3)),
        y: Math.max(0, Math.round(y - 2)),
        w: Math.round(r.width + 6),
        h: Math.round(r.height + 4),
        kind
      });
    };

    // 1. Sensitive inputs (password, email, tel, or values matching PII)
    const inputs = document.querySelectorAll('input, textarea');
    for (let i = 0; i < inputs.length && rects.length < maxRects; i++) {
      const inp = inputs[i];
      if (!inp.offsetParent) continue;
      const type = (inp.type || '').toLowerCase();
      const val = inp.value || '';
      if (!val) continue;
      if (type === 'password' || type === 'email' || type === 'tel') {
        pushRect(inp.getBoundingClientRect(), type);
      } else {
        for (const { kind, regex } of PII_REGEXES) {
          regex.lastIndex = 0;
          if (regex.test(val)) {
            pushRect(inp.getBoundingClientRect(), kind);
            break;
          }
        }
      }
    }

    // 2. Text nodes via TreeWalker
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p || p.id === 'gfp-overlay-root') return NodeFilter.FILTER_REJECT;
        const tag = p.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEXTAREA') {
          return NodeFilter.FILTER_REJECT;
        }
        return node.nodeValue && node.nodeValue.trim().length >= 6
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP;
      }
    });

    const range = document.createRange();
    let node;
    let visited = 0;
    while ((node = walker.nextNode()) && rects.length < maxRects && visited < 4000) {
      visited++;
      const text = node.nodeValue;
      for (const { kind, regex } of PII_REGEXES) {
        regex.lastIndex = 0;
        let m;
        while ((m = regex.exec(text)) !== null && rects.length < maxRects) {
          if (kind === 'card') {
            const digits = m[0].replace(/\D/g, '');
            if (digits.length < 13 || digits.length > 16) continue;
          }
          try {
            range.setStart(node, m.index);
            range.setEnd(node, m.index + m[0].length);
            const domRects = range.getClientRects();
            for (let k = 0; k < domRects.length; k++) {
              pushRect(domRects[k], kind);
            }
          } catch {
            // ignore
          }
        }
      }
    }

    return rects;
  }

  function collectDevMetadata() {
    return {
      viewportW: window.innerWidth,
      viewportH: window.innerHeight,
      dpr: window.devicePixelRatio || 1,
      userAgent: navigator.userAgent,
      platform: navigator.platform || '',
      language: navigator.language || 'vi',
      timestamp: Date.now()
    };
  }

  function findStickyAndFixedElements() {
    const topOrFloating = [];
    const bottomPinned = [];
    const vh = window.innerHeight;
    const vw = window.innerWidth;

    const all = document.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (el.id === 'gfp-overlay-root') continue;
      const style = window.getComputedStyle(el);
      const pos = style.position;
      if (pos !== 'fixed' && pos !== 'sticky') continue;

      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.height > vh * 0.85 && rect.width > vw * 0.85) continue;

      const isBottomBar =
        pos === 'fixed' &&
        rect.top > vh * 0.6 &&
        rect.bottom >= vh - 80 &&
        rect.width >= vw * 0.4;

      const entry = {
        el,
        prevVisibility: el.style.getPropertyValue('visibility'),
        prevPriority: el.style.getPropertyPriority('visibility')
      };

      if (isBottomBar) bottomPinned.push(entry);
      else topOrFloating.push(entry);
    }

    return { topOrFloating, bottomPinned };
  }

  function findLargestScrollContainer() {
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    let best = null;
    let bestScore = 0;

    const all = document.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (el === document.documentElement || el === document.body) continue;
      if (el.scrollHeight <= el.clientHeight + 60) continue;

      const style = window.getComputedStyle(el);
      const ov = style.overflowY;
      if (ov !== 'auto' && ov !== 'scroll' && ov !== 'overlay') continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < vw * 0.25 || rect.height < vh * 0.35) continue;
      if (rect.bottom <= 0 || rect.top >= vh) continue;

      const score = rect.width * rect.height * Math.min(4, el.scrollHeight / Math.max(1, el.clientHeight));
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  }

  async function waitVisibleImages(timeoutMs = 1500) {
    const vh = window.innerHeight;
    const pending = [];
    const imgs = document.querySelectorAll('img');
    for (let i = 0; i < imgs.length; i++) {
      const img = imgs[i];
      if (img.complete && img.naturalWidth > 0) continue;
      const rect = img.getBoundingClientRect();
      if (rect.bottom < -100 || rect.top > vh + 100) continue;
      if (img.loading === 'lazy') img.loading = 'eager';
      pending.push(
        new Promise((resolve) => {
          const done = () => {
            img.removeEventListener('load', done);
            img.removeEventListener('error', done);
            resolve();
          };
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
        })
      );
    }
    if (pending.length === 0) return;
    await Promise.race([Promise.all(pending), sleep(timeoutMs)]);
  }

  function applyStickyVisibility(state, isFirstTile, isLastTile) {
    if (!state || !state.hideStickyElements) return;

    for (const item of state.sticky.topOrFloating) {
      if (isFirstTile) {
        item.el.style.setProperty('visibility', item.prevVisibility || '', item.prevPriority || '');
      } else {
        item.el.style.setProperty('visibility', 'hidden', 'important');
      }
    }
    for (const item of state.sticky.bottomPinned) {
      if (isLastTile) {
        item.el.style.setProperty('visibility', item.prevVisibility || '', item.prevPriority || '');
      } else {
        item.el.style.setProperty('visibility', 'hidden', 'important');
      }
    }
  }

  function onCaptureEscKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      chrome.runtime.sendMessage({ type: MSG.CS_USER_CANCEL }).catch(() => {});
    }
  }

  function restorePageState() {
    window.removeEventListener('keydown', onCaptureEscKey, true);
    document.documentElement.classList.remove('gfp-capturing', 'gfp-hide-scrollbars');
    restoreZappedElements();

    if (!activeCaptureState) return;
    const state = activeCaptureState;
    activeCaptureState = null;

    for (const item of [...state.sticky.topOrFloating, ...state.sticky.bottomPinned]) {
      try {
        if (item.prevVisibility) {
          item.el.style.setProperty('visibility', item.prevVisibility, item.prevPriority || '');
        } else {
          item.el.style.removeProperty('visibility');
        }
      } catch {
        // ignore
      }
    }

    try {
      if (state.scrollTarget && state.scrollTarget !== window) {
        state.scrollTarget.scrollTop = state.origScrollY;
        state.scrollTarget.scrollLeft = state.origScrollX;
      } else {
        window.scrollTo(state.origScrollX, state.origScrollY);
      }
    } catch {
      // ignore
    }
  }

  /**
   * Live visual countdown pill (3s / 5s) before capturing dropdowns/hover menus.
   */
  async function runCountdown(seconds = 3) {
    const secs = Math.max(0, Math.min(10, Math.round(seconds)));
    if (secs <= 0) return { ok: true };

    cleanupOverlay();
    let cancelled = false;

    const root = document.createElement('div');
    root.id = 'gfp-overlay-root';
    root.style.pointerEvents = 'none';

    const pill = document.createElement('div');
    pill.className = 'gfp-countdown-pill';

    const num = document.createElement('span');
    num.className = 'gfp-countdown-num';
    const txt = document.createElement('span');
    txt.textContent = 'Chuẩn bị chụp... (Esc hủy)';
    pill.append(num, txt);
    root.appendChild(pill);
    document.documentElement.appendChild(root);

    const onEsc = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelled = true;
      }
    };
    window.addEventListener('keydown', onEsc, true);

    try {
      for (let s = secs; s >= 1; s--) {
        if (cancelled) return { ok: false, cancelled: true };
        num.textContent = String(s);
        await sleep(1000);
      }
    } finally {
      window.removeEventListener('keydown', onEsc, true);
      root.remove();
    }

    if (cancelled) return { ok: false, cancelled: true };
    await raf2();
    await sleep(40);
    return { ok: true };
  }

  async function prepareCapturePlan(options = {}) {
    // Keep zappedElements alive during capture; restore them in CS_RESTORE!
    const preservedZapped = zappedElements;
    zappedElements = [];
    restorePageState();
    zappedElements = preservedZapped;
    cleanupOverlay();

    const {
      targetType = 'page',
      hideStickyElements = true,
      autoDetectScrollContainer = true,
      waitLazyImages = true,
      smartSeamAlign = true,
      overlapCssPx = 48,
      maxTiles = 120
    } = options;

    document.documentElement.classList.add('gfp-capturing', 'gfp-hide-scrollbars');
    window.addEventListener('keydown', onCaptureEscKey, true);
    await raf2();

    const dpr = window.devicePixelRatio || 1;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const sticky = hideStickyElements ? findStickyAndFixedElements() : { topOrFloating: [], bottomPinned: [] };
    const devMeta = collectDevMetadata();

    // Case A: Inner scrollable container
    let containerEl = null;
    if (targetType === 'container' && window.__GFP_PICKED_CONTAINER__) {
      containerEl = window.__GFP_PICKED_CONTAINER__;
    } else if (targetType === 'page' && autoDetectScrollContainer) {
      const docHeight = Math.max(
        document.documentElement.scrollHeight,
        document.body ? document.body.scrollHeight : 0
      );
      if (docHeight <= viewportH + 15) {
        containerEl = findLargestScrollContainer();
      }
    }

    if (containerEl && document.contains(containerEl)) {
      const rect = containerEl.getBoundingClientRect();
      const origScrollX = containerEl.scrollLeft;
      const origScrollY = containerEl.scrollTop;

      const cropX = Math.max(0, Math.round(rect.left));
      const cropY = Math.max(0, Math.round(rect.top));
      const visibleW = Math.min(viewportW - cropX, Math.round(rect.width));
      const visibleH = Math.min(viewportH - cropY, Math.round(rect.height));

      const totalH = Math.max(visibleH, containerEl.scrollHeight);
      const stepH = Math.max(100, visibleH);

      const steps = [];
      let y = 0;
      while (y < totalH && steps.length < maxTiles) {
        const remaining = totalH - y;
        const maxScrollTop = Math.max(0, totalH - visibleH);
        const scrollY = Math.min(y, maxScrollTop);
        const actualCropH = Math.min(stepH, remaining);
        const innerOffsetY = y - scrollY;

        steps.push({
          scrollX: origScrollX,
          scrollY,
          destX: 0,
          destY: y,
          cropX,
          cropY: cropY + innerOffsetY,
          cropW: visibleW,
          cropH: actualCropH,
          viewportW,
          viewportH,
          overlapPx: 0
        });
        y += stepH;
      }

      activeCaptureState = {
        mode: 'container',
        scrollTarget: containerEl,
        origScrollX,
        origScrollY,
        hideStickyElements: false,
        waitLazyImages,
        sticky: { topOrFloating: [], bottomPinned: [] }
      };

      return {
        ok: true,
        capturedType: 'container',
        totalWidth: visibleW,
        totalHeight: totalH,
        viewportW,
        viewportH,
        devicePixelRatio: dpr,
        devMeta,
        piiRects: [],
        steps
      };
    }

    // Case B: Specific DOM Element
    if (targetType === 'element' && window.__GFP_PICKED_ELEMENT__ && document.contains(window.__GFP_PICKED_ELEMENT__)) {
      const el = window.__GFP_PICKED_ELEMENT__;
      const origScrollX = window.scrollX;
      const origScrollY = window.scrollY;
      const rect = el.getBoundingClientRect();

      const elDocLeft = Math.max(0, Math.round(rect.left + origScrollX));
      const elDocTop = Math.max(0, Math.round(rect.top + origScrollY));
      const elW = Math.min(viewportW, Math.max(1, Math.round(rect.width)));
      const elH = Math.max(1, Math.round(rect.height));

      const docScrollW = Math.max(
        document.documentElement.scrollWidth,
        document.body ? document.body.scrollWidth : 0
      );
      const maxWinScrollX = Math.max(0, docScrollW - viewportW);
      const docScrollH = Math.max(
        document.documentElement.scrollHeight,
        document.body ? document.body.scrollHeight : 0
      );
      const maxWinScrollY = Math.max(0, docScrollH - viewportH);

      const steps = [];
      let offsetY = 0;
      while (offsetY < elH && steps.length < maxTiles) {
        const targetDocY = elDocTop + offsetY;
        const scrollY = Math.min(Math.max(0, targetDocY), maxWinScrollY);
        const cropY = Math.max(0, targetDocY - scrollY);
        const availH = Math.max(1, viewportH - cropY);
        const sliceH = Math.min(elH - offsetY, availH);

        const scrollX = Math.min(Math.max(0, elDocLeft), maxWinScrollX);
        const cropX = Math.max(0, elDocLeft - scrollX);

        steps.push({
          scrollX,
          scrollY,
          destX: 0,
          destY: offsetY,
          cropX,
          cropY,
          cropW: Math.min(elW, viewportW - cropX),
          cropH: sliceH,
          viewportW,
          viewportH,
          overlapPx: 0
        });
        offsetY += sliceH;
      }

      const piiRects = detectPiiRects({ originX: elDocLeft, originY: elDocTop });

      activeCaptureState = {
        mode: 'element',
        scrollTarget: window,
        origScrollX,
        origScrollY,
        hideStickyElements,
        waitLazyImages,
        sticky
      };

      return {
        ok: true,
        capturedType: 'element',
        totalWidth: elW,
        totalHeight: elH,
        viewportW,
        viewportH,
        devicePixelRatio: dpr,
        devMeta,
        piiRects,
        steps
      };
    }

    // Case C: Standard Full Page Window Scroll (with optional pixel-overlap band)
    const origScrollX = window.scrollX;
    const origScrollY = window.scrollY;

    const totalW = viewportW;
    const totalH = Math.max(
      document.documentElement.scrollHeight,
      document.body ? document.body.scrollHeight : 0,
      viewportH
    );

    const maxScrollY = Math.max(0, totalH - viewportH);
    const useOverlap = smartSeamAlign && totalH > viewportH + 100 && viewportH > 240;
    const overlapBand = useOverlap ? Math.min(overlapCssPx, Math.floor(viewportH * 0.12)) : 0;

    const steps = [];
    let y = 0;

    while (y < totalH && steps.length < maxTiles) {
      const isFirst = steps.length === 0;
      const desiredScrollY = isFirst ? 0 : Math.max(0, y - overlapBand);
      const scrollY = Math.min(desiredScrollY, maxScrollY);

      if (isFirst) {
        const cropH = Math.min(viewportH, totalH);
        steps.push({
          scrollX: 0,
          scrollY: 0,
          destX: 0,
          destY: 0,
          cropX: 0,
          cropY: 0,
          cropW: totalW,
          cropH,
          viewportW,
          viewportH,
          overlapPx: 0
        });
        y += cropH;
      } else {
        const actualOverlap = Math.max(0, y - scrollY);
        const isClampedBottom = scrollY === maxScrollY && actualOverlap > overlapBand;
        if (isClampedBottom) {
          const cropY = y - scrollY;
          const cropH = Math.min(viewportH - cropY, totalH - y);
          steps.push({
            scrollX: 0,
            scrollY,
            destX: 0,
            destY: y,
            cropX: 0,
            cropY,
            cropW: totalW,
            cropH,
            viewportW,
            viewportH,
            overlapPx: 0
          });
          y += cropH;
        } else {
          // Include the overlap strip at top of tile so stitcher can seam-align!
          const advance = Math.min(viewportH - actualOverlap, totalH - y);
          steps.push({
            scrollX: 0,
            scrollY,
            destX: 0,
            destY: scrollY,
            cropX: 0,
            cropY: 0,
            cropW: totalW,
            cropH: Math.min(viewportH, totalH - scrollY),
            viewportW,
            viewportH,
            overlapPx: actualOverlap
          });
          y += Math.max(1, advance);
        }
      }
    }

    const piiRects = detectPiiRects({ originX: 0, originY: 0 });

    activeCaptureState = {
      mode: 'page',
      scrollTarget: window,
      origScrollX,
      origScrollY,
      hideStickyElements,
      waitLazyImages,
      sticky
    };

    return {
      ok: true,
      capturedType: 'page',
      totalWidth: totalW,
      totalHeight: totalH,
      viewportW,
      viewportH,
      devicePixelRatio: dpr,
      devMeta,
      piiRects,
      steps
    };
  }

  async function scrollToStep({ scrollX, scrollY, isFirstTile, isLastTile, scrollDelayMs = 200 }) {
    if (!activeCaptureState) return { ok: false };

    if (activeCaptureState.scrollTarget === window) {
      window.scrollTo(scrollX, scrollY);
    } else {
      activeCaptureState.scrollTarget.scrollLeft = scrollX;
      activeCaptureState.scrollTarget.scrollTop = scrollY;
    }

    applyStickyVisibility(activeCaptureState, isFirstTile, isLastTile);
    await raf2();

    if (activeCaptureState.waitLazyImages) {
      await waitVisibleImages(1200);
    }

    if (scrollDelayMs > 0) {
      await sleep(scrollDelayMs);
    }
    await raf2();

    const actualY =
      activeCaptureState.scrollTarget === window
        ? window.scrollY
        : activeCaptureState.scrollTarget.scrollTop;

    return { ok: true, actualY };
  }

  // =========================================================================
  // INTERACTIVE OVERLAYS (Region / Element / Scroll / Clean Page Zap)
  // =========================================================================

  function cleanupOverlay() {
    if (typeof activeOverlayCleanup === 'function') {
      try {
        activeOverlayCleanup();
      } catch {
        // ignore
      }
      activeOverlayCleanup = null;
    }
    const existing = document.getElementById('gfp-overlay-root');
    if (existing) existing.remove();
  }

  function createOverlayRoot() {
    cleanupOverlay();
    const root = document.createElement('div');
    root.id = 'gfp-overlay-root';
    document.documentElement.appendChild(root);
    return root;
  }

  function startRegionPicker() {
    const root = createOverlayRoot();

    const backdrop = document.createElement('div');
    backdrop.className = 'gfp-region-backdrop';
    root.appendChild(backdrop);

    const hint = document.createElement('div');
    hint.className = 'gfp-banner-hint';
    hint.textContent = 'Kéo chọn vùng chụp  •  Esc hủy';
    root.appendChild(hint);

    const box = document.createElement('div');
    box.className = 'gfp-selection-box';
    box.style.display = 'none';
    ['nw', 'ne', 'sw', 'se'].forEach((dir) => {
      const h = document.createElement('div');
      h.className = 'gfp-handle';
      h.dataset.dir = dir;
      box.appendChild(h);
    });
    root.appendChild(box);

    const badge = document.createElement('div');
    badge.className = 'gfp-dim-badge';
    badge.style.display = 'none';
    root.appendChild(badge);

    const actionBar = document.createElement('div');
    actionBar.className = 'gfp-action-bar';
    actionBar.style.display = 'none';

    const btnEdit = document.createElement('button');
    btnEdit.className = 'gfp-action-btn gfp-btn-primary';
    btnEdit.textContent = 'Chụp & Sửa';

    const btnCopy = document.createElement('button');
    btnCopy.className = 'gfp-action-btn gfp-btn-ghost';
    btnCopy.textContent = 'Copy';

    const btnSave = document.createElement('button');
    btnSave.className = 'gfp-action-btn gfp-btn-ghost';
    btnSave.textContent = 'Tải PNG';

    const btnCancel = document.createElement('button');
    btnCancel.className = 'gfp-action-btn gfp-btn-danger';
    btnCancel.textContent = 'Hủy';

    actionBar.append(btnEdit, btnCopy, btnSave, btnCancel);
    root.appendChild(actionBar);

    let sel = { x: 0, y: 0, w: 0, h: 0 };
    let dragMode = null;
    let startX = 0;
    let startY = 0;
    let startSel = null;

    function renderSelection() {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      sel.x = Math.max(0, Math.min(vw - 10, sel.x));
      sel.y = Math.max(0, Math.min(vh - 10, sel.y));
      sel.w = Math.max(10, Math.min(vw - sel.x, sel.w));
      sel.h = Math.max(10, Math.min(vh - sel.y, sel.h));

      box.style.display = 'block';
      box.style.left = `${sel.x}px`;
      box.style.top = `${sel.y}px`;
      box.style.width = `${sel.w}px`;
      box.style.height = `${sel.h}px`;

      badge.style.display = 'block';
      badge.textContent = `${Math.round(sel.w)} × ${Math.round(sel.h)} px`;
      badge.style.left = `${Math.min(vw - 130, Math.max(8, sel.x))}px`;
      badge.style.top = `${sel.y > 36 ? sel.y - 34 : sel.y + 8}px`;

      if (!dragMode && sel.w >= 16 && sel.h >= 16) {
        actionBar.style.display = 'flex';
        const barW = 290;
        const barLeft = Math.min(vw - barW - 10, Math.max(10, sel.x + sel.w - barW));
        const barTop = sel.y + sel.h + 54 < vh ? sel.y + sel.h + 10 : Math.max(10, sel.y - 52);
        actionBar.style.left = `${barLeft}px`;
        actionBar.style.top = `${barTop}px`;
      } else {
        actionBar.style.display = 'none';
      }
    }

    function onMouseDown(e) {
      if (e.button !== 0 || actionBar.contains(e.target)) return;
      e.preventDefault();
      startX = e.clientX;
      startY = e.clientY;
      startSel = { ...sel };

      if (e.target.classList.contains('gfp-handle')) dragMode = e.target.dataset.dir;
      else if (e.target === box) dragMode = 'move';
      else {
        dragMode = 'draw';
        backdrop.style.background = 'transparent';
        sel = { x: startX, y: startY, w: 0, h: 0 };
        hint.style.display = 'none';
      }
      actionBar.style.display = 'none';
    }

    function onMouseMove(e) {
      if (!dragMode) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (dragMode === 'draw') {
        sel.x = Math.min(startX, e.clientX);
        sel.y = Math.min(startY, e.clientY);
        sel.w = Math.abs(dx);
        sel.h = Math.abs(dy);
      } else if (dragMode === 'move') {
        sel.x = startSel.x + dx;
        sel.y = startSel.y + dy;
      } else if (dragMode === 'se') {
        sel.w = startSel.w + dx;
        sel.h = startSel.h + dy;
      } else if (dragMode === 'sw') {
        sel.x = startSel.x + dx;
        sel.w = startSel.w - dx;
        sel.h = startSel.h + dy;
      } else if (dragMode === 'ne') {
        sel.y = startSel.y + dy;
        sel.w = startSel.w + dx;
        sel.h = startSel.h - dy;
      } else if (dragMode === 'nw') {
        sel.x = startSel.x + dx;
        sel.y = startSel.y + dy;
        sel.w = startSel.w - dx;
        sel.h = startSel.h - dy;
      }
      renderSelection();
    }

    function onMouseUp() {
      if (!dragMode) return;
      dragMode = null;
      if (sel.w < 12 || sel.h < 12) {
        box.style.display = 'none';
        badge.style.display = 'none';
        backdrop.style.background = 'hsla(215, 32%, 15%, 0.28)';
        hint.style.display = 'block';
        return;
      }
      renderSelection();
    }

    async function confirmCapture(quickAction) {
      const rect = {
        x: Math.round(sel.x),
        y: Math.round(sel.y),
        width: Math.round(sel.w),
        height: Math.round(sel.h),
        viewportW: window.innerWidth,
        viewportH: window.innerHeight,
        devicePixelRatio: window.devicePixelRatio || 1
      };
      const piiRects = detectPiiRects({ originX: rect.x, originY: rect.y, relativeToViewport: true });
      const devMeta = collectDevMetadata();
      cleanupOverlay();
      await raf2();
      await sleep(40);
      chrome.runtime.sendMessage({
        type: MSG.CS_PICKER_RESULT,
        pickerMode: 'region',
        quickAction,
        rect,
        piiRects,
        devMeta
      });
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        cleanupOverlay();
        chrome.runtime.sendMessage({ type: MSG.CS_PICKER_CANCEL });
      } else if (e.key === 'Enter' && sel.w >= 16 && sel.h >= 16) {
        e.preventDefault();
        confirmCapture('edit');
      }
    }

    btnEdit.addEventListener('click', () => confirmCapture('edit'));
    btnCopy.addEventListener('click', () => confirmCapture('copy'));
    btnSave.addEventListener('click', () => confirmCapture('download'));
    btnCancel.addEventListener('click', () => {
      cleanupOverlay();
      chrome.runtime.sendMessage({ type: MSG.CS_PICKER_CANCEL });
    });

    root.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keydown', onKeyDown, true);

    activeOverlayCleanup = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }

  function showPageToast(text, duration = 2600) {
    const old = document.getElementById('gfp-page-toast-el');
    if (old) old.remove();
    const t = document.createElement('div');
    t.id = 'gfp-page-toast-el';
    t.className = 'gfp-page-toast';
    t.textContent = text;
    document.documentElement.appendChild(t);
    setTimeout(() => t.remove(), duration);
  }

  function loadImg(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Image decode failed'));
      img.src = dataUrl;
    });
  }

  /**
   * Stitches captured tiles directly inside the focused webpage tab and executes
   * instant Copy to Clipboard or direct PNG download with zero tab-switching!
   */
  async function finishQuickActionInPage({ action, totalWidth, totalHeight, devicePixelRatio = 1, tiles, title = 'capture' }) {
    const dpr = Math.max(1, Number(devicePixelRatio) || 1);
    const maxEdge = 16384;
    let scale = 1;
    const rawW = Math.max(1, Math.round(totalWidth * dpr));
    const rawH = Math.max(1, Math.round(totalHeight * dpr));
    if (rawW > maxEdge) scale = Math.min(scale, maxEdge / rawW);
    if (rawH > maxEdge) scale = Math.min(scale, maxEdge / rawH);
    const effectiveScale = dpr * scale;

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(rawW * scale));
    canvas.height = Math.max(1, Math.floor(rawH * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    for (const tile of tiles) {
      const img = await loadImg(tile.dataUrl);
      const dprX = tile.viewportW > 0 ? img.naturalWidth / tile.viewportW : 1;
      const dprY = tile.viewportH > 0 ? img.naturalHeight / tile.viewportH : 1;
      const sx = Math.max(0, Math.round((tile.cropX || 0) * dprX));
      const sy = Math.max(0, Math.round((tile.cropY || 0) * dprY));
      const sw = Math.min(img.naturalWidth - sx, Math.max(1, Math.round(tile.cropW * dprX)));
      const sh = Math.min(img.naturalHeight - sy, Math.max(1, Math.round(tile.cropH * dprY)));
      const dx = Math.round((tile.destX || 0) * effectiveScale);
      const dy = Math.round((tile.destY || 0) * effectiveScale);
      const dw = Math.max(1, Math.round(tile.cropW * effectiveScale));
      const dh = Math.max(1, Math.round(tile.cropH * effectiveScale));
      ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
    }

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Không tạo được ảnh PNG.');

    if (action === 'copy') {
      if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
        return { ok: false, fallbackToEditor: true };
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      showPageToast(`✓ Đã copy vào Clipboard (${canvas.width} × ${canvas.height} px)`);
      return { ok: true };
    }

    if (action === 'download') {
      const safeName = String(title || 'capture')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'capture';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeName}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      showPageToast(`✓ Đã tải PNG (${canvas.width} × ${canvas.height} px)`);
      return { ok: true };
    }

    return { ok: false, fallbackToEditor: true };
  }

  function startTargetPicker(mode) {
    const isScrollMode = mode === 'scroll_container';
    const root = createOverlayRoot();

    const highlight = document.createElement('div');
    highlight.className = isScrollMode ? 'gfp-scroll-highlight' : 'gfp-element-highlight';
    highlight.style.display = 'none';
    root.appendChild(highlight);

    const badge = document.createElement('div');
    badge.className = 'gfp-dim-badge';
    badge.style.display = 'none';
    root.appendChild(badge);

    const hint = document.createElement('div');
    hint.className = 'gfp-banner-hint';
    hint.textContent = isScrollMode
      ? 'Click chọn khung cuộn SPA • Esc hủy'
      : 'Rê chuột bao khung HTML • Click để khóa & Copy nhanh • ↑/↓ đổi cha/con • Esc hủy';
    root.appendChild(hint);

    // Floating 1-click Action Bar shown once user clicks to lock an HTML element!
    const actionBar = document.createElement('div');
    actionBar.className = 'gfp-action-bar';
    actionBar.style.display = 'none';

    const btnCopy = document.createElement('button');
    btnCopy.className = 'gfp-action-btn gfp-btn-primary';
    btnCopy.textContent = 'Copy Clipboard';

    const btnEdit = document.createElement('button');
    btnEdit.className = 'gfp-action-btn gfp-btn-ghost';
    btnEdit.textContent = 'Sửa';

    const btnSave = document.createElement('button');
    btnSave.className = 'gfp-action-btn gfp-btn-ghost';
    btnSave.textContent = 'Tải PNG';

    const btnParent = document.createElement('button');
    btnParent.className = 'gfp-action-btn gfp-btn-ghost';
    btnParent.textContent = '↑ Cha';
    btnParent.title = 'Mở rộng bao khung lên phần tử HTML cha';

    const btnCancel = document.createElement('button');
    btnCancel.className = 'gfp-action-btn gfp-btn-danger';
    btnCancel.textContent = 'Hủy';

    actionBar.append(btnCopy, btnEdit, btnSave, btnParent, btnCancel);
    root.appendChild(actionBar);

    let currentTarget = null;
    let isLocked = false;
    const childStack = [];

    function findScrollableAncestor(el) {
      let cur = el;
      while (cur && cur !== document.documentElement && cur !== document.body) {
        const style = window.getComputedStyle(cur);
        const ov = style.overflowY;
        if ((ov === 'auto' || ov === 'scroll' || ov === 'overlay') && cur.scrollHeight > cur.clientHeight + 30) {
          return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    }

    function describeEl(el) {
      const tag = el.tagName.toLowerCase();
      const id = el.id ? `#${el.id}` : '';
      const cls =
        typeof el.className === 'string' && el.className.trim()
          ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
          : '';
      const rect = el.getBoundingClientRect();
      return isScrollMode
        ? `${tag}${id}${cls} • ${Math.round(rect.width)} × ${Math.round(el.scrollHeight)} px`
        : `${tag}${id}${cls} • ${Math.round(rect.width)} × ${Math.round(rect.height)} px`;
    }

    function positionActionBar(rect) {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      actionBar.style.display = 'flex';
      const barW = Math.max(360, actionBar.offsetWidth || 380);
      const barLeft = Math.min(vw - barW - 12, Math.max(12, rect.left + (rect.width - barW) / 2));
      const barTop = rect.bottom + 54 < vh
        ? rect.bottom + 10
        : rect.top > 60
          ? rect.top - 52
          : Math.max(16, vh - 62);
      actionBar.style.left = `${barLeft}px`;
      actionBar.style.top = `${barTop}px`;
    }

    function updateHighlight(el) {
      if (!el || el === document.documentElement || el.id === 'gfp-overlay-root') {
        highlight.style.display = 'none';
        badge.style.display = 'none';
        currentTarget = null;
        return;
      }
      currentTarget = el;
      const rect = el.getBoundingClientRect();
      highlight.style.display = 'block';
      highlight.style.left = `${rect.left}px`;
      highlight.style.top = `${rect.top}px`;
      highlight.style.width = `${rect.width}px`;
      highlight.style.height = `${rect.height}px`;

      badge.style.display = 'block';
      badge.textContent = describeEl(el);
      badge.style.left = `${Math.min(window.innerWidth - 260, Math.max(8, rect.left))}px`;
      badge.style.top = `${rect.top > 38 ? rect.top - 34 : Math.max(58, rect.top + 8)}px`;

      if (isLocked) {
        positionActionBar(rect);
      }
    }

    async function dispatchCapture(quickAction) {
      if (!currentTarget) return;
      if (isScrollMode) window.__GFP_PICKED_CONTAINER__ = currentTarget;
      else window.__GFP_PICKED_ELEMENT__ = currentTarget;

      cleanupOverlay();
      await raf2();
      await sleep(40);
      chrome.runtime.sendMessage({
        type: MSG.CS_PICKER_RESULT,
        pickerMode: mode,
        quickAction
      });
    }

    function onMouseMove(e) {
      if (isLocked) return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el || root.contains(el)) return;
      childStack.length = 0;
      updateHighlight(isScrollMode ? (findScrollableAncestor(el) || findLargestScrollContainer()) : el);
    }

    async function onClick(e) {
      if (actionBar.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      // If already locked and user clicks outside the action bar, unlock and re-select hovered element!
      if (isLocked) {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        if (el && !root.contains(el)) {
          childStack.length = 0;
          updateHighlight(el);
        }
        return;
      }

      if (!currentTarget) {
        cleanupOverlay();
        chrome.runtime.sendMessage({ type: MSG.CS_PICKER_CANCEL });
        return;
      }

      if (isScrollMode) {
        await dispatchCapture('edit');
        return;
      }

      // Lock HTML element frame & reveal 1-click Copy / Edit / Save / Parent bar!
      isLocked = true;
      highlight.classList.add('gfp-locked');
      hint.textContent = 'Đã bao khung HTML • Bấm Copy Clipboard (hoặc Enter) • ↑/↓ chỉnh khung • Esc hủy';
      positionActionBar(currentTarget.getBoundingClientRect());
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        cleanupOverlay();
        chrome.runtime.sendMessage({ type: MSG.CS_PICKER_CANCEL });
      } else if (e.key === 'Enter' && isLocked && currentTarget) {
        e.preventDefault();
        dispatchCapture('copy');
      } else if (!isScrollMode && e.key === 'ArrowUp' && currentTarget && currentTarget.parentElement) {
        e.preventDefault();
        if (currentTarget.parentElement !== document.documentElement) {
          childStack.push(currentTarget);
          updateHighlight(currentTarget.parentElement);
        }
      } else if (!isScrollMode && e.key === 'ArrowDown' && childStack.length > 0) {
        e.preventDefault();
        updateHighlight(childStack.pop());
      }
    }

    btnCopy.addEventListener('click', () => dispatchCapture('copy'));
    btnEdit.addEventListener('click', () => dispatchCapture('edit'));
    btnSave.addEventListener('click', () => dispatchCapture('download'));
    btnParent.addEventListener('click', () => {
      if (currentTarget && currentTarget.parentElement && currentTarget.parentElement !== document.documentElement) {
        childStack.push(currentTarget);
        updateHighlight(currentTarget.parentElement);
      }
    });
    btnCancel.addEventListener('click', () => {
      cleanupOverlay();
      chrome.runtime.sendMessage({ type: MSG.CS_PICKER_CANCEL });
    });

    window.addEventListener('mousemove', onMouseMove, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKeyDown, true);

    activeOverlayCleanup = () => {
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }

  /**
   * 4. Clean Page "Zap" Mode: Click to temporarily hide ads/popups/banners before capturing!
   */
  function startZapMode() {
    restoreZappedElements();
    const root = createOverlayRoot();
    root.style.pointerEvents = 'none';

    const highlight = document.createElement('div');
    highlight.className = 'gfp-zap-highlight';
    highlight.style.display = 'none';
    root.appendChild(highlight);

    const bar = document.createElement('div');
    bar.className = 'gfp-zap-bar';

    const countEl = document.createElement('span');
    countEl.className = 'gfp-zap-count';
    countEl.textContent = 'Click ẩn phần tử rác (0)';

    const btnFull = document.createElement('button');
    btnFull.className = 'gfp-action-btn gfp-btn-primary';
    btnFull.textContent = 'Chụp toàn trang';

    const btnVis = document.createElement('button');
    btnVis.className = 'gfp-action-btn gfp-btn-ghost';
    btnVis.textContent = 'Màn hình';

    const btnUndo = document.createElement('button');
    btnUndo.className = 'gfp-action-btn gfp-btn-ghost';
    btnUndo.textContent = 'Hoàn tác';

    const btnCancel = document.createElement('button');
    btnCancel.className = 'gfp-action-btn gfp-btn-danger';
    btnCancel.textContent = 'Hủy';

    bar.append(countEl, btnFull, btnVis, btnUndo, btnCancel);
    root.appendChild(bar);

    let hoveredEl = null;

    function updateCount() {
      countEl.textContent = zappedElements.length > 0
        ? `Đã ẩn ${zappedElements.length} khối`
        : 'Click ẩn phần tử rác';
    }

    function onMouseMove(e) {
      if (bar.contains(e.target)) {
        highlight.style.display = 'none';
        hoveredEl = null;
        return;
      }
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el || el === document.documentElement || el === document.body || root.contains(el)) {
        highlight.style.display = 'none';
        hoveredEl = null;
        return;
      }
      hoveredEl = el;
      const rect = el.getBoundingClientRect();
      highlight.style.display = 'block';
      highlight.style.left = `${rect.left}px`;
      highlight.style.top = `${rect.top}px`;
      highlight.style.width = `${rect.width}px`;
      highlight.style.height = `${rect.height}px`;
    }

    function onClick(e) {
      if (bar.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      if (hoveredEl && hoveredEl !== document.body && hoveredEl !== document.documentElement) {
        zappedElements.push({
          el: hoveredEl,
          prevDisplay: hoveredEl.style.getPropertyValue('display'),
          prevPriority: hoveredEl.style.getPropertyPriority('display')
        });
        hoveredEl.style.setProperty('display', 'none', 'important');
        hoveredEl = null;
        highlight.style.display = 'none';
        updateCount();
      }
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        cleanupOverlay();
        restoreZappedElements();
        chrome.runtime.sendMessage({ type: MSG.CS_PICKER_CANCEL });
      }
    }

    async function launchAfterZap(targetMode) {
      cleanupOverlay();
      await raf2();
      await sleep(40);
      chrome.runtime.sendMessage({
        type: MSG.CS_PICKER_RESULT,
        pickerMode: 'zap_done',
        captureMode: targetMode
      });
    }

    btnFull.addEventListener('click', () => launchAfterZap('full_page'));
    btnVis.addEventListener('click', () => launchAfterZap('visible'));
    btnUndo.addEventListener('click', () => {
      const last = zappedElements.pop();
      if (last) {
        if (last.prevDisplay) last.el.style.setProperty('display', last.prevDisplay, last.prevPriority || '');
        else last.el.style.removeProperty('display');
        updateCount();
      }
    });
    btnCancel.addEventListener('click', () => {
      cleanupOverlay();
      restoreZappedElements();
      chrome.runtime.sendMessage({ type: MSG.CS_PICKER_CANCEL });
    });

    window.addEventListener('mousemove', onMouseMove, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKeyDown, true);

    activeOverlayCleanup = () => {
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }

  // =========================================================================
  // MESSAGE HANDLER
  // =========================================================================

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;

    if (message.type === MSG.CS_PING) {
      sendResponse({ ok: true });
      return;
    }

    if (message.type === MSG.CS_COUNTDOWN) {
      runCountdown(message.seconds)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    if (message.type === MSG.CS_COLLECT_META) {
      sendResponse({
        ok: true,
        devMeta: collectDevMetadata(),
        piiRects: detectPiiRects({ originX: 0, originY: 0, relativeToViewport: true })
      });
      return;
    }

    if (message.type === MSG.CS_PREPARE_FULL) {
      prepareCapturePlan(message.options)
        .then((plan) => sendResponse(plan))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    if (message.type === MSG.CS_SCROLL_TO) {
      scrollToStep(message.step)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    if (message.type === MSG.CS_RESTORE) {
      restorePageState();
      cleanupOverlay();
      sendResponse({ ok: true });
      return;
    }

    if (message.type === MSG.CS_START_REGION_PICKER) {
      startRegionPicker();
      sendResponse({ ok: true });
      return;
    }

    if (message.type === MSG.CS_START_ELEMENT_PICKER) {
      startTargetPicker('element');
      sendResponse({ ok: true });
      return;
    }

    if (message.type === MSG.CS_START_SCROLL_PICKER) {
      startTargetPicker('scroll_container');
      sendResponse({ ok: true });
      return;
    }

    if (message.type === MSG.CS_START_ZAP_MODE) {
      startZapMode();
      sendResponse({ ok: true });
      return;
    }

    if (message.type === MSG.CS_FINISH_QUICK_ACTION) {
      finishQuickActionInPage(message.payload)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, fallbackToEditor: true, error: err.message }));
      return true;
    }
  });
})();
