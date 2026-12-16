(() => {
  if (window.__IVD_SCANNER_LOADED__) return;
  window.__IVD_SCANNER_LOADED__ = true;

  const MSG = {
    CS_PING: 'IVD_CS_PING',
    CS_SCAN_MEDIA: 'IVD_CS_SCAN_MEDIA',
    CS_DEEP_SCROLL_SCAN: 'IVD_CS_DEEP_SCROLL_SCAN',
    CS_START_PICKER: 'IVD_CS_START_PICKER',
    CS_PICKED_MEDIA: 'IVD_CS_PICKED_MEDIA'
  };

  let pickerCleanup = null;

  function toAbsUrl(raw) {
    if (!raw) return '';
    const trimmed = String(raw).trim();
    if (!trimmed || trimmed.startsWith('javascript:') || trimmed === '#') return '';
    if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed;
    try {
      return new URL(trimmed, document.baseURI).href;
    } catch {
      return '';
    }
  }

  /**
   * Parses a srcset string and returns the highest-resolution candidate URL.
   */
  function pickBestSrcset(srcset) {
    if (!srcset) return '';
    const parts = srcset.split(',').map((s) => s.trim()).filter(Boolean);
    let bestUrl = '';
    let bestScore = -1;
    for (const p of parts) {
      const tokens = p.split(/\s+/);
      const url = toAbsUrl(tokens[0]);
      if (!url) continue;
      const desc = tokens[1] || '1x';
      let score = 1;
      if (desc.endsWith('w')) score = parseFloat(desc) || 1;
      else if (desc.endsWith('x')) score = (parseFloat(desc) || 1) * 1000;
      if (score >= bestScore) {
        bestScore = score;
        bestUrl = url;
      }
    }
    return bestUrl;
  }

  function extractCssUrls(bgValue) {
    if (!bgValue || bgValue === 'none') return [];
    const urls = [];
    const regex = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;
    let m;
    while ((m = regex.exec(bgValue)) !== null) {
      const abs = toAbsUrl(m[2]);
      if (abs) urls.push(abs);
    }
    return urls;
  }

  function serializeSvg(svgEl) {
    try {
      const clone = svgEl.cloneNode(true);
      if (!clone.getAttribute('xmlns')) {
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      }
      const rect = svgEl.getBoundingClientRect();
      if (!clone.getAttribute('viewBox') && rect.width > 0 && rect.height > 0) {
        clone.setAttribute('viewBox', `0 0 ${Math.round(rect.width)} ${Math.round(rect.height)}`);
      }
      if (!clone.getAttribute('width') && rect.width > 0) clone.setAttribute('width', String(Math.round(rect.width)));
      if (!clone.getAttribute('height') && rect.height > 0) clone.setAttribute('height', String(Math.round(rect.height)));
      return new XMLSerializer().serializeToString(clone);
    } catch {
      return '';
    }
  }

  function collectAllElements(root, out = []) {
    if (!root) return out;
    const nodes = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el.id === 'ivd-picker-root') continue;
      out.push(el);
      if (el.shadowRoot) collectAllElements(el.shadowRoot, out);
    }
    return out;
  }

  function detectKindFromUrl(url) {
    if (!url) return null;
    const lower = url.toLowerCase();
    if (lower.startsWith('data:video/') || /\.(mp4|webm|mov|m4v|ogv|m3u8|mpd)(?:[?#]|$)/.test(lower)) {
      return 'video';
    }
    if (lower.startsWith('data:image/svg') || /\.svg(?:[?#]|$)/.test(lower)) {
      return 'svg';
    }
    if (lower.startsWith('data:image/') || /\.(jpe?g|png|webp|avif|gif|bmp)(?:[?#]|$)/.test(lower)) {
      return 'image';
    }
    return null;
  }

  /**
   * Deep multi-source scanner: <img>, <picture>, srcset, lazy attrs, CSS backgrounds,
   * Shadow DOM, inline <svg>, <video> + <source> + poster, <canvas>, and Performance resources!
   */
  function scanPageMedia() {
    const results = [];
    const seen = new Set();
    let order = 0;

    const addItem = (item) => {
      if (!item.url && !item.svgMarkup) return;
      const dedupeKey = item.svgMarkup
        ? `svg:${item.svgMarkup.length}:${item.svgMarkup.slice(0, 80)}`
        : `${item.kind}:${item.url}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);
      results.push({ ...item, orderIndex: order++ });
    };

    const allEls = collectAllElements(document);

    for (let i = 0; i < allEls.length; i++) {
      const el = allEls[i];
      const tag = el.tagName ? el.tagName.toUpperCase() : '';

      // 1. <img> + srcset + lazy attributes
      if (tag === 'IMG') {
        const bestSrcset = pickBestSrcset(el.getAttribute('srcset') || el.getAttribute('data-srcset'));
        const lazySrc = toAbsUrl(
          el.getAttribute('data-original') ||
          el.getAttribute('data-zoom-image') ||
          el.getAttribute('data-large-src') ||
          el.getAttribute('data-src') ||
          el.getAttribute('data-lazy-src')
        );
        const curSrc = toAbsUrl(el.currentSrc || el.getAttribute('src'));
        const url = bestSrcset || lazySrc || curSrc;
        if (url) {
          const rect = el.getBoundingClientRect();
          const w = el.naturalWidth || Math.round(rect.width) || 0;
          const h = el.naturalHeight || Math.round(rect.height) || 0;
          const kind = detectKindFromUrl(url) === 'svg' ? 'svg' : 'image';
          addItem({
            kind,
            url,
            width: w,
            height: h,
            alt: el.alt || el.title || '',
            source: bestSrcset ? 'srcset' : lazySrc ? 'lazy' : 'img'
          });
        }
        continue;
      }

      // 2. <picture> -> <source srcset>
      if (tag === 'SOURCE') {
        const parentTag = el.parentElement?.tagName?.toUpperCase();
        if (parentTag === 'PICTURE') {
          const best = pickBestSrcset(el.getAttribute('srcset'));
          if (best) {
            const imgSibling = el.parentElement.querySelector('img');
            addItem({
              kind: 'image',
              url: best,
              width: imgSibling?.naturalWidth || 0,
              height: imgSibling?.naturalHeight || 0,
              alt: imgSibling?.alt || '',
              source: 'picture'
            });
          }
        }
        continue;
      }

      // 3. <video> + <source> + poster
      if (tag === 'VIDEO') {
        const rect = el.getBoundingClientRect();
        const w = el.videoWidth || Math.round(rect.width) || 0;
        const h = el.videoHeight || Math.round(rect.height) || 0;
        const duration = Number.isFinite(el.duration) ? Math.round(el.duration) : 0;
        const poster = toAbsUrl(el.getAttribute('poster'));

        const videoUrls = new Set();
        const directSrc = toAbsUrl(el.currentSrc || el.getAttribute('src'));
        if (directSrc && !directSrc.startsWith('blob:')) videoUrls.add(directSrc);
        el.querySelectorAll('source').forEach((s) => {
          const u = toAbsUrl(s.getAttribute('src'));
          if (u && !u.startsWith('blob:')) videoUrls.add(u);
        });

        // Also capture blob video reference as informational if no direct URL exists
        if (videoUrls.size === 0 && directSrc && directSrc.startsWith('blob:')) {
          videoUrls.add(directSrc);
        }

        for (const vUrl of videoUrls) {
          addItem({
            kind: 'video',
            url: vUrl,
            poster: poster || '',
            width: w,
            height: h,
            duration,
            alt: el.getAttribute('aria-label') || el.title || document.title || 'video',
            source: vUrl.startsWith('blob:') ? 'blob-video' : 'video'
          });
        }

        if (poster) {
          addItem({
            kind: 'image',
            url: poster,
            width: w,
            height: h,
            alt: 'video-poster',
            source: 'poster'
          });
        }
        continue;
      }

      // 4. Inline <svg>
      if (tag === 'SVG' && !el.closest('svg:not(:scope)')) {
        const rect = el.getBoundingClientRect();
        if (rect.width >= 20 && rect.height >= 20 && el.children.length > 0) {
          const markup = serializeSvg(el);
          if (markup && markup.length < 150000) {
            const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
            addItem({
              kind: 'svg',
              url: dataUrl,
              svgMarkup: markup,
              width: Math.round(rect.width),
              height: Math.round(rect.height),
              alt: el.getAttribute('aria-label') || el.id || 'vector',
              source: 'inline-svg'
            });
          }
        }
        continue;
      }

      // 5. CSS background-image
      const style = window.getComputedStyle(el);
      if (style.backgroundImage && style.backgroundImage !== 'none' && style.backgroundImage.includes('url(')) {
        const bgUrls = extractCssUrls(style.backgroundImage);
        const rect = el.getBoundingClientRect();
        for (const bgUrl of bgUrls) {
          const kind = detectKindFromUrl(bgUrl) === 'svg' ? 'svg' : 'image';
          addItem({
            kind,
            url: bgUrl,
            width: Math.round(rect.width) || 0,
            height: Math.round(rect.height) || 0,
            alt: el.getAttribute('aria-label') || el.title || '',
            source: 'css-bg'
          });
        }
      }
    }

    // 6. OpenGraph / Meta tags (often contain original HD hero image or video!)
    document.querySelectorAll('meta[property="og:image"], meta[name="twitter:image"], meta[property="og:video"], meta[property="og:video:url"]').forEach((m) => {
      const url = toAbsUrl(m.getAttribute('content'));
      if (!url) return;
      const isVid = (m.getAttribute('property') || '').includes('video');
      addItem({
        kind: isVid ? 'video' : 'image',
        url,
        width: 0,
        height: 0,
        alt: document.title || 'meta-media',
        source: 'meta'
      });
    });

    // 7. Performance Resource Timing API (catches dynamically fetched MP4/WebM/M3U8 & JS-loaded images!)
    try {
      const entries = performance.getEntriesByType('resource');
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const url = toAbsUrl(e.name);
        if (!url || url.startsWith('data:')) continue;
        const kind = detectKindFromUrl(url);
        if (kind === 'video') {
          addItem({
            kind: 'video',
            url,
            width: 0,
            height: 0,
            alt: 'network-video',
            source: 'network'
          });
        } else if (kind === 'image' && (e.initiatorType === 'img' || e.initiatorType === 'css' || e.initiatorType === 'fetch' || e.initiatorType === 'xmlhttprequest')) {
          addItem({
            kind: 'image',
            url,
            width: 0,
            height: 0,
            alt: '',
            source: 'network'
          });
        }
      }
    } catch {
      // ignore
    }

    return {
      ok: true,
      pageUrl: location.href,
      pageTitle: document.title || location.hostname,
      scannedAt: Date.now(),
      items: results
    };
  }

  /**
   * 1-Click Deep Scroll Scan: gently scrolls down through lazy-loaded sections, then restores scroll & scans!
   */
  async function runDeepScrollScan() {
    const origX = window.scrollX;
    const origY = window.scrollY;
    const totalH = Math.min(
      Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0),
      window.innerHeight * 10
    );
    const step = Math.max(300, Math.round(window.innerHeight * 0.85));

    try {
      for (let y = 0; y < totalH; y += step) {
        window.scrollTo({ top: y, behavior: 'instant' });
        await new Promise((r) => setTimeout(r, 220));
      }
    } finally {
      window.scrollTo({ left: origX, top: origY, behavior: 'instant' });
    }
    await new Promise((r) => setTimeout(r, 180));
    return scanPageMedia();
  }

  /**
   * 1-Click In-Page Media Picker: Hover & click any image, video, SVG or CSS background to download immediately!
   */
  function extractMediaFromElement(el) {
    if (!el || el.nodeType !== 1) return null;
    let cur = el;
    for (let depth = 0; depth < 6 && cur && cur !== document.body; depth++) {
      const tag = cur.tagName.toUpperCase();
      if (tag === 'IMG') {
        const url = pickBestSrcset(cur.getAttribute('srcset')) || toAbsUrl(cur.currentSrc || cur.getAttribute('src'));
        if (url) {
          return {
            el: cur,
            kind: detectKindFromUrl(url) === 'svg' ? 'svg' : 'image',
            url,
            width: cur.naturalWidth || Math.round(cur.getBoundingClientRect().width),
            height: cur.naturalHeight || Math.round(cur.getBoundingClientRect().height),
            alt: cur.alt || cur.title || ''
          };
        }
      }
      if (tag === 'VIDEO') {
        const src = toAbsUrl(cur.currentSrc || cur.getAttribute('src') || cur.querySelector('source')?.getAttribute('src'));
        if (src) {
          return {
            el: cur,
            kind: 'video',
            url: src,
            width: cur.videoWidth || Math.round(cur.getBoundingClientRect().width),
            height: cur.videoHeight || Math.round(cur.getBoundingClientRect().height),
            alt: document.title || 'video'
          };
        }
      }
      if (tag === 'SVG') {
        const markup = serializeSvg(cur);
        if (markup) {
          const rect = cur.getBoundingClientRect();
          return {
            el: cur,
            kind: 'svg',
            url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`,
            svgMarkup: markup,
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            alt: cur.getAttribute('aria-label') || 'vector'
          };
        }
      }
      const bgUrls = extractCssUrls(window.getComputedStyle(cur).backgroundImage);
      if (bgUrls.length > 0) {
        const rect = cur.getBoundingClientRect();
        return {
          el: cur,
          kind: 'image',
          url: bgUrls[0],
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          alt: 'background'
        };
      }
      // Also check direct child img/video if hovering over a transparent click-blocker overlay!
      const childMedia = cur.querySelector(':scope > img, :scope > video, :scope > picture > img');
      if (childMedia && childMedia !== cur) {
        const found = extractMediaFromElement(childMedia);
        if (found) return found;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function cleanupPicker() {
    if (pickerCleanup) {
      pickerCleanup();
      pickerCleanup = null;
    }
    const existing = document.getElementById('ivd-picker-root');
    if (existing) existing.remove();
  }

  function startInPagePicker() {
    cleanupPicker();
    const root = document.createElement('div');
    root.id = 'ivd-picker-root';

    const hint = document.createElement('div');
    hint.className = 'ivd-hint';
    hint.textContent = 'Di chuột chọn Ảnh / Video / SVG • Click để tải ngay • Esc hủy';

    const highlight = document.createElement('div');
    highlight.className = 'ivd-highlight';
    highlight.style.display = 'none';

    const badge = document.createElement('div');
    badge.className = 'ivd-badge';
    badge.style.display = 'none';

    root.append(hint, highlight, badge);
    document.documentElement.appendChild(root);

    let currentMedia = null;

    function onMove(e) {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const media = extractMediaFromElement(el);
      currentMedia = media;
      if (!media) {
        highlight.style.display = 'none';
        badge.style.display = 'none';
        return;
      }
      const r = media.el.getBoundingClientRect();
      highlight.style.display = 'block';
      highlight.style.left = `${r.left}px`;
      highlight.style.top = `${r.top}px`;
      highlight.style.width = `${r.width}px`;
      highlight.style.height = `${r.height}px`;

      badge.style.display = 'block';
      badge.textContent = `${media.kind.toUpperCase()} • ${media.width} × ${media.height} px`;
      badge.style.left = `${Math.min(window.innerWidth - 200, Math.max(8, r.left))}px`;
      badge.style.top = `${r.top > 38 ? r.top - 34 : Math.max(58, r.top + 8)}px`;
    }

    function onClick(e) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      const picked = currentMedia;
      cleanupPicker();
      if (picked) {
        const { el: _ignore, ...payload } = picked;
        chrome.runtime.sendMessage({
          type: MSG.CS_PICKED_MEDIA,
          pageUrl: location.href,
          item: payload
        });
      }
    }

    function onKey(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        cleanupPicker();
      }
    }

    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKey, true);

    pickerCleanup = () => {
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;

    if (message.type === MSG.CS_PING) {
      sendResponse({ ok: true });
      return;
    }

    if (message.type === MSG.CS_SCAN_MEDIA) {
      try {
        sendResponse(scanPageMedia());
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
      return;
    }

    if (message.type === MSG.CS_DEEP_SCROLL_SCAN) {
      runDeepScrollScan()
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    if (message.type === MSG.CS_START_PICKER) {
      startInPagePicker();
      sendResponse({ ok: true });
      return;
    }
  });
})();
