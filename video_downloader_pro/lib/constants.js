export const ENGINE_BASE_URL = 'http://127.0.0.1:47821';

export const PLATFORMS = {
  youtube: {
    id: 'youtube',
    label: 'YouTube',
    short: 'YT',
    referer: 'https://www.youtube.com/',
    badgeClass: 'pill-youtube',
  },
  bilibili: {
    id: 'bilibili',
    label: 'Bilibili',
    short: 'Bili',
    referer: 'https://www.bilibili.com/',
    badgeClass: 'pill-bilibili',
  },
  facebook: {
    id: 'facebook',
    label: 'Facebook',
    short: 'FB',
    referer: 'https://www.facebook.com/',
    badgeClass: 'pill-facebook',
  },
  tiktok: {
    id: 'tiktok',
    label: 'TikTok',
    short: 'TT',
    referer: 'https://www.tiktok.com/',
    badgeClass: 'pill-tiktok',
  },
  generic: {
    id: 'generic',
    label: 'Web Video',
    short: 'Web',
    referer: '',
    badgeClass: 'pill-generic',
  },
};

export function detectPlatformFromUrl(url = '') {
  const u = String(url).toLowerCase();
  if (/(^https?:\/\/)?([^/]+\.)?(youtube\.com|youtu\.be)\//.test(u)) return 'youtube';
  if (/(^https?:\/\/)?([^/]+\.)?(bilibili\.com|b23\.tv)\//.test(u)) return 'bilibili';
  if (/(^https?:\/\/)?([^/]+\.)?(facebook\.com|fb\.watch|fb\.com)\//.test(u)) return 'facebook';
  if (/(^https?:\/\/)?([^/]+\.)?(tiktok\.com|vt\.tiktok\.com|vm\.tiktok\.com)\//.test(u)) return 'tiktok';
  return 'generic';
}

export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = n;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

export function formatSpeed(bps) {
  const n = Number(bps);
  if (!Number.isFinite(n) || n <= 0) return '—';
  return `${formatBytes(n)}/s`;
}

export function formatDuration(seconds) {
  const total = Math.floor(Number(seconds) || 0);
  if (total <= 0) return '';
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (v) => String(v).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function formatEta(seconds) {
  const s = Math.floor(Number(seconds));
  if (!Number.isFinite(s) || s < 0) return '';
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}p ${String(rem).padStart(2, '0')}s`;
}

export function sanitizeDownloadFilename(title, quality, ext = 'mp4') {
  const base = String(title || 'streamvault_video')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 96) || 'streamvault_video';
  const q = quality ? ` [${String(quality).replace(/[<>:"/\\|?*]/g, '')}]` : '';
  const safeExt = String(ext || 'mp4').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp4';
  return `${base}${q}.${safeExt}`;
}
