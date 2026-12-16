import { findBestOverlapOffset, findSmartCutYOnCanvas } from './algorithms.js';

/**
 * Canvas stitching math & DOM canvas builder.
 * Supports HiDPI screens, overlap pixel-seam alignment, safe GPU dimension downscaling,
 * and content-aware smart chunk splitting.
 */

export const SAFE_MAX_CANVAS_EDGE = 16384;
export const SAFE_MAX_CANVAS_AREA = 16384 * 8192;

export function computeCanvasLayout({
  cssWidth,
  cssHeight,
  dpr = 1,
  maxEdge = SAFE_MAX_CANVAS_EDGE,
  maxArea = SAFE_MAX_CANVAS_AREA
}) {
  const safeDpr = Math.max(1, Number(dpr) || 1);
  const rawW = Math.max(1, Math.round(cssWidth * safeDpr));
  const rawH = Math.max(1, Math.round(cssHeight * safeDpr));

  let scale = 1;
  if (rawW > maxEdge) scale = Math.min(scale, maxEdge / rawW);
  if (rawH > maxEdge) scale = Math.min(scale, maxEdge / rawH);

  const scaledArea = (rawW * scale) * (rawH * scale);
  if (scaledArea > maxArea) {
    scale *= Math.sqrt(maxArea / scaledArea);
  }

  return {
    rawWidth: rawW,
    rawHeight: rawH,
    width: Math.max(1, Math.floor(rawW * scale)),
    height: Math.max(1, Math.floor(rawH * scale)),
    effectiveScale: safeDpr * scale,
    wasDownscaled: scale < 0.9999
  };
}

export function computeTileRects(tile, imgNaturalW, imgNaturalH, effectiveScale) {
  const actualDprX = tile.viewportW > 0 ? imgNaturalW / tile.viewportW : 1;
  const actualDprY = tile.viewportH > 0 ? imgNaturalH / tile.viewportH : 1;

  const sx = Math.max(0, Math.round((tile.cropX || 0) * actualDprX));
  const sy = Math.max(0, Math.round((tile.cropY || 0) * actualDprY));
  const sw = Math.min(imgNaturalW - sx, Math.max(1, Math.round(tile.cropW * actualDprX)));
  const sh = Math.min(imgNaturalH - sy, Math.max(1, Math.round(tile.cropH * actualDprY)));

  const dx = Math.round((tile.destX || 0) * effectiveScale);
  const dy = Math.round((tile.destY || 0) * effectiveScale);
  const dw = Math.max(1, Math.round(tile.cropW * effectiveScale));
  const dh = Math.max(1, Math.round(tile.cropH * effectiveScale));

  return { sx, sy, sw, sh, dx, dy, dw, dh };
}

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể giải mã khung ảnh đã chụp.'));
    img.src = dataUrl;
  });
}

/**
 * Stitches an array of captured tiles into a single HTMLCanvasElement,
 * optionally applying pixel-overlap seam alignment on scrolling tiles.
 */
export async function stitchTilesToCanvas(
  session,
  { maxEdge = SAFE_MAX_CANVAS_EDGE, smartSeamAlign = true } = {}
) {
  const layout = computeCanvasLayout({
    cssWidth: session.totalWidth,
    cssHeight: session.totalHeight,
    dpr: session.devicePixelRatio || 1,
    maxEdge
  });

  const canvas = document.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let cumulativeDyOffset = 0;
  let lastPaintedBottom = 0;

  for (let i = 0; i < session.tiles.length; i++) {
    const tile = session.tiles[i];
    const img = await loadImage(tile.dataUrl);
    const rects = computeTileRects(tile, img.naturalWidth, img.naturalHeight, layout.effectiveScale);

    // Pixel-overlap seam alignment for middle/subsequent tiles when overlap band exists
    if (smartSeamAlign && i > 0 && tile.overlapPx > 8 && lastPaintedBottom > 40) {
      try {
        const expectedOverlapScaled = Math.round(tile.overlapPx * layout.effectiveScale);
        const stripAH = Math.min(48, lastPaintedBottom);
        const stripBH = Math.min(rects.dh, expectedOverlapScaled + 48);

        if (stripAH >= 16 && stripBH >= 24 && rects.dw === canvas.width) {
          const stripA = ctx.getImageData(0, lastPaintedBottom - stripAH, canvas.width, stripAH).data;

          // Render scaled top of tile B into temporary strip canvas
          const tmpB = document.createElement('canvas');
          tmpB.width = rects.dw;
          tmpB.height = stripBH;
          const bCtx = tmpB.getContext('2d', { willReadFrequently: true });
          const srcHForStrip = Math.min(rects.sh, Math.round((stripBH / rects.dh) * rects.sh));
          bCtx.drawImage(img, rects.sx, rects.sy, rects.sw, srcHForStrip, 0, 0, rects.dw, stripBH);
          const stripB = bCtx.getImageData(0, 0, rects.dw, stripBH).data;

          const alignedShift = findBestOverlapOffset(
            stripA,
            stripB,
            canvas.width,
            stripAH,
            stripBH,
            expectedOverlapScaled
          );
          if (alignedShift !== null) {
            const delta = expectedOverlapScaled - alignedShift;
            if (Math.abs(delta) <= 24) {
              cumulativeDyOffset += delta;
            }
          }
        }
      } catch {
        // Ignore and use exact DOM coordinate
      }
    }

    const finalDy = Math.max(0, rects.dy + cumulativeDyOffset);
    ctx.drawImage(img, rects.sx, rects.sy, rects.sw, rects.sh, rects.dx, finalDy, rects.dw, rects.dh);
    lastPaintedBottom = Math.min(canvas.height, finalDy + rects.dh);
  }

  // Trim bottom if seam alignment shifted upward cleanly
  if (lastPaintedBottom > 0 && lastPaintedBottom < canvas.height - 2 && Math.abs(cumulativeDyOffset) > 0) {
    const trimmed = document.createElement('canvas');
    trimmed.width = canvas.width;
    trimmed.height = lastPaintedBottom;
    trimmed.getContext('2d').drawImage(canvas, 0, 0, canvas.width, lastPaintedBottom, 0, 0, canvas.width, lastPaintedBottom);
    return {
      canvas: trimmed,
      layout: { ...layout, height: lastPaintedBottom }
    };
  }

  return { canvas, layout };
}

/**
 * Splits a tall canvas into evenly-sized slices, using content-aware smart seam detection
 * so text lines and UI cards are never sliced in half.
 */
export function splitCanvasIntoChunks(
  sourceCanvas,
  maxChunkHeight = 3500,
  { smartSplit = true } = {}
) {
  const safeHeight = Math.max(400, Math.round(maxChunkHeight));
  const totalH = sourceCanvas.height;
  const totalW = sourceCanvas.width;

  if (totalH <= safeHeight) {
    return [sourceCanvas];
  }

  const slices = [];
  let offsetY = 0;
  while (offsetY < totalH) {
    let nextY = Math.min(totalH, offsetY + safeHeight);
    if (smartSplit && nextY < totalH) {
      const searchR = Math.min(180, Math.floor(safeHeight * 0.12));
      const smartY = findSmartCutYOnCanvas(sourceCanvas, nextY, searchR);
      if (smartY > offsetY + 200 && smartY < totalH) {
        nextY = smartY;
      }
    }

    const h = Math.max(1, nextY - offsetY);
    const slice = document.createElement('canvas');
    slice.width = totalW;
    slice.height = h;
    slice.getContext('2d').drawImage(sourceCanvas, 0, offsetY, totalW, h, 0, 0, totalW, h);
    slices.push(slice);
    offsetY = nextY;
  }
  return slices;
}

export function createThumbnailDataUrl(canvas, maxWidth = 420, maxHeight = 320) {
  const ratio = Math.min(maxWidth / canvas.width, maxHeight / Math.min(canvas.height, canvas.width * 1.4), 1);
  const thumbW = Math.max(1, Math.round(canvas.width * ratio));
  const srcH = Math.min(canvas.height, Math.round(canvas.width * 1.35));
  const thumbH = Math.max(1, Math.round(srcH * ratio));

  const thumb = document.createElement('canvas');
  thumb.width = thumbW;
  thumb.height = thumbH;
  const ctx = thumb.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, thumbW, thumbH);
  ctx.drawImage(canvas, 0, 0, canvas.width, srcH, 0, 0, thumbW, thumbH);
  return thumb.toDataURL('image/jpeg', 0.78);
}
