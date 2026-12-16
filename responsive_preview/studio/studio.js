import {
  DEVICE_PRESETS,
  STUDIO_PRESET_SETS,
  computeFrameScale,
  detectTailwindBreakpoint,
  normalizeStudioUrl
} from '../lib/breakpoints.js';
import { DEFAULT_PREFS, loadPrefs, savePrefs } from '../lib/storage.js';

const SYNC_SOURCE = 'rp-sync-bridge';
const DEVICE_KEYS = ['mobile', 'tablet', 'desktop'];

let prefs = structuredClone(DEFAULT_PREFS);
let currentUrl = 'https://example.com';

const el = {
  urlForm: document.getElementById('urlForm'),
  urlInput: document.getElementById('urlInput'),
  btnRotate: document.getElementById('btnRotate'),
  btnSyncScroll: document.getElementById('btnSyncScroll'),
  btnSyncClick: document.getElementById('btnSyncClick'),
  presetSelect: document.getElementById('presetSelect'),
  btnReloadAll: document.getElementById('btnReloadAll'),
  statusBanner: document.getElementById('statusBanner'),
  stage: document.getElementById('stage')
};

const frames = {
  mobile: document.getElementById('frame-mobile'),
  tablet: document.getElementById('frame-tablet'),
  desktop: document.getElementById('frame-desktop')
};

function showBanner(msg) {
  if (!msg) {
    el.statusBanner.classList.add('hidden');
    return;
  }
  el.statusBanner.textContent = msg;
  el.statusBanner.classList.remove('hidden');
}

function getDeviceSpec(key) {
  const base =
    key === 'desktop' && prefs.desktopModel === 'desktop2k'
      ? DEVICE_PRESETS.desktop2k
      : DEVICE_PRESETS[key];
  const width = prefs.rotated ? base.height : base.width;
  const height = prefs.rotated ? base.width : base.height;
  return {
    ...base,
    width,
    height
  };
}

function requestSyncBridgeInjection() {
  chrome.runtime.sendMessage({ type: 'RP_INJECT_SYNC_BRIDGE' }).catch(() => {});
}

function layoutFrames() {
  const visibleKeys = DEVICE_KEYS.filter((k) => prefs.visibleDevices[k]);
  const stageRect = el.stage.getBoundingClientRect();
  const stagePadX = 48;
  const stagePadY = 48;
  const cardGap = 24;
  const headerAndBezelH = 62;
  const availH = Math.max(240, stageRect.height - stagePadY - headerAndBezelH);
  const totalWidthAvail = Math.max(
    320,
    stageRect.width - stagePadX - Math.max(0, visibleKeys.length - 1) * cardGap
  );

  // Proportional width budget for Auto Fit so all 3 devices sit comfortably side-by-side
  const specs = Object.fromEntries(DEVICE_KEYS.map((k) => [k, getDeviceSpec(k)]));
  const sumRawWidths = visibleKeys.reduce((acc, k) => acc + specs[k].width, 0) || 1;

  for (const key of DEVICE_KEYS) {
    const card = document.querySelector(`.device-card[data-device="${key}"]`);
    const isVisible = Boolean(prefs.visibleDevices[key]);
    card.classList.toggle('hidden', !isVisible);
    if (!isVisible) continue;

    const spec = specs[key];
    const bp = detectTailwindBreakpoint(spec.width);
    const shareW = (spec.width / sumRawWidths) * totalWidthAvail - 18;
    const zoomArg = prefs.zoom === 'auto' ? 'auto' : Number(prefs.zoom);
    const { scale, scaledW, scaledH } = computeFrameScale(
      spec.width,
      spec.height,
      shareW,
      availH,
      zoomArg
    );

    const modelEl = document.querySelector(`[data-model="${key}"]`);
    const dimEl = document.querySelector(`[data-dim="${key}"]`);
    const bpEl = document.querySelector(`[data-bp="${key}"]`);
    const scaleEl = document.querySelector(`[data-scale="${key}"]`);
    const boxEl = document.querySelector(`[data-box="${key}"]`);
    const iframe = frames[key];

    modelEl.textContent = spec.model;
    dimEl.textContent = `${spec.width} × ${spec.height}`;
    bpEl.textContent = bp.name;
    scaleEl.textContent = `${Math.round(scale * 100)}%`;

    boxEl.style.width = `${scaledW}px`;
    boxEl.style.height = `${scaledH}px`;

    iframe.style.width = `${spec.width}px`;
    iframe.style.height = `${spec.height}px`;
    iframe.style.transform = `scale(${scale})`;
  }
}

function renderToolbar() {
  for (const key of DEVICE_KEYS) {
    const btn = document.querySelector(`[data-device-toggle="${key}"]`);
    btn.classList.toggle('active', Boolean(prefs.visibleDevices[key]));
  }

  el.btnRotate.classList.toggle('active', Boolean(prefs.rotated));
  el.btnSyncScroll.classList.toggle('active', Boolean(prefs.syncScroll));
  el.btnSyncClick.classList.toggle('active', Boolean(prefs.syncClick));

  document.querySelectorAll('[data-zoom]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.zoom === String(prefs.zoom));
  });

  // Match preset dropdown if exact match
  for (const preset of Object.values(STUDIO_PRESET_SETS)) {
    const matchDevices = DEVICE_KEYS.every(
      (k) => Boolean(prefs.visibleDevices[k]) === preset.devices.includes(k)
    );
    if (matchDevices && prefs.desktopModel === preset.desktopModel) {
      el.presetSelect.value = preset.id;
      break;
    }
  }
}

function loadUrlInFrames(url, forceReload = false) {
  const normalized = normalizeStudioUrl(url);
  if (!normalized) {
    showBanner('URL không hợp lệ. Vui lòng nhập địa chỉ http:// hoặc https://.');
    return;
  }

  showBanner('');
  currentUrl = normalized;
  el.urlInput.value = normalized;
  savePrefs({ lastUrl: normalized }).catch(() => {});

  for (const key of DEVICE_KEYS) {
    const iframe = frames[key];
    if (forceReload) {
      iframe.src = 'about:blank';
      requestAnimationFrame(() => {
        iframe.src = normalized;
      });
    } else if (iframe.src !== normalized) {
      iframe.src = normalized;
    }
  }
}

function applyPreset(presetId) {
  const preset = STUDIO_PRESET_SETS[presetId];
  if (!preset) return;
  prefs.visibleDevices = {
    mobile: preset.devices.includes('mobile'),
    tablet: preset.devices.includes('tablet'),
    desktop: preset.devices.includes('desktop')
  };
  prefs.desktopModel = preset.desktopModel;
  savePrefs({
    visibleDevices: prefs.visibleDevices,
    desktopModel: prefs.desktopModel
  }).catch(() => {});
  renderToolbar();
  layoutFrames();
}

// Relay scroll and click events between frames
window.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || msg.source !== SYNC_SOURCE) return;

  if (msg.type === 'SCROLL' && prefs.syncScroll) {
    for (const key of DEVICE_KEYS) {
      if (!prefs.visibleDevices[key]) continue;
      const iframe = frames[key];
      if (iframe.name === msg.frameId || !iframe.contentWindow) continue;
      iframe.contentWindow.postMessage(
        {
          source: SYNC_SOURCE,
          type: 'APPLY_SCROLL',
          frameId: msg.frameId,
          ratioY: msg.ratioY,
          ratioX: msg.ratioX
        },
        '*'
      );
    }
  } else if (msg.type === 'CLICK' && prefs.syncClick) {
    for (const key of DEVICE_KEYS) {
      if (!prefs.visibleDevices[key]) continue;
      const iframe = frames[key];
      if (iframe.name === msg.frameId || !iframe.contentWindow) continue;
      iframe.contentWindow.postMessage(
        {
          source: SYNC_SOURCE,
          type: 'APPLY_CLICK',
          frameId: msg.frameId,
          selector: msg.selector,
          href: msg.href
        },
        '*'
      );
    }
  }
});

// Wire toolbar events
el.urlForm.addEventListener('submit', (e) => {
  e.preventDefault();
  loadUrlInFrames(el.urlInput.value, false);
});

document.querySelectorAll('[data-device-toggle]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.deviceToggle;
    const enabledCount = DEVICE_KEYS.filter((k) => prefs.visibleDevices[k]).length;
    if (prefs.visibleDevices[key] && enabledCount <= 1) {
      return; // Always keep at least 1 viewport open
    }
    prefs.visibleDevices[key] = !prefs.visibleDevices[key];
    savePrefs({ visibleDevices: prefs.visibleDevices }).catch(() => {});
    renderToolbar();
    layoutFrames();
  });
});

el.btnRotate.addEventListener('click', () => {
  prefs.rotated = !prefs.rotated;
  savePrefs({ rotated: prefs.rotated }).catch(() => {});
  renderToolbar();
  layoutFrames();
});

el.btnSyncScroll.addEventListener('click', () => {
  prefs.syncScroll = !prefs.syncScroll;
  savePrefs({ syncScroll: prefs.syncScroll }).catch(() => {});
  renderToolbar();
  if (prefs.syncScroll) requestSyncBridgeInjection();
});

el.btnSyncClick.addEventListener('click', () => {
  prefs.syncClick = !prefs.syncClick;
  savePrefs({ syncClick: prefs.syncClick }).catch(() => {});
  renderToolbar();
  if (prefs.syncClick) requestSyncBridgeInjection();
});

document.querySelectorAll('[data-zoom]').forEach((btn) => {
  btn.addEventListener('click', () => {
    prefs.zoom = btn.dataset.zoom;
    savePrefs({ zoom: prefs.zoom }).catch(() => {});
    renderToolbar();
    layoutFrames();
  });
});

el.presetSelect.addEventListener('change', () => {
  applyPreset(el.presetSelect.value);
});

el.btnReloadAll.addEventListener('click', () => {
  loadUrlInFrames(currentUrl, true);
});

document.querySelectorAll('[data-reload-device]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.reloadDevice;
    const iframe = frames[key];
    iframe.src = 'about:blank';
    requestAnimationFrame(() => {
      iframe.src = currentUrl;
    });
  });
});

for (const key of DEVICE_KEYS) {
  frames[key].addEventListener('load', () => {
    if (frames[key].src && frames[key].src !== 'about:blank') {
      requestSyncBridgeInjection();
    }
  });
}

window.addEventListener('resize', () => {
  layoutFrames();
});

async function bootstrap() {
  // Ensure DNR frame-unlock rule is active BEFORE loading external URLs
  await chrome.runtime.sendMessage({ type: 'RP_STUDIO_REGISTER' }).catch(() => {});

  prefs = await loadPrefs();

  const params = new URLSearchParams(window.location.search);
  const presetParam = params.get('preset');
  if (presetParam && STUDIO_PRESET_SETS[presetParam]) {
    const p = STUDIO_PRESET_SETS[presetParam];
    prefs.visibleDevices = {
      mobile: p.devices.includes('mobile'),
      tablet: p.devices.includes('tablet'),
      desktop: p.devices.includes('desktop')
    };
    prefs.desktopModel = p.desktopModel;
  }

  const initialUrl = params.get('url') || prefs.lastUrl || 'https://example.com';

  renderToolbar();
  layoutFrames();
  loadUrlInFrames(initialUrl, false);
}

bootstrap();
