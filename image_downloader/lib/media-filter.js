import { MEDIA_KINDS } from './constants.js';
import { detectExtensionFromUrl, normalizeMediaKey, upgradeToHdUrl } from './url-upgrader.js';

/**
 * Deduplicates media items, optionally applies Smart HD URL upgrades,
 * filters by type / resolution / search query, and sorts cleanly.
 */

export function processMediaItems(rawItems, opts = {}) {
  const {
    kindFilter = 'all', // 'all' | 'image' | 'video' | 'svg'
    hideSmallIcons = true,
    minSizePx = 100,
    hdOnly = false,
    upgradeHdUrl = true,
    dedupeMedia = true,
    query = '',
    sortBy = 'largest' // 'largest' | 'order' | 'type'
  } = opts;

  let items = rawItems.map((item, idx) => {
    const hd = upgradeHdUrl && item.kind === MEDIA_KINDS.IMAGE
      ? upgradeToHdUrl(item.url)
      : { url: item.url, upgraded: false };

    const effectiveUrl = hd.url || item.url;
    const ext = item.ext || detectExtensionFromUrl(effectiveUrl, item.kind);
    return {
      ...item,
      orderIndex: item.orderIndex ?? idx,
      originalUrl: item.url,
      downloadUrl: effectiveUrl,
      hdUpgraded: Boolean(hd.upgraded),
      hdRule: hd.rule || null,
      ext
    };
  });

  // 1. Smart deduplication (keeps highest-resolution copy of identical normalized URLs)
  if (dedupeMedia) {
    const map = new Map();
    for (const it of items) {
      const key = it.kind === MEDIA_KINDS.SVG && it.svgMarkup
        ? `svg:${it.svgMarkup.length}:${it.svgMarkup.slice(0, 96)}`
        : normalizeMediaKey(it.downloadUrl);
      const prev = map.get(key);
      if (!prev) {
        map.set(key, it);
      } else {
        const prevArea = (prev.width || 0) * (prev.height || 0);
        const curArea = (it.width || 0) * (it.height || 0);
        if (curArea > prevArea || (it.hdUpgraded && !prev.hdUpgraded)) {
          map.set(key, it);
        }
      }
    }
    items = Array.from(map.values());
  }

  // 2. Type filter
  if (kindFilter !== 'all') {
    items = items.filter((it) => it.kind === kindFilter);
  }

  // 3. Hide tiny icons / tracking pixels (applies to raster images; always keep videos & SVGs unless explicitly small)
  if (hideSmallIcons) {
    items = items.filter((it) => {
      if (it.kind === MEDIA_KINDS.VIDEO) return true;
      const w = it.width || 0;
      const h = it.height || 0;
      // Keep items whose dimensions aren't known yet (e.g. performance network media)
      if (w === 0 && h === 0) return true;
      return Math.max(w, h) >= minSizePx;
    });
  }

  // 4. HD-only filter (>= 800px edge or video)
  if (hdOnly) {
    items = items.filter((it) => {
      if (it.kind === MEDIA_KINDS.VIDEO) return true;
      if (it.hdUpgraded) return true;
      return Math.max(it.width || 0, it.height || 0) >= 800;
    });
  }

  // 5. Search query filter (matches URL, alt text, ext, source tag)
  const q = query.trim().toLowerCase();
  if (q) {
    items = items.filter((it) =>
      (it.downloadUrl || '').toLowerCase().includes(q) ||
      (it.alt || '').toLowerCase().includes(q) ||
      (it.ext || '').toLowerCase().includes(q) ||
      (it.source || '').toLowerCase().includes(q)
    );
  }

  // 6. Sorting
  if (sortBy === 'largest') {
    items.sort((a, b) => {
      // Videos bubble near top if same/unknown dimensions
      const areaA = (a.width || 0) * (a.height || 0) + (a.kind === MEDIA_KINDS.VIDEO ? 1_500_000 : 0);
      const areaB = (b.width || 0) * (b.height || 0) + (b.kind === MEDIA_KINDS.VIDEO ? 1_500_000 : 0);
      return areaB - areaA;
    });
  } else if (sortBy === 'type') {
    const rank = { video: 0, image: 1, svg: 2 };
    items.sort((a, b) => (rank[a.kind] ?? 3) - (rank[b.kind] ?? 3) || a.orderIndex - b.orderIndex);
  } else {
    items.sort((a, b) => a.orderIndex - b.orderIndex);
  }

  return items;
}
