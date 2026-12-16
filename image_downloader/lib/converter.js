import { MEDIA_KINDS } from './constants.js';
import { buildZipBlob } from './zip-builder.js';

/**
 * Media filename sanitizer, Canvas format converter (WebP/AVIF/SVG -> PNG/JPG),
 * 1-click Clipboard copy, and Batch ZIP packager.
 */

export function sanitizeName(str, maxLen = 52) {
  if (!str) return 'media';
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
    .slice(0, maxLen) || 'media';
}

export function extractDomain(url = '') {
  try {
    return sanitizeName(new URL(url).hostname.replace(/^www\./, ''), 36);
  } catch {
    return 'web';
  }
}

export function buildMediaFilename(item, index = 0, targetFormat = 'original') {
  const num = String(index + 1).padStart(3, '0');
  let stem = '';

  if (item.alt && item.alt.trim().length >= 3) {
    stem = sanitizeName(item.alt, 40);
  } else if (item.downloadUrl && /^https?:\/\//i.test(item.downloadUrl)) {
    try {
      const seg = new URL(item.downloadUrl).pathname.split('/').filter(Boolean).pop() || '';
      stem = sanitizeName(seg.replace(/\.[a-z0-9]{2,5}$/i, ''), 40);
    } catch {
      stem = '';
    }
  }

  if (!stem || stem === 'image' || stem === 'media') {
    stem = `${item.kind || 'media'}_${num}`;
  } else {
    stem = `${num}_${stem}`;
  }

  let ext = item.ext || (item.kind === MEDIA_KINDS.VIDEO ? 'mp4' : item.kind === MEDIA_KINDS.SVG ? 'svg' : 'jpg');
  if (item.kind !== MEDIA_KINDS.VIDEO && (targetFormat === 'png' || targetFormat === 'jpg')) {
    ext = targetFormat;
  }

  return `${stem}.${ext}`;
}

/**
 * Fetches a media item as a Blob (tries HD URL first, automatically falls back to originalUrl on 404).
 */
export async function fetchMediaBlob(item) {
  if (item.kind === MEDIA_KINDS.SVG && item.svgMarkup) {
    return new Blob([item.svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  }

  const urls = item.hdUpgraded && item.originalUrl && item.originalUrl !== item.downloadUrl
    ? [item.downloadUrl, item.originalUrl]
    : [item.downloadUrl || item.originalUrl];

  let lastErr = null;
  for (const url of urls) {
    try {
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.blob();
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Không thể tải file media.');
}

/**
 * Converts an image/SVG Blob to PNG or JPG using Canvas.
 */
export async function convertImageBlob(blob, targetFormat = 'png', quality = 0.92) {
  if (targetFormat === 'original') return blob;

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể chuyển đổi định dạng ảnh này.'));
      el.src = url;
    });

    const scale = blob.type.includes('svg') ? 2 : 1; // Rasterize SVGs at crisp 2x
    const w = Math.max(1, Math.round((img.naturalWidth || 512) * scale));
    const h = Math.max(1, Math.round((img.naturalHeight || 512) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    if (targetFormat === 'jpg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(img, 0, 0, w, h);

    const mime = targetFormat === 'jpg' ? 'image/jpeg' : 'image/png';
    return await new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 1-Click Copy Image straight to system clipboard as PNG.
 */
export async function copyMediaImageToClipboard(item) {
  const rawBlob = await fetchMediaBlob(item);
  const pngBlob = rawBlob.type === 'image/png' ? rawBlob : await convertImageBlob(rawBlob, 'png');
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
}

/**
 * Triggers a browser file download from a Blob.
 */
export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Packs multiple selected media items into 1 single ZIP file with optional WebP/AVIF -> PNG/JPG conversion!
 */
export async function downloadItemsAsZip(
  items,
  { pageUrl = '', targetFormat = 'original', onProgress = null } = {}
) {
  const entries = [];
  let failed = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (onProgress) onProgress(i + 1, items.length);

    try {
      let blob = await fetchMediaBlob(item);
      let fmt = targetFormat;
      if (item.kind !== MEDIA_KINDS.VIDEO && (fmt === 'png' || fmt === 'jpg')) {
        try {
          blob = await convertImageBlob(blob, fmt);
        } catch {
          fmt = 'original';
        }
      }
      const data = new Uint8Array(await blob.arrayBuffer());
      const name = buildMediaFilename(item, i, fmt);
      entries.push({ name, data });
    } catch {
      failed++;
    }
  }

  if (entries.length === 0) {
    throw new Error('Không thể tải file nào vào ZIP (máy chủ chặn truy cập).');
  }

  const domain = extractDomain(pageUrl);
  const dateStr = new Date().toISOString().slice(0, 10);
  const zipBlob = buildZipBlob(entries);
  triggerBlobDownload(zipBlob, `${domain}_media_${dateStr}.zip`);

  return { packed: entries.length, failed, sizeBytes: zipBlob.size };
}
