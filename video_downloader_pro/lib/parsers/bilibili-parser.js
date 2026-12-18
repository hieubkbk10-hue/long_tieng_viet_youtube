/**
 * Pure local parser for Bilibili (__playinfo__ & __INITIAL_STATE__).
 * Supports DASH (4K/1080P60/1080P+/1080P/720P/480P/360P + Hi-Res/192K audio) and durl fallback.
 */

const QN_LABELS = {
  127: { label: '8K Ultra', height: 4320, badge: '8K' },
  126: { label: 'Dolby Vision', height: 2160, badge: 'DV' },
  125: { label: '4K HDR', height: 2160, badge: 'HDR' },
  120: { label: '4K UHD', height: 2160, badge: '4K' },
  116: { label: '1080p60', height: 1080, badge: '60FPS' },
  112: { label: '1080p+ Bitrate cao', height: 1080, badge: 'FHD+' },
  80: { label: '1080p', height: 1080, badge: 'FHD' },
  64: { label: '720p', height: 720, badge: 'HD' },
  32: { label: '480p', height: 480, badge: 'SD' },
  16: { label: '360p', height: 360, badge: 'SD' },
};

function codecName(codecs = '', codecid = 0) {
  const c = String(codecs).toLowerCase();
  if (c.startsWith('av01') || codecid === 13) return 'AV1';
  if (c.startsWith('hev') || c.startsWith('hvc') || codecid === 12) return 'HEVC';
  return 'H.264';
}

export function parseBilibiliData(playinfo, initialState, metaHints = {}) {
  const videoData = initialState?.videoData || {};
  const title = videoData.title || metaHints.title || 'Video Bilibili';
  const author = videoData.owner?.name || metaHints.author || '';
  const thumbnail = (videoData.pic || metaHints.thumbnail || '').replace(/^http:\/\//, 'https://');
  const duration = Number(playinfo?.data?.dash?.duration || videoData.duration || metaHints.duration || 0);

  const data = playinfo?.data || playinfo?.result || {};
  const tracks = [];

  if (data.dash && Array.isArray(data.dash.video)) {
    const audioList = [
      ...(data.dash.flac?.audio ? [data.dash.flac.audio] : []),
      ...(Array.isArray(data.dash.dolby?.audio) ? data.dash.dolby.audio : []),
      ...(Array.isArray(data.dash.audio) ? data.dash.audio : []),
    ]
      .filter((a) => a && (a.baseUrl || a.base_url))
      .sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0));

    const bestAudio = audioList[0] || null;
    const bestAudioUrl = bestAudio ? (bestAudio.baseUrl || bestAudio.base_url) : null;

    // Group by quality id, prefer H.264 (codecid 7) or HEVC (12) for best compatibility
    const byQn = new Map();
    for (const v of data.dash.video) {
      const url = v.baseUrl || v.base_url;
      if (!url) continue;
      const qn = Number(v.id || 0);
      const existing = byQn.get(qn);
      // Prefer H.264 (7) for universal playback, otherwise highest bandwidth
      if (!existing || (v.codecid === 7 && existing.codecid !== 7)) {
        byQn.set(qn, v);
      }
    }

    const sortedVideos = Array.from(byQn.values()).sort(
      (a, b) => (b.height || 0) - (a.height || 0) || (b.bandwidth || 0) - (a.bandwidth || 0)
    );

    // STRICT AUDIO RULE: Only emit DASH video tracks when a valid audio track exists for muxing!
    if (bestAudioUrl) {
      for (const v of sortedVideos) {
        const url = v.baseUrl || v.base_url;
        const qnInfo = QN_LABELS[v.id] || {
          label: v.height ? `${v.height}p` : `QN ${v.id}`,
          height: v.height || 720,
          badge: v.height >= 1080 ? 'FHD' : 'HD',
        };
        const estBytes =
          duration > 0 && v.bandwidth > 0
            ? Math.round(((v.bandwidth + (bestAudio?.bandwidth || 0)) * duration) / 8)
            : 0;

        tracks.push({
          id: `bili_dash_${v.id}_${v.codecid || 0}`,
          quality: qnInfo.label,
          height: v.height || qnInfo.height,
          ext: 'mp4',
          codec: `${codecName(v.codecs, v.codecid)} · Video + Tiếng (Rust FFmpeg)`,
          videoUrl: url,
          audioUrl: bestAudioUrl,
          isDash: true,
          hasAudio: true,
          isAudioOnly: false,
          sizeBytes: estBytes,
          badge: qnInfo.badge,
          referer: 'https://www.bilibili.com/',
        });
      }

      tracks.push({
        id: `bili_audio_${bestAudio.id || 0}`,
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
        referer: 'https://www.bilibili.com/',
      });
    }
  } else if (Array.isArray(data.durl) && data.durl.length > 0) {
    const first = data.durl[0];
    if (first?.url) {
      tracks.push({
        id: 'bili_durl_0',
        quality: 'Video tiêu chuẩn',
        height: 720,
        ext: 'mp4',
        codec: 'MP4 · Có âm thanh',
        videoUrl: first.url,
        audioUrl: null,
        isDash: false,
        hasAudio: true,
        sizeBytes: Number(first.size || 0),
        badge: 'MP4',
        referer: 'https://www.bilibili.com/',
      });
    }
  }

  return {
    platform: 'bilibili',
    title,
    author,
    thumbnail,
    duration,
    verificationRequired: false,
    tracks,
  };
}
