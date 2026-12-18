/**
 * Executed on-demand inside the active tab's MAIN world via chrome.scripting.executeScript.
 * Reads live scroll cache (from live-hook.js), React Fiber, player metadata & DOM videos.
 * Never automates login or solves/bypasses CAPTCHA or verification challenges.
 */
(() => {
  const href = location.href;
  const host = location.hostname.toLowerCase();

  function getMeta(selector) {
    const el = document.querySelector(selector);
    return el ? (el.getAttribute('content') || '').trim() : '';
  }

  function detectVerificationChallenge() {
    const captchaEl = document.querySelector(
      '#captcha, [id*="captcha"], .g-recaptcha, iframe[src*="recaptcha"], iframe[src*="turnstile"], iframe[src*="hcaptcha"], #tiktok-verify-ele, .captcha_verify_container'
    );
    const hasVisibleCaptcha = Boolean(
      captchaEl && captchaEl.offsetWidth > 20 && captchaEl.offsetHeight > 20
    );
    const checkpointPath = /\/checkpoint\/|\/login\/device-based\/|\/verify/i.test(location.pathname);
    return hasVisibleCaptcha || checkpointPath;
  }

  function collectDomVideos() {
    const out = [];
    const seen = new Set();
    const videos = Array.from(document.querySelectorAll('video'));
    for (const v of videos) {
      const candidates = [v.currentSrc, v.src, ...Array.from(v.querySelectorAll('source')).map((s) => s.src)];
      for (const src of candidates) {
        if (!src || seen.has(src)) continue;
        if (src.startsWith('http://') || src.startsWith('https://')) {
          seen.add(src);
          out.push({
            url: src,
            width: v.videoWidth || 0,
            height: v.videoHeight || 0,
            duration: Number.isFinite(v.duration) ? v.duration : 0,
            poster: v.poster || '',
          });
        }
      }
    }
    return out;
  }

  const metaHints = {
    pageUrl: href,
    title:
      getMeta('meta[property="og:title"]') ||
      getMeta('meta[name="title"]') ||
      document.title ||
      '',
    thumbnail: getMeta('meta[property="og:image"]'),
    author: getMeta('meta[name="author"]'),
    duration: 0,
  };

  const domVideos = collectDomVideos();
  if (domVideos[0]?.duration) {
    metaHints.duration = Math.round(domVideos[0].duration);
  }
  if (!metaHints.thumbnail && domVideos[0]?.poster) {
    metaHints.thumbnail = domVideos[0].poster;
  }

  // Pull live scroll-captured + React Fiber + viewport-ranked videos if hook is present
  let liveSnapshot = null;
  if (typeof window.__STREAMVAULT_GET_SNAPSHOT__ === 'function') {
    try {
      liveSnapshot = window.__STREAMVAULT_GET_SNAPSHOT__();
    } catch {}
  }

  const result = {
    href,
    host,
    userAgent: navigator.userAgent,
    metaHints,
    domVideos,
    liveSnapshot,
    verificationChallenge: detectVerificationChallenge(),
    youtube: null,
    bilibili: null,
    facebookRaw: null,
    tiktok: null,
  };

  // 1. YouTube
  if (host.includes('youtube.com') || host.includes('youtu.be')) {
    let playerResponse = null;
    try {
      const moviePlayer = document.getElementById('movie_player');
      if (moviePlayer && typeof moviePlayer.getPlayerResponse === 'function') {
        playerResponse = moviePlayer.getPlayerResponse();
      }
    } catch {}
    if (!playerResponse && window.ytInitialPlayerResponse) {
      playerResponse = window.ytInitialPlayerResponse;
    }
    if (playerResponse) {
      result.youtube = {
        videoDetails: playerResponse.videoDetails || null,
        playabilityStatus: playerResponse.playabilityStatus || null,
        streamingData: playerResponse.streamingData || null,
      };
    }
    const ytTitle = document.querySelector('h1.ytd-watch-metadata yt-formatted-string, h1.title');
    if (ytTitle?.textContent?.trim()) {
      result.metaHints.title = ytTitle.textContent.trim();
    }
  }

  // 2. Bilibili
  if (host.includes('bilibili.com')) {
    let playinfo = window.__playinfo__ || null;
    let initialState = window.__INITIAL_STATE__ || null;

    if (!playinfo) {
      for (const s of document.querySelectorAll('script')) {
        const txt = s.textContent || '';
        const idx = txt.indexOf('window.__playinfo__=');
        if (idx !== -1) {
          try {
            playinfo = JSON.parse(txt.slice(idx + 'window.__playinfo__='.length).trim().replace(/;$/, ''));
            break;
          } catch {}
        }
      }
    }

    result.bilibili = {
      playinfo: playinfo ? { data: playinfo.data || playinfo.result || null } : null,
      initialState: initialState
        ? {
            videoData: initialState.videoData
              ? {
                  title: initialState.videoData.title,
                  pic: initialState.videoData.pic,
                  duration: initialState.videoData.duration,
                  owner: initialState.videoData.owner ? { name: initialState.videoData.owner.name } : null,
                }
              : null,
          }
        : null,
    };
  }

  // 3. Facebook (preserve <script type="application/json"> tags intact so JSON-tree parser NEVER mixes adjacent videos!)
  if (host.includes('facebook.com') || host.includes('fb.watch') || host.includes('fb.com')) {
    const chunks = [];
    let totalLen = 0;
    const MAX_LEN = 2_400_000;

    for (const s of document.querySelectorAll('script[type="application/json"]')) {
      const txt = s.textContent || '';
      if (
        txt.includes('browser_native_') ||
        txt.includes('playable_url') ||
        txt.includes('progressive_url') ||
        txt.includes('dash_manifest') ||
        txt.includes('manifest_xml') ||
        txt.includes('BaseURL')
      ) {
        const wrapped = `<script type="application/json">${txt}</script>`;
        if (totalLen + wrapped.length <= MAX_LEN) {
          chunks.push(wrapped);
          totalLen += wrapped.length;
        }
      }
    }
    result.facebookRaw = chunks.join('\n');

    // Also pull all fbcdn.net video/audio network fetches recorded by browser Performance API
    try {
      const perfEntries = performance.getEntriesByType('resource') || [];
      const fbUrls = [];
      for (let i = perfEntries.length - 1; i >= 0 && fbUrls.length < 120; i--) {
        const name = perfEntries[i]?.name || '';
        if (
          name.includes('fbcdn.net') &&
          (name.includes('efg=') || /\.mp4(\?|$)|\/t42\.|\/t39\./i.test(name)) &&
          !/\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(name)
        ) {
          fbUrls.push({
            url: name,
            timestamp: Math.round(performance.timeOrigin + (perfEntries[i].startTime || 0)),
          });
        }
      }
      result.perfFbUrls = fbUrls;
    } catch {
      result.perfFbUrls = [];
    }
  }

  // 4. TikTok
  if (host.includes('tiktok.com')) {
    let universalData = null;
    let sigiState = null;
    try {
      const uEl = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
      if (uEl?.textContent) universalData = JSON.parse(uEl.textContent);
    } catch {}
    try {
      const sEl = document.getElementById('SIGI_STATE');
      if (sEl?.textContent) sigiState = JSON.parse(sEl.textContent);
    } catch {}

    result.tiktok = { universalData, sigiState };
  }

  return result;
})();
