import {
  buildCookieSetDetails,
  decodeJwtToken,
  formatCookieHeader,
  formatShortTimestamp,
  parseImportJson
} from '../lib/jwt-and-storage.js';

const STORAGE_PROFILES_KEY = 'cs_profiles_v1';
const STORAGE_ACTIVE_KEY = 'cs_active_profile_v1';

const state = {
  tabId: null,
  url: '',
  domain: '',
  activeTab: 'cookies', // 'cookies' | 'localStorage' | 'sessionStorage'
  search: '',
  cookies: [],
  localStorage: [],
  sessionStorage: [],
  profiles: [],
  activeProfileId: null,
  editingItem: null,
  activeJwtPayload: null
};

const els = {
  domainPill: document.getElementById('domainPill'),
  btnRefresh: document.getElementById('btnRefresh'),
  errorBox: document.getElementById('errorBox'),
  mainContent: document.getElementById('mainContent'),
  profileCountBadge: document.getElementById('profileCountBadge'),
  btnToggleSaveProfile: document.getElementById('btnToggleSaveProfile'),
  saveProfileForm: document.getElementById('saveProfileForm'),
  profileNameInput: document.getElementById('profileNameInput'),
  btnCancelSaveProfile: document.getElementById('btnCancelSaveProfile'),
  profileList: document.getElementById('profileList'),
  tabBtns: Array.from(document.querySelectorAll('.tab-btn')),
  countCookies: document.getElementById('countCookies'),
  countLocal: document.getElementById('countLocal'),
  countSession: document.getElementById('countSession'),
  searchInput: document.getElementById('searchInput'),
  btnAddItem: document.getElementById('btnAddItem'),
  btnCopyHeader: document.getElementById('btnCopyHeader'),
  btnCopyJson: document.getElementById('btnCopyJson'),
  btnImportJson: document.getElementById('btnImportJson'),
  btnClearTab: document.getElementById('btnClearTab'),
  clearConfirmBar: document.getElementById('clearConfirmBar'),
  clearConfirmText: document.getElementById('clearConfirmText'),
  btnConfirmClear: document.getElementById('btnConfirmClear'),
  btnCancelClear: document.getElementById('btnCancelClear'),
  itemList: document.getElementById('itemList'),
  toast: document.getElementById('toast'),
  // Edit modal
  editModal: document.getElementById('editModal'),
  editModalTitle: document.getElementById('editModalTitle'),
  btnCloseEditModal: document.getElementById('btnCloseEditModal'),
  btnCancelEdit: document.getElementById('btnCancelEdit'),
  editItemForm: document.getElementById('editItemForm'),
  editKey: document.getElementById('editKey'),
  editValue: document.getElementById('editValue'),
  cookieExtraFields: document.getElementById('cookieExtraFields'),
  editPath: document.getElementById('editPath'),
  editSameSite: document.getElementById('editSameSite'),
  editSecure: document.getElementById('editSecure'),
  editHttpOnly: document.getElementById('editHttpOnly'),
  editSession: document.getElementById('editSession'),
  // JWT modal
  jwtModal: document.getElementById('jwtModal'),
  jwtModalTitle: document.getElementById('jwtModalTitle'),
  jwtStatusBadge: document.getElementById('jwtStatusBadge'),
  jwtMetaRow: document.getElementById('jwtMetaRow'),
  jwtAlgBadge: document.getElementById('jwtAlgBadge'),
  jwtHeaderPre: document.getElementById('jwtHeaderPre'),
  jwtPayloadPre: document.getElementById('jwtPayloadPre'),
  btnCloseJwtModal: document.getElementById('btnCloseJwtModal'),
  btnCopyJwtPayload: document.getElementById('btnCopyJwtPayload'),
  // Import modal
  importModal: document.getElementById('importModal'),
  importModalTitle: document.getElementById('importModalTitle'),
  importHint: document.getElementById('importHint'),
  importJsonForm: document.getElementById('importJsonForm'),
  importJsonInput: document.getElementById('importJsonInput'),
  importError: document.getElementById('importError'),
  btnCloseImportModal: document.getElementById('btnCloseImportModal'),
  btnCancelImport: document.getElementById('btnCancelImport')
};

let toastTimer = null;

function showToast(text) {
  els.toast.textContent = text;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2200);
}

function showError(msg) {
  els.errorBox.textContent = msg;
  els.errorBox.classList.remove('hidden');
  els.mainContent.classList.add('hidden');
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    showToast('Không thể sao chép vào clipboard');
  }
}

async function execStorageAction(storageType, action, payload = {}) {
  const results = await chrome.scripting.executeScript({
    target: { tabId: state.tabId },
    args: [storageType, action, payload],
    func: (type, op, data) => {
      const store = type === 'localStorage' ? window.localStorage : window.sessionStorage;
      if (op === 'set') {
        if (data.oldKey && data.oldKey !== data.key) {
          store.removeItem(data.oldKey);
        }
        store.setItem(data.key, data.value);
      } else if (op === 'remove') {
        store.removeItem(data.key);
      } else if (op === 'clear') {
        store.clear();
      } else if (op === 'import') {
        for (const entry of data.entries) {
          store.setItem(entry.key, entry.value);
        }
      }
      return true;
    }
  });
  return results?.[0]?.result;
}

async function loadState() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) {
    showError('Không tìm thấy tab đang hoạt động.');
    return;
  }

  state.tabId = tab.id;
  state.url = tab.url;

  const res = await chrome.runtime.sendMessage({
    type: 'GET_TAB_STATE',
    tabId: tab.id,
    url: tab.url
  });

  if (!res?.ok) {
    els.domainPill.textContent = 'Trang hệ thống';
    showError(res?.error || 'Không thể đọc dữ liệu trên trang này.');
    return;
  }

  els.errorBox.classList.add('hidden');
  els.mainContent.classList.remove('hidden');

  state.domain = res.domain;
  state.cookies = res.cookies || [];
  state.localStorage = res.localStorage || [];
  state.sessionStorage = res.sessionStorage || [];
  state.profiles = res.profiles || [];
  state.activeProfileId = res.activeProfileId || null;

  els.domainPill.textContent = state.domain;
  els.domainPill.title = state.url;

  renderCounts();
  renderProfiles();
  renderItems();
}

function renderCounts() {
  els.countCookies.textContent = String(state.cookies.length);
  els.countLocal.textContent = String(state.localStorage.length);
  els.countSession.textContent = String(state.sessionStorage.length);
  els.profileCountBadge.textContent = String(state.profiles.length);
  els.btnCopyHeader.classList.toggle('hidden', state.activeTab !== 'cookies');
}

function renderProfiles() {
  els.profileList.textContent = '';

  if (state.profiles.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'profile-empty';
    empty.textContent = 'Chưa có hồ sơ cho tên miền này. Nhấn "+ Lưu phiên" để chụp trạng thái đăng nhập.';
    els.profileList.appendChild(empty);
    return;
  }

  for (const profile of state.profiles) {
    const chip = document.createElement('div');
    chip.className = `profile-chip${profile.id === state.activeProfileId ? ' active' : ''}`;

    const switchBtn = document.createElement('button');
    switchBtn.type = 'button';
    switchBtn.className = 'profile-switch-btn';
    const cookieCount = (profile.cookies || []).length;
    const lsCount = (profile.localStorage || []).length;
    const ssCount = (profile.sessionStorage || []).length;
    switchBtn.title = `Đổi sang "${profile.name}" (${cookieCount} cookie, ${lsCount} LS, ${ssCount} SS)`;

    const dot = document.createElement('span');
    dot.className = 'profile-dot';

    const nameEl = document.createElement('span');
    nameEl.className = 'profile-name';
    nameEl.textContent = profile.name;

    const timeEl = document.createElement('span');
    timeEl.className = 'profile-time';
    timeEl.textContent = formatShortTimestamp(profile.updatedAt);

    switchBtn.append(dot, nameEl, timeEl);
    switchBtn.addEventListener('click', () => switchProfile(profile));

    const updateBtn = document.createElement('button');
    updateBtn.type = 'button';
    updateBtn.className = 'profile-mini-btn';
    updateBtn.title = `Cập nhật snapshot cho "${profile.name}"`;
    updateBtn.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>';
    updateBtn.addEventListener('click', () => updateProfileSnapshot(profile.id));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'profile-mini-btn danger';
    delBtn.title = `Xóa hồ sơ "${profile.name}"`;
    delBtn.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
    delBtn.addEventListener('click', () => deleteProfile(profile.id));

    chip.append(switchBtn, updateBtn, delBtn);
    els.profileList.appendChild(chip);
  }
}

async function saveProfile(name) {
  const trimmed = name.trim();
  if (!trimmed) return;

  const stored = await chrome.storage.local.get([STORAGE_PROFILES_KEY, STORAGE_ACTIVE_KEY]);
  const byDomain = stored[STORAGE_PROFILES_KEY] || {};
  const activeByDomain = stored[STORAGE_ACTIVE_KEY] || {};
  const list = byDomain[state.domain] || [];

  const existingIndex = list.findIndex((p) => p.name.toLowerCase() === trimmed.toLowerCase());
  const snapshot = {
    id: existingIndex >= 0 ? list[existingIndex].id : `pf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: trimmed,
    updatedAt: Date.now(),
    cookies: state.cookies,
    localStorage: state.localStorage,
    sessionStorage: state.sessionStorage
  };

  if (existingIndex >= 0) {
    list[existingIndex] = snapshot;
  } else {
    list.unshift(snapshot);
  }

  byDomain[state.domain] = list;
  activeByDomain[state.domain] = snapshot.id;
  await chrome.storage.local.set({
    [STORAGE_PROFILES_KEY]: byDomain,
    [STORAGE_ACTIVE_KEY]: activeByDomain
  });

  state.profiles = list;
  state.activeProfileId = snapshot.id;
  renderCounts();
  renderProfiles();
  showToast(`Đã lưu hồ sơ "${trimmed}"`);
}

async function updateProfileSnapshot(profileId) {
  const stored = await chrome.storage.local.get(STORAGE_PROFILES_KEY);
  const byDomain = stored[STORAGE_PROFILES_KEY] || {};
  const list = byDomain[state.domain] || [];
  const target = list.find((p) => p.id === profileId);
  if (!target) return;

  target.updatedAt = Date.now();
  target.cookies = state.cookies;
  target.localStorage = state.localStorage;
  target.sessionStorage = state.sessionStorage;

  byDomain[state.domain] = list;
  await chrome.storage.local.set({ [STORAGE_PROFILES_KEY]: byDomain });
  state.profiles = list;
  renderProfiles();
  showToast(`Đã cập nhật "${target.name}"`);
}

async function deleteProfile(profileId) {
  const stored = await chrome.storage.local.get([STORAGE_PROFILES_KEY, STORAGE_ACTIVE_KEY]);
  const byDomain = stored[STORAGE_PROFILES_KEY] || {};
  const activeByDomain = stored[STORAGE_ACTIVE_KEY] || {};
  const list = (byDomain[state.domain] || []).filter((p) => p.id !== profileId);

  byDomain[state.domain] = list;
  if (activeByDomain[state.domain] === profileId) {
    delete activeByDomain[state.domain];
  }
  await chrome.storage.local.set({
    [STORAGE_PROFILES_KEY]: byDomain,
    [STORAGE_ACTIVE_KEY]: activeByDomain
  });

  state.profiles = list;
  state.activeProfileId = activeByDomain[state.domain] || null;
  renderCounts();
  renderProfiles();
  showToast('Đã xóa hồ sơ');
}

async function switchProfile(profile) {
  showToast(`Đang đổi sang "${profile.name}"...`);
  const res = await chrome.runtime.sendMessage({
    type: 'SWITCH_PROFILE',
    tabId: state.tabId,
    url: state.url,
    domain: state.domain,
    profileId: profile.id
  });

  if (!res?.ok) {
    showToast(res?.error || 'Không thể đổi tài khoản');
    return;
  }

  state.activeProfileId = profile.id;
  renderProfiles();
  showToast(`Đã chuyển sang "${profile.name}" & tải lại trang`);
  setTimeout(() => loadState().catch(() => {}), 750);
}

function getActiveItems() {
  const q = state.search.trim().toLowerCase();
  const source =
    state.activeTab === 'cookies'
      ? state.cookies.map((c) => ({ key: c.name, value: c.value, raw: c }))
      : state[state.activeTab].map((s) => ({ key: s.key, value: s.value, raw: s }));

  if (!q) return source;
  return source.filter(
    (item) => item.key.toLowerCase().includes(q) || String(item.value).toLowerCase().includes(q)
  );
}

function renderItems() {
  els.itemList.textContent = '';
  const items = getActiveItems();

  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = state.search
      ? 'Không tìm thấy mục khớp với từ khóa.'
      : `Chưa có dữ liệu trong ${state.activeTab}.`;
    els.itemList.appendChild(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'item-row';

    const top = document.createElement('div');
    top.className = 'item-top';

    const keyWrap = document.createElement('div');
    keyWrap.className = 'item-key-wrap';

    const keyEl = document.createElement('span');
    keyEl.className = 'item-key';
    keyEl.textContent = item.key;
    keyEl.title = item.key;
    keyWrap.appendChild(keyEl);

    // JWT Auto-Detector
    const jwt = decodeJwtToken(item.value);
    if (jwt) {
      const jwtBtn = document.createElement('button');
      jwtBtn.type = 'button';
      jwtBtn.className = `jwt-pill${jwt.isExpired ? ' expired' : ''}`;
      jwtBtn.textContent = 'JWT';
      jwtBtn.title = `Giải mã JWT (${jwt.statusLabel})`;
      jwtBtn.addEventListener('click', () => openJwtModal(item.key, jwt));
      keyWrap.appendChild(jwtBtn);
    }

    const actions = document.createElement('div');
    actions.className = 'row-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'row-action-btn';
    copyBtn.title = 'Sao chép giá trị';
    copyBtn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
    copyBtn.addEventListener('click', () => copyText(item.value, `Đã sao chép "${item.key}"`));

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'row-action-btn';
    editBtn.title = 'Chỉnh sửa';
    editBtn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>';
    editBtn.addEventListener('click', () => openEditModal(item));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'row-action-btn danger';
    delBtn.title = 'Xóa';
    delBtn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';
    delBtn.addEventListener('click', () => deleteItem(item));

    actions.append(copyBtn, editBtn, delBtn);
    top.append(keyWrap, actions);

    const valEl = document.createElement('div');
    valEl.className = 'item-value';
    valEl.textContent = item.value || '(trống)';
    valEl.title = item.value;

    row.append(top, valEl);

    if (state.activeTab === 'cookies') {
      const c = item.raw;
      const meta = document.createElement('div');
      meta.className = 'item-meta';

      const domainPill = document.createElement('span');
      domainPill.className = 'meta-pill';
      domainPill.textContent = c.domain || state.domain;
      meta.appendChild(domainPill);

      if (c.secure) {
        const sPill = document.createElement('span');
        sPill.className = 'meta-pill secure';
        sPill.textContent = 'Secure';
        meta.appendChild(sPill);
      }
      if (c.httpOnly) {
        const hPill = document.createElement('span');
        hPill.className = 'meta-pill warn';
        hPill.textContent = 'HttpOnly';
        meta.appendChild(hPill);
      }
      if (c.session) {
        const sesPill = document.createElement('span');
        sesPill.className = 'meta-pill';
        sesPill.textContent = 'Session';
        meta.appendChild(sesPill);
      }

      row.appendChild(meta);
    }

    fragment.appendChild(row);
  }

  els.itemList.appendChild(fragment);
}

function openEditModal(item = null) {
  state.editingItem = item;
  const isCookie = state.activeTab === 'cookies';
  els.cookieExtraFields.classList.toggle('hidden', !isCookie);
  els.editModalTitle.textContent = item
    ? `Sửa ${isCookie ? 'Cookie' : state.activeTab}`
    : `Thêm ${isCookie ? 'Cookie' : state.activeTab}`;

  if (item) {
    els.editKey.value = item.key;
    els.editValue.value = item.value;
    if (isCookie) {
      els.editPath.value = item.raw.path || '/';
      els.editSameSite.value = item.raw.sameSite || 'lax';
      els.editSecure.checked = Boolean(item.raw.secure);
      els.editHttpOnly.checked = Boolean(item.raw.httpOnly);
      els.editSession.checked = Boolean(item.raw.session);
    }
  } else {
    els.editKey.value = '';
    els.editValue.value = '';
    els.editPath.value = '/';
    els.editSameSite.value = 'lax';
    els.editSecure.checked = state.url.startsWith('https://');
    els.editHttpOnly.checked = false;
    els.editSession.checked = false;
  }

  els.editModal.classList.remove('hidden');
  els.editKey.focus();
}

function closeEditModal() {
  els.editModal.classList.add('hidden');
  state.editingItem = null;
}

async function saveEditedItem(e) {
  e.preventDefault();
  const key = els.editKey.value.trim();
  const value = els.editValue.value;
  if (!key) return;

  if (state.activeTab === 'cookies') {
    const oldCookie = state.editingItem?.raw;
    if (oldCookie && oldCookie.name !== key) {
      const protocol = oldCookie.secure ? 'https:' : 'http:';
      const host = (oldCookie.domain || state.domain).replace(/^\./, '');
      await chrome.cookies.remove({
        url: `${protocol}//${host}${oldCookie.path || '/'}`,
        name: oldCookie.name,
        storeId: oldCookie.storeId
      });
    }

    const expirationDate = els.editSession.checked
      ? undefined
      : oldCookie?.expirationDate || Math.floor(Date.now() / 1000) + 86400 * 30;

    const details = buildCookieSetDetails(
      {
        name: key,
        value,
        domain: oldCookie?.domain,
        hostOnly: oldCookie ? oldCookie.hostOnly : true,
        path: els.editPath.value.trim() || '/',
        secure: els.editSecure.checked,
        httpOnly: els.editHttpOnly.checked,
        sameSite: els.editSameSite.value,
        session: els.editSession.checked,
        expirationDate
      },
      state.url
    );

    await chrome.cookies.set(details);
  } else {
    await execStorageAction(state.activeTab, 'set', {
      oldKey: state.editingItem?.key,
      key,
      value
    });
  }

  closeEditModal();
  await loadState();
  showToast(`Đã lưu "${key}"`);
}

async function deleteItem(item) {
  if (state.activeTab === 'cookies') {
    const c = item.raw;
    const protocol = c.secure ? 'https:' : 'http:';
    const host = (c.domain || state.domain).replace(/^\./, '');
    await chrome.cookies.remove({
      url: `${protocol}//${host}${c.path || '/'}`,
      name: c.name,
      storeId: c.storeId
    });
  } else {
    await execStorageAction(state.activeTab, 'remove', { key: item.key });
  }
  await loadState();
  showToast(`Đã xóa "${item.key}"`);
}

function openJwtModal(keyName, jwt) {
  state.activeJwtPayload = jwt.payload;
  els.jwtModalTitle.textContent = `JWT · ${keyName}`;
  els.jwtStatusBadge.textContent = jwt.statusLabel;
  els.jwtStatusBadge.className = `status-pill ${jwt.status}`;
  els.jwtAlgBadge.textContent = jwt.header?.alg || 'JWT';

  const metaLines = [jwt.timeDetail];
  if (jwt.expMs) {
    metaLines.push(`Hết hạn lúc: ${new Date(jwt.expMs).toLocaleString('vi-VN')}`);
  }
  if (jwt.iatMs) {
    metaLines.push(`Cấp lúc: ${new Date(jwt.iatMs).toLocaleString('vi-VN')}`);
  }
  els.jwtMetaRow.textContent = '';
  for (const line of metaLines) {
    const div = document.createElement('div');
    div.textContent = line;
    els.jwtMetaRow.appendChild(div);
  }

  els.jwtHeaderPre.textContent = JSON.stringify(jwt.header, null, 2);
  els.jwtPayloadPre.textContent = JSON.stringify(jwt.payload, null, 2);
  els.jwtModal.classList.remove('hidden');
}

function openImportModal() {
  els.importError.classList.add('hidden');
  els.importJsonInput.value = '';
  const isCookie = state.activeTab === 'cookies';
  els.importModalTitle.textContent = `Nhập JSON vào ${isCookie ? 'Cookies' : state.activeTab}`;
  els.importHint.textContent = isCookie
    ? 'Hỗ trợ mảng cookie JSON (xuất từ extension) hoặc object {"name": "value"}.'
    : 'Hỗ trợ object {"key": "value"} hoặc mảng [{"key": "...", "value": "..."}].';
  els.importJsonInput.placeholder = isCookie
    ? '[{"name": "token", "value": "eyJ..."}]'
    : '{"theme": "light", "user_id": "42"}';
  els.importModal.classList.remove('hidden');
  els.importJsonInput.focus();
}

async function handleImportSubmit(e) {
  e.preventDefault();
  els.importError.classList.add('hidden');
  try {
    const parsed = parseImportJson(els.importJsonInput.value, state.activeTab);
    if (state.activeTab === 'cookies') {
      for (const c of parsed) {
        const details = buildCookieSetDetails(c, state.url);
        await chrome.cookies.set(details);
      }
      showToast(`Đã nhập ${parsed.length} cookie`);
    } else {
      await execStorageAction(state.activeTab, 'import', { entries: parsed });
      showToast(`Đã nhập ${parsed.length} mục vào ${state.activeTab}`);
    }
    els.importModal.classList.add('hidden');
    await loadState();
  } catch (err) {
    els.importError.textContent = err?.message || 'Không thể nhập JSON.';
    els.importError.classList.remove('hidden');
  }
}

function bindEvents() {
  els.btnRefresh.addEventListener('click', () => loadState());

  // Save profile inline toggle
  els.btnToggleSaveProfile.addEventListener('click', () => {
    els.saveProfileForm.classList.toggle('hidden');
    if (!els.saveProfileForm.classList.contains('hidden')) {
      els.profileNameInput.value = '';
      els.profileNameInput.focus();
    }
  });

  els.btnCancelSaveProfile.addEventListener('click', () => {
    els.saveProfileForm.classList.add('hidden');
  });

  els.saveProfileForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveProfile(els.profileNameInput.value);
    els.saveProfileForm.classList.add('hidden');
  });

  // Tabs
  for (const btn of els.tabBtns) {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      els.tabBtns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      els.clearConfirmBar.classList.add('hidden');
      renderCounts();
      renderItems();
    });
  }

  // Search
  els.searchInput.addEventListener('input', (e) => {
    state.search = e.target.value;
    renderItems();
  });

  // Toolbar actions
  els.btnAddItem.addEventListener('click', () => openEditModal(null));

  els.btnCopyHeader.addEventListener('click', () => {
    const header = formatCookieHeader(state.cookies);
    if (!header) {
      showToast('Không có cookie nào để sao chép');
      return;
    }
    copyText(header, 'Đã sao chép Cookie Header (curl / Postman)');
  });

  els.btnCopyJson.addEventListener('click', () => {
    const data =
      state.activeTab === 'cookies'
        ? state.cookies
        : Object.fromEntries(state[state.activeTab].map((x) => [x.key, x.value]));
    copyText(JSON.stringify(data, null, 2), `Đã sao chép JSON (${state.activeTab})`);
  });

  els.btnImportJson.addEventListener('click', openImportModal);

  els.btnClearTab.addEventListener('click', () => {
    els.clearConfirmText.textContent = `Xóa toàn bộ ${state.activeTab} của ${state.domain}?`;
    els.clearConfirmBar.classList.remove('hidden');
  });

  els.btnCancelClear.addEventListener('click', () => {
    els.clearConfirmBar.classList.add('hidden');
  });

  els.btnConfirmClear.addEventListener('click', async () => {
    els.clearConfirmBar.classList.add('hidden');
    if (state.activeTab === 'cookies') {
      await chrome.runtime.sendMessage({ type: 'CLEAR_DOMAIN_COOKIES', url: state.url });
    } else {
      await execStorageAction(state.activeTab, 'clear');
    }
    await loadState();
    showToast(`Đã xóa toàn bộ ${state.activeTab}`);
  });

  // Modals
  els.btnCloseEditModal.addEventListener('click', closeEditModal);
  els.btnCancelEdit.addEventListener('click', closeEditModal);
  els.editItemForm.addEventListener('submit', saveEditedItem);

  els.btnCloseJwtModal.addEventListener('click', () => els.jwtModal.classList.add('hidden'));
  els.btnCopyJwtPayload.addEventListener('click', () => {
    if (state.activeJwtPayload) {
      copyText(JSON.stringify(state.activeJwtPayload, null, 2), 'Đã sao chép JWT Payload');
    }
  });

  els.btnCloseImportModal.addEventListener('click', () => els.importModal.classList.add('hidden'));
  els.btnCancelImport.addEventListener('click', () => els.importModal.classList.add('hidden'));
  els.importJsonForm.addEventListener('submit', handleImportSubmit);

  // Close modals on Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      els.editModal.classList.add('hidden');
      els.jwtModal.classList.add('hidden');
      els.importModal.classList.add('hidden');
    }
  });
}

bindEvents();
loadState();
