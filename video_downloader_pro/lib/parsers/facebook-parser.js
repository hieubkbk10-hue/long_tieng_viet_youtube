/**
 * Pure local parser for Facebook Public & Private videos (2024–2026 schemas).
 *
 * KEY GUARANTEES:
 *  1. Walks parsed JSON trees (`extractVideosFromJsonTree`) so Video A's title/thumbnail
 *     can NEVER cross-contaminate with Video B's stream URL (even when 10 Reels are adjacent!).
 *  2. STRICT AUDIO RULE: Never emits silent video-only tracks! Every returned track is strictly:
 *     - Progressive MP4 (Video + Audio built-in), OR
 *     - DASH Video + Audio pair (BOTH videoUrl & audioUrl present, muxed via Rust + FFmpeg), OR
 *     - Audio-only (M4A).
 *  3. Supports `fbcdn.net` `efg=` Base64 decoding + `bytestart`/`byteend` stripping.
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
    .replace(/&#(\d+);/gi, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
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

export function extractFbVideoIdFromUrl(rawUrl = '') {
  const m = String(rawUrl).match(/\/(?:reel|reels|videos)\/(?:[^/?#]+\/)?(\d{8,22})|[?&]v=(\d{8,22})/i);
  return m ? (m[1] || m[2]) : '';
}

function parseQualityHeight(label) {
  const m = String(label || '').match(/(\d{3,4})p/i);
  return m ? parseInt(m[1], 10) : 0;
}

export function qualityBadgeFromHeight(h, fallback = 'HD') {
  if (h >= 2160) return '4K';
  if (h >= 1440) return '2K';
  if (h >= 1080) return 'FHD';
  if (h >= 720) return 'HD';
  if (h > 0) return 'SD';
  return fallback;
}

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
    const assetId = String(obj.xpv_asset_id || obj.asset_id || obj.video_id || '');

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

export function extractDashRepresentations(sourceText) {
  const videos = [];
  const audios = [];

  const normalized = String(sourceText || '')
    .replace(/\\u003C/gi, '<')
    .replace(/\\u003E/gi, '>')
    .replace(/\\u0026/gi, '&')
    .replace(/\\"/g, '"')
    .replace(/\\\//g, '/');

  // 1. DASH XML <Representation><BaseURL>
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
      audios.push({ url: stripFbByteRange(url), bandwidth, codecs, mime });
    } else if (mime.startsWith('video/') || height > 0 || rawLabel) {
      videos.push({
        url: stripFbByteRange(url),
        width,
        height: effectiveH,
        qualityLabel,
        bandwidth,
        codecs,
        mime,
      });
    }
  }

  // 2. Modern Facebook JSON `representations` with `"base_url":"https://..."`
  const jsonBaseUrlRe = /"base_url"\s*:\s*"(https?:\/\/[^"]+)"/gi;
  let jm;
  while ((jm = jsonBaseUrlRe.exec(normalized)) !== null) {
    const url = unescapeFbUrl(jm[1]);
    if (!url || !url.includes('fbcdn.net')) continue;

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

/**
 * Builds clean, STRICTLY-AUDIO-VERIFIED tracks from a single Facebook video object.
 * NEVER emits silent video-only tracks!
 * Only allows:
 *   (1) Progressive MP4 (Video + Audio built-in)
 *   (2) DASH Video + Audio pair (BOTH videoUrl & audioUrl non-empty — requires FFmpeg mux)
 *   (3) Audio-only (M4A)
 */
export function buildTracksFromFbObject(obj, idPrefix = 'fb') {
  const tracks = [];
  const seenUrls = new Set();
  const duration = Number(obj.duration || 0);

  // 1. Progressive streams (Video + Audio built-in — works everywhere, Browser OR Rust!)
  const progressiveList = [
    { url: obj.hdUrl, quality: 'HD · Video + Tiếng', height: 1080, badge: 'HD' },
    { url: obj.playableHdUrl, quality: 'HD · Video + Tiếng', height: 720, badge: 'HD' },
    ...(Array.isArray(obj.progressiveUrls) ? obj.progressiveUrls : []),
    { url: obj.sdUrl, quality: 'SD · Video + Tiếng', height: 480, badge: 'SD' },
    { url: obj.playableSdUrl, quality: 'SD · Video + Tiếng', height: 480, badge: 'SD' },
  ];

  for (const item of progressiveList) {
    const url = unescapeFbUrl(item?.url || '');
    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);
    tracks.push({
      id: `${idPrefix}_prog_${tracks.length}`,
      quality: item.quality || 'HD · Video + Tiếng',
      height: item.height || 720,
      ext: 'mp4',
      codec: 'MP4 · Có sẵn âm thanh',
      videoUrl: url,
      audioUrl: null,
      isDash: false,
      hasAudio: true,
      isAudioOnly: false,
      sizeBytes: Number(item.sizeBytes || 0),
      badge: item.badge || qualityBadgeFromHeight(item.height || 720, 'HD'),
      referer: 'https://www.facebook.com/',
    });
  }

  // 2. DASH representations (ONLY emit video tracks when a valid audio track ALSO exists!)
  let dashVideos = Array.isArray(obj.dashVideos) ? [...obj.dashVideos] : [];
  let dashAudios = Array.isArray(obj.dashAudios) ? [...obj.dashAudios] : [];

  const manifests = [];
  if (typeof obj.dashManifest === 'string' && obj.dashManifest) manifests.push(obj.dashManifest);
  if (Array.isArray(obj.dashManifests)) {
    for (const m of obj.dashManifests) {
      if (typeof m === 'string' && m) manifests.push(m);
    }
  }
  for (const mf of manifests) {
    const parsedDash = extractDashRepresentations(mf);
    dashVideos.push(...parsedDash.videos);
    dashAudios.push(...parsedDash.audios);
  }

  dashAudios.sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0));
  const bestAudio = dashAudios.find((a) => Boolean(unescapeFbUrl(a?.url || ''))) || null;
  const bestAudioUrl = bestAudio ? unescapeFbUrl(bestAudio.url) : '';

  if (bestAudioUrl) {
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
        codec: `${codecLabel} · Video + Tiếng (Rust FFmpeg)`,
        videoUrl: url,
        audioUrl: bestAudioUrl,
        isDash: true,
        hasAudio: true,
        isAudioOnly: false,
        sizeBytes: estBytes,
        badge: qualityBadgeFromHeight(h, 'HD'),
        referer: 'https://www.facebook.com/',
      });
    }

    // 3. Audio-only track (M4A)
    if (!seenUrls.has(bestAudioUrl)) {
      seenUrls.add(bestAudioUrl);
      tracks.push({
        id: `${idPrefix}_audio_${tracks.length}`,
        quality: 'Chỉ âm thanh (Gốc)',
        height: 0,
        ext: 'm4a',
        codec: 'AAC · Chỉ âm thanh',
        videoUrl: bestAudioUrl,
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

  // Sort: Progressive (always has audio!) & highest res first, audio-only last
  tracks.sort((a, b) => {
    if (Boolean(a.isAudioOnly) !== Boolean(b.isAudioOnly)) return a.isAudioOnly ? 1 : -1;
    if (b.height !== a.height) return b.height - a.height;
    return Number(a.isDash) - Number(b.isDash);
  });

  return tracks;
}

/**
 * Walks an actual parsed JavaScript object tree (GraphQL JSON / Relay `<script type="application/json">`).
 * Extracts EACH distinct Facebook video node with ITS OWN exact `videoId`, streams, title, author, thumbnail.
 * Impossible to cross-contaminate adjacent Reels!
 */
export function extractVideosFromJsonTree(root, out = [], inheritedCtx = {}) {
  if (!root || typeof root !== 'object') return out;
  const visited = new Set();

  function walk(node, ctx, depth) {
    if (!node || typeof node !== 'object' || depth > 45 || visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        walk(node[i], ctx, depth + 1);
      }
      return;
    }

    // Inherit story-level caption/author downwards into nested media/video nodes
    let nextCtx = ctx;
    const msgText =
      (typeof node.message?.text === 'string' && node.message.text) ||
      (typeof node.savable_description?.text === 'string' && node.savable_description.text) ||
      (typeof node.title?.text === 'string' && node.title.text) ||
      (typeof node.creation_story?.message?.text === 'string' && node.creation_story.message.text) ||
      '';
    const actorName =
      (typeof node.owner?.name === 'string' && node.owner.name) ||
      (Array.isArray(node.actors) && typeof node.actors[0]?.name === 'string' && node.actors[0].name) ||
      (typeof node.short_form_video_context?.video_owner?.name === 'string' && node.short_form_video_context.video_owner.name) ||
      '';
    const thumbUri =
      (typeof node.preferred_thumbnail?.image?.uri === 'string' && node.preferred_thumbnail.image.uri) ||
      (typeof node.preferred_thumbnail?.uri === 'string' && node.preferred_thumbnail.uri) ||
      (typeof node.thumbnailImage?.uri === 'string' && node.thumbnailImage.uri) ||
      (typeof node.first_frame_thumbnail === 'string' && node.first_frame_thumbnail) ||
      '';

    if (msgText || actorName || thumbUri) {
      nextCtx = {
        title: msgText ? cleanFbTitle(msgText) : ctx.title || '',
        author: actorName ? decodeHtmlEntities(actorName) : ctx.author || '',
        thumbnail: thumbUri ? unescapeFbUrl(thumbUri) : ctx.thumbnail || '',
      };
    }

    // Check if THIS exact object is a Video delivery node (self-contained!)
    const legacy = node.videoDeliveryLegacyFields || node;
    const deliveryResult =
      node.videoDeliveryResponseFragment?.videoDeliveryResponseResult ||
      node.videoDeliveryResponseResult ||
      null;

    const hdUrl =
      (typeof legacy.browser_native_hd_url === 'string' && legacy.browser_native_hd_url) ||
      (typeof node.browser_native_hd_url === 'string' && node.browser_native_hd_url) ||
      '';
    const playableHdUrl =
      (typeof legacy.playable_url_quality_hd === 'string' && legacy.playable_url_quality_hd) ||
      (typeof node.playable_url_quality_hd === 'string' && node.playable_url_quality_hd) ||
      (typeof node.hd_src === 'string' && node.hd_src) ||
      '';
    const sdUrl =
      (typeof legacy.browser_native_sd_url === 'string' && legacy.browser_native_sd_url) ||
      (typeof node.browser_native_sd_url === 'string' && node.browser_native_sd_url) ||
      '';
    const playableSdUrl =
      (typeof legacy.playable_url === 'string' && legacy.playable_url) ||
      (typeof node.playable_url === 'string' && node.playable_url) ||
      (typeof node.sd_src === 'string' && node.sd_src) ||
      '';

    const progressiveUrls = [];
    const rawProgArr = deliveryResult?.progressive_urls || node.progressive_urls;
    if (Array.isArray(rawProgArr)) {
      for (const p of rawProgArr) {
        const u = unescapeFbUrl(p?.progressive_url || p?.url || '');
        if (!u) continue;
        const q = String(p?.metadata?.quality || '').toUpperCase();
        const isHd = q === 'HD';
        progressiveUrls.push({
          url: u,
          quality: isHd ? 'HD · Video + Tiếng' : 'SD · Video + Tiếng',
          height: isHd ? 720 : 480,
          badge: isHd ? 'HD' : 'SD',
        });
      }
    }

    const dashManifests = [];
    const dashVideos = [];
    const dashAudios = [];

    for (const mfCandidate of [
      legacy.dash_manifest_xml_string,
      node.dash_manifest_xml_string,
      node.dash_manifest,
      node.manifest_xml,
    ]) {
      if (typeof mfCandidate === 'string' && mfCandidate.includes('BaseURL')) {
        dashManifests.push(mfCandidate);
      }
    }

    const rawDashArr = deliveryResult?.dash_manifests || node.dash_manifests;
    if (Array.isArray(rawDashArr)) {
      for (const dm of rawDashArr) {
        if (typeof dm?.manifest_xml === 'string' && dm.manifest_xml.includes('BaseURL')) {
          dashManifests.push(dm.manifest_xml);
        }
      }
    }

    const rawReps = deliveryResult?.representations || node.representations;
    if (Array.isArray(rawReps)) {
      for (const rep of rawReps) {
        const u = unescapeFbUrl(rep?.base_url || rep?.url || '');
        if (!u) continue;
        const mime = String(rep?.mime_type || '');
        const efg = decodeFbEfg(u);
        const isAudio = mime.startsWith('audio/') || Boolean(efg?.isAudio);
        if (isAudio) {
          dashAudios.push({
            url: stripFbByteRange(u),
            bandwidth: Number(rep?.bandwidth || 0),
            codecs: String(rep?.codecs || ''),
            mime: mime || 'audio/mp4',
          });
        } else {
          const w = Number(rep?.width || 0);
          const h = Number(rep?.height || 0);
          const shortSide = w > 0 && h > 0 ? Math.min(w, h) : h;
          const effH = efg?.height || shortSide || 720;
          dashVideos.push({
            url: stripFbByteRange(u),
            width: w,
            height: effH,
            qualityLabel: `${effH}p`,
            bandwidth: Number(rep?.bandwidth || 0),
            codecs: String(rep?.codecs || efg?.codec || ''),
            mime: mime || 'video/mp4',
          });
        }
      }
    }

    const hasOwnStreams = Boolean(
      hdUrl ||
        playableHdUrl ||
        sdUrl ||
        playableSdUrl ||
        progressiveUrls.length > 0 ||
        dashManifests.length > 0 ||
        dashVideos.length > 0
    );

    if (hasOwnStreams) {
      const vidId = String(
        node.video_id ||
          node.videoId ||
          node.videoID ||
          (typeof node.id === 'string' && /^\d{8,22}$/.test(node.id) ? node.id : '') ||
          (typeof node.legacy_id === 'string' && /^\d{8,22}$/.test(node.legacy_id) ? node.legacy_id : '') ||
          ''
      );
      const duration =
        typeof node.playable_duration_in_ms === 'number'
          ? Math.round(node.playable_duration_in_ms / 1000)
          : typeof node.length_in_second === 'number'
            ? Math.round(node.length_in_second)
            : 0;

      const tracks = buildTracksFromFbObject(
        {
          hdUrl,
          playableHdUrl,
          progressiveUrls,
          sdUrl,
          playableSdUrl,
          dashManifests,
          dashVideos,
          dashAudios,
          duration,
        },
        `fb_j${out.length}`
      );

      if (tracks.length > 0) {
        const efgAsset = decodeFbEfg(tracks[0].videoUrl)?.assetId || '';
        out.push({
          videoId: vidId || efgAsset || `fb_json_${out.length}`,
          assetId: efgAsset,
          platform: 'facebook',
          title: nextCtx.title || (nextCtx.author ? `Video của ${nextCtx.author}` : ''),
          author: nextCtx.author || '',
          thumbnail: nextCtx.thumbnail || '',
          duration,
          isVisible: false,
          isPlaying: false,
          capturedAt: Date.now(),
          source: 'json',
          tracks,
        });
      }
      // Do not descend into delivery children already parsed on this node, but still walk sibling story attachments if any
      for (const [k, v] of Object.entries(node)) {
        if (
          k === 'videoDeliveryResponseFragment' ||
          k === 'videoDeliveryResponseResult' ||
          k === 'videoDeliveryLegacyFields' ||
          k === 'progressive_urls' ||
          k === 'dash_manifests' ||
          k === 'representations'
        ) {
          continue;
        }
        if (v && typeof v === 'object') walk(v, nextCtx, depth + 1);
      }
      return;
    }

    for (const v of Object.values(node)) {
      if (v && typeof v === 'object') {
        walk(v, nextCtx, depth + 1);
      }
    }
  }

  walk(root, inheritedCtx, 0);
  return out;
}

/**
 * Extracts valid JSON blobs from Facebook HTML (`<script type="application/json">`) or NDJSON GraphQL responses
 * and walks each JSON tree cleanly — zero cross-video bleed!
 */
export function parseFacebookJsonBlobs(rawText) {
  const text = String(rawText || '');
  const extracted = [];

  // 1. HTML `<script type="application/json">...</script>` blocks
  const scriptRe = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi;
  let sm;
  let foundScripts = false;
  while ((sm = scriptRe.exec(text)) !== null) {
    foundScripts = true;
    const body = sm[1];
    if (
      !body ||
      (!body.includes('progressive_url') &&
        !body.includes('browser_native_') &&
        !body.includes('playable_url') &&
        !body.includes('dash_manifest') &&
        !body.includes('manifest_xml') &&
        !body.includes('BaseURL'))
    ) {
      continue;
    }
    try {
      const parsed = JSON.parse(body);
      extractVideosFromJsonTree(parsed, extracted);
    } catch {}
  }

  // 2. Raw JSON or NDJSON (GraphQL fetch/XHR responses, stripped of Facebook's `for (;;);` prefix)
  if (!foundScripts) {
    const cleaned = text.replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '');
    const lines = cleaned.split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) continue;
      if (
        !trimmed.includes('progressive_url') &&
        !trimmed.includes('browser_native_') &&
        !trimmed.includes('playable_url') &&
        !trimmed.includes('dash_manifest') &&
        !trimmed.includes('manifest_xml') &&
        !trimmed.includes('BaseURL')
      ) {
        continue;
      }
      try {
        const parsed = JSON.parse(trimmed);
        extractVideosFromJsonTree(parsed, extracted);
      } catch {}
    }
  }

  return extracted;
}

/**
 * Groups live network-sniffed `fbcdn.net` streams by exact `xpv_asset_id`.
 * STRICT AUDIO RULE: Never emits a silent video-only track!
 */
export function groupSniffedFbStreams(entries = []) {
  const byAsset = new Map();

  for (const entry of entries) {
    const rawUrl = entry?.url || '';
    if (!rawUrl || !rawUrl.includes('fbcdn.net')) continue;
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
        latestTs: entry.timestamp || Date.now(),
        videos: new Map(),
        audios: new Map(),
        progressives: new Map(),
      };
      byAsset.set(assetKey, group);
    }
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
      if (!prev || streamInfo.sizeBytes > prev.sizeBytes) group.audios.set(urlPathKey, streamInfo);
    } else if (isProgressive) {
      const prev = group.progressives.get(urlPathKey);
      if (!prev || streamInfo.sizeBytes > prev.sizeBytes) group.progressives.set(urlPathKey, streamInfo);
    } else {
      const prev = group.videos.get(urlPathKey);
      if (!prev || streamInfo.sizeBytes > prev.sizeBytes || streamInfo.height > prev.height) {
        group.videos.set(urlPathKey, streamInfo);
      }
    }
  }

  const groups = Array.from(byAsset.values()).sort((a, b) => b.latestTs - a.latestTs);
  const results = [];

  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const audioList = Array.from(g.audios.values()).sort((a, b) => b.sizeBytes - a.sizeBytes);
    const bestAudio = audioList[0] || null;

    // STRICT AUDIO RULE: Skip video-only DASH groups that don't have a matching audio track or progressive stream!
    if (g.progressives.size === 0 && !bestAudio) continue;

    const tracks = [];
    const seenTrackUrls = new Set();

    const progList = Array.from(g.progressives.values()).sort(
      (a, b) => b.height - a.height || b.sizeBytes - a.sizeBytes
    );
    for (const p of progList) {
      if (seenTrackUrls.has(p.url)) continue;
      seenTrackUrls.add(p.url);
      tracks.push({
        id: `snfb_${i}_prog_${tracks.length}`,
        quality: p.height >= 720 ? `${p.height}p · Video + Tiếng` : 'SD · Video + Tiếng',
        height: p.height,
        ext: 'mp4',
        codec: `${p.codec} · Có sẵn âm thanh`,
        videoUrl: p.url,
        audioUrl: null,
        isDash: false,
        hasAudio: true,
        isAudioOnly: false,
        sizeBytes: p.sizeBytes,
        badge: qualityBadgeFromHeight(p.height, 'MP4'),
        referer: 'https://www.facebook.com/',
      });
    }

    if (bestAudio) {
      const vidList = Array.from(g.videos.values()).sort(
        (a, b) => b.height - a.height || b.sizeBytes - a.sizeBytes
      );
      const seenHeights = new Set();
      for (const v of vidList) {
        if (seenTrackUrls.has(v.url)) continue;
        const hKey = `${v.height}_${v.codec}`;
        if (seenHeights.has(hKey)) continue;
        seenHeights.add(hKey);
        seenTrackUrls.add(v.url);

        tracks.push({
          id: `snfb_${i}_dash_${tracks.length}`,
          quality: v.height > 0 ? `${v.height}p` : 'HD',
          height: v.height || 720,
          ext: 'mp4',
          codec: `${v.codec} · Video + Tiếng (Rust FFmpeg)`,
          videoUrl: v.url,
          audioUrl: bestAudio.url,
          isDash: true,
          hasAudio: true,
          isAudioOnly: false,
          sizeBytes: v.sizeBytes + bestAudio.sizeBytes,
          badge: qualityBadgeFromHeight(v.height, 'HD'),
          referer: 'https://www.facebook.com/',
        });
      }

      if (!seenTrackUrls.has(bestAudio.url)) {
        tracks.push({
          id: `snfb_${i}_audio`,
          quality: 'Chỉ âm thanh (Gốc)',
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
    }

    if (tracks.length === 0) continue;

    results.push({
      videoId: g.assetId || `fb_net_${i}`,
      assetId: g.assetId || '',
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
 * Multi-video extractor:
 *  1) First tries exact JSON tree parsing (`parseFacebookJsonBlobs`) — ZERO cross-video contamination!
 *  2) Falls back to tight regex extraction ONLY if raw text wasn't valid JSON (e.g. partial pasted snippet).
 */
export function parseFacebookMultiVideos(rawText, metaHints = {}) {
  const text = String(rawText || '');
  const verificationRequired = detectFacebookVerificationGate(text);

  // Deduplicate JSON-tree extracted videos by exact videoId / assetId
  const jsonVideos = parseFacebookJsonBlobs(text);
  if (jsonVideos.length > 0) {
    const byKey = new Map();
    for (const v of jsonVideos) {
      const k = v.videoId || v.assetId || v.tracks[0]?.videoUrl?.split('?')[0];
      if (!k) continue;
      const prev = byKey.get(k);
      if (!prev) {
        byKey.set(k, v);
      } else {
        if (!prev.title && v.title) prev.title = v.title;
        if (!prev.author && v.author) prev.author = v.author;
        if (!prev.thumbnail && v.thumbnail) prev.thumbnail = v.thumbnail;
        if (!prev.duration && v.duration) prev.duration = v.duration;
        const seenU = new Set(prev.tracks.map((t) => t.videoUrl.split('?')[0]));
        for (const t of v.tracks) {
          const p = t.videoUrl.split('?')[0];
          if (!seenU.has(p)) {
            seenU.add(p);
            prev.tracks.push(t);
          }
        }
        prev.tracks.sort((a, b) => {
          if (Boolean(a.isAudioOnly) !== Boolean(b.isAudioOnly)) return a.isAudioOnly ? 1 : -1;
          if (b.height !== a.height) return b.height - a.height;
          return Number(a.isDash) - Number(b.isDash);
        });
      }
    }

    const deduped = Array.from(byKey.values());
    deduped.forEach((v, idx) => {
      if (!v.title) v.title = cleanFbTitle(metaHints.title) || `Video Facebook #${idx + 1}`;
      if (!v.thumbnail && deduped.length === 1 && metaHints.thumbnail) v.thumbnail = metaHints.thumbnail;
    });

    return {
      platform: 'facebook',
      verificationRequired,
      videos: deduped,
    };
  }

  // Fallback for partial non-JSON HTML snippets (single video Ctrl+U snippet)
  const hdUrl = (text.match(/"browser_native_hd_url"\s*:\s*"([^"]+)"/) || [])[1] || '';
  const playableHdUrl =
    (text.match(/"playable_url_quality_hd"\s*:\s*"([^"]+)"/) || [])[1] ||
    (text.match(/"hd_src"\s*:\s*"([^"]+)"/) || [])[1] ||
    '';
  const sdUrl = (text.match(/"browser_native_sd_url"\s*:\s*"([^"]+)"/) || [])[1] || '';
  const playableSdUrl =
    (text.match(/"playable_url"\s*:\s*"([^"]+)"/) || [])[1] ||
    (text.match(/"sd_src"\s*:\s*"([^"]+)"/) || [])[1] ||
    '';
  const progressiveUrls = [];
  const progRe = /"progressive_url"\s*:\s*"([^"]+)"/g;
  let pm;
  while ((pm = progRe.exec(text)) !== null) {
    const u = unescapeFbUrl(pm[1]);
    if (!u) continue;
    const after = text.slice(pm.index, pm.index + 240);
    const isHd = /"quality"\s*:\s*"HD"/i.test(after);
    progressiveUrls.push({
      url: u,
      quality: isHd ? 'HD · Video + Tiếng' : 'SD · Video + Tiếng',
      height: isHd ? 720 : 480,
      badge: isHd ? 'HD' : 'SD',
    });
  }
  const durMs = (text.match(/"playable_duration_in_ms"\s*:\s*(\d+)/) || [])[1];
  const duration = durMs ? Math.round(parseInt(durMs, 10) / 1000) : Number(metaHints.duration || 0);

  const tracks = buildTracksFromFbObject(
    { hdUrl, playableHdUrl, progressiveUrls, sdUrl, playableSdUrl, dashManifest: text, duration },
    'fb_fallback'
  );

  const videos =
    tracks.length > 0
      ? [
          {
            videoId: extractFbVideoIdFromUrl(metaHints.pageUrl || '') || 'fb_0',
            assetId: decodeFbEfg(tracks[0].videoUrl)?.assetId || '',
            platform: 'facebook',
            title: cleanFbTitle(metaHints.title) || 'Video Facebook',
            author: metaHints.author || '',
            thumbnail: metaHints.thumbnail || '',
            duration,
            isVisible: false,
            isPlaying: false,
            capturedAt: Date.now(),
            tracks,
          },
        ]
      : [];

  return {
    platform: 'facebook',
    verificationRequired,
    videos,
  };
}

export function parseFacebookSource(rawText, metaHints = {}) {
  const multi = parseFacebookMultiVideos(rawText, metaHints);

  const text = String(rawText || '');
  const ogTitle = (text.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i) || [])[1];
  const titleTag = (text.match(/<title[^>]*>([^<]+)<\/title>/i) || [])[1];
  const ogImg = (text.match(/<meta\s+property="og:image"\s+content="([^"]+)"/i) || [])[1];
  const pageTitle = cleanFbTitle(metaHints.title || ogTitle || titleTag || '');
  const pageThumb = unescapeFbUrl(metaHints.thumbnail || ogImg || '');

  const urlVideoId = extractFbVideoIdFromUrl(metaHints.pageUrl || '');
  const primary =
    (urlVideoId && multi.videos.find((v) => v.videoId === urlVideoId || v.assetId === urlVideoId)) ||
    multi.videos[0] ||
    null;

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
