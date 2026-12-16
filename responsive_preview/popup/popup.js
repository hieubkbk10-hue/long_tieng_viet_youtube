const btnOpenStudio = document.getElementById('btnOpenStudio');
const chkBadge = document.getElementById('chkBadge');
const badgeStatePill = document.getElementById('badgeStatePill');
const errorBox = document.getElementById('errorBox');

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.classList.remove('hidden');
}

function hideError() {
  errorBox.classList.add('hidden');
}

function setBadgeUI(active, supported = true) {
  chkBadge.checked = active;
  chkBadge.disabled = !supported;
  badgeStatePill.textContent = !supported ? 'Không hỗ trợ' : active ? 'Đang bật' : 'Tắt';
  badgeStatePill.classList.toggle('on', active && supported);
}

async function openStudio(preset = 'trio') {
  hideError();
  const res = await chrome.runtime.sendMessage({
    type: 'RP_OPEN_STUDIO',
    preset
  });
  if (!res?.ok) {
    showError(res?.error || 'Không thể mở Studio.');
    return;
  }
  window.close();
}

btnOpenStudio.addEventListener('click', () => openStudio('trio'));

document.querySelectorAll('.preset-tile').forEach((btn) => {
  btn.addEventListener('click', () => {
    openStudio(btn.dataset.preset || 'trio');
  });
});

chkBadge.addEventListener('change', async () => {
  hideError();
  const res = await chrome.runtime.sendMessage({ type: 'RP_TOGGLE_BADGE' });
  if (!res?.ok) {
    setBadgeUI(false, true);
    showError(res?.error || 'Không thể bật nhãn Breakpoint trên trang này.');
    return;
  }
  setBadgeUI(res.active, true);
});

async function init() {
  const res = await chrome.runtime.sendMessage({ type: 'RP_GET_POPUP_CONTEXT' });
  if (res?.ok) {
    setBadgeUI(Boolean(res.active), Boolean(res.supported));
  }
}

init();
