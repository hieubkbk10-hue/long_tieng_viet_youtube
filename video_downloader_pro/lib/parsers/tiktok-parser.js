/**
 * Pure local parser for TikTok (__UNIVERSAL_DATA_FOR_REHYDRATION__, SIGI_STATE, active video DOM & sniffed CDN).
 */

export function parseTikTokData(universalData, sigiState, domVideos = [], pageUrl = '', metaHints = {}) {
  const tracks = [];
  const seen = new Set();

  let title = metaHints.title || '';
  let author = metaHints.author || '';
  let thumbnail = metaHints.thumbnail || '';
  let duration = Number(metaHints.duration || 0);

  // Extract from __UNIVERSAL_DATA_FOR_REHYDRATION__
  const defaultScope = universalData?.__DEFAULT_SCOPE__ || {};
  const itemStruct =
    defaultScope['webapp.video-detail']?.itemInfo?.itemStruct ||
    (sigiState?.ItemModule ? Object.values(sigiState.ItemModule)[0] : null);

  if (itemStruct) {
    title = itemStruct.desc || title || 'Video TikTok';
    author = itemStruct.author?.nickname || itemStruct.author?.uniqueId || author;
    thumbnail = itemStruct.video?.cover || itemStruct.video?.originCover || thumbnail;
    duration = Number(itemStruct.video?.duration || duration || 0);

    const v = itemStruct.video || {};
    const candidates = [];

    if (Array.isArray(v.bitrateInfo)) {
      for (const br of v.bitrateInfo) {
        const urls = br.PlayAddr?.UrlList || [];
        const url = urls.find((u) => typeof u === 'string' && u.startsWith('http'));
        if (url) {
          candidates.push({
            url,
            height: Number(br.PlayAddr?.Height || v.height || 1080),
            quality: br.GearName || `${br.PlayAddr?.Height || v.height || 1080}p`,
            codec: br.CodecType === 'h265_hvc1' ? 'HEVC · Không logo' : 'H.264 · Không logo',
            sizeBytes: Number(br.PlayAddr?.DataSize || 0),
          });
        }
      }
    }

    const directPlay = v.playAddr || v.downloadAddr;
    if (typeof directPlay === 'string' && directPlay.startsWith('http')) {
      candidates.push({
        url: directPlay,
        height: Number(v.height || 1080),
        quality: v.height ? `${v.height}p (Gốc)` : 'HD (Gốc)',
        codec: 'MP4 · Có âm thanh',
        sizeBytes: 0,
      });
    }

    candidates.sort((a, b) => b.height - a.height || b.sizeBytes - a.sizeBytes);
    for (const c of candidates) {
      if (seen.has(c.url)) continue;
      seen.add(c.url);
      const qLabel = c.height >= 1080 ? '1080p HD' : c.height >= 720 ? '720p HD' : `${c.height || 540}p`;
      tracks.push({
        id: `tt_meta_${tracks.length}`,
        quality: qLabel,
        height: c.height || 720,
        ext: 'mp4',
        codec: c.codec,
        videoUrl: c.url,
        audioUrl: null,
        pageUrl,
        isDash: false,
        hasAudio: true,
        sizeBytes: c.sizeBytes,
        badge: c.height >= 1080 ? 'FHD' : 'HD',
        referer: 'https://www.tiktok.com/',
      });
    }
  }

  // Merge active <video> elements from DOM (works reliably on For You feed & modal player!)
  for (const dv of domVideos || []) {
    if (!dv?.url || !dv.url.startsWith('http') || seen.has(dv.url)) continue;
    seen.add(dv.url);
    const h = Number(dv.height || 720);
    tracks.push({
      id: `tt_dom_${tracks.length}`,
      quality: h >= 1080 ? '1080p (Đang phát)' : h >= 720 ? '720p (Đang phát)' : 'Video đang phát',
      height: h,
      ext: 'mp4',
      codec: 'MP4 · Luồng đang phát',
      videoUrl: dv.url,
      audioUrl: null,
      pageUrl,
      isDash: false,
      hasAudio: true,
      sizeBytes: 0,
      badge: 'LIVE',
      referer: 'https://www.tiktok.com/',
    });
  }

  return {
    platform: 'tiktok',
    title: title || 'Video TikTok',
    author,
    thumbnail,
    duration,
    verificationRequired: false,
    tracks,
  };
}
