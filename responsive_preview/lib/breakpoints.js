/**
 * Pure core library for Responsive Breakpoint & Sync-Scroll Preview.
 * Zero browser-API dependencies so every function is unit-tested directly in Node.
 */

export const FRAME_UNLOCK_RULE_ID = 9001;

export const DEVICE_PRESETS = {
  mobile: {
    id: 'mobile',
    name: 'Mobile',
    model: 'iPhone 15',
    width: 390,
    height: 844
  },
  tablet: {
    id: 'tablet',
    name: 'Tablet',
    model: 'iPad',
    width: 768,
    height: 1024
  },
  desktop: {
    id: 'desktop',
    name: 'Desktop',
    model: 'Laptop',
    width: 1440,
    height: 900
  },
  desktop2k: {
    id: 'desktop2k',
    name: 'Desktop 2K',
    model: '2K QHD',
    width: 2560,
    height: 1440
  }
};

export const STUDIO_PRESET_SETS = {
  trio: {
    id: 'trio',
    label: 'iPhone 15 · iPad · Laptop',
    devices: ['mobile', 'tablet', 'desktop'],
    desktopModel: 'desktop'
  },
  mobileDesktop: {
    id: 'mobileDesktop',
    label: 'Mobile + Desktop',
    devices: ['mobile', 'desktop'],
    desktopModel: 'desktop'
  },
  mobileTablet: {
    id: 'mobileTablet',
    label: 'Mobile + Tablet',
    devices: ['mobile', 'tablet'],
    desktopModel: 'desktop'
  },
  trio2k: {
    id: 'trio2k',
    label: 'iPhone 15 · iPad · 2K',
    devices: ['mobile', 'tablet', 'desktop'],
    desktopModel: 'desktop2k'
  }
};

/**
 * Detects the active Tailwind CSS responsive breakpoint for a viewport width in px.
 * Breakpoints follow Tailwind defaults:
 *   xs: < 640
 *   sm: 640 - 767
 *   md: 768 - 1023
 *   lg: 1024 - 1279
 *   xl: 1280 - 1535
 *   2xl: >= 1536
 */
export function detectTailwindBreakpoint(width) {
  const w = Math.max(0, Math.floor(Number(width) || 0));
  if (w >= 1536) {
    return { name: '2xl', minWidth: 1536, range: '>= 1536px' };
  }
  if (w >= 1280) {
    return { name: 'xl', minWidth: 1280, range: '1280–1535px' };
  }
  if (w >= 1024) {
    return { name: 'lg', minWidth: 1024, range: '1024–1279px' };
  }
  if (w >= 768) {
    return { name: 'md', minWidth: 768, range: '768–1023px' };
  }
  if (w >= 640) {
    return { name: 'sm', minWidth: 640, range: '640–767px' };
  }
  return { name: 'xs', minWidth: 0, range: '< 640px' };
}

/**
 * Computes responsive scale factor and rendered CSS box dimensions so a device
 * viewport fits cleanly inside available stage space (or matches a fixed zoom).
 */
export function computeFrameScale(deviceW, deviceH, availW, availH, zoomMode = 'auto') {
  const dw = Math.max(1, Number(deviceW) || 1);
  const dh = Math.max(1, Number(deviceH) || 1);
  const aw = Math.max(80, Number(availW) || dw);
  const ah = Math.max(80, Number(availH) || dh);

  let scale;
  if (zoomMode === 'auto' || zoomMode == null) {
    const scaleX = aw / dw;
    const scaleY = ah / dh;
    scale = Math.min(1, scaleX, scaleY);
  } else {
    const numeric = Number(zoomMode);
    scale = Number.isFinite(numeric) && numeric > 0 ? Math.min(2, Math.max(0.15, numeric)) : 1;
  }

  scale = Math.round(scale * 1000) / 1000;
  return {
    scale,
    scaledW: Math.round(dw * scale),
    scaledH: Math.round(dh * scale)
  };
}

/**
 * Normalizes a user-typed URL for the Studio address bar.
 * Returns null if the protocol is unsafe or non-http(s).
 */
export function normalizeStudioUrl(rawInput) {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(\/|$)/i.test(candidate);
    candidate = `${isLocal ? 'http' : 'https'}://${candidate}`;
  }

  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Builds the temporary MV3 DeclarativeNetRequest rule that strips X-Frame-Options
 * and CSP headers ONLY for `sub_frame` requests initiated by this extension's Studio.
 */
export function buildFrameUnlockRule(extOrigin) {
  if (typeof extOrigin !== 'string' || !extOrigin.trim()) {
    throw new Error('extOrigin is required to build frame-unlock DNR rule');
  }

  let initiatorDomain = '';
  try {
    const parsed = new URL(extOrigin.trim());
    initiatorDomain = parsed.hostname;
  } catch {
    throw new Error(`Invalid extOrigin: ${extOrigin}`);
  }

  if (!initiatorDomain) {
    throw new Error(`Unable to extract initiator domain from extOrigin: ${extOrigin}`);
  }

  return {
    id: FRAME_UNLOCK_RULE_ID,
    priority: 100,
    action: {
      type: 'modifyHeaders',
      responseHeaders: [
        { header: 'x-frame-options', operation: 'remove' },
        { header: 'content-security-policy', operation: 'remove' },
        { header: 'content-security-policy-report-only', operation: 'remove' }
      ]
    },
    condition: {
      initiatorDomains: [initiatorDomain],
      resourceTypes: ['sub_frame']
    }
  };
}
