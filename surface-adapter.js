// Surface Adapter hợp nhất DOM giữa YouTube Watch (/watch) và YouTube Shorts (/shorts/)
(() => {
  'use strict';

  const GEAR_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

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
    if (explicit && isVisibleRect(explicit.getBoundingClientRect())) return explicit;

    const reels = Array.from(document.querySelectorAll('ytd-reel-video-renderer'));
    if (!reels.length) return explicit || null;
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
    return best || explicit || null;
  }

  function scoreShortsVideo(v, activeReel) {
    if (!v) return -Infinity;
    const rect = v.getBoundingClientRect();
    const visible = rect.width >= 100 && rect.height >= 100 &&
      rect.bottom > 40 && rect.top < window.innerHeight - 40 &&
      rect.right > 40 && rect.left < window.innerWidth - 40;
    let score = 0;
    if (visible) score += 200;
    if (!v.paused && !v.ended && v.readyState >= 2) score += 600;
    else if (!v.paused && !v.ended && v.readyState >= 1) score += 350;
    if (v.readyState >= 2) score += 120;
    else if (v.readyState >= 1) score += 60;
    if (v.duration > 0 && !Number.isNaN(v.duration)) score += 80;
    if (v.currentTime > 0) score += 40;
    if (v.currentSrc || v.src) score += 40;
    if (v.closest('#shorts-player')) score += 60;
    if (activeReel && activeReel.contains(v)) score += 50;
    if (visible) {
      const dist = Math.abs((rect.top + rect.height / 2) - window.innerHeight / 2);
      score -= Math.min(100, dist / 10);
    }
    return score;
  }

  function getVideo() {
    const mode = getMode();
    if (mode === 'shorts') {
      const activeReel = getActiveReel();
      const videos = Array.from(document.querySelectorAll('ytd-shorts video, #shorts-player video, video.html5-main-video'));
      const seen = new Set();
      let best = null;
      let bestScore = -Infinity;
      for (const v of videos) {
        if (seen.has(v)) continue;
        seen.add(v);
        const s = scoreShortsVideo(v, activeReel);
        if (s > bestScore) {
          bestScore = s;
          best = v;
        }
      }
      if (best) return best;
      return document.querySelector('video');
    }

    if (mode === 'watch') {
      return document.querySelector('#movie_player video.html5-main-video') ||
        document.querySelector('ytd-watch-flexy video.html5-main-video') ||
        document.querySelector('video.html5-main-video') ||
        document.querySelector('video');
    }

    return null;
  }

  function getShortsVideoRect() {
    const v = getVideo();
    if (v) {
      const r = v.getBoundingClientRect();
      if (r.width >= 160 && r.height >= 200 && r.bottom > 0 && r.top < window.innerHeight) {
        return r;
      }
    }
    const sp = document.getElementById('shorts-player');
    if (sp) {
      const r = sp.getBoundingClientRect();
      if (r.width >= 160 && r.height >= 200) return r;
    }
    return null;
  }

  function getOverlayContainer() {
    const mode = getMode();
    if (mode === 'shorts') {
      // Trên Shorts, gắn vào body (position: fixed theo tọa độ video) để không bao giờ bị overflow/stacking context che mất
      return document.body;
    }

    return document.getElementById('movie_player') ||
      document.querySelector('.html5-video-player') ||
      document.body;
  }

  function isAdShowing() {
    const mode = getMode();
    if (mode === 'shorts') {
      if (document.querySelector('#shorts-player.ad-showing, #shorts-player.ad-interrupting')) {
        return true;
      }
      const reel = getActiveReel();
      if (reel && reel.querySelector('.html5-video-player.ad-showing, .html5-video-player.ad-interrupting')) {
        return true;
      }
      return false;
    }
    return !!document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting');
  }

  function removeStaleShortsButtons(keepEl) {
    document.querySelectorAll('.ltv-shorts-wrap, .ltv-shorts-float, .ltv-shorts-dock').forEach((el) => {
      if (el !== keepEl) el.remove();
    });
  }

  function buildWatchButton({ onToggle, onOpenSettings }) {
    const b = document.createElement('button');
    b.className = 'ytp-button ltv-btn';
    b.title = 'Lồng tiếng Việt (Alt+V) — Bấm biểu tượng cài đặt để tùy chỉnh nhanh';

    const pill = document.createElement('span');
    pill.className = 'ltv-pill';
    pill.textContent = 'VI';
    b.appendChild(pill);

    const gear = document.createElement('span');
    gear.className = 'ltv-gear';
    gear.title = 'Cài đặt nhanh lồng tiếng';
    gear.innerHTML = GEAR_SVG;
    gear.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      onOpenSettings(b);
    });
    b.appendChild(gear);

    b.addEventListener('click', (e) => {
      if (e.target.closest('.ltv-gear')) return;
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

  // Cục điều khiển nhỏ gọn neo thẳng vào cạnh khung video Shorts (không bị YouTube DOM ẩn/xóa)
  function buildShortsDock({ onToggle, onOpenSettings }) {
    const dock = document.createElement('div');
    dock.className = 'ltv-shorts-dock';

    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ltv-btn ltv-dock-toggle';
    b.title = 'Bật/Tắt lồng tiếng Việt (Alt+V · Chuột phải để mở cài đặt)';

    const dot = document.createElement('span');
    dot.className = 'ltv-dock-dot';
    b.appendChild(dot);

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
      onOpenSettings(dock);
    });

    const sep = document.createElement('span');
    sep.className = 'ltv-dock-sep';

    const gear = document.createElement('button');
    gear.type = 'button';
    gear.className = 'ltv-shorts-gear ltv-dock-gear';
    gear.title = 'Cài đặt nhanh lồng tiếng';
    gear.innerHTML = GEAR_SVG;
    gear.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      onOpenSettings(dock);
    });

    dock.appendChild(b);
    dock.appendChild(sep);
    dock.appendChild(gear);
    return { dock, btn: b };
  }

  function positionShortsDock(dock) {
    if (!dock) return;
    const rect = getShortsVideoRect();
    const dockW = dock.offsetWidth || 88;
    const margin = 10;

    if (rect) {
      // Ưu tiên đặt gọn sát mép trên bên phải ngoài khung video Shorts (khoảng trống ngay phía trên nút Like)
      const spaceRight = window.innerWidth - rect.right - margin;
      let left;
      let top;
      if (spaceRight >= dockW + 12) {
        left = rect.right + 12;
        top = Math.max(72, rect.top + 14);
      } else {
        // Màn hình hẹp: đặt gọn góc trên phải bên trong khung video (dưới hàng nút player một chút)
        left = Math.max(margin, rect.right - dockW - 10);
        top = Math.max(72, rect.top + 56);
      }
      dock.style.right = 'auto';
      dock.style.bottom = 'auto';
      dock.style.left = Math.round(left) + 'px';
      dock.style.top = Math.round(top) + 'px';
    } else {
      dock.style.left = 'auto';
      dock.style.bottom = 'auto';
      dock.style.right = '18px';
      dock.style.top = '82px';
    }
  }

  function mountControlButton({ onToggle, onOpenSettings }) {
    const mode = getMode();

    if (mode === 'shorts') {
      let existing = document.body.querySelector(':scope > .ltv-shorts-dock');
      if (existing) {
        removeStaleShortsButtons(existing);
        positionShortsDock(existing);
        return existing.querySelector('.ltv-btn');
      }
      if (!document.body) return null;
      const { dock, btn } = buildShortsDock({ onToggle, onOpenSettings });
      document.body.appendChild(dock);
      removeStaleShortsButtons(dock);
      positionShortsDock(dock);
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
      return document.body.querySelector(':scope > .ltv-shorts-dock .ltv-btn') ||
        document.querySelector('.ltv-shorts-dock .ltv-btn');
    }
    return document.querySelector('#movie_player .ltv-btn') ||
      document.querySelector('.ytp-right-controls .ltv-btn');
  }

  function positionQuickPopup(qp, anchorEl) {
    if (!qp) return;
    const el = (anchorEl && document.contains(anchorEl)) ? anchorEl : getActiveButton();
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const margin = 12;
    const popupW = qp.offsetWidth || 276;
    const rawH = qp.scrollHeight || qp.offsetHeight || 260;
    const popupH = Math.min(rawH, window.innerHeight - margin * 2);

    let left;
    let top;

    if (getMode() === 'shorts') {
      // Mở gọn ngay dưới hoặc bên phải cục dock, không đè lên video Shorts
      const vRect = getShortsVideoRect();
      const rightAnchor = vRect ? vRect.right + 12 : rect.left;
      if (window.innerWidth - rightAnchor - margin >= popupW) {
        left = rightAnchor;
        top = rect.bottom + 8;
      } else if (rect.left - margin >= popupW + 10) {
        left = rect.left - popupW - 10;
        top = rect.top;
      } else {
        left = Math.max(margin, window.innerWidth - popupW - margin);
        top = rect.bottom + 8;
      }
      if (top + popupH > window.innerHeight - margin) {
        top = Math.max(margin, window.innerHeight - popupH - margin);
      }
    } else {
      left = rect.right - popupW;
      left = Math.max(margin, Math.min(window.innerWidth - popupW - margin, left));
      top = rect.top - popupH - 10;
      if (top < margin) {
        top = Math.min(window.innerHeight - popupH - margin, Math.max(margin, rect.bottom + 10));
      }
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
        // Bắt mọi lần tự lặp/tua ngược (kể cả khi frame đầu đã nhảy lên 0.9s - 1.5s)
        const looped = !v.seeking && lastTime > 1.2 && (lastTime - t) > 1.0;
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
    getShortsVideoRect,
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
