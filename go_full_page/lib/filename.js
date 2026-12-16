/**
 * Sanitizes and formats export filenames from a user template.
 * Supported tokens: {title}, {domain}, {date}, {time}, {mode}
 */

export function sanitizeSegment(str, maxLen = 60) {
  if (!str) return 'untitled';
  return String(str)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_.]+|[-_.]+$/g, '')
    .slice(0, maxLen) || 'capture';
}

export function extractDomain(url) {
  try {
    const parsed = new URL(url);
    return sanitizeSegment(parsed.hostname.replace(/^www\./, ''), 40);
  } catch {
    return 'webpage';
  }
}

export function formatFilename({
  template = '{domain}_{date}_{time}_{mode}',
  title = 'capture',
  url = '',
  mode = 'full',
  extension = 'png',
  date = new Date(),
  suffix = ''
} = {}) {
  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const timeStr = `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;

  const tokens = {
    '{title}': sanitizeSegment(title, 50),
    '{domain}': extractDomain(url),
    '{date}': dateStr,
    '{time}': timeStr,
    '{mode}': sanitizeSegment(mode, 20)
  };

  let base = template || '{domain}_{date}_{time}';
  for (const [token, value] of Object.entries(tokens)) {
    base = base.split(token).join(value);
  }

  base = sanitizeSegment(base, 110);
  if (suffix) {
    base = `${base}_${sanitizeSegment(suffix, 24)}`;
  }

  const cleanExt = String(extension || 'png').replace(/^\./, '').toLowerCase();
  return `${base}.${cleanExt}`;
}
