/**
 * Pure local parser for YouTube ytInitialPlayerResponse.
 * Distinguishes direct progressive/DASH streams vs ciphered streams (handled via Rust + yt-dlp).
 */

function parseCodec(mimeType = '') {
  const m = String(mimeType);
  if (/av01/i.test(m)) return 'AV1';
  if (/vp0?9/i.test(m)) return 'VP9';
  if (/avc1/i.test(m)) return 'H.264';
  if (/mp4a/i.test(m)) return 'AAC';
  if (/opus/i.test(m)) return 'Opus';
  return 'MP4';
}

export function parseYouTubePlayerResponse(playerResponse, pageUrl = '', metaHints = {}) {
  const details = playerResponse?.videoDetails || {};
  const playability = playerResponse?.playabilityStatus || {};
  const streaming = playerResponse?.streamingData || {};

  const statusStr = String(playability.status || '').toUpperCase();
  const verificationRequired =
    statusStr === 'LOGIN_REQUIRED' ||
    /sign in to confirm|not a bot|captcha/i.test(String(playability.reason || ''));

  const title = details.title || metaHints.title || 'Video YouTube';
  const author = details.author || metaHints.author || '';
  const duration = Number(details.lengthSeconds || metaHints.duration || 0);
  const thumbs = details.thumbnail?.thumbnails || [];
  const thumbnail =
    (thumbs.length > 0 ? thumbs[thumbs.length - 1].url : '') ||
    (details.videoId ? `https://i.ytimg.com/vi/${details.videoId}/hqdefault.jpg` : metaHints.thumbnail || '');

  const formats = Array.isArray(streaming.formats) ? streaming.formats : [];
  const adaptive = Array.isArray(streaming.adaptiveFormats) ? streaming.adaptiveFormats : [];

  const tracks = [];

  // Best M4A / AAC audio for lossless MP4 muxing
  const audioFormats = adaptive
    .filter((f) => String(f.mimeType || '').startsWith('audio/'))
    .sort((a, b) => {
      const aM4a = /audio\/mp4/i.test(a.mimeType || '') ? 1 : 0;
      const bM4a = /audio\/mp4/i.test(b.mimeType || '') ? 1 : 0;
      if (bM4a !== aM4a) return bM4a - aM4a;
      return (b.bitrate || 0) - (a.bitrate || 0);
    });
  const bestAudio = audioFormats[0] || null;
  const bestAudioUrl = bestAudio?.url || null;

  // 1. Progressive formats (video + audio combined)
  for (const f of formats) {
    const height = Number(f.height || 0);
    const label = f.qualityLabel || (height ? `${height}p` : 'Tiêu chuẩn');
    const directUrl = f.url || null;
    tracks.push({
      id: `yt_prog_${f.itag}`,
      quality: label,
      height,
      ext: 'mp4',
      codec: `${parseCodec(f.mimeType)} · Có âm thanh`,
      videoUrl: directUrl,
      audioUrl: null,
      pageUrl,
      formatId: String(f.itag),
      isDash: false,
      hasAudio: true,
      viaYtdlp: !directUrl,
      sizeBytes: Number(f.contentLength || 0) || (duration && f.bitrate ? Math.round((f.bitrate * duration) / 8) : 0),
      badge: height >= 720 ? 'HD' : 'MP4',
      referer: 'https://www.youtube.com/',
    });
  }

  // 2. Adaptive HD/4K video formats (deduplicated per qualityLabel, preferring MP4/H.264 or highest bitrate)
  const videoAdaptive = adaptive.filter((f) => String(f.mimeType || '').startsWith('video/'));
  const byLabel = new Map();
  for (const f of videoAdaptive) {
    const height = Number(f.height || 0);
    if (height < 480) continue;
    const label = f.qualityLabel || `${height}p`;
    const prev = byLabel.get(label);
    const isMp4 = /video\/mp4/i.test(f.mimeType || '');
    const prevMp4 = prev ? /video\/mp4/i.test(prev.mimeType || '') : false;
    if (!prev || (isMp4 && !prevMp4) || (isMp4 === prevMp4 && (f.bitrate || 0) > (prev.bitrate || 0))) {
      byLabel.set(label, f);
    }
  }

  for (const f of byLabel.values()) {
    const height = Number(f.height || 0);
    const label = f.qualityLabel || `${height}p`;
    const directUrl = f.url || null;
    const canDirectMux = Boolean(directUrl && bestAudioUrl);
    const vBytes = Number(f.contentLength || 0) || (duration && f.bitrate ? Math.round((f.bitrate * duration) / 8) : 0);
    const aBytes =
      Number(bestAudio?.contentLength || 0) ||
      (duration && bestAudio?.bitrate ? Math.round((bestAudio.bitrate * duration) / 8) : 0);

    const badge =
      height >= 2160 ? '4K' : height >= 1440 ? '2K' : height >= 1080 ? 'FHD' : 'HD';

    tracks.push({
      id: `yt_dash_${f.itag}`,
      quality: label,
      height,
      ext: /video\/webm/i.test(f.mimeType || '') && !canDirectMux ? 'webm' : 'mp4',
      codec: canDirectMux
        ? `${parseCodec(f.mimeType)} · DASH + FFmpeg`
        : `${parseCodec(f.mimeType)} · Rust + yt-dlp`,
      videoUrl: canDirectMux ? directUrl : null,
      audioUrl: canDirectMux ? bestAudioUrl : null,
      pageUrl,
      formatId: bestAudio ? `${f.itag}+${bestAudio.itag}/bv[height<=${height}]+ba/b` : `bv[height<=${height}]+ba/b`,
      isDash: true,
      hasAudio: true,
      viaYtdlp: !canDirectMux,
      sizeBytes: vBytes + aBytes,
      badge,
      referer: 'https://www.youtube.com/',
    });
  }

  // 3. Audio-only track
  if (bestAudio) {
    const directAudio = bestAudio.url || null;
    tracks.push({
      id: `yt_audio_${bestAudio.itag}`,
      quality: 'Âm thanh gốc',
      height: 0,
      ext: /mp4/i.test(bestAudio.mimeType || '') ? 'm4a' : 'webm',
      codec: `${parseCodec(bestAudio.mimeType)} · Chỉ âm thanh`,
      videoUrl: directAudio,
      audioUrl: null,
      pageUrl,
      formatId: 'ba/bestaudio',
      isDash: false,
      hasAudio: true,
      isAudioOnly: true,
      viaYtdlp: !directAudio,
      sizeBytes: Number(bestAudio.contentLength || 0) || (duration && bestAudio.bitrate ? Math.round((bestAudio.bitrate * duration) / 8) : 0),
      badge: 'AUDIO',
      referer: 'https://www.youtube.com/',
    });
  }

  // Fallback presets when YouTube hides streamingData but pageUrl is valid
  if (tracks.length === 0 && pageUrl && !verificationRequired) {
    for (const preset of [
      { quality: '1080p Full HD', height: 1080, fmt: 'bv*[height<=1080]+ba/b', badge: 'FHD' },
      { quality: '720p HD', height: 720, fmt: 'bv*[height<=720]+ba/b', badge: 'HD' },
      { quality: 'Âm thanh gốc', height: 0, fmt: 'ba/bestaudio', badge: 'M4A', isAudioOnly: true, ext: 'm4a' },
    ]) {
      tracks.push({
        id: `yt_preset_${preset.height}`,
        quality: preset.quality,
        height: preset.height,
        ext: preset.ext || 'mp4',
        codec: 'Tự động · Rust + yt-dlp',
        videoUrl: null,
        audioUrl: null,
        pageUrl,
        formatId: preset.fmt,
        isDash: !preset.isAudioOnly,
        hasAudio: true,
        isAudioOnly: Boolean(preset.isAudioOnly),
        viaYtdlp: true,
        sizeBytes: 0,
        badge: preset.badge,
        referer: 'https://www.youtube.com/',
      });
    }
  }

  tracks.sort((a, b) => {
    if (Boolean(a.isAudioOnly) !== Boolean(b.isAudioOnly)) return a.isAudioOnly ? 1 : -1;
    if (b.height !== a.height) return b.height - a.height;
    return Number(Boolean(a.viaYtdlp)) - Number(Boolean(b.viaYtdlp));
  });

  return {
    platform: 'youtube',
    title,
    author,
    thumbnail,
    duration,
    verificationRequired,
    tracks,
  };
}
