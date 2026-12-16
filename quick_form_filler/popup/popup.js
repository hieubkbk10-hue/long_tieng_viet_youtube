const els = {
  errorBox: document.getElementById('errorBox'),
  btnLocaleVi: document.getElementById('btnLocaleVi'),
  btnLocaleEn: document.getElementById('btnLocaleEn'),
  btnFillForm: document.getElementById('btnFillForm'),
  fieldStatusDesc: document.getElementById('fieldStatusDesc'),
  btnFillSubmit: document.getElementById('btnFillSubmit'),
  btnClearForm: document.getElementById('btnClearForm'),
  btnTogglePasswords: document.getElementById('btnTogglePasswords'),
  lblTogglePass: document.getElementById('lblTogglePass'),
  domainPill: document.getElementById('domainPill'),
  saveSnapshotForm: document.getElementById('saveSnapshotForm'),
  snapshotNameInput: document.getElementById('snapshotNameInput'),
  snapshotList: document.getElementById('snapshotList'),
  emptySnapshots: document.getElementById('emptySnapshots'),
  toast: document.getElementById('toast')
};

let currentLocale = 'vi';
let currentDomain = 'local-page';
let snapshotsByDomain = {};
let pageFieldCount = null;
let toastTimer = null;

function showError(msg) {
  if (!msg) {
    els.errorBox.classList.add('hidden');
    els.errorBox.textContent = '';
    return;
  }
  els.errorBox.textContent = msg;
  els.errorBox.classList.remove('hidden');
}

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, 1800);
}

function renderLocale() {
  els.btnLocaleVi.classList.toggle('active', currentLocale === 'vi');
  els.btnLocaleEn.classList.toggle('active', currentLocale === 'en');
  const localeLabel = currentLocale === 'en' ? 'Global EN' : 'Việt Nam';
  if (typeof pageFieldCount === 'number') {
    els.fieldStatusDesc.textContent = pageFieldCount > 0
      ? `${pageFieldCount} trường sẵn sàng · ${localeLabel}`
      : `Không có ô nhập liệu · ${localeLabel}`;
  } else {
    els.fieldStatusDesc.textContent = `Dữ liệu chuẩn ${localeLabel} · React/Vue/Next.js`;
  }
}

function renderPasswordToggle(revealed) {
  els.btnTogglePasswords.classList.toggle('is-active', !!revealed);
  els.lblTogglePass.textContent = revealed ? 'Ẩn mật khẩu' : 'Hiện mật khẩu';
}

function renderSnapshots() {
  const list = snapshotsByDomain[currentDomain] || [];
  els.snapshotList.innerHTML = '';
  els.emptySnapshots.classList.toggle('hidden', list.length > 0);

  for (const snap of list) {
    const row = document.createElement('div');
    row.className = 'snapshot-item';

    const meta = document.createElement('div');
    meta.className = 'snapshot-meta';
    const nameEl = document.createElement('span');
    nameEl.className = 'snapshot-name';
    nameEl.textContent = snap.name;
    nameEl.title = snap.name;

    const countEl = document.createElement('span');
    countEl.className = 'snapshot-count';
    countEl.textContent = `${snap.fields.length} ô`;
    meta.append(nameEl, countEl);

    const actions = document.createElement('div');
    actions.className = 'snapshot-actions';

    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'btn-apply';
    applyBtn.textContent = 'Điền';
    applyBtn.addEventListener('click', async () => {
      showError('');
      const res = await chrome.runtime.sendMessage({
        type: 'BG_APPLY_SNAPSHOT',
        snapshot: snap
      });
      if (!res?.ok) {
        showError(res?.error || 'Không thể điền mẫu này.');
        return;
      }
      showToast(`Đã điền mẫu "${snap.name}"`);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-del';
    delBtn.textContent = '×';
    delBtn.title = 'Xóa mẫu';
    delBtn.addEventListener('click', async () => {
      const next = (snapshotsByDomain[currentDomain] || []).filter((s) => s.id !== snap.id);
      snapshotsByDomain[currentDomain] = next;
      await chrome.storage.local.set({ snapshotsByDomain });
      renderSnapshots();
      showToast('Đã xóa mẫu');
    });

    actions.append(applyBtn, delBtn);
    row.append(meta, actions);
    els.snapshotList.appendChild(row);
  }
}

async function setLocale(locale) {
  currentLocale = locale === 'en' ? 'en' : 'vi';
  await chrome.storage.local.set({ locale: currentLocale });
  renderLocale();
}

els.btnLocaleVi.addEventListener('click', () => setLocale('vi'));
els.btnLocaleEn.addEventListener('click', () => setLocale('en'));

els.btnFillForm.addEventListener('click', async () => {
  showError('');
  const res = await chrome.runtime.sendMessage({
    type: 'BG_FILL_FORM',
    locale: currentLocale,
    includeOptional: true,
    submitAfter: false
  });
  if (!res?.ok) {
    showError(res?.error || 'Không thể điền form trên trang này.');
    return;
  }
  showToast(res.filledCount > 0 ? `Đã điền ${res.filledCount} trường` : 'Không có trường để điền');
});

els.btnFillSubmit.addEventListener('click', async () => {
  showError('');
  const res = await chrome.runtime.sendMessage({
    type: 'BG_FILL_FORM',
    locale: currentLocale,
    includeOptional: true,
    submitAfter: true
  });
  if (!res?.ok) {
    showError(res?.error || 'Không thể điền & gửi form trên trang này.');
    return;
  }
  showToast(`Đã điền ${res.filledCount} trường & gửi thử`);
});

els.btnClearForm.addEventListener('click', async () => {
  showError('');
  const res = await chrome.runtime.sendMessage({ type: 'BG_CLEAR_FORM' });
  if (!res?.ok) {
    showError(res?.error || 'Không thể xóa form trên trang này.');
    return;
  }
  showToast(`Đã xóa trắng ${res.clearedCount} trường`);
});

els.btnTogglePasswords.addEventListener('click', async () => {
  showError('');
  const res = await chrome.runtime.sendMessage({ type: 'BG_TOGGLE_PASSWORDS' });
  if (!res?.ok) {
    showError(res?.error || 'Không thể đổi trạng thái mật khẩu.');
    return;
  }
  renderPasswordToggle(res.revealed);
  showToast(res.count > 0 ? (res.revealed ? 'Đã hiện mật khẩu' : 'Đã ẩn mật khẩu') : 'Không có ô mật khẩu');
});

els.saveSnapshotForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('');

  const res = await chrome.runtime.sendMessage({ type: 'BG_CAPTURE_SNAPSHOT' });
  if (!res?.ok) {
    showError(res?.error || 'Không thể chụp dữ liệu form hiện tại.');
    return;
  }
  if (!res.fields || res.fields.length === 0) {
    showError('Form chưa có giá trị nào để lưu mẫu.');
    return;
  }

  const rawName = els.snapshotNameInput.value.trim();
  const domain = res.domain || currentDomain;
  currentDomain = domain;
  els.domainPill.textContent = domain;

  const existing = snapshotsByDomain[domain] || [];
  const name = rawName || `Mẫu #${existing.length + 1}`;
  const snapshot = {
    id: `snap_${Date.now()}`,
    name,
    domain,
    fields: res.fields,
    savedAt: Date.now()
  };

  snapshotsByDomain[domain] = [snapshot, ...existing].slice(0, 15);
  await chrome.storage.local.set({ snapshotsByDomain });
  els.snapshotNameInput.value = '';
  renderSnapshots();
  showToast(`Đã lưu mẫu "${name}" (${res.fields.length} ô)`);
});

async function init() {
  const stored = await chrome.storage.local.get(['locale', 'snapshotsByDomain']);
  currentLocale = stored.locale === 'en' ? 'en' : 'vi';
  snapshotsByDomain = stored.snapshotsByDomain && typeof stored.snapshotsByDomain === 'object'
    ? stored.snapshotsByDomain
    : {};

  renderLocale();

  const info = await chrome.runtime.sendMessage({ type: 'BG_INSPECT_PAGE' });
  if (info?.ok) {
    pageFieldCount = info.fieldCount;
    currentDomain = info.domain || 'local-page';
    els.domainPill.textContent = currentDomain;
    renderPasswordToggle(info.passwordsRevealed);
    renderLocale();
  } else if (info?.restricted) {
    els.domainPill.textContent = 'Trang hệ thống';
    showError(info.error);
  }

  renderSnapshots();
}

init();
