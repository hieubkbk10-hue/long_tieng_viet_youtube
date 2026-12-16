import {
  DEFAULT_STATE,
  isValidHeaderName,
  normalizeDomain,
  parseImportConfig
} from '../lib/dnr-compiler.js';
import { createId } from '../lib/storage.js';

let state = structuredClone(DEFAULT_STATE);
let currentTabDomain = '';
let activeTab = 'headers';
let toastTimer = null;

const el = {
  activeCountPill: document.getElementById('activeCountPill'),
  btnExport: document.getElementById('btnExport'),
  btnImport: document.getElementById('btnImport'),
  fileImport: document.getElementById('fileImport'),
  btnPause: document.getElementById('btnPause'),
  pauseLabel: document.getElementById('pauseLabel'),
  toast: document.getElementById('toast'),
  mainBody: document.getElementById('mainBody'),
  corsCard: document.getElementById('corsCard'),
  corsStatusPill: document.getElementById('corsStatusPill'),
  chkCors: document.getElementById('chkCors'),
  btnScopeGlobal: document.getElementById('btnScopeGlobal'),
  btnScopeDomain: document.getElementById('btnScopeDomain'),
  corsDomainBanner: document.getElementById('corsDomainBanner'),
  corsDomainValue: document.getElementById('corsDomainValue'),
  btnSyncCurrentDomain: document.getElementById('btnSyncCurrentDomain'),
  tabHeaders: document.getElementById('tabHeaders'),
  tabRedirects: document.getElementById('tabRedirects'),
  badgeHeaders: document.getElementById('badgeHeaders'),
  badgeRedirects: document.getElementById('badgeRedirects'),
  panelHeaders: document.getElementById('panelHeaders'),
  panelRedirects: document.getElementById('panelRedirects'),
  formAddHeader: document.getElementById('formAddHeader'),
  inpHeaderName: document.getElementById('inpHeaderName'),
  inpHeaderValue: document.getElementById('inpHeaderValue'),
  inpHeaderDomain: document.getElementById('inpHeaderDomain'),
  listHeaders: document.getElementById('listHeaders'),
  formAddRedirect: document.getElementById('formAddRedirect'),
  inpRedirectFrom: document.getElementById('inpRedirectFrom'),
  inpRedirectTo: document.getElementById('inpRedirectTo'),
  listRedirects: document.getElementById('listRedirects')
};

function showToast(msg, kind = 'info') {
  clearTimeout(toastTimer);
  el.toast.textContent = msg;
  el.toast.className = `toast ${kind}`;
  toastTimer = setTimeout(() => {
    el.toast.classList.add('hidden');
  }, 2600);
}

async function syncState(nextState, feedback) {
  const res = await chrome.runtime.sendMessage({
    type: 'HCP_SAVE_AND_SYNC',
    state: nextState
  });
  if (!res?.ok) {
    showToast(res?.error || 'Không thể lưu quy tắc DNR.', 'error');
    return false;
  }
  state = res.state;
  render(res.activeCount);
  if (feedback) {
    showToast(feedback, 'success');
  }
  return true;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function render(activeCount) {
  const enabledHeaders = state.headers.filter((h) => h.enabled).length;
  const enabledRedirects = state.redirects.filter((r) => r.enabled).length;

  const computedActive =
    typeof activeCount === 'number'
      ? activeCount
      : state.paused
        ? 0
        : (state.cors.enabled ? 1 : 0) + enabledHeaders + enabledRedirects;

  el.activeCountPill.textContent = `${computedActive} rule`;
  el.btnPause.classList.toggle('paused', state.paused);
  el.pauseLabel.textContent = state.paused ? 'Tạm dừng' : 'Đang bật';
  el.mainBody.classList.toggle('is-paused', state.paused);

  // CORS card
  el.chkCors.checked = state.cors.enabled;
  el.corsCard.classList.toggle('active', state.cors.enabled && !state.paused);
  el.corsStatusPill.textContent = state.cors.enabled ? 'Đang bật' : 'Tắt';
  el.corsStatusPill.classList.toggle('on', state.cors.enabled);

  const isDomainScope = state.cors.scope === 'domain';
  el.btnScopeGlobal.classList.toggle('active', !isDomainScope);
  el.btnScopeDomain.classList.toggle('active', isDomainScope);
  el.corsDomainBanner.classList.toggle('hidden', !isDomainScope);
  el.corsDomainValue.textContent = state.cors.domain || currentTabDomain || '(chưa có domain)';

  // Tabs
  el.tabHeaders.classList.toggle('active', activeTab === 'headers');
  el.tabHeaders.setAttribute('aria-selected', String(activeTab === 'headers'));
  el.tabRedirects.classList.toggle('active', activeTab === 'redirects');
  el.tabRedirects.setAttribute('aria-selected', String(activeTab === 'redirects'));
  el.panelHeaders.classList.toggle('hidden', activeTab !== 'headers');
  el.panelRedirects.classList.toggle('hidden', activeTab !== 'redirects');

  el.badgeHeaders.textContent = String(state.headers.length);
  el.badgeRedirects.textContent = String(state.redirects.length);

  renderHeaderList();
  renderRedirectList();
}

function renderHeaderList() {
  if (state.headers.length === 0) {
    el.listHeaders.innerHTML =
      '<div class="empty-state">Chưa có Request Header nào. Bấm nút mẫu nhanh ở trên hoặc nhập mới.</div>';
    return;
  }

  el.listHeaders.innerHTML = state.headers
    .map((item) => {
      const domainBadge = item.domain
        ? `<span class="rule-domain-pill" title="${escapeHtml(item.domain)}">${escapeHtml(item.domain)}</span>`
        : '';
      return `
        <div class="rule-item ${item.enabled ? '' : 'disabled'}" data-id="${escapeHtml(item.id)}">
          <label class="switch sm" aria-label="Bật tắt header">
            <input type="checkbox" class="js-toggle-header" data-id="${escapeHtml(item.id)}" ${item.enabled ? 'checked' : ''} />
            <span class="slider"></span>
          </label>
          <div class="rule-body">
            <div class="rule-top">
              <span class="rule-key" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
              ${domainBadge}
            </div>
            <div class="rule-val" title="${escapeHtml(item.value)}">${escapeHtml(item.value)}</div>
          </div>
          <button type="button" class="btn-delete js-del-header" data-id="${escapeHtml(item.id)}" title="Xóa" aria-label="Xóa header">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      `;
    })
    .join('');
}

function renderRedirectList() {
  if (state.redirects.length === 0) {
    el.listRedirects.innerHTML =
      '<div class="empty-state">Chưa có luật Redirect nào. Hỗ trợ wildcard <code>*</code> để trỏ API hoặc JS về localhost.</div>';
    return;
  }

  el.listRedirects.innerHTML = state.redirects
    .map((item) => {
      return `
        <div class="rule-item ${item.enabled ? '' : 'disabled'}" data-id="${escapeHtml(item.id)}">
          <label class="switch sm" aria-label="Bật tắt redirect">
            <input type="checkbox" class="js-toggle-redirect" data-id="${escapeHtml(item.id)}" ${item.enabled ? 'checked' : ''} />
            <span class="slider"></span>
          </label>
          <div class="rule-body">
            <div class="rule-key" title="${escapeHtml(item.from)}">${escapeHtml(item.from)}</div>
            <div class="rule-val" title="${escapeHtml(item.to)}"><span class="rule-arrow">→</span>${escapeHtml(item.to)}</div>
          </div>
          <button type="button" class="btn-delete js-del-redirect" data-id="${escapeHtml(item.id)}" title="Xóa" aria-label="Xóa redirect">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      `;
    })
    .join('');
}

// Event Wiring
el.btnPause.addEventListener('click', () => {
  const next = structuredClone(state);
  next.paused = !next.paused;
  syncState(next, next.paused ? 'Đã tạm dừng toàn bộ quy tắc.' : 'Đã kích hoạt lại quy tắc.');
});

el.chkCors.addEventListener('change', () => {
  const next = structuredClone(state);
  next.cors.enabled = el.chkCors.checked;
  if (next.cors.scope === 'domain' && !next.cors.domain && currentTabDomain) {
    next.cors.domain = currentTabDomain;
  }
  syncState(next);
});

for (const btn of [el.btnScopeGlobal, el.btnScopeDomain]) {
  btn.addEventListener('click', () => {
    const scope = btn.dataset.scope;
    const next = structuredClone(state);
    next.cors.scope = scope;
    if (scope === 'domain' && !next.cors.domain) {
      next.cors.domain = currentTabDomain;
    }
    syncState(next);
  });
}

el.btnSyncCurrentDomain.addEventListener('click', () => {
  if (!currentTabDomain) {
    showToast('Tab hiện tại không phải trang HTTP/HTTPS.', 'error');
    return;
  }
  const next = structuredClone(state);
  next.cors.domain = currentTabDomain;
  syncState(next, `Đã khóa CORS cho ${currentTabDomain}`);
});

for (const tabBtn of [el.tabHeaders, el.tabRedirects]) {
  tabBtn.addEventListener('click', () => {
    activeTab = tabBtn.dataset.tab;
    render();
  });
}

document.querySelectorAll('.preset-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    const preset = chip.dataset.preset;
    if (preset === 'bearer') {
      el.inpHeaderName.value = 'Authorization';
      el.inpHeaderValue.value = 'Bearer ';
      if (currentTabDomain && !el.inpHeaderDomain.value) {
        el.inpHeaderDomain.value = currentTabDomain;
      }
      el.inpHeaderValue.focus();
      el.inpHeaderValue.setSelectionRange(7, 7);
      return;
    }

    const next = structuredClone(state);
    if (preset === 'json') {
      next.headers.unshift({
        id: createId('hdr'),
        name: 'Content-Type',
        value: 'application/json',
        domain: '',
        enabled: true
      });
      syncState(next, 'Đã thêm JSON Content-Type.');
    } else if (preset === 'nocache') {
      next.headers.unshift({
        id: createId('hdr'),
        name: 'Cache-Control',
        value: 'no-cache, no-store',
        domain: '',
        enabled: true
      });
      syncState(next, 'Đã thêm No-Cache header.');
    }
  });
});

el.formAddHeader.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = el.inpHeaderName.value.trim();
  const value = el.inpHeaderValue.value.trim();
  const domain = normalizeDomain(el.inpHeaderDomain.value);

  if (!isValidHeaderName(name)) {
    showToast('Tên Header không hợp lệ (chỉ dùng ký tự chuẩn HTTP).', 'error');
    return;
  }

  const next = structuredClone(state);
  next.headers.unshift({
    id: createId('hdr'),
    name,
    value,
    domain,
    enabled: true
  });

  const ok = await syncState(next, `Đã thêm header ${name}.`);
  if (ok) {
    el.inpHeaderName.value = '';
    el.inpHeaderValue.value = '';
    el.inpHeaderDomain.value = '';
  }
});

el.listHeaders.addEventListener('change', (e) => {
  const input = e.target.closest('.js-toggle-header');
  if (!input) return;
  const id = input.dataset.id;
  const next = structuredClone(state);
  const target = next.headers.find((h) => h.id === id);
  if (target) {
    target.enabled = input.checked;
    syncState(next);
  }
});

el.listHeaders.addEventListener('click', (e) => {
  const btn = e.target.closest('.js-del-header');
  if (!btn) return;
  const id = btn.dataset.id;
  const next = structuredClone(state);
  next.headers = next.headers.filter((h) => h.id !== id);
  syncState(next);
});

el.formAddRedirect.addEventListener('submit', async (e) => {
  e.preventDefault();
  const from = el.inpRedirectFrom.value.trim();
  const to = el.inpRedirectTo.value.trim();

  if (!from || !to) {
    showToast('Vui lòng nhập đầy đủ URL nguồn và URL đích.', 'error');
    return;
  }

  const next = structuredClone(state);
  next.redirects.unshift({
    id: createId('red'),
    from,
    to,
    enabled: true
  });

  const ok = await syncState(next, 'Đã thêm luật chuyển hướng Local.');
  if (ok) {
    el.inpRedirectFrom.value = '';
    el.inpRedirectTo.value = '';
  }
});

el.listRedirects.addEventListener('change', (e) => {
  const input = e.target.closest('.js-toggle-redirect');
  if (!input) return;
  const id = input.dataset.id;
  const next = structuredClone(state);
  const target = next.redirects.find((r) => r.id === id);
  if (target) {
    target.enabled = input.checked;
    syncState(next);
  }
});

el.listRedirects.addEventListener('click', (e) => {
  const btn = e.target.closest('.js-del-redirect');
  if (!btn) return;
  const id = btn.dataset.id;
  const next = structuredClone(state);
  next.redirects = next.redirects.filter((r) => r.id !== id);
  syncState(next);
});

// Export / Import JSON
el.btnExport.addEventListener('click', () => {
  const payload = JSON.stringify(state, null, 2);
  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'header-cors-pro-config.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
  showToast('Đã tải xuống cấu hình JSON.', 'success');
});

el.btnImport.addEventListener('click', () => {
  el.fileImport.value = '';
  el.fileImport.click();
});

el.fileImport.addEventListener('change', async () => {
  const file = el.fileImport.files?.[0];
  if (!file) return;
  const text = await file.text();
  const parsed = parseImportConfig(text);
  if (!parsed.ok) {
    showToast(parsed.error, 'error');
    return;
  }
  await syncState(parsed.state, 'Đã nhập cấu hình JSON thành công.');
});

// Bootstrap
async function init() {
  const res = await chrome.runtime.sendMessage({ type: 'HCP_GET_CONTEXT' });
  if (res?.ok) {
    state = res.state;
    currentTabDomain = res.activeDomain || '';
    render(res.activeCount);
  } else {
    render(0);
  }
}

init();
