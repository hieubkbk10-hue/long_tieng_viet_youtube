// Chạy trong trang YouTube (MAIN world):
// - bắt URL phụ đề mà trình phát tự tải (có token "pot" mà YouTube bắt buộc)
// - đọc danh sách phụ đề, thông tin ngôn ngữ & metadata âm nhạc cho cả /watch và /shorts/
// - hỗ trợ kích hoạt captions module cho YouTube Shorts khi không có nút CC tiêu chuẩn
(() => {
  if (window.__ltvInjected) return;
  window.__ltvInjected = true;

  // videoId -> URL phụ đề, ưu tiên URL có token "pot"
  const caps = new Map();
  // videoId -> playerResponse đã fetch qua youtubei (cache ngắn)
  const playerRespCache = new Map();

  const report = (url) => {
    try {
      const u = String(url || '');
      if (!u.includes('/api/timedtext')) return;
      const full = new URL(u, location.href);
      const v = full.searchParams.get('v');
      if (!v || (caps.has(v) && !full.searchParams.has('pot'))) return;
      caps.set(v, full.href);
    } catch {}
  };

  const findCaptured = (v) => {
    try {
      performance.getEntriesByType('resource').forEach((e) => {
        if (e.name.includes('/api/timedtext')) report(e.name);
      });
    } catch {}
    return caps.get(v) || null;
  };

  const origFetch = window.fetch;
  window.fetch = function (input) {
    try { report(typeof input === 'string' ? input : input && input.url); } catch {}
    return origFetch.apply(this, arguments);
  };

  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    report(url);
    return origOpen.apply(this, arguments);
  };

  function isShortsPage() {
    return /^\/shorts\/[a-zA-Z0-9_-]+/.test(location.pathname || '');
  }

  function getActivePlayer() {
    if (isShortsPage()) {
      const activeReel = document.querySelector('ytd-reel-video-renderer[is-active]');
      if (activeReel) {
        const rp = activeReel.querySelector('#shorts-player') ||
          activeReel.querySelector('.html5-video-player');
        if (rp) return rp;
      }
      return document.getElementById('shorts-player') ||
        document.querySelector('ytd-shorts .html5-video-player') ||
        document.querySelector('.html5-video-player');
    }
    return document.getElementById('movie_player') ||
      document.querySelector('ytd-watch-flexy .html5-video-player') ||
      document.querySelector('.html5-video-player');
  }

  function getSyncPlayerResponse(expectedVideoId) {
    const candidates = [];

    const activePlayer = getActivePlayer();
    if (activePlayer && typeof activePlayer.getPlayerResponse === 'function') {
      try {
        const res = activePlayer.getPlayerResponse();
        if (res) candidates.push(res);
      } catch {}
    }

    if (isShortsPage()) {
      try {
        const sp = document.getElementById('shorts-player');
        if (sp && sp !== activePlayer && typeof sp.getPlayerResponse === 'function') {
          const res = sp.getPlayerResponse();
          if (res) candidates.push(res);
        }
      } catch {}

      try {
        const reel = document.querySelector('ytd-reel-video-renderer[is-active]');
        const reelResp = reel && (
          (reel.__data && reel.__data.data && reel.__data.data.playerResponse) ||
          (reel.data && reel.data.playerResponse)
        );
        if (reelResp) candidates.push(reelResp);
      } catch {}
    } else {
      try {
        const mp = document.getElementById('movie_player');
        if (mp && mp !== activePlayer && typeof mp.getPlayerResponse === 'function') {
          const res = mp.getPlayerResponse();
          if (res) candidates.push(res);
        }
      } catch {}
    }

    if (window.ytInitialPlayerResponse) {
      candidates.push(window.ytInitialPlayerResponse);
    }

    if (expectedVideoId) {
      const exact = candidates.find((r) => r && r.videoDetails && r.videoDetails.videoId === expectedVideoId);
      if (exact) return exact;
      if (playerRespCache.has(expectedVideoId)) return playerRespCache.get(expectedVideoId);
      return null;
    }

    return candidates[0] || null;
  }

  async function fetchInnerTubePlayer(videoId) {
    if (!videoId) return null;
    if (playerRespCache.has(videoId)) return playerRespCache.get(videoId);
    try {
      const ytcfg = window.ytcfg;
      const apiKey = ytcfg && typeof ytcfg.get === 'function' ? ytcfg.get('INNERTUBE_API_KEY') : null;
      const context = ytcfg && typeof ytcfg.get === 'function' ? ytcfg.get('INNERTUBE_CONTEXT') : null;
      if (!apiKey || !context) return null;

      const resp = await origFetch.call(window, `/youtubei/v1/player?key=${encodeURIComponent(apiKey)}&prettyPrint=false`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          context,
          videoId,
          contentCheckOk: true,
          racyCheckOk: true,
        }),
      });
      if (!resp.ok) return null;
      const data = await resp.json();
      if (data && data.videoDetails && data.videoDetails.videoId === videoId) {
        if (playerRespCache.size > 20) {
          const firstKey = playerRespCache.keys().next().value;
          if (firstKey) playerRespCache.delete(firstKey);
        }
        playerRespCache.set(videoId, data);
        return data;
      }
    } catch {}
    return null;
  }

  function extractChapters() {
    const chapters = [];
    try {
      const init = window.ytInitialData;
      const markers = init &&
        init.playerOverlays &&
        init.playerOverlays.playerOverlayRenderer &&
        init.playerOverlays.playerOverlayRenderer.decoratedPlayerBarRenderer &&
        init.playerOverlays.playerOverlayRenderer.decoratedPlayerBarRenderer.decoratedPlayerBarRenderer &&
        init.playerOverlays.playerOverlayRenderer.decoratedPlayerBarRenderer.decoratedPlayerBarRenderer.playerBar &&
        init.playerOverlays.playerOverlayRenderer.decoratedPlayerBarRenderer.decoratedPlayerBarRenderer.playerBar.multiMarkersPlayerBarRenderer &&
        init.playerOverlays.playerOverlayRenderer.decoratedPlayerBarRenderer.decoratedPlayerBarRenderer.playerBar.multiMarkersPlayerBarRenderer.markersMap;

      if (Array.isArray(markers)) {
        for (const m of markers) {
          const list = m && m.value && m.value.chapters;
          if (!Array.isArray(list)) continue;
          for (const item of list) {
            const ch = item && item.chapterRenderer;
            if (!ch) continue;
            const title = (ch.title && (ch.title.simpleText || (Array.isArray(ch.title.runs) ? ch.title.runs.map((x) => x.text).join('') : ''))) || '';
            const startMs = Number(ch.timeRangeStartMillis);
            if (!Number.isNaN(startMs)) {
              chapters.push({ start: startMs / 1000, title });
            }
          }
          if (chapters.length) break;
        }
      }
    } catch {}
    return chapters.sort((a, b) => a.start - b.start);
  }

  function buildTracksPayload(r) {
    if (!r) return null;
    const list = (r.captions && r.captions.playerCaptionsTracklistRenderer &&
      r.captions.playerCaptionsTracklistRenderer.captionTracks) || [];

    const micro = (r.microformat && r.microformat.playerMicroformatRenderer) || {};
    const details = r.videoDetails || {};

    const defaultAudioLang = details.defaultAudioLanguage || micro.defaultAudioLanguage || '';
    const category = micro.category || '';
    const musicVideoType = details.musicVideoType ||
      (r.playbackTracking && r.playbackTracking.musicVideoType) || '';

    return {
      videoId: details.videoId || null,
      title: details.title || '',
      author: details.author || '',
      defaultAudioLanguage: defaultAudioLang,
      category,
      musicVideoType,
      keywords: Array.isArray(details.keywords) ? details.keywords.slice(0, 15) : [],
      isShorts: isShortsPage(),
      chapters: isShortsPage() ? [] : extractChapters(),
      tracks: list.map((t) => ({
        baseUrl: t.baseUrl,
        languageCode: t.languageCode || '',
        kind: t.kind || '',
        vssId: t.vssId || '',
        name: (t.name && (t.name.simpleText || (Array.isArray(t.name.runs) ? t.name.runs.map((x) => x.text).join('') : ''))) || '',
      })),
    };
  }

  async function triggerPlayerCaptions(videoId) {
    try {
      const p = getActivePlayer();
      if (!p) return false;
      const before = findCaptured(videoId);
      if (before && before.includes('pot=')) return true;

      if (typeof p.loadModule === 'function') {
        p.loadModule('captions');
      }
      if (typeof p.getOption === 'function' && typeof p.setOption === 'function') {
        let list = null;
        for (let i = 0; i < 10; i++) {
          list = p.getOption('captions', 'tracklist');
          if (Array.isArray(list) && list.length) break;
          await new Promise((r) => setTimeout(r, 150));
        }
        if (Array.isArray(list) && list.length) {
          const current = p.getOption('captions', 'track');
          const pick = list.find((t) => t.kind !== 'asr') || list[0];
          p.setOption('captions', 'track', {});
          await new Promise((r) => setTimeout(r, 120));
          p.setOption('captions', 'track', pick);
          for (let k = 0; k < 8; k++) {
            await new Promise((r) => setTimeout(r, 150));
            const cap = findCaptured(videoId);
            if (cap && cap.includes('pot=')) break;
          }
          if (!current || !current.languageCode) {
            setTimeout(() => {
              try { p.setOption('captions', 'track', {}); } catch {}
            }, 900);
          }
          return true;
        }
      }
      if (typeof p.toggleSubtitles === 'function') {
        p.toggleSubtitles();
        setTimeout(() => {
          try { p.toggleSubtitles(); } catch {}
        }, 1200);
        return true;
      }
    } catch {}
    return false;
  }

  window.addEventListener('message', async (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'ltv-content') return;

    if (e.data.type === 'ping') {
      window.postMessage({ source: 'ltv-page', type: 'pong', id: e.data.id }, '*');
      return;
    }

    if (e.data.type === 'getCaptured') {
      window.postMessage({ source: 'ltv-page', type: 'captured', id: e.data.id, payload: findCaptured(e.data.videoId) }, '*');
      return;
    }

    if (e.data.type === 'triggerCaptions') {
      const triggered = await triggerPlayerCaptions(e.data.videoId);
      window.postMessage({ source: 'ltv-page', type: 'triggered', id: e.data.id, payload: triggered }, '*');
      return;
    }

    if (e.data.type === 'getTracks') {
      let payload = null;
      try {
        const expectedId = e.data.videoId || null;
        let r = getSyncPlayerResponse(expectedId);
        if (!r && expectedId) {
          r = await fetchInnerTubePlayer(expectedId);
        }
        payload = buildTracksPayload(r);
      } catch {}
      window.postMessage({ source: 'ltv-page', type: 'tracks', id: e.data.id, payload }, '*');
    }
  });
})();
