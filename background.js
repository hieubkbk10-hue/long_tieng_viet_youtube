// Service Worker:
// - Dịch phụ đề qua AI Pool Gateway (https://free-api.vitrasau.info.vn/api/v1) chuẩn OpenAI
//   có gắn cờ tự nhận diện lời bài hát/nhạc ([SKIP_MUSIC]), tự động fallback về Google Dịch
// - Giọng đọc tự nhiên Microsoft Azure Neural TTS (Hoài My & Nam Minh) + Google TTS dự phòng
if (typeof importScripts === 'function') {
  importScripts('shared-config.js');
}

const CFG = globalThis.LTVConfig || (typeof require === 'function' ? require('./shared-config.js') : {
  DEFAULT_API_BASE_URL: 'https://free-api.vitrasau.info.vn/api/v1',
  DEFAULT_API_MODEL: 'default',
  API_SECRET_KEY: 'ltv_api_key',
  SKIP_MUSIC_TOKEN: '[SKIP_MUSIC]',
  DEFAULTS: { aiEnabled: true, aiBaseUrl: 'https://free-api.vitrasau.info.vn/api/v1', aiModel: 'default' },
  normalizeApiBaseUrl: (u) => u || 'https://free-api.vitrasau.info.vn/api/v1',
  getHealthUrl: () => 'https://free-api.vitrasau.info.vn/api/health',
});

const TL = 'vi';
const MS_KEY_B64 = 'oik6PdDdMnOXemTbwvMn9de/h9lFnfBaCWbGMMZqqoSaQaqUOqjVGm5NqsmjcBI1x+sS9ugjB55HEJWRiFXYFw==';
const AI_SKIP_RE = /^(?:\[?\s*skip[_\s-]*music\s*\]?|\[?\s*music\s*\]?|[♪♫♬🎵🎶]+)$/i;

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((msg, _sender, send) => {
    const job = msg.type === 'translate' ? handleTranslate(msg.texts, msg.meta)
      : msg.type === 'tts' ? tts(msg.text, msg.voice, msg.rate, msg.pitch)
      : msg.type === 'aiTest' ? testAiConnection(msg)
      : msg.type === 'aiModels' ? fetchAiModels(msg)
      : null;
    if (!job) return false;
    job.then(
      (result) => send({ ok: true, result }),
      (err) => send({ ok: false, error: String((err && err.message) || err) })
    );
    return true;
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Đọc cấu hình AI API ----------
async function loadAiConfig(override) {
  let syncData = {};
  let apiKey = '';
  try {
    if (typeof chrome !== 'undefined' && chrome.storage) {
      syncData = await chrome.storage.sync.get({
        aiEnabled: CFG.DEFAULTS.aiEnabled,
        aiBaseUrl: CFG.DEFAULTS.aiBaseUrl,
        aiModel: CFG.DEFAULTS.aiModel,
      });
      const localData = await chrome.storage.local.get(CFG.API_SECRET_KEY);
      apiKey = String(localData[CFG.API_SECRET_KEY] || '').trim();
    }
  } catch {}

  const ov = override || {};
  const enabled = ov.aiEnabled !== undefined ? !!ov.aiEnabled : !!syncData.aiEnabled;
  const baseUrl = CFG.normalizeApiBaseUrl(ov.baseUrl !== undefined ? ov.baseUrl : syncData.aiBaseUrl);
  const model = String(ov.model !== undefined ? ov.model : (syncData.aiModel || CFG.DEFAULT_API_MODEL)).trim() || CFG.DEFAULT_API_MODEL;
  const key = ov.apiKey !== undefined ? String(ov.apiKey || '').trim() : apiKey;

  return { enabled, baseUrl, model, apiKey: key };
}

// ---------- AI Pool Gateway Translation (OpenAI-compatible) ----------
function buildAiMessages(texts, meta) {
  const m = meta || {};
  const smartFilter = m.smartFilter !== false;
  const contextLine = [
    m.title ? `Tiêu đề video: ${String(m.title).slice(0, 140)}` : '',
    m.author ? `Kênh: ${String(m.author).slice(0, 80)}` : '',
    m.isShorts ? 'Định dạng: YouTube Shorts (ngắn gọn, tiết tấu nhanh)' : '',
  ].filter(Boolean).join(' | ');

  const musicRule = smartFilter
    ? `4. PHÁT HIỆN NHẠC / LỜI BÀI HÁT: Nếu dòng nào là lời bài hát đang hát, ngân nga, tiếng nhạc nền hoặc âm thanh không phải lời nói thông thường → đặt "s": true và "v": "" (KHÔNG dịch lời hát). Nếu là lời nói bình thường (kể cả khi đang giới thiệu bài hát) → đặt "s": false.`
    : `4. Đặt "s": false cho tất cả các dòng.`;

  const systemPrompt = [
    'Bạn là biên dịch lồng tiếng YouTube chuyên nghiệp (tiếng Việt).',
    'Nhiệm vụ: dịch mảng câu phụ đề sang tiếng Việt văn nói tự nhiên, gọn gàng để đọc khớp nhịp video.',
    'QUY TẮC BẮT BUỘC:',
    '1. Giữ ĐÚNG toàn bộ chỉ số "i" từ 0 đến ' + (texts.length - 1) + ', mỗi câu đầu vào tương ứng đúng 1 phần tử đầu ra.',
    '2. Dịch ngắn gọn, độ dài tương đương câu gốc, tự nhiên như người Việt nói, bỏ từ đệm thừa.',
    '3. Giữ nguyên thuật ngữ/tên riêng phổ biến (AI, API, YouTube, workflow...) nếu người Việt hay dùng.',
    musicRule,
    '5. CHỈ trả về JSON hợp lệ theo đúng mẫu: {"items":[{"i":0,"v":"câu dịch tiếng Việt","s":false}]} — không giải thích, không thêm markdown.',
  ].join('\n');

  const payload = texts.map((t, i) => ({ i, t: String(t || '') }));
  const userContent = (contextLine ? `Ngữ cảnh: ${contextLine}\n` : '') +
    'Dữ liệu phụ đề cần dịch (JSON):\n' + JSON.stringify(payload);

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userContent },
  ];
}

function stripReasoningAndFences(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    s = fenced[1].trim();
  }
  return s;
}

function tryParseJsonLoose(text) {
  try {
    return JSON.parse(text);
  } catch {}
  const objStart = text.indexOf('{');
  const objEnd = text.lastIndexOf('}');
  if (objStart !== -1 && objEnd > objStart) {
    try {
      return JSON.parse(text.slice(objStart, objEnd + 1));
    } catch {}
  }
  const arrStart = text.indexOf('[');
  const arrEnd = text.lastIndexOf(']');
  if (arrStart !== -1 && arrEnd > arrStart) {
    try {
      return JSON.parse(text.slice(arrStart, arrEnd + 1));
    } catch {}
  }
  return null;
}

function normalizeParsedItem(entry) {
  if (typeof entry === 'string') {
    const clean = entry.trim();
    if (AI_SKIP_RE.test(clean)) return { text: '', skipMusic: true };
    return { text: clean, skipMusic: false };
  }
  if (!entry || typeof entry !== 'object') return null;

  const rawText = String(
    entry.v ?? entry.text ?? entry.vi ?? entry.translation ?? entry.translated ?? ''
  ).trim();
  const flagSkip = Boolean(entry.s ?? entry.skip ?? entry.skipMusic ?? entry.skip_music ?? entry.music);
  if (flagSkip || (rawText && AI_SKIP_RE.test(rawText))) {
    return { text: '', skipMusic: true };
  }
  return { text: rawText, skipMusic: false };
}

function parseAiTranslationResponse(rawContent, expectedLen) {
  const cleaned = stripReasoningAndFences(rawContent);
  if (!cleaned) return null;

  const parsed = tryParseJsonLoose(cleaned);
  if (parsed) {
    const list = Array.isArray(parsed)
      ? parsed
      : (Array.isArray(parsed.items) ? parsed.items
        : Array.isArray(parsed.translations) ? parsed.translations
        : Array.isArray(parsed.lines) ? parsed.lines
        : Array.isArray(parsed.data) ? parsed.data
        : null);

    if (list && list.length > 0) {
      const out = new Array(expectedLen).fill(null);
      let mapped = 0;

      // Ưu tiên map theo chỉ số i nếu có
      const hasExplicitIdx = list.some((x) => x && typeof x === 'object' && Number.isInteger(Number(x.i ?? x.index)));
      if (hasExplicitIdx) {
        for (const entry of list) {
          const idx = Number(entry && (entry.i ?? entry.index));
          if (!Number.isInteger(idx) || idx < 0 || idx >= expectedLen) continue;
          const norm = normalizeParsedItem(entry);
          if (norm) {
            out[idx] = norm;
            mapped++;
          }
        }
      } else {
        const count = Math.min(expectedLen, list.length);
        for (let k = 0; k < count; k++) {
          const norm = normalizeParsedItem(list[k]);
          if (norm) {
            out[k] = norm;
            mapped++;
          }
        }
      }

      if (mapped > 0) return out;
    }
  }

  // Fallback: model trả văn bản thuần từng dòng khớp đúng số lượng
  const lines = cleaned.split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:\[\d+\]|\d+\s*[.):\-])\s*/, '').trim())
    .filter(Boolean);
  if (lines.length === expectedLen) {
    return lines.map((l) => normalizeParsedItem(l));
  }

  return null;
}

async function callAiChatCompletions({ baseUrl, apiKey, model, messages, maxTokens = 4096, useJsonFormat = true, timeoutMs = 45000 }) {
  const url = `${baseUrl}/chat/completions`;
  const payload = {
    model: model || CFG.DEFAULT_API_MODEL,
    stream: false,
    temperature: 0.25,
    max_tokens: maxTokens,
    messages,
  };
  if (useJsonFormat) {
    payload.response_format = { type: 'json_object' };
    payload.reasoning_effort = 'low';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const poolKey = res.headers.get('X-CF-Pool-Key') || '';
    const rawText = await res.text();
    let data = null;
    try { data = JSON.parse(rawText); } catch {}

    if (!res.ok) {
      const errMsg = (data && data.error && (data.error.message || data.error)) ||
        (data && data.message) ||
        `HTTP ${res.status}`;
      const err = new Error(String(errMsg));
      err.status = res.status;
      throw err;
    }

    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new Error('AI API trả về nội dung trống.');
    }

    return {
      content,
      model: (data && data.model) || model,
      poolKey,
      usage: (data && data.usage) || null,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function translateWithAi(texts, cfg, meta) {
  const messages = buildAiMessages(texts, meta);
  let resp = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      resp = await callAiChatCompletions({
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        model: cfg.model,
        messages,
        maxTokens: Math.min(4096, Math.max(1024, texts.length * 90)),
        useJsonFormat: attempt === 0,
      });
      break;
    } catch (err) {
      const status = err && err.status;
      if (attempt === 0 && (status === 400 || status === 422)) {
        // Một số model không hỗ trợ response_format/reasoning_effort -> thử lại không kèm 2 field đó
        continue;
      }
      if (attempt === 0 && (status === 429 || (status >= 500 && status < 600))) {
        await wait(1200);
        continue;
      }
      throw err;
    }
  }

  const parsed = parseAiTranslationResponse(resp.content, texts.length);
  if (!parsed) {
    throw new Error('AI trả về định dạng không khớp danh sách câu.');
  }

  // Bù các dòng bị thiếu (nếu có) bằng Google Dịch để không mất thoại
  const missingIdx = [];
  for (let i = 0; i < texts.length; i++) {
    if (!parsed[i] || (!parsed[i].skipMusic && !parsed[i].text)) {
      missingIdx.push(i);
    }
  }
  if (missingIdx.length > 0 && missingIdx.length <= Math.ceil(texts.length * 0.4)) {
    const filled = await translateGoogle(missingIdx.map((i) => texts[i]), meta && meta.sourceLang);
    missingIdx.forEach((idx, k) => {
      parsed[idx] = { text: filled[k] || texts[idx], skipMusic: false };
    });
  } else if (missingIdx.length > Math.ceil(texts.length * 0.4)) {
    throw new Error('AI thiếu quá nhiều câu dịch.');
  }

  return {
    items: parsed,
    provider: 'ai',
    model: resp.model,
    poolKey: resp.poolKey,
  };
}

async function fetchAiModels(msg) {
  const cfg = await loadAiConfig(msg);
  if (!cfg.apiKey) {
    throw new Error('Chưa nhập API Key (Bearer Token từ /admin).');
  }

  const res = await fetch(`${cfg.baseUrl}/models`, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${cfg.apiKey}`,
      'Accept': 'application/json',
    },
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = (data && data.error && data.error.message) || (data && data.message) || `HTTP ${res.status}`;
    throw new Error(`Không tải được danh sách model (${detail})`);
  }

  const list = Array.isArray(data && data.data) ? data.data : [];
  return {
    baseUrl: cfg.baseUrl,
    models: list.map((m) => ({
      id: m.id,
      owned_by: m.owned_by || '',
      default: !!m.default,
      alias_for: m.alias_for || '',
    })),
  };
}

async function testAiConnection(msg) {
  const cfg = await loadAiConfig(msg);
  if (!cfg.apiKey) {
    throw new Error('Vui lòng nhập API Key (Bearer Token tạo tại /admin).');
  }

  // 1. Kiểm tra /api/health (không bắt buộc phải tồn tại trên custom OpenAI server)
  let health = null;
  try {
    const hRes = await fetch(CFG.getHealthUrl(cfg.baseUrl), { headers: { 'Accept': 'application/json' } });
    if (hRes.ok) health = await hRes.json();
  } catch {}

  // 2. Lấy danh sách /models để xác thực Bearer token
  let models = [];
  let modelsError = '';
  try {
    const mData = await fetchAiModels({ baseUrl: cfg.baseUrl, apiKey: cfg.apiKey });
    models = mData.models || [];
  } catch (e) {
    modelsError = e.message || String(e);
  }

  // 3. Thử gọi thật 1 câu dịch nhỏ qua /chat/completions
  const ping = await callAiChatCompletions({
    baseUrl: cfg.baseUrl,
    apiKey: cfg.apiKey,
    model: cfg.model,
    messages: [
      { role: 'system', content: 'Trả lời đúng chữ OK.' },
      { role: 'user', content: 'Ping' },
    ],
    maxTokens: 32,
    useJsonFormat: false,
    timeoutMs: 25000,
  });

  return {
    baseUrl: cfg.baseUrl,
    model: ping.model || cfg.model,
    poolKey: ping.poolKey || '',
    reply: ping.content.slice(0, 60),
    health,
    models,
    modelsError,
  };
}

// ---------- Google Dịch (Miễn phí / Dự phòng — đa endpoint chống 429 & giữ đúng 1-1 từng câu) ----------
function normalizeGoogleLang(raw) {
  const s = String(raw || '').trim().replace(/^a\./i, '');
  if (!s) return 'auto';
  const lower = s.toLowerCase();
  if (lower === 'auto') return 'auto';
  if (lower === 'zh-hans' || lower === 'zh-cn' || lower === 'zh-sg') return 'zh-CN';
  if (lower === 'zh-hant' || lower === 'zh-tw' || lower === 'zh-hk') return 'zh-TW';
  if (lower.startsWith('zh')) return 'zh-CN';
  if (lower === 'iw') return 'he';
  if (lower === 'fil') return 'tl';
  const base = lower.split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(base) ? base : 'auto';
}

function parseDictBatchResponse(data, expectedLen) {
  if (typeof data === 'string') {
    return expectedLen === 1 ? [data.trim()] : null;
  }
  if (!Array.isArray(data)) return null;

  // Khi sl=auto và chỉ có 1 câu, đôi khi trả về ["bản dịch", "en"]
  if (expectedLen === 1 && data.length === 2 && typeof data[0] === 'string' && typeof data[1] === 'string' && data[1].length <= 8) {
    return [data[0].trim()];
  }

  if (data.length !== expectedLen) return null;
  const out = [];
  for (let i = 0; i < data.length; i++) {
    const item = data[i];
    if (typeof item === 'string') {
      out.push(item.trim());
    } else if (Array.isArray(item) && typeof item[0] === 'string') {
      out.push(item[0].trim());
    } else {
      return null;
    }
  }
  return out;
}

async function fetchWithTimeout(url, options, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...(options || {}), signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function googleDictBatch(texts, sl, host) {
  const url = `https://${host}/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(sl)}&tl=${TL}`;
  const body = new URLSearchParams(texts.map((t) => ['q', String(t || '')])).toString();

  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
        'Accept': 'application/json, text/plain, */*',
      },
      body,
    }, 15000);

    if (r.ok) {
      const data = await r.json();
      const parsed = parseDictBatchResponse(data, texts.length);
      if (parsed) return parsed;
      throw new Error(`Google Dịch (${host}) trả về sai định dạng`);
    }

    const err = new Error(`Google Dịch (${host}) lỗi HTTP ${r.status}`);
    err.status = r.status;
    if (attempt === 0 && r.status >= 500 && r.status < 600) {
      await wait(600);
      continue;
    }
    throw err;
  }
  throw new Error(`Google Dịch (${host}) thất bại`);
}

async function gtxSingle(q, sl) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${TL}&dt=t`;
  const body = new URLSearchParams({ q: String(q || '') }).toString();
  const r = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body,
  }, 15000);
  if (!r.ok) {
    const err = new Error('Google Dịch (gtx) lỗi HTTP ' + r.status);
    err.status = r.status;
    throw err;
  }
  const data = await r.json();
  return (data[0] || []).map((p) => p[0] || '').join('');
}

async function translateGoogleChunk(texts, sl) {
  if (!texts.length) return [];
  const hosts = ['translate.googleapis.com', 'clients5.google.com'];
  let lastErr = null;

  for (const host of hosts) {
    try {
      return await googleDictBatch(texts, sl, host);
    } catch (err) {
      lastErr = err;
      // Nếu batch quá lớn (400/413/414), chia đôi ngay thay vì bỏ cuộc
      if ((err.status === 400 || err.status === 413 || err.status === 414) && texts.length > 1) {
        const mid = Math.ceil(texts.length / 2);
        const left = await translateGoogleChunk(texts.slice(0, mid), sl);
        const right = await translateGoogleChunk(texts.slice(mid), sl);
        return left.concat(right);
      }
    }
  }

  // Fallback cuối cùng: client=gtx với cơ chế chia đôi an toàn
  try {
    const joined = texts.map((t) => String(t || '').replace(/\r?\n+/g, ' ').trim()).join('\n');
    const translated = await gtxSingle(joined, sl);
    const lines = translated.split('\n').map((s) => s.trim());
    if (lines.length === texts.length) return lines;
    if (texts.length > 1) {
      const mid = Math.ceil(texts.length / 2);
      const left = await translateGoogleChunk(texts.slice(0, mid), sl);
      const right = await translateGoogleChunk(texts.slice(mid), sl);
      return left.concat(right);
    }
    return [translated.trim()];
  } catch (err) {
    throw lastErr || err;
  }
}

async function translateGoogle(texts, sourceLang) {
  if (!Array.isArray(texts) || !texts.length) return [];
  const sl = normalizeGoogleLang(sourceLang);
  const cleanTexts = texts.map((t) => String(t || '').replace(/\r?\n+/g, ' ').trim());

  // Chia sub-batch tối ưu (<= 20 câu, <= 2200 ký tự) để POST nhanh và không bao giờ bị cắt/429
  const out = new Array(cleanTexts.length).fill('');
  let idx = 0;
  while (idx < cleanTexts.length) {
    const chunkIndices = [];
    const chunkTexts = [];
    let chars = 0;
    while (idx < cleanTexts.length && chunkIndices.length < 20) {
      const t = cleanTexts[idx];
      if (!t) { idx++; continue; }
      if (chunkIndices.length > 0 && chars + t.length > 2200) break;
      chunkIndices.push(idx);
      chunkTexts.push(t);
      chars += t.length + 8;
      idx++;
    }
    if (!chunkTexts.length) break;
    const translated = await translateGoogleChunk(chunkTexts, sl);
    for (let k = 0; k < chunkIndices.length; k++) {
      out[chunkIndices[k]] = translated[k] || chunkTexts[k];
    }
  }
  return out;
}

// ---------- Bộ điều phối dịch hợp nhất ----------
async function handleTranslate(texts, meta) {
  if (!Array.isArray(texts) || !texts.length) {
    return { items: [], provider: 'none' };
  }

  const sourceLang = meta && meta.sourceLang;
  const cfg = await loadAiConfig();
  if (cfg.enabled && cfg.apiKey) {
    try {
      return await translateWithAi(texts, cfg, meta);
    } catch (err) {
      console.warn('[LTV] AI API lỗi, fallback sang Google Dịch:', err);
      const fallbackLines = await translateGoogle(texts, sourceLang);
      return {
        items: fallbackLines.map((t) => ({ text: t, skipMusic: false })),
        provider: 'google',
        fallbackError: String((err && err.message) || err),
      };
    }
  }

  const lines = await translateGoogle(texts, sourceLang);
  return {
    items: lines.map((t) => ({ text: t, skipMusic: false })),
    provider: 'google',
  };
}

// ---------- Chuyển đổi Base64 và Byte ----------
function b64ToBytes(b64) {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

function bytesToB64(buf) {
  const u8 = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < u8.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

// ---------- Microsoft Neural TTS (Hoài My & Nam Minh tự nhiên) ----------
async function signMsRequest(urlStr) {
  const url = urlStr.split('://')[1];
  const encodedUrl = encodeURIComponent(url);
  const uuidStr = crypto.randomUUID().replace(/-/g, '');
  const formattedDate = new Date().toUTCString().replace(/GMT/, '').trim() + ' GMT';
  const formattedDateLower = formattedDate.toLowerCase();

  const strToSign = `MSTranslatorAndroidApp${encodedUrl}${formattedDateLower}${uuidStr}`.toLowerCase();
  const dataBytes = new TextEncoder().encode(strToSign);
  const keyBytes = b64ToBytes(MS_KEY_B64);

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const sigBuffer = await crypto.subtle.sign('HMAC', cryptoKey, dataBytes);
  const signature = bytesToB64(sigBuffer);

  return `MSTranslatorAndroidApp::${signature}::${formattedDateLower}::${uuidStr}`;
}

let cachedEndpoint = null;
let endpointExpiry = 0;

async function getMsEndpoint() {
  const now = Date.now();
  if (cachedEndpoint && now < endpointExpiry) {
    return cachedEndpoint;
  }

  const endpointUrl = 'https://dev.microsofttranslator.com/apps/endpoint?api-version=1.0';
  const clientId = crypto.randomUUID().replace(/-/g, '');
  const signature = await signMsRequest(endpointUrl);

  const response = await fetch(endpointUrl, {
    method: 'POST',
    headers: {
      'Accept-Language': 'vi-VN',
      'X-ClientVersion': '4.0.530a 5fe1dc6c',
      'X-UserId': '0f04d16a175c411e',
      'X-HomeGeographicRegion': 'vi-VN-VN',
      'X-ClientTraceId': clientId,
      'X-MT-Signature': signature,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': '0'
    }
  });

  if (!response.ok) {
    throw new Error('MS Endpoint lỗi HTTP ' + response.status);
  }

  const data = await response.json();
  cachedEndpoint = data;
  endpointExpiry = now + 10 * 60 * 1000;
  return data;
}

function formatRate(rate) {
  if (typeof rate !== 'number' || isNaN(rate)) return '+0%';
  const clamped = Math.min(2, Math.max(0.5, rate));
  const pct = Math.round((clamped - 1) * 100);
  return (pct >= 0 ? '+' : '') + pct + '%';
}

function formatPitch(pitch) {
  if (typeof pitch !== 'number' || isNaN(pitch)) return '+0Hz';
  const clamped = Math.min(20, Math.max(-20, Math.round(pitch)));
  return (clamped >= 0 ? '+' : '') + clamped + 'Hz';
}

function getSsml(text, voiceName, rate, pitch) {
  const escapedText = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

  const rateStr = formatRate(rate);
  const pitchStr = formatPitch(pitch);

  return `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='vi-VN'>` +
    `<voice name='${voiceName}'>` +
    `<prosody rate='${rateStr}' pitch='${pitchStr}' volume='+0%'>${escapedText}</prosody>` +
    `</voice></speak>`;
}

async function synthesizeMsTts(text, voiceName, rate, pitch) {
  const endpoint = await getMsEndpoint();
  const url = `https://${endpoint.r}.tts.speech.microsoft.com/cognitiveservices/v1`;
  const ssml = getSsml(text, voiceName, rate, pitch);

  let response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': endpoint.t,
      'Content-Type': 'application/ssml+xml',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
      'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3'
    },
    body: ssml
  });

  if (!response.ok && response.status === 401) {
    cachedEndpoint = null;
    endpointExpiry = 0;
    const ep2 = await getMsEndpoint();
    response = await fetch(`https://${ep2.r}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: {
        'Authorization': ep2.t,
        'Content-Type': 'application/ssml+xml',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
        'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3'
      },
      body: getSsml(text, voiceName, rate, pitch)
    });
  }

  if (!response.ok) {
    throw new Error('MS TTS lỗi HTTP ' + response.status);
  }

  const buf = await response.arrayBuffer();
  return bytesToB64(buf);
}

// ---------- Giọng đọc Google TTS (dự phòng) ----------
async function googleTts(text) {
  const url = 'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=' + TL +
    '&q=' + encodeURIComponent(text);
  const r = await fetch(url);
  if (!r.ok) throw new Error('Google TTS lỗi HTTP ' + r.status);
  const buf = await r.arrayBuffer();
  return bytesToB64(buf);
}

// ---------- Hàm điều phối TTS ----------
async function tts(text, voice, rate, pitch) {
  if (voice === 'google') {
    return googleTts(text);
  }

  const msVoice = voice === 'ms-namminh' ? 'vi-VN-NamMinhNeural' : 'vi-VN-HoaiMyNeural';
  try {
    return await synthesizeMsTts(text, msVoice, rate, pitch);
  } catch (err) {
    console.warn('MS Natural TTS lỗi, chuyển sang Google TTS dự phòng:', err);
    return await googleTts(text);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    buildAiMessages,
    stripReasoningAndFences,
    parseAiTranslationResponse,
    normalizeGoogleLang,
    parseDictBatchResponse,
    translateGoogle,
  };
}
