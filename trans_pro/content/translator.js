(() => {
  if (window.__TP_CONTENT_LOADED__) return;
  window.__TP_CONTENT_LOADED__ = true;

  const MSG = {
    TRANSLATE_TEXT: 'TP_TRANSLATE_TEXT',
    TRANSLATE_BATCH: 'TP_TRANSLATE_BATCH',
    GET_SETTINGS: 'TP_GET_SETTINGS',
    SAVE_VOCAB_ITEM: 'TP_SAVE_VOCAB_ITEM',
    GET_PAGE_STATUS: 'TP_GET_PAGE_STATUS',
    SET_PAGE_MODE: 'TP_SET_PAGE_MODE',
    TRANSLATE_SELECTION_NOW: 'TP_TRANSLATE_SELECTION_NOW'
  };

  const DEFAULT_SETTINGS = {
    targetLang: 'vi',
    inputTargetLang: 'en',
    selectionPopup: true,
    altHoverTranslate: true,
    tripleSpaceInput: true,
    youtubeBilingual: true,
    protectCode: true,
    engine: 'free'
  };

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'KBD', 'SAMP', 'VAR',
    'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'IFRAME', 'TEXTAREA', 'INPUT',
    'SELECT', 'OPTION', 'BUTTON', 'NAV', 'HEADER', 'FOOTER'
  ]);

  const BLOCK_SELECTOR = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, figcaption, dt, dd, summary';

  const VN_DIACRITIC_RE =
    /[ăâđêôơưĂÂĐÊÔƠƯàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/;

  let settings = { ...DEFAULT_SETTINGS };
  let pageMode = 'original'; // 'original' | 'bilingual' | 'replace'
  let observer = null;
  let batchQueue = [];
  let batchTimer = null;
  let lastHoveredEl = null;
  let altCleanPress = false;
  let inputTranslating = false;
  let toastTimer = null;
  let currentPopData = null;

  // ============================================================================
  // OVERLAY ROOT, POPOVER & TOAST
  // ============================================================================

  let overlayRoot = null;
  let popoverEl = null;
  let toastEl = null;

  function ensureOverlay() {
    if (overlayRoot && document.documentElement.contains(overlayRoot)) return;
    overlayRoot = document.createElement('div');
    overlayRoot.id = 'tp-overlay-root';

    popoverEl = document.createElement('div');
    popoverEl.id = 'tp-popover';
    popoverEl.className = 'tp-hidden';
    popoverEl.innerHTML = `
      <div class="tp-pop-head">
        <span id="tp-pop-lang" class="tp-pop-lang">AUTO → VI</span>
        <div class="tp-pop-actions">
          <button id="tp-btn-speak" class="tp-icon-btn" type="button" title="Đọc phát âm (1.0x)">🔊</button>
          <button id="tp-btn-slow" class="tp-icon-btn" type="button" title="Đọc chậm dễ nghe (0.7x)">🐢</button>
          <button id="tp-btn-copy" class="tp-icon-btn" type="button" title="Sao chép bản dịch">Copy</button>
          <button id="tp-btn-save" class="tp-icon-btn" type="button" title="Lưu vào Sổ Từ Vựng">★</button>
          <button id="tp-btn-close" class="tp-icon-btn" type="button" title="Đóng">×</button>
        </div>
      </div>
      <div class="tp-pop-body">
        <div id="tp-main-trans" class="tp-main-trans">Đang dịch...</div>
        <div id="tp-phonetic" class="tp-phonetic tp-hidden"></div>
        <div id="tp-dict-list" class="tp-dict-list tp-hidden"></div>
      </div>
    `;

    toastEl = document.createElement('div');
    toastEl.id = 'tp-toast';

    overlayRoot.append(popoverEl, toastEl);
    document.documentElement.appendChild(overlayRoot);

    popoverEl.querySelector('#tp-btn-close').addEventListener('click', hidePopover);
    popoverEl.querySelector('#tp-btn-copy').addEventListener('click', () => {
      if (!currentPopData?.translated) return;
      navigator.clipboard.writeText(currentPopData.translated).catch(() => {});
      showToast('Đã sao chép bản dịch');
    });
    popoverEl.querySelector('#tp-btn-speak').addEventListener('click', () => {
      if (!currentPopData) return;
      speakText(currentPopData.source, currentPopData.detectedLang || 'en', 1.0);
    });
    popoverEl.querySelector('#tp-btn-slow').addEventListener('click', () => {
      if (!currentPopData) return;
      speakText(currentPopData.source, currentPopData.detectedLang || 'en', 0.7);
    });
    popoverEl.querySelector('#tp-btn-save').addEventListener('click', async () => {
      if (!currentPopData?.translated) return;
      const btn = popoverEl.querySelector('#tp-btn-save');
      await chrome.runtime.sendMessage({
        type: MSG.SAVE_VOCAB_ITEM,
        item: {
          source: currentPopData.source,
          translated: currentPopData.translated,
          phonetic: currentPopData.phonetic || '',
          sourceLang: currentPopData.detectedLang || 'en',
          targetLang: currentPopData.targetLang || settings.targetLang
        }
      });
      btn.classList.add('is-saved');
      btn.textContent = '★ Đã lưu';
      showToast('Đã lưu vào Sổ Từ Vựng');
    });
  }

  function showToast(msg) {
    ensureOverlay();
    toastEl.textContent = msg;
    toastEl.classList.add('tp-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('tp-show'), 2200);
  }

  function speakText(text, langCode = 'en', rate = 1.0) {
    if (!window.speechSynthesis || !text) return;
    try {
      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(text.slice(0, 400));
      const langMap = {
        en: 'en-US',
        vi: 'vi-VN',
        ja: 'ja-JP',
        'zh-CN': 'zh-CN',
        zh: 'zh-CN',
        ko: 'ko-KR',
        fr: 'fr-FR',
        de: 'de-DE',
        es: 'es-ES'
      };
      utt.lang = langMap[langCode] || langCode || 'en-US';
      utt.rate = rate;
      window.speechSynthesis.speak(utt);
    } catch {
      // ignore
    }
  }

  function hidePopover() {
    if (popoverEl) popoverEl.classList.add('tp-hidden');
  }

  async function openPopoverAt(text, rect) {
    const clean = String(text || '').trim();
    if (!clean) return;
    ensureOverlay();

    const langEl = popoverEl.querySelector('#tp-pop-lang');
    const mainEl = popoverEl.querySelector('#tp-main-trans');
    const phonEl = popoverEl.querySelector('#tp-phonetic');
    const dictEl = popoverEl.querySelector('#tp-dict-list');
    const saveBtn = popoverEl.querySelector('#tp-btn-save');

    langEl.textContent = `AUTO → ${settings.targetLang.toUpperCase()}`;
    mainEl.textContent = 'Đang dịch...';
    phonEl.classList.add('tp-hidden');
    dictEl.classList.add('tp-hidden');
    dictEl.textContent = '';
    saveBtn.classList.remove('is-saved');
    saveBtn.textContent = '★';

    const popW = 348;
    const left = Math.max(12, Math.min(window.innerWidth - popW - 12, (rect?.left || 40)));
    const preferTop = (rect?.bottom || 100) + 10;
    const top = preferTop + 180 > window.innerHeight ? Math.max(12, (rect?.top || 100) - 160) : preferTop;
    popoverEl.style.left = `${left}px`;
    popoverEl.style.top = `${top}px`;
    popoverEl.classList.remove('tp-hidden');

    currentPopData = { source: clean, translated: '' };

    const res = await chrome.runtime
      .sendMessage({
        type: MSG.TRANSLATE_TEXT,
        text: clean,
        options: { autoFlip: true, includeDict: clean.length <= 120 }
      })
      .catch(() => ({ ok: false, error: 'Không kết nối được bộ dịch.' }));

    if (!res?.ok) {
      mainEl.textContent = res?.error || 'Không thể dịch đoạn này.';
      return;
    }

    currentPopData = {
      source: clean,
      translated: res.translated,
      detectedLang: res.detectedLang || 'auto',
      targetLang: res.targetLang || settings.targetLang,
      phonetic: res.phonetic || ''
    };

    langEl.textContent = `${(res.detectedLang || 'auto').toUpperCase()} → ${(res.targetLang || 'vi').toUpperCase()}`;
    mainEl.textContent = res.translated;

    if (res.phonetic) {
      phonEl.textContent = `/${res.phonetic}/`;
      phonEl.classList.remove('tp-hidden');
    }

    if (Array.isArray(res.dict) && res.dict.length > 0) {
      dictEl.textContent = '';
      for (const entry of res.dict.slice(0, 3)) {
        const row = document.createElement('div');
        row.className = 'tp-dict-row';
        const pos = document.createElement('span');
        pos.className = 'tp-dict-pos';
        pos.textContent = entry.pos;
        const terms = document.createTextNode(entry.terms.join(', '));
        row.append(pos, terms);
        dictEl.appendChild(row);
      }
      dictEl.classList.remove('tp-hidden');
    }
  }

  // ============================================================================
  // 1. BILINGUAL FULL-PAGE TRANSLATOR (Code-Safe + IntersectionObserver Batching)
  // ============================================================================

  function extractCleanBlockText(el) {
    if (!el) return '';
    // Clone lightly and strip our own node + inline code if protectCode is ON?
    // Better: keep inline code text in backticks so translator-core protects it verbatim!
    let text = '';
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        text += node.textContent;
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.classList?.contains('tp-bilingual-node')) continue;
        if (SKIP_TAGS.has(node.tagName)) {
          if (node.tagName === 'CODE' || node.tagName === 'KBD') {
            text += ` \`${node.textContent.trim()}\` `;
          }
          continue;
        }
        text += node.textContent;
      }
    }
    return text.replace(/\s+/g, ' ').trim();
  }

  const HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'SUMMARY', 'FIGCAPTION', 'DT', 'TH']);

  function isLightColor(rgbStr = '') {
    const m = rgbStr.match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/i);
    if (!m) return false;
    const lum = (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255;
    return lum > 0.65;
  }

  function isMetadataNoise(text) {
    if (/^[\d\s.,:%$€₫+\-/*()[\]{}<>@#!?|—–-]+$/.test(text)) return true;
    if (/^v?\d+\.\d+(?:\.\d+)?(?:-[a-z0-9.]+)?$/i.test(text)) return true;
    if (/^\d+\s*(?:min|mins|minute|minutes|sec|hr|hrs|phút|giờ)(?:\s+read)?$/i.test(text)) return true;
    if (/^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{2,4}$/i.test(text)) return true;
    if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(text)) return true;
    return false;
  }

  function applyElementTypography(el, node) {
    const cs = getComputedStyle(el);
    const fsNum = parseFloat(cs.fontSize) || 15;
    const isHeading = HEADING_TAGS.has(el.tagName);
    node.style.setProperty('--tp-fs', cs.fontSize || '15px');
    node.style.setProperty('--tp-fw', cs.fontWeight || '400');
    node.style.setProperty('--tp-lh', cs.lineHeight === 'normal' ? '1.45' : cs.lineHeight);
    node.style.setProperty('--tp-ls', cs.letterSpacing || 'normal');
    node.style.setProperty('--tp-color', cs.color || 'hsl(215, 32%, 15%)');
    node.style.setProperty('--tp-bilingual-fs', isHeading ? `${Math.max(15, Math.round(fsNum * 0.62))}px` : '0.94em');
    node.style.setProperty('--tp-bilingual-fw', isHeading ? '700' : '400');
    if (isLightColor(cs.color)) {
      node.classList.add('tp-on-dark');
    }
  }

  function isTranslatableBlock(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (SKIP_TAGS.has(el.tagName)) return false;
    if (el.closest('#tp-overlay-root, pre, code, [contenteditable="true"], nav, .tp-bilingual-node')) return false;
    if (el.dataset.tpTranslated === '1' || el.dataset.tpPending === '1') return false;

    const text = extractCleanBlockText(el);
    const minLen = HEADING_TAGS.has(el.tagName) ? 3 : 6;
    if (text.length < minLen) return false;
    if (isMetadataNoise(text)) return false;
    // Skip if already Vietnamese when targetLang is vi
    if (settings.targetLang === 'vi' && VN_DIACRITIC_RE.test(text)) return false;
    // Avoid duplicating parent blocks that wrap child <p>/<li> blocks
    if (el.querySelector('p, blockquote, h1, h2, h3, h4')) return false;
    return true;
  }

  function flushBatchQueue() {
    if (batchQueue.length === 0) return;
    const chunk = [];
    let charCount = 0;
    while (batchQueue.length > 0 && chunk.length < 8 && charCount < 2200) {
      const item = batchQueue.shift();
      if (!document.contains(item.el)) continue;
      chunk.push(item);
      charCount += item.text.length;
    }
    if (batchQueue.length > 0) {
      batchTimer = setTimeout(flushBatchQueue, 60);
    } else {
      batchTimer = null;
    }

    if (chunk.length === 0) return;

    chrome.runtime
      .sendMessage({
        type: MSG.TRANSLATE_BATCH,
        items: chunk.map((c) => c.text),
        options: { targetLang: settings.targetLang, protectCode: settings.protectCode }
      })
      .then((res) => {
        if (!res?.ok || !Array.isArray(res.translations)) {
          chunk.forEach((c) => {
            c.node.remove();
            delete c.el.dataset.tpPending;
          });
          return;
        }
        chunk.forEach((c, idx) => {
          const translated = (res.translations[idx] || '').trim();
          delete c.el.dataset.tpPending;
          if (!translated || translated.toLowerCase() === c.text.toLowerCase()) {
            c.node.remove();
            return;
          }
          c.node.classList.remove('tp-loading');
          c.node.textContent = translated;
          c.el.dataset.tpTranslated = '1';
        });
      })
      .catch(() => {
        chunk.forEach((c) => {
          c.node.remove();
          delete c.el.dataset.tpPending;
        });
      });
  }

  function enqueueBlockTranslation(el) {
    if (!isTranslatableBlock(el)) return;
    const text = extractCleanBlockText(el);
    if (!text) return;

    el.dataset.tpPending = '1';
    const node = document.createElement('span');
    node.className = 'tp-bilingual-node tp-loading';
    applyElementTypography(el, node);
    node.textContent = 'Đang dịch...';
    el.appendChild(node);

    batchQueue.push({ el, text, node });
    if (!batchTimer) {
      batchTimer = setTimeout(flushBatchQueue, 35);
    }
  }

  function startPageTranslation() {
    if (!observer) {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              observer.unobserve(entry.target);
              enqueueBlockTranslation(entry.target);
            }
          }
        },
        { rootMargin: '320px 0px' }
      );
    }

    const blocks = document.querySelectorAll(BLOCK_SELECTOR);
    for (const el of blocks) {
      if (isTranslatableBlock(el)) {
        observer.observe(el);
      }
    }
  }

  function setPageMode(nextMode) {
    if (nextMode === 'toggle-bilingual') {
      pageMode = pageMode === 'bilingual' ? 'original' : 'bilingual';
    } else if (nextMode === 'cycle') {
      pageMode = pageMode === 'original' ? 'bilingual' : pageMode === 'bilingual' ? 'replace' : 'original';
    } else if (['original', 'bilingual', 'replace'].includes(nextMode)) {
      pageMode = nextMode;
    }

    document.documentElement.classList.remove('tp-mode-original', 'tp-mode-bilingual', 'tp-mode-replace');
    document.documentElement.classList.add(`tp-mode-${pageMode}`);

    if (pageMode === 'bilingual' || pageMode === 'replace') {
      startPageTranslation();
      showToast(pageMode === 'bilingual' ? 'Đã bật Dịch Song Ngữ' : 'Chế độ Chỉ bản dịch');
    } else {
      if (observer) observer.disconnect();
      showToast('Đã trở về văn bản gốc');
    }
    return pageMode;
  }

  // ============================================================================
  // 2. HOVER + PRESS ALT (0-Selection Instant Paragraph Translate)
  // ============================================================================

  document.addEventListener(
    'mouseover',
    (e) => {
      if (!settings.altHoverTranslate) return;
      lastHoveredEl = e.target;
    },
    { passive: true }
  );

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Alt' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      altCleanPress = true;
    } else {
      altCleanPress = false;
    }

    // Alt+Enter inside an input triggers instant input translation
    if (e.altKey && e.key === 'Enter' && settings.tripleSpaceInput) {
      const target = e.target;
      if (isEditableTarget(target)) {
        e.preventDefault();
        triggerInputTranslate(target, { stripTripleSpace: false });
      }
    }

    if (e.key === 'Escape') {
      hidePopover();
    }
  });

  document.addEventListener('keyup', (e) => {
    if (e.key !== 'Alt' || !altCleanPress || !settings.altHoverTranslate) return;
    altCleanPress = false;
    if (!lastHoveredEl || lastHoveredEl.closest?.('#tp-overlay-root')) return;

    const block = lastHoveredEl.closest?.(BLOCK_SELECTOR) || lastHoveredEl;
    if (!block || SKIP_TAGS.has(block.tagName)) return;

    // Toggle off if already translated via Alt
    const existing = block.querySelector(':scope > .tp-bilingual-node');
    if (existing) {
      existing.remove();
      delete block.dataset.tpTranslated;
      return;
    }

    const text = extractCleanBlockText(block);
    if (text.length < 3) return;
    if (document.documentElement.classList.contains('tp-mode-original')) {
      document.documentElement.classList.remove('tp-mode-original');
    }

    const node = document.createElement('span');
    node.className = 'tp-bilingual-node tp-loading';
    applyElementTypography(block, node);
    node.textContent = 'Đang dịch...';
    block.appendChild(node);

    chrome.runtime
      .sendMessage({
        type: MSG.TRANSLATE_TEXT,
        text,
        options: { autoFlip: true, protectCode: settings.protectCode }
      })
      .then((res) => {
        if (!res?.ok || !res.translated) {
          node.remove();
          return;
        }
        node.classList.remove('tp-loading');
        node.textContent = res.translated;
        block.dataset.tpTranslated = '1';
      })
      .catch(() => node.remove());
  });

  // ============================================================================
  // 3. IN-INPUT TRIPLE-SPACE (Type Vietnamese + Space×3 -> Instant English!)
  // ============================================================================

  function isEditableTarget(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (el.closest('#tp-overlay-root, .monaco-editor, .CodeMirror, pre, code')) return false;
    if (el.tagName === 'TEXTAREA') return !el.disabled && !el.readOnly;
    if (el.tagName === 'INPUT') {
      const t = (el.type || 'text').toLowerCase();
      return ['text', 'search'].includes(t) && !el.disabled && !el.readOnly;
    }
    return el.isContentEditable;
  }

  function setNativeInputValue(el, nextValue) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && typeof desc.set === 'function') {
      desc.set.call(el, nextValue);
    } else {
      el.value = nextValue;
    }
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  }

  function replaceContentEditableText(el, nextText) {
    el.focus();
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
    const ok = document.execCommand('insertText', false, nextText);
    if (!ok) {
      el.textContent = nextText;
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    }
  }

  async function triggerInputTranslate(el, { stripTripleSpace = true } = {}) {
    if (inputTranslating) return;
    const isCE = el.isContentEditable;
    const raw = isCE ? el.innerText || el.textContent || '' : el.value || '';
    const cleaned = stripTripleSpace ? raw.slice(0, -3).trim() : raw.trim();
    if (cleaned.length < 2) return;

    inputTranslating = true;
    showToast('Đang dịch ô nhập liệu...');

    try {
      const targetLang = VN_DIACRITIC_RE.test(cleaned)
        ? settings.inputTargetLang || 'en'
        : settings.inputTargetLang || 'en';
      const res = await chrome.runtime.sendMessage({
        type: MSG.TRANSLATE_TEXT,
        text: cleaned,
        options: { targetLang, protectCode: settings.protectCode }
      });
      if (res?.ok && res.translated) {
        if (isCE) {
          replaceContentEditableText(el, res.translated);
        } else {
          setNativeInputValue(el, res.translated);
        }
        showToast(`✓ Đã dịch sang ${targetLang.toUpperCase()} (Ctrl+Z hoàn tác)`);
      } else {
        showToast(res?.error || 'Không thể dịch lúc này');
      }
    } finally {
      inputTranslating = false;
    }
  }

  document.addEventListener(
    'input',
    (e) => {
      if (!settings.tripleSpaceInput || inputTranslating) return;
      const el = e.target;
      if (!isEditableTarget(el)) return;
      const raw = el.isContentEditable ? el.innerText || el.textContent || '' : el.value || '';
      if (!raw.endsWith('   ')) return;
      const trimmed = raw.slice(0, -3).trim();
      if (trimmed.length < 2 || /^https?:\/\/\S+$/.test(trimmed)) return;
      triggerInputTranslate(el, { stripTripleSpace: true });
    },
    true
  );

  // ============================================================================
  // 4. INSTANT SELECTION POPOVER
  // ============================================================================

  document.addEventListener('mouseup', (e) => {
    if (popoverEl && popoverEl.contains(e.target)) return;
    if (!settings.selectionPopup) return;
    if (e.target && isEditableTarget(e.target)) return;

    setTimeout(() => {
      const sel = window.getSelection();
      const text = sel ? sel.toString().trim() : '';
      if (!text || text.length > 1500) {
        hidePopover();
        return;
      }
      if (!sel.rangeCount) return;
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      openPopoverAt(text, rect);
    }, 10);
  });

  document.addEventListener('mousedown', (e) => {
    if (popoverEl && !popoverEl.classList.contains('tp-hidden') && !popoverEl.contains(e.target)) {
      hidePopover();
    }
  });

  // ============================================================================
  // 5. YOUTUBE 0-CLICK BILINGUAL SUBTITLES
  // ============================================================================

  let ytOverlay = null;
  let ytLastCaption = '';
  let ytObserver = null;

  function setupYouTubeBilingualSubs() {
    if (!location.hostname.includes('youtube.com')) return;
    if (ytObserver) return;

    let debounceTimer = null;

    const updateYtCaption = () => {
      if (!settings.youtubeBilingual) {
        if (ytOverlay) ytOverlay.classList.add('tp-hidden');
        return;
      }
      const player = document.querySelector('#movie_player, .html5-video-player');
      if (!player) return;

      const segments = Array.from(player.querySelectorAll('.ytp-caption-segment'));
      const rawText = segments.map((s) => s.textContent.trim()).filter(Boolean).join(' ').trim();

      if (!rawText) {
        ytLastCaption = '';
        if (ytOverlay) ytOverlay.classList.add('tp-hidden');
        return;
      }
      if (rawText === ytLastCaption) return;
      ytLastCaption = rawText;

      if (!ytOverlay || !player.contains(ytOverlay)) {
        ytOverlay = document.createElement('div');
        ytOverlay.id = 'tp-yt-sub-overlay';
        ytOverlay.innerHTML = '<div class="tp-yt-en"></div><div class="tp-yt-vi"></div>';
        player.appendChild(ytOverlay);
      }

      // Render clickable English words for instant lookup
      const enWrap = ytOverlay.querySelector('.tp-yt-en');
      const viWrap = ytOverlay.querySelector('.tp-yt-vi');
      enWrap.textContent = '';
      for (const word of rawText.split(/(\s+)/)) {
        if (/^\s+$/.test(word)) {
          enWrap.appendChild(document.createTextNode(word));
        } else {
          const span = document.createElement('span');
          span.className = 'tp-yt-word';
          span.textContent = word;
          span.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const vid = player.querySelector('video');
            if (vid && !vid.paused) vid.pause();
            const cleanWord = word.replace(/^[^A-Za-z0-9À-ỹ]+|[^A-Za-z0-9À-ỹ]+$/g, '');
            if (cleanWord) openPopoverAt(cleanWord, span.getBoundingClientRect());
          });
          enWrap.appendChild(span);
        }
      }

      ytOverlay.classList.remove('tp-hidden');

      if (settings.targetLang === 'vi' && VN_DIACRITIC_RE.test(rawText)) {
        viWrap.textContent = '';
        return;
      }

      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(async () => {
        const res = await chrome.runtime
          .sendMessage({
            type: MSG.TRANSLATE_TEXT,
            text: rawText,
            options: { targetLang: settings.targetLang, protectCode: false, forceFree: true }
          })
          .catch(() => null);
        if (res?.ok && ytLastCaption === rawText && ytOverlay) {
          viWrap.textContent = res.translated;
        }
      }, 45);
    };

    ytObserver = new MutationObserver(updateYtCaption);
    ytObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  // ============================================================================
  // INIT & MESSAGE LISTENER
  // ============================================================================

  async function loadSettingsAndInit() {
    const res = await chrome.runtime.sendMessage({ type: MSG.GET_SETTINGS }).catch(() => null);
    if (res?.ok && res.settings) {
      settings = { ...DEFAULT_SETTINGS, ...res.settings };
    }
    setupYouTubeBilingualSubs();

    // Auto-translate domain if user pinned this host
    const host = (location.hostname || '').replace(/^www\./, '').toLowerCase();
    const stored = await chrome.storage.local.get(['tp_auto_domains_v1']).catch(() => ({}));
    const autoDomains = stored.tp_auto_domains_v1 || {};
    if (host && autoDomains[host]) {
      setPageMode('bilingual');
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.tp_settings_v1?.newValue) {
      settings = { ...DEFAULT_SETTINGS, ...changes.tp_settings_v1.newValue };
      if (!settings.youtubeBilingual && ytOverlay) {
        ytOverlay.classList.add('tp-hidden');
      }
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === MSG.GET_PAGE_STATUS) {
      sendResponse({
        ok: true,
        mode: pageMode,
        host: (location.hostname || '').replace(/^www\./, '').toLowerCase()
      });
      return;
    }

    if (msg.type === MSG.SET_PAGE_MODE) {
      const mode = setPageMode(msg.mode || 'toggle-bilingual');
      sendResponse({ ok: true, mode });
      return;
    }

    if (msg.type === MSG.TRANSLATE_SELECTION_NOW) {
      const sel = window.getSelection();
      const text = (msg.text || sel?.toString() || '').trim();
      const rect = sel && sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : { left: 60, top: 80, bottom: 100 };
      if (text) openPopoverAt(text, rect);
      sendResponse({ ok: true });
      return;
    }
  });

  loadSettingsAndInit();
})();
