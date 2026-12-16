(() => {
  if (window.__CSS_XRAY_PRO_INIT__) {
    return;
  }
  window.__CSS_XRAY_PRO_INIT__ = true;

  const DEFAULT_OPTIONS = {
    showBoxModel: true,
    showTailwind: true,
    showRuler: true
  };

  let tw = null;
  let active = false;
  let options = { ...DEFAULT_OPTIONS };
  let hoveredEl = null;
  let lockedEl = null;
  let lastMouse = { x: 0, y: 0 };
  let toastTimer = null;

  let rootEl = null;
  let boxLayerEl = null;
  let rulerLayerEl = null;
  let cardEl = null;
  let actionBarEl = null;
  let toastEl = null;

  async function ensureMapper() {
    if (tw) return tw;
    tw = await import(chrome.runtime.getURL('lib/tailwind-mapper.js'));
    return tw;
  }

  function createEl(tag, className, id) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (id) el.id = id;
    return el;
  }

  function buildOverlay() {
    if (rootEl && document.documentElement.contains(rootEl)) return;
    rootEl = createEl('div', '', 'css-xray-root');
    boxLayerEl = createEl('div', 'xray-layer');
    rulerLayerEl = createEl('div', 'xray-layer');
    cardEl = createEl('div', 'xray-card');
    cardEl.style.display = 'none';

    actionBarEl = createEl('div', '', 'css-xray-action-bar');
    actionBarEl.style.display = 'none';
    actionBarEl.innerHTML = [
      '<button type="button" class="xray-btn-primary" data-act="copy-tw">Copy Tailwind</button>',
      '<button type="button" data-act="copy-css">Copy CSS</button>',
      '<button type="button" data-act="copy-hex">Copy #HEX</button>',
      '<button type="button" data-act="parent">↑ Cha</button>',
      '<button type="button" class="xray-btn-exit" data-act="exit">Esc thoát</button>'
    ].join('');

    actionBarEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      handleBarAction(btn.dataset.act);
    });

    toastEl = createEl('div', 'xray-toast');
    toastEl.style.display = 'none';

    rootEl.append(boxLayerEl, rulerLayerEl, cardEl, actionBarEl, toastEl);
    document.documentElement.appendChild(rootEl);
  }

  function removeOverlay() {
    if (rootEl && rootEl.parentNode) {
      rootEl.parentNode.removeChild(rootEl);
    }
    rootEl = null;
    boxLayerEl = null;
    rulerLayerEl = null;
    cardEl = null;
    actionBarEl = null;
    toastEl = null;
  }

  function showToast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.style.display = 'none';
    }, 1800);
  }

  async function copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`Đã chép ${label}`);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(`Đã chép ${label}`);
    }
  }

  function getElementDescriptor(el) {
    const tag = el.tagName.toLowerCase();
    const id = el.id ? `#${el.id}` : '';
    const classes = typeof el.className === 'string'
      ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((c) => `.${c}`).join('')
      : '';
    return { tag, suffix: `${id}${classes}` };
  }

  function extractCssSnippet(el) {
    const cs = getComputedStyle(el);
    const lines = [
      `font-family: ${cs.fontFamily};`,
      `font-size: ${cs.fontSize};`,
      `font-weight: ${cs.fontWeight};`,
      `line-height: ${cs.lineHeight};`,
      `color: ${cs.color};`
    ];
    const bg = tw.parseColorToRgb(cs.backgroundColor);
    if (bg && bg.a > 0.05) lines.push(`background-color: ${cs.backgroundColor};`);
    const pad = tw.formatBoxShorthand(cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft);
    if (pad !== '0') lines.push(`padding: ${pad};`);
    const mar = tw.formatBoxShorthand(cs.marginTop, cs.marginRight, cs.marginBottom, cs.marginLeft);
    if (mar !== '0') lines.push(`margin: ${mar};`);
    const rad = Math.round(tw.parsePx(cs.borderTopLeftRadius));
    if (rad > 0) lines.push(`border-radius: ${rad}px;`);
    return lines.join('\n');
  }

  function getPrimaryHex(el) {
    const cs = getComputedStyle(el);
    const bg = tw.parseColorToRgb(cs.backgroundColor);
    if (bg && bg.a > 0.05) {
      return tw.rgbToHex(bg.r, bg.g, bg.b);
    }
    const fg = tw.parseColorToRgb(cs.color);
    return fg ? tw.rgbToHex(fg.r, fg.g, fg.b) : '#000000';
  }

  function handleBarAction(act) {
    if (act === 'exit') {
      deactivate();
      return;
    }
    if (!lockedEl) return;

    if (act === 'copy-tw') {
      const classes = tw.computedStylesToTailwind(getComputedStyle(lockedEl)).join(' ');
      copyText(classes || 'block', 'Tailwind CSS');
      return;
    }
    if (act === 'copy-css') {
      copyText(extractCssSnippet(lockedEl), 'CSS');
      return;
    }
    if (act === 'copy-hex') {
      const hex = getPrimaryHex(lockedEl);
      copyText(hex, hex);
      return;
    }
    if (act === 'parent') {
      const parent = lockedEl.parentElement;
      if (parent && parent !== document.documentElement && parent !== document.body) {
        lockedEl = parent;
        hoveredEl = parent;
        render();
        showToast(`Đã chọn phần tử cha <${parent.tagName.toLowerCase()}>`);
      } else {
        showToast('Đã ở cấp cao nhất');
      }
    }
  }

  function addStrip(parent, className, left, top, width, height) {
    if (width <= 0.5 || height <= 0.5) return;
    const d = createEl('div', className);
    d.style.left = `${left}px`;
    d.style.top = `${top}px`;
    d.style.width = `${width}px`;
    d.style.height = `${height}px`;
    parent.appendChild(d);
  }

  function renderBoxModel(el) {
    const rect = el.getBoundingClientRect();
    const cs = getComputedStyle(el);

    const pt = tw.parsePx(cs.paddingTop);
    const pr = tw.parsePx(cs.paddingRight);
    const pb = tw.parsePx(cs.paddingBottom);
    const pl = tw.parsePx(cs.paddingLeft);

    const mt = Math.max(0, tw.parsePx(cs.marginTop));
    const mr = Math.max(0, tw.parsePx(cs.marginRight));
    const mb = Math.max(0, tw.parsePx(cs.marginBottom));
    const ml = Math.max(0, tw.parsePx(cs.marginLeft));

    const bt = tw.parsePx(cs.borderTopWidth);
    const br = tw.parsePx(cs.borderRightWidth);
    const bb = tw.parsePx(cs.borderBottomWidth);
    const bl = tw.parsePx(cs.borderLeftWidth);

    if (options.showBoxModel) {
      // Margin strips (amber)
      addStrip(boxLayerEl, 'xray-box-margin', rect.left - ml, rect.top - mt, rect.width + ml + mr, mt);
      addStrip(boxLayerEl, 'xray-box-margin', rect.left - ml, rect.bottom, rect.width + ml + mr, mb);
      addStrip(boxLayerEl, 'xray-box-margin', rect.left - ml, rect.top, ml, rect.height);
      addStrip(boxLayerEl, 'xray-box-margin', rect.right, rect.top, mr, rect.height);

      // Padding strips (emerald)
      const innerL = rect.left + bl;
      const innerT = rect.top + bt;
      const innerW = Math.max(0, rect.width - bl - br);
      const innerH = Math.max(0, rect.height - bt - bb);
      addStrip(boxLayerEl, 'xray-box-padding', innerL, innerT, innerW, pt);
      addStrip(boxLayerEl, 'xray-box-padding', innerL, innerT + innerH - pb, innerW, pb);
      addStrip(boxLayerEl, 'xray-box-padding', innerL, innerT + pt, pl, Math.max(0, innerH - pt - pb));
      addStrip(boxLayerEl, 'xray-box-padding', innerL + innerW - pr, innerT + pt, pr, Math.max(0, innerH - pt - pb));
    }

    // Content box (blue)
    const contentL = rect.left + bl + (options.showBoxModel ? pl : 0);
    const contentT = rect.top + bt + (options.showBoxModel ? pt : 0);
    const contentW = Math.max(1, rect.width - bl - br - (options.showBoxModel ? pl + pr : 0));
    const contentH = Math.max(1, rect.height - bt - bb - (options.showBoxModel ? pt + pb : 0));
    addStrip(boxLayerEl, 'xray-box-content', contentL, contentT, contentW, contentH);
  }

  function renderLockedOutline(el) {
    const rect = el.getBoundingClientRect();
    const outline = createEl('div', 'xray-locked-outline');
    outline.style.left = `${rect.left}px`;
    outline.style.top = `${rect.top}px`;
    outline.style.width = `${rect.width}px`;
    outline.style.height = `${rect.height}px`;

    const badge = createEl('div', 'xray-locked-tag');
    badge.textContent = `Đã khóa · ${Math.round(rect.width)}×${Math.round(rect.height)}`;
    outline.appendChild(badge);
    boxLayerEl.appendChild(outline);
  }

  function renderDistanceRuler(baseEl, targetEl) {
    if (!options.showRuler || !baseEl || !targetEl || baseEl === targetEl) return;
    const rectA = baseEl.getBoundingClientRect();
    const rectB = targetEl.getBoundingClientRect();

    // Target outline
    addStrip(rulerLayerEl, 'xray-target-outline', rectB.left, rectB.top, rectB.width, rectB.height);

    const { lines, guides } = tw.computeElementDistances(rectA, rectB);
    if (!lines.length && !guides.length) return;

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'xray-ruler-svg');

    for (const g of guides) {
      const line = document.createElementNS(svgNS, 'line');
      line.setAttribute('x1', String(g.x1));
      line.setAttribute('y1', String(g.y1));
      line.setAttribute('x2', String(g.x2));
      line.setAttribute('y2', String(g.y2));
      line.setAttribute('stroke', '#94a3b8');
      line.setAttribute('stroke-width', '1');
      line.setAttribute('stroke-dasharray', '4 3');
      svg.appendChild(line);
    }

    for (const m of lines) {
      const line = document.createElementNS(svgNS, 'line');
      line.setAttribute('x1', String(m.x1));
      line.setAttribute('y1', String(m.y1));
      line.setAttribute('x2', String(m.x2));
      line.setAttribute('y2', String(m.y2));
      line.setAttribute('stroke', '#e11d48');
      line.setAttribute('stroke-width', '1.75');
      svg.appendChild(line);

      // End ticks
      const tick = 4;
      const ends = [[m.x1, m.y1], [m.x2, m.y2]];
      for (const [ex, ey] of ends) {
        const tLine = document.createElementNS(svgNS, 'line');
        if (m.orientation === 'h') {
          tLine.setAttribute('x1', String(ex));
          tLine.setAttribute('y1', String(ey - tick));
          tLine.setAttribute('x2', String(ex));
          tLine.setAttribute('y2', String(ey + tick));
        } else {
          tLine.setAttribute('x1', String(ex - tick));
          tLine.setAttribute('y1', String(ey));
          tLine.setAttribute('x2', String(ex + tick));
          tLine.setAttribute('y2', String(ey));
        }
        tLine.setAttribute('stroke', '#e11d48');
        tLine.setAttribute('stroke-width', '1.75');
        svg.appendChild(tLine);
      }

      const pill = createEl('div', 'xray-dist-pill');
      pill.textContent = m.label;
      pill.style.left = `${(m.x1 + m.x2) / 2}px`;
      pill.style.top = `${(m.y1 + m.y2) / 2}px`;
      rulerLayerEl.appendChild(pill);
    }

    rulerLayerEl.prepend(svg);
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (ch) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
  }

  function renderInspectorCard(el) {
    const rect = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const { tag, suffix } = getElementDescriptor(el);

    const fontName = cs.fontFamily.split(',')[0].replace(/['"]/g, '').trim();
    const fontSize = `${Math.round(tw.parsePx(cs.fontSize))}px`;
    const lineHeight = cs.lineHeight === 'normal'
      ? 'normal'
      : `${Math.round(tw.parsePx(cs.lineHeight))}px`;

    const fgRgb = tw.parseColorToRgb(cs.color);
    const fgHex = fgRgb ? tw.rgbToHex(fgRgb.r, fgRgb.g, fgRgb.b) : '#000000';
    const bgRgb = tw.parseColorToRgb(cs.backgroundColor);
    const hasBg = bgRgb && bgRgb.a > 0.05;
    const bgHex = hasBg ? tw.rgbToHex(bgRgb.r, bgRgb.g, bgRgb.b) : 'transparent';

    const pad = tw.formatBoxShorthand(cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft);
    const mar = tw.formatBoxShorthand(cs.marginTop, cs.marginRight, cs.marginBottom, cs.marginLeft);
    const rad = `${Math.round(tw.parsePx(cs.borderTopLeftRadius))}px`;

    const twClasses = options.showTailwind ? tw.computedStylesToTailwind(cs) : [];

    cardEl.innerHTML = `
      <div class="xray-card-head">
        <div class="xray-selector">
          <span class="xray-selector-tag">${escapeHtml(tag)}</span><span class="xray-selector-cls">${escapeHtml(suffix)}</span>
        </div>
        <div class="xray-size-pill">${Math.round(rect.width)} × ${Math.round(rect.height)} px</div>
      </div>
      <div class="xray-grid">
        <div class="xray-row">
          <span class="xray-key">Font</span>
          <span class="xray-val">${escapeHtml(fontName)} · ${fontSize} · ${escapeHtml(cs.fontWeight)} · ${lineHeight}</span>
        </div>
        <div class="xray-row">
          <span class="xray-key">Màu sắc</span>
          <span class="xray-val xray-swatch-group">
            <span class="xray-swatch-item"><i class="xray-swatch" style="background:${fgHex}"></i>${fgHex}</span>
            ${hasBg ? `<span class="xray-swatch-item"><i class="xray-swatch" style="background:${bgHex}"></i>${bgHex}</span>` : ''}
          </span>
        </div>
        <div class="xray-row">
          <span class="xray-key">Padding / Margin</span>
          <span class="xray-val">${pad} / ${mar}</span>
        </div>
        <div class="xray-row">
          <span class="xray-key">Bo góc</span>
          <span class="xray-val">${rad}</span>
        </div>
      </div>
      ${options.showTailwind && twClasses.length ? `
        <div class="xray-tw-box">
          <div class="xray-tw-label">Gợi ý Tailwind CSS</div>
          <div class="xray-tw-code">${escapeHtml(twClasses.join(' '))}</div>
        </div>
      ` : ''}
      <div class="xray-card-hint">
        <span>${lockedEl ? 'Rê chuột vào phần tử khác để đo khoảng cách' : 'Click để khóa & đo khoảng cách'}</span>
        <span>Esc thoát</span>
      </div>
    `;

    cardEl.style.display = 'flex';
    const cardW = cardEl.offsetWidth || 320;
    const cardH = cardEl.offsetHeight || 200;
    const padEdge = 12;

    let x = lastMouse.x + 18;
    let y = lastMouse.y + 18;
    if (x + cardW + padEdge > window.innerWidth) {
      x = Math.max(padEdge, lastMouse.x - cardW - 18);
    }
    if (y + cardH + padEdge > window.innerHeight) {
      y = Math.max(padEdge, window.innerHeight - cardH - padEdge);
    }
    cardEl.style.left = `${x}px`;
    cardEl.style.top = `${y}px`;
  }

  function renderActionBar(el) {
    if (!el) {
      actionBarEl.style.display = 'none';
      return;
    }
    const rect = el.getBoundingClientRect();
    actionBarEl.style.display = 'inline-flex';
    const barW = actionBarEl.offsetWidth || 360;
    const barH = actionBarEl.offsetHeight || 40;
    const padEdge = 10;

    let left = rect.left;
    if (left + barW + padEdge > window.innerWidth) {
      left = Math.max(padEdge, window.innerWidth - barW - padEdge);
    }
    left = Math.max(padEdge, left);

    let top = rect.bottom + 10;
    if (top + barH + padEdge > window.innerHeight) {
      top = Math.max(padEdge, rect.top - barH - 10);
    }
    actionBarEl.style.left = `${left}px`;
    actionBarEl.style.top = `${top}px`;
  }

  function render() {
    if (!active || !rootEl || !tw) return;
    boxLayerEl.innerHTML = '';
    rulerLayerEl.innerHTML = '';

    const primaryEl = lockedEl || hoveredEl;
    if (!primaryEl || !document.documentElement.contains(primaryEl)) {
      cardEl.style.display = 'none';
      actionBarEl.style.display = 'none';
      return;
    }

    renderBoxModel(primaryEl);
    if (lockedEl) {
      renderLockedOutline(lockedEl);
      renderActionBar(lockedEl);
      if (hoveredEl && hoveredEl !== lockedEl) {
        renderDistanceRuler(lockedEl, hoveredEl);
      }
    } else {
      actionBarEl.style.display = 'none';
    }

    renderInspectorCard(lockedEl || hoveredEl);
  }

  function isOverlayNode(node) {
    return !!(node && rootEl && (node === rootEl || rootEl.contains(node)));
  }

  function onMouseMove(e) {
    if (!active) return;
    if (isOverlayNode(e.target)) return;
    lastMouse = { x: e.clientX, y: e.clientY };
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    if (!hit || hit === document.documentElement || isOverlayNode(hit)) return;
    hoveredEl = hit;
    render();
  }

  function onClick(e) {
    if (!active) return;
    if (isOverlayNode(e.target)) return;
    e.preventDefault();
    e.stopPropagation();

    const hit = document.elementFromPoint(e.clientX, e.clientY);
    if (!hit || isOverlayNode(hit)) return;

    if (lockedEl === hit) {
      lockedEl = null;
      showToast('Đã mở khóa');
    } else {
      lockedEl = hit;
      hoveredEl = hit;
    }
    render();
  }

  function onKeyDown(e) {
    if (!active) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      deactivate();
    } else if (e.key === 'ArrowUp' && lockedEl) {
      e.preventDefault();
      handleBarAction('parent');
    }
  }

  function onScrollOrResize() {
    if (!active) return;
    render();
  }

  async function activate(nextOptions) {
    await ensureMapper();
    if (nextOptions) {
      options = { ...DEFAULT_OPTIONS, ...nextOptions };
    }
    if (active) {
      render();
      return;
    }
    active = true;
    hoveredEl = null;
    lockedEl = null;
    buildOverlay();

    window.addEventListener('mousemove', onMouseMove, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize, true);
    showToast('CSS X-Ray đã bật · Click để khóa & đo');
  }

  function deactivate() {
    if (!active) return;
    active = false;
    hoveredEl = null;
    lockedEl = null;
    window.removeEventListener('mousemove', onMouseMove, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('scroll', onScrollOrResize, true);
    window.removeEventListener('resize', onScrollOrResize, true);
    removeOverlay();
  }

  async function runInPageEyedropper() {
    if (typeof window.EyeDropper !== 'function') {
      return { ok: false, error: 'Trình duyệt chưa hỗ trợ EyeDropper.' };
    }
    try {
      await ensureMapper();
      const eyeDropper = new window.EyeDropper();
      const result = await eyeDropper.open();
      const info = tw.formatColorFormats(result.sRGBHex);
      if (info) {
        await copyText(info.hex, `${info.hex}${info.tailwind ? ` · ${info.tailwind}` : ''}`);
      }
      return { ok: true, color: info };
    } catch (err) {
      return { ok: false, error: err?.message || 'Đã hủy hút màu.' };
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === 'XRAY_GET_STATE') {
      sendResponse({ active, options });
      return;
    }

    if (msg.type === 'XRAY_TOGGLE') {
      if (active) {
        deactivate();
        sendResponse({ active: false });
      } else {
        activate(msg.options).then(() => sendResponse({ active: true }));
        return true;
      }
      return;
    }

    if (msg.type === 'XRAY_UPDATE_OPTIONS') {
      options = { ...DEFAULT_OPTIONS, ...msg.options };
      if (active) render();
      sendResponse({ ok: true, options });
      return;
    }

    if (msg.type === 'XRAY_RUN_EYEDROPPER') {
      runInPageEyedropper().then(sendResponse);
      return true;
    }
  });
})();
