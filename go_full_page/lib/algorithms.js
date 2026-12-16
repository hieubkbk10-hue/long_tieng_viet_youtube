/**
 * Pure image & layout algorithms for GoFullPage Pro.
 * Zero external dependencies — works in both Browser Canvas & Node unit tests (via raw RGBA buffers).
 */

/**
 * 1. CONTENT-AWARE SMART SPLIT (Horizontal Energy Projection)
 * Scans rows around `targetY` (±searchRadius) and finds the quietest horizontal seam
 * (minimum row color variance + horizontal edge gradient) so PDFs and long-image slices
 * never slice through text lines or UI cards.
 */
export function findSmartCutRow(rgba, width, height, targetY, searchRadius = 160) {
  const clampedTarget = Math.max(1, Math.min(height - 1, Math.round(targetY)));
  const minY = Math.max(1, clampedTarget - searchRadius);
  const maxY = Math.min(height - 2, clampedTarget + searchRadius);
  if (minY >= maxY) return clampedTarget;

  // Sample horizontally at stride so even 3000px-wide canvases finish in < 10ms
  const xStep = Math.max(1, Math.floor(width / 240));
  const rowScores = new Float64Array(maxY - minY + 1);

  for (let y = minY; y <= maxY; y++) {
    const rowOff = y * width * 4;
    const prevOff = (y - 1) * width * 4;
    let edgeSum = 0;
    let count = 0;
    let prevLum = -1;

    for (let x = 0; x < width; x += xStep) {
      const i = rowOff + x * 4;
      const lum = rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114;

      // Horizontal edge energy (high on text/icons, ~0 on blank background)
      if (prevLum >= 0) {
        edgeSum += Math.abs(lum - prevLum);
      }
      prevLum = lum;

      // Small vertical gradient penalty so we don't slice right along a card border
      const pi = prevOff + x * 4;
      const pLum = rgba[pi] * 0.299 + rgba[pi + 1] * 0.587 + rgba[pi + 2] * 0.114;
      edgeSum += Math.abs(lum - pLum) * 0.35;
      count++;
    }

    const avgEnergy = count > 0 ? edgeSum / count : 0;
    // Slight preference to stay near targetY when multiple rows are equally blank
    const distPenalty = (Math.abs(y - clampedTarget) / Math.max(1, searchRadius)) * 1.25;
    rowScores[y - minY] = avgEnergy + distPenalty;
  }

  let bestY = clampedTarget;
  let bestScore = Infinity;
  for (let y = minY; y <= maxY; y++) {
    const s = rowScores[y - minY];
    if (s < bestScore) {
      bestScore = s;
      bestY = y;
    }
  }
  return bestY;
}

/**
 * Convenience wrapper operating directly on an HTMLCanvasElement.
 */
export function findSmartCutYOnCanvas(canvas, targetY, searchRadius = 160) {
  const y0 = Math.max(0, Math.round(targetY - searchRadius - 1));
  const y1 = Math.min(canvas.height, Math.round(targetY + searchRadius + 2));
  const sliceH = y1 - y0;
  if (sliceH < 4) return Math.round(targetY);

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const imgData = ctx.getImageData(0, y0, canvas.width, sliceH);
  const localBest = findSmartCutRow(
    imgData.data,
    canvas.width,
    sliceH,
    targetY - y0,
    Math.min(searchRadius, Math.floor(sliceH / 2) - 1)
  );
  return y0 + localBest;
}

/**
 * 2. AUTO-TRIM WHITESPACE / EXCESS MARGINS
 * Detects uniform outer margins (e.g., 2K/4K ultrawide side rails) and returns tight content bounds
 * with a clean breathing padding.
 */
export function computeAutoTrimBoundsFromRgba(rgba, width, height, { tolerance = 14, keepPadding = 16 } = {}) {
  if (width < 20 || height < 20) {
    return { x: 0, y: 0, w: width, h: height, trimmed: false };
  }

  // Reference background color sampled from top-left & top-right corners
  const corners = [
    0,
    (width - 1) * 4,
    ((height - 1) * width) * 4,
    ((height - 1) * width + (width - 1)) * 4
  ];
  const bgR = rgba[corners[0]];
  const bgG = rgba[corners[0] + 1];
  const bgB = rgba[corners[0] + 2];
  const bgA = rgba[corners[0] + 3];

  const isBgPixel = (idx) => {
    if (bgA < 10) return rgba[idx + 3] < 10;
    return (
      Math.abs(rgba[idx] - bgR) <= tolerance &&
      Math.abs(rgba[idx + 1] - bgG) <= tolerance &&
      Math.abs(rgba[idx + 2] - bgB) <= tolerance &&
      Math.abs(rgba[idx + 3] - bgA) <= tolerance
    );
  };

  const xStep = Math.max(1, Math.floor(width / 400));
  const yStep = Math.max(1, Math.floor(height / 400));

  let top = 0;
  topLoop: for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x += xStep) {
      if (!isBgPixel((y * width + x) * 4)) {
        top = y;
        break topLoop;
      }
    }
  }

  let bottom = height - 1;
  bottomLoop: for (let y = height - 1; y >= top; y--) {
    for (let x = 0; x < width; x += xStep) {
      if (!isBgPixel((y * width + x) * 4)) {
        bottom = y;
        break bottomLoop;
      }
    }
  }

  let left = 0;
  leftLoop: for (let x = 0; x < width; x++) {
    for (let y = top; y <= bottom; y += yStep) {
      if (!isBgPixel((y * width + x) * 4)) {
        left = x;
        break leftLoop;
      }
    }
  }

  let right = width - 1;
  rightLoop: for (let x = width - 1; x >= left; x--) {
    for (let y = top; y <= bottom; y += yStep) {
      if (!isBgPixel((y * width + x) * 4)) {
        right = x;
        break rightLoop;
      }
    }
  }

  const x = Math.max(0, left - keepPadding);
  const y = Math.max(0, top - keepPadding);
  const maxX = Math.min(width, right + 1 + keepPadding);
  const maxY = Math.min(height, bottom + 1 + keepPadding);
  const w = Math.max(1, maxX - x);
  const h = Math.max(1, maxY - y);

  const trimmed = w < width - 8 || h < height - 8;
  return { x, y, w, h, trimmed };
}

export function computeAutoTrimBounds(canvas, opts = {}) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  return computeAutoTrimBoundsFromRgba(data, canvas.width, canvas.height, opts);
}

/**
 * 3. PIXEL-OVERLAP SEAM ALIGNMENT (Cross-Correlation / SAD)
 * Given a strip from the bottom of tile A and the top of tile B, finds the exact vertical
 * shift (overlapPx) where tile B best aligns with tile A.
 * Returns null if the seam lacks texture (solid flat color) to prevent false drift.
 */
export function findBestOverlapOffset(stripARgba, stripBRgba, width, stripAHeight, stripBHeight, expectedOverlap) {
  const templateH = Math.min(18, Math.floor(stripAHeight / 2), Math.floor(stripBHeight / 2));
  if (templateH < 6 || width < 16) return null;

  const xStep = Math.max(1, Math.floor(width / 160));
  const templateStartY = stripAHeight - templateH;

  // Verify template strip has real texture (variance > threshold), else skip alignment
  let lumSum = 0;
  let lumSq = 0;
  let samples = 0;
  for (let r = 0; r < templateH; r += 2) {
    const rowOff = (templateStartY + r) * width * 4;
    for (let x = 0; x < width; x += xStep) {
      const i = rowOff + x * 4;
      const lum = stripARgba[i] * 0.299 + stripARgba[i + 1] * 0.587 + stripARgba[i + 2] * 0.114;
      lumSum += lum;
      lumSq += lum * lum;
      samples++;
    }
  }
  const mean = lumSum / Math.max(1, samples);
  const variance = lumSq / Math.max(1, samples) - mean * mean;
  if (variance < 35) return null; // Flat background: trust exact DOM scroll offset

  const minShift = Math.max(0, Math.round(expectedOverlap) - 24);
  const maxShift = Math.min(stripBHeight - templateH, Math.round(expectedOverlap) + 24);
  if (minShift > maxShift) return null;

  let bestShift = Math.round(expectedOverlap);
  let bestSad = Infinity;

  for (let shift = minShift; shift <= maxShift; shift++) {
    let sad = 0;
    let count = 0;
    for (let r = 0; r < templateH; r += 2) {
      const offA = (templateStartY + r) * width * 4;
      const offB = (shift + r) * width * 4;
      for (let x = 0; x < width; x += xStep) {
        const iA = offA + x * 4;
        const iB = offB + x * 4;
        sad +=
          Math.abs(stripARgba[iA] - stripBRgba[iB]) +
          Math.abs(stripARgba[iA + 1] - stripBRgba[iB + 1]) +
          Math.abs(stripARgba[iA + 2] - stripBRgba[iB + 2]);
        count++;
      }
    }
    const avgSad = sad / Math.max(1, count * 3);
    if (avgSad < bestSad) {
      bestSad = avgSad;
      bestShift = shift;
    }
  }

  // Accept seam alignment only when match confidence is high (avg channel error < 10)
  return bestSad < 10 ? bestShift : null;
}

/**
 * 4. VISUAL PIXEL DIFF (Before vs After comparison)
 * Compares two RGBA buffers of the same dimensions, outputs a red-highlighted diff RGBA buffer
 * plus diffPixels & diffPercent.
 */
export function computePixelDiffBuffers(rgbaA, rgbaB, width, height, threshold = 18) {
  const out = new Uint8ClampedArray(width * height * 4);
  let diffPixels = 0;
  const total = width * height;

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const dr = Math.abs(rgbaA[p] - rgbaB[p]);
    const dg = Math.abs(rgbaA[p + 1] - rgbaB[p + 1]);
    const db = Math.abs(rgbaA[p + 2] - rgbaB[p + 2]);
    const da = Math.abs(rgbaA[p + 3] - rgbaB[p + 3]);

    if (dr + dg + db + da > threshold * 2) {
      diffPixels++;
      // Vivid coral-red highlight for changed pixels
      out[p] = 239;
      out[p + 1] = 68;
      out[p + 2] = 68;
      out[p + 3] = 255;
    } else {
      // Softened desaturated light background so diffs jump out clearly
      const lum = Math.round(rgbaB[p] * 0.299 + rgbaB[p + 1] * 0.587 + rgbaB[p + 2] * 0.114);
      const soft = Math.round(lum * 0.45 + 255 * 0.55);
      out[p] = soft;
      out[p + 1] = soft;
      out[p + 2] = soft;
      out[p + 3] = 255;
    }
  }

  return {
    diffRgba: out,
    diffPixels,
    totalPixels: total,
    diffPercent: total > 0 ? Number(((diffPixels / total) * 100).toFixed(2)) : 0
  };
}

/**
 * 5. SMART TARGET-SIZE COMPRESSION (Binary Search Quality Optimizer)
 * Finds the highest quality JPEG/WebP blob whose byte size fits within `targetBytes`.
 */
export async function compressCanvasToTargetSize(
  canvas,
  { format = 'webp', targetBytes = 1024 * 1024 } = {}
) {
  const mime = format === 'jpg' ? 'image/jpeg' : 'image/webp';
  const toBlob = (c, q) => new Promise((resolve) => c.toBlob(resolve, mime, q));

  let workCanvas = canvas;
  if (format === 'jpg') {
    workCanvas = document.createElement('canvas');
    workCanvas.width = canvas.width;
    workCanvas.height = canvas.height;
    const ctx = workCanvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, workCanvas.width, workCanvas.height);
    ctx.drawImage(canvas, 0, 0);
  }

  // Fast path: max quality already fits
  const highBlob = await toBlob(workCanvas, 0.96);
  if (highBlob.size <= targetBytes) {
    return { blob: highBlob, quality: 96, scaled: false };
  }

  // Binary search quality in [0.25 .. 0.95]
  let lo = 0.25;
  let hi = 0.95;
  let bestBlob = null;
  let bestQ = lo;

  for (let iter = 0; iter < 7; iter++) {
    const mid = (lo + hi) / 2;
    const b = await toBlob(workCanvas, mid);
    if (b.size <= targetBytes) {
      bestBlob = b;
      bestQ = mid;
      lo = mid;
    } else {
      hi = mid;
    }
  }

  if (bestBlob) {
    return { blob: bestBlob, quality: Math.round(bestQ * 100), scaled: false };
  }

  // Graceful fallback: progressively downscale if image is huge
  let scale = 0.85;
  while (scale >= 0.35) {
    const tmp = document.createElement('canvas');
    tmp.width = Math.max(1, Math.round(workCanvas.width * scale));
    tmp.height = Math.max(1, Math.round(workCanvas.height * scale));
    const ctx = tmp.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(workCanvas, 0, 0, tmp.width, tmp.height);
    const b = await toBlob(tmp, 0.72);
    if (b.size <= targetBytes) {
      return { blob: b, quality: 72, scaled: true };
    }
    scale -= 0.15;
  }

  const fallback = await toBlob(workCanvas, 0.3);
  return { blob: fallback, quality: 30, scaled: false };
}

/**
 * 6. PII REGEX PATTERNS (Used by DOM Auto-Redact Scanner & Unit Tests)
 */
export const PII_PATTERNS = [
  { kind: 'email', regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { kind: 'phone', regex: /(?:\+84|0)(?:3|5|7|8|9)\d{8}\b|\+\d{1,3}[\s.-]?\(?\d{2,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4}\b/g },
  { kind: 'card', regex: /\b(?:\d[ -]*?){13,16}\b/g },
  { kind: 'token', regex: /\b(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|Bearer\s+[A-Za-z0-9._-]{16,})\b/g }
];

export function findPiiMatchesInText(text) {
  if (!text || text.length < 6) return [];
  const matches = [];
  for (const { kind, regex } of PII_PATTERNS) {
    regex.lastIndex = 0;
    let m;
    while ((m = regex.exec(text)) !== null) {
      if (kind === 'card') {
        const digits = m[0].replace(/\D/g, '');
        if (digits.length < 13 || digits.length > 16) continue;
      }
      matches.push({ kind, start: m.index, end: m.index + m[0].length, value: m[0] });
    }
  }
  return matches;
}

/**
 * 7. COLLAPSE BLANK VERTICAL GAPS
 * Detects contiguous uniform blank horizontal bands taller than `minGapPx`
 * and computes vertical segments to keep so each huge blank gap collapses to `keepGapPx`.
 */
export function computeCollapsedGapSegments(
  rgba,
  width,
  height,
  { minGapPx = 120, keepGapPx = 32, energyThreshold = 2.6 } = {}
) {
  if (height <= minGapPx || width < 8) {
    return { segments: [{ srcY: 0, dstY: 0, h: height }], newHeight: height, removedPx: 0, gapCount: 0 };
  }

  const xStep = Math.max(1, Math.floor(width / 200));
  const isBlank = new Uint8Array(height);

  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 4;
    const prevOff = y > 0 ? (y - 1) * width * 4 : rowOff;
    let diffSum = 0;
    let count = 0;
    let prevR = rgba[rowOff];
    let prevG = rgba[rowOff + 1];
    let prevB = rgba[rowOff + 2];

    for (let x = 0; x < width; x += xStep) {
      const i = rowOff + x * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];

      // Horizontal color change within the same row
      diffSum += (Math.abs(r - prevR) + Math.abs(g - prevG) + Math.abs(b - prevB)) / 3;
      prevR = r;
      prevG = g;
      prevB = b;

      // Vertical continuity with previous row
      const pi = prevOff + x * 4;
      diffSum += (Math.abs(r - rgba[pi]) + Math.abs(g - rgba[pi + 1]) + Math.abs(b - rgba[pi + 2])) / 6;
      count++;
    }

    if (count > 0 && diffSum / count <= energyThreshold) {
      isBlank[y] = 1;
    }
  }

  // Build keep segments by collapsing runs of blank rows > minGapPx down to keepGapPx
  const segments = [];
  let y = 0;
  let dstY = 0;
  let removedPx = 0;
  let gapCount = 0;

  while (y < height) {
    if (isBlank[y]) {
      let runEnd = y;
      while (runEnd < height && isBlank[runEnd]) runEnd++;
      const runLen = runEnd - y;
      if (runLen > minGapPx) {
        const keepTop = Math.floor(keepGapPx / 2);
        const keepBot = keepGapPx - keepTop;
        if (keepTop > 0) {
          segments.push({ srcY: y, dstY, h: keepTop });
          dstY += keepTop;
        }
        if (keepBot > 0) {
          segments.push({ srcY: runEnd - keepBot, dstY, h: keepBot });
          dstY += keepBot;
        }
        removedPx += runLen - keepGapPx;
        gapCount++;
      } else {
        segments.push({ srcY: y, dstY, h: runLen });
        dstY += runLen;
      }
      y = runEnd;
    } else {
      let runEnd = y;
      while (runEnd < height && !isBlank[runEnd]) runEnd++;
      const runLen = runEnd - y;
      segments.push({ srcY: y, dstY, h: runLen });
      dstY += runLen;
      y = runEnd;
    }
  }

  return { segments, newHeight: Math.max(1, dstY), removedPx, gapCount };
}

/**
 * 8. EXTRACT DOMINANT COLOR PALETTE (Fast 5-bit RGB Quantization + Perceptual Deduplication)
 * Extracts up to `maxColors` distinct dominant #HEX colors from an RGBA buffer.
 */
export function extractDominantPaletteFromRgba(rgba, width, height, maxColors = 6) {
  const buckets = new Map();
  const totalPixels = width * height;
  const stride = Math.max(1, Math.floor(totalPixels / 25000));

  for (let p = 0; p < totalPixels; p += stride) {
    const i = p * 4;
    if (rgba[i + 3] < 128) continue;
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];

    // Quantize to 16-step bins (4-bit per channel -> 4096 bins max)
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    let entry = buckets.get(key);
    if (!entry) {
      entry = { rSum: 0, gSum: 0, bSum: 0, count: 0 };
      buckets.set(key, entry);
    }
    entry.rSum += r;
    entry.gSum += g;
    entry.bSum += b;
    entry.count++;
  }

  const sorted = Array.from(buckets.values())
    .map((e) => {
      const r = Math.round(e.rSum / e.count);
      const g = Math.round(e.gSum / e.count);
      const b = Math.round(e.bSum / e.count);
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
      // Slightly boost chromatic brand colors so a webpage's accent colors aren't drowned by white
      const score = e.count * (1 + sat * 1.6);
      return { r, g, b, count: e.count, score };
    })
    .sort((a, b) => b.score - a.score);

  const picked = [];
  const minDistSq = 46 * 46;

  for (const c of sorted) {
    if (picked.length >= maxColors) break;
    const tooClose = picked.some((p) => {
      const dr = p.r - c.r;
      const dg = p.g - c.g;
      const db = p.b - c.b;
      return dr * dr + dg * dg + db * db < minDistSq;
    });
    if (!tooClose) picked.push(c);
  }

  const toHex = (n) => n.toString(16).padStart(2, '0').toUpperCase();
  return picked.map((c) => `#${toHex(c.r)}${toHex(c.g)}${toHex(c.b)}`);
}

