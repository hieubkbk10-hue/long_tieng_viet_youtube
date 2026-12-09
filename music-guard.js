// Music Guard 3 lớp: nhận diện video âm nhạc, lọc câu nhạc/lời hát (kể cả AI tag), và nhả âm gốc 100%
(() => {
  'use strict';

  const MUSICAL_NOTE_RE = /[♪♫♬♩🎵🎶]/;

  const NOISE_BRACKET_RE = /^(?:\[[^\]]*\]|\([^)]*\)|[♪♫♬♩🎵🎶\s\-_.,!?…~*]+)$/i;

  const SOUND_TAG_RE = /^(?:music|background\s+music|upbeat\s+music|soft\s+music|dramatic\s+music|instrumental|singing|song|humming|whistling|rapping|applause|cheering|laughter|laughing|clapping|gasp|sigh|chuckle|groan|screaming|crying|coughing|silence|inaudible|foreign|beat|melody|chime|bell|siren|alarm|tiếng\s*nhạc|âm\s*nhạc|nhạc\s*nền|nhạc|ca\s*hát|hát|vỗ\s*tay|tiếng\s*cười|cười|hò\s*reo|音楽|歌|拍手|笑い|음악|노래|박수|웃음|音乐|歌声|掌声|笑声)$/i;

  const MUSIC_TAG_HINT_RE = /\b(?:music|singing|song|instrumental|melody|rapping|humming|beat|chorus|vocals|bgm|nhạc|âm\s*nhạc|ca\s*hát)\b|音楽|음악|音乐/i;

  const VOCALIZATION_RE = /^(?:(?:la|na|da|oh|ooh|oooh|ah|aah|uh|eh|hey|yeah|yea|woah|whoa|hmm|mm|mmm|sha|ba|do|du|yo|ay|ayy|ha|heh|wo+)(?:[\s,\-!~]+|$)){2,}$/i;

  const TALK_OVERRIDE_TITLE_RE = /\b(?:interview|podcast|review|reaction|reacts|tutorial|lesson|how\s+to|explained|documentary|breakdown|behind\s+the\s+scenes|making\s+of|analysis|commentary|talk|speech|lecture|vlog|unboxing|guide|phân\s*tích|hướng\s*dẫn|phỏng\s*vấn|đánh\s*giá|giải\s*thích|bình\s*luận)\b/i;

  const STRONG_MUSIC_TITLE_RE = /\b(?:official\s+(?:music\s+)?video|official\s+mv|official\s+audio|official\s+lyric(?:s)?(?:\s+video)?|lyric(?:s)?\s+video|karaoke|instrumental\s+version|music\s+video|lofi\s+hip\s+hop|1\s*hour\s+(?:loop|version)|full\s+album|playlist\s+nhạc|mv\s+official|nhạc\s+chill|nhạc\s+lofi)\b/i;

  const SOFT_MUSIC_TITLE_RE = /\b(?:mv|lyrics?|audio|acoustic|remix|cover|ost|feat\.?|ft\.?|live\s+performance|music|song|beat|mashup|nightcore|slowed|reverb|sped\s+up)\b/i;

  const MUSIC_CHANNEL_RE = /(?:\s-\sTopic$|VEVO$|Official\s+Music|Records$|Music$)/i;

  const MUSIC_CHAPTER_RE = /^(?:intro\s*music|outro\s*music|music|bgm|background\s*music|song|chorus|instrumental|nhạc\s*nền|nhạc\s*mở\s*đầu|nhạc\s*kết)$/i;

  const AI_SKIP_MUSIC_RE = /^(?:\[?\s*skip[_\s-]*music\s*\]?|\[?\s*music\s*\]?|[♪♫♬🎵🎶]+)$/i;

  function isAiSkipMusicLine(text) {
    const s = String(text || '').trim();
    if (!s) return true;
    return AI_SKIP_MUSIC_RE.test(s);
  }

  function findChapterAt(chapters, sec) {
    if (!Array.isArray(chapters) || !chapters.length) return null;
    let current = null;
    for (const ch of chapters) {
      if (typeof ch.start === 'number' && ch.start <= sec) {
        current = ch;
      } else {
        break;
      }
    }
    return current;
  }

  // Lớp 1A: Kiểm tra metadata cấp video (YouTube category, musicVideoType, kênh, tiêu đề)
  function detectMusicVideo(info) {
    if (!info) return { isMusic: false, reason: '', confidence: 0 };

    const title = String(info.title || '').trim();
    const author = String(info.author || '').trim();
    const category = String(info.category || '').trim().toLowerCase();
    const musicVideoType = String(info.musicVideoType || '').trim();
    const isTalk = TALK_OVERRIDE_TITLE_RE.test(title);

    if (musicVideoType && !isTalk) {
      return { isMusic: true, reason: 'YouTube Music Video', confidence: 0.98 };
    }

    if (/\s-\sTopic$/i.test(author)) {
      return { isMusic: true, reason: 'Kênh âm nhạc Topic', confidence: 0.97 };
    }

    if (/VEVO$/i.test(author) && !isTalk) {
      return { isMusic: true, reason: 'Kênh âm nhạc VEVO', confidence: 0.95 };
    }

    if (STRONG_MUSIC_TITLE_RE.test(title) && !isTalk) {
      return { isMusic: true, reason: 'Video MV / Lyrics / Nhạc', confidence: 0.92 };
    }

    if (category === 'music' && !isTalk) {
      if (MUSIC_CHANNEL_RE.test(author) || SOFT_MUSIC_TITLE_RE.test(title)) {
        return { isMusic: true, reason: 'Danh mục Âm nhạc', confidence: 0.88 };
      }
      // Shorts ở danh mục Music thường là clip nhạc thuần nếu tiêu đề ngắn/có hashtag nhạc
      if (info.isShorts && /#(?:music|song|nhac|singing|cover|remix|karaoke|lyrics|mv)\b/i.test(title)) {
        return { isMusic: true, reason: 'Shorts âm nhạc', confidence: 0.85 };
      }
    }

    return { isMusic: false, reason: '', confidence: 0 };
  }

  // Lớp 1B: Kiểm tra tỉ lệ nhạc/lời hát trong toàn bộ phụ đề video
  function detectMusicFromStats(stats, info) {
    if (!stats || stats.total < 4) return { isMusic: false, reason: '', confidence: 0 };
    const ratio = stats.musicCues / stats.total;
    const isTalk = info && TALK_OVERRIDE_TITLE_RE.test(String(info.title || ''));
    if (isTalk) return { isMusic: false, reason: '', confidence: 0 };

    if (stats.total >= 5 && ratio >= 0.55) {
      return { isMusic: true, reason: 'Phụ đề chủ yếu là nhạc/lời hát', confidence: 0.9 };
    }
    if (info && String(info.category || '').toLowerCase() === 'music' && ratio >= 0.35) {
      return { isMusic: true, reason: 'Video danh mục Nhạc có nhiều đoạn hát', confidence: 0.88 };
    }
    return { isMusic: false, reason: '', confidence: 0 };
  }

  // Lớp 2: Phân loại từng câu phụ đề gốc
  function classifyRawCue(rawText, start, end, chapters) {
    const raw = String(rawText || '').trim();
    if (!raw) return { skip: true, isMusic: false, cleanText: '' };

    // 1. Có ký hiệu nốt nhạc (♪, ♫...) -> lời hát hoặc nhạc nền -> SKIP hẳn, không xóa nốt rồi đọc!
    if (MUSICAL_NOTE_RE.test(raw)) {
      return { skip: true, isMusic: true, cleanText: '' };
    }

    // 2. Câu chỉ gồm ngoặc [] / () hoặc ký tự đặc biệt
    const strippedBrackets = raw.replace(/[\[\]()]/g, '').trim();
    if (!strippedBrackets || NOISE_BRACKET_RE.test(raw)) {
      const isMusic = MUSIC_TAG_HINT_RE.test(strippedBrackets) || MUSICAL_NOTE_RE.test(raw);
      return { skip: true, isMusic, cleanText: '' };
    }

    if (SOUND_TAG_RE.test(strippedBrackets)) {
      const isMusic = MUSIC_TAG_HINT_RE.test(strippedBrackets);
      return { skip: true, isMusic, cleanText: '' };
    }

    // 3. Làm sạch chú thích âm thanh nằm kèm câu thoại bình thường: "[Music] Hello everyone" -> "Hello everyone"
    let hadInlineMusicTag = false;
    const withoutTags = raw
      .replace(/\n/g, ' ')
      .replace(/\[([^\]]*)\]/g, (_m, inner) => {
        if (MUSIC_TAG_HINT_RE.test(inner)) hadInlineMusicTag = true;
        return ' ';
      })
      .replace(/\(([^)]*)\)/g, (_m, inner) => {
        if (SOUND_TAG_RE.test(inner.trim()) || MUSIC_TAG_HINT_RE.test(inner)) {
          if (MUSIC_TAG_HINT_RE.test(inner)) hadInlineMusicTag = true;
          return ' ';
        }
        return ' ';
      })
      .replace(/\s+/g, ' ')
      .trim();

    if (!withoutTags || withoutTags.length < 2) {
      return { skip: true, isMusic: hadInlineMusicTag, cleanText: '' };
    }

    // 4. Âm ngân nga/lặp lời hát: "la la la", "oh oh oh", "na na na"
    if (VOCALIZATION_RE.test(withoutTags)) {
      return { skip: true, isMusic: true, cleanText: '' };
    }

    // 5. Chapter YouTube gắn nhãn rõ là đoạn nhạc
    const ch = findChapterAt(chapters, start);
    if (ch && MUSIC_CHAPTER_RE.test(String(ch.title || '').trim()) && withoutTags.length < 70) {
      return { skip: true, isMusic: true, cleanText: '' };
    }

    return { skip: false, isMusic: false, cleanText: withoutTags };
  }

  function mergeRanges(ranges, pad = 0.35, joinGap = 1.2) {
    if (!Array.isArray(ranges) || !ranges.length) return [];
    const sorted = ranges
      .filter((r) => r && typeof r.start === 'number' && typeof r.end === 'number' && r.end > r.start)
      .map((r) => ({ start: Math.max(0, r.start - pad), end: r.end + pad }))
      .sort((a, b) => a.start - b.start);

    const out = [];
    for (const r of sorted) {
      const prev = out[out.length - 1];
      if (prev && r.start <= prev.end + joinGap) {
        if (r.end > prev.end) prev.end = r.end;
      } else {
        out.push({ start: r.start, end: r.end });
      }
    }
    return out;
  }

  // Parse toàn bộ events JSON3 từ YouTube -> tách cues thoại + musicRanges + stats
  function parseSubtitleEvents(events, chapters, smartFilter = true) {
    const cues = [];
    const rawMusicRanges = [];
    const stats = { total: 0, musicCues: 0, noiseCues: 0, speechCues: 0 };

    for (const ev of (events || [])) {
      if (!ev || !Array.isArray(ev.segs)) continue;
      const rawText = ev.segs.map((s) => s.utf8 || '').join('').trim();
      if (!rawText) continue;

      const start = (ev.tStartMs || 0) / 1000;
      const end = start + Math.max(0.4, (ev.dDurationMs || 2000) / 1000);
      stats.total++;

      const cls = classifyRawCue(rawText, start, end, chapters);
      if (cls.isMusic) stats.musicCues++;

      if (cls.skip && smartFilter) {
        if (cls.isMusic) {
          rawMusicRanges.push({ start, end });
        } else {
          stats.noiseCues++;
        }
        continue;
      }

      const finalText = cls.cleanText || rawText
        .replace(/\n/g, ' ')
        .replace(/\[[^\]]*\]/g, '')
        .replace(/\([^)]*\)/g, '')
        .replace(/[♪♫♬♩🎵🎶]/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (!finalText || finalText.length < 2) continue;

      stats.speechCues++;
      cues.push({ start, end, text: finalText });
    }

    cues.sort((a, b) => a.start - b.start);
    for (let i = 0; i < cues.length - 1; i++) {
      if (cues[i].end > cues[i + 1].start) cues[i].end = cues[i + 1].start;
    }
    const deduped = cues.filter((c, i) => i === 0 || c.text !== cues[i - 1].text);

    return {
      cues: deduped,
      musicRanges: mergeRanges(rawMusicRanges),
      stats,
    };
  }

  // Lớp 3: Kiểm tra tại thời điểm t video có đang ở đoạn nhạc / khoảng nghỉ dài để nhả âm gốc 100%
  function isInMusicWindow(t, musicRanges, cues, nextIdx) {
    if (Array.isArray(musicRanges)) {
      for (let i = 0; i < musicRanges.length; i++) {
        const r = musicRanges[i];
        if (t >= r.start && t <= r.end) {
          return { inMusic: true, reason: 'music-cue' };
        }
        if (r.start > t) break;
      }
    }

    if (Array.isArray(cues) && cues.length) {
      const idx = Math.max(0, Math.min(cues.length, nextIdx || 0));
      const prev = idx > 0 ? cues[idx - 1] : null;
      const next = idx < cues.length ? cues[idx] : null;
      const sincePrev = prev ? (t - prev.end) : t;
      const untilNext = next ? (next.start - t) : Infinity;

      // Khoảng nghỉ không có lời thoại đủ dài (thường là intro nhạc / nhạc nền giữa video / outro)
      if (sincePrev >= 1.5 && untilNext >= 1.2) {
        return { inMusic: true, reason: 'long-gap' };
      }
    }

    return { inMusic: false, reason: null };
  }

  const exported = {
    isAiSkipMusicLine,
    detectMusicVideo,
    detectMusicFromStats,
    classifyRawCue,
    mergeRanges,
    parseSubtitleEvents,
    isInMusicWindow,
  };

  globalThis.LTVMusicGuard = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})();
