/**
 * Pure local parser for Facebook Public & Private videos (2024–2026 schemas).
 * Supports:
 *  1. Modern GraphQL videoDeliveryResponseFragment (`progressive_url`, JSON `base_url` representations)
 *  2. Legacy/Comet GraphQL (`browser_native_hd_url`, `playable_url`, `dash_manifest`, `manifest_xml`)
 *  3. Network-sniffed `fbcdn.net` streams (decodes `efg=` Base64 JSON + strips `bytestart`/`byteend`!)
 *  4. User-pasted Ctrl+U HTML source (FB Private mode)
 * Never bypasses login or CAPTCHAs; flags verificationRequired transparently if detected.
 */

export function unescapeFbUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let s = raw
    .replace(/\\u0025/gi, '%')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003C/gi, '<')
    .replace(/\\u003E/gi, '>')
    .replace(/\\u002F/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .trim();

  if (s.startsWith('"') && s.endsWith('"')) {
    s = s.slice(1, -1);
  }
  if (!/^https?:\/\//i.test(s)) return '';
  return s;
}

export function decodeHtmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanFbTitle(raw) {
  const cleaned = decodeHtmlEntities(raw || '')
    .replace(/^\(\d+\+?\)\s*/i, '')
    .replace(/\s*[|\-–]\s*Facebook\s*$/i, '')
    .trim();
  if (!cleaned || /^facebook$/i.test(cleaned)) return '';
  return cleaned.length > 110 ? `${cleaned.slice(0, 108)}…` : cleaned;
}

function parseQualityHeight(label) {
  const m = String(label || '').match(/(\d{3,4})p/i);
  return m ? parseInt(m[1], 10) : 0;
}

export function extractFbVideoIdFromUrl(rawUrl = '') {
  const m = String(rawUrl).match(/\/(?:reel|reels|videos)\/(?:[^/?#]+\/)?(\d{8,22})|[?&]v=(\d{8,22})/i);
  return m ? (m[1] || m[2]) : '';
}

function extractVideoIdFromChunk(chunk = '') {
  const m1 = chunk.match(/"video_id"\s*:\s*"?(\d{8,22})"?/);
  if (m1) return m1[1];
  const m2 = chunk.match(/"__typename"\s*:\s*"Video"[^}]{0,240}"id"\s*:\s*"(\d{8,22})"/);
  if (m2) return m2[1];
  const m3 = chunk.match(/"id"\s*:\s*"(\d{10,22})"[^}]{0,160}"__typename"\s*:\s*"Video"/);
  if (m3) return m3[1];
  const m4 = chunk.match(/"video"\s*:\s*\{\s*"id"\s*:\s*"(\d{8,22})"/);
  if (m4) return m4[1];
  const m5 = chunk.match(/"id"\s*:\s*"(\d{12,22})"/);
  return m5 ? m5[1] : '';
}

export function qualityBadgeFromHeight(h, fallback = 'HD') {
  if (h >= 2160) return '4K';
  if (h >= 1440) return '2K';
  if (h >= 1080) return 'FHD';
  if (h >= 720) return 'HD';
  if (h > 0) return 'SD';
  return fallback;
}

/**
 * Strips `bytestart` & `byteend` range params from Facebook fbcdn.net stream URLs
 * so they become complete full-file downloadable MP4 / M4A URLs.
 */
export function stripFbByteRange(rawUrl) {
  try {
    const u = new URL(rawUrl);
    u.searchParams.delete('bytestart');
    u.searchParams.delete('byteend');
    return u.toString();
  } catch {
    return String(rawUrl || '')
      .replace(/[?&]bytestart=\d+/g, '')
      .replace(/[?&]byteend=\d+/g, '');
  }
}

/**
 * Decodes Facebook's `efg=` Base64 JSON query param embedded in every fbcdn.net video/audio URL.
 * Gives exact `assetId` (for pairing video + audio of the same post!) and `vencode_tag` (quality/codec/audio).
 */
export function decodeFbEfg(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const efg = u.searchParams.get('efg');
    if (!efg) return null;

    let b64 = decodeURIComponent(efg).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) b64 += '=';

    const jsonStr =
      typeof atob === 'function'
        ? atob(b64)
        : Buffer.from(b64, 'base64').toString('utf8');

    const obj = JSON.parse(jsonStr);
    const tag = String(obj.vencode_tag || obj.encode_tag || '').toLowerCase();
    const assetId = String(
      obj.xpv_asset_id || obj.asset_id || obj.video_id || ''
    );

    const isAudio = /audio|heaac|aac|opus|m4a/i.test(tag) && !/video|progressive/i.test(tag);
    const isProgressive = /progressive|sd_src|hd_src/i.test(tag);

    let height = 0;
    const hMatch = tag.match(/(\d{3,4})p/i) || tag.match(/_(\d{3,4})(?:_|$)/);
    if (hMatch) {
      const candidate = parseInt(hMatch[1], 10);
      if ([144, 240, 360, 480, 540, 720, 1080, 1440, 2160].includes(candidate)) {
        height = candidate;
      }
    }
    if (!height && !isAudio) {
      if (tag.includes('hd') || tag.includes('high') || tag.includes('q70') || tag.includes('q80')) height = 720;
      else if (tag.includes('sd') || tag.includes('basic')) height = 480;
    }

    const codec = /av0?1/i.test(tag)
      ? 'AV1'
      : /vp0?9/i.test(tag)
        ? 'VP9'
        : /hevc|h265/i.test(tag)
          ? 'HEVC'
          : isAudio
            ? 'AAC'
            : 'H.264';

    return {
      assetId,
      tag,
      isAudio,
      isProgressive,
      height,
      codec,
      raw: obj,
    };
  } catch {
    return null;
  }
}

/**
 * Groups live network-sniffed `fbcdn.net` video/audio requests into clean multi-video items.
 * Works 100% independently of Facebook's GraphQL/React schema changes — ZERO F5 required!
 */
export function groupSniffedFbStreams(entries = []) {
  const byAsset = new Map();

  for (const entry of entries) {
    const rawUrl = entry?.url || '';
    if (!rawUrl || !rawUrl.includes('fbcdn.net')) continue;
    // Skip images/thumbnails
    const ct = String(entry.contentType || '').toLowerCase();
    if (ct.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(rawUrl)) continue;

    const efg = decodeFbEfg(rawUrl);
    const isMediaByUrl = /\.mp4(\?|$)|\.m4a(\?|$)|\.webm(\?|$)|\/t42\.|\/t39\.|video/i.test(rawUrl);
    if (!efg && !ct.startsWith('video/') && !ct.startsWith('audio/') && !isMediaByUrl) continue;

    const cleanUrl = stripFbByteRange(rawUrl);
    const urlPathKey = cleanUrl.split('?')[0];
    const assetKey = efg?.assetId || `path_${urlPathKey.slice(-48)}`;

    let group = byAsset.get(assetKey);
    if (!group) {
      group = {
        assetId: efg?.assetId || '',
        reelId: entry.reelId || '',
        latestTs: entry.timestamp || Date.now(),
        videos: new Map(), // cleanUrl -> info
        audios: new Map(), // cleanUrl -> info
        progressives: new Map(),
      };
      byAsset.set(assetKey, group);
    }
    if (entry.reelId && !group.reelId) group.reelId = entry.reelId;
    group.latestTs = Math.max(group.latestTs, entry.timestamp || 0);

    const isAudio = efg ? efg.isAudio : ct.startsWith('audio/');
    const isProgressive = efg ? efg.isProgressive : false;

    const streamInfo = {
      url: cleanUrl,
      height: efg?.height || (isAudio ? 0 : 720),
      codec: efg?.codec || (isAudio ? 'AAC' : 'H.264'),
      tag: efg?.tag || '',
      sizeBytes: Number(entry.totalBytes || 0),
      timestamp: entry.timestamp || Date.now(),
    };

    if (isAudio) {
      const prev = group.audios.get(urlPathKey);
      if (!prev || streamInfo.sizeBytes > prev.sizeBytes) {
        group.audios.set(urlPathKey, streamInfo);
      }
    } else if (isProgressive) {
      const prev = group.progressives.get(urlPathKey);
      if (!prev || streamInfo.sizeBytes > prev.sizeBytes) {
        group.progressives.set(urlPathKey, streamInfo);
      }
    } else {
      const prev = group.videos.get(urlPathKey);
      if (!prev || streamInfo.sizeBytes > prev.sizeBytes || streamInfo.height > prev.height) {
        group.videos.set(urlPathKey, streamInfo);
      }
    }
  }

  // Pair orphan audio streams with video-only groups captured within 2.5 seconds if assetId wasn't present
  const groups = Array.from(byAsset.values()).sort((a, b) => b.latestTs - a.latestTs);
  const orphanAudios = groups.filter((g) => !g.assetId && g.videos.size === 0 && g.progressives.size === 0 && g.audios.size > 0);
  for (const g of groups) {
    if (g.videos.size > 0 && g.audios.size === 0) {
      const nearby = orphanAudios.find((oa) => Math.abs(oa.latestTs - g.latestTs) < 2500);
      if (nearby) {
        for (const [k, v] of nearby.audios.entries()) g.audios.set(k, v);
      }
    }
  }

  const results = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g.videos.size === 0 && g.progressives.size === 0) continue;

    const audioList = Array.from(g.audios.values()).sort((a, b) => b.sizeBytes - a.sizeBytes);
    const bestAudio = audioList[0] || null;
    const tracks = [];
    const seenTrackUrls = new Set();

    // Progressive tracks (already have audio)
    const progList = Array.from(g.progressives.values()).sort((a, b) => b.height - a.height || b.sizeBytes - a.sizeBytes);
    for (const p of progList) {
      if (seenTrackUrls.has(p.url)) continue;
      seenTrackUrls.add(p.url);
      const qLabel = p.height >= 720 ? `${p.height}p HD` : 'SD (Có âm thanh)';
      tracks.push({
        id: `snfb_${i}_prog_${tracks.length}`,
        quality: qLabel,
        height: p.height,
        ext: 'mp4',
        codec: `${p.codec} · Có âm thanh`,
        videoUrl: p.url,
        audioUrl: null,
        isDash: false,
        hasAudio: true,
        sizeBytes: p.sizeBytes,
        badge: qualityBadgeFromHeight(p.height, 'MP4'),
        referer: 'https://www.facebook.com/',
      });
    }

    // DASH video tracks paired with matching audio
    const vidList = Array.from(g.videos.values()).sort((a, b) => b.height - a.height || b.sizeBytes - a.sizeBytes);
    const seenHeights = new Set();
    for (const v of vidList) {
      if (seenTrackUrls.has(v.url)) continue;
      const hKey = `${v.height}_${v.codec}`;
      if (seenHeights.has(hKey)) continue;
      seenHeights.add(hKey);
      seenTrackUrls.add(v.url);

      const qLabel = v.height > 0 ? `${v.height}p` : 'HD (Đang phát)';
      tracks.push({
        id: `snfb_${i}_dash_${tracks.length}`,
        quality: qLabel,
        height: v.height || 720,
        ext: 'mp4',
        codec: bestAudio ? `${v.codec} · DASH + FFmpeg` : `${v.codec} · Luồng video`,
        videoUrl: v.url,
        audioUrl: bestAudio ? bestAudio.url : null,
        isDash: Boolean(bestAudio),
        hasAudio: Boolean(bestAudio),
        sizeBytes: v.sizeBytes + (bestAudio?.sizeBytes || 0),
        badge: qualityBadgeFromHeight(v.height, 'HD'),
        referer: 'https://www.facebook.com/',
      });
    }

    if (bestAudio && !seenTrackUrls.has(bestAudio.url)) {
      tracks.push({
        id: `snfb_${i}_audio`,
        quality: 'Âm thanh gốc',
        height: 0,
        ext: 'm4a',
        codec: 'AAC · Chỉ âm thanh',
        videoUrl: bestAudio.url,
        audioUrl: null,
        isDash: false,
        hasAudio: true,
        isAudioOnly: true,
        sizeBytes: bestAudio.sizeBytes,
        badge: 'M4A',
        referer: 'https://www.facebook.com/',
      });
    }

    if (tracks.length === 0) continue;

    results.push({
      videoId: g.reelId || g.assetId || `fb_net_${i}`,
      assetId: g.assetId || '',
      reelId: g.reelId || '',
      platform: 'facebook',
      title: `Video Facebook #${results.length + 1}`,
      author: '',
      thumbnail: '',
      duration: 0,
      isVisible: false,
      isPlaying: false,
      capturedAt: g.latestTs,
      source: 'network',
      tracks,
    });
  }

  return results;
}

export function extractDashRepresentations(sourceText) {
  const videos = [];
  const audios = [];

  const normalized = String(sourceText || '')
    .replace(/\\u003C/gi, '<')
    .replace(/\\u003E/gi, '>')
    .replace(/\\u0026/gi, '&')
    .replace(/\\"/g, '"')
    .replace(/\\\//g, '/');

  // 1. Classic DASH XML <Representation><BaseURL>
  const repRegex = /<Representation\b([^>]*)>([\s\S]*?)<\/Representation>/gi;
  let match;
  while ((match = repRegex.exec(normalized)) !== null) {
    const attrs = match[1] || '';
    const inner = match[2] || '';
    const baseUrlMatch = inner.match(/<BaseURL[^>]*>([\s\S]*?)<\/BaseURL>/i);
    if (!baseUrlMatch) continue;

    const url = unescapeFbUrl(baseUrlMatch[1]);
    if (!url) continue;

    const mime = (attrs.match(/mimeType="([^"]+)"/i) || [])[1] || '';
    const width = parseInt((attrs.match(/width="(\d+)"/i) || [])[1] || '0', 10);
    const height = parseInt((attrs.match(/height="(\d+)"/i) || [])[1] || '0', 10);
    const shortSide = width > 0 && height > 0 ? Math.min(width, height) : height;
    const rawLabel = (attrs.match(/FBQualityLabel="([^"]+)"/i) || [])[1] || '';
    const parsedLabelH = parseQualityHeight(rawLabel);
    const effectiveH = parsedLabelH || shortSide || height || 720;
    const qualityLabel = rawLabel || `${effectiveH}p`;
    const bandwidth = parseInt((attrs.match(/bandwidth="(\d+)"/i) || [])[1] || '0', 10);
    const codecs = (attrs.match(/codecs="([^"]+)"/i) || [])[1] || '';

    if (mime.startsWith('audio/') || /audio/i.test(mime)) {
      audios.push({ url, bandwidth, codecs, mime });
    } else if (mime.startsWith('video/') || height > 0 || rawLabel) {
      videos.push({
        url,
        width,
        height: effectiveH,
        qualityLabel,
        bandwidth,
        codecs,
        mime,
      });
    }
  }

  // 2. Modern 2025–2026 Facebook JSON `representations` with `"base_url":"https://..."`
  const jsonBaseUrlRe = /"base_url"\s*:\s*"(https?:\/\/[^"]+)"/gi;
  let jm;
  while ((jm = jsonBaseUrlRe.exec(normalized)) !== null) {
    const url = unescapeFbUrl(jm[1]);
    if (!url || !url.includes('fbcdn.net')) continue;

    // Scope strictly to the enclosing JSON object `{ ... }` so adjacent representations never bleed fields
    const braceStart = normalized.lastIndexOf('{', jm.index);
    const braceEnd = normalized.indexOf('}', jm.index + jm[0].length);
    const ctx =
      braceStart !== -1 && braceEnd !== -1 && braceEnd - braceStart < 1500
        ? normalized.slice(braceStart, braceEnd + 1)
        : normalized.slice(jm.index, Math.min(normalized.length, jm.index + 380));

    const mime = (ctx.match(/"mime_type"\s*:\s*"([^"]+)"/i) || [])[1] || '';
    const width = parseInt((ctx.match(/"width"\s*:\s*(\d+)/i) || [])[1] || '0', 10);
    const height = parseInt((ctx.match(/"height"\s*:\s*(\d+)/i) || [])[1] || '0', 10);
    const bandwidth = parseInt((ctx.match(/"bandwidth"\s*:\s*(\d+)/i) || [])[1] || '0', 10);
    const codecs = (ctx.match(/"codecs"\s*:\s*"([^"]+)"/i) || [])[1] || '';
    const efg = decodeFbEfg(url);

    const isAudio = mime.startsWith('audio/') || Boolean(efg?.isAudio);
    if (isAudio) {
      audios.push({ url: stripFbByteRange(url), bandwidth, codecs, mime: mime || 'audio/mp4' });
    } else {
      const shortSide = width > 0 && height > 0 ? Math.min(width, height) : height;
      const effectiveH = efg?.height || shortSide || height || 720;
      videos.push({
        url: stripFbByteRange(url),
        width,
        height: effectiveH,
        qualityLabel: `${effectiveH}p`,
        bandwidth,
        codecs: codecs || efg?.codec || '',
        mime: mime || 'video/mp4',
      });
    }
  }

  return { videos, audios };
}

export function buildTracksFromFbObject(obj, idPrefix = 'fb') {
  const tracks = [];
  const seenUrls = new Set();
  const duration = Number(obj.duration || 0);

  const progressiveList = [
    { url: obj.hdUrl, quality: 'HD (Gốc)', height: 1080, badge: 'HD' },
    { url: obj.playableHdUrl, quality: 'HD (720p+)', height: 720, badge: 'HD' },
    ...(Array.isArray(obj.progressiveUrls) ? obj.progressiveUrls : []),
    { url: obj.sdUrl, quality: 'SD (Tiết kiệm)', height: 480, badge: 'SD' },
    { url: obj.playableSdUrl, quality: 'SD', height: 480, badge: 'SD' },
  ];

  for (const item of progressiveList) {
    const url = unescapeFbUrl(item?.url || '');
    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);
    tracks.push({
      id: `${idPrefix}_prog_${tracks.length}`,
      quality: item.quality || 'HD',
      height: item.height || 720,
      ext: 'mp4',
      codec: 'H.264 · Có âm thanh',
      videoUrl: url,
      audioUrl: null,
      isDash: false,
      hasAudio: true,
      sizeBytes: 0,
      badge: item.badge || qualityBadgeFromHeight(item.height || 720, 'HD'),
      referer: 'https://www.facebook.com/',
    });
  }

  let dashVideos = Array.isArray(obj.dashVideos) ? obj.dashVideos : [];
  let dashAudios = Array.isArray(obj.dashAudios) ? obj.dashAudios : [];
  if (obj.dashManifest) {
    const parsedDash = extractDashRepresentations(obj.dashManifest);
    dashVideos = [...dashVideos, ...parsedDash.videos];
    dashAudios = [...dashAudios, ...parsedDash.audios];
  }

  dashAudios.sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0));
  const bestAudio = dashAudios[0] || null;

  dashVideos.sort((a, b) => (b.height || 0) - (a.height || 0) || (b.bandwidth || 0) - (a.bandwidth || 0));
  const seenLabels = new Set();

  for (const v of dashVideos) {
    const url = unescapeFbUrl(v.url || '');
    if (!url || seenUrls.has(url)) continue;
    const h = Number(v.height || parseQualityHeight(v.qualityLabel) || 720);
    const label = v.qualityLabel || `${h}p`;
    const key = `${h}_${label}`;
    if (seenLabels.has(key)) continue;
    seenLabels.add(key);
    seenUrls.add(url);

    const codecLabel = /av01/i.test(v.codecs || '')
      ? 'AV1'
      : /vp0?9/i.test(v.codecs || '')
        ? 'VP9'
        : /hev|hvc/i.test(v.codecs || '')
          ? 'HEVC'
          : 'H.264';

    const estBytes =
      duration > 0 && v.bandwidth > 0
        ? Math.round(((v.bandwidth + (bestAudio?.bandwidth || 0)) * duration) / 8)
        : 0;

    tracks.push({
      id: `${idPrefix}_dash_${tracks.length}`,
      quality: label,
      height: h,
      ext: 'mp4',
      codec: bestAudio ? `${codecLabel} · DASH + FFmpeg` : `${codecLabel} · Chỉ hình`,
      videoUrl: url,
      audioUrl: bestAudio ? unescapeFbUrl(bestAudio.url) : null,
      isDash: Boolean(bestAudio),
      hasAudio: Boolean(bestAudio),
      sizeBytes: estBytes,
      badge: qualityBadgeFromHeight(h, 'DASH'),
      referer: 'https://www.facebook.com/',
    });
  }

  if (bestAudio) {
    const aUrl = unescapeFbUrl(bestAudio.url);
    if (aUrl && !seenUrls.has(aUrl)) {
      tracks.push({
        id: `${idPrefix}_audio_${tracks.length}`,
        quality: 'Âm thanh gốc',
        height: 0,
        ext: 'm4a',
        codec: 'AAC · Chỉ âm thanh',
        videoUrl: aUrl,
        audioUrl: null,
        isDash: false,
        hasAudio: true,
        isAudioOnly: true,
        sizeBytes:
          duration > 0 && bestAudio.bandwidth > 0
            ? Math.round((bestAudio.bandwidth * duration) / 8)
            : 0,
        badge: 'M4A',
        referer: 'https://www.facebook.com/',
      });
    }
  }

  tracks.sort((a, b) => {
    if (Boolean(a.isAudioOnly) !== Boolean(b.isAudioOnly)) return a.isAudioOnly ? 1 : -1;
    if (b.height !== a.height) return b.height - a.height;
    return Number(a.isDash) - Number(b.isDash);
  });

  return tracks;
}

export function detectFacebookVerificationGate(text) {
  const sample = String(text || '').slice(0, 60000);
  if (
    /id="checkpoint_title"|captcha_persist_data|two_step_verification|\/checkpoint\/\?next=/i.test(sample) &&
    !/browser_native_hd_url|browser_native_sd_url|playable_url|progressive_url|BaseURL/i.test(sample)
  ) {
    return true;
  }
  return false;
}

/**
 * Splits a raw HTML/GraphQL payload containing 1..N Facebook videos into separate video items.
 * Matches ALL modern & legacy Facebook video schemas (progressive_url, base_url, dash_manifest, manifest_xml, BaseURL).
 */
export function parseFacebookMultiVideos(rawText, metaHints = {}) {
  const text = String(rawText || '');
  const verificationRequired = detectFacebookVerificationGate(text);
  const items = [];
  const seenKeys = new Set();

  const anchorRegex =
    /(?:"(?:browser_native_hd_url|browser_native_sd_url|playable_url_quality_hd|playable_url|progressive_url|dash_manifest|dash_manifest_xml_string|manifest_xml|base_url)"\s*:\s*"|<BaseURL|\\u003CBaseURL)/gi;
  const anchorPositions = [];
  let m;
  while ((m = anchorRegex.exec(text)) !== null) {
    anchorPositions.push(m.index);
    if (anchorPositions.length > 400) break;
  }

  const clusters = [];
  for (const pos of anchorPositions) {
    const last = clusters[clusters.length - 1];
    if (last && pos - last.end < 16000) {
      last.end = pos;
    } else {
      clusters.push({ start: pos, end: pos });
    }
  }

  for (let i = 0; i < clusters.length; i++) {
    const c = clusters[i];
    const sliceStart = Math.max(0, c.start - 4500);
    const sliceEnd = Math.min(text.length, c.end + 20000);
    const chunk = text.slice(sliceStart, sliceEnd);

    const videoId = extractVideoIdFromChunk(chunk);

    const hdUrl = (chunk.match(/"browser_native_hd_url"\s*:\s*"([^"]+)"/) || [])[1] || '';
    const playableHdUrl =
      (chunk.match(/"playable_url_quality_hd"\s*:\s*"([^"]+)"/) || [])[1] ||
      (chunk.match(/"hd_src_no_ratelimit"\s*:\s*"([^"]+)"/) || [])[1] ||
      (chunk.match(/"hd_src"\s*:\s*"([^"]+)"/) || [])[1] ||
      '';
    const sdUrl = (chunk.match(/"browser_native_sd_url"\s*:\s*"([^"]+)"/) || [])[1] || '';
    const playableSdUrl =
      (chunk.match(/"playable_url"\s*:\s*"([^"]+)"/) || [])[1] ||
      (chunk.match(/"sd_src"\s*:\s*"([^"]+)"/) || [])[1] ||
      '';

    // Modern 2025-2026 progressive_url fields
    const progressiveUrls = [];
    const progRe = /"progressive_url"\s*:\s*"([^"]+)"/g;
    let pm;
    while ((pm = progRe.exec(chunk)) !== null) {
      const u = unescapeFbUrl(pm[1]);
      if (!u) continue;
      const after = chunk.slice(pm.index, pm.index + 260);
      const isHd = /"quality"\s*:\s*"HD"/i.test(after);
      progressiveUrls.push({
        url: u,
        quality: isHd ? 'HD (Gốc)' : 'SD (Tiết kiệm)',
        height: isHd ? 720 : 480,
        badge: isHd ? 'HD' : 'SD',
      });
    }

    const durMs = (chunk.match(/"playable_duration_in_ms"\s*:\s*(\d+)/) || [])[1];
    const duration = durMs ? Math.round(parseInt(durMs, 10) / 1000) : 0;

    const thumbMatch =
      chunk.match(/"preferred_thumbnail"\s*:\s*\{[^}]*"uri"\s*:\s*"([^"]+)"/i) ||
      chunk.match(/"thumbnailImage"\s*:\s*\{[^}]*"uri"\s*:\s*"([^"]+)"/i);
    const thumbnail = unescapeFbUrl((thumbMatch && thumbMatch[1]) || '');

    const ownerMatch =
      chunk.match(/"owner"\s*:\s*\{[^}]*"name"\s*:\s*"([^"]{2,80})"/i) ||
      chunk.match(/"actors"\s*:\s*\[\s*\{[^}]*"name"\s*:\s*"([^"]{2,80})"/i);
    const author = decodeHtmlEntities((ownerMatch && ownerMatch[1]) || '');

    const titleMatch =
      chunk.match(/"message"\s*:\s*\{\s*"text"\s*:\s*"([^"]{3,180})"/) ||
      chunk.match(/"savable_description"\s*:\s*\{\s*"text"\s*:\s*"([^"]{3,180})"/) ||
      chunk.match(/"title"\s*:\s*\{\s*"text"\s*:\s*"([^"]{3,140})"/) ||
      chunk.match(/"name"\s*:\s*"([^"]{4,120})"/);
    const title =
      cleanFbTitle((titleMatch && titleMatch[1]) || '') ||
      (author ? `Video của ${author}` : '');

    const tracks = buildTracksFromFbObject(
      {
        hdUrl,
        playableHdUrl,
        progressiveUrls,
        sdUrl,
        playableSdUrl,
        dashManifest: chunk,
        duration,
      },
      `fb_v${i}`
    );

    if (tracks.length === 0) continue;

    const efgAsset = decodeFbEfg(tracks[0].videoUrl)?.assetId || '';
    const dedupeKey = videoId || efgAsset || tracks[0].videoUrl.split('?')[0];
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    items.push({
      videoId: videoId || efgAsset || `fb_${i}`,
      assetId: efgAsset,
      platform: 'facebook',
      title: title || cleanFbTitle(metaHints.title) || `Video Facebook #${items.length + 1}`,
      author: author || metaHints.author || '',
      thumbnail: thumbnail || metaHints.thumbnail || '',
      duration: duration || Number(metaHints.duration || 0),
      tracks,
      isVisible: false,
      isPlaying: false,
      capturedAt: Date.now() - i,
    });
  }

  return {
    platform: 'facebook',
    verificationRequired,
    videos: items,
  };
}

/**
 * Single-result wrapper (used by FB Private Ctrl+U parser & fallback).
 */
export function parseFacebookSource(rawText, metaHints = {}) {
  const multi = parseFacebookMultiVideos(rawText, metaHints);

  const text = String(rawText || '');
  const ogTitle = (text.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i) || [])[1];
  const titleTag = (text.match(/<title[^>]*>([^<]+)<\/title>/i) || [])[1];
  const ogImg = (text.match(/<meta\s+property="og:image"\s+content="([^"]+)"/i) || [])[1];
  const pageTitle = cleanFbTitle(metaHints.title || ogTitle || titleTag || '');
  const pageThumb = unescapeFbUrl(metaHints.thumbnail || ogImg || '');

  const primary = multi.videos[0] || null;
  if (primary) {
    if ((!primary.title || /^Video Facebook #\d+/.test(primary.title)) && pageTitle) {
      primary.title = pageTitle;
    }
    if (!primary.thumbnail && pageThumb) {
      primary.thumbnail = pageThumb;
    }
  }

  return {
    platform: 'facebook',
    title: primary?.title || pageTitle || 'Video Facebook',
    author: primary?.author || metaHints.author || '',
    thumbnail: primary?.thumbnail || pageThumb || '',
    duration: primary?.duration || Number(metaHints.duration || 0),
    isPrivateCandidate: /groups\/|\/private|story_fbid|reel/i.test(metaHints.pageUrl || ''),
    verificationRequired: multi.verificationRequired,
    tracks: primary?.tracks || [],
    videos: multi.videos,
  };
}
