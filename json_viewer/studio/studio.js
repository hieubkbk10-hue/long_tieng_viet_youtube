import {
  formatJsonPath,
  safeParseJson,
  countJsonStats,
  jsonToTypeScript,
  jsonToZod,
  computeJsonDiff
} from '../lib/json-tools.js';

const PENDING_STUDIO_KEY = 'jv_pending_studio_v1';

const SAMPLE_SINGLE = JSON.stringify(
  {
    status: 'success',
    requestId: 'req_2026_09a8f',
    pagination: { page: 1, perPage: 20, total: 2 },
    data: {
      users: [
        {
          id: 101,
          name: 'Nguyễn Minh Khang',
          email: 'khang.nguyen@saoviet.vn',
          role: 'admin',
          active: true,
          tags: ['vip', 'verified']
        },
        {
          id: 102,
          name: 'Trần Thảo Vy',
          email: 'vy.tran@saoviet.vn',
          role: 'editor',
          active: false,
          lastLoginAt: null
        }
      ]
    }
  },
  null,
  2
);

const SAMPLE_DIFF_A = JSON.stringify(
  {
    version: '1.4.0',
    user: { id: 101, name: 'Nguyễn Minh Khang', role: 'editor', active: true },
    features: ['export', 'dark-mode'],
    limits: { maxRequests: 1000 }
  },
  null,
  2
);

const SAMPLE_DIFF_B = JSON.stringify(
  {
    version: '1.5.0',
    user: { id: 101, name: 'Nguyễn Minh Khang', role: 'admin', active: true, verified: true },
    features: ['export', 'ai-assist'],
    limits: { maxRequests: 5000 }
  },
  null,
  2
);

const els = {
  sourceBadge: document.getElementById('sourceBadge'),
  segBtns: Array.from(document.querySelectorAll('.seg-btn')),
  btnLoadSample: document.getElementById('btnLoadSample'),
  btnFormatJson: document.getElementById('btnFormatJson'),
  btnMinifyJson: document.getElementById('btnMinifyJson'),
  btnDownloadJson: document.getElementById('btnDownloadJson'),
  singleWorkspace: document.getElementById('singleWorkspace'),
  diffWorkspace: document.getElementById('diffWorkspace'),
  mainJsonInput: document.getElementById('mainJsonInput'),
  singleStatusPill: document.getElementById('singleStatusPill'),
  btnPasteMain: document.getElementById('btnPasteMain'),
  btnCopyMain: document.getElementById('btnCopyMain'),
  btnClearMain: document.getElementById('btnClearMain'),
  treePane: document.getElementById('treePane'),
  treeSearchInput: document.getElementById('treeSearchInput'),
  treeMatchBadge: document.getElementById('treeMatchBadge'),
  btnExpandAll: document.getElementById('btnExpandAll'),
  btnCollapseAll: document.getElementById('btnCollapseAll'),
  treeContainer: document.getElementById('treeContainer'),
  convertPane: document.getElementById('convertPane'),
  convertTitle: document.getElementById('convertTitle'),
  rootNameInput: document.getElementById('rootNameInput'),
  btnCopyConverted: document.getElementById('btnCopyConverted'),
  btnDownloadConverted: document.getElementById('btnDownloadConverted'),
  convertOutput: document.getElementById('convertOutput'),
  diffInputA: document.getElementById('diffInputA'),
  diffInputB: document.getElementById('diffInputB'),
  diffStatusA: document.getElementById('diffStatusA'),
  diffStatusB: document.getElementById('diffStatusB'),
  btnPasteA: document.getElementById('btnPasteA'),
  btnPasteB: document.getElementById('btnPasteB'),
  btnFormatA: document.getElementById('btnFormatA'),
  btnFormatB: document.getElementById('btnFormatB'),
  btnSwapDiff: document.getElementById('btnSwapDiff'),
  diffSummary: document.getElementById('diffSummary'),
  filterChips: Array.from(document.querySelectorAll('.chip')),
  diffList: document.getElementById('diffList'),
  toast: document.getElementById('toast')
};

let currentMode = 'tree'; // 'tree' | 'ts' | 'zod' | 'diff'
let diffFilter = 'all'; // 'all' | 'added' | 'removed' | 'changed'
let parsedMain = null;
let lastDiffResult = null;
let toastTimer = null;

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2000);
}

async function copyText(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(msg);
  } catch {
    showToast('Không thể sao chép vào Clipboard');
  }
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

/* --------------------------------------------------------------------------
   Tree Renderer
   -------------------------------------------------------------------------- */

function createActionPills(segments, value) {
  const wrap = document.createElement('span');
  wrap.className = 'jv-node-actions';

  const pathStr = formatJsonPath(segments);

  const pathBtn = document.createElement('button');
  pathBtn.type = 'button';
  pathBtn.className = 'jv-pill-btn';
  pathBtn.textContent = 'Copy Path';
  pathBtn.title = pathStr;
  pathBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    copyText(pathStr, `Đã chép: ${pathStr}`);
  });

  const valBtn = document.createElement('button');
  valBtn.type = 'button';
  valBtn.className = 'jv-pill-btn';
  valBtn.textContent = 'Copy Value';
  valBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    copyText(text, 'Đã sao chép giá trị');
  });

  wrap.append(pathBtn, valBtn);
  return wrap;
}

function buildTreeNode(keyLabel, value, segments, depth, queryLower, counter) {
  const isArr = Array.isArray(value);
  const isObj = value !== null && typeof value === 'object' && !isArr;
  const isContainer = isArr || isObj;
  const keyStr = keyLabel === null ? '' : String(keyLabel);
  const keyMatch = Boolean(queryLower && keyStr.toLowerCase().includes(queryLower));

  if (!isContainer) {
    const row = document.createElement('div');
    row.className = 'jv-row';

    if (keyLabel !== null) {
      const kSpan = document.createElement('span');
      kSpan.className = `jv-key${keyMatch ? ' jv-hit' : ''}`;
      kSpan.textContent = typeof keyLabel === 'number' ? `[${keyLabel}]` : `"${keyLabel}"`;
      const colon = document.createElement('span');
      colon.className = 'jv-punct';
      colon.textContent = ': ';
      row.append(kSpan, colon);
    }

    const vSpan = document.createElement('span');
    let display;
    if (typeof value === 'string') {
      vSpan.className = 'jv-str';
      display = JSON.stringify(value);
    } else if (typeof value === 'number') {
      vSpan.className = 'jv-num';
      display = String(value);
    } else if (typeof value === 'boolean') {
      vSpan.className = 'jv-bool';
      display = String(value);
    } else {
      vSpan.className = 'jv-null';
      display = 'null';
    }
    vSpan.textContent = display;

    const valMatch = Boolean(queryLower && display.toLowerCase().includes(queryLower));
    if (valMatch) vSpan.classList.add('jv-hit');
    if (keyMatch || valMatch) {
      counter.count++;
      row.classList.add('jv-row-match');
    }

    row.append(vSpan, createActionPills(segments, value));
    return { el: row, hasMatch: keyMatch || valMatch };
  }

  const entries = isArr ? value.map((v, i) => [i, v]) : Object.entries(value);
  const count = entries.length;
  const openSym = isArr ? '[' : '{';
  const closeSym = isArr ? ']' : '}';

  const branch = document.createElement('div');
  branch.className = 'jv-branch';

  const head = document.createElement('div');
  head.className = 'jv-row jv-branch-head';

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'jv-toggle';
  toggle.textContent = '▾';
  head.appendChild(toggle);

  if (keyLabel !== null) {
    const kSpan = document.createElement('span');
    kSpan.className = `jv-key${keyMatch ? ' jv-hit' : ''}`;
    kSpan.textContent = typeof keyLabel === 'number' ? `[${keyLabel}]` : `"${keyLabel}"`;
    const colon = document.createElement('span');
    colon.className = 'jv-punct';
    colon.textContent = ': ';
    head.append(kSpan, colon);
  }

  const openSpan = document.createElement('span');
  openSpan.className = 'jv-punct';
  openSpan.textContent = openSym;

  const countPill = document.createElement('span');
  countPill.className = 'jv-count-pill';
  countPill.textContent = isArr ? `[${count}]` : `{${count}}`;

  const preview = document.createElement('span');
  preview.className = 'jv-collapsed-preview';
  preview.textContent = ` ... ${closeSym}`;

  head.append(openSpan, countPill, preview, createActionPills(segments, value));

  const childrenWrap = document.createElement('div');
  childrenWrap.className = 'jv-children';

  let childHasMatch = false;
  for (const [k, v] of entries) {
    const built = buildTreeNode(k, v, [...segments, k], depth + 1, queryLower, counter);
    if (built.hasMatch) childHasMatch = true;
    childrenWrap.appendChild(built.el);
  }

  const foot = document.createElement('div');
  foot.className = 'jv-row jv-branch-foot';
  foot.textContent = closeSym;

  if (keyMatch) {
    counter.count++;
    head.classList.add('jv-row-match');
  }

  if (!queryLower && depth >= 3 && count > 0) {
    branch.classList.add('jv-collapsed');
    toggle.textContent = '▸';
  }

  if (count === 0) {
    branch.classList.add('jv-empty-branch');
    toggle.style.visibility = 'hidden';
    preview.textContent = closeSym;
    childrenWrap.classList.add('hidden');
    foot.classList.add('hidden');
  } else {
    toggle.addEventListener('click', () => {
      const collapsed = branch.classList.toggle('jv-collapsed');
      toggle.textContent = collapsed ? '▸' : '▾';
    });
  }

  branch.append(head, childrenWrap, foot);
  return { el: branch, hasMatch: keyMatch || childHasMatch };
}

function renderSingleOutputs() {
  const raw = els.mainJsonInput.value;
  if (!raw.trim()) {
    parsedMain = null;
    els.singleStatusPill.className = 'pill neutral';
    els.singleStatusPill.textContent = 'Trống';
    els.treeContainer.innerHTML = '<div class="empty-state">Dán JSON ở cột bên trái hoặc bấm <strong>Dữ liệu mẫu</strong>.</div>';
    els.convertOutput.textContent = '// Dán JSON hợp lệ ở bên trái để sinh code tự động.';
    els.treeMatchBadge.classList.add('hidden');
    return;
  }

  const res = safeParseJson(raw);
  if (!res.ok) {
    parsedMain = null;
    els.singleStatusPill.className = 'pill err';
    els.singleStatusPill.textContent = res.error;
    els.treeContainer.innerHTML = `<div class="empty-state">${res.error}</div>`;
    els.convertOutput.textContent = `// ${res.error}`;
    els.treeMatchBadge.classList.add('hidden');
    return;
  }

  parsedMain = res.value;
  const stats = countJsonStats(parsedMain);
  const bytes = new Blob([raw]).size;
  const sizeStr = bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
  els.singleStatusPill.className = 'pill ok';
  els.singleStatusPill.textContent = `✓ Hợp lệ · ${stats.nodes} nút · ${sizeStr}`;

  if (currentMode === 'tree') {
    const q = els.treeSearchInput.value.trim().toLowerCase();
    const counter = { count: 0 };
    els.treeContainer.textContent = '';
    const built = buildTreeNode(null, parsedMain, [], 0, q, counter);
    els.treeContainer.appendChild(built.el);
    if (q) {
      els.treeMatchBadge.textContent = `${counter.count} khớp`;
      els.treeMatchBadge.classList.remove('hidden');
    } else {
      els.treeMatchBadge.classList.add('hidden');
    }
  } else if (currentMode === 'ts') {
    const name = els.rootNameInput.value.trim() || 'Root';
    els.convertTitle.textContent = 'TypeScript Interfaces';
    els.convertOutput.textContent = jsonToTypeScript(parsedMain, name);
  } else if (currentMode === 'zod') {
    const name = els.rootNameInput.value.trim() || 'Root';
    els.convertTitle.textContent = 'Zod Validation Schema';
    els.convertOutput.textContent = jsonToZod(parsedMain, name);
  }
}

/* --------------------------------------------------------------------------
   Diff Renderer
   -------------------------------------------------------------------------- */

function formatPreviewVal(v) {
  if (typeof v === 'string') return JSON.stringify(v);
  if (v === undefined) return 'undefined';
  return JSON.stringify(v, null, 2);
}

function renderDiffEntries() {
  els.diffList.textContent = '';
  if (!lastDiffResult) return;

  const filtered = lastDiffResult.entries.filter((e) => diffFilter === 'all' || e.type === diffFilter);
  if (filtered.length === 0) {
    const msg =
      lastDiffResult.summary.total === 0
        ? '✓ Hai payload JSON giống hệt nhau (0 khác biệt).'
        : 'Không có thay đổi nào thuộc bộ lọc này.';
    els.diffList.innerHTML = `<div class="empty-state">${msg}</div>`;
    return;
  }

  const labelMap = { added: 'Thêm', removed: 'Xóa', changed: 'Thay đổi' };

  for (const entry of filtered) {
    const item = document.createElement('div');
    item.className = 'diff-item';

    const head = document.createElement('div');
    head.className = 'diff-item-head';

    const left = document.createElement('div');
    left.className = 'diff-item-left';

    const badge = document.createElement('span');
    badge.className = `diff-type-badge ${entry.type}`;
    badge.textContent = labelMap[entry.type] || entry.type;

    const pathEl = document.createElement('code');
    pathEl.className = 'diff-path';
    pathEl.textContent = entry.path;

    left.append(badge, pathEl);

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'mini-btn';
    copyBtn.textContent = 'Copy Path';
    copyBtn.addEventListener('click', () => copyText(entry.path, `Đã chép: ${entry.path}`));

    head.append(left, copyBtn);

    const values = document.createElement('div');
    values.className = 'diff-values';

    if (entry.type === 'removed' || entry.type === 'changed') {
      const oldBox = document.createElement('div');
      oldBox.className = 'diff-val-box old';
      oldBox.textContent = `- ${formatPreviewVal(entry.oldValue)}`;
      values.appendChild(oldBox);
    }
    if (entry.type === 'added' || entry.type === 'changed') {
      const newBox = document.createElement('div');
      newBox.className = 'diff-val-box new';
      newBox.textContent = `+ ${formatPreviewVal(entry.newValue)}`;
      values.appendChild(newBox);
    }

    item.append(head, values);
    els.diffList.appendChild(item);
  }
}

function runDiff() {
  const resA = safeParseJson(els.diffInputA.value);
  const resB = safeParseJson(els.diffInputB.value);

  els.diffStatusA.className = `pill ${resA.ok ? 'ok' : els.diffInputA.value.trim() ? 'err' : 'neutral'}`;
  els.diffStatusA.textContent = resA.ok ? '✓ Hợp lệ' : els.diffInputA.value.trim() ? 'Lỗi JSON' : 'Trống';

  els.diffStatusB.className = `pill ${resB.ok ? 'ok' : els.diffInputB.value.trim() ? 'err' : 'neutral'}`;
  els.diffStatusB.textContent = resB.ok ? '✓ Hợp lệ' : els.diffInputB.value.trim() ? 'Lỗi JSON' : 'Trống';

  els.diffSummary.textContent = '';

  if (!resA.ok || !resB.ok) {
    lastDiffResult = null;
    els.diffList.innerHTML =
      '<div class="empty-state">Nhập đủ 2 JSON hợp lệ ở Payload A và Payload B để so sánh.</div>';
    return;
  }

  lastDiffResult = computeJsonDiff(resA.value, resB.value);
  const { added, removed, changed, total } = lastDiffResult.summary;

  if (total === 0) {
    const okPill = document.createElement('span');
    okPill.className = 'pill ok';
    okPill.textContent = '✓ Giống nhau 100%';
    els.diffSummary.appendChild(okPill);
  } else {
    const pAdd = document.createElement('span');
    pAdd.className = 'pill ok';
    pAdd.textContent = `+${added} Thêm`;

    const pRem = document.createElement('span');
    pRem.className = 'pill err';
    pRem.textContent = `-${removed} Xóa`;

    const pChg = document.createElement('span');
    pChg.className = 'pill warn';
    pChg.textContent = `~${changed} Đổi`;

    els.diffSummary.append(pAdd, pRem, pChg);
  }

  renderDiffEntries();
}

/* --------------------------------------------------------------------------
   Mode Switching & Events
   -------------------------------------------------------------------------- */

function setMode(mode) {
  const valid = ['tree', 'ts', 'zod', 'diff'].includes(mode) ? mode : 'tree';
  currentMode = valid;
  if (location.hash !== `#${valid}`) {
    history.replaceState(null, '', `#${valid}`);
  }

  els.segBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === valid));
  const isDiff = valid === 'diff';
  els.singleWorkspace.classList.toggle('hidden', isDiff);
  els.diffWorkspace.classList.toggle('hidden', !isDiff);
  els.treePane.classList.toggle('hidden', valid !== 'tree');
  els.convertPane.classList.toggle('hidden', valid !== 'ts' && valid !== 'zod');

  if (isDiff) {
    if (!els.diffInputA.value.trim() && els.mainJsonInput.value.trim()) {
      els.diffInputA.value = els.mainJsonInput.value;
    }
    runDiff();
  } else {
    renderSingleOutputs();
  }
}

els.segBtns.forEach((btn) => {
  btn.addEventListener('click', () => setMode(btn.dataset.mode));
});

els.btnLoadSample.addEventListener('click', () => {
  if (currentMode === 'diff') {
    els.diffInputA.value = SAMPLE_DIFF_A;
    els.diffInputB.value = SAMPLE_DIFF_B;
    runDiff();
  } else {
    els.mainJsonInput.value = SAMPLE_SINGLE;
    renderSingleOutputs();
  }
  showToast('Đã nạp dữ liệu mẫu');
});

els.btnFormatJson.addEventListener('click', () => {
  if (currentMode === 'diff') {
    const a = safeParseJson(els.diffInputA.value);
    const b = safeParseJson(els.diffInputB.value);
    if (a.ok) els.diffInputA.value = JSON.stringify(a.value, null, 2);
    if (b.ok) els.diffInputB.value = JSON.stringify(b.value, null, 2);
    runDiff();
    showToast('Đã định dạng Payload A & B');
    return;
  }
  if (!parsedMain) {
    showToast('JSON chưa hợp lệ');
    return;
  }
  els.mainJsonInput.value = JSON.stringify(parsedMain, null, 2);
  renderSingleOutputs();
  showToast('Đã định dạng đẹp 2 spaces');
});

els.btnMinifyJson.addEventListener('click', () => {
  if (currentMode === 'diff') {
    const a = safeParseJson(els.diffInputA.value);
    const b = safeParseJson(els.diffInputB.value);
    if (a.ok) els.diffInputA.value = JSON.stringify(a.value);
    if (b.ok) els.diffInputB.value = JSON.stringify(b.value);
    runDiff();
    showToast('Đã thu gọn Payload A & B');
    return;
  }
  if (!parsedMain) {
    showToast('JSON chưa hợp lệ');
    return;
  }
  els.mainJsonInput.value = JSON.stringify(parsedMain);
  renderSingleOutputs();
  showToast('Đã thu gọn JSON');
});

els.btnDownloadJson.addEventListener('click', () => {
  const source = currentMode === 'diff' ? els.diffInputB.value : els.mainJsonInput.value;
  const res = safeParseJson(source);
  if (!res.ok) {
    showToast('Chưa có JSON hợp lệ để tải');
    return;
  }
  downloadFile(JSON.stringify(res.value, null, 2), 'data.json', 'application/json;charset=utf-8');
  showToast('Đã tải tệp data.json');
});

let inputTimer = null;
els.mainJsonInput.addEventListener('input', () => {
  clearTimeout(inputTimer);
  inputTimer = setTimeout(renderSingleOutputs, 120);
});

els.btnPasteMain.addEventListener('click', async () => {
  try {
    els.mainJsonInput.value = await navigator.clipboard.readText();
    renderSingleOutputs();
    showToast('Đã dán từ Clipboard');
  } catch {
    showToast('Bấm Ctrl+V vào ô JSON');
  }
});

els.btnCopyMain.addEventListener('click', () => {
  copyText(els.mainJsonInput.value, 'Đã sao chép JSON');
});

els.btnClearMain.addEventListener('click', () => {
  els.mainJsonInput.value = '';
  renderSingleOutputs();
});

let searchTimer = null;
els.treeSearchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderSingleOutputs, 120);
});

function setAllCollapsed(collapsed) {
  const branches = els.treeContainer.querySelectorAll('.jv-branch:not(.jv-empty-branch)');
  branches.forEach((b, idx) => {
    if (collapsed && idx === 0) return;
    b.classList.toggle('jv-collapsed', collapsed);
    const t = b.querySelector(':scope > .jv-branch-head > .jv-toggle');
    if (t) t.textContent = collapsed ? '▸' : '▾';
  });
}

els.btnExpandAll.addEventListener('click', () => setAllCollapsed(false));
els.btnCollapseAll.addEventListener('click', () => setAllCollapsed(true));

els.rootNameInput.addEventListener('input', renderSingleOutputs);

els.btnCopyConverted.addEventListener('click', () => {
  copyText(
    els.convertOutput.textContent,
    currentMode === 'ts' ? 'Đã sao chép TypeScript' : 'Đã sao chép Zod Schema'
  );
});

els.btnDownloadConverted.addEventListener('click', () => {
  const base = (els.rootNameInput.value.trim() || 'root').toLowerCase();
  const suffix = currentMode === 'zod' ? 'schema.ts' : 'types.ts';
  downloadFile(els.convertOutput.textContent, `${base}.${suffix}`, 'text/typescript;charset=utf-8');
  showToast(`Đã tải ${base}.${suffix}`);
});

let diffTimer = null;
function scheduleDiff() {
  clearTimeout(diffTimer);
  diffTimer = setTimeout(runDiff, 120);
}

els.diffInputA.addEventListener('input', scheduleDiff);
els.diffInputB.addEventListener('input', scheduleDiff);

els.btnPasteA.addEventListener('click', async () => {
  try {
    els.diffInputA.value = await navigator.clipboard.readText();
    runDiff();
  } catch {
    showToast('Bấm Ctrl+V vào ô Payload A');
  }
});

els.btnPasteB.addEventListener('click', async () => {
  try {
    els.diffInputB.value = await navigator.clipboard.readText();
    runDiff();
  } catch {
    showToast('Bấm Ctrl+V vào ô Payload B');
  }
});

els.btnFormatA.addEventListener('click', () => {
  const a = safeParseJson(els.diffInputA.value);
  if (!a.ok) return showToast('Payload A chưa hợp lệ');
  els.diffInputA.value = JSON.stringify(a.value, null, 2);
  runDiff();
});

els.btnFormatB.addEventListener('click', () => {
  const b = safeParseJson(els.diffInputB.value);
  if (!b.ok) return showToast('Payload B chưa hợp lệ');
  els.diffInputB.value = JSON.stringify(b.value, null, 2);
  runDiff();
});

els.btnSwapDiff.addEventListener('click', () => {
  const tmp = els.diffInputA.value;
  els.diffInputA.value = els.diffInputB.value;
  els.diffInputB.value = tmp;
  runDiff();
  showToast('Đã đổi chỗ Payload A ↔ B');
});

els.filterChips.forEach((chip) => {
  chip.addEventListener('click', () => {
    diffFilter = chip.dataset.filter;
    els.filterChips.forEach((c) => c.classList.toggle('active', c === chip));
    renderDiffEntries();
  });
});

async function init() {
  const hashMode = location.hash.replace(/^#/, '');
  let targetMode = hashMode || 'tree';

  try {
    const stored = await chrome.storage.local.get([PENDING_STUDIO_KEY]);
    const pending = stored?.[PENDING_STUDIO_KEY];
    if (pending && Date.now() - (pending.savedAt || 0) < 5 * 60 * 1000) {
      if (!hashMode && pending.mode) targetMode = pending.mode;
      if (pending.rawJson) {
        els.mainJsonInput.value = pending.rawJson;
        if (targetMode === 'diff') {
          els.diffInputA.value = pending.rawJson;
        }
      }
      if (pending.sourceUrl) {
        els.sourceBadge.textContent = pending.sourceUrl;
        els.sourceBadge.title = pending.sourceUrl;
        els.sourceBadge.classList.remove('hidden');
      }
      await chrome.storage.local.remove([PENDING_STUDIO_KEY]);
    }
  } catch {
    // Standalone preview fallback
  }

  if (!els.mainJsonInput.value.trim() && targetMode !== 'diff') {
    els.mainJsonInput.value = SAMPLE_SINGLE;
  }
  if (targetMode === 'diff' && !els.diffInputA.value.trim() && !els.diffInputB.value.trim()) {
    els.diffInputA.value = SAMPLE_DIFF_A;
    els.diffInputB.value = SAMPLE_DIFF_B;
  }

  setMode(targetMode);
}

init();
