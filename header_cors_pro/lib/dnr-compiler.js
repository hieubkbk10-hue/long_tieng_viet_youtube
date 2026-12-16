/**
 * Pure MV3 DeclarativeNetRequest compiler for Header, CORS & Local Redirect Pro.
 * Zero browser-API dependencies so it can be thoroughly unit-tested in Node.
 */

export const ALL_RESOURCE_TYPES = [
  'main_frame',
  'sub_frame',
  'stylesheet',
  'script',
  'image',
  'font',
  'object',
  'xmlhttprequest',
  'ping',
  'media',
  'websocket',
  'webtransport',
  'webbundle',
  'other'
];

export const CORS_RULE_ID = 1;
export const HEADER_RULE_BASE_ID = 1000;
export const REDIRECT_RULE_BASE_ID = 2000;

export const DEFAULT_STATE = {
  version: 1,
  paused: false,
  cors: {
    enabled: false,
    scope: 'global', // 'global' | 'domain'
    domain: ''
  },
  headers: [],
  redirects: []
};

/**
 * Normalizes a raw host/URL string into a clean hostname for DNR domain filters.
 * Returns empty string if invalid.
 */
export function normalizeDomain(input) {
  if (typeof input !== 'string') return '';
  let raw = input.trim().toLowerCase();
  if (!raw) return '';

  // Strip protocol if user pasted a full URL
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    try {
      raw = new URL(raw).hostname.toLowerCase();
    } catch {
      return '';
    }
  } else {
    // Strip path, query, fragment, and optional port
    raw = raw.split(/[/?#]/)[0].split(':')[0];
  }

  raw = raw.replace(/^\*\.?/, '').replace(/\.+$/, '');
  if (!raw || /\s/.test(raw)) return '';
  // Allow localhost, IPv4, or valid DNS hostnames
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/.test(raw)) {
    return '';
  }
  return raw;
}

/**
 * Splits a comma or whitespace-separated list of domain filters into unique clean domains.
 */
export function parseDomainList(input) {
  if (typeof input !== 'string') return [];
  const seen = new Set();
  const list = [];
  for (const part of input.split(/[\s,;]+/)) {
    const clean = normalizeDomain(part);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      list.push(clean);
    }
  }
  return list;
}

/**
 * Escapes regex special characters in a literal string.
 */
export function escapeRegexLiteral(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Compiles a wildcard URL pattern and replacement template into MV3 RE2
 * `regexFilter` and `regexSubstitution`.
 *
 * Example:
 *   from: "https://staging.example.com/api/*"
 *   to:   "http://localhost:3000/api/*"
 * Result:
 *   regexFilter: "^https://staging\\.example\\.com/api/(.*)$"
 *   regexSubstitution: "http://localhost:3000/api/\\1"
 */
export function wildcardToRegex(fromPattern, toPattern = '') {
  const from = typeof fromPattern === 'string' ? fromPattern.trim() : '';
  const to = typeof toPattern === 'string' ? toPattern.trim() : '';

  if (!from) {
    return null;
  }

  // Split by '*' so each literal chunk is safely escaped and '*' becomes '(.*)'
  const parts = from.split('*');
  let regexFilter = '^' + parts.map(escapeRegexLiteral).join('(.*)') + '$';
  const groupCount = parts.length - 1;

  let regexSubstitution = to;
  if (to.includes('*')) {
    let captureIndex = 0;
    regexSubstitution = to.replace(/\*/g, () => {
      captureIndex += 1;
      const idx = Math.min(captureIndex, Math.max(1, groupCount));
      return `\\${idx}`;
    });
  }

  return {
    regexFilter,
    regexSubstitution,
    captureGroups: groupCount
  };
}

/**
 * Validates an HTTP header name per RFC 7230 token rules.
 */
export function isValidHeaderName(name) {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 128) return false;
  return /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(trimmed);
}

/**
 * Compiles the full extension state into deterministic, valid MV3 declarativeNetRequest Rules.
 */
export function compileDnrRules(rawState) {
  const state = normalizeState(rawState);
  if (state.paused) {
    return [];
  }

  const rules = [];

  // 1. Bypass CORS Rule (ID 1)
  if (state.cors.enabled) {
    const scope = state.cors.scope === 'domain' ? 'domain' : 'global';
    const domain = normalizeDomain(state.cors.domain);

    if (scope === 'global' || domain) {
      const condition = {
        resourceTypes: ALL_RESOURCE_TYPES
      };
      if (scope === 'domain' && domain) {
        condition.initiatorDomains = [domain];
      }

      rules.push({
        id: CORS_RULE_ID,
        priority: 100,
        action: {
          type: 'modifyHeaders',
          responseHeaders: [
            {
              header: 'Access-Control-Allow-Origin',
              operation: 'set',
              value: '*'
            },
            {
              header: 'Access-Control-Allow-Methods',
              operation: 'set',
              value: 'GET, POST, PUT, PATCH, DELETE, OPTIONS'
            },
            {
              header: 'Access-Control-Allow-Headers',
              operation: 'set',
              value: '*'
            },
            {
              header: 'Access-Control-Allow-Credentials',
              operation: 'set',
              value: 'true'
            },
            {
              header: 'Cross-Origin-Resource-Policy',
              operation: 'remove'
            }
          ]
        },
        condition
      });
    }
  }

  // 2. Custom Request Header Rules (IDs 1000+)
  let headerRuleId = HEADER_RULE_BASE_ID;
  for (const item of state.headers) {
    if (!item || !item.enabled) continue;
    const headerName = typeof item.name === 'string' ? item.name.trim() : '';
    const headerValue = typeof item.value === 'string' ? item.value : '';
    if (!isValidHeaderName(headerName)) continue;

    const domains = parseDomainList(item.domain || '');
    const condition = {
      resourceTypes: ALL_RESOURCE_TYPES
    };
    if (domains.length > 0) {
      condition.requestDomains = domains;
    }

    rules.push({
      id: headerRuleId++,
      priority: 50,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          {
            header: headerName,
            operation: 'set',
            value: headerValue
          }
        ]
      },
      condition
    });
  }

  // 3. Local Redirect Rules (IDs 2000+)
  let redirectRuleId = REDIRECT_RULE_BASE_ID;
  for (const item of state.redirects) {
    if (!item || !item.enabled) continue;
    const from = typeof item.from === 'string' ? item.from.trim() : '';
    const to = typeof item.to === 'string' ? item.to.trim() : '';
    if (!from || !to) continue;

    const compiled = wildcardToRegex(from, to);
    if (!compiled || !compiled.regexSubstitution) continue;

    rules.push({
      id: redirectRuleId++,
      priority: 200,
      action: {
        type: 'redirect',
        redirect: {
          regexSubstitution: compiled.regexSubstitution
        }
      },
      condition: {
        regexFilter: compiled.regexFilter,
        resourceTypes: ALL_RESOURCE_TYPES
      }
    });
  }

  return rules;
}

/**
 * Normalizes potentially partial or imported state into a safe structure.
 */
export function normalizeState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const corsSrc = src.cors && typeof src.cors === 'object' ? src.cors : {};

  const headers = Array.isArray(src.headers)
    ? src.headers
        .filter((h) => h && typeof h === 'object')
        .map((h, idx) => ({
          id: typeof h.id === 'string' && h.id ? h.id : `hdr-${idx + 1}`,
          name: typeof h.name === 'string' ? h.name : '',
          value: typeof h.value === 'string' ? h.value : '',
          domain: typeof h.domain === 'string' ? h.domain : '',
          enabled: Boolean(h.enabled)
        }))
    : [];

  const redirects = Array.isArray(src.redirects)
    ? src.redirects
        .filter((r) => r && typeof r === 'object')
        .map((r, idx) => ({
          id: typeof r.id === 'string' && r.id ? r.id : `red-${idx + 1}`,
          from: typeof r.from === 'string' ? r.from : '',
          to: typeof r.to === 'string' ? r.to : '',
          enabled: Boolean(r.enabled)
        }))
    : [];

  return {
    version: 1,
    paused: Boolean(src.paused),
    cors: {
      enabled: Boolean(corsSrc.enabled),
      scope: corsSrc.scope === 'domain' ? 'domain' : 'global',
      domain: typeof corsSrc.domain === 'string' ? normalizeDomain(corsSrc.domain) : ''
    },
    headers,
    redirects
  };
}

/**
 * Validates and parses an imported JSON config string.
 */
export function parseImportConfig(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, error: 'Tệp JSON không hợp lệ.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Cấu trúc tệp cấu hình không đúng định dạng.' };
  }

  const hasKnownKey = 'cors' in parsed || 'headers' in parsed || 'redirects' in parsed;
  if (!hasKnownKey) {
    return { ok: false, error: 'Thiếu trường cors, headers hoặc redirects.' };
  }

  return {
    ok: true,
    state: normalizeState(parsed)
  };
}

/**
 * Computes toolbar badge text and color for the current state and compiled rules.
 */
export function computeBadgeState(state, compiledRules) {
  if (state?.paused) {
    return { text: 'OFF', color: '#64748b' };
  }

  const count = Array.isArray(compiledRules) ? compiledRules.length : 0;
  if (count === 0) {
    return { text: '', color: '#2563eb' };
  }

  const hasCorsOnly = count === 1 && compiledRules[0].id === CORS_RULE_ID;
  return {
    text: hasCorsOnly ? 'CORS' : String(count),
    color: '#2563eb'
  };
}
