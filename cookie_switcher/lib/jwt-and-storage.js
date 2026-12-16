/**
 * Pure utilities for JWT decoding, Cookie header formatting,
 * JSON import normalization, and Chrome cookie detail construction.
 */

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

function decodeBase64UrlToUtf8(segment) {
  if (!segment || !BASE64URL_RE.test(segment)) {
    return null;
  }
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);

  let binary;
  try {
    binary = atob(padded);
  } catch {
    return null;
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return binary;
  }
}

function formatDurationVi(absMs) {
  const totalSec = Math.max(1, Math.floor(absMs / 1000));
  if (totalSec < 60) return `${totalSec} giây`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) return `${totalMin} phút`;
  const totalHours = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  if (totalHours < 24) {
    return remMin > 0 ? `${totalHours} giờ ${remMin} phút` : `${totalHours} giờ`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `${days} ngày ${remHours} giờ` : `${days} ngày`;
}

/**
 * Detects and decodes a JWT token (raw or prefixed with "Bearer ").
 * Also supports URL-encoded JWT values commonly stored in cookies.
 * @param {string} rawValue
 * @param {number} [nowMs=Date.now()]
 */
export function decodeJwtToken(rawValue, nowMs = Date.now()) {
  if (typeof rawValue !== 'string') return null;

  let candidate = rawValue.trim();
  if (!candidate) return null;

  if (/^bearer\s+/i.test(candidate)) {
    candidate = candidate.replace(/^bearer\s+/i, '').trim();
  }

  if (candidate.startsWith('"') && candidate.endsWith('"') && candidate.length > 2) {
    candidate = candidate.slice(1, -1).trim();
  }

  if (candidate.includes('%2E') || candidate.includes('%2e')) {
    try {
      candidate = decodeURIComponent(candidate);
    } catch {
      // Keep original candidate
    }
  }

  const parts = candidate.split('.');
  if (parts.length !== 3) return null;
  if (!parts[0].startsWith('eyJ') || parts[1].length < 4 || parts[2].length < 1) {
    return null;
  }

  const headerText = decodeBase64UrlToUtf8(parts[0]);
  const payloadText = decodeBase64UrlToUtf8(parts[1]);
  if (!headerText || !payloadText) return null;

  let header;
  let payload;
  try {
    header = JSON.parse(headerText);
    payload = JSON.parse(payloadText);
  } catch {
    return null;
  }

  if (
    !header || typeof header !== 'object' || Array.isArray(header) ||
    !payload || typeof payload !== 'object' || Array.isArray(payload)
  ) {
    return null;
  }

  const hasExp = typeof payload.exp === 'number' && Number.isFinite(payload.exp);
  const hasIat = typeof payload.iat === 'number' && Number.isFinite(payload.iat);
  const expMs = hasExp ? payload.exp * 1000 : null;
  const iatMs = hasIat ? payload.iat * 1000 : null;

  let isExpired = false;
  let status = 'no_exp';
  let statusLabel = 'Không có hạn';
  let timeDetail = 'Token không chứa trường exp';

  if (expMs !== null) {
    const diffMs = expMs - nowMs;
    if (diffMs <= 0) {
      isExpired = true;
      status = 'expired';
      statusLabel = 'Hết hạn';
      timeDetail = `Đã hết hạn ${formatDurationVi(-diffMs)} trước`;
    } else {
      isExpired = false;
      status = 'valid';
      statusLabel = 'Còn hạn';
      timeDetail = `Còn ${formatDurationVi(diffMs)}`;
    }
  }

  return {
    valid: true,
    token: candidate,
    header,
    payload,
    signature: parts[2],
    expMs,
    iatMs,
    isExpired,
    status,
    statusLabel,
    timeDetail
  };
}

/**
 * Formats an array of cookies into an HTTP Cookie request header string:
 * `k1=v1; k2=v2` ready for curl / Postman.
 * @param {Array<{name: string, value: string}>} cookies
 */
export function formatCookieHeader(cookies) {
  if (!Array.isArray(cookies)) return '';
  const pairs = [];
  for (const item of cookies) {
    if (!item || typeof item.name !== 'string') continue;
    const name = item.name.trim();
    if (!name) continue;
    const value = item.value == null ? '' : String(item.value);
    pairs.push(`${name}=${value}`);
  }
  return pairs.join('; ');
}

/**
 * Parses and normalizes imported JSON for cookies or web storage (localStorage / sessionStorage).
 * @param {string} jsonText
 * @param {'cookies' | 'localStorage' | 'sessionStorage'} targetType
 */
export function parseImportJson(jsonText, targetType = 'cookies') {
  if (typeof jsonText !== 'string' || !jsonText.trim()) {
    throw new Error('Nội dung JSON đang trống.');
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('JSON không hợp lệ. Vui lòng kiểm tra cú pháp.');
  }

  if (targetType === 'cookies') {
    const list = [];
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const name = String(item.name ?? item.key ?? '').trim();
        if (!name) continue;
        list.push({
          name,
          value: item.value == null ? '' : String(item.value),
          domain: typeof item.domain === 'string' ? item.domain : undefined,
          path: typeof item.path === 'string' && item.path ? item.path : '/',
          secure: Boolean(item.secure),
          httpOnly: Boolean(item.httpOnly),
          sameSite: typeof item.sameSite === 'string' ? item.sameSite : 'unspecified',
          expirationDate:
            typeof item.expirationDate === 'number' && Number.isFinite(item.expirationDate)
              ? item.expirationDate
              : undefined,
          hostOnly: typeof item.hostOnly === 'boolean' ? item.hostOnly : undefined
        });
      }
    } else if (parsed && typeof parsed === 'object') {
      for (const [key, val] of Object.entries(parsed)) {
        const name = key.trim();
        if (!name) continue;
        list.push({
          name,
          value: typeof val === 'string' ? val : JSON.stringify(val),
          path: '/'
        });
      }
    } else {
      throw new Error('Cookies JSON phải là mảng object hoặc object key-value.');
    }

    if (list.length === 0) {
      throw new Error('Không tìm thấy cookie hợp lệ nào trong JSON.');
    }
    return list;
  }

  // localStorage or sessionStorage
  const entries = [];
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const key = String(item.key ?? item.name ?? '').trim();
      if (!key) continue;
      const rawVal = item.value;
      entries.push({
        key,
        value: rawVal == null ? '' : typeof rawVal === 'string' ? rawVal : JSON.stringify(rawVal)
      });
    }
  } else if (parsed && typeof parsed === 'object') {
    for (const [key, val] of Object.entries(parsed)) {
      if (!key) continue;
      entries.push({
        key,
        value: val == null ? '' : typeof val === 'string' ? val : JSON.stringify(val)
      });
    }
  } else {
    throw new Error('Storage JSON phải là object key-value hoặc mảng { key, value }.');
  }

  if (entries.length === 0) {
    throw new Error('Không tìm thấy mục dữ liệu hợp lệ nào trong JSON.');
  }
  return entries;
}

const VALID_SAMESITE = new Set(['unspecified', 'no_restriction', 'lax', 'strict']);

/**
 * Builds a valid `chrome.cookies.set` details payload from a cookie object and target page URL.
 * Respects `__Host-`, `__Secure-`, `hostOnly`, and `SameSite=None` browser invariants.
 * @param {object} cookie
 * @param {string} pageUrl
 */
export function buildCookieSetDetails(cookie, pageUrl) {
  if (!cookie || typeof cookie.name !== 'string' || !cookie.name.trim()) {
    throw new Error('Tên cookie không hợp lệ.');
  }

  const parsedUrl = new URL(pageUrl);
  const name = cookie.name.trim();
  const value = cookie.value == null ? '' : String(cookie.value);
  const isHostPrefix = name.startsWith('__Host-');
  const isSecurePrefix = name.startsWith('__Secure-');

  let sameSite = typeof cookie.sameSite === 'string' ? cookie.sameSite.toLowerCase() : 'unspecified';
  if (sameSite === 'none') sameSite = 'no_restriction';
  if (!VALID_SAMESITE.has(sameSite)) sameSite = 'unspecified';

  const secure = Boolean(
    cookie.secure || isHostPrefix || isSecurePrefix || sameSite === 'no_restriction'
  );

  const protocol = secure ? 'https:' : parsedUrl.protocol === 'https:' ? 'https:' : 'http:';
  const rawDomain = typeof cookie.domain === 'string' ? cookie.domain.trim() : '';
  const cleanHost = rawDomain ? rawDomain.replace(/^\./, '') : parsedUrl.hostname;
  const path = isHostPrefix
    ? '/'
    : typeof cookie.path === 'string' && cookie.path.startsWith('/')
      ? cookie.path
      : '/';

  const details = {
    url: `${protocol}//${cleanHost}${path}`,
    name,
    value,
    path,
    secure,
    httpOnly: Boolean(cookie.httpOnly),
    sameSite
  };

  // Host-only cookies and __Host- cookies must NOT set `domain`
  if (!isHostPrefix && !cookie.hostOnly && rawDomain && rawDomain !== parsedUrl.hostname) {
    details.domain = rawDomain;
  } else if (!isHostPrefix && cookie.hostOnly === false && rawDomain) {
    details.domain = rawDomain;
  }

  if (
    !cookie.session &&
    typeof cookie.expirationDate === 'number' &&
    Number.isFinite(cookie.expirationDate) &&
    cookie.expirationDate > 0
  ) {
    details.expirationDate = cookie.expirationDate;
  }

  if (typeof cookie.storeId === 'string' && cookie.storeId) {
    details.storeId = cookie.storeId;
  }

  return details;
}

/**
 * Formats a timestamp concisely in Vietnamese for profile badges.
 * @param {number} ts
 * @param {number} [nowMs=Date.now()]
 */
export function formatShortTimestamp(ts, nowMs = Date.now()) {
  if (!Number.isFinite(ts)) return '';
  const diff = nowMs - ts;
  if (diff < 60_000) return 'Vừa lưu';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}p trước`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}g trước`;
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}`;
}
