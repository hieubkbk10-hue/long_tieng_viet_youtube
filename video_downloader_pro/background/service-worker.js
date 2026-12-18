import {
  detectPlatformFromUrl,
  PLATFORMS,
  sanitizeDownloadFilename,
} from '../lib/constants.js';
import {
  cancelEngineTask,
  checkEngineHealth,
  clearEngineTasks,
  fetchPageViaEngine,
  listEngineTasks,
  openEngineTaskFile,
  startEngineDownload,
} from '../lib/engine-client.js';
import { parseBilibiliData } from '../lib/parsers/bilibili-parser.js';
import {
  buildTracksFromFbObject,
  cleanFbTitle,
  decodeFbEfg,
  extractFbVideoIdFromUrl,
  groupSniffedFbStreams,
  parseFacebookMultiVideos,
  parseFacebookSource,
  stripFbByteRange,
} from '../lib/parsers/facebook-parser.js';
import { parseTikTokData } from '../lib/parsers/tiktok-parser.js';
import { parseYouTubePlayerResponse } from '../lib/parsers/youtube-parser.js';

// In-memory passive media stream sniffer per tab
const tabMediaMap = new Map();
// Cache exact-ID Facebook Reel/Video page fetches to avoid repeat network calls (max 30)
const fbExactIdCache = new Map();
const MAX_SNIFFED_PER_TAB = 160;

function isMediaUrl(url, contentType = '') {
  const u = String(url || '').toLowerCase();
  const ct = String(contentType || '').toLowerCase();
  if (u.startsWith('http://127.0.0.1') || u.startsWith('chrome-extension://')) return false;
  if (ct.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|svg|css|js)(\?|$)/i.test(u)) return false;

  if (ct.startsWith('video/') || ct.startsWith('audio/')) return true;
  if (/\.mp4(\?|$)|\.webm(\?|$)|\.m4s(\?|$)|\.m3u8(\?|$)/.test(u)) return true;
  if (u.includes('fbcdn.net') && (u.includes('.mp4') || u.includes('efg=') || /\/t42\.|\/t39\./.test(u))) return true;
  if ((u.includes('tiktokcdn') || u.includes('tiktokv.com')) && (u.includes('video') || ct.includes('video'))) return true;
  if (u.includes('bilivideo.com') && u.includes('.m4s')) return true;
  return false;
}

function parseTotalBytesFromHeaders(headers = []) {
  const cr = headers.find((h) => h.name.toLowerCase() === 'content-range')?.value || '';
  const m = cr.match(/\/(\d+)$/);
  if (m) return Number(m[1]);
  const cl = Number(headers.find((h) => h.name.toLowerCase() === 'content-length')?.value || 0);
  return cl;
}

function updateTabBadge(tabId, count) {
  if (tabId < 0) return;
  const text = count > 0 ? String(count > 99 ? '99+' : count) : '';
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  if (count > 0) {
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#2563EB' }).catch(() => {});
  }
}

function recordSniffedMedia(tabId, entry) {
  if (tabId < 0) return;
  let list = tabMediaMap.get(tabId);
  if (!list) {
    list = [];
    tabMediaMap.set(tabId, list);
  }

  const normalizedUrl = entry.url.includes('fbcdn.net') ? stripFbByteRange(entry.url) : entry.url;
  const key = normalizedUrl.split('?')[0];
  const existingIdx = list.findIndex((item) => item.key === key);

  if (existingIdx !== -1) {
    const prev = list[existingIdx];
    list[existingIdx] = {
      ...prev,
      ...entry,
      url: normalizedUrl,
      key,
      totalBytes: Math.max(prev.totalBytes || 0, entry.totalBytes || 0),
      sizeBytes: Math.max(prev.sizeBytes || 0, entry.sizeBytes || 0),
    };
  } else {
    list.unshift({
      ...entry,
      url: normalizedUrl,
      key,
    });
    if (list.length > MAX_SNIFFED_PER_TAB) {
      list.length = MAX_SNIFFED_PER_TAB;
    }
  }

  if (normalizedUrl.includes('fbcdn.net')) {
    const fbGrouped = groupSniffedFbStreams(list);
    if (fbGrouped.length > 0) {
      updateTabBadge(tabId, fbGrouped.length);
    }
  }
}

chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    if (details.tabId < 0) return;
    if (!isMediaUrl(details.url)) return;
    const refHdr = (details.requestHeaders || []).find(
      (h) => h.name.toLowerCase() === 'referer'
    );
    recordSniffedMedia(details.tabId, {
      url: details.url,
      referer: refHdr?.value || '',
      timestamp: Date.now(),
    });
  },
  { urls: ['http://*/*', 'https://*/*'] },
  ['requestHeaders', 'extraHeaders']
);

chrome.webRequest.onResponseStarted.addListener(
  (details) => {
    if (details.tabId < 0 || details.statusCode >= 400) return;
    const headers = details.responseHeaders || [];
    const ct = headers.find((h) => h.name.toLowerCase() === 'content-type')?.value || '';
    const totalBytes = parseTotalBytesFromHeaders(headers);

    if (!isMediaUrl(details.url, ct)) return;
    if (!details.url.includes('fbcdn.net') && totalBytes > 0 && totalBytes < 32768 && !details.url.includes('.m3u8')) {
      return;
    }

    recordSniffedMedia(details.tabId, {
      url: details.url,
      contentType: ct,
      totalBytes,
      sizeBytes: totalBytes,
      timestamp: Date.now(),
    });
  },
  { urls: ['http://*/*', 'https://*/*'] },
  ['responseHeaders']
);

chrome.tabs.onRemoved.addListener((tabId) => {
  tabMediaMap.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url && !changeInfo.url.includes('facebook.com')) {
    tabMediaMap.delete(tabId);
    updateTabBadge(tabId, 0);
  }
});

async function getCookieHeaderForLocalEngine(url) {
  try {
    const cookies = await chrome.cookies.getAll({ url });
    if (!Array.isArray(cookies) || cookies.length === 0) return '';
    return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  } catch {
    return '';
  }
}

/**
 * Enforces the ironclad audio rule across ALL platforms:
 * Only allow (1) Video + Audio (`hasAudio: true`), OR (2) Audio-only (`isAudioOnly: true`).
 * Strictly drops any silent video-only track!
 */
function enforceAudioOnlyAllowed(tracks = []) {
  return tracks.filter((t) => {
    if (!t) return false;
    if (t.isAudioOnly) return true;
    if (!t.hasAudio) return false;
    // A DASH video track MUST have either audioUrl (for FFmpeg mux) or viaYtdlp (bv+ba)
    if (t.isDash && !t.audioUrl && !t.viaYtdlp) return false;
    return true;
  });
}

function mergeSniffedTracks(tabId, platform, tracks, pageUrl) {
  const sniffed = tabMediaMap.get(tabId) || [];
  const seen = new Set(tracks.map((t) => t.videoUrl).filter(Boolean));
  const merged = [...tracks];

  for (const item of sniffed) {
    if (!item.url || seen.has(item.url)) continue;
    if ((platform === 'youtube' || platform === 'bilibili' || platform === 'facebook') && tracks.length > 0) continue;
    if (item.url.includes('bytestart=') || item.url.includes('range=')) continue;

    seen.add(item.url);
    const isAudio = String(item.contentType || '').startsWith('audio/');
    const ext = item.url.includes('.webm')
      ? 'webm'
      : item.url.includes('.m3u8')
        ? 'mp4'
        : isAudio
          ? 'm4a'
          : 'mp4';

    merged.push({
      id: `sniff_${merged.length}`,
      quality: isAudio ? 'Chỉ âm thanh (Bắt trực tiếp)' : 'Video + Tiếng (Bắt trực tiếp)',
      height: isAudio ? 0 : 720,
      ext,
      codec: isAudio ? 'Luồng âm thanh mạng' : 'MP4 · Có sẵn âm thanh',
      videoUrl: item.url,
      audioUrl: null,
      pageUrl,
      isDash: false,
      hasAudio: true,
      isAudioOnly: isAudio,
      sizeBytes: item.totalBytes || item.sizeBytes || 0,
      badge: isAudio ? 'AUDIO' : 'MP4',
      referer: item.referer || PLATFORMS[platform]?.referer || pageUrl,
    });
  }

  return enforceAudioOnlyAllowed(merged);
}

async function fetchFbPrivateByUrl(rawUrl, userAgent = '') {
  const url = String(rawUrl || '').trim();
  if (!/^https?:\/\/([^/]+\.)?(facebook\.com|fb\.watch|fb\.com)\//i.test(url)) {
    throw new Error('Hãy nhập đúng đường dẫn Facebook (facebook.com hoặc fb.watch).');
  }

  const cookieHeader = await getCookieHeaderForLocalEngine('https://www.facebook.com/');
  const engine = await checkEngineHealth();
  let html = '';
  let finalUrl = url;
  let fetchedVia = 'browser';

  if (engine.online) {
    try {
      const data = await fetchPageViaEngine({
        url,
        cookie: cookieHeader,
        userAgent,
      });
      if (data?.html) {
        html = data.html;
        finalUrl = data.final_url || url;
        fetchedVia = 'rust';
      }
    } catch {
      // Fallback transparently to browser session fetch
    }
  }

  if (!html) {
    const resp = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    finalUrl = resp.url || url;
    html = await resp.text();
    fetchedVia = 'browser';
  }

  const parsed = parseFacebookSource(html, { pageUrl: finalUrl });
  parsed.tracks = enforceAudioOnlyAllowed(parsed.tracks || []);
  parsed.videos = (parsed.videos || [])
    .map((v) => ({ ...v, tracks: enforceAudioOnlyAllowed(v.tracks || []) }))
    .filter((v) => v.tracks.length > 0);

  const redirectedToLogin =
    /\/login\.php|\/checkpoint\//i.test(finalUrl) && parsed.tracks.length === 0;

  return {
    ok: true,
    ...parsed,
    pageUrl: finalUrl,
    fetchedVia,
    verificationRequired: Boolean(parsed.verificationRequired || redirectedToLogin),
  };
}

/**
 * Builds 100% accurate, un-contaminated Facebook video list:
 *  - NEVER stamps active Reel ID onto preloaded background webRequest streams!
 *  - NEVER overwrites a different video's title/thumbnail onto an unrelated network stream!
 *  - When on `/reel/<ID>` or `/videos/<ID>` or `/watch/?v=<ID>`, verifies an EXACT `videoId === urlVideoId`
 *    match exists (auto-fetching that exact URL once if not yet in JSON cache) so you ALWAYS download
 *    the EXACT clip you are watching — NEVER the preloaded next clip!
 */
async function buildUnifiedFacebookVideos(tabId, bridgeData, metaHints, userAgent) {
  const byKey = new Map();
  const urlVideoId = extractFbVideoIdFromUrl(metaHints.pageUrl || '');
  const isGenericTitle = (t) => !t || /^Video Facebook #\d+/i.test(t) || /^facebook$/i.test(t);

  function mergeVideo(v) {
    if (!v || !Array.isArray(v.tracks)) return;
    const cleanTracks = enforceAudioOnlyAllowed(v.tracks);
    if (cleanTracks.length === 0) return;

    const efgId = v.assetId || decodeFbEfg(cleanTracks[0]?.videoUrl || '')?.assetId || '';
    const primaryPath = (cleanTracks[0]?.videoUrl || '').split('?')[0];
    const strongVidId = v.videoId && /^\d{8,22}$/.test(String(v.videoId)) ? String(v.videoId) : '';
    const key = strongVidId || efgId || primaryPath;
    if (!key) return;

    // Also check if an existing entry shares the same efgAssetId or videoId so we merge cleanly
    let existing = byKey.get(key);
    if (!existing && efgId) {
      for (const item of byKey.values()) {
        if ((item.assetId && item.assetId === efgId) || (strongVidId && item.videoId === strongVidId)) {
          existing = item;
          break;
        }
      }
    }

    if (!existing) {
      byKey.set(key, {
        ...v,
        videoId: strongVidId || v.videoId || efgId || key,
        assetId: efgId || v.assetId || '',
        tracks: cleanTracks,
      });
      return;
    }

    if (isGenericTitle(existing.title) && !isGenericTitle(v.title)) existing.title = v.title;
    if (!existing.author && v.author) existing.author = v.author;
    if (!existing.thumbnail && v.thumbnail) existing.thumbnail = v.thumbnail;
    if (!existing.duration && v.duration) existing.duration = v.duration;
    if (strongVidId && !/^\d{8,22}$/.test(String(existing.videoId))) existing.videoId = strongVidId;
    if (efgId && !existing.assetId) existing.assetId = efgId;
    if (v.isPlaying) existing.isPlaying = true;
    if (v.isVisible) existing.isVisible = true;
    existing.capturedAt = Math.max(existing.capturedAt || 0, v.capturedAt || 0);

    const seenTrackPaths = new Set(existing.tracks.map((t) => (t.videoUrl || '').split('?')[0]));
    for (const t of cleanTracks) {
      const p = (t.videoUrl || '').split('?')[0];
      if (!p || seenTrackPaths.has(p)) continue;
      seenTrackPaths.add(p);
      existing.tracks.push(t);
    }
    existing.tracks.sort((a, b) => {
      if (Boolean(a.isAudioOnly) !== Boolean(b.isAudioOnly)) return a.isAudioOnly ? 1 : -1;
      if (b.height !== a.height) return b.height - a.height;
      return Number(a.isDash) - Number(b.isDash);
    });
  }

  // Layer 1: Exact JSON-tree GraphQL & React Fiber cache from live-hook.js
  const cached = Array.isArray(bridgeData?.liveSnapshot?.cachedVideos)
    ? bridgeData.liveSnapshot.cachedVideos
    : [];
  for (let i = 0; i < cached.length; i++) {
    const rec = cached[i];
    if (rec.platform && rec.platform !== 'facebook') continue;
    const tracks = buildTracksFromFbObject(rec, `live_fb_${i}`);
    if (tracks.length === 0) continue;
    mergeVideo({
      videoId: rec.videoId || `fb_live_${i}`,
      platform: 'facebook',
      title: cleanFbTitle(rec.title) || (rec.author ? `Video của ${rec.author}` : ''),
      author: rec.author || '',
      thumbnail: rec.thumbnail || '',
      duration: Number(rec.duration || 0),
      isVisible: Boolean(rec.isVisible),
      isPlaying: Boolean(rec.isPlaying),
      capturedAt: rec.capturedAt || Date.now(),
      source: 'json',
      tracks,
    });
  }

  // Layer 2: Inline `<script type="application/json">` JSON-tree parser
  if (bridgeData?.facebookRaw) {
    const multi = parseFacebookMultiVideos(bridgeData.facebookRaw, metaHints);
    for (const sv of multi.videos) {
      mergeVideo(sv);
    }
  }

  // Layer 3 (EXACT REEL/VIDEO URL GUARANTEE):
  // If user is on `/reel/<ID>`, `/videos/<ID>`, or `/watch/?v=<ID>` and we don't yet have
  // an exact JSON match for `urlVideoId` (or it lacks a built-in-audio progressive track),
  // fetch that exact page URL once using the user's logged-in session!
  if (urlVideoId) {
    const existingExact = Array.from(byKey.values()).find(
      (v) => v.videoId === urlVideoId || v.assetId === urlVideoId
    );
    const hasProgressive = existingExact?.tracks?.some((t) => !t.isDash && !t.isAudioOnly && t.hasAudio);

    if (!existingExact || !hasProgressive) {
      let exactRes = fbExactIdCache.get(urlVideoId);
      if (!exactRes) {
        try {
          exactRes = await fetchFbPrivateByUrl(metaHints.pageUrl, userAgent);
          if (exactRes?.ok && exactRes.videos?.length > 0) {
            fbExactIdCache.set(urlVideoId, exactRes);
            if (fbExactIdCache.size > 30) {
              const oldest = fbExactIdCache.keys().next().value;
              fbExactIdCache.delete(oldest);
            }
          }
        } catch {
          exactRes = null;
        }
      }
      if (exactRes?.ok && Array.isArray(exactRes.videos)) {
        // ONLY merge the video(s) matching urlVideoId (or first if single-video page) to avoid pulling unrelated suggested reels
        const matched = exactRes.videos.filter(
          (v) => v.videoId === urlVideoId || v.assetId === urlVideoId
        );
        const toMerge = matched.length > 0 ? matched : exactRes.videos.slice(0, 1);
        for (const v of toMerge) {
          mergeVideo({
            ...v,
            videoId: urlVideoId,
            matchesCurrentUrl: true,
            isPlaying: true,
            isVisible: true,
          });
        }
      }
    }
  }

  // Layer 4: Real-time webRequest + Performance API streams (ONLY as supplement for Feed when not already matched by JSON!)
  // Strictly NEVER mis-attributed to urlVideoId!
  const rawNetEntries = [
    ...(tabMediaMap.get(tabId) || []),
    ...(Array.isArray(bridgeData?.perfFbUrls) ? bridgeData.perfFbUrls : []),
  ];
  const networkVideos = groupSniffedFbStreams(rawNetEntries);
  for (const nv of networkVideos) {
    mergeVideo(nv);
  }

  // Enrich ONLY on STRICT ID match with mounted DOM `<video>` cards (zero guessing/cross-bleed!)
  const mounted = Array.isArray(bridgeData?.liveSnapshot?.mountedVideos)
    ? [...bridgeData.liveSnapshot.mountedVideos].sort((a, b) => {
        if (a.isPlaying !== b.isPlaying) return a.isPlaying ? -1 : 1;
        if (a.isVisible !== b.isVisible) return a.isVisible ? -1 : 1;
        return (a.centerDist || 99999) - (b.centerDist || 99999);
      })
    : [];

  const allVideos = Array.from(byKey.values());
  const usedMounted = new Set();

  for (const v of allVideos) {
    const isExactUrlMatch = Boolean(
      urlVideoId && (v.videoId === urlVideoId || v.assetId === urlVideoId || v.matchesCurrentUrl)
    );
    if (isExactUrlMatch) {
      v.matchesCurrentUrl = true;
    }

    const match = mounted.find(
      (mv, idx) =>
        !usedMounted.has(idx) &&
        ((mv.videoId && (mv.videoId === v.videoId || mv.videoId === v.assetId)) ||
          (isExactUrlMatch && (mv.isPlaying || mv.isVisible)))
    );

    if (match) {
      usedMounted.add(mounted.indexOf(match));
      if (match.isPlaying || isExactUrlMatch) v.isPlaying = true;
      if (match.isVisible || isExactUrlMatch) v.isVisible = true;
      v.centerDist = match.centerDist ?? 0;
      if (isGenericTitle(v.title) && match.domTitle) v.title = match.domTitle;
      if (!v.author && match.domAuthor) v.author = match.domAuthor;
      if (!v.thumbnail && match.domThumb) v.thumbnail = match.domThumb;
      if (!v.duration && match.duration) v.duration = match.duration;
    }
  }

  // Final sort: Exact current Reel/Video URL -> Playing -> Visible closest to center -> JSON-verified -> Most recently captured
  allVideos.sort((a, b) => {
    if (Boolean(a.matchesCurrentUrl) !== Boolean(b.matchesCurrentUrl)) {
      return a.matchesCurrentUrl ? -1 : 1;
    }
    if (Boolean(a.isPlaying) !== Boolean(b.isPlaying)) return a.isPlaying ? -1 : 1;
    if (Boolean(a.isVisible) !== Boolean(b.isVisible)) return a.isVisible ? -1 : 1;
    if (a.isVisible && b.isVisible && (a.centerDist ?? 99999) !== (b.centerDist ?? 99999)) {
      return (a.centerDist ?? 99999) - (b.centerDist ?? 99999);
    }
    return (b.capturedAt || 0) - (a.capturedAt || 0);
  });

  allVideos.forEach((v, idx) => {
    if (isGenericTitle(v.title)) {
      v.title = v.author ? `Video của ${v.author}` : `Video Facebook #${idx + 1}`;
    }
  });

  return allVideos;
}

function buildLiveTikTokVideos(liveSnapshot, metaHints) {
  const videos = [];
  const seenIds = new Set();
  const cached = Array.isArray(liveSnapshot?.cachedVideos) ? liveSnapshot.cachedVideos : [];

  for (let i = 0; i < cached.length; i++) {
    const rec = cached[i];
    if (rec.platform && rec.platform !== 'tiktok') continue;
    if (!Array.isArray(rec.directUrls) || rec.directUrls.length === 0) continue;

    const seenU = new Set();
    const tracks = rec.directUrls
      .filter((d) => d?.url && !seenU.has(d.url) && seenU.add(d.url))
      .sort((a, b) => (b.height || 0) - (a.height || 0))
      .map((d, idx) => ({
        id: `live_tt_${i}_${idx}`,
        quality: d.height >= 1080 ? '1080p HD' : d.height >= 720 ? '720p HD' : `${d.height || 540}p`,
        height: d.height || 720,
        ext: 'mp4',
        codec: d.codec || 'MP4 · Có sẵn âm thanh',
        videoUrl: d.url,
        audioUrl: null,
        pageUrl: metaHints.pageUrl || '',
        isDash: false,
        hasAudio: true,
        isAudioOnly: false,
        sizeBytes: d.sizeBytes || 0,
        badge: d.height >= 1080 ? 'FHD' : 'HD',
        referer: 'https://www.tiktok.com/',
      }));

    if (tracks.length === 0) continue;
    const dedupeKey = rec.videoId || tracks[0].videoUrl.split('?')[0];
    if (seenIds.has(dedupeKey)) continue;
    seenIds.add(dedupeKey);

    videos.push({
      videoId: rec.videoId || `tt_${i}`,
      platform: 'tiktok',
      title: rec.title || `Video TikTok #${videos.length + 1}`,
      author: rec.author || '',
      thumbnail: rec.thumbnail || '',
      duration: Number(rec.duration || 0),
      isVisible: Boolean(rec.isVisible),
      isPlaying: Boolean(rec.isPlaying),
      capturedAt: rec.capturedAt || Date.now(),
      tracks,
    });
  }

  return videos;
}

async function scanActiveTab(tabId) {
  const tab = await chrome.tabs.get(tabId);
  const pageUrl = tab?.url || '';

  if (!/^https?:\/\//i.test(pageUrl)) {
    return {
      ok: true,
      unsupported: true,
      platform: 'generic',
      title: tab?.title || '',
      pageUrl,
      tracks: [],
      videos: [],
    };
  }

  const platform = detectPlatformFromUrl(pageUrl);
  let bridgeData = null;

  try {
    if (platform === 'facebook' || platform === 'tiktok') {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content/live-hook.js'],
        world: 'MAIN',
      });
    }
    const injected = await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content/page-bridge.js'],
      world: 'MAIN',
    });
    bridgeData = injected?.[0]?.result || null;
  } catch (err) {
    return {
      ok: false,
      error: `Không thể đọc trang này (${err.message}). Hãy tải lại tab rồi thử lại.`,
    };
  }

  if (!bridgeData) {
    return { ok: false, error: 'Không nhận được dữ liệu từ trang đang mở.' };
  }

  const metaHints = {
    ...(bridgeData.metaHints || {}),
    pageUrl,
  };

  let parsed = {
    platform,
    title: metaHints.title || tab.title || 'Video',
    author: metaHints.author || '',
    thumbnail: metaHints.thumbnail || '',
    duration: metaHints.duration || 0,
    verificationRequired: Boolean(bridgeData.verificationChallenge),
    tracks: [],
    videos: [],
  };

  if (platform === 'youtube') {
    parsed = parseYouTubePlayerResponse(bridgeData.youtube, pageUrl, metaHints);
    parsed.tracks = enforceAudioOnlyAllowed(parsed.tracks || []);
  } else if (platform === 'bilibili') {
    parsed = parseBilibiliData(
      bridgeData.bilibili?.playinfo,
      bridgeData.bilibili?.initialState,
      metaHints
    );
    parsed.tracks = enforceAudioOnlyAllowed(parsed.tracks || []);
  } else if (platform === 'facebook') {
    const videos = await buildUnifiedFacebookVideos(
      tabId,
      bridgeData,
      metaHints,
      bridgeData.userAgent || ''
    );
    const primary = videos[0] || null;
    parsed = {
      platform: 'facebook',
      title: primary?.title || cleanFbTitle(metaHints.title) || 'Video Facebook',
      author: primary?.author || '',
      thumbnail: primary?.thumbnail || '',
      duration: primary?.duration || 0,
      verificationRequired: Boolean(bridgeData.verificationChallenge),
      tracks: primary?.tracks || [],
      videos,
    };
  } else if (platform === 'tiktok') {
    const liveVideos = buildLiveTikTokVideos(bridgeData.liveSnapshot, metaHints);
    const single = parseTikTokData(
      bridgeData.tiktok?.universalData,
      bridgeData.tiktok?.sigiState,
      bridgeData.domVideos,
      pageUrl,
      metaHints
    );
    const videos = [...liveVideos];
    if (single.tracks.length > 0) {
      const firstUrl = single.tracks[0].videoUrl;
      if (!videos.some((v) => v.tracks.some((t) => t.videoUrl === firstUrl))) {
        videos.unshift({
          videoId: 'tt_current',
          platform: 'tiktok',
          title: single.title,
          author: single.author,
          thumbnail: single.thumbnail,
          duration: single.duration,
          isVisible: true,
          isPlaying: true,
          tracks: enforceAudioOnlyAllowed(single.tracks),
        });
      }
    }
    const primary = videos[0] || single;
    parsed = {
      platform: 'tiktok',
      title: primary.title || 'Video TikTok',
      author: primary.author || '',
      thumbnail: primary.thumbnail || '',
      duration: primary.duration || 0,
      verificationRequired: Boolean(bridgeData.verificationChallenge),
      tracks: enforceAudioOnlyAllowed(primary.tracks || []),
      videos,
    };
  }

  if (bridgeData.verificationChallenge) {
    parsed.verificationRequired = true;
  }

  if ((!parsed.tracks || parsed.tracks.length === 0) && Array.isArray(bridgeData.domVideos)) {
    const seen = new Set();
    const domTracks = [];
    for (const dv of bridgeData.domVideos) {
      if (!dv.url || seen.has(dv.url)) continue;
      seen.add(dv.url);
      domTracks.push({
        id: `dom_${domTracks.length}`,
        quality: dv.height ? `${dv.height}p · Video + Tiếng` : 'Video + Tiếng',
        height: dv.height || 720,
        ext: dv.url.includes('.webm') ? 'webm' : 'mp4',
        codec: 'HTML5 Video · Có sẵn âm thanh',
        videoUrl: dv.url,
        audioUrl: null,
        pageUrl,
        isDash: false,
        hasAudio: true,
        isAudioOnly: false,
        sizeBytes: 0,
        badge: 'MP4',
        referer: PLATFORMS[platform]?.referer || pageUrl,
      });
    }
    parsed.tracks = domTracks;
  }

  parsed.tracks = mergeSniffedTracks(tabId, platform, parsed.tracks || [], pageUrl);

  if (!Array.isArray(parsed.videos) || parsed.videos.length === 0) {
    if (parsed.tracks.length > 0) {
      parsed.videos = [
        {
          videoId: 'primary_0',
          platform: parsed.platform,
          title: parsed.title,
          author: parsed.author,
          thumbnail: parsed.thumbnail,
          duration: parsed.duration,
          isVisible: true,
          isPlaying: false,
          tracks: parsed.tracks,
        },
      ];
    } else {
      parsed.videos = [];
    }
  }

  updateTabBadge(tabId, parsed.videos.length);

  parsed.pageUrl = pageUrl;
  parsed.userAgent = bridgeData.userAgent || '';

  return { ok: true, ...parsed };
}

async function handleDownloadTrack(payload) {
  const { track, title, platform, pageUrl, userAgent, preferRust = true, attachSessionCookie = true } = payload;
  if (!track) throw new Error('Thiếu thông tin luồng video');

  // HARD GUARD: NEVER allow downloading a silent video-only track!
  if (!track.isAudioOnly && !track.hasAudio) {
    throw new Error('Luồng này chỉ có hình không có âm thanh — đã chặn để tránh tải video câm.');
  }

  const engine = preferRust ? await checkEngineHealth() : { online: false, ffmpeg: false };

  if (engine.online) {
    if (track.isDash && track.videoUrl && track.audioUrl && !engine.ffmpeg) {
      throw new Error('Cần FFmpeg trong PATH để ghép Video + Âm thanh cho bản DASH này.');
    }

    let cookieHeader = '';
    if (attachSessionCookie && pageUrl && /^https?:\/\//i.test(pageUrl)) {
      cookieHeader = await getCookieHeaderForLocalEngine(pageUrl);
    }

    const res = await startEngineDownload({
      title: title || 'StreamVault Video',
      platform: platform || 'generic',
      quality: track.quality || '',
      video_url: track.videoUrl || null,
      audio_url: track.audioUrl || null,
      page_url: track.pageUrl || pageUrl || null,
      format_id: track.formatId || null,
      referer: track.referer || PLATFORMS[platform]?.referer || pageUrl || '',
      user_agent: userAgent || '',
      cookie: cookieHeader || null,
      ext: track.ext || 'mp4',
      connections: 6,
    });

    return { ok: true, mode: 'rust', taskId: res.id };
  }

  // Browser Direct Mode: STRICTLY FORBID downloading DASH video-only stream without FFmpeg muxing!
  if (track.isDash) {
    throw new Error(
      'Bản chất lượng này tách rời hình & tiếng — cần mở Rust Engine (start-engine.bat) có FFmpeg để tải kèm âm thanh. Hoặc chọn bản "Có sẵn âm thanh" / "Chỉ âm thanh".'
    );
  }

  if (!track.videoUrl) {
    throw new Error(
      'Chất lượng này cần Rust Turbo Engine để giải mã & ghép âm thanh. Hãy mở start-engine.bat.'
    );
  }

  const filename = sanitizeDownloadFilename(title, track.quality, track.ext || 'mp4');
  const dlId = await chrome.downloads.download({
    url: track.videoUrl,
    filename,
    saveAs: false,
  });

  return {
    ok: true,
    mode: 'browser',
    downloadId: dlId,
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      switch (msg?.type) {
        case 'LIVE_VIDEO_COUNT': {
          const tabId = sender?.tab?.id;
          if (tabId != null) {
            const sniffedCount = groupSniffedFbStreams(tabMediaMap.get(tabId) || []).length;
            updateTabBadge(tabId, Math.max(Number(msg.count || 0), sniffedCount));
          }
          sendResponse({ ok: true });
          break;
        }
        case 'CLEAR_TAB_CACHE': {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (tab?.id != null) {
            tabMediaMap.delete(tab.id);
            fbExactIdCache.clear();
            updateTabBadge(tab.id, 0);
            try {
              await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                world: 'MAIN',
                func: () => {
                  if (typeof window.__STREAMVAULT_CLEAR_CACHE__ === 'function') {
                    window.__STREAMVAULT_CLEAR_CACHE__();
                  }
                },
              });
            } catch {}
          }
          sendResponse({ ok: true });
          break;
        }
        case 'SCAN_ACTIVE_TAB': {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (!tab?.id) throw new Error('Không tìm thấy tab đang hoạt động');
          sendResponse(await scanActiveTab(tab.id));
          break;
        }
        case 'FETCH_FB_PRIVATE_URL': {
          const result = await fetchFbPrivateByUrl(msg.url, msg.userAgent || '');
          sendResponse(result);
          break;
        }
        case 'PARSE_FB_PRIVATE_SOURCE': {
          const parsed = parseFacebookSource(msg.source || '', {
            pageUrl: msg.pageUrl || 'https://www.facebook.com/groups/private',
          });
          parsed.tracks = enforceAudioOnlyAllowed(parsed.tracks || []);
          sendResponse({ ok: true, ...parsed });
          break;
        }
        case 'ENGINE_HEALTH': {
          sendResponse({ ok: true, engine: await checkEngineHealth() });
          break;
        }
        case 'ENGINE_TASKS': {
          const tasks = await listEngineTasks();
          sendResponse({ ok: true, tasks });
          break;
        }
        case 'ENGINE_CANCEL_TASK': {
          await cancelEngineTask(msg.id);
          sendResponse({ ok: true });
          break;
        }
        case 'ENGINE_OPEN_TASK': {
          await openEngineTaskFile(msg.id);
          sendResponse({ ok: true });
          break;
        }
        case 'ENGINE_CLEAR_TASKS': {
          await clearEngineTasks();
          sendResponse({ ok: true });
          break;
        }
        case 'DOWNLOAD_TRACK': {
          sendResponse(await handleDownloadTrack(msg.payload));
          break;
        }
        default:
          sendResponse({ ok: false, error: 'Yêu cầu không được hỗ trợ' });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || String(err) });
    }
  })();
  return true;
});
