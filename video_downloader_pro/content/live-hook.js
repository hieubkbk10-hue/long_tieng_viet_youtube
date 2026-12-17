/**
 * StreamVault Pro — Live Scroll Video Interceptor (MAIN world, document_start)
 * Passively watches Facebook GraphQL (2024–2026 schemas: progressive_url, base_url,
 * videoDelivery, dash_manifest, manifest_xml, BaseURL), TikTok feed APIs & React Fiber.
 * Zero page reload (F5) required. Never alters page behavior or bypasses CAPTCHAs.
 */
(() => {
  if (window.__STREAMVAULT_HOOK_INSTALLED__) return;
  window.__STREAMVAULT_HOOK_INSTALLED__ = true;

  const MAX_CACHE = 60;
  const cache = new Map();
  let notifyTimer = null;

  function unescapeUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let s = raw
      .replace(/\\u0025/gi, '%')
      .replace(/\\u0026/gi, '&')
      .replace(/\\u003C/gi, '<')
      .replace(/\\u003E/gi, '>')
      .replace(/\\u002F/gi, '/')
      .replace(/\\\//g, '/')
      .replace(/&amp;/g, '&')
      .trim();
    if (s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1);
    return /^https?:\/\//i.test(s) ? s : '';
  }

  function decodeText(raw) {
    if (!raw || typeof raw !== 'string') return '';
    return raw
      .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\n/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#039;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

function extractVideoIdFromUrl(rawUrl = '') {
  const m = String(rawUrl).match(/\/(?:reel|reels|videos)\/(?:[^/?#]+\/)?(\d{8,22})|[?&]v=(\d{8,22})/i);
  return m ? (m[1] || m[2]) : '';
}

function extractVideoIdFromChunk(chunk = '') {
  // Prefer explicit video_id / Video typename id over generic page/user "id"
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
  function scheduleNotify() {
    clearTimeout(notifyTimer);
    notifyTimer = setTimeout(() => {
      try {
        window.postMessage({ __streamvault: 'LIVE_COUNT', count: cache.size }, '*');
      } catch {}
    }, 350);
  }

  function upsertVideo(rec) {
    if (!rec) return;
    const hasStream = Boolean(
      rec.hdUrl ||
        rec.playableHdUrl ||
        rec.sdUrl ||
        rec.playableSdUrl ||
        rec.dashManifest ||
        (rec.progressiveUrls && rec.progressiveUrls.length > 0) ||
        (rec.directUrls && rec.directUrls.length > 0)
    );
    if (!hasStream) return;

    const primaryUrl =
      rec.hdUrl ||
      rec.playableHdUrl ||
      (rec.progressiveUrls && rec.progressiveUrls[0]?.url) ||
      rec.sdUrl ||
      rec.playableSdUrl ||
      (rec.directUrls && rec.directUrls[0]?.url) ||
      '';
    const key =
      rec.videoId ||
      (primaryUrl ? primaryUrl.split('?')[0] : '') ||
      (rec.dashManifest ? `dash_${rec.dashManifest.slice(0, 140)}` : '');
    if (!key) return;

    const prev = cache.get(key) || {};
    const merged = {
      videoId: rec.videoId || prev.videoId || key,
      platform: rec.platform || prev.platform || 'facebook',
      title: rec.title || prev.title || '',
      author: rec.author || prev.author || '',
      thumbnail: rec.thumbnail || prev.thumbnail || '',
      duration: rec.duration || prev.duration || 0,
      hdUrl: rec.hdUrl || prev.hdUrl || '',
      playableHdUrl: rec.playableHdUrl || prev.playableHdUrl || '',
      sdUrl: rec.sdUrl || prev.sdUrl || '',
      playableSdUrl: rec.playableSdUrl || prev.playableSdUrl || '',
      progressiveUrls:
        (rec.progressiveUrls && rec.progressiveUrls.length > 0)
          ? rec.progressiveUrls
          : prev.progressiveUrls || [],
      dashManifest: rec.dashManifest || prev.dashManifest || '',
      directUrls: rec.directUrls || prev.directUrls || [],
      capturedAt: Date.now(),
    };

    cache.delete(key);
    cache.set(key, merged);
    while (cache.size > MAX_CACHE) {
      const oldestKey = cache.keys().next().value;
      cache.delete(oldestKey);
    }
    scheduleNotify();
  }

  function extractFacebookFromText(text) {
    if (!text || text.length < 80) return;
    if (
      !text.includes('browser_native_') &&
      !text.includes('playable_url') &&
      !text.includes('progressive_url') &&
      !text.includes('dash_manifest') &&
      !text.includes('manifest_xml') &&
      !text.includes('BaseURL') &&
      !text.includes('"base_url"')
    ) {
      return;
    }

    const anchorRe =
      /(?:"(?:browser_native_hd_url|browser_native_sd_url|playable_url_quality_hd|playable_url|progressive_url|dash_manifest|dash_manifest_xml_string|manifest_xml|base_url)"\s*:\s*"|<BaseURL|\\u003CBaseURL)/gi;
    const positions = [];
    let m;
    while ((m = anchorRe.exec(text)) !== null) {
      positions.push(m.index);
      if (positions.length > 350) break;
    }
    if (positions.length === 0) return;

    const clusters = [];
    for (const pos of positions) {
      const last = clusters[clusters.length - 1];
      if (last && pos - last.end < 16000) {
        last.end = pos;
      } else {
        clusters.push({ start: pos, end: pos });
      }
    }

    for (const c of clusters) {
      const chunk = text.slice(Math.max(0, c.start - 4500), Math.min(text.length, c.end + 20000));
      const videoId = extractVideoIdFromChunk(chunk);
      const hdUrl = unescapeUrl((chunk.match(/"browser_native_hd_url"\s*:\s*"([^"]+)"/) || [])[1] || '');
      const playableHdUrl = unescapeUrl(
        (chunk.match(/"playable_url_quality_hd"\s*:\s*"([^"]+)"/) || [])[1] ||
          (chunk.match(/"hd_src"\s*:\s*"([^"]+)"/) || [])[1] ||
          ''
      );
      const sdUrl = unescapeUrl((chunk.match(/"browser_native_sd_url"\s*:\s*"([^"]+)"/) || [])[1] || '');
      const playableSdUrl = unescapeUrl(
        (chunk.match(/"playable_url"\s*:\s*"([^"]+)"/) || [])[1] ||
          (chunk.match(/"sd_src"\s*:\s*"([^"]+)"/) || [])[1] ||
          ''
      );

      const progressiveUrls = [];
      const progRe = /"progressive_url"\s*:\s*"([^"]+)"/g;
      let pm;
      while ((pm = progRe.exec(chunk)) !== null) {
        const u = unescapeUrl(pm[1]);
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

      const hasDashData =
        chunk.includes('BaseURL') ||
        chunk.includes('"base_url"') ||
        chunk.includes('dash_manifest') ||
        chunk.includes('manifest_xml');

      const durMs = (chunk.match(/"playable_duration_in_ms"\s*:\s*(\d+)/) || [])[1];
      const duration = durMs ? Math.round(parseInt(durMs, 10) / 1000) : 0;

      const thumbM =
        chunk.match(/"preferred_thumbnail"\s*:\s*\{[^}]*"uri"\s*:\s*"([^"]+)"/i) ||
        chunk.match(/"thumbnailImage"\s*:\s*\{[^}]*"uri"\s*:\s*"([^"]+)"/i);
      const thumbnail = unescapeUrl((thumbM && thumbM[1]) || '');

      const ownerM =
        chunk.match(/"owner"\s*:\s*\{[^}]*"name"\s*:\s*"([^"]{2,80})"/i) ||
        chunk.match(/"actors"\s*:\s*\[\s*\{[^}]*"name"\s*:\s*"([^"]{2,80})"/i);
      const author = decodeText((ownerM && ownerM[1]) || '');

      const titleM =
        chunk.match(/"message"\s*:\s*\{\s*"text"\s*:\s*"([^"]{3,180})"/) ||
        chunk.match(/"savable_description"\s*:\s*\{\s*"text"\s*:\s*"([^"]{3,180})"/) ||
        chunk.match(/"title"\s*:\s*\{\s*"text"\s*:\s*"([^"]{3,140})"/) ||
        chunk.match(/"name"\s*:\s*"([^"]{4,120})"/);
      const title = decodeText((titleM && titleM[1]) || '');

      upsertVideo({
        videoId,
        platform: 'facebook',
        title,
        author,
        thumbnail,
        duration,
        hdUrl,
        playableHdUrl,
        sdUrl,
        playableSdUrl,
        progressiveUrls,
        dashManifest: hasDashData ? chunk : '',
      });
    }
  }

  function extractTikTokFromJson(data) {
    if (!data || typeof data !== 'object') return;
    const list = Array.isArray(data.itemList)
      ? data.itemList
      : data.itemInfo?.itemStruct
        ? [data.itemInfo.itemStruct]
        : [];

    for (const item of list) {
      if (!item?.video) continue;
      const v = item.video;
      const urls = [];
      if (Array.isArray(v.bitrateInfo)) {
        for (const br of v.bitrateInfo) {
          const u = (br.PlayAddr?.UrlList || []).find((x) => typeof x === 'string' && x.startsWith('http'));
          if (u) {
            urls.push({
              url: u,
              height: Number(br.PlayAddr?.Height || v.height || 1080),
              sizeBytes: Number(br.PlayAddr?.DataSize || 0),
              codec: br.CodecType === 'h265_hvc1' ? 'HEVC · Không logo' : 'H.264 · Không logo',
            });
          }
        }
      }
      if (typeof v.playAddr === 'string' && v.playAddr.startsWith('http')) {
        urls.push({ url: v.playAddr, height: Number(v.height || 1080), sizeBytes: 0, codec: 'MP4 · Gốc' });
      }
      if (urls.length === 0) continue;
      upsertVideo({
        videoId: String(item.id || ''),
        platform: 'tiktok',
        title: item.desc || 'Video TikTok',
        author: item.author?.nickname || item.author?.uniqueId || '',
        thumbnail: v.cover || v.originCover || '',
        duration: Number(v.duration || 0),
        directUrls: urls,
      });
    }
  }

  const host = location.hostname.toLowerCase();
  const isFb = host.includes('facebook.com') || host.includes('fb.watch') || host.includes('fb.com');
  const isTt = host.includes('tiktok.com');

  function inspectResponseText(url, text) {
    try {
      if (isFb) {
        extractFacebookFromText(text);
      } else if (isTt && /\/api\/(recommend|post|item|search|related)/i.test(url)) {
        extractTikTokFromJson(JSON.parse(text));
      }
    } catch {}
  }

  // 1. Tap window.fetch
  if (isFb || isTt) {
    const origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.fetch = function (...args) {
        const reqUrl = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
        const promise = origFetch.apply(this, args);
        if (
          (isFb && /graphql|ajax|video|reel|watch/i.test(reqUrl)) ||
          (isTt && /\/api\/(recommend|post|item|search|related)/i.test(reqUrl))
        ) {
          promise
            .then((resp) => {
              if (!resp || !resp.ok) return;
              const ct = resp.headers?.get('content-type') || '';
              if (!/json|text|javascript/i.test(ct) && ct !== '') return;
              resp
                .clone()
                .text()
                .then((txt) => inspectResponseText(reqUrl, txt))
                .catch(() => {});
            })
            .catch(() => {});
        }
        return promise;
      };
    }

    // 2. Tap XMLHttpRequest
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      this.__sv_url = typeof url === 'string' ? url : String(url || '');
      return origOpen.call(this, method, url, ...rest);
    };
    XMLHttpRequest.prototype.send = function (...args) {
      const url = this.__sv_url || '';
      if (
        (isFb && /graphql|ajax|video|reel|watch/i.test(url)) ||
        (isTt && /\/api\/(recommend|post|item|search|related)/i.test(url))
      ) {
        this.addEventListener('load', () => {
          try {
            if (this.responseType === '' || this.responseType === 'text') {
              inspectResponseText(url, this.responseText || '');
            }
          } catch {}
        });
      }
      return origSend.apply(this, args);
    };
  }

  // 3. React Fiber Inspector (deeply inspects mounted <video> elements)
  function extractFromReactFiber(el) {
    const fiberKey = Object.keys(el).find(
      (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')
    );
    if (!fiberKey) return null;

    let node = el[fiberKey];
    const found = {
      videoId: '',
      hdUrl: '',
      playableHdUrl: '',
      sdUrl: '',
      playableSdUrl: '',
      progressiveUrls: [],
      dashManifest: '',
      thumbnail: '',
      title: '',
      author: '',
      duration: 0,
    };
    const visited = new Set();

    function inspectObj(obj, depth) {
      if (!obj || typeof obj !== 'object' || depth > 5 || visited.has(obj)) return;
      visited.add(obj);

      if (!found.videoId && (typeof obj.videoID === 'string' || typeof obj.video_id === 'string' || typeof obj.videoId === 'string')) {
        found.videoId = obj.videoID || obj.video_id || obj.videoId;
      }
      if (!found.hdUrl && (typeof obj.browser_native_hd_url === 'string' || typeof obj.hdSrc === 'string')) {
        found.hdUrl = unescapeUrl(obj.browser_native_hd_url || obj.hdSrc);
      }
      if (!found.playableHdUrl && (typeof obj.playable_url_quality_hd === 'string' || typeof obj.hd_src === 'string')) {
        found.playableHdUrl = unescapeUrl(obj.playable_url_quality_hd || obj.hd_src);
      }
      if (!found.sdUrl && (typeof obj.browser_native_sd_url === 'string' || typeof obj.sdSrc === 'string')) {
        found.sdUrl = unescapeUrl(obj.browser_native_sd_url || obj.sdSrc);
      }
      if (!found.playableSdUrl && (typeof obj.playable_url === 'string' || typeof obj.sd_src === 'string')) {
        found.playableSdUrl = unescapeUrl(obj.playable_url || obj.sd_src);
      }
      if (typeof obj.progressive_url === 'string') {
        const u = unescapeUrl(obj.progressive_url);
        if (u) {
          const isHd = String(obj.metadata?.quality || '').toUpperCase() === 'HD';
          found.progressiveUrls.push({
            url: u,
            quality: isHd ? 'HD (Gốc)' : 'SD (Tiết kiệm)',
            height: isHd ? 720 : 480,
            badge: isHd ? 'HD' : 'SD',
          });
        }
      }
      if (!found.dashManifest && typeof obj.dash_manifest === 'string' && obj.dash_manifest.includes('BaseURL')) {
        found.dashManifest = obj.dash_manifest;
      }
      if (!found.dashManifest && typeof obj.dashManifest === 'string' && obj.dashManifest.includes('BaseURL')) {
        found.dashManifest = obj.dashManifest;
      }
      if (!found.dashManifest && typeof obj.dash_manifest_xml_string === 'string') {
        found.dashManifest = obj.dash_manifest_xml_string;
      }
      if (!found.dashManifest && typeof obj.manifest_xml === 'string' && obj.manifest_xml.includes('BaseURL')) {
        found.dashManifest = obj.manifest_xml;
      }
      if (!found.thumbnail && obj.preferred_thumbnail?.uri) {
        found.thumbnail = unescapeUrl(obj.preferred_thumbnail.uri);
      }
      if (!found.author && obj.owner?.name) {
        found.author = decodeText(obj.owner.name);
      }
      if (!found.title && obj.message?.text) {
        found.title = decodeText(obj.message.text);
      }
      if (!found.duration && typeof obj.playable_duration_in_ms === 'number') {
        found.duration = Math.round(obj.playable_duration_in_ms / 1000);
      }

      const subKeys = [
        'data',
        'props',
        'video',
        'videoData',
        'videoPlayer',
        'implementations',
        'progressive_urls',
        'media',
        'attachment',
        'story',
        'playableVideo',
        'videoPlayerProps',
        'playerOrigin',
        'metadata',
        'source',
        'representation',
        'content',
      ];
      for (const k of subKeys) {
        const val = obj[k];
        if (!val) continue;
        if (Array.isArray(val)) {
          for (let i = 0; i < Math.min(val.length, 8); i++) inspectObj(val[i], depth + 1);
        } else if (typeof val === 'object') {
          inspectObj(val, depth + 1);
        }
      }
    }

    let steps = 0;
    while (node && steps < 42) {
      if (node.memoizedProps) inspectObj(node.memoizedProps, 0);
      if (node.pendingProps && node.pendingProps !== node.memoizedProps) {
        inspectObj(node.pendingProps, 0);
      }
      // Also inspect React Hooks memoizedState (CometVideoPlayer stores videoData/implementations in hooks!)
      let st = node.memoizedState;
      let hookSteps = 0;
      while (st && hookSteps < 14) {
        if (st.memoizedState && typeof st.memoizedState === 'object') {
          inspectObj(st.memoizedState, 1);
        }
        st = st.next;
        hookSteps += 1;
      }
      node = node.return;
      steps += 1;
    }

    return found;
  }

  function extractDomContextForVideo(videoEl) {
    const rect = videoEl.getBoundingClientRect();
    const vh = window.innerHeight || 800;
    const vw = window.innerWidth || 1200;
    const visibleH = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
    const visibleW = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0));
    const area = Math.max(1, rect.width * rect.height);
    const visibleRatio = (visibleH * visibleW) / area;
    const centerDist = Math.abs((rect.top + rect.bottom) / 2 - vh / 2);
    const isVisible = rect.width > 80 && rect.height > 80 && visibleRatio > 0.2;
    const isPlaying = !videoEl.paused && !videoEl.ended && videoEl.readyState >= 2;

    const urlVideoId = extractVideoIdFromUrl(location.href);
    const isReelPage = /\/reels?\//i.test(location.pathname);

    const card =
      videoEl.closest('[role="article"]') ||
      videoEl.closest('[data-pagelet*="FeedUnit"]') ||
      videoEl.closest('[data-pagelet*="Reel"]') ||
      videoEl.closest('[role="main"]') ||
      videoEl.parentElement?.parentElement?.parentElement?.parentElement;

    let domTitle = '';
    let domAuthor = '';
    let domThumb = videoEl.poster || '';
    let linkVideoId = (isReelPage && (isPlaying || isVisible)) ? urlVideoId : '';

    if (card) {
      if (!linkVideoId) {
        for (const a of card.querySelectorAll('a[href]')) {
          const href = a.getAttribute('href') || '';
          const idM = href.match(/\/(?:videos|reel|reels|watch)\/(?:[^/]+\/)?(\d{8,22})|[?&]v=(\d{8,22})/);
          if (idM) {
            linkVideoId = idM[1] || idM[2];
            break;
          }
        }
      }

      const authorEl = card.querySelector('h2 a, h3 a, h4 a, strong a, a[role="link"] strong');
      if (authorEl?.textContent?.trim()) {
        domAuthor = authorEl.textContent.trim().replace(/\s*·\s*Theo dõi.*/i, '').slice(0, 60);
      }

      const msgEl =
        card.querySelector('[data-ad-preview="message"]') ||
        card.querySelector('[data-ad-comet-preview="message"]') ||
        Array.from(card.querySelectorAll('div[dir="auto"]:not([role="button"]), span[dir="auto"]')).find((el) => {
          const t = (el.textContent || '').trim();
          return (
            t.length >= 6 &&
            t.length <= 240 &&
            !/^(Theo dõi|Nội dung AI|Xem thêm|Thích|Bình luận|Chia sẻ|Dành cho bạn|Đang theo dõi|Trang cá nhân)$/i.test(t) &&
            t !== domAuthor
          );
        });
      if (msgEl?.textContent?.trim()) {
        domTitle = msgEl.textContent.trim().replace(/\s+/g, ' ').slice(0, 110);
      }

      if (!domThumb) {
        const playerBox = videoEl.parentElement?.parentElement || card;
        const imgs = Array.from(playerBox.querySelectorAll('img[src]')).filter((img) => {
          const r = img.getBoundingClientRect();
          return r.width >= 100 && r.height >= 80 && !/emoji|static\.xx/i.test(img.src);
        });
        if (imgs[0]?.src) domThumb = imgs[0].src;
      }
    }

    return {
      isVisible,
      isPlaying,
      visibleRatio,
      centerDist,
      duration: Number.isFinite(videoEl.duration) ? Math.round(videoEl.duration) : 0,
      width: videoEl.videoWidth || Math.round(rect.width),
      height: videoEl.videoHeight || Math.round(rect.height),
      src: videoEl.currentSrc || videoEl.src || '',
      domTitle,
      domAuthor,
      domThumb,
      linkVideoId,
    };
  }

  window.__STREAMVAULT_CLEAR_CACHE__ = () => {
    cache.clear();
    scheduleNotify();
  };

  window.__STREAMVAULT_GET_SNAPSHOT__ = () => {
    const mountedVideos = [];
    const domVideoEls = Array.from(document.querySelectorAll('video'));
    for (const v of domVideoEls) {
      const ctx = extractDomContextForVideo(v);
      const fiber = isFb ? extractFromReactFiber(v) : null;
      const vidId = fiber?.videoId || ctx.linkVideoId || '';

      if (fiber) {
        upsertVideo({
          videoId: vidId,
          platform: 'facebook',
          title: ctx.domTitle || fiber.title,
          author: ctx.domAuthor || fiber.author,
          thumbnail: ctx.domThumb || fiber.thumbnail,
          duration: ctx.duration || fiber.duration,
          hdUrl: fiber.hdUrl,
          playableHdUrl: fiber.playableHdUrl,
          sdUrl: fiber.sdUrl,
          playableSdUrl: fiber.playableSdUrl,
          progressiveUrls: fiber.progressiveUrls,
          dashManifest: fiber.dashManifest,
        });
      }

      if (vidId && cache.has(vidId)) {
        const existing = cache.get(vidId);
        if (ctx.domTitle && (!existing.title || existing.title.length < 4)) existing.title = ctx.domTitle;
        if (ctx.domAuthor && !existing.author) existing.author = ctx.domAuthor;
        if (ctx.domThumb && !existing.thumbnail) existing.thumbnail = ctx.domThumb;
        if (ctx.duration && !existing.duration) existing.duration = ctx.duration;
      }

      mountedVideos.push({
        videoId: vidId,
        ...ctx,
      });
    }

    const items = Array.from(cache.values()).reverse().map((rec) => {
      const matchDom = mountedVideos.find(
        (mv) =>
          (mv.videoId && rec.videoId && mv.videoId === rec.videoId) ||
          (mv.duration > 0 && rec.duration > 0 && Math.abs(mv.duration - rec.duration) <= 1 && mv.isVisible)
      );
      return {
        ...rec,
        isVisible: Boolean(matchDom?.isVisible),
        isPlaying: Boolean(matchDom?.isPlaying),
        centerDist: matchDom ? matchDom.centerDist : 99999,
      };
    });

    items.sort((a, b) => {
      if (a.isPlaying !== b.isPlaying) return a.isPlaying ? -1 : 1;
      if (a.isVisible !== b.isVisible) return a.isVisible ? -1 : 1;
      if (a.isVisible && b.isVisible && a.centerDist !== b.centerDist) {
        return a.centerDist - b.centerDist;
      }
      return (b.capturedAt || 0) - (a.capturedAt || 0);
    });

    return {
      cachedVideos: items,
      mountedVideos,
    };
  };

  if (isFb) {
    const seedInitialScripts = () => {
      try {
        for (const s of document.querySelectorAll('script[type="application/json"], script')) {
          const txt = s.textContent || '';
          if (
            txt.includes('browser_native_') ||
            txt.includes('progressive_url') ||
            txt.includes('dash_manifest') ||
            txt.includes('manifest_xml') ||
            txt.includes('BaseURL')
          ) {
            extractFacebookFromText(txt);
          }
        }
      } catch {}
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', seedInitialScripts, { once: true });
    } else {
      seedInitialScripts();
    }
  }
})();
