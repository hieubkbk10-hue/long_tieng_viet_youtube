// Surface Adapter hợp nhất DOM giữa YouTube Watch (/watch) và YouTube Shorts (/shorts/)
(() => {
  'use strict';

  function isShortsPath(pathname) {
    return /^\/shorts\/([a-zA-Z0-9_-]+)/.test(String(pathname || ''));
  }

  function getMode() {
    const p = location.pathname || '';
    if (p === '/watch') return 'watch';
    if (isShortsPath(p)) return 'shorts';
    return 'other';
  }

  function getVideoId() {
    const p = location.pathname || '';
    if (p === '/watch') {
      return new URLSearchParams(location.search).get('v');
    }
    const m = p.match(/^\/shorts\/([a-zA-Z0-9_-]+)/);
    return m ? m[1] : null;
  }

  function isVisibleRect(rect) {
    return rect && rect.width > 40 && rect.height > 40 &&
      rect.bottom > 0 && rect.top < window.innerHeight &&
      rect.right > 0 && rect.left < window.innerWidth;
  }

  function getActiveReel() {
    if (getMode() !== 'shorts') return null;
    const explicit = document.querySelector('ytd-reel-video-renderer[is-active]');
    if (explicit) return explicit;

    const reels = Array.from(document.querySelectorAll('ytd-reel-video-renderer'));
    if (!reels.length) return null;
    const centerY = window.innerHeight / 2;
    let best = null;
    let bestDist = Infinity;
    for (const r of reels) {
      const rect = r.getBoundingClientRect();
      if (rect.height < 100) continue;
      const mid = rect.top + rect.height / 2;
      const dist = Math.abs(mid - centerY);
      if (dist < bestDist) {
        bestDist = dist;
        best = r;
      }
    }
    return best;
  }

  function getVideo() {
    const mode = getMode();
    if (mode === 'shorts') {
      const reel = getActiveReel();
      if (reel) {
        const rv = reel.querySelector('video.html5-main-video') || reel.querySelector('video');
        if (rv) return rv;
      }
      const sp = document.querySelector('#shorts-player video.html5-main-video') ||
        document.querySelector('#shorts-player video');
      if (sp) return sp;

      const allShortVideos = Array.from(document.querySelectorAll('ytd-shorts video'));
      const playing = allShortVideos.find((v) => !v.paused && isVisibleRect(v.getBoundingClientRect()));
      if (playing) return playing;
      const visible = allShortVideos.find((v) => isVisibleRect(v.getBoundingClientRect()));
      if (visible) return visible;
      return allShortVideos[0] || null;
    }

    if (mode === 'watch') {
      return document.querySelector('#movie_player video.html5-main-video') ||
        document.querySelector('ytd-watch-flexy video.html5-main-video') ||
        document.querySelector('video.html5-main-video') ||
        document.querySelector('video');
    }

    return null;
  }

  function getOverlayContainer() {
    const mode = getMode();
    if (mode === 'shorts') {
      const reel = getActiveReel();
      if (reel) {
        const c = reel.querySelector('#shorts-player') ||
          reel.querySelector('#player-container') ||
          reel.querySelector('.player-container') ||
          reel;
        if (c && isVisibleRect(c.getBoundingClientRect())) return c;
      }
      const sp = document.getElementById('shorts-player');
      if (sp && isVisibleRect(sp.getBoundingClientRect())) return sp;
      return document.body;
    }

    return document.getElementById('movie_player') ||
      document.querySelector('.html5-video-player') ||
      document.body;
  }

  function isAdShowing() {
    const mode = getMode();
    if (mode === 'shorts') {
      const reel = getActiveReel();
      if (reel && (reel.querySelector('.ad-showing') || reel.querySelector('ytd-ad-slot-renderer'))) {
        return true;
      }
      return !!document.querySelector('#shorts-player.ad-showing');
    }
    return !!document.querySelector('#movie_player.ad-showing');
  }

  function removeStaleShortsButtons(keepEl) {
    document.querySelectorAll('.ltv-shorts-wrap, .ltv-shorts-float').forEach((el) => {
      if (el !== keepEl) el.remove();
    });
  }

  function buildWatchButton({ onToggle, onOpenSettings }) {
    const b = document.createElement('button');
    b.className = 'ytp-button ltv-btn';
    b.title = 'Lồng tiếng Việt (Alt+V) - Bấm biểu tượng ⚙ để cài đặt nhanh';

    const pill = document.createElement('span');
    pill.className = 'ltv-pill';
    pill.textContent = 'VI';
    b.appendChild(pill);

    const gear = document.createElement('span');
    gear.className = 'ltv-gear';
    gear.title = 'Cài đặt lồng tiếng';
    gear.textContent = '⚙';
    gear.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      onOpenSettings(b);
    });
    b.appendChild(gear);

    b.addEventListener('click', (e) => {
      if (e.target.classList.contains('ltv-gear')) return;
      e.stopPropagation();
      onToggle();
    });

    b.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onOpenSettings(b);
    });

    return b;
  }

  function buildShortsControl({ onToggle, onOpenSettings, isFloating }) {
    const wrap = document.createElement('div');
    wrap.className = isFloating ? 'ltv-shorts-float' : 'ltv-shorts-wrap';

    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ltv-btn ltv-shorts-btn';
    b.title = 'Lồng tiếng Việt cho Shorts (Alt+V)';

    const pill = document.createElement('span');
    pill.className = 'ltv-pill';
    pill.textContent = 'VI';
    b.appendChild(pill);

    b.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      onToggle();
    });
    b.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onOpenSettings(b);
    });

    const gear = document.createElement('button');
    gear.type = 'button';
    gear.className = 'ltv-shorts-gear';
    gear.title = 'Cài đặt nhanh lồng tiếng';
    gear.textContent = '⚙';
    gear.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      onOpenSettings(b);
    });

    wrap.appendChild(b);
    wrap.appendChild(gear);
    return { wrap, btn: b };
  }

  function findVisibleShortsActionBar(reel) {
    const selectors = [
      'reel-action-bar-view-model',
      '#actions',
      'ytd-reel-player-overlay-renderer #actions',
      '.action-container',
    ];
    const scopes = reel ? [reel, document] : [document];
    for (const scope of scopes) {
      for (const sel of selectors) {
        const candidates = scope.querySelectorAll(sel);
        for (const el of candidates) {
          const rect = el.getBoundingClientRect();
          if (rect.width >= 28 && rect.height >= 80 &&
              rect.right > 0 && rect.left < window.innerWidth &&
              rect.bottom > 0 && rect.top < window.innerHeight) {
            return el;
          }
        }
      }
    }
    return null;
  }

  function mountControlButton({ onToggle, onOpenSettings }) {
    const mode = getMode();

    if (mode === 'shorts') {
      const reel = getActiveReel();
      const actions = findVisibleShortsActionBar(reel);

      if (actions) {
        const existing = actions.querySelector('.ltv-shorts-wrap');
        if (existing) {
          removeStaleShortsButtons(existing);
          return existing.querySelector('.ltv-btn');
        }
        const { wrap, btn } = buildShortsControl({ onToggle, onOpenSettings, isFloating: false });
        actions.prepend(wrap);
        removeStaleShortsButtons(wrap);
        return btn;
      }

      // Fallback nút nổi cố định trên viewport khi Shorts chưa dựng xong hoặc đổi DOM thanh action
      const existingFloat = document.body.querySelector(':scope > .ltv-shorts-float');
      if (existingFloat) {
        removeStaleShortsButtons(existingFloat);
        return existingFloat.querySelector('.ltv-btn');
      }
      const { wrap, btn } = buildShortsControl({ onToggle, onOpenSettings, isFloating: true });
      document.body.appendChild(wrap);
      removeStaleShortsButtons(wrap);
      return btn;
    }

    removeStaleShortsButtons(null);
    if (mode !== 'watch') return null;

    const ctr = document.querySelector('#movie_player .ytp-right-controls') ||
      document.querySelector('.ytp-right-controls') ||
      document.querySelector('.ytp-chrome-controls .ytp-right-controls') ||
      document.querySelector('#player-control-container .ytp-right-controls');
    if (!ctr) return null;

    const existing = ctr.querySelector('.ltv-btn');
    if (existing) return existing;

    const b = buildWatchButton({ onToggle, onOpenSettings });
    ctr.prepend(b);
    return b;
  }

  function getActiveButton() {
    const mode = getMode();
    if (mode === 'shorts') {
      const reel = getActiveReel();
      if (reel) {
        const b = reel.querySelector('.ltv-btn');
        if (b) return b;
      }
      return document.querySelector('.ltv-shorts-wrap .ltv-btn') ||
        document.querySelector('.ltv-shorts-float .ltv-btn');
    }
    return document.querySelector('#movie_player .ltv-btn') ||
      document.querySelector('.ytp-right-controls .ltv-btn');
  }

  function positionQuickPopup(qp, btnEl) {
    if (!qp || !btnEl) return;
    const rect = btnEl.getBoundingClientRect();
    const popupW = 268;
    const popupH = Math.min(qp.scrollHeight || 480, window.innerHeight - 24);
    const margin = 10;

    let left = rect.right - popupW;
    if (getMode() === 'shorts') {
      left = rect.left - popupW - 12;
      if (left < margin) left = rect.right + 12;
    }
    left = Math.max(margin, Math.min(window.innerWidth - popupW - margin, left));

    let top = rect.top - popupH - 8;
    if (top < margin) {
      top = Math.min(window.innerHeight - popupH - margin, Math.max(margin, rect.bottom + 8));
    }

    qp.style.bottom = 'auto';
    qp.style.right = 'auto';
    qp.style.left = Math.round(left) + 'px';
    qp.style.top = Math.round(top) + 'px';
    qp.style.maxHeight = (window.innerHeight - margin * 2) + 'px';
  }

  function createLoopWatcher() {
    let lastVideo = null;
    let lastTime = 0;
    return {
      reset(v) {
        lastVideo = v || null;
        lastTime = v ? (v.currentTime || 0) : 0;
      },
      check(v) {
        if (!v) return false;
        const t = v.currentTime || 0;
        if (v !== lastVideo) {
          lastVideo = v;
          lastTime = t;
          return false;
        }
        const looped = !v.seeking && lastTime > 1.5 && t < 0.8 && (lastTime - t) > 1.2;
        lastTime = t;
        return looped;
      },
    };
  }

  const exported = {
    isShortsPath,
    getMode,
    getVideoId,
    getActiveReel,
    getVideo,
    getOverlayContainer,
    isAdShowing,
    mountControlButton,
    getActiveButton,
    positionQuickPopup,
    createLoopWatcher,
  };

  globalThis.LTVSurface = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})();
