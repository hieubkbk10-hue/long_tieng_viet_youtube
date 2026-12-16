(() => {
  'use strict';
  if (window.__ltvContent) return;
  window.__ltvContent = true;

  const CFG = window.LTVConfig;
  const Surface = window.LTVSurface;
  const MusicGuard = window.LTVMusicGuard;
  const DEFAULTS = CFG.DEFAULTS;

  const CACHE_PREFIX = 'ltv3:';
  const CUSTOM_PREFIX = 'ltvai:';
  const PROMPT_DICH_HAY = `Bạn là biên dịch phim chuyên nghiệp (Việt Nam). Dịch kịch bản video sau sang TIẾNG VIỆT thật hay, tự nhiên như người Việt nói, đúng ngữ cảnh và thuật ngữ chuyên ngành.

QUY TẮC BẮT BUỘC:
1. Giữ NGUYÊN số dòng và thứ tự dòng — mỗi dòng gốc = đúng 1 dòng dịch. Không gộp, không tách, không thêm, không bớt dòng.
2. Mỗi dòng dịch phải NGẮN GỌN, độ dài tương đương câu gốc để khi đọc lên khớp nhịp video (không dư/thiếu từ gây lệch tiếng).
3. Từ chuyên ngành, tên riêng, thuật ngữ công nghệ: giữ nguyên tiếng Anh nếu người Việt hay dùng (ví dụ: AI, workflow, API, software), chỉ Việt hóa khi có từ tiếng Việt phổ biến hơn. Không dịch word-by-word gây ngô nghê.
4. Văn nói tự nhiên, cảm xúc, hợp ngữ cảnh (hài thì hài, nghiêm túc thì nghiêm túc). Bỏ từ đệm thừa. Nếu dòng nào là lời bài hát/nhạc nền, ghi đúng [SKIP_MUSIC].
5. Chỉ trả về ĐÚNG các dòng dịch, mỗi dòng một câu, không đánh số, không timestamp, không giải thích.`;

  function parseCustomScript(raw) {
    const text = String(raw || '').replace(/\r/g, '').trim();
    if (!text) return [];
    const blocks = text.split(/\n\s*\n/);
    const looksTimed = blocks.slice(0, 3).some((b) =>
      /^\s*(?:WEBVTT|\d+\s*\n)?\s*\d{2}:\d{2}(?::\d{2})?[\s.,]*-->/.test(b));
    if (looksTimed) {
      const out = [];
      for (const b of blocks) {
        const lines = b.split('\n').map((s) => s.trim()).filter(Boolean);
        const body = lines.filter((l) =>
          !/^\d+$/.test(l) &&
          !/^\d{2}:\d{2}(?::\d{2})?[\s.,]*-->/.test(l) &&
          !/^WEBVTT/i.test(l) &&
          !/^(NOTE|STYLE|REGION)/i.test(l));
        const joined = body.join(' ').trim();
        if (joined) out.push(joined);
      }
      if (out.length) return out;
    }
    return text.split('\n').map((l) => String(l || '')
      .replace(/^[\s>#"'\-–*•]+/, '')
      .replace(/^\d{1,4}\s*[.)\]:|\-–]+\s*/, '')
      .replace(/^\[\s*\d{1,2}:\d{2}(?::\d{2})?\s*\]\s*/, '')
      .replace(/^\(\s*\d{1,2}:\d{2}(?::\d{2})?\s*\)\s*/, '')
      .trim()).filter((l) => l.length > 0);
  }

  function applyCustomToBase(base, lines) {
    const N = base.length, M = lines.length;
    if (!N || !M) return { cues: base, musicRanges: [] };
    let mapped;
    if (N === M) {
      mapped = base.map((c, i) => ({ ...c, text: lines[i] }));
    } else if (M >= N * 0.85 && M <= N * 1.15) {
      mapped = base.map((c, i) => {
        const j = Math.round((i * (M - 1)) / Math.max(1, N - 1));
        return { ...c, text: lines[clamp(j, 0, M - 1)] };
      });
    } else {
      const durs = base.map((c) => Math.max(0.6, c.end - c.start));
      const totalDur = durs.reduce((a, b) => a + b, 0) || N;
      const totalChars = lines.join(' ').length || 1;
      const CPS_TARGET = 15;
      const CPS_MAX = 30;
      if (M > N) {
        const out = [];
        let li = 0;
        const charsPerSec = totalChars / totalDur;
        for (let i = 0; i < N; i++) {
          const want = Math.max(1, Math.round((durs[i] / totalDur) * M));
          let take = 0, chars = 0;
          const budget = durs[i] * CPS_MAX;
          while (li + take < M && take < want) { chars += lines[li + take].length + 1; take++; }
          while (li + take < M && chars < durs[i] * Math.min(CPS_MAX, charsPerSec * 1.4) && chars + lines[li + take].length < budget * 1.2) {
            chars += lines[li + take].length + 1; take++;
          }
          if (i === N - 1) take = M - li;
          const t = lines.slice(li, li + Math.max(1, take)).join(' ').trim();
          li += Math.max(1, take);
          out.push({ ...base[i], text: t || lines[Math.min(M - 1, li - 1)] });
          if (li >= M) {
            for (let j = i + 1; j < N; j++) out.push({ ...base[j], text: '' });
            break;
          }
        }
        mapped = out.filter((c) => c.text);
      } else {
        const words = lines.join(' ').split(/\s+/).filter(Boolean);
        let wi = 0;
        mapped = base.map((c, i) => {
          const budget = Math.max(8, Math.floor(durs[i] * CPS_TARGET * 1.35));
          let t = '';
          while (wi < words.length) {
            const w = words[wi];
            if ((t + ' ' + w).trim().length > budget && t) break;
            t = (t + ' ' + w).trim();
            wi++;
            if (/[.!?…:;]$/.test(w)) break;
          }
          if (!t && wi < words.length) t = words[wi++];
          if (i === N - 1 && wi < words.length) t = (t + ' ' + words.slice(wi).join(' ')).trim();
          return { ...c, text: t };
        }).filter((c) => c.text);
      }
    }

    const extraMusic = [];
    const spoken = [];
    for (const c of mapped) {
      if (S.smartFilter && MusicGuard.isAiSkipMusicLine(c.text)) {
        extraMusic.push({ start: c.start, end: c.end });
      } else if (c.text) {
        spoken.push(c);
      }
    }
    return { cues: spoken, musicRanges: extraMusic };
  }

  async function customGet(id) {
    try {
      const r = await chrome.storage.local.get(CUSTOM_PREFIX + id);
      const v = r[CUSTOM_PREFIX + id];
      return (v && v.raw) || '';
    } catch { return ''; }
  }

  const VI = /^vi([-_]|$)/i;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const cancelled = new Error('cancelled');
  const musicVideoSkipped = new Error('music_video_skipped');

  let S = { ...DEFAULTS };
  let settingsLoaded = false;
  const loopWatcher = Surface.createLoopWatcher();

  const st = {
    videoId: null,
    mode: 'other',
    active: false,
    loading: false,
    loadToken: 0,
    isVietnamese: false,
    isMusicVideo: false,
    musicReason: '',
    inMusicWindow: false,
    translateProvider: '',
    customActive: false,
    cues: [],
    musicRanges: [],
    nextIdx: 0,
    speaking: false,
    speakToken: 0,
    speakDeadline: 0,
    currentSubText: '',
    audioBlocked: false,
    video: null,
    base: null,
    factor: 1,
    lastSetVol: -1,
    cps: { web: 15, google: 14 },
  };

  // ---------- Giao tiếp với trang (MAIN world) ----------
  function pageCall(type, extra) {
    return new Promise((resolve) => {
      const id = Math.random().toString(36).slice(2);
      const h = (e) => {
        if (e.source !== window || !e.data || e.data.source !== 'ltv-page' || e.data.id !== id) return;
        window.removeEventListener('message', h);
        resolve(e.data.payload);
      };
      window.addEventListener('message', h);
      window.postMessage({ source: 'ltv-content', type, id, ...extra }, '*');
      setTimeout(() => { window.removeEventListener('message', h); resolve(null); }, 2500);
    });
  }

  function ensureInjected() {
    if (document.getElementById('ltv-injected-script')) return;
    try {
      const s = document.createElement('script');
      s.id = 'ltv-injected-script';
      s.src = chrome.runtime.getURL('inject.js');
      (document.head || document.documentElement).appendChild(s);
    } catch {}
  }

  function bg(msg) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => {
          if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
          if (!r || !r.ok) return reject(new Error((r && r.error) || 'Lỗi không rõ'));
          resolve(r.result);
        });
      } catch (err) { reject(err); }
    });
  }

  async function fetchVideoInfo(videoId, maxTries = 8, delayMs = 200) {
    for (let i = 0; i < maxTries; i++) {
      const r = await pageCall('getTracks', { videoId });
      if (r && (!videoId || r.videoId === videoId)) {
        return r;
      }
      await sleep(delayMs);
    }
    return null;
  }

  // ---------- Tự động nhận diện video tiếng Việt (4 lớp) ----------
  async function checkIsVietnamese(videoId, cachedInfo) {
    try {
      const info = cachedInfo || await fetchVideoInfo(videoId, 4, 150);
      if (!info) {
        const title = document.title || '';
        const viChars = (title.match(/[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/gi) || []).length;
        return viChars >= 3;
      }

      if (info.defaultAudioLanguage && /^vi/i.test(info.defaultAudioLanguage)) return true;

      const tracks = info.tracks || [];
      if (tracks.some((t) => t.kind === 'asr' && /^vi/i.test(t.languageCode))) return true;
      if (tracks.length > 0 && tracks.every((t) => /^vi/i.test(t.languageCode))) return true;

      const title = info.title || document.title || '';
      const viChars = (title.match(/[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/gi) || []).length;
      if (viChars >= 3) return true;

      return false;
    } catch {
      return false;
    }
  }

  // ---------- Lấy & dịch phụ đề ----------
  function pickTrack(tracks) {
    const manual = tracks.filter((t) => t.kind !== 'asr');
    return manual.find((t) => VI.test(t.languageCode)) ||
      manual.find((t) => /^en/i.test(t.languageCode)) ||
      manual[0] || tracks[0];
  }

  async function fetchEvents(url, tlang) {
    try {
      const u = new URL(url, location.href);
      u.searchParams.set('fmt', 'json3');
      if (tlang) u.searchParams.set('tlang', tlang); else u.searchParams.delete('tlang');
      const r = await fetch(u.href, { credentials: 'include' });
      if (!r.ok) return null;
      const txt = await r.text();
      if (!txt.trim()) return null;
      const ev = (JSON.parse(txt).events || []).filter((e) => e.segs);
      return ev.length ? ev : null;
    } catch { return null; }
  }

  function adaptUrl(url, track) {
    const u = new URL(url);
    u.searchParams.set('lang', track.languageCode);
    if (track.kind) u.searchParams.set('kind', track.kind); else u.searchParams.delete('kind');
    u.searchParams.delete('tlang');
    return u.href;
  }

  function findShortsCaptionButton() {
    const reel = Surface.getActiveReel() || document;
    const candidates = reel.querySelectorAll(
      'button[aria-label*="phụ đề" i], button[aria-label*="caption" i], button[aria-label*="subtitle" i], .ytp-subtitles-button'
    );
    for (const el of candidates) {
      if (el.closest('.ltv-quick-popup, .ltv-shorts-wrap, .ltv-shorts-float')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width >= 16 && rect.height >= 16 && rect.bottom > 0 && rect.top < window.innerHeight) {
        return el;
      }
    }
    return null;
  }

  async function captureUrl(videoId) {
    const get = () => pageCall('getCaptured', { videoId });
    let url = await get();
    if (url && url.includes('pot=')) return url;

    const isShorts = Surface.getMode() === 'shorts';
    const btn = !isShorts
      ? (document.querySelector('#movie_player .ytp-subtitles-button') || document.querySelector('.ytp-subtitles-button'))
      : null;

    if (btn) {
      const wasOn = btn.getAttribute('aria-pressed') === 'true';
      btn.click();
      if (wasOn) { await sleep(300); btn.click(); }
      for (let i = 0; i < 16; i++) {
        await sleep(200);
        url = await get();
        if (url && url.includes('pot=')) break;
      }
      if (!wasOn && btn.getAttribute('aria-pressed') === 'true') btn.click();
      if (url && url.includes('pot=')) return url;
    }

    await pageCall('triggerCaptions', { videoId });
    for (let i = 0; i < 12; i++) {
      await sleep(200);
      url = await get();
      if (url && url.includes('pot=')) return url;
    }

    // Fallback cho Shorts mới có nút [CC] trực tiếp trên player
    if (isShorts) {
      const ccBtn = findShortsCaptionButton();
      if (ccBtn) {
        const wasOn = ccBtn.getAttribute('aria-pressed') === 'true';
        ccBtn.click();
        if (wasOn) { await sleep(280); ccBtn.click(); }
        for (let i = 0; i < 14; i++) {
          await sleep(200);
          url = await get();
          if (url && url.includes('pot=')) break;
        }
        if (!wasOn && ccBtn.getAttribute('aria-pressed') === 'true') ccBtn.click();
      }
    }
    return url;
  }

  function mergeCues(cues, isAsr) {
    const isShorts = Surface.getMode() === 'shorts';
    const maxChars = isShorts ? 110 : (isAsr ? 140 : 200);
    const maxDur = isShorts ? 5 : (isAsr ? 7 : 10);
    const maxGap = isAsr ? 0.85 : 1.1;
    const out = [];
    let cur = null;
    for (const c of cues) {
      if (cur && c.start - cur.end <= maxGap && cur.text.length + c.text.length <= maxChars &&
          c.end - cur.start <= maxDur && !/[.!?…]["')\]]?$/.test(cur.text)) {
        cur.text += ' ' + c.text;
        cur.end = c.end;
      } else {
        if (cur) out.push(cur);
        cur = { ...c };
      }
    }
    if (cur) out.push(cur);
    return out;
  }

  async function runPool(items, n, fn) {
    let i = 0;
    const worker = async () => { while (i < items.length) await fn(items[i++]); };
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  }

  async function translateCues(cues, token, info, sourceLang) {
    const texts = cues.map((c) => c.text);
    const hasKey = S.aiEnabled ? Boolean(await CFG.getApiKey()) : false;
    const useAiSizing = S.aiEnabled && hasKey;

    const maxBatchItems = useAiSizing ? 22 : 20;
    const maxBatchChars = useAiSizing ? 2200 : 2200;
    const concurrency = 2;

    const batches = [];
    let cur = [], len = 0;
    texts.forEach((t, i) => {
      const L = t.length + 12;
      if (cur.length && (cur.length >= maxBatchItems || len + L > maxBatchChars)) {
        batches.push(cur);
        cur = [];
        len = 0;
      }
      cur.push(i);
      len += L;
    });
    if (cur.length) batches.push(cur);

    const results = new Array(texts.length);
    let done = 0;
    let usedProvider = useAiSizing ? 'ai' : 'google';
    let fallbackWarned = false;

    const meta = {
      title: (info && info.title) || '',
      author: (info && info.author) || '',
      sourceLang: sourceLang || '',
      isShorts: Surface.getMode() === 'shorts',
      smartFilter: !!S.smartFilter,
    };

    await runPool(batches, concurrency, async (b) => {
      const res = await bg({ type: 'translate', texts: b.map((i) => texts[i]), meta });
      if (token !== st.loadToken) throw cancelled;

      const items = Array.isArray(res && res.items)
        ? res.items
        : (Array.isArray(res) ? res.map((t) => ({ text: t, skipMusic: false })) : []);

      if (res && res.provider) {
        if (res.provider === 'google' && usedProvider === 'ai') usedProvider = 'google';
        if (res.fallbackError && !fallbackWarned) {
          fallbackWarned = true;
          toast('AI API lỗi (' + res.fallbackError.slice(0, 55) + ') — chuyển sang Google Dịch.', 4000);
        }
      }

      b.forEach((i, k) => {
        results[i] = items[k] || { text: texts[i], skipMusic: false };
      });
      done++;
      const label = usedProvider === 'ai' ? 'Đang dịch bằng AI API' : 'Đang dịch Google Dịch';
      status(`${label}… ${Math.round((done / batches.length) * 100)}%`);
    });

    const spokenCues = [];
    const aiMusicRanges = [];
    for (let i = 0; i < cues.length; i++) {
      const r = results[i];
      if (!r) continue;
      if (S.smartFilter && (r.skipMusic || MusicGuard.isAiSkipMusicLine(r.text))) {
        aiMusicRanges.push({ start: cues[i].start, end: cues[i].end });
        continue;
      }
      if (r.text) {
        spokenCues.push({ ...cues[i], text: r.text });
      }
    }

    return { cues: spokenCues, aiMusicRanges, provider: usedProvider };
  }

  async function loadCues(videoId, token, forceManual = false) {
    const customRaw = await customGet(videoId);
    const customLines = parseCustomScript(customRaw);
    const customHash = customLines.length ? String(customLines.join('\n').length) + ':' + customLines.length : '';
    const cached = await cacheGet(videoId);
    const hasAiKey = S.aiEnabled ? Boolean(await CFG.getApiKey()) : false;
    const desiredEngine = (S.aiEnabled && hasAiKey) ? 'ai' : 'google';

    if (cached && !customLines.length && !cached.custom) {
      const cachedCues = Array.isArray(cached.cues) ? cached.cues : [];
      const cachedProvider = cached.provider || '';
      const engineMatches = cachedProvider === desiredEngine || cachedProvider === 'vi-sub' || cachedProvider === 'orig';
      const filterMatches = cached.smartFilter === undefined || cached.smartFilter === !!S.smartFilter;
      if (cachedCues.length > 0 && engineMatches && filterMatches) {
        st.customActive = false;
        st.translateProvider = cachedProvider;
        return {
          cues: cachedCues,
          musicRanges: Array.isArray(cached.musicRanges) ? cached.musicRanges : [],
          provider: cachedProvider,
        };
      }
    }
    if (cached && cached.custom && customLines.length && cached.hash === customHash) {
      st.customActive = true;
      st.translateProvider = 'custom';
      return {
        cues: cached.cues,
        musicRanges: Array.isArray(cached.musicRanges) ? cached.musicRanges : [],
        provider: 'custom',
      };
    }

    let info = null;
    for (let i = 0; i < 20 && token === st.loadToken; i++) {
      const r = await pageCall('getTracks', { videoId });
      if (r && r.videoId === videoId) { info = r; break; }
      await sleep(250);
    }
    if (token !== st.loadToken) throw cancelled;
    if (!info) throw new Error('Không đọc được thông tin video.');
    if (!info.tracks.length) throw new Error('Video này không có phụ đề nên chưa lồng tiếng được.');

    const track = pickTrack(info.tracks);
    const isAsr = track.kind === 'asr';
    let url = track.baseUrl;
    let events = null;
    const early = await pageCall('getCaptured', { videoId });
    if (early && early.includes('pot=')) { url = adaptUrl(early, track); events = await fetchEvents(url); }
    if (!events) { url = track.baseUrl; events = await fetchEvents(url); }
    if (!events) {
      status('Đang kích hoạt phụ đề…');
      const cap = await captureUrl(videoId);
      if (cap) {
        url = adaptUrl(cap, track);
        events = await fetchEvents(url);
        if (!events) { url = cap; events = await fetchEvents(url); }
      }
    }
    if (token !== st.loadToken) throw cancelled;
    if (!events) throw new Error('Không tải được phụ đề của video.');

    const parsed = MusicGuard.parseSubtitleEvents(events, info.chapters, S.smartFilter);

    // Lớp 1B: Kiểm tra tỉ lệ nhạc/lời bài hát trên toàn bộ phụ đề
    if (!forceManual && S.skipMusicVideo) {
      const musicBySub = MusicGuard.detectMusicFromStats(parsed.stats, info);
      if (musicBySub.isMusic) {
        st.isMusicVideo = true;
        st.musicReason = musicBySub.reason;
        throw musicVideoSkipped;
      }
    }

    const mergedBase = mergeCues(parsed.cues, isAsr);
    if (!mergedBase.length) {
      if (parsed.stats.musicCues > 0) {
        st.isMusicVideo = true;
        st.musicReason = 'Phụ đề chỉ có nhạc/âm thanh';
        throw musicVideoSkipped;
      }
      throw new Error('Phụ đề trống.');
    }

    // Lưu bản sub gốc để user có thể copy prompt bất cứ lúc nào
    try {
      await chrome.storage.local.set({
        ['ltvorig:' + videoId]: { t: Date.now(), text: mergedBase.map((c) => c.text).join('\n') },
      });
    } catch {}

    let cues = mergedBase;
    let musicRanges = parsed.musicRanges.slice();
    let provider = 'orig';

    if (customLines.length) {
      const applied = applyCustomToBase(mergedBase, customLines);
      if (!applied.cues.length) throw new Error('Kịch bản dán vào trống.');
      st.customActive = true;
      st.translateProvider = 'custom';
      const allMusic = MusicGuard.mergeRanges(musicRanges.concat(applied.musicRanges));
      try {
        await chrome.storage.local.set({
          [CACHE_PREFIX + videoId]: {
            t: Date.now(),
            cues: applied.cues,
            musicRanges: allMusic,
            custom: true,
            hash: customHash,
            provider: 'custom',
          },
        });
      } catch {}
      return { cues: applied.cues, musicRanges: allMusic, provider: 'custom' };
    }

    if (VI.test(track.languageCode)) {
      provider = 'vi-sub';
    } else {
      status(desiredEngine === 'ai' ? 'Đang dịch bằng AI API…' : 'Đang dịch Google Dịch…');
      try {
        const translated = await translateCues(mergedBase, token, info, track.languageCode);
        cues = translated.cues;
        provider = translated.provider;
        if (translated.aiMusicRanges.length) {
          musicRanges = MusicGuard.mergeRanges(musicRanges.concat(translated.aiMusicRanges));
        }
      } catch (e) {
        if (e === cancelled) throw e;
        const vi = await fetchEvents(url, 'vi');
        if (!vi) throw new Error('Không dịch được phụ đề: ' + e.message);
        const viParsed = MusicGuard.parseSubtitleEvents(vi, info.chapters, S.smartFilter);
        cues = mergeCues(viParsed.cues, isAsr);
        musicRanges = MusicGuard.mergeRanges(musicRanges.concat(viParsed.musicRanges));
        provider = 'yt-vi';
      }
    }

    if (!cues.length) {
      if (musicRanges.length) {
        st.isMusicVideo = true;
        st.musicReason = 'Toàn bộ phụ đề được nhận diện là nhạc/lời bài hát';
        throw musicVideoSkipped;
      }
      throw new Error('Phụ đề trống sau khi lọc.');
    }

    st.customActive = false;
    st.translateProvider = provider;
    cacheSet(videoId, cues, musicRanges, provider);
    return { cues, musicRanges, provider };
  }

  async function cacheGet(id) {
    try {
      const k = CACHE_PREFIX + id;
      const r = await chrome.storage.local.get(k);
      return r[k] || null;
    } catch { return null; }
  }

  async function cacheSet(id, cues, musicRanges, provider) {
    try {
      await chrome.storage.local.set({
        [CACHE_PREFIX + id]: {
          t: Date.now(),
          cues,
          musicRanges: musicRanges || [],
          provider: provider || '',
          smartFilter: !!S.smartFilter,
        },
      });
      const all = await chrome.storage.local.get(null);
      const keys = Object.keys(all).filter((k) => k.startsWith(CACHE_PREFIX)).sort((a, b) => all[b].t - all[a].t);
      if (keys.length > 40) await chrome.storage.local.remove(keys.slice(40));
    } catch {}
  }

  // ---------- Giọng đọc ----------
  let voices = [];
  const loadVoices = () => { voices = speechSynthesis.getVoices().filter((v) => VI.test(v.lang)); };
  loadVoices();
  speechSynthesis.addEventListener('voiceschanged', loadVoices);

  function pickVoice() {
    if (!S.voice || S.voice === 'ms-hoaimy' || S.voice === 'ms-namminh' || S.voice === 'google') {
      return null;
    }
    return voices.find((x) => x.name === S.voice) || null;
  }

  function currentVoiceName() {
    const v = pickVoice();
    if (v) return v.name.replace(/^Microsoft\s+/, '').replace(/\s+-.*$/, '');
    if (S.voice === 'ms-namminh') return 'Nam Minh (Tự nhiên)';
    if (S.voice === 'google') return 'Google Dịch (dự phòng)';
    return 'Hoài My (Tự nhiên)';
  }

  let blockedWarned = false;
  let unlockListenerAttached = false;
  function unlockAudioNow() {
    if (!st.audioBlocked) return;
    st.audioBlocked = false;
    blockedWarned = false;
    updateButton();
    if (st.active && st.cues.length) {
      stopSpeech();
      const v = Surface.getVideo();
      if (v) st.nextIdx = findIdx(v.currentTime);
      toast('Đã mở khóa âm thanh lồng tiếng!', 1800);
    }
  }
  function attachAudioUnlockListener() {
    if (unlockListenerAttached) return;
    unlockListenerAttached = true;
    const onGesture = () => {
      unlockListenerAttached = false;
      window.removeEventListener('pointerdown', onGesture, true);
      window.removeEventListener('keydown', onGesture, true);
      unlockAudioNow();
    };
    window.addEventListener('pointerdown', onGesture, true);
    window.addEventListener('keydown', onGesture, true);
  }
  function warnBlocked() {
    st.audioBlocked = true;
    updateButton();
    attachAudioUnlockListener();
    if (blockedWarned) return;
    blockedWarned = true;
    toast('🔊 Trình duyệt chặn tự phát — bấm vào video hoặc đây để mở tiếng!', 6000, true);
  }

  let lastTtsWarn = 0;
  function warnTtsError(err) {
    const now = Date.now();
    if (now - lastTtsWarn < 8000) return;
    lastTtsWarn = now;
    const msg = (err && err.message) ? ` (${err.message.slice(0, 45)})` : '';
    toast('Giọng đọc đang lỗi mạng' + msg + ' — thử đổi giọng trong cài đặt.', 4500);
  }

  const WebSpeech = {
    cur: null,
    speak(text, rate, voice, volume, onStart, onEnd) {
      if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = voice.lang || 'vi-VN';
      u.voice = voice;
      u.rate = rate;
      u.volume = volume;
      let done = false;
      const fin = () => { if (!done) { done = true; onEnd(); } };
      u.onstart = onStart;
      u.onend = fin;
      u.onerror = (e) => { if (e.error === 'not-allowed') warnBlocked(); fin(); };
      this.cur = u;
      speechSynthesis.speak(u);
    },
    stop() { this.cur = null; speechSynthesis.cancel(); },
  };

  function splitText(text, max) {
    const out = [];
    let rest = text.trim();
    while (rest.length > max) {
      const head = rest.slice(0, max);
      let cut = Math.max(head.lastIndexOf('. '), head.lastIndexOf('? '), head.lastIndexOf('! '), head.lastIndexOf(', '));
      if (cut < max * 0.3) cut = head.lastIndexOf(' ');
      if (cut <= 0) cut = max - 1;
      out.push(rest.slice(0, cut + 1).trim());
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) out.push(rest);
    return out;
  }

  function b64ToUrl(b64) {
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([u8], { type: 'audio/mpeg' }));
  }

  const AudioTTS = {
    cache: new Map(), audio: null, playId: 0, release: null,
    chunks(text, rate = 1, pitch = 0) {
      const roundedRate = Math.round(rate * 10) / 10;
      const key = `${text}::${S.voice}::${roundedRate}::${pitch}`;
      if (!this.cache.has(key)) {
        const p = Promise.all(splitText(text, 250).map((c) => bg({
          type: 'tts',
          text: c,
          voice: S.voice,
          rate: roundedRate,
          pitch,
        }).then(b64ToUrl)));
        p.catch(() => this.cache.delete(key));
        this.cache.set(key, p);
      }
      return this.cache.get(key);
    },
    prefetch(text, rate = 1, pitch = 0) { this.chunks(text, rate, pitch).catch(() => {}); },
    async speak(text, rate, volume, onStart, onEnd, cueDurSec = 2.0) {
      const id = ++this.playId;
      let wasBlocked = false;
      try {
        const urls = await this.chunks(text, rate, S.pitch || 0);
        for (let i = 0; i < urls.length && id === this.playId; i++) {
          await new Promise((res) => {
            const a = new Audio(urls[i]);
            a.preservesPitch = true;
            a.playbackRate = 1.0;
            a.volume = volume;
            this.audio = a;
            this.release = res;
            a.onended = a.onerror = () => res();
            a.play().then(() => {
              st.audioBlocked = false;
              if (i === 0) onStart();
            }).catch((err) => {
              if (err && err.name === 'NotAllowedError') {
                wasBlocked = true;
                warnBlocked();
              }
              res();
            });
          });
          if (wasBlocked) break;
        }
        if (wasBlocked && id === this.playId && S.showSubs) {
          await sleep(clamp(cueDurSec * 1000, 1100, 3500));
        }
      } catch (err) {
        if (id !== this.playId) return;
        const fallbackVoice = voices[0] || null;
        if (fallbackVoice) {
          WebSpeech.speak(text, rate, fallbackVoice, volume, onStart, onEnd);
          return;
        }
        warnTtsError(err);
        if (S.showSubs) {
          await sleep(clamp(cueDurSec * 1000, 1200, 3500));
        }
      }
      if (id === this.playId) onEnd();
    },
    stop() {
      this.playId++;
      if (this.audio) this.audio.pause();
      this.audio = null;
      if (this.release) this.release();
      this.release = null;
    },
    clear() {
      this.stop();
      for (const p of this.cache.values()) p.then((us) => us.forEach((u) => URL.revokeObjectURL(u))).catch(() => {});
      this.cache.clear();
    },
  };

  // ---------- Đồng bộ lời đọc với video ----------
  function findIdx(t) {
    const c = st.cues;
    for (let i = 0; i < c.length; i++) if (c[i].end > t + 0.3) return i;
    return c.length;
  }

  function speakCue(idx) {
    const cue = st.cues[idx], v = st.video;
    if (!cue || !v) return;
    const t = v.currentTime;
    const next = st.cues[idx + 1];
    const until = next ? next.start : cue.end + 2;
    const playbackRate = v.playbackRate || 1;
    const avail = Math.max(0.7, (until - Math.max(t, cue.start)) / playbackRate);
    const voice = pickVoice();
    const kind = voice ? 'web' : 'google';

    const need = cue.text.length / st.cps[kind] / avail;
    const rate = clamp(Math.max(S.rate * playbackRate, need), 0.5, 2.0);
    const token = ++st.speakToken;
    st.speaking = true;
    st.speakDeadline = performance.now() + (cue.text.length / st.cps[kind] / rate) * 2500 + 6000;
    let startedAt = 0;
    setSub(cue.text);
    const onStart = () => { if (token === st.speakToken) startedAt = performance.now(); };
    const onEnd = () => {
      if (token !== st.speakToken) return;
      st.speaking = false;
      setSub('');
      if (startedAt && cue.text.length > 15) {
        const dur = (performance.now() - startedAt) / 1000;
        if (dur > 0.5) st.cps[kind] = clamp(st.cps[kind] * 0.8 + (cue.text.length / (dur * rate)) * 0.2, 8, 30);
      }
    };

    const cueDurSec = Math.max(1.0, (cue.end - cue.start) / playbackRate);
    if (voice) {
      WebSpeech.speak(cue.text, rate, voice, S.dubVolume, onStart, onEnd);
    } else {
      AudioTTS.speak(cue.text, rate, S.dubVolume, onStart, onEnd, cueDurSec);
      for (let k = 1; k <= 2; k++) {
        if (st.cues[idx + k]) AudioTTS.prefetch(st.cues[idx + k].text, rate, S.pitch || 0);
      }
    }
  }

  function stopSpeech() {
    st.speakToken++;
    st.speaking = false;
    WebSpeech.stop();
    AudioTTS.stop();
    setSub('');
  }

  // ---------- Âm lượng gốc (Smooth Audio Ducking + Nhả 100% khi có nhạc) ----------
  function applyVol() {
    const v = st.video;
    if (!v || st.base == null) return;
    const want = clamp(st.base * st.factor, 0, 1);
    if (Math.abs(v.volume - want) > 0.003) {
      st.lastSetVol = want;
      v.volume = want;
    }
  }

  function restoreVolume() {
    if (st.video && st.base != null) {
      st.lastSetVol = st.base;
      st.video.volume = st.base;
    }
    st.base = null;
    st.factor = 1;
  }

  function attachVideo(v) {
    st.video = v;
    loopWatcher.reset(v);
    if (v.__ltv) return;
    v.__ltv = true;
    v.addEventListener('seeked', () => {
      if (!st.active || st.video !== v) return;
      stopSpeech();
      st.nextIdx = findIdx(v.currentTime);
    });
    v.addEventListener('pause', () => {
      if (!st.active || !st.speaking || st.video !== v) return;
      stopSpeech();
      st.nextIdx = findIdx(v.currentTime);
    });
    v.addEventListener('volumechange', () => {
      if (!st.active || st.base == null || st.video !== v) return;
      if (Math.abs(v.volume - st.lastSetVol) < 0.003) return;
      st.base = v.volume;
      st.lastSetVol = -1;
      applyVol();
    });
  }

  function tick() {
    ensureInjected();
    st.mode = Surface.getMode();
    ensureButton();

    if (!settingsLoaded) return;

    const vid = Surface.getVideoId();
    if (vid !== st.videoId) {
      onVideoChange(vid);
    }
    if (!st.active) return;

    const v = Surface.getVideo();
    if (!v) return;
    if (v !== st.video) {
      restoreVolume();
      attachVideo(v);
      st.base = v.volume;
      if (st.cues.length) {
        stopSpeech();
        st.nextIdx = findIdx(v.currentTime);
      }
    }
    if (st.base == null) st.base = v.volume;
    if (!st.cues.length) return;

    // Xử lý tự lặp (auto-loop) / tua ngược của YouTube Shorts
    const t = v.currentTime;
    const lastCue = st.cues[st.cues.length - 1];
    const jumpedBack = loopWatcher.check(v) ||
      (st.nextIdx >= st.cues.length && lastCue && t < lastCue.end - 0.8) ||
      (st.nextIdx > 0 && st.cues[st.nextIdx - 1] && t + 0.6 < st.cues[st.nextIdx - 1].start);
    if (jumpedBack) {
      stopSpeech();
      st.nextIdx = findIdx(t);
    }

    const ad = Surface.isAdShowing();
    if (ad && st.speaking) stopSpeech();

    const musicWin = S.smartFilter
      ? MusicGuard.isInMusicWindow(t, st.musicRanges, st.cues, st.nextIdx)
      : { inMusic: false, reason: null };

    const isMusicCueNow = Boolean(musicWin.inMusic && musicWin.reason === 'music-cue');
    if (isMusicCueNow !== st.inMusicWindow) {
      st.inMusicWindow = isMusicCueNow;
      updateButton();
      if (!st.speaking) {
        setSub(isMusicCueNow ? '♪ Đang phát nhạc (tự bỏ qua) ♪' : '');
      }
    }

    // Nhả âm lượng gốc về 100% khi quảng cáo, đang ở đoạn nhạc bị skip, hoặc khoảng lặng nhạc dài
    const target = ad ? 1
      : st.speaking ? S.duckSpeaking
      : musicWin.inMusic ? 1
      : S.duckGap;

    const step = target < st.factor ? 0.08 : 0.035;
    st.factor += clamp(target - st.factor, -step, step);
    applyVol();

    if (ad || v.paused || v.seeking || v.ended) return;

    if (st.speaking) {
      if (performance.now() > st.speakDeadline) stopSpeech();
      return;
    }

    const i = st.nextIdx;
    const c = st.cues[i];
    if (!c) return;
    if (c.start > t + 0.1) return;
    if (t > c.end + 1) { st.nextIdx = Math.max(i + 1, findIdx(t)); return; }
    st.nextIdx = i + 1;
    speakCue(i);
  }

  // ---------- Bật / tắt ----------
  async function onVideoChange(vid) {
    stop(true);
    st.videoId = vid;
    st.mode = Surface.getMode();
    st.isVietnamese = false;
    st.isMusicVideo = false;
    st.musicReason = '';
    st.inMusicWindow = false;
    st.audioBlocked = false;
    st.translateProvider = '';
    st.customActive = false;
    st.cues = [];
    st.musicRanges = [];
    st.nextIdx = 0;
    const token = ++st.loadToken;
    AudioTTS.clear();
    updateButton();
    if (!vid) return;

    const info = await fetchVideoInfo(vid, 6, 180);
    if (token !== st.loadToken || vid !== st.videoId) return;

    if (S.skipVietnamese) {
      const isVi = await checkIsVietnamese(vid, info);
      if (token !== st.loadToken || vid !== st.videoId) return;
      if (isVi) {
        st.isVietnamese = true;
        updateButton();
        toast('Video gốc là tiếng Việt — Đã tự động tắt lồng tiếng.', 3500);
        return;
      }
    }

    if (S.skipMusicVideo) {
      const musicCheck = MusicGuard.detectMusicVideo(info);
      if (musicCheck.isMusic) {
        st.isMusicVideo = true;
        st.musicReason = musicCheck.reason;
        updateButton();
        toast(`Phát hiện âm nhạc (${musicCheck.reason}) — Đã tự động bỏ qua.`, 3500);
        return;
      }
    }

    const shouldAuto = st.mode === 'shorts' ? (S.autoStart && S.dubShorts) : S.autoStart;
    if (shouldAuto) start(false);
  }

  async function start(forceManual = false) {
    const vid = st.videoId || Surface.getVideoId();
    if (!vid) { toast('Hãy mở một video YouTube hoặc Shorts trước.'); return; }
    st.videoId = vid;
    st.mode = Surface.getMode();
    if (forceManual) {
      st.isMusicVideo = false;
      st.musicReason = '';
    }
    st.active = true;
    blockedWarned = false;
    const v = Surface.getVideo();
    if (v) { attachVideo(v); st.base = v.volume; st.factor = 1; }
    updateButton();

    if (st.cues.length) {
      if (v) st.nextIdx = findIdx(v.currentTime);
      toast('Lồng tiếng Việt: BẬT');
      return;
    }
    if (st.loading) return;

    const token = ++st.loadToken;
    st.loading = true;
    updateButton();
    try {
      const loaded = await loadCues(vid, token, forceManual);
      if (token !== st.loadToken) return;
      st.cues = loaded.cues;
      st.musicRanges = loaded.musicRanges || [];
      const vv = Surface.getVideo();
      st.nextIdx = vv ? findIdx(vv.currentTime) : 0;
      if (!pickVoice()) {
        st.cues.slice(st.nextIdx, st.nextIdx + 2).forEach((c) => AudioTTS.prefetch(c.text, S.rate, S.pitch || 0));
      }
      const tag = st.customActive ? ' — bản AI dán'
        : loaded.provider === 'ai' ? ' — AI API'
        : '';
      const musicNote = st.musicRanges.length ? ` · lọc ${st.musicRanges.length} đoạn nhạc` : '';
      toast(`Lồng tiếng Việt: BẬT (${st.cues.length} câu${tag}${musicNote})`);
    } catch (e) {
      if (e === cancelled || token !== st.loadToken) return;
      if (e === musicVideoSkipped) {
        stop(true);
        updateButton();
        toast(`Phát hiện video âm nhạc (${st.musicReason || 'nhiều đoạn hát'}) — Đã tự động bỏ qua.`, 4000);
        return;
      }
      toast(e.message, 6000);
      stop(true);
    } finally {
      if (token === st.loadToken) { st.loading = false; updateButton(); }
    }
  }

  function stop(silent) {
    const was = st.active;
    st.active = false;
    st.inMusicWindow = false;
    stopSpeech();
    restoreVolume();
    updateButton();
    if (was && !silent) toast('Lồng tiếng Việt: TẮT');
  }

  function toggle() {
    if (st.active && st.audioBlocked) {
      unlockAudioNow();
      return;
    }
    if (st.active) stop(); else start(true);
  }

  async function retranslateCurrentVideo() {
    const vid = st.videoId || Surface.getVideoId();
    if (!vid) return { ok: false, error: 'Chưa mở video nào.' };
    await chrome.storage.local.remove(CACHE_PREFIX + vid);
    st.cues = [];
    st.musicRanges = [];
    st.loadToken++;
    AudioTTS.clear();
    stop(true);
    await start(true);
    return { ok: true };
  }

  // ---------- Giao diện trên trình phát & Quick Control Popup (Gọn - 1 bấm) ----------
  let quickPopupEl = null;
  let quickPopupAnchor = null;

  function repositionQuickPopup() {
    if (!quickPopupEl || !quickPopupEl.classList.contains('show')) return;
    const anchor = (quickPopupAnchor && document.contains(quickPopupAnchor))
      ? quickPopupAnchor
      : Surface.getActiveButton();
    if (anchor) Surface.positionQuickPopup(quickPopupEl, anchor);
  }

  function ensureQuickPopup() {
    if (quickPopupEl) return quickPopupEl;
    const qp = document.createElement('div');
    qp.className = 'ltv-quick-popup';
    qp.innerHTML = `
      <div class="ltv-qp-header">
        <div class="ltv-qp-brand">
          <span class="ltv-flag">★</span>
          <span class="ltv-qp-title">Lồng tiếng Việt</span>
        </div>
        <div class="ltv-qp-header-actions">
          <button type="button" id="ltv-qp-power" class="ltv-qp-power">Tắt</button>
          <button type="button" class="ltv-qp-close" title="Đóng">&times;</button>
        </div>
      </div>

      <div class="ltv-qp-section">
        <div class="ltv-qp-label-row">
          <span>Nguồn dịch</span>
          <span id="ltv-qp-api-dot" class="ltv-qp-pill-sm">Google Dịch</span>
        </div>
        <div class="ltv-seg" id="ltv-qp-engine-seg">
          <button type="button" class="ltv-seg-btn" data-engine="google">Google Dịch</button>
          <button type="button" class="ltv-seg-btn" data-engine="ai">AI API</button>
        </div>

        <div id="ltv-qp-api-panel" class="ltv-qp-api-panel" style="display:none">
          <input type="text" id="ltv-qp-api-url" placeholder="Base URL (vd: https://free-api.vitrasau.info.vn/api/v1)">
          <div class="ltv-qp-keyrow">
            <input type="password" id="ltv-qp-api-key" placeholder="Dán API Key (Bearer Token)…">
            <button type="button" id="ltv-qp-key-vis" class="ltv-qp-iconbtn" title="Hiện/ẩn key">👁</button>
          </div>
          <select id="ltv-qp-api-model">
            <option value="default">default (Tự động)</option>
            <option value="@cf/openai/gpt-oss-120b">@cf/openai/gpt-oss-120b</option>
            <option value="gpt-oss-120b">gpt-oss-120b</option>
            <option value="gpt-oss-20b">gpt-oss-20b</option>
            <option value="vitrasau-local">vitrasau-local</option>
          </select>
          <div class="ltv-qp-btnrow">
            <button type="button" id="ltv-qp-api-test" class="ltv-qp-btn">Kiểm tra</button>
            <button type="button" id="ltv-qp-api-save" class="ltv-qp-btn primary">Lưu &amp; Dịch lại</button>
          </div>
          <div class="ltv-qp-status" id="ltv-qp-api-status"></div>
        </div>
      </div>

      <div class="ltv-qp-section">
        <div class="ltv-qp-label-row"><span>Giọng đọc</span></div>
        <div class="ltv-seg" id="ltv-qp-voice-seg">
          <button type="button" class="ltv-seg-btn" data-voice="">Hoài My</button>
          <button type="button" class="ltv-seg-btn" data-voice="ms-namminh">Nam Minh</button>
          <button type="button" class="ltv-seg-btn" data-voice="google">Google</button>
        </div>
      </div>

      <div class="ltv-qp-section">
        <div class="ltv-qp-label-row"><span>Tone giọng</span></div>
        <div class="ltv-seg" id="ltv-qp-pitch-seg">
          <button type="button" class="ltv-seg-btn" data-pitch="-8">Trầm</button>
          <button type="button" class="ltv-seg-btn" data-pitch="0">Chuẩn</button>
          <button type="button" class="ltv-seg-btn" data-pitch="5">Thanh</button>
        </div>
      </div>

      <div class="ltv-qp-section">
        <div class="ltv-qp-label-row">
          <span>Âm lượng đọc</span>
          <span class="ltv-qp-val" id="ltv-qp-vol-val">${Math.round(S.dubVolume * 100)}%</span>
        </div>
        <div class="ltv-slider-row">
          <input type="range" id="ltv-qp-vol" min="0.2" max="1" step="0.05" value="${S.dubVolume}">
        </div>
      </div>

      <div class="ltv-qp-actions">
        <button type="button" id="ltv-qp-subs-btn" class="ltv-chip-btn">Phụ đề VI</button>
        <button type="button" id="ltv-qp-retranslate" class="ltv-chip-btn">↻ Dịch lại</button>
      </div>

      <details class="ltv-qp-details" id="ltv-qp-adv">
        <summary>Tùy chọn tự động &amp; nâng cao</summary>
        <div class="ltv-qp-adv-body">
          <label class="ltv-switch-row">
            <span>Tự lồng tiếng YouTube Shorts</span>
            <span class="ltv-switch"><input type="checkbox" id="ltv-qp-shorts"><span class="ltv-switch-track"></span></span>
          </label>
          <label class="ltv-switch-row">
            <span>Bỏ qua video tiếng Việt</span>
            <span class="ltv-switch"><input type="checkbox" id="ltv-qp-skipvi"><span class="ltv-switch-track"></span></span>
          </label>
          <label class="ltv-switch-row">
            <span>Bỏ qua video âm nhạc (MV)</span>
            <span class="ltv-switch"><input type="checkbox" id="ltv-qp-skipmusic"><span class="ltv-switch-track"></span></span>
          </label>
          <label class="ltv-switch-row">
            <span>Lọc đoạn nhạc nền / lời hát</span>
            <span class="ltv-switch"><input type="checkbox" id="ltv-qp-filter"><span class="ltv-switch-track"></span></span>
          </label>

          <div class="ltv-qp-section" style="margin:2px 0 0">
            <div class="ltv-qp-label-row">
              <span>Tốc độ đọc</span>
              <span class="ltv-qp-val" id="ltv-qp-rate-val">×${Number(S.rate).toFixed(2)}</span>
            </div>
            <div class="ltv-slider-row">
              <input type="range" id="ltv-qp-rate" min="0.8" max="1.6" step="0.05" value="${S.rate}">
            </div>
          </div>

          <div class="ltv-qp-section" style="margin:2px 0 0">
            <div class="ltv-qp-label-row">
              <span>Âm gốc khi đọc</span>
              <span class="ltv-qp-val" id="ltv-qp-duck-val">${Math.round(S.duckSpeaking * 100)}%</span>
            </div>
            <div class="ltv-slider-row">
              <input type="range" id="ltv-qp-duck" min="0" max="0.6" step="0.05" value="${S.duckSpeaking}">
            </div>
          </div>

          <details class="ltv-qp-subdetails" id="ltv-qp-manual">
            <summary>Dán kịch bản thủ công <span id="ltv-qp-ai-badge" class="ltv-qp-badge" style="display:none">Đang dùng</span></summary>
            <div class="ltv-qp-btnrow" style="margin-top:6px">
              <button type="button" id="ltv-qp-prompt" class="ltv-qp-btn">Copy sub gốc</button>
              <button type="button" id="ltv-qp-clear" class="ltv-qp-btn">Xóa bản dán</button>
            </div>
            <textarea id="ltv-qp-script" rows="3" placeholder="Dán bản dịch vào đây (mỗi dòng 1 câu hoặc SRT/VTT)…"></textarea>
            <button type="button" id="ltv-qp-apply" class="ltv-qp-btn purple">Dùng bản dán này</button>
            <div class="ltv-qp-status" id="ltv-qp-ai-status"></div>
          </details>
        </div>
      </details>
    `;

    document.body.appendChild(qp);
    quickPopupEl = qp;

    qp.querySelector('.ltv-qp-close').addEventListener('click', (e) => {
      e.stopPropagation();
      qp.classList.remove('show');
    });

    qp.querySelector('#ltv-qp-power').addEventListener('click', (e) => {
      e.stopPropagation();
      toggle();
      syncQuickPopupValues(qp);
    });

    const apiPanel = qp.querySelector('#ltv-qp-api-panel');
    const apiUrlInp = qp.querySelector('#ltv-qp-api-url');
    const apiKeyInp = qp.querySelector('#ltv-qp-api-key');
    const apiModelSel = qp.querySelector('#ltv-qp-api-model');
    const apiStatusEl = qp.querySelector('#ltv-qp-api-status');
    const apiSayMsg = (msg, isErr) => {
      if (!apiStatusEl) return;
      apiStatusEl.textContent = msg || '';
      apiStatusEl.classList.toggle('err', !!isErr);
    };

    const saveInlineApi = async () => {
      const normalized = CFG.normalizeApiBaseUrl(apiUrlInp.value);
      const key = (apiKeyInp.value || '').trim();
      const model = apiModelSel.value || CFG.DEFAULT_API_MODEL;
      apiUrlInp.value = normalized;
      S.aiBaseUrl = normalized;
      S.aiModel = model;
      chrome.storage.sync.set({ aiBaseUrl: normalized, aiModel: model });
      await CFG.setApiKey(key);
      return { baseUrl: normalized, apiKey: key, model };
    };

    // Nguồn dịch (1-click segmented switch)
    qp.querySelectorAll('#ltv-qp-engine-seg .ltv-seg-btn').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const useAi = btn.dataset.engine === 'ai';
        const changed = S.aiEnabled !== useAi;
        S.aiEnabled = useAi;
        chrome.storage.sync.set({ aiEnabled: useAi });
        apiPanel.style.display = useAi ? 'block' : 'none';
        syncQuickPopupValues(qp);
        requestAnimationFrame(repositionQuickPopup);

        if (changed && st.active) {
          const hasKey = useAi ? Boolean(await CFG.getApiKey()) : true;
          if (!useAi || hasKey) {
            toast(useAi ? 'Đang chuyển sang AI API…' : 'Đang dịch lại bằng Google Dịch…', 2000);
            retranslateCurrentVideo();
          }
        }
      });
    });

    qp.querySelector('#ltv-qp-key-vis').addEventListener('click', (e) => {
      e.stopPropagation();
      apiKeyInp.type = apiKeyInp.type === 'password' ? 'text' : 'password';
    });

    qp.querySelector('#ltv-qp-api-test').addEventListener('click', async (e) => {
      e.stopPropagation();
      const cfg = await saveInlineApi();
      if (!cfg.apiKey) {
        apiSayMsg('Vui lòng dán API Key trước.', true);
        return;
      }
      apiSayMsg('Đang kiểm tra kết nối…', false);
      try {
        const res = await bg({ type: 'aiTest', baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model });
        if (res.models && res.models.length) {
          const prev = apiModelSel.value || cfg.model;
          apiModelSel.textContent = '';
          const dOpt = document.createElement('option');
          dOpt.value = 'default';
          dOpt.textContent = 'default (Tự động)';
          apiModelSel.appendChild(dOpt);
          res.models.forEach((m) => {
            if (!m || !m.id || m.id === 'default') return;
            const o = document.createElement('option');
            o.value = m.id;
            o.textContent = m.id;
            apiModelSel.appendChild(o);
          });
          apiModelSel.value = prev;
        }
        const poolNote = res.poolKey ? ` · ${res.poolKey}` : '';
        apiSayMsg(`Kết nối OK (${res.model}${poolNote})`, false);
        syncQuickPopupValues(qp);
      } catch (err) {
        apiSayMsg('Lỗi: ' + ((err && err.message) || err), true);
      }
    });

    qp.querySelector('#ltv-qp-api-save').addEventListener('click', async (e) => {
      e.stopPropagation();
      const cfg = await saveInlineApi();
      if (cfg.apiKey) {
        S.aiEnabled = true;
        chrome.storage.sync.set({ aiEnabled: true });
      }
      syncQuickPopupValues(qp);
      apiSayMsg('Đã lưu! Đang dịch lại…', false);
      const r = await retranslateCurrentVideo();
      apiSayMsg(r.ok ? 'Đã áp dụng & dịch lại.' : ('Lỗi: ' + r.error), !r.ok);
    });

    // Giọng đọc (1-click segmented)
    qp.querySelectorAll('#ltv-qp-voice-seg .ltv-seg-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        S.voice = btn.dataset.voice || '';
        chrome.storage.sync.set({ voice: S.voice });
        AudioTTS.clear();
        syncQuickPopupValues(qp);
        updateButton();
      });
    });

    // Tone giọng (1-click segmented)
    qp.querySelectorAll('#ltv-qp-pitch-seg .ltv-seg-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pt = Number(btn.dataset.pitch || 0);
        S.pitch = pt;
        chrome.storage.sync.set({ pitch: pt });
        AudioTTS.clear();
        syncQuickPopupValues(qp);
      });
    });

    // Âm lượng, tốc độ, âm gốc
    qp.querySelector('#ltv-qp-vol').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      qp.querySelector('#ltv-qp-vol-val').textContent = Math.round(v * 100) + '%';
      S.dubVolume = v;
      chrome.storage.sync.set({ dubVolume: v });
    });

    qp.querySelector('#ltv-qp-rate').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      qp.querySelector('#ltv-qp-rate-val').textContent = '×' + v.toFixed(2);
      S.rate = v;
      chrome.storage.sync.set({ rate: v });
    });

    qp.querySelector('#ltv-qp-duck').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      qp.querySelector('#ltv-qp-duck-val').textContent = Math.round(v * 100) + '%';
      S.duckSpeaking = v;
      chrome.storage.sync.set({ duckSpeaking: v });
    });

    // Nút bật/tắt phụ đề VI nhanh
    qp.querySelector('#ltv-qp-subs-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      S.showSubs = !S.showSubs;
      chrome.storage.sync.set({ showSubs: S.showSubs });
      setSub(S.showSubs ? st.currentSubText : '');
      syncQuickPopupValues(qp);
    });

    // Nút dịch lại nhanh
    qp.querySelector('#ltv-qp-retranslate').addEventListener('click', async (e) => {
      e.stopPropagation();
      toast('Đang xóa cache & dịch lại video…', 2000);
      await retranslateCurrentVideo();
      syncQuickPopupValues(qp);
    });

    const bindCheck = (sel, key) => {
      const el = qp.querySelector(sel);
      if (!el) return;
      el.addEventListener('change', (e) => {
        S[key] = e.target.checked;
        chrome.storage.sync.set({ [key]: e.target.checked });
      });
    };

    bindCheck('#ltv-qp-shorts', 'dubShorts');
    bindCheck('#ltv-qp-skipvi', 'skipVietnamese');
    bindCheck('#ltv-qp-skipmusic', 'skipMusicVideo');
    bindCheck('#ltv-qp-filter', 'smartFilter');

    ['#ltv-qp-adv', '#ltv-qp-manual'].forEach((sel) => {
      const d = qp.querySelector(sel);
      if (d) d.addEventListener('toggle', () => requestAnimationFrame(repositionQuickPopup));
    });

    const aiBox = qp.querySelector('#ltv-qp-script');
    const aiStatus = qp.querySelector('#ltv-qp-ai-status');
    const aiBadge = qp.querySelector('#ltv-qp-ai-badge');
    const aiSay = (t) => { if (aiStatus) aiStatus.textContent = t || ''; };
    const refreshBadge = () => {
      customGet(st.videoId || Surface.getVideoId() || '').then((raw) => {
        if (aiBadge) aiBadge.style.display = raw ? '' : 'none';
      }).catch(() => {});
    };

    qp.querySelector('#ltv-qp-prompt').addEventListener('click', async (e) => {
      e.stopPropagation();
      aiSay('Đang lấy sub gốc…');
      try {
        const vid = st.videoId || Surface.getVideoId();
        if (!vid) { aiSay('Hãy mở một video trước.'); return; }
        let orig = '';
        try {
          const o = await chrome.storage.local.get('ltvorig:' + vid);
          orig = (o['ltvorig:' + vid] && o['ltvorig:' + vid].text) || '';
        } catch {}
        if (!orig) {
          if (st.cues.length && !st.customActive) orig = st.cues.map((c) => c.text).join('\n');
          else {
            status('Đang lấy sub gốc…');
            const loaded = await loadCues(vid, st.loadToken, true);
            orig = loaded.cues.map((c) => c.text).join('\n');
            st.cues = loaded.cues;
            st.musicRanges = loaded.musicRanges || [];
            st.customActive = false;
          }
        }
        const full = PROMPT_DICH_HAY + '\n\n--- KỊCH BẢN GỐC (' + orig.split('\n').length + ' dòng) ---\n' + orig;
        await navigator.clipboard.writeText(full).catch(async () => {
          const ta = document.createElement('textarea');
          ta.value = full; document.body.appendChild(ta); ta.select();
          document.execCommand('copy'); ta.remove();
        });
        aiSay('Đã copy prompt + ' + orig.split('\n').length + ' dòng.');
        toast('Đã copy prompt + sub gốc.');
      } catch (err) { aiSay('Lỗi: ' + (err.message || err)); }
    });

    qp.querySelector('#ltv-qp-clear').addEventListener('click', async (e) => {
      e.stopPropagation();
      const vid = st.videoId || Surface.getVideoId();
      if (!vid) return;
      await chrome.storage.local.remove([CUSTOM_PREFIX + vid, CACHE_PREFIX + vid]);
      if (aiBox) aiBox.value = '';
      st.cues = []; st.musicRanges = []; st.customActive = false; st.loadToken++;
      AudioTTS.clear(); stop(true);
      aiSay('Đã xóa bản dán.');
      refreshBadge();
    });

    qp.querySelector('#ltv-qp-apply').addEventListener('click', async (e) => {
      e.stopPropagation();
      const vid = st.videoId || Surface.getVideoId();
      const lines = parseCustomScript(aiBox ? aiBox.value : '');
      if (!vid) { aiSay('Hãy mở một video trước.'); return; }
      if (!lines.length) { aiSay('Ô dán đang trống.'); return; }
      aiSay('Đang áp dụng ' + lines.length + ' dòng…');
      try {
        await chrome.storage.local.set({ [CUSTOM_PREFIX + vid]: { t: Date.now(), raw: aiBox.value } });
        await chrome.storage.local.remove(CACHE_PREFIX + vid);
        st.cues = []; st.musicRanges = []; st.loadToken++;
        AudioTTS.clear(); stop(true); refreshBadge();
        await start(true);
        aiSay('Đang dùng bản dán (' + lines.length + ' dòng).');
      } catch (err) { aiSay('Lỗi: ' + (err.message || err)); }
    });

    qp.addEventListener('click', (e) => e.stopPropagation());
    document.addEventListener('click', (e) => {
      if (!qp.contains(e.target) && !e.target.closest('.ltv-btn') && !e.target.closest('.ltv-shorts-gear')) {
        qp.classList.remove('show');
      }
    });
    window.addEventListener('resize', repositionQuickPopup);

    return qp;
  }

  function syncQuickPopupValues(qp) {
    if (!qp) return;

    const pwr = qp.querySelector('#ltv-qp-power');
    if (pwr) {
      pwr.classList.toggle('on', st.active);
      pwr.textContent = st.active ? (st.loading ? 'Đang tải…' : 'Đang bật') : 'Bật ngay';
    }

    const activeEngine = S.aiEnabled ? 'ai' : 'google';
    qp.querySelectorAll('#ltv-qp-engine-seg .ltv-seg-btn').forEach((b) => {
      const isAct = b.dataset.engine === activeEngine;
      b.classList.toggle('active', isAct);
      b.classList.toggle('accent', isAct);
    });
    qp.querySelector('#ltv-qp-api-panel').style.display = S.aiEnabled ? 'block' : 'none';
    qp.querySelector('#ltv-qp-api-url').value = S.aiBaseUrl || CFG.DEFAULT_API_BASE_URL;

    const mSel = qp.querySelector('#ltv-qp-api-model');
    if (mSel) {
      const mVal = S.aiModel || CFG.DEFAULT_API_MODEL;
      if (!Array.from(mSel.options).some((o) => o.value === mVal)) {
        const o = document.createElement('option');
        o.value = mVal;
        o.textContent = mVal;
        mSel.appendChild(o);
      }
      mSel.value = mVal;
    }

    const activeVoice = (S.voice === 'ms-namminh' || S.voice === 'google') ? S.voice : '';
    qp.querySelectorAll('#ltv-qp-voice-seg .ltv-seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.voice === activeVoice);
    });

    const activePitch = String(S.pitch ?? 0);
    qp.querySelectorAll('#ltv-qp-pitch-seg .ltv-seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.pitch === activePitch);
    });

    qp.querySelector('#ltv-qp-vol').value = S.dubVolume;
    qp.querySelector('#ltv-qp-vol-val').textContent = Math.round(S.dubVolume * 100) + '%';
    qp.querySelector('#ltv-qp-rate').value = S.rate;
    qp.querySelector('#ltv-qp-rate-val').textContent = '×' + Number(S.rate).toFixed(2);
    qp.querySelector('#ltv-qp-duck').value = S.duckSpeaking;
    qp.querySelector('#ltv-qp-duck-val').textContent = Math.round(S.duckSpeaking * 100) + '%';

    const subsBtn = qp.querySelector('#ltv-qp-subs-btn');
    if (subsBtn) {
      subsBtn.classList.toggle('active', !!S.showSubs);
      subsBtn.textContent = S.showSubs ? '✓ Phụ đề VI' : 'Phụ đề VI';
    }

    qp.querySelector('#ltv-qp-shorts').checked = !!S.dubShorts;
    qp.querySelector('#ltv-qp-skipvi').checked = !!S.skipVietnamese;
    qp.querySelector('#ltv-qp-skipmusic').checked = !!S.skipMusicVideo;
    qp.querySelector('#ltv-qp-filter').checked = !!S.smartFilter;

    const dot = qp.querySelector('#ltv-qp-api-dot');
    const keyInp = qp.querySelector('#ltv-qp-api-key');
    CFG.getApiKey().then((k) => {
      if (keyInp && document.activeElement !== keyInp) keyInp.value = k || '';
      if (!dot) return;
      dot.classList.remove('ready', 'warn');
      if (!S.aiEnabled) {
        dot.textContent = 'Miễn phí';
        dot.classList.add('ready');
      } else if (k) {
        dot.textContent = 'AI sẵn sàng';
        dot.classList.add('ready');
      } else {
        dot.textContent = 'Thiếu Key';
        dot.classList.add('warn');
      }
    }).catch(() => {});
  }

  function toggleQuickPopup(btnEl) {
    const qp = ensureQuickPopup();
    if (qp.classList.contains('show')) {
      qp.classList.remove('show');
      return;
    }
    quickPopupAnchor = btnEl;
    syncQuickPopupValues(qp);

    const vid = st.videoId || Surface.getVideoId() || '';
    const box = qp.querySelector('#ltv-qp-script');
    const badge = qp.querySelector('#ltv-qp-ai-badge');
    const say = qp.querySelector('#ltv-qp-ai-status');
    if (say) say.textContent = '';
    if (box && vid) {
      customGet(vid).then((raw) => {
        if (document.activeElement !== box) box.value = raw || '';
        if (badge) badge.style.display = raw ? '' : 'none';
      }).catch(() => {});
    }

    qp.classList.add('show');
    Surface.positionQuickPopup(qp, btnEl);
  }

  function ensureButton() {
    const b = Surface.mountControlButton({
      onToggle: toggle,
      onOpenSettings: toggleQuickPopup,
    });
    if (b) updateButton();
  }

  function updateButton() {
    const b = Surface.getActiveButton();
    if (b) {
      const pill = b.querySelector('.ltv-pill');

      b.classList.toggle('on', st.active && !st.loading && !st.audioBlocked);
      b.classList.toggle('loading', st.active && st.loading);
      b.classList.toggle('audio-blocked', st.active && st.audioBlocked);
      b.classList.toggle('is-vi', !!st.isVietnamese && !st.active);
      b.classList.toggle('is-music', !!st.isMusicVideo && !st.active);
      b.classList.toggle('in-music', !!st.inMusicWindow && st.active);

      if (st.active && st.audioBlocked) {
        if (pill) pill.textContent = '🔇 VI';
        b.title = 'Trình duyệt chặn tự phát — bấm vào đây để mở tiếng lồng tiếng';
      } else if (st.isVietnamese && !st.active) {
        if (pill) pill.textContent = 'VI gốc';
        b.title = 'Video gốc là tiếng Việt (Tự bỏ qua — bấm để bật thủ công)';
      } else if (st.isMusicVideo && !st.active) {
        if (pill) pill.textContent = '♪';
        b.title = `Video âm nhạc (${st.musicReason || 'tự nhận diện'}) — bấm để ép lồng tiếng`;
      } else if (st.inMusicWindow && st.active) {
        if (pill) pill.textContent = '♪';
        b.title = 'Đang phát nhạc (tự bỏ qua, giữ nguyên âm gốc 100%)';
      } else {
        if (pill) pill.textContent = 'VI';
        b.title = 'Lồng tiếng Việt (Alt+V) — Chuột phải hoặc bấm cài đặt để tùy chỉnh nhanh';
      }
    }
    if (quickPopupEl && quickPopupEl.classList.contains('show')) {
      syncQuickPopupValues(quickPopupEl);
    }
  }

  function alignShortsOverlay(el, kind) {
    if (!el) return;
    if (Surface.getMode() !== 'shorts') {
      el.style.left = '';
      el.style.top = '';
      el.style.bottom = '';
      el.style.maxWidth = '';
      return;
    }
    const r = Surface.getShortsVideoRect();
    if (!r) return;
    const cx = Math.round(r.left + r.width / 2);
    el.style.left = cx + 'px';
    el.style.maxWidth = Math.max(200, Math.round(r.width - 28)) + 'px';
    if (kind === 'sub') {
      const bottomOffset = Math.max(88, Math.round(window.innerHeight - r.bottom + 104));
      el.style.bottom = bottomOffset + 'px';
    } else if (kind === 'toast') {
      el.style.top = Math.max(70, Math.round(r.top + 56)) + 'px';
    }
  }

  let toastTimer = 0;
  function toast(msg, ms = 2500, clickable = false) {
    const p = Surface.getOverlayContainer();
    if (!p) return;
    const isShorts = Surface.getMode() === 'shorts';
    let el = p.querySelector(':scope > .ltv-toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'ltv-toast';
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (st.audioBlocked) unlockAudioNow();
      });
      p.appendChild(el);
    }
    el.classList.toggle('ltv-shorts', isShorts);
    el.classList.toggle('clickable', !!clickable);
    alignShortsOverlay(el, 'toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    if (ms) toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }
  const status = (msg) => toast(msg, 0);

  function setSub(text) {
    st.currentSubText = text || '';
    const p = Surface.getOverlayContainer();
    if (!p) return;
    const isShorts = Surface.getMode() === 'shorts';
    let el = p.querySelector(':scope > .ltv-sub');
    if (!el) {
      el = document.createElement('div');
      el.className = 'ltv-sub';
      p.appendChild(el);
    }
    el.classList.toggle('ltv-shorts', isShorts);
    alignShortsOverlay(el, 'sub');
    el.textContent = S.showSubs ? st.currentSubText : '';
    el.classList.toggle('show', !!(S.showSubs && st.currentSubText));
  }

  document.addEventListener('keydown', (e) => {
    if (!e.altKey || e.code !== 'KeyV' || e.ctrlKey || e.metaKey) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    toggle();
  }, true);

  async function clearCustomScript(vid) {
    if (!vid) return { ok: false, error: 'Hãy mở một video trước.' };
    await chrome.storage.local.remove([CUSTOM_PREFIX + vid, CACHE_PREFIX + vid]);
    st.cues = []; st.musicRanges = []; st.customActive = false; st.loadToken++;
    AudioTTS.clear(); stop(true);
    return { ok: true };
  }

  async function getOrigText(vid) {
    if (!vid) return { text: '', count: 0 };
    try {
      const o = await chrome.storage.local.get('ltvorig:' + vid);
      const t = (o['ltvorig:' + vid] && o['ltvorig:' + vid].text) || '';
      if (t) return { text: t, count: t.split('\n').length };
    } catch {}
    if (st.cues.length && !st.customActive) {
      return { text: st.cues.map((c) => c.text).join('\n'), count: st.cues.length };
    }
    return { text: '', count: 0 };
  }

  async function setCustomScript(vid, raw) {
    if (!vid) return { ok: false, error: 'Hãy mở một video trước.' };
    const lines = parseCustomScript(raw);
    if (!lines.length) return { ok: false, error: 'Bản dán đang trống.' };
    await chrome.storage.local.set({ [CUSTOM_PREFIX + vid]: { t: Date.now(), raw } });
    await chrome.storage.local.remove(CACHE_PREFIX + vid);
    st.cues = []; st.musicRanges = []; st.loadToken++;
    AudioTTS.clear(); stop(true);
    await start(true);
    return { ok: true, count: lines.length };
  }

  chrome.runtime.onMessage.addListener((m, _s, send) => {
    const currentVid = Surface.getVideoId();
    if (currentVid) st.videoId = currentVid;
    if (m.type === 'toggle') toggle();
    if (m.type === 'retranslate') {
      retranslateCurrentVideo().then((r) => send(r));
      return true;
    }
    if (m.type === 'getPrompt') {
      getOrigText(st.videoId || Surface.getVideoId()).then((r) => send({
        prompt: PROMPT_DICH_HAY,
        orig: r.text,
        count: r.count,
        hasCustom: !!st.customActive,
      }));
      return true;
    }
    if (m.type === 'setCustom') {
      setCustomScript(st.videoId || Surface.getVideoId(), m.raw || '').then((r) => send(r));
      return true;
    }
    if (m.type === 'clearCustom') {
      clearCustomScript(st.videoId || Surface.getVideoId()).then((r) => send(r));
      return true;
    }
    if (m.type === 'toggle' || m.type === 'status') {
      const providerTag = st.customActive ? ' · bản dán'
        : st.translateProvider === 'ai' ? ' · AI API'
        : st.translateProvider === 'google' ? ' · Google Dịch'
        : '';
      send({
        videoId: st.videoId || currentVid,
        mode: Surface.getMode(),
        active: st.active,
        loading: st.loading,
        audioBlocked: st.audioBlocked,
        speaking: st.speaking,
        videoPaused: !!(st.video && st.video.paused),
        isVietnamese: st.isVietnamese,
        isMusicVideo: st.isMusicVideo,
        musicReason: st.musicReason,
        inMusicWindow: st.inMusicWindow,
        musicRangesCount: st.musicRanges.length,
        count: st.cues.length,
        custom: !!st.customActive,
        provider: st.translateProvider,
        voice: currentVoiceName() + providerTag,
      });
    }
  });

  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'sync') return;
    for (const k in ch) S[k] = ch[k].newValue;
    if (ch.voice || ch.pitch !== undefined) AudioTTS.clear();
    if (ch.showSubs !== undefined) setSub(S.showSubs ? st.currentSubText : '');
    updateButton();
  });

  // Khởi động an toàn: chèn script + nút ngay lập tức, nhưng đợi tải xong cài đặt rồi mới auto-start video
  ensureInjected();
  ensureButton();
  setInterval(tick, 100);

  window.addEventListener('DOMContentLoaded', () => {
    ensureInjected();
    ensureButton();
  });
  window.addEventListener('load', () => {
    ensureInjected();
    ensureButton();
  });
  window.addEventListener('yt-navigate-finish', () => {
    ensureInjected();
    ensureButton();
    if (!settingsLoaded) return;
    const vid = Surface.getVideoId();
    if (vid !== st.videoId) onVideoChange(vid);
  });

  chrome.storage.sync.get(DEFAULTS, (v) => {
    if (v) S = { ...DEFAULTS, ...v };
    settingsLoaded = true;
    updateButton();
    tick();
  });
})();
