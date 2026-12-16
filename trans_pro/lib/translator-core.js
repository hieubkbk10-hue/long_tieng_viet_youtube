import { BATCH_SEPARATOR, DEFAULT_SETTINGS } from './constants.js';

/**
 * Pure TransPro core utilities (Zero browser globals, 100% unit-testable):
 * - Vietnamese detection & smart auto-flip target language
 * - Inline code / URL / symbol protection so technical text never gets mangled
 * - Google Translate GTX response parser (translation, phonetic, dictionary POS)
 * - Batch join/split with separator integrity checks
 * - Triple-Space in-input trigger detector
 * - Fast bounded LRU translation cache
 */

const VN_DIACRITIC_RE =
  /[ăâđêôơưĂÂĐÊÔƠƯàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/;

const VN_COMMON_WORDS_RE =
  /\b(khong|duoc|nhung|trong|nguoi|cua|cho|voi|nay|khi|nhu|toi|ban|chao|cam on|giup|lam|muon|dich|tieng)\b/i;

export function detectLikelyVietnamese(text = '') {
  const s = String(text || '').trim();
  if (!s) return false;
  if (VN_DIACRITIC_RE.test(s)) return true;
  // Unaccented Vietnamese heuristic: require at least 2 strong Vietnamese markers
  const matches = s.match(new RegExp(VN_COMMON_WORDS_RE.source, 'gi'));
  return Boolean(matches && matches.length >= 2);
}

/**
 * Smart auto-flip: if source is already in targetLang (e.g. Vietnamese), flip cleanly to secondary lang (en).
 */
export function resolveSmartTargetLang(text, primaryTarget = 'vi', fallbackTarget = 'en') {
  if (primaryTarget === 'vi' && detectLikelyVietnamese(text)) {
    return fallbackTarget || 'en';
  }
  return primaryTarget || 'vi';
}

const SMART_TECH_TERMS_RE =
  /\b(Laravel|Golang|React|Next\.js|Nuxt|Vue\.js|Svelte|Angular|Node\.js|Deno|Bun|TypeScript|JavaScript|Python|Rust|Docker|Kubernetes|GitHub|GitLab|Chrome|Tailwind(?:\s+CSS)?|Supabase|Vercel|Cloudflare|PostgreSQL|MySQL|MongoDB|Redis|GraphQL|REST\s*API|WebSocket|OAuth2?|JWT|JSON|YAML|HTML5?|CSS3?|CLI|SDK|CI\/CD|DevOps|Frontend|Backend|Full-?stack|Microservices?|Serverless|Pull\s+Requests?|Middleware|Webhooks?|Endpoints?)\b/g;

/**
 * Protects inline technical spans (`code`, URLs, CLI flags, identifiers & famous tech brands)
 * before translation so dev articles read naturally and never get mangled.
 */
export function protectTechnicalTokens(text = '') {
  const tokens = [];
  const pattern = new RegExp(
    `(\`[^\`]+\`|https?:\\/\\/[^\\s)]+|(?:--[a-z0-9-]+)|(?:\\b[a-z]+[A-Z][A-Za-z0-9]*\\b)|(?:\\b[a-z0-9]+_[a-z0-9_]+\\b)|${SMART_TECH_TERMS_RE.source})`,
    'g'
  );

  const masked = String(text).replace(pattern, (match) => {
    const id = tokens.length;
    tokens.push(match);
    return `[[TP_${id}]]`;
  });

  return { masked, tokens };
}

export function restoreTechnicalTokens(translated = '', tokens = []) {
  if (!tokens || tokens.length === 0) return String(translated || '');
  return String(translated || '').replace(/\[\[\s*TP[_\s-]*(\d+)\s*\]\]/gi, (full, idxStr) => {
    const idx = Number(idxStr);
    return Number.isInteger(idx) && tokens[idx] !== undefined ? tokens[idx] : full;
  });
}

/**
 * Smart Vietnamese post-processor: fixes clunky literal machine-translation phrases
 * and cleans awkward punctuation spacing for crisp, natural technical & everyday Vietnamese.
 */
export function polishTranslation(text = '', targetLang = 'vi') {
  let out = String(text || '').trim();
  if (!out) return '';

  out = out
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([(\[])\s+/g, '$1')
    .replace(/\s+([)\]])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ');

  if (targetLang === 'vi') {
    const replacements = [
      [/(?<![\p{L}\p{N}])điểm cuối(?![\p{L}\p{N}])/giu, 'endpoint'],
      [/(?<![\p{L}\p{N}])yêu cầu kéo(?![\p{L}\p{N}])/giu, 'pull request'],
      [/(?<![\p{L}\p{N}])khung công tác(?![\p{L}\p{N}])/giu, 'framework'],
      [/(?<![\p{L}\p{N}])khung làm việc(?![\p{L}\p{N}])/giu, 'framework'],
      [/(?<![\p{L}\p{N}])phần mềm trung gian(?![\p{L}\p{N}])/giu, 'middleware'],
      [/(?<![\p{L}\p{N}])dịch vụ vi mô(?![\p{L}\p{N}])/giu, 'microservices'],
      [/(?<![\p{L}\p{N}])không cần máy chủ(?![\p{L}\p{N}])/giu, 'serverless'],
      [/(?<![\p{L}\p{N}])trạng thái thành phần(?![\p{L}\p{N}])/giu, 'component state']
    ];
    for (const [re, rep] of replacements) {
      out = out.replace(re, rep);
    }
  }
  return out;
}

/**
 * Skips pure non-sentence metadata (dates, read times, version numbers, pure punctuation)
 * so page translation feels smart and clean.
 */
export function shouldSkipMetadataText(text = '') {
  const s = String(text || '').trim();
  if (!s) return true;
  if (/^[\d\s.,:%$€₫+\-/*()[\]{}<>@#!?|—–-]+$/.test(s)) return true;
  if (/^v?\d+\.\d+(?:\.\d+)?(?:-[a-z0-9.]+)?$/i.test(s)) return true;
  if (/^\d+\s*(?:min|mins|minute|minutes|sec|hr|hrs|phút|giờ)(?:\s+read)?$/i.test(s)) return true;
  if (/^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{2,4}$/i.test(s)) return true;
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(s)) return true;
  return false;
}

/**
 * Parses Google Translate GTX (`client=gtx&dt=t&dt=bd&dt=rm`) JSON array cleanly.
 */
export function parseGtxResponse(data) {
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    return { translated: '', detectedLang: 'auto', phonetic: '', dict: [] };
  }

  let translated = '';
  let phonetic = '';

  for (const seg of data[0]) {
    if (Array.isArray(seg)) {
      if (typeof seg[0] === 'string') translated += seg[0];
      if (!phonetic && typeof seg[3] === 'string' && seg[3].trim()) {
        phonetic = seg[3].trim();
      } else if (!phonetic && typeof seg[2] === 'string' && seg[2].trim()) {
        phonetic = seg[2].trim();
      }
    }
  }

  const detectedLang = typeof data[2] === 'string' ? data[2] : 'auto';

  const dict = [];
  if (Array.isArray(data[1])) {
    for (const entry of data[1]) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue;
      const pos = entry[0];
      const terms = Array.isArray(entry[1]) ? entry[1].filter((t) => typeof t === 'string').slice(0, 6) : [];
      if (terms.length > 0) {
        dict.push({ pos, terms });
      }
    }
  }

  return {
    translated: translated.trim(),
    detectedLang,
    phonetic,
    dict
  };
}

/**
 * Joins an array of text items for a single batched translation call and splits results reliably.
 */
export function joinBatchTexts(items = []) {
  return items.map((s) => String(s || '').trim()).join(BATCH_SEPARATOR);
}

export function splitBatchResult(joinedTranslated = '', expectedCount = 1) {
  if (expectedCount <= 1) return [String(joinedTranslated || '').trim()];
  const parts = String(joinedTranslated || '')
    .split(/\n?\s*<{2,3}\s*TP_SEP_9182\s*>{2,3}\s*\n?/i)
    .map((p) => p.trim());
  if (parts.length === expectedCount) return parts;
  return null; // Signal caller to fall back to individual requests
}

/**
 * Detects whether a user just typed 3 trailing spaces at the end of a sentence inside an input box.
 */
export function detectTripleSpaceTrigger(rawText = '') {
  const s = String(rawText || '');
  if (!s.endsWith('   ')) return null;
  const cleaned = s.slice(0, -3).trim();
  if (cleaned.length < 2) return null;
  // Ignore pure whitespace, numbers, or URLs
  if (/^https?:\/\/\S+$/.test(cleaned) || /^[\d\s.,+-]+$/.test(cleaned)) return null;
  return cleaned;
}

/**
 * Sanitizes extension settings safely against defaults.
 */
export function sanitizeSettings(partial = {}, base = DEFAULT_SETTINGS) {
  const merged = { ...DEFAULT_SETTINGS, ...base, ...partial };
  const validEngines = new Set(['free', 'gemini', 'openai', 'deepseek']);
  const validTones = new Set(['natural', 'dev', 'formal']);
  return {
    targetLang: String(merged.targetLang || 'vi'),
    inputTargetLang: String(merged.inputTargetLang || 'en'),
    selectionPopup: Boolean(merged.selectionPopup),
    altHoverTranslate: Boolean(merged.altHoverTranslate),
    tripleSpaceInput: Boolean(merged.tripleSpaceInput),
    youtubeBilingual: Boolean(merged.youtubeBilingual),
    protectCode: Boolean(merged.protectCode),
    engine: validEngines.has(merged.engine) ? merged.engine : 'free',
    apiKey: String(merged.apiKey || '').trim(),
    aiModel: String(merged.aiModel || '').trim(),
    tone: validTones.has(merged.tone) ? merged.tone : 'natural'
  };
}

/**
 * Bounded LRU cache for instant 0ms repeated translations & YouTube captions.
 */
export function createTranslationCache(maxSize = 600) {
  const map = new Map();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const val = map.get(key);
      map.delete(key);
      map.set(key, val);
      return val;
    },
    set(key, value) {
      if (map.has(key)) map.delete(key);
      map.set(key, value);
      if (map.size > maxSize) {
        const oldestKey = map.keys().next().value;
        map.delete(oldestKey);
      }
    },
    size() {
      return map.size;
    },
    clear() {
      map.clear();
    }
  };
}
