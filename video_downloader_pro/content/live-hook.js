/**
 * StreamVault Pro — Live Scroll Video Interceptor (MAIN world, document_start)
 * Uses EXACT JSON-tree walking on Facebook GraphQL NDJSON & `<script type="application/json">`
 * so adjacent Reels/Feed posts can NEVER cross-contaminate title, thumbnail, or video URL!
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
        (rec.dashManifests && rec.dashManifests.length > 0) ||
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
    const mergedManifests = Array.from(
      new Set([
        ...(prev.dashManifests || []),
        ...(rec.dashManifests || []),
        ...(rec.dashManifest ? [rec.dashManifest] : []),
      ])
    );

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
        rec.progressiveUrls && rec.progressiveUrls.length > 0
          ? rec.progressiveUrls
          : prev.progressiveUrls || [],
      dashManifest: rec.dashManifest || prev.dashManifest || '',
      dashManifests: mergedManifests,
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

  /**
   * Exact JSON-tree walker for Facebook GraphQL NDJSON & inline `<script type="application/json">`.
   * Guarantees every video's ID, streams, title, author & thumbnail come from ITS OWN node tree!
   */
  function walkFacebookJsonTree(root) {
    if (!root || typeof root !== 'object') return;
    const visited = new Set();

    function walk(node, ctx, depth) {
      if (!node || typeof node !== 'object' || depth > 42 || visited.has(node)) return;
      visited.add(node);

      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) walk(node[i], ctx, depth + 1);
        return;
      }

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
          title: msgText ? decodeText(msgText) : ctx.title || '',
          author: actorName ? decodeText(actorName) : ctx.author || '',
          thumbnail: thumbUri ? unescapeUrl(thumbUri) : ctx.thumbnail || '',
        };
      }

      const legacy = node.videoDeliveryLegacyFields || node;
      const deliveryResult =
        node.videoDeliveryResponseFragment?.videoDeliveryResponseResult ||
        node.videoDeliveryResponseResult ||
        null;

      const hdUrl = unescapeUrl(legacy.browser_native_hd_url || node.browser_native_hd_url || '');
      const playableHdUrl = unescapeUrl(legacy.playable_url_quality_hd || node.playable_url_quality_hd || node.hd_src || '');
      const sdUrl = unescapeUrl(legacy.browser_native_sd_url || node.browser_native_sd_url || '');
      const playableSdUrl = unescapeUrl(legacy.playable_url || node.playable_url || node.sd_src || '');

      const progressiveUrls = [];
      const rawProg = deliveryResult?.progressive_urls || node.progressive_urls;
      if (Array.isArray(rawProg)) {
        for (const p of rawProg) {
          const u = unescapeUrl(p?.progressive_url || p?.url || '');
          if (!u) continue;
          const isHd = String(p?.metadata?.quality || '').toUpperCase() === 'HD';
          progressiveUrls.push({
            url: u,
            quality: isHd ? 'HD · Video + Tiếng' : 'SD · Video + Tiếng',
            height: isHd ? 720 : 480,
            badge: isHd ? 'HD' : 'SD',
          });
        }
      }

      const dashManifests = [];
      for (const mf of [
        legacy.dash_manifest_xml_string,
        node.dash_manifest_xml_string,
        node.dash_manifest,
        node.manifest_xml,
      ]) {
        if (typeof mf === 'string' && mf.includes('BaseURL')) dashManifests.push(mf);
      }
      const rawDash = deliveryResult?.dash_manifests || node.dash_manifests;
      if (Array.isArray(rawDash)) {
        for (const dm of rawDash) {
          if (typeof dm?.manifest_xml === 'string' && dm.manifest_xml.includes('BaseURL')) {
            dashManifests.push(dm.manifest_xml);
          }
        }
      }

      const hasOwnStreams = Boolean(
        hdUrl || playableHdUrl || sdUrl || playableSdUrl || progressiveUrls.length > 0 || dashManifests.length > 0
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

        upsertVideo({
          videoId: vidId,
          platform: 'facebook',
          title: nextCtx.title,
          author: nextCtx.author,
          thumbnail: nextCtx.thumbnail,
          duration,
          hdUrl,
          playableHdUrl,
          sdUrl,
          playableSdUrl,
          progressiveUrls,
          dashManifests,
        });

        for (const [k, v] of Object.entries(node)) {
          if (
            k === 'videoDeliveryResponseFragment' ||
            k === 'videoDeliveryResponseResult' ||
            k === 'videoDeliveryLegacyFields' ||
            k === 'progressive_urls' ||
            k === 'dash_manifests'
          ) {
            continue;
          }
          if (v && typeof v === 'object') walk(v, nextCtx, depth + 1);
        }
        return;
      }

      for (const v of Object.values(node)) {
        if (v && typeof v === 'object') walk(v, nextCtx, depth + 1);
      }
    }

    walk(root, {}, 0);
  }

  function extractFacebookFromText(text) {
    if (!text || text.length < 60) return;
    if (
      !text.includes('progressive_url') &&
      !text.includes('browser_native_') &&
      !text.includes('playable_url') &&
      !text.includes('dash_manifest') &&
      !text.includes('manifest_xml') &&
      !text.includes('BaseURL')
    ) {
      return;
    }

    // Facebook GraphQL returns NDJSON (one valid JSON object per line, sometimes prefixed with `for (;;);`)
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
        walkFacebookJsonTree(parsed);
      } catch {}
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
              codec: br.CodecType === 'h265_hvc1' ? 'HEVC · Có sẵn âm thanh' : 'H.264 · Có sẵn âm thanh',
            });
          }
        }
      }
      if (typeof v.playAddr === 'string' && v.playAddr.startsWith('http')) {
        urls.push({ url: v.playAddr, height: Number(v.height || 1080), sizeBytes: 0, codec: 'MP4 · Có sẵn âm thanh' });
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

  // Deep React Fiber Inspector (reads exact videoId & delivery props from mounted <video>)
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
      dashManifests: [],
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
            quality: isHd ? 'HD · Video + Tiếng' : 'SD · Video + Tiếng',
            height: isHd ? 720 : 480,
            badge: isHd ? 'HD' : 'SD',
          });
        }
      }
      for (const mf of [obj.dash_manifest, obj.dashManifest, obj.dash_manifest_xml_string, obj.manifest_xml]) {
        if (typeof mf === 'string' && mf.includes('BaseURL') && !found.dashManifests.includes(mf)) {
          found.dashManifests.push(mf);
        }
      }
      if (!found.thumbnail && (obj.preferred_thumbnail?.image?.uri || obj.preferred_thumbnail?.uri)) {
        found.thumbnail = unescapeUrl(obj.preferred_thumbnail?.image?.uri || obj.preferred_thumbnail?.uri);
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
        'videoDeliveryResponseFragment',
        'videoDeliveryResponseResult',
        'videoDeliveryLegacyFields',
        'implementations',
        'progressive_urls',
        'dash_manifests',
        'media',
        'attachment',
        'story',
        'playableVideo',
        'videoPlayerProps',
        'metadata',
        'source',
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
    let linkVideoId = isReelPage && (isPlaying || isVisible) ? urlVideoId : '';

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
        domAuthor = authorEl.textContent.trim().replace(/\s*·\s*(Theo dõi|Đăng ký).*/i, '').slice(0, 60);
      }

      const msgEl =
        card.querySelector('[data-ad-preview="message"]') ||
        card.querySelector('[data-ad-comet-preview="message"]') ||
        Array.from(card.querySelectorAll('div[dir="auto"]:not([role="button"]), span[dir="auto"]')).find((el) => {
          const t = (el.textContent || '').trim();
          return (
            t.length >= 6 &&
            t.length <= 240 &&
            !/^(Theo dõi|Đăng ký|Nội dung AI|Xem thêm|Thích|Bình luận|Chia sẻ|Dành cho bạn|Đang theo dõi|Trang cá nhân)$/i.test(t) &&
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

      if (fiber && vidId) {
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
          dashManifests: fiber.dashManifests,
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

    const urlVideoId = extractVideoIdFromUrl(location.href);
    const items = Array.from(cache.values()).reverse().map((rec) => {
      const matchDom = mountedVideos.find(
        (mv) => mv.videoId && rec.videoId && mv.videoId === rec.videoId
      );
      const matchesCurrentUrl = Boolean(urlVideoId && rec.videoId === urlVideoId);
      return {
        ...rec,
        matchesCurrentUrl,
        isVisible: Boolean(matchDom?.isVisible || matchesCurrentUrl),
        isPlaying: Boolean(matchDom?.isPlaying || matchesCurrentUrl),
        centerDist: matchDom ? matchDom.centerDist : matchesCurrentUrl ? 0 : 99999,
      };
    });

    items.sort((a, b) => {
      if (a.matchesCurrentUrl !== b.matchesCurrentUrl) return a.matchesCurrentUrl ? -1 : 1;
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
        for (const s of document.querySelectorAll('script[type="application/json"]')) {
          const txt = s.textContent || '';
          if (
            txt.includes('progressive_url') ||
            txt.includes('browser_native_') ||
            txt.includes('playable_url') ||
            txt.includes('dash_manifest') ||
            txt.includes('manifest_xml') ||
            txt.includes('BaseURL')
          ) {
            try {
              walkFacebookJsonTree(JSON.parse(txt));
            } catch {}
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
