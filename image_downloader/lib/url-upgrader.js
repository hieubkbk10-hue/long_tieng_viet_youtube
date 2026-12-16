/**
 * Smart HD URL Upgrader & Media Format Detector.
 * Rewrites common CDN/platform thumbnail URLs to their full original HD versions.
 */

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp', 'ico', 'svg']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv', 'ogg', 'm3u8', 'mpd']);

export function detectExtensionFromUrl(rawUrl = '', fallbackKind = 'image') {
  if (!rawUrl) return fallbackKind === 'video' ? 'mp4' : 'png';
  if (rawUrl.startsWith('data:image/svg')) return 'svg';
  if (rawUrl.startsWith('data:image/')) {
    const m = rawUrl.match(/^data:image\/([a-z0-9+.-]+)/i);
    if (m) return m[1].replace('jpeg', 'jpg').replace('svg+xml', 'svg').toLowerCase();
  }
  if (rawUrl.startsWith('data:video/')) {
    const m = rawUrl.match(/^data:video\/([a-z0-9+.-]+)/i);
    if (m) return m[1].toLowerCase();
  }

  try {
    const u = new URL(rawUrl);
    const formatParam = u.searchParams.get('format') || u.searchParams.get('fm');
    if (formatParam && (IMAGE_EXTS.has(formatParam.toLowerCase()) || VIDEO_EXTS.has(formatParam.toLowerCase()))) {
      return formatParam.toLowerCase().replace('jpeg', 'jpg');
    }
    const cleanPath = u.pathname.toLowerCase();
    const match = cleanPath.match(/\.([a-z0-9]{2,5})(?:$|\/|@)/);
    if (match) {
      const ext = match[1].replace('jpeg', 'jpg');
      if (IMAGE_EXTS.has(ext) || VIDEO_EXTS.has(ext)) return ext;
    }
  } catch {
    // ignore malformed URL
  }
  return fallbackKind === 'video' ? 'mp4' : fallbackKind === 'svg' ? 'svg' : 'jpg';
}

export function isVideoUrl(rawUrl = '') {
  if (!rawUrl) return false;
  if (rawUrl.startsWith('data:video/')) return true;
  const ext = detectExtensionFromUrl(rawUrl, 'image');
  return VIDEO_EXTS.has(ext);
}

/**
 * Attempts to upgrade a known thumbnail URL to its full HD original URL.
 * Returns { url, upgraded: boolean, rule?: string }.
 */
export function upgradeToHdUrl(rawUrl) {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
    return { url: rawUrl, upgraded: false };
  }

  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();

    // 1. Twitter / X (pbs.twimg.com) -> ?name=orig
    if (host.endsWith('pbs.twimg.com')) {
      const curName = u.searchParams.get('name');
      if (curName !== 'orig') {
        u.searchParams.set('name', 'orig');
        return { url: u.toString(), upgraded: true, rule: 'twitter-orig' };
      }
      return { url: rawUrl, upgraded: false };
    }

    // 2. Pinterest (i.pinimg.com/236x/... -> /originals/...)
    if (host.endsWith('pinimg.com') && /\/(\d+x|736x|474x|236x)\//.test(u.pathname)) {
      u.pathname = u.pathname.replace(/\/(\d+x|736x|474x|236x)\//, '/originals/');
      return { url: u.toString(), upgraded: true, rule: 'pinterest-orig' };
    }

    // 3. Shopee CDN (susercontent.com / cf.shopee.* ending with _tn)
    if ((host.includes('shopee') || host.includes('susercontent')) && /_tn(?=\.|$)/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/_tn(?=\.|$)/i, '');
      return { url: u.toString(), upgraded: true, rule: 'shopee-orig' };
    }

    // 4. YouTube thumbnails (hqdefault/mqdefault/sddefault -> maxresdefault)
    if (host.includes('ytimg.com') && /\/(hqdefault|mqdefault|sddefault|default)\.jpg$/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/\/(hqdefault|mqdefault|sddefault|default)\.jpg$/i, '/maxresdefault.jpg');
      return { url: u.toString(), upgraded: true, rule: 'youtube-maxres' };
    }

    // 5. Unsplash (images.unsplash.com) -> w=2400&q=95
    if (host === 'images.unsplash.com') {
      const curW = Number(u.searchParams.get('w') || 0);
      if (curW > 0 && curW < 2000) {
        u.searchParams.set('w', '2400');
        u.searchParams.set('q', '95');
        return { url: u.toString(), upgraded: true, rule: 'unsplash-hd' };
      }
    }

    // 6. Google UserContent / Blogger (=s200 / =w400-h300 -> =s0)
    if (host.includes('googleusercontent.com') || host.includes('ggpht.com')) {
      if (/=[swh]\d+[^/]*$/i.test(u.pathname)) {
        u.pathname = u.pathname.replace(/=[swh]\d+[^/]*$/i, '=s0');
        return { url: u.toString(), upgraded: true, rule: 'google-s0' };
      }
    }

    // 7. WordPress scaled thumbnails (photo-300x200.jpg -> photo.jpg)
    if (/-\d{2,4}x\d{2,4}(\.(?:jpe?g|png|webp))$/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/-\d{2,4}x\d{2,4}(\.(?:jpe?g|png|webp))$/i, '$1');
      return { url: u.toString(), upgraded: true, rule: 'wordpress-orig' };
    }

    // 8. Shopify CDN (_300x300.jpg or _small.png -> .jpg/.png)
    if (host.includes('shopify.com') && /_(?:\d+x\d*|\d*x\d+|pico|icon|thumb|small|compact|medium|large)(\.(?:jpe?g|png|webp))$/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(
        /_(?:\d+x\d*|\d*x\d+|pico|icon|thumb|small|compact|medium|large)(\.(?:jpe?g|png|webp))$/i,
        '$1'
      );
      return { url: u.toString(), upgraded: true, rule: 'shopify-orig' };
    }

    // 9. Next.js Image Optimizer (/_next/image?url=...&w=640 -> bump w=3840)
    if (u.pathname === '/_next/image' && u.searchParams.has('url')) {
      const curW = Number(u.searchParams.get('w') || 0);
      if (curW > 0 && curW < 1920) {
        u.searchParams.set('w', '3840');
        u.searchParams.set('q', '95');
        return { url: u.toString(), upgraded: true, rule: 'nextjs-hd' };
      }
    }
  } catch {
    // ignore
  }

  return { url: rawUrl, upgraded: false };
}

/**
 * Generates a normalized deduplication key (strips resize query params so thumb & HD collapse into 1 entry).
 */
export function normalizeMediaKey(rawUrl = '') {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('data:')) {
    return rawUrl.slice(0, 128) + ':' + rawUrl.length;
  }
  try {
    const u = new URL(rawUrl);
    ['w', 'width', 'h', 'height', 'q', 'quality', 'dpr', 'auto', 'fit', 'name'].forEach((k) =>
      u.searchParams.delete(k)
    );
    return `${u.origin}${u.pathname}${u.search}`.toLowerCase();
  } catch {
    return rawUrl.toLowerCase();
  }
}
