(() => {
  'use strict';

  if (window.__JV_PRO_MOUNTED__) return;

  /**
   * Strictly checks whether the current document is genuinely raw JSON.
   * Normal HTML pages are left 100% untouched.
   */
  function extractRawJsonFromDocument() {
    if (!document.body) return null;

    const ct = (document.contentType || '').toLowerCase();
    const isJsonContentType =
      ct.includes('application/json') ||
      ct.includes('text/json') ||
      ct.includes('+json');

    // Chrome renders raw JSON or local .json files as a single <pre> inside <body>
    // (sometimes with a hidden `.json-formatter-container` in newer Chrome builds).
    const significantElements = Array.from(document.body.children).filter(
      (el) => !el.classList.contains('json-formatter-container')
    );

    let candidateText = null;

    if (isJsonContentType) {
      if (significantElements.length === 1 && significantElements[0].tagName === 'PRE') {
        candidateText = significantElements[0].textContent;
      } else if (significantElements.length === 0) {
        candidateText = document.body.textContent;
      }
    } else if (
      significantElements.length === 1 &&
      significantElements[0].tagName === 'PRE' &&
      !document.querySelector('script, style, link[rel="stylesheet"], main, article, nav, header')
    ) {
      // Check no stray non-whitespace text nodes outside the single <pre>
      const hasOtherText = Array.from(document.body.childNodes).some(
        (n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim().length > 0
      );
      if (!hasOtherText) {
        candidateText = significantElements[0].textContent;
      }
    }

    if (typeof candidateText !== 'string') return null;
    const trimmed = candidateText.trim();
    if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return null;

    // Guard against multi-megabyte giant payloads freezing the main thread
    if (trimmed.length > 8 * 1024 * 1024) return null;

    try {
      const parsed = JSON.parse(trimmed);
      if (parsed === null || typeof parsed !== 'object') return null;
      return { rawText: trimmed, parsed };
    } catch {
      return null;
    }
  }

  const detected = extractRawJsonFromDocument();
  if (!detected) return;

  window.__JV_PRO_MOUNTED__ = true;

  (async () => {
    const tools = await import(chrome.runtime.getURL('lib/json-tools.js'));
    mountJsonViewer(detected.rawText, detected.parsed, tools);
  })().catch(() => {
    // Fallback gracefully to original page
    window.__JV_PRO_MOUNTED__ = false;
  });

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function mountJsonViewer(rawText, parsedData, tools) {
    const {
      formatJsonPath,
      countJsonStats,
      jsonToTypeScript,
      jsonToZod
    } = tools;

    const prettyJson = JSON.stringify(parsedData, null, 2);
    const stats = countJsonStats(parsedData);
    const byteSize = new Blob([rawText]).size;

    let currentMode = 'tree'; // 'tree' | 'raw' | 'ts' | 'zod'
    let searchTerm = '';
    let rootTypeName = 'Root';
    let toastTimer = null;

    document.documentElement.classList.add('jv-pro-active');
    document.body.textContent = '';

    const root = document.createElement('div');
    root.id = 'jv-pro-root';

    root.innerHTML = `
      <header class="jv-toolbar">
        <div class="jv-brand">
          <span class="jv-logo">{ }</span>
          <span class="jv-title">JSON Pro</span>
          <span class="jv-stat-pill" id="jvStatsPill"></span>
        </div>

        <div class="jv-search-box" id="jvSearchWrap">
          <input id="jvSearchInput" class="jv-search-input" type="search" placeholder="Tìm key hoặc value..." autocomplete="off" />
          <span id="jvMatchBadge" class="jv-match-badge jv-hidden">0</span>
        </div>

        <div class="jv-segmented" role="tablist">
          <button type="button" class="jv-seg-btn active" data-mode="tree">Cây</button>
          <button type="button" class="jv-seg-btn" data-mode="raw">Gốc</button>
          <button type="button" class="jv-seg-btn" data-mode="ts">→ TypeScript</button>
          <button type="button" class="jv-seg-btn" data-mode="zod">→ Zod</button>
        </div>

        <div class="jv-actions">
          <button type="button" class="jv-btn" id="jvExpandAll" title="Mở rộng toàn bộ cây">Mở hết</button>
          <button type="button" class="jv-btn" id="jvCollapseAll" title="Thu gọn cây">Thu gọn</button>
          <button type="button" class="jv-btn" id="jvDownloadBtn" title="Tải tệp .json">Tải .json</button>
          <button type="button" class="jv-btn primary" id="jvOpenDiffBtn" title="Mở JSON này trong Studio Diff">Mở Diff</button>
        </div>
      </header>

      <main class="jv-stage">
        <section id="jvTreePanel" class="jv-card jv-tree-panel"></section>
        <section id="jvRawPanel" class="jv-card jv-code-panel jv-hidden">
          <div class="jv-panel-head">
            <span class="jv-panel-label">JSON đã định dạng</span>
            <button type="button" class="jv-btn" id="jvCopyRawBtn">Sao chép JSON</button>
          </div>
          <pre id="jvRawPre" class="jv-code-pre"></pre>
        </section>
        <section id="jvConvertPanel" class="jv-card jv-code-panel jv-hidden">
          <div class="jv-panel-head">
            <div class="jv-convert-head-left">
              <span id="jvConvertLabel" class="jv-panel-label">TypeScript Interfaces</span>
              <input id="jvRootNameInput" class="jv-mini-input" type="text" value="Root" placeholder="Tên Root" />
            </div>
            <div class="jv-convert-actions">
              <button type="button" class="jv-btn primary" id="jvCopyCodeBtn">Sao chép Code</button>
              <button type="button" class="jv-btn" id="jvDownloadCodeBtn">Tải .ts</button>
            </div>
          </div>
          <pre id="jvConvertPre" class="jv-code-pre"></pre>
        </section>
      </main>

      <div id="jvToast" class="jv-toast jv-hidden" role="status" aria-live="polite"></div>
    `;

    document.body.appendChild(root);

    const els = {
      statsPill: root.querySelector('#jvStatsPill'),
      searchWrap: root.querySelector('#jvSearchWrap'),
      searchInput: root.querySelector('#jvSearchInput'),
      matchBadge: root.querySelector('#jvMatchBadge'),
      segBtns: Array.from(root.querySelectorAll('.jv-seg-btn')),
      expandAll: root.querySelector('#jvExpandAll'),
      collapseAll: root.querySelector('#jvCollapseAll'),
      downloadBtn: root.querySelector('#jvDownloadBtn'),
      openDiffBtn: root.querySelector('#jvOpenDiffBtn'),
      treePanel: root.querySelector('#jvTreePanel'),
      rawPanel: root.querySelector('#jvRawPanel'),
      rawPre: root.querySelector('#jvRawPre'),
      copyRawBtn: root.querySelector('#jvCopyRawBtn'),
      convertPanel: root.querySelector('#jvConvertPanel'),
      convertLabel: root.querySelector('#jvConvertLabel'),
      rootNameInput: root.querySelector('#jvRootNameInput'),
      convertPre: root.querySelector('#jvConvertPre'),
      copyCodeBtn: root.querySelector('#jvCopyCodeBtn'),
      downloadCodeBtn: root.querySelector('#jvDownloadCodeBtn'),
      toast: root.querySelector('#jvToast')
    };

    els.statsPill.textContent = `${formatBytes(byteSize)} · ${stats.nodes} nút`;
    els.rawPre.textContent = prettyJson;

    function showToast(msg) {
      els.toast.textContent = msg;
      els.toast.classList.remove('jv-hidden');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => els.toast.classList.add('jv-hidden'), 2000);
    }

    async function copyToClipboard(text, msg) {
      try {
        await navigator.clipboard.writeText(text);
        showToast(msg);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        showToast(msg);
      }
    }

    function createActionPills(segments, value) {
      const wrap = document.createElement('span');
      wrap.className = 'jv-node-actions';

      const pathStr = formatJsonPath(segments);

      const copyPathBtn = document.createElement('button');
      copyPathBtn.type = 'button';
      copyPathBtn.className = 'jv-pill-btn';
      copyPathBtn.textContent = 'Copy Path';
      copyPathBtn.title = pathStr;
      copyPathBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        copyToClipboard(pathStr, `Đã chép: ${pathStr}`);
      });

      const copyValBtn = document.createElement('button');
      copyValBtn.type = 'button';
      copyValBtn.className = 'jv-pill-btn';
      copyValBtn.textContent = 'Copy Value';
      copyValBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const serialized = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
        copyToClipboard(serialized, 'Đã sao chép giá trị');
      });

      wrap.append(copyPathBtn, copyValBtn);
      return wrap;
    }

    function buildTreeNode(keyLabel, value, segments, depth, queryLower, matchCounter) {
      const isArr = Array.isArray(value);
      const isObj = value !== null && typeof value === 'object' && !isArr;
      const isContainer = isArr || isObj;

      const keyStr = keyLabel === null ? '' : String(keyLabel);
      const keyMatch = queryLower && keyStr.toLowerCase().includes(queryLower);

      if (!isContainer) {
        const row = document.createElement('div');
        row.className = 'jv-row jv-leaf';

        if (keyLabel !== null) {
          const kSpan = document.createElement('span');
          kSpan.className = `jv-key${keyMatch ? ' jv-hit' : ''}`;
          kSpan.textContent = typeof keyLabel === 'number' ? `[${keyLabel}]` : `"${keyLabel}"`;
          const colon = document.createElement('span');
          colon.className = 'jv-punct';
          colon.textContent = ': ';
          row.append(kSpan, colon);
        }

        const valSpan = document.createElement('span');
        let displayVal;
        if (typeof value === 'string') {
          valSpan.className = 'jv-str';
          displayVal = JSON.stringify(value);
        } else if (typeof value === 'number') {
          valSpan.className = 'jv-num';
          displayVal = String(value);
        } else if (typeof value === 'boolean') {
          valSpan.className = 'jv-bool';
          displayVal = String(value);
        } else {
          valSpan.className = 'jv-null';
          displayVal = 'null';
        }
        valSpan.textContent = displayVal;

        const valMatch = queryLower && displayVal.toLowerCase().includes(queryLower);
        if (valMatch) valSpan.classList.add('jv-hit');
        if (keyMatch || valMatch) {
          matchCounter.count++;
          row.classList.add('jv-row-match');
        }

        row.append(valSpan, createActionPills(segments, value));
        return { el: row, hasMatch: Boolean(keyMatch || valMatch) };
      }

      // Container (Object / Array)
      const entries = isArr ? value.map((v, i) => [i, v]) : Object.entries(value);
      const count = entries.length;
      const openSym = isArr ? '[' : '{';
      const closeSym = isArr ? ']' : '}';

      const node = document.createElement('div');
      node.className = 'jv-branch';

      const header = document.createElement('div');
      header.className = 'jv-row jv-branch-head';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'jv-toggle';
      toggleBtn.setAttribute('aria-label', 'Thu gọn / Mở rộng');
      toggleBtn.textContent = '▾';

      header.appendChild(toggleBtn);

      if (keyLabel !== null) {
        const kSpan = document.createElement('span');
        kSpan.className = `jv-key${keyMatch ? ' jv-hit' : ''}`;
        kSpan.textContent = typeof keyLabel === 'number' ? `[${keyLabel}]` : `"${keyLabel}"`;
        const colon = document.createElement('span');
        colon.className = 'jv-punct';
        colon.textContent = ': ';
        header.append(kSpan, colon);
      }

      const openSpan = document.createElement('span');
      openSpan.className = 'jv-punct';
      openSpan.textContent = openSym;

      const countBadge = document.createElement('span');
      countBadge.className = 'jv-count-pill';
      countBadge.textContent = isArr ? `[${count}]` : `{${count}}`;

      const collapsedPreview = document.createElement('span');
      collapsedPreview.className = 'jv-collapsed-preview';
      collapsedPreview.textContent = ` ... ${closeSym}`;

      header.append(openSpan, countBadge, collapsedPreview, createActionPills(segments, value));

      const childrenWrap = document.createElement('div');
      childrenWrap.className = 'jv-children';

      let childHasMatch = false;
      for (const [k, v] of entries) {
        const child = buildTreeNode(k, v, [...segments, k], depth + 1, queryLower, matchCounter);
        if (child.hasMatch) childHasMatch = true;
        childrenWrap.appendChild(child.el);
      }

      const footer = document.createElement('div');
      footer.className = 'jv-row jv-branch-foot';
      footer.textContent = closeSym;

      if (keyMatch) {
        matchCounter.count++;
        header.classList.add('jv-row-match');
      }

      const shouldCollapse = !queryLower && depth >= 3 && count > 0;
      if (shouldCollapse) {
        node.classList.add('jv-collapsed');
        toggleBtn.textContent = '▸';
      }

      if (count === 0) {
        node.classList.add('jv-empty-branch');
        toggleBtn.style.visibility = 'hidden';
        collapsedPreview.textContent = closeSym;
        childrenWrap.classList.add('jv-hidden');
        footer.classList.add('jv-hidden');
      } else {
        toggleBtn.addEventListener('click', () => {
          const isCollapsed = node.classList.toggle('jv-collapsed');
          toggleBtn.textContent = isCollapsed ? '▸' : '▾';
        });
      }

      node.append(header, childrenWrap, footer);
      return { el: node, hasMatch: Boolean(keyMatch || childHasMatch) };
    }

    function renderTree() {
      const q = searchTerm.trim().toLowerCase();
      const counter = { count: 0 };
      els.treePanel.textContent = '';
      const built = buildTreeNode(null, parsedData, [], 0, q, counter);
      els.treePanel.appendChild(built.el);

      if (q) {
        els.matchBadge.textContent = `${counter.count} khớp`;
        els.matchBadge.classList.remove('jv-hidden');
      } else {
        els.matchBadge.classList.add('jv-hidden');
      }
    }

    function renderConvertedCode() {
      const name = rootTypeName.trim() || 'Root';
      if (currentMode === 'ts') {
        els.convertLabel.textContent = 'TypeScript Interfaces';
        els.convertPre.textContent = jsonToTypeScript(parsedData, name);
      } else if (currentMode === 'zod') {
        els.convertLabel.textContent = 'Zod Validation Schema';
        els.convertPre.textContent = jsonToZod(parsedData, name);
      }
    }

    function setMode(mode) {
      currentMode = mode;
      els.segBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
      els.treePanel.classList.toggle('jv-hidden', mode !== 'tree');
      els.rawPanel.classList.toggle('jv-hidden', mode !== 'raw');
      els.convertPanel.classList.toggle('jv-hidden', mode !== 'ts' && mode !== 'zod');
      els.searchWrap.classList.toggle('jv-hidden', mode !== 'tree');
      els.expandAll.classList.toggle('jv-hidden', mode !== 'tree');
      els.collapseAll.classList.toggle('jv-hidden', mode !== 'tree');

      if (mode === 'ts' || mode === 'zod') {
        renderConvertedCode();
      }
    }

    function setAllCollapsed(collapsed) {
      const branches = els.treePanel.querySelectorAll('.jv-branch:not(.jv-empty-branch)');
      branches.forEach((b, idx) => {
        if (collapsed && idx === 0) return; // keep root open
        b.classList.toggle('jv-collapsed', collapsed);
        const t = b.querySelector(':scope > .jv-branch-head > .jv-toggle');
        if (t) t.textContent = collapsed ? '▸' : '▾';
      });
    }

    function downloadFile(content, filename, mime) {
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    // Bind Events
    els.segBtns.forEach((btn) => {
      btn.addEventListener('click', () => setMode(btn.dataset.mode));
    });

    let searchTimer = null;
    els.searchInput.addEventListener('input', (e) => {
      searchTerm = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(renderTree, 120);
    });

    els.expandAll.addEventListener('click', () => setAllCollapsed(false));
    els.collapseAll.addEventListener('click', () => setAllCollapsed(true));

    els.downloadBtn.addEventListener('click', () => {
      const base = (location.pathname.split('/').pop() || 'data').replace(/\.json$/i, '') || 'data';
      downloadFile(prettyJson, `${base}.json`, 'application/json;charset=utf-8');
      showToast('Đã tải tệp .json');
    });

    els.copyRawBtn.addEventListener('click', () => {
      copyToClipboard(prettyJson, 'Đã sao chép JSON');
    });

    els.rootNameInput.addEventListener('input', (e) => {
      rootTypeName = e.target.value;
      renderConvertedCode();
    });

    els.copyCodeBtn.addEventListener('click', () => {
      copyToClipboard(
        els.convertPre.textContent,
        currentMode === 'ts' ? 'Đã sao chép TypeScript' : 'Đã sao chép Zod Schema'
      );
    });

    els.downloadCodeBtn.addEventListener('click', () => {
      const suffix = currentMode === 'zod' ? 'schema.ts' : 'types.ts';
      downloadFile(els.convertPre.textContent, `${(rootTypeName || 'root').toLowerCase()}.${suffix}`, 'text/typescript;charset=utf-8');
      showToast(`Đã tải tệp .${suffix}`);
    });

    els.openDiffBtn.addEventListener('click', () => {
      chrome.runtime.sendMessage({
        type: 'OPEN_STUDIO',
        mode: 'diff',
        rawJson: prettyJson,
        sourceUrl: location.href
      });
    });

    renderTree();
  }
})();
