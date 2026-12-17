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

// In-memory passive media stream sniffer per tab (tracks live fbcdn/tiktok/generic media)
const tabMediaMap = new Map();
const tabActiveReel = new Map(); // tabId -> { reelId, since }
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

  // Deduplicate fbcdn range requests by clean full-file path so scrolling stores many distinct videos
  const normalizedUrl = entry.url.includes('fbcdn.net') ? stripFbByteRange(entry.url) : entry.url;
  const key = normalizedUrl.split('?')[0];
  const existingIdx = list.findIndex((item) => item.key === key);
  const activeReel = tabActiveReel.get(tabId);
  const reelId = entry.reelId || activeReel?.reelId || '';

  if (existingIdx !== -1) {
    const prev = list[existingIdx];
    list[existingIdx] = {
      ...prev,
      ...entry,
      url: normalizedUrl,
      key,
      reelId: prev.reelId || reelId,
      totalBytes: Math.max(prev.totalBytes || 0, entry.totalBytes || 0),
      sizeBytes: Math.max(prev.sizeBytes || 0, entry.sizeBytes || 0),
    };
  } else {
    list.unshift({
      ...entry,
      url: normalizedUrl,
      key,
      reelId,
    });
    if (list.length > MAX_SNIFFED_PER_TAB) {
      list.length = MAX_SNIFFED_PER_TAB;
    }
  }

  // Live toolbar badge update for Facebook tabs as user scrolls!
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
    // Skip tiny non-fbcdn segments (< 32KB)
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
  tabActiveReel.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url) {
    const fbId = extractFbVideoIdFromUrl(changeInfo.url);
    if (fbId && changeInfo.url.includes('facebook.com')) {
      const prev = tabActiveReel.get(tabId);
      if (!prev || prev.reelId !== fbId) {
        tabActiveReel.set(tabId, { reelId: fbId, since: Date.now() });
      }
    } else if (!changeInfo.url.includes('facebook.com')) {
      tabMediaMap.delete(tabId);
      tabActiveReel.delete(tabId);
      updateTabBadge(tabId, 0);
    } else {
      tabActiveReel.delete(tabId);
    }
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
      quality: isAudio ? 'Âm thanh bắt trực tiếp' : 'Video bắt trực tiếp',
      height: isAudio ? 0 : 720,
      ext,
      codec: isAudio ? 'Luồng âm thanh mạng' : 'MP4 · Bắt từ luồng phát',
      videoUrl: item.url,
      audioUrl: null,
      pageUrl,
      isDash: false,
      hasAudio: true,
      isAudioOnly: isAudio,
      sizeBytes: item.totalBytes || item.sizeBytes || 0,
      badge: 'SNIFF',
      referer: item.referer || PLATFORMS[platform]?.referer || pageUrl,
    });
  }

  return merged;
}

/**
 * Merges ALL 3 Facebook sources:
 *  1) Live GraphQL + React Fiber (`liveSnapshot.cachedVideos`)
 *  2) Real-time Network (`webRequest`) + Browser Performance API (`perfFbUrls`) decoded via `efg=`
 *  3) Inline `<script>` JSON (`parseFacebookMultiVideos`)
 * Then annotates with live mounted `<video>` DOM context (real title, thumbnail, playing/visible rank).
 */
function buildUnifiedFacebookVideos(tabId, bridgeData, metaHints) {
  const byKey = new Map();
  const urlVideoId = extractFbVideoIdFromUrl(metaHints.pageUrl || '');
  const activeReelMeta = tabActiveReel.get(tabId) || null;
  const isGenericTitle = (t) => !t || /^Video Facebook #\d+/i.test(t) || /^facebook$/i.test(t);

  function mergeVideo(v) {
    if (!v || !Array.isArray(v.tracks) || v.tracks.length === 0) return;
    const efgId = v.assetId || decodeFbEfg(v.tracks[0]?.videoUrl || '')?.assetId || '';
    const primaryPath = (v.tracks[0]?.videoUrl || '').split('?')[0];
    const key = efgId || (v.videoId && !/^fb_|^v_/.test(v.videoId) ? v.videoId : '') || primaryPath;
    if (!key) return;

    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        ...v,
        assetId: efgId || v.assetId || '',
        reelId: v.reelId || '',
      });
      return;
    }

    if (isGenericTitle(existing.title) && !isGenericTitle(v.title)) existing.title = v.title;
    if (!existing.author && v.author) existing.author = v.author;
    if (!existing.thumbnail && v.thumbnail) existing.thumbnail = v.thumbnail;
    if (!existing.duration && v.duration) existing.duration = v.duration;
    if (!existing.reelId && v.reelId) existing.reelId = v.reelId;
    if (v.isPlaying) existing.isPlaying = true;
    if (v.isVisible) existing.isVisible = true;
    existing.capturedAt = Math.max(existing.capturedAt || 0, v.capturedAt || 0);

    const seenTrackPaths = new Set(existing.tracks.map((t) => (t.videoUrl || '').split('?')[0]));
    for (const t of v.tracks) {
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

  // Layer 1: Live GraphQL & React Fiber cache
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
      tracks,
    });
  }

  // Layer 2: Real-time webRequest + Performance API fbcdn.net streams (100% immune to GraphQL schema changes!)
  const rawNetEntries = [
    ...(tabMediaMap.get(tabId) || []),
    ...(Array.isArray(bridgeData?.perfFbUrls) ? bridgeData.perfFbUrls : []),
  ];
  const networkVideos = groupSniffedFbStreams(rawNetEntries);
  for (const nv of networkVideos) {
    mergeVideo(nv);
  }

  // Layer 3: Inline <script> blocks fallback
  if (bridgeData?.facebookRaw) {
    const multi = parseFacebookMultiVideos(bridgeData.facebookRaw, metaHints);
    for (const sv of multi.videos) {
      mergeVideo(sv);
    }
  }

  // Enrich with currently mounted DOM <video> cards (caption, author, poster thumbnail, playing/visible state)
  const mounted = Array.isArray(bridgeData?.liveSnapshot?.mountedVideos)
    ? [...bridgeData.liveSnapshot.mountedVideos].sort((a, b) => {
        if (a.isPlaying !== b.isPlaying) return a.isPlaying ? -1 : 1;
        if (a.isVisible !== b.isVisible) return a.isVisible ? -1 : 1;
        return (a.centerDist || 99999) - (b.centerDist || 99999);
      })
    : [];

  const allVideos = Array.from(byKey.values());
  const usedMounted = new Set();

  // Pass A: Exact ID or Reel ID match (never mis-matches unrelated feed videos!)
  for (const v of allVideos) {
    const isExactUrlMatch = Boolean(
      urlVideoId &&
        (v.videoId === urlVideoId || v.assetId === urlVideoId || v.reelId === urlVideoId)
    );
    if (isExactUrlMatch) {
      v.matchesCurrentUrl = true;
    }

    const match = mounted.find(
      (mv, idx) =>
        !usedMounted.has(idx) &&
        ((mv.videoId && (mv.videoId === v.videoId || mv.videoId === v.assetId || mv.videoId === v.reelId)) ||
          (isExactUrlMatch && (mv.isPlaying || mv.isVisible)) ||
          (mv.duration > 0 && v.duration > 0 && Math.abs(mv.duration - v.duration) <= 1 && !urlVideoId))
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

  // Pass B (Anti-Frankenstein): Only enrich an UNTITLED fresh network stream if no video matched the active DOM yet!
  // Never overwrite or merge a different video that already has its own title/thumbnail (e.g. old feed post).
  const topActiveDom = mounted.find((mv, idx) => !usedMounted.has(idx) && (mv.isPlaying || mv.isVisible));
  if (topActiveDom && !allVideos.some((v) => v.matchesCurrentUrl || v.isPlaying || v.isVisible)) {
    const candidates = allVideos
      .filter((v) => isGenericTitle(v.title) && (!activeReelMeta || v.capturedAt >= activeReelMeta.since - 1500))
      .sort((a, b) => (b.capturedAt || 0) - (a.capturedAt || 0));

    const target = candidates[0];
    if (target) {
      target.isPlaying = Boolean(topActiveDom.isPlaying);
      target.isVisible = Boolean(topActiveDom.isVisible);
      target.centerDist = topActiveDom.centerDist ?? 0;
      if (urlVideoId) target.matchesCurrentUrl = true;
      if (topActiveDom.domTitle) target.title = topActiveDom.domTitle;
      if (topActiveDom.domAuthor) target.author = topActiveDom.domAuthor;
      if (topActiveDom.domThumb) target.thumbnail = topActiveDom.domThumb;
      if (!target.duration && topActiveDom.duration) target.duration = topActiveDom.duration;
    }
  }

  // Final sort: Exact current Reel/Video URL -> Playing -> Visible closest to center -> Most recently captured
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

  // Clean fallback titles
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
        codec: d.codec || 'MP4 · Có âm thanh',
        videoUrl: d.url,
        audioUrl: null,
        pageUrl: metaHints.pageUrl || '',
        isDash: false,
        hasAudio: true,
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
  } else if (platform === 'bilibili') {
    parsed = parseBilibiliData(
      bridgeData.bilibili?.playinfo,
      bridgeData.bilibili?.initialState,
      metaHints
    );
  } else if (platform === 'facebook') {
    const videos = buildUnifiedFacebookVideos(tabId, bridgeData, metaHints);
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
          tracks: single.tracks,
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
      tracks: primary.tracks || [],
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
        quality: dv.height ? `${dv.height}p` : 'Video trên trang',
        height: dv.height || 720,
        ext: dv.url.includes('.webm') ? 'webm' : 'mp4',
        codec: 'HTML5 Video · Có âm thanh',
        videoUrl: dv.url,
        audioUrl: null,
        pageUrl,
        isDash: false,
        hasAudio: true,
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

  const engine = preferRust ? await checkEngineHealth() : { online: false };

  if (engine.online) {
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

  if (!track.videoUrl) {
    throw new Error(
      'Chất lượng này cần Rust Turbo Engine để giải mã & ghép âm thanh. Hãy mở start-engine.bat (hoặc chọn bản MP4 trực tiếp).'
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
    dashWarning: Boolean(track.isDash && track.audioUrl),
  };
}

async function fetchFbPrivateByUrl(rawUrl, userAgent = '') {
  const url = String(rawUrl || '').trim();
  if (!/^https?:\/\/([^/]+\.)?(facebook\.com|fb\.watch|fb\.com)\//i.test(url)) {
    throw new Error('Hãy nhập đúng đường dẫn Facebook (facebook.com hoặc fb.watch).');
  }

  // Read the user's OWN logged-in Facebook cookies (never sent outside local loopback 127.0.0.1!)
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
      // Fallback transparently to browser session fetch below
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
