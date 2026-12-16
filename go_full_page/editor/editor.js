import {
  compressCanvasToTargetSize,
  computeAutoTrimBounds,
  computeCollapsedGapSegments,
  computePixelDiffBuffers,
  extractDominantPaletteFromRgba
} from '../lib/algorithms.js';
import { GRADIENT_PRESETS, MODE_LABELS } from '../lib/constants.js';
import { formatFilename } from '../lib/filename.js';
import { exportCanvasToPdfBlob } from '../lib/pdf-exporter.js';
import {
  createThumbnailDataUrl,
  splitCanvasIntoChunks,
  stitchTilesToCanvas
} from '../lib/stitcher.js';
import {
  clearAllHistory,
  deleteHistoryItem,
  deletePendingSession,
  getHistoryItem,
  getPendingSession,
  getSettings,
  listHistoryItems,
  saveHistoryItem
} from '../lib/storage.js';

// ============================================================================
// STATE
// ============================================================================

const state = {
  captureMeta: null, // { id, url, title, mode, createdAt, devMeta, piiRects, effectiveScale }
  settings: null,
  baseCanvas: null,
  annotations: [],
  undoStack: [],
  redoStack: [],
  selectedId: null,
  stepCounter: 1,
  piiApplied: false,

  tool: 'select',
  color: '#ef4444',
  strokeWidth: 4,
  fillShape: false,
  blurMode: 'pixelate',

  mockup: {
    aspectRatio: 'auto', // auto | 16:9 | 1:1 | 4:5
    frame: 'none',
    backgroundId: 'none',
    padding: 0,
    radius: 0,
    shadow: 'none',
    devFooter: false,
    watermark: false,
    watermarkText: 'CONFIDENTIAL',
    stampPalette: false
  },

  effects: {
    spotlight: false,
    grayscale: false,
    smartInvert: false
  },
  extractedPalette: [],

  targetSizeKb: 0,
  diffSelection: [], // up to 2 history IDs
  diffHeatmapCanvas: null,

  zoom: 1,
  isSpaceDown: false,
  isPanning: false,
  panStart: null,

  drawing: null,
  draggingAnn: null,
  cropRect: null,
  cropDrag: null
};

// DOM Elements
const stage = document.getElementById('stage');
const previewCanvas = document.getElementById('preview-canvas');
const previewCtx = previewCanvas.getContext('2d');
const loadingOverlay = document.getElementById('loading-overlay');
const loadingText = document.getElementById('loading-text');
const emptyState = document.getElementById('empty-state');
const filenameInput = document.getElementById('filename-input');
const metaDims = document.getElementById('meta-dims');
const metaUrl = document.getElementById('meta-url');
const inlineTextInput = document.getElementById('inline-text-input');
const cropBar = document.getElementById('crop-bar');
const cropDims = document.getElementById('crop-dims');
const cropRatio = document.getElementById('crop-ratio');
const zoomLabel = document.getElementById('zoom-label');
const toastEl = document.getElementById('toast');

const btnUndo = document.getElementById('btn-undo');
const btnRedo = document.getElementById('btn-redo');
const selectedActions = document.getElementById('selected-actions');
const btnAutoPii = document.getElementById('btn-auto-pii');
const piiBtnLabel = document.getElementById('pii-btn-label');
const btnDevFooter = document.getElementById('btn-dev-footer');
const btnSpotlight = document.getElementById('btn-spotlight');
const btnSquintGray = document.getElementById('btn-squint-gray');
const btnSmartInvert = document.getElementById('btn-smart-invert');
const btnExtractPalette = document.getElementById('btn-extract-palette');
const paletteTray = document.getElementById('palette-tray');
const paletteChips = document.getElementById('palette-chips');
const optStampPalette = document.getElementById('opt-stamp-palette');
const optWatermark = document.getElementById('opt-watermark');
const watermarkTextInput = document.getElementById('watermark-text');

// History, Export & Diff UI
const historyDrawer = document.getElementById('history-drawer');
const historyList = document.getElementById('history-list');
const historySearch = document.getElementById('history-search');
const historySummary = document.getElementById('history-summary');
const diffPickerHint = document.getElementById('diff-picker-hint');
const btnRunDiff = document.getElementById('btn-run-diff');

const exportModal = document.getElementById('export-modal');
const splitHeightInput = document.getElementById('split-height');
const splitCountInfo = document.getElementById('split-count-info');

const diffModal = document.getElementById('diff-modal');
const diffStatPill = document.getElementById('diff-stat-pill');
const diffSliderWrap = document.getElementById('diff-slider-wrap');
const diffBeforeClip = document.getElementById('diff-before-clip');
const diffRange = document.getElementById('diff-range');
const diffCanvasBefore = document.getElementById('diff-canvas-before');
const diffCanvasAfter = document.getElementById('diff-canvas-after');
const diffCanvasHeatmap = document.getElementById('diff-canvas-heatmap');

let toastTimer = null;
function showToast(msg, duration = 2600) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), duration);
}

function uid() {
  return `ann_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

// ============================================================================
// HISTORY SNAPSHOTS (UNDO / REDO)
// ============================================================================

function cloneCanvas(src) {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}

function pushUndoSnapshot(includeBase = false) {
  state.undoStack.push({
    annotations: JSON.parse(JSON.stringify(state.annotations)),
    stepCounter: state.stepCounter,
    baseCanvas: includeBase && state.baseCanvas ? cloneCanvas(state.baseCanvas) : null
  });
  if (state.undoStack.length > 40) state.undoStack.shift();
  state.redoStack.length = 0;
  updateUndoButtons();
}

function updateUndoButtons() {
  btnUndo.disabled = state.undoStack.length === 0;
  btnRedo.disabled = state.redoStack.length === 0;
}

function undo() {
  if (state.undoStack.length === 0) return;
  const snap = state.undoStack.pop();
  state.redoStack.push({
    annotations: JSON.parse(JSON.stringify(state.annotations)),
    stepCounter: state.stepCounter,
    baseCanvas: snap.baseCanvas ? cloneCanvas(state.baseCanvas) : null
  });
  state.annotations = snap.annotations;
  state.stepCounter = snap.stepCounter;
  if (snap.baseCanvas) {
    state.baseCanvas = snap.baseCanvas;
    updateMetaDimensions();
  }
  state.selectedId = null;
  updateSelectedUI();
  updateUndoButtons();
  renderPreview();
}

function redo() {
  if (state.redoStack.length === 0) return;
  const snap = state.redoStack.pop();
  state.undoStack.push({
    annotations: JSON.parse(JSON.stringify(state.annotations)),
    stepCounter: state.stepCounter,
    baseCanvas: snap.baseCanvas ? cloneCanvas(state.baseCanvas) : null
  });
  state.annotations = snap.annotations;
  state.stepCounter = snap.stepCounter;
  if (snap.baseCanvas) {
    state.baseCanvas = snap.baseCanvas;
    updateMetaDimensions();
  }
  state.selectedId = null;
  updateSelectedUI();
  updateUndoButtons();
  renderPreview();
}

// ============================================================================
// COMPOSITE & ANNOTATION RENDERER
// ============================================================================

function getMockupMetrics() {
  if (!state.baseCanvas) {
    return { totalW: 0, totalH: 0, pad: 0, headerH: 0, footerH: 0, paletteH: 0, cardX: 0, cardY: 0, imgX: 0, imgY: 0 };
  }
  const pad = state.mockup.padding || 0;
  const headerH = state.mockup.frame !== 'none' ? 38 : 0;
  const footerH = state.mockup.devFooter ? 34 : 0;
  const paletteH = state.mockup.stampPalette && state.extractedPalette.length > 0 ? 44 : 0;

  const cardW = state.baseCanvas.width;
  const cardH = state.baseCanvas.height + headerH + footerH + paletteH;

  let totalW = cardW + pad * 2;
  let totalH = cardH + pad * 2;

  if (state.mockup.aspectRatio && state.mockup.aspectRatio !== 'auto') {
    const [rw, rh] = state.mockup.aspectRatio.split(':').map(Number);
    const targetRatio = rw / rh;
    const curRatio = totalW / totalH;
    if (curRatio < targetRatio) {
      totalW = Math.round(totalH * targetRatio);
    } else {
      totalH = Math.round(totalW / targetRatio);
    }
  }

  const cardX = Math.round((totalW - cardW) / 2);
  const cardY = Math.round((totalH - cardH) / 2);
  return {
    totalW,
    totalH,
    pad,
    headerH,
    footerH,
    paletteH,
    cardX,
    cardY,
    imgX: cardX,
    imgY: cardY + headerH
  };
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawArrow(ctx, x1, y1, x2, y2, color, width) {
  const headLen = Math.max(14, width * 4.2);
  const angle = Math.atan2(y2 - y1, x2 - x1);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2 - Math.cos(angle) * (headLen * 0.65), y2 - Math.sin(angle) * (headLen * 0.65));
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawBlurAnnotation(ctx, ann, baseCanvas) {
  const rx = Math.max(0, Math.round(Math.min(ann.x1, ann.x2)));
  const ry = Math.max(0, Math.round(Math.min(ann.y1, ann.y2)));
  const rw = Math.min(baseCanvas.width - rx, Math.round(Math.abs(ann.x2 - ann.x1)));
  const rh = Math.min(baseCanvas.height - ry, Math.round(Math.abs(ann.y2 - ann.y1)));
  if (rw < 2 || rh < 2) return;

  ctx.save();
  if (ann.blurMode === 'redact') {
    ctx.fillStyle = '#1a2433';
    ctx.fillRect(rx, ry, rw, rh);
    ctx.restore();
    return;
  }

  const blockSize = Math.max(8, Math.round(Math.min(rw, rh) / 5));
  const tinyW = Math.max(1, Math.ceil(rw / blockSize));
  const tinyH = Math.max(1, Math.ceil(rh / blockSize));

  const tiny = document.createElement('canvas');
  tiny.width = tinyW;
  tiny.height = tinyH;
  const tctx = tiny.getContext('2d');
  tctx.imageSmoothingEnabled = true;
  tctx.drawImage(baseCanvas, rx, ry, rw, rh, 0, 0, tinyW, tinyH);

  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tiny, 0, 0, tinyW, tinyH, rx, ry, rw, rh);
  ctx.restore();
}

function isLightColor(hex = '#000000') {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 180;
}

function drawAnnotation(ctx, ann, baseCanvas, isSelected = false) {
  ctx.save();

  if (ann.type === 'blur') {
    drawBlurAnnotation(ctx, ann, baseCanvas);
  } else if (ann.type === 'arrow') {
    drawArrow(ctx, ann.x1, ann.y1, ann.x2, ann.y2, ann.color, ann.strokeWidth);
  } else if (ann.type === 'rect') {
    const x = Math.min(ann.x1, ann.x2);
    const y = Math.min(ann.y1, ann.y2);
    const w = Math.abs(ann.x2 - ann.x1);
    const h = Math.abs(ann.y2 - ann.y1);
    ctx.strokeStyle = ann.color;
    ctx.lineWidth = ann.strokeWidth;
    if (ann.fillShape) {
      ctx.fillStyle = `${ann.color}28`;
      ctx.fillRect(x, y, w, h);
    }
    ctx.strokeRect(x, y, w, h);
  } else if (ann.type === 'ellipse') {
    const cx = (ann.x1 + ann.x2) / 2;
    const cy = (ann.y1 + ann.y2) / 2;
    const rx = Math.abs(ann.x2 - ann.x1) / 2;
    const ry = Math.abs(ann.y2 - ann.y1) / 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
    if (ann.fillShape) {
      ctx.fillStyle = `${ann.color}28`;
      ctx.fill();
    }
    ctx.strokeStyle = ann.color;
    ctx.lineWidth = ann.strokeWidth;
    ctx.stroke();
  } else if (ann.type === 'pen' || ann.type === 'highlight') {
    if (ann.points && ann.points.length > 1) {
      ctx.beginPath();
      ctx.moveTo(ann.points[0].x, ann.points[0].y);
      for (let i = 1; i < ann.points.length; i++) ctx.lineTo(ann.points[i].x, ann.points[i].y);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (ann.type === 'highlight') {
        ctx.globalAlpha = 0.36;
        ctx.strokeStyle = ann.color;
        ctx.lineWidth = Math.max(18, ann.strokeWidth * 4.5);
      } else {
        ctx.strokeStyle = ann.color;
        ctx.lineWidth = ann.strokeWidth;
      }
      ctx.stroke();
    }
  } else if (ann.type === 'text') {
    const fontSize = Math.max(16, ann.strokeWidth * 4 + 8);
    ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    const metrics = ctx.measureText(ann.text);
    const padX = 10;
    const padY = 6;
    ctx.fillStyle = ann.color;
    drawRoundedRectPath(ctx, ann.x, ann.y, metrics.width + padX * 2, fontSize + padY * 2, 7);
    ctx.fill();

    ctx.fillStyle = isLightColor(ann.color) ? '#1a2433' : '#ffffff';
    ctx.textBaseline = 'top';
    ctx.fillText(ann.text, ann.x + padX, ann.y + padY);
  } else if (ann.type === 'step') {
    const r = Math.max(16, ann.strokeWidth * 2 + 10);
    ctx.beginPath();
    ctx.arc(ann.x, ann.y, r, 0, Math.PI * 2);
    ctx.fillStyle = ann.color;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.fillStyle = isLightColor(ann.color) ? '#1a2433' : '#ffffff';
    ctx.font = `700 ${Math.round(r * 1.05)}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(ann.number), ann.x, ann.y + 1);
  }

  if (isSelected) {
    const b = getAnnotationBounds(ctx, ann);
    if (b) {
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#2563eb';
      ctx.strokeRect(b.x - 6, b.y - 6, b.w + 12, b.h + 12);
    }
  }

  ctx.restore();
}

function getAnnotationBounds(ctx, ann) {
  if (['arrow', 'rect', 'ellipse', 'blur'].includes(ann.type)) {
    return {
      x: Math.min(ann.x1, ann.x2),
      y: Math.min(ann.y1, ann.y2),
      w: Math.max(10, Math.abs(ann.x2 - ann.x1)),
      h: Math.max(10, Math.abs(ann.y2 - ann.y1))
    };
  }
  if (ann.type === 'pen' || ann.type === 'highlight') {
    if (!ann.points || ann.points.length === 0) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of ann.points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return { x: minX, y: minY, w: Math.max(12, maxX - minX), h: Math.max(12, maxY - minY) };
  }
  if (ann.type === 'text') {
    const fontSize = Math.max(16, ann.strokeWidth * 4 + 8);
    ctx.save();
    ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    const w = ctx.measureText(ann.text).width + 20;
    ctx.restore();
    return { x: ann.x, y: ann.y, w, h: fontSize + 12 };
  }
  if (ann.type === 'step') {
    const r = Math.max(16, ann.strokeWidth * 2 + 10);
    return { x: ann.x - r, y: ann.y - r, w: r * 2, h: r * 2 };
  }
  return null;
}

function buildDevFooterLine() {
  const m = state.captureMeta || {};
  const dm = m.devMeta || {};
  const shortUrl = (m.url || 'webpage').replace(/^https?:\/\//, '').slice(0, 56);
  const vp = dm.viewportW ? `${dm.viewportW}×${dm.viewportH}@${dm.dpr || 1}x` : `${state.baseCanvas.width}×${state.baseCanvas.height}`;
  const dt = new Date(m.createdAt || Date.now()).toLocaleString('vi-VN');
  return { left: shortUrl, right: `${vp}  •  ${dt}` };
}

function drawSpotlightMask(ctx, width, height, annotations, activeDrawing) {
  const holes = [...annotations, ...(activeDrawing ? [activeDrawing] : [])].filter(
    (a) => a.type === 'rect' || a.type === 'ellipse'
  );
  if (holes.length === 0) return;

  const mask = document.createElement('canvas');
  mask.width = width;
  mask.height = height;
  const mctx = mask.getContext('2d');
  mctx.fillStyle = 'rgba(15, 23, 42, 0.56)';
  mctx.fillRect(0, 0, width, height);

  mctx.globalCompositeOperation = 'destination-out';
  mctx.fillStyle = '#000000';
  for (const h of holes) {
    if (h.type === 'rect') {
      const x = Math.min(h.x1, h.x2);
      const y = Math.min(h.y1, h.y2);
      mctx.fillRect(x, y, Math.abs(h.x2 - h.x1), Math.abs(h.y2 - h.y1));
    } else if (h.type === 'ellipse') {
      const cx = (h.x1 + h.x2) / 2;
      const cy = (h.y1 + h.y2) / 2;
      mctx.beginPath();
      mctx.ellipse(cx, cy, Math.max(1, Math.abs(h.x2 - h.x1) / 2), Math.max(1, Math.abs(h.y2 - h.y1) / 2), 0, 0, Math.PI * 2);
      mctx.fill();
    }
  }
  ctx.drawImage(mask, 0, 0);
}

function drawDiagonalWatermark(ctx, x, y, w, h, text) {
  const label = (text || 'CONFIDENTIAL').trim().slice(0, 42);
  if (!label) return;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  const fontSize = Math.max(18, Math.min(36, Math.round(w / 32)));
  ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const stepX = Math.max(240, ctx.measureText(label).width + 110);
  const stepY = Math.max(150, fontSize * 5.2);
  const diag = Math.hypot(w, h);

  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate((-28 * Math.PI) / 180);

  for (let wy = -diag; wy <= diag; wy += stepY) {
    for (let wx = -diag; wx <= diag; wx += stepX) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.fillText(label, wx + 1, wy + 1);
      ctx.fillStyle = 'rgba(26, 36, 51, 0.14)';
      ctx.fillText(label, wx, wy);
    }
  }
  ctx.restore();
}

function renderCompositeCanvas(includeSelectionOutline = false) {
  const { totalW, totalH, pad, headerH, footerH, paletteH, cardX, cardY, imgX, imgY } = getMockupMetrics();
  const out = document.createElement('canvas');
  out.width = Math.max(1, totalW);
  out.height = Math.max(1, totalH);
  const ctx = out.getContext('2d');

  // 1. Background
  const preset = GRADIENT_PRESETS.find((g) => g.id === state.mockup.backgroundId) || GRADIENT_PRESETS[0];
  if (preset.stops) {
    const grad = ctx.createLinearGradient(0, 0, totalW, totalH);
    preset.stops.forEach((color, idx) => {
      grad.addColorStop(preset.stops.length === 1 ? 0 : idx / (preset.stops.length - 1), color);
    });
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, totalW, totalH);
  } else if (state.mockup.aspectRatio !== 'auto') {
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, totalW, totalH);
  }

  // 2. Window card + shadow + rounded clip
  const cardW = state.baseCanvas.width;
  const cardH = state.baseCanvas.height + headerH + footerH + paletteH;
  const radius = state.mockup.radius || 0;

  if (state.mockup.shadow !== 'none' && (pad > 0 || state.mockup.aspectRatio !== 'auto')) {
    ctx.save();
    ctx.shadowColor = state.mockup.shadow === 'deep' ? 'rgba(15, 23, 42, 0.34)' : 'rgba(15, 23, 42, 0.18)';
    ctx.shadowBlur = state.mockup.shadow === 'deep' ? 44 : 22;
    ctx.shadowOffsetY = state.mockup.shadow === 'deep' ? 18 : 8;
    ctx.fillStyle = '#ffffff';
    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, radius);
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  if (radius > 0) {
    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, radius);
    ctx.clip();
  }

  // 3. Optional Browser Frame Header
  if (state.mockup.frame !== 'none') {
    const isDark = state.mockup.frame === 'mac-dark';
    ctx.fillStyle = isDark ? '#1e293b' : '#f4f6f9';
    ctx.fillRect(cardX, cardY, cardW, headerH);
    ctx.fillStyle = isDark ? '#334155' : '#e1e7ec';
    ctx.fillRect(cardX, cardY + headerH - 1, cardW, 1);

    ['#ef4444', '#f59e0b', '#22c55e'].forEach((c, i) => {
      ctx.beginPath();
      ctx.arc(cardX + 20 + i * 20, cardY + headerH / 2, 6, 0, Math.PI * 2);
      ctx.fillStyle = c;
      ctx.fill();
    });

    const pillW = Math.min(460, Math.max(160, cardW * 0.45));
    const pillH = 24;
    const pillX = cardX + (cardW - pillW) / 2;
    const pillY = cardY + (headerH - pillH) / 2;
    ctx.fillStyle = isDark ? '#0f172a' : '#ffffff';
    drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, 6);
    ctx.fill();

    const displayUrl = (state.captureMeta?.url || 'https://example.com').replace(/^https?:\/\//, '').slice(0, 64);
    ctx.fillStyle = isDark ? '#94a3b8' : '#404b5a';
    ctx.font = '500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(displayUrl, pillX + pillW / 2, pillY + pillH / 2 + 0.5, pillW - 20);
  }

  // 4. Base captured screenshot (with optional Squint Grayscale / Smart Dark Invert)
  ctx.save();
  const filters = [];
  if (state.effects.smartInvert) filters.push('invert(1) hue-rotate(180deg)');
  if (state.effects.grayscale) filters.push('grayscale(1)');
  if (filters.length > 0) ctx.filter = filters.join(' ');
  ctx.drawImage(state.baseCanvas, imgX, imgY);
  ctx.restore();

  // 5. Spotlight Dim + Annotations
  ctx.save();
  ctx.translate(imgX, imgY);
  if (state.effects.spotlight) {
    drawSpotlightMask(ctx, state.baseCanvas.width, state.baseCanvas.height, state.annotations, state.drawing);
  }
  for (const ann of state.annotations) {
    drawAnnotation(ctx, ann, state.baseCanvas, includeSelectionOutline && ann.id === state.selectedId);
  }
  if (state.drawing) {
    drawAnnotation(ctx, state.drawing, state.baseCanvas, false);
  }
  ctx.restore();

  // 6. Optional Diagonal Watermark
  if (state.mockup.watermark) {
    drawDiagonalWatermark(ctx, imgX, imgY, state.baseCanvas.width, state.baseCanvas.height, state.mockup.watermarkText);
  }

  // 7. Optional Palette Moodboard Strip
  let bottomCursor = imgY + state.baseCanvas.height;
  if (paletteH > 0) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(cardX, bottomCursor, cardW, paletteH);
    ctx.fillStyle = '#e1e7ec';
    ctx.fillRect(cardX, bottomCursor, cardW, 1);

    const colors = state.extractedPalette;
    const swW = cardW / colors.length;
    colors.forEach((hex, idx) => {
      const sx = cardX + idx * swW;
      ctx.fillStyle = hex;
      ctx.fillRect(sx, bottomCursor + 1, swW + 0.5, paletteH - 1);
      ctx.fillStyle = isLightColor(hex) ? '#1a2433' : '#ffffff';
      ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(hex, sx + swW / 2, bottomCursor + paletteH / 2 + 1);
    });
    bottomCursor += paletteH;
  }

  // 8. Optional Dev Metadata Footer Strip
  if (state.mockup.devFooter && footerH > 0) {
    const fy = bottomCursor;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(cardX, fy, cardW, footerH);
    ctx.fillStyle = '#e1e7ec';
    ctx.fillRect(cardX, fy, cardW, 1);

    const { left, right } = buildDevFooterLine();
    ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = '#2563eb';
    ctx.textAlign = 'left';
    ctx.fillText(left, cardX + 14, fy + footerH / 2 + 0.5, cardW * 0.55);

    ctx.fillStyle = '#526071';
    ctx.textAlign = 'right';
    ctx.fillText(right, cardX + cardW - 14, fy + footerH / 2 + 0.5, cardW * 0.42);
  }

  ctx.restore();
  return out;
}

function renderPreview() {
  if (!state.baseCanvas) return;
  const comp = renderCompositeCanvas(true);
  previewCanvas.width = comp.width;
  previewCanvas.height = comp.height;
  previewCtx.clearRect(0, 0, comp.width, comp.height);
  previewCtx.drawImage(comp, 0, 0);

  if (state.tool === 'crop' && state.cropRect) {
    const { imgX, imgY } = getMockupMetrics();
    const r = state.cropRect;
    const cx = imgX + r.x;
    const cy = imgY + r.y;

    previewCtx.save();
    previewCtx.fillStyle = 'rgba(26, 36, 51, 0.45)';
    previewCtx.fillRect(0, 0, comp.width, cy);
    previewCtx.fillRect(0, cy + r.h, comp.width, comp.height - (cy + r.h));
    previewCtx.fillRect(0, cy, cx, r.h);
    previewCtx.fillRect(cx + r.w, cy, comp.width - (cx + r.w), r.h);

    previewCtx.strokeStyle = '#2563eb';
    previewCtx.lineWidth = Math.max(2, 2 / state.zoom);
    previewCtx.strokeRect(cx, cy, r.w, r.h);
    previewCtx.restore();

    cropDims.textContent = `${Math.round(r.w)} × ${Math.round(r.h)} px`;
  }

  applyZoomCSS();
  updateSplitInfo();
}

function applyZoomCSS() {
  if (!previewCanvas.width) return;
  previewCanvas.style.width = `${Math.round(previewCanvas.width * state.zoom)}px`;
  previewCanvas.style.height = `${Math.round(previewCanvas.height * state.zoom)}px`;
  zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
}

function fitToWidth() {
  if (!state.baseCanvas) return;
  const { totalW } = getMockupMetrics();
  const availW = Math.max(300, stage.clientWidth - 90);
  state.zoom = Math.min(1, Math.max(0.15, availW / totalW));
  applyZoomCSS();
}

function fitToScreen() {
  if (!state.baseCanvas) return;
  const { totalW, totalH } = getMockupMetrics();
  const availW = Math.max(300, stage.clientWidth - 90);
  const availH = Math.max(300, stage.clientHeight - 130);
  state.zoom = Math.min(1, Math.max(0.1, Math.min(availW / totalW, availH / totalH)));
  applyZoomCSS();
}

function updateMetaDimensions() {
  if (!state.baseCanvas) return;
  metaDims.textContent = `${state.baseCanvas.width} × ${state.baseCanvas.height} px`;
  updateSplitInfo();
}

function updateSplitInfo() {
  if (!state.baseCanvas) return;
  const { totalH } = getMockupMetrics();
  const chunkH = Math.max(800, Number(splitHeightInput.value) || 3500);
  splitCountInfo.textContent = `${Math.ceil(totalH / chunkH)} phần`;
}

function updateSelectedUI() {
  selectedActions.classList.toggle('hidden', !state.selectedId);
}

function updatePiiButtonUI() {
  const count = state.captureMeta?.piiRects?.length || 0;
  piiBtnLabel.textContent = count > 0 ? `Che PII (${count})` : 'Che PII';
  btnAutoPii.classList.toggle('active', state.piiApplied);
}

// ============================================================================
// 1-CLICK MAGIC ACTIONS (Auto-Trim / Auto-Redact PII / Dev Footer / Bug MD)
// ============================================================================

function runAutoTrim() {
  if (!state.baseCanvas) return;
  const res = computeAutoTrimBounds(state.baseCanvas, { tolerance: 14, keepPadding: 16 });
  if (!res.trimmed) {
    showToast('Ảnh đã gọn, không có lề thừa cần cắt.');
    return;
  }
  pushUndoSnapshot(true);
  const trimmed = document.createElement('canvas');
  trimmed.width = res.w;
  trimmed.height = res.h;
  trimmed.getContext('2d').drawImage(state.baseCanvas, res.x, res.y, res.w, res.h, 0, 0, res.w, res.h);
  state.baseCanvas = trimmed;
  for (const ann of state.annotations) moveAnnotation(ann, -res.x, -res.y);

  updateMetaDimensions();
  renderPreview();
  fitToWidth();
  showToast(`Đã cắt lề thừa → ${res.w} × ${res.h} px`);
}

function toggleAutoPii(silent = false) {
  const rects = state.captureMeta?.piiRects || [];
  if (rects.length === 0) {
    if (!silent) showToast('Không phát hiện Email, SĐT hay API Key trên trang này.');
    return;
  }

  pushUndoSnapshot(false);
  if (state.piiApplied) {
    state.annotations = state.annotations.filter((a) => !a.isAutoPii);
    state.piiApplied = false;
    updatePiiButtonUI();
    renderPreview();
    if (!silent) showToast('Đã gỡ các ô che PII tự động.');
    return;
  }

  const scale = state.captureMeta?.effectiveScale || 1;
  for (const r of rects) {
    state.annotations.push({
      id: uid(),
      type: 'blur',
      isAutoPii: true,
      x1: r.x * scale,
      y1: r.y * scale,
      x2: (r.x + r.w) * scale,
      y2: (r.y + r.h) * scale,
      blurMode: state.blurMode
    });
  }
  state.piiApplied = true;
  updatePiiButtonUI();
  renderPreview();
  if (!silent) showToast(`Đã tự động che mờ ${rects.length} vùng thông tin nhạy cảm!`);
}

async function copyBugReportMarkdown() {
  const m = state.captureMeta || {};
  const dm = m.devMeta || {};
  const md = [
    `### Bug Report Screenshot`,
    `- **URL:** ${m.url || 'N/A'}`,
    `- **Viewport:** ${dm.viewportW || state.baseCanvas?.width} × ${dm.viewportH || state.baseCanvas?.height} (DPR ${dm.dpr || 1}x)`,
    `- **Image:** ${state.baseCanvas?.width || 0} × ${state.baseCanvas?.height || 0} px`,
    `- **Time:** ${new Date(m.createdAt || Date.now()).toLocaleString('vi-VN')}`,
    `- **User-Agent:** \`${dm.userAgent || navigator.userAgent}\``
  ].join('\n');

  try {
    await navigator.clipboard.writeText(md);
    showToast('Đã copy Markdown báo lỗi cho Jira / GitHub!');
  } catch {
    showToast('Không thể truy cập Clipboard.');
  }
}

function remapYAcrossSegments(y, segments) {
  for (const seg of segments) {
    if (y >= seg.srcY && y <= seg.srcY + seg.h) {
      return seg.dstY + (y - seg.srcY);
    }
    if (y < seg.srcY) return seg.dstY;
  }
  const last = segments[segments.length - 1];
  return last ? last.dstY + last.h : y;
}

function runCollapseGaps() {
  if (!state.baseCanvas) return;
  const ctx = state.baseCanvas.getContext('2d', { willReadFrequently: true });
  const rgba = ctx.getImageData(0, 0, state.baseCanvas.width, state.baseCanvas.height).data;
  const { segments, newHeight, removedPx, gapCount } = computeCollapsedGapSegments(
    rgba,
    state.baseCanvas.width,
    state.baseCanvas.height,
    { minGapPx: 120, keepGapPx: 32 }
  );

  if (gapCount === 0 || removedPx < 20) {
    showToast('Không có khoảng trắng dọc quá lớn cần nén.');
    return;
  }

  pushUndoSnapshot(true);
  const next = document.createElement('canvas');
  next.width = state.baseCanvas.width;
  next.height = newHeight;
  const nctx = next.getContext('2d');
  for (const seg of segments) {
    nctx.drawImage(state.baseCanvas, 0, seg.srcY, state.baseCanvas.width, seg.h, 0, seg.dstY, state.baseCanvas.width, seg.h);
  }
  state.baseCanvas = next;

  for (const ann of state.annotations) {
    if (['arrow', 'rect', 'ellipse', 'blur'].includes(ann.type)) {
      ann.y1 = remapYAcrossSegments(ann.y1, segments);
      ann.y2 = remapYAcrossSegments(ann.y2, segments);
    } else if (ann.type === 'pen' || ann.type === 'highlight') {
      for (const p of ann.points) p.y = remapYAcrossSegments(p.y, segments);
    } else if (ann.type === 'text' || ann.type === 'step') {
      ann.y = remapYAcrossSegments(ann.y, segments);
    }
  }

  updateMetaDimensions();
  renderPreview();
  showToast(`Đã nén ${gapCount} khoảng trống (-${removedPx} px)!`);
}

function runScaleHalf() {
  if (!state.baseCanvas) return;
  if (state.baseCanvas.width < 120 || state.baseCanvas.height < 120) {
    showToast('Ảnh đã khá nhỏ rồi.');
    return;
  }
  pushUndoSnapshot(true);
  const w = Math.max(1, Math.round(state.baseCanvas.width * 0.5));
  const h = Math.max(1, Math.round(state.baseCanvas.height * 0.5));
  const scaled = document.createElement('canvas');
  scaled.width = w;
  scaled.height = h;
  const sctx = scaled.getContext('2d');
  sctx.imageSmoothingEnabled = true;
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(state.baseCanvas, 0, 0, w, h);
  state.baseCanvas = scaled;

  for (const ann of state.annotations) {
    if (['arrow', 'rect', 'ellipse', 'blur'].includes(ann.type)) {
      ann.x1 *= 0.5; ann.y1 *= 0.5; ann.x2 *= 0.5; ann.y2 *= 0.5;
    } else if (ann.type === 'pen' || ann.type === 'highlight') {
      for (const p of ann.points) { p.x *= 0.5; p.y *= 0.5; }
    } else if (ann.type === 'text' || ann.type === 'step') {
      ann.x *= 0.5; ann.y *= 0.5;
    }
    if (ann.strokeWidth) ann.strokeWidth = Math.max(2, Math.round(ann.strokeWidth * 0.7));
  }

  updateMetaDimensions();
  renderPreview();
  fitToWidth();
  showToast(`Đã thu 50% (1x chuẩn) → ${w} × ${h} px`);
}

function runAboveTheFold() {
  if (!state.baseCanvas) return;
  const targetH = Math.round((state.baseCanvas.width * 9) / 16);
  if (state.baseCanvas.height <= targetH + 20) {
    showToast('Ảnh đã ở tỷ lệ đầu trang (<= 16:9).');
    return;
  }
  pushUndoSnapshot(true);
  const cut = document.createElement('canvas');
  cut.width = state.baseCanvas.width;
  cut.height = targetH;
  cut.getContext('2d').drawImage(state.baseCanvas, 0, 0, cut.width, cut.height, 0, 0, cut.width, cut.height);
  state.baseCanvas = cut;

  updateMetaDimensions();
  renderPreview();
  fitToScreen();
  showToast(`Đã cắt phần đầu trang 16:9 (${cut.width} × ${cut.height} px)`);
}

function toggleSpotlight() {
  state.effects.spotlight = !state.effects.spotlight;
  btnSpotlight.classList.toggle('active', state.effects.spotlight);
  const hasShapes = state.annotations.some((a) => a.type === 'rect' || a.type === 'ellipse');
  if (state.effects.spotlight && !hasShapes) {
    setTool('rect');
    showToast('Kéo vẽ khung chữ nhật hoặc elip để bật đèn Spotlight!');
  } else {
    renderPreview();
  }
}

function runExtractPalette() {
  if (!state.baseCanvas) return;
  const ctx = state.baseCanvas.getContext('2d', { willReadFrequently: true });
  const rgba = ctx.getImageData(0, 0, state.baseCanvas.width, state.baseCanvas.height).data;
  const colors = extractDominantPaletteFromRgba(rgba, state.baseCanvas.width, state.baseCanvas.height, 6);
  state.extractedPalette = colors;

  paletteChips.innerHTML = '';
  for (const hex of colors) {
    const btn = document.createElement('button');
    btn.className = 'pal-chip';
    btn.style.background = hex;
    btn.title = `Click copy ${hex}`;
    btn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(hex).catch(() => {});
      showToast(`Đã copy mã màu ${hex}`);
    });
    paletteChips.appendChild(btn);
  }
  paletteTray.classList.remove('hidden');
  btnExtractPalette.classList.add('active');
  if (state.mockup.stampPalette) renderPreview();
  showToast(`Đã trích ${colors.length} màu chủ đạo — click ô màu để copy #HEX!`);
}

async function copyBase64ImgTag() {
  if (!state.baseCanvas) return;
  const comp = renderCompositeCanvas(false);
  const res = await compressCanvasToTargetSize(comp, { format: 'webp', targetBytes: 512 * 1024 });
  const dataUrl = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(res.blob);
  });
  const alt = (state.captureMeta?.title || 'screenshot').replace(/"/g, '');
  const html = `<img src="${dataUrl}" alt="${alt}" />`;
  try {
    await navigator.clipboard.writeText(html);
    showToast(`Đã copy thẻ <img> Base64 (${formatBytes(res.blob.size)})!`);
  } catch {
    showToast('Không thể copy vào Clipboard.');
  }
}

// ============================================================================
// CANVAS POINTER INTERACTION
// ============================================================================

function getBasePoint(event) {
  const rect = previewCanvas.getBoundingClientRect();
  const { imgX, imgY } = getMockupMetrics();
  return {
    x: (event.clientX - rect.left) / state.zoom - imgX,
    y: (event.clientY - rect.top) / state.zoom - imgY
  };
}

function hitTestAnnotation(pt) {
  for (let i = state.annotations.length - 1; i >= 0; i--) {
    const ann = state.annotations[i];
    const b = getAnnotationBounds(previewCtx, ann);
    if (!b) continue;
    const pad = 10;
    if (pt.x >= b.x - pad && pt.x <= b.x + b.w + pad && pt.y >= b.y - pad && pt.y <= b.y + b.h + pad) {
      return ann;
    }
  }
  return null;
}

function moveAnnotation(ann, dx, dy) {
  if (['arrow', 'rect', 'ellipse', 'blur'].includes(ann.type)) {
    ann.x1 += dx; ann.y1 += dy; ann.x2 += dx; ann.y2 += dy;
  } else if (ann.type === 'pen' || ann.type === 'highlight') {
    for (const p of ann.points) { p.x += dx; p.y += dy; }
  } else if (ann.type === 'text' || ann.type === 'step') {
    ann.x += dx; ann.y += dy;
  }
}

function openInlineText(basePt) {
  const { imgX, imgY } = getMockupMetrics();
  inlineTextInput.value = '';
  inlineTextInput.style.left = `${(basePt.x + imgX) * state.zoom}px`;
  inlineTextInput.style.top = `${(basePt.y + imgY) * state.zoom}px`;
  inlineTextInput.classList.remove('hidden');
  inlineTextInput.focus();

  const commit = () => {
    const text = inlineTextInput.value.trim();
    inlineTextInput.classList.add('hidden');
    inlineTextInput.onkeydown = null;
    inlineTextInput.onblur = null;
    if (text) {
      pushUndoSnapshot(false);
      state.annotations.push({
        id: uid(),
        type: 'text',
        x: basePt.x,
        y: basePt.y,
        text,
        color: state.color,
        strokeWidth: state.strokeWidth
      });
      renderPreview();
    }
  };

  inlineTextInput.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
    else if (e.key === 'Escape') { inlineTextInput.value = ''; commit(); }
  };
  inlineTextInput.onblur = commit;
}

previewCanvas.addEventListener('mousedown', (e) => {
  if (!state.baseCanvas || e.button !== 0) return;
  if (state.isSpaceDown) {
    state.isPanning = true;
    state.panStart = { x: e.clientX, y: e.clientY, sl: stage.scrollLeft, st: stage.scrollTop };
    previewCanvas.style.cursor = 'grabbing';
    return;
  }

  const pt = getBasePoint(e);
  if (state.tool === 'select') {
    const hit = hitTestAnnotation(pt);
    state.selectedId = hit ? hit.id : null;
    updateSelectedUI();
    if (hit) {
      pushUndoSnapshot(false);
      state.draggingAnn = { ann: hit, lastX: pt.x, lastY: pt.y };
    }
    renderPreview();
    return;
  }

  if (state.tool === 'crop') {
    const cx = Math.max(0, Math.min(state.baseCanvas.width, pt.x));
    const cy = Math.max(0, Math.min(state.baseCanvas.height, pt.y));
    state.cropDrag = { startX: cx, startY: cy };
    state.cropRect = { x: cx, y: cy, w: 0, h: 0 };
    renderPreview();
    return;
  }

  if (state.tool === 'text') { openInlineText(pt); return; }

  if (state.tool === 'step') {
    pushUndoSnapshot(false);
    state.annotations.push({
      id: uid(),
      type: 'step',
      x: pt.x,
      y: pt.y,
      number: state.stepCounter++,
      color: state.color,
      strokeWidth: state.strokeWidth
    });
    renderPreview();
    return;
  }

  if (state.tool === 'pen' || state.tool === 'highlight') {
    state.drawing = {
      id: uid(),
      type: state.tool,
      points: [{ x: pt.x, y: pt.y }],
      color: state.tool === 'highlight' && state.color === '#ef4444' ? '#facc15' : state.color,
      strokeWidth: state.strokeWidth
    };
    renderPreview();
    return;
  }

  state.drawing = {
    id: uid(),
    type: state.tool,
    x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y,
    color: state.color,
    strokeWidth: state.strokeWidth,
    fillShape: state.fillShape,
    blurMode: state.blurMode
  };
  renderPreview();
});

window.addEventListener('mousemove', (e) => {
  if (state.isPanning && state.panStart) {
    stage.scrollLeft = state.panStart.sl - (e.clientX - state.panStart.x);
    stage.scrollTop = state.panStart.st - (e.clientY - state.panStart.y);
    return;
  }
  if (!state.baseCanvas) return;
  const pt = getBasePoint(e);

  if (state.draggingAnn) {
    moveAnnotation(state.draggingAnn.ann, pt.x - state.draggingAnn.lastX, pt.y - state.draggingAnn.lastY);
    state.draggingAnn.lastX = pt.x;
    state.draggingAnn.lastY = pt.y;
    renderPreview();
    return;
  }

  if (state.cropDrag) {
    const cx = Math.max(0, Math.min(state.baseCanvas.width, pt.x));
    const cy = Math.max(0, Math.min(state.baseCanvas.height, pt.y));
    let w = cx - state.cropDrag.startX;
    let h = cy - state.cropDrag.startY;
    if (cropRatio.value !== 'free') {
      const [rw, rh] = cropRatio.value.split(':').map(Number);
      h = (Math.abs(w) / (rw / rh)) * (h >= 0 ? 1 : -1);
    }
    const x = Math.max(0, w >= 0 ? state.cropDrag.startX : state.cropDrag.startX + w);
    const y = Math.max(0, h >= 0 ? state.cropDrag.startY : state.cropDrag.startY + h);
    state.cropRect = {
      x, y,
      w: Math.min(state.baseCanvas.width - x, Math.abs(w)),
      h: Math.min(state.baseCanvas.height - y, Math.abs(h))
    };
    renderPreview();
    return;
  }

  if (state.drawing) {
    if (state.drawing.type === 'pen' || state.drawing.type === 'highlight') {
      state.drawing.points.push({ x: pt.x, y: pt.y });
    } else {
      state.drawing.x2 = pt.x;
      state.drawing.y2 = pt.y;
    }
    renderPreview();
  }
});

window.addEventListener('mouseup', () => {
  if (state.isPanning) {
    state.isPanning = false;
    state.panStart = null;
    previewCanvas.style.cursor = state.isSpaceDown ? 'grab' : getToolCursor();
    return;
  }
  if (state.draggingAnn) { state.draggingAnn = null; return; }
  if (state.cropDrag) { state.cropDrag = null; return; }
  if (state.drawing) {
    const d = state.drawing;
    state.drawing = null;
    const valid = d.type === 'pen' || d.type === 'highlight'
      ? d.points.length > 2
      : Math.hypot(d.x2 - d.x1, d.y2 - d.y1) > 6;
    if (valid) {
      pushUndoSnapshot(false);
      state.annotations.push(d);
    }
    renderPreview();
  }
});

function getToolCursor() {
  if (state.tool === 'select') return 'default';
  if (state.tool === 'text') return 'text';
  return 'crosshair';
}

function setTool(tool) {
  state.tool = tool;
  document.querySelectorAll('.tool-btn').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
  previewCanvas.style.cursor = getToolCursor();

  if (tool === 'crop') {
    cropBar.classList.remove('hidden');
    if (state.baseCanvas && !state.cropRect) {
      const m = Math.round(Math.min(state.baseCanvas.width, state.baseCanvas.height) * 0.08);
      state.cropRect = {
        x: m, y: m,
        w: Math.max(20, state.baseCanvas.width - m * 2),
        h: Math.max(20, state.baseCanvas.height - m * 2)
      };
    }
  } else {
    cropBar.classList.add('hidden');
    state.cropRect = null;
  }
  renderPreview();
}

function applyCrop() {
  if (!state.baseCanvas || !state.cropRect || state.cropRect.w < 10 || state.cropRect.h < 10) {
    showToast('Vùng cắt quá nhỏ.');
    return;
  }
  const r = {
    x: Math.round(state.cropRect.x),
    y: Math.round(state.cropRect.y),
    w: Math.round(state.cropRect.w),
    h: Math.round(state.cropRect.h)
  };
  pushUndoSnapshot(true);
  const cropped = document.createElement('canvas');
  cropped.width = r.w;
  cropped.height = r.h;
  cropped.getContext('2d').drawImage(state.baseCanvas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  state.baseCanvas = cropped;
  for (const ann of state.annotations) moveAnnotation(ann, -r.x, -r.y);
  state.cropRect = null;
  updateMetaDimensions();
  setTool('select');
  fitToWidth();
  showToast(`Đã cắt → ${r.w} × ${r.h} px`);
}

// ============================================================================
// EXPORT, SMART COMPRESSION & CLIPBOARD
// ============================================================================

function getBaseFileName() {
  return (filenameInput.value || 'capture').trim().replace(/\.[a-z0-9]+$/i, '');
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, mimeType, quality));
}

function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function copyImageToClipboard() {
  if (!state.baseCanvas) return;
  try {
    const comp = renderCompositeCanvas(false);
    const blob = await canvasToBlob(comp, 'image/png');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    showToast('Đã copy ảnh vào Clipboard!');
  } catch {
    showToast('Hãy click vào cửa sổ rồi bấm Copy lại.');
  }
}

async function downloadImage(format = 'png', qualityPct = 92) {
  if (!state.baseCanvas) return;
  const comp = renderCompositeCanvas(false);

  // Target-size binary-search compression for JPG / WebP
  if (state.targetSizeKb > 0 && (format === 'jpg' || format === 'webp')) {
    const res = await compressCanvasToTargetSize(comp, {
      format,
      targetBytes: state.targetSizeKb * 1024
    });
    triggerBlobDownload(res.blob, `${getBaseFileName()}.${format}`);
    showToast(`Đã nén ${format.toUpperCase()} → ${formatBytes(res.blob.size)} (Q=${res.quality}%)`);
    return;
  }

  const mimeMap = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
  let target = comp;
  if (format === 'jpg') {
    target = document.createElement('canvas');
    target.width = comp.width;
    target.height = comp.height;
    const ctx = target.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.drawImage(comp, 0, 0);
  }
  const blob = await canvasToBlob(target, mimeMap[format] || 'image/png', qualityPct / 100);
  triggerBlobDownload(blob, `${getBaseFileName()}.${format}`);
  showToast(`Đã tải ${format.toUpperCase()} (${formatBytes(blob.size)})`);
}

async function downloadPdf() {
  if (!state.baseCanvas) return;
  const comp = renderCompositeCanvas(false);
  const blob = exportCanvasToPdfBlob(comp, {
    pageSize: document.getElementById('pdf-size').value,
    orientation: document.getElementById('pdf-orient').value,
    marginMm: Number(document.getElementById('pdf-margin').value) || 0,
    includeHeader: document.getElementById('pdf-header').checked,
    smartSplit: document.getElementById('pdf-smart-split').checked,
    headerUrl: state.captureMeta?.url || ''
  });
  triggerBlobDownload(blob, `${getBaseFileName()}.pdf`);
  exportModal.classList.add('hidden');
  showToast(`Đã xuất PDF (${formatBytes(blob.size)})`);
}

async function downloadSplitSlices() {
  if (!state.baseCanvas) return;
  const comp = renderCompositeCanvas(false);
  const chunkH = Math.max(800, Number(splitHeightInput.value) || 3500);
  const smartSplit = document.getElementById('split-smart-cut').checked;
  const slices = splitCanvasIntoChunks(comp, chunkH, { smartSplit });
  const baseName = getBaseFileName();

  for (let i = 0; i < slices.length; i++) {
    const blob = await canvasToBlob(slices[i], 'image/png');
    triggerBlobDownload(blob, `${baseName}_part${String(i + 1).padStart(2, '0')}.png`);
    await new Promise((r) => setTimeout(r, 180));
  }
  exportModal.classList.add('hidden');
  showToast(`Đã cắt thông minh thành ${slices.length} phần PNG!`);
}

// ============================================================================
// HISTORY DRAWER & VISUAL DIFF STUDIO
// ============================================================================

function updateDiffBarUI() {
  const n = state.diffSelection.length;
  diffPickerHint.textContent = n === 0
    ? 'Chọn 2 ảnh để so sánh Trước/Sau'
    : n === 1
      ? 'Đã chọn 1 ảnh — chọn thêm 1 ảnh nữa'
      : 'Đã chọn 2 ảnh — sẵn sàng so sánh!';
  btnRunDiff.disabled = n !== 2;
}

async function openVisualDiffStudio(idA, idB) {
  const [itemA, itemB] = await Promise.all([getHistoryItem(idA), getHistoryItem(idB)]);
  if (!itemA?.blob || !itemB?.blob) {
    showToast('Không tải được 2 ảnh để so sánh.');
    return;
  }

  // Chronological order: older = Before, newer = After
  const [beforeItem, afterItem] = (itemA.createdAt || 0) <= (itemB.createdAt || 0)
    ? [itemA, itemB]
    : [itemB, itemA];

  const [bmpA, bmpB] = await Promise.all([
    createImageBitmap(beforeItem.blob),
    createImageBitmap(afterItem.blob)
  ]);

  // Normalize to max safe preview dimension (max 1800px wide for instant pixel diff)
  const rawW = Math.max(bmpA.width, bmpB.width);
  const rawH = Math.max(bmpA.height, bmpB.height);
  const scale = Math.min(1, 1600 / rawW, 6000 / rawH);
  const w = Math.max(1, Math.round(rawW * scale));
  const h = Math.max(1, Math.round(rawH * scale));

  diffCanvasBefore.width = w;
  diffCanvasBefore.height = h;
  const ctxA = diffCanvasBefore.getContext('2d', { willReadFrequently: true });
  ctxA.fillStyle = '#ffffff';
  ctxA.fillRect(0, 0, w, h);
  ctxA.drawImage(bmpA, 0, 0, Math.round(bmpA.width * scale), Math.round(bmpA.height * scale));

  diffCanvasAfter.width = w;
  diffCanvasAfter.height = h;
  const ctxB = diffCanvasAfter.getContext('2d', { willReadFrequently: true });
  ctxB.fillStyle = '#ffffff';
  ctxB.fillRect(0, 0, w, h);
  ctxB.drawImage(bmpB, 0, 0, Math.round(bmpB.width * scale), Math.round(bmpB.height * scale));

  bmpA.close();
  bmpB.close();

  const rgbaA = ctxA.getImageData(0, 0, w, h).data;
  const rgbaB = ctxB.getImageData(0, 0, w, h).data;
  const diff = computePixelDiffBuffers(rgbaA, rgbaB, w, h, 18);

  diffCanvasHeatmap.width = w;
  diffCanvasHeatmap.height = h;
  const hCtx = diffCanvasHeatmap.getContext('2d');
  hCtx.putImageData(new ImageData(diff.diffRgba, w, h), 0, 0);
  state.diffHeatmapCanvas = diffCanvasHeatmap;

  diffStatPill.textContent = `${diff.diffPercent}% lệch pixel`;
  diffRange.value = '50';
  diffBeforeClip.style.width = '50%';

  // Match clipped before-canvas display width to after-canvas display width
  historyDrawer.classList.add('hidden');
  diffModal.classList.remove('hidden');
  requestAnimationFrame(() => {
    diffCanvasBefore.style.width = `${diffCanvasAfter.getBoundingClientRect().width}px`;
  });
}

async function renderHistoryList(filter = '') {
  const items = await listHistoryItems();
  const totalBytes = items.reduce((sum, it) => sum + (it.sizeBytes || 0), 0);
  historySummary.textContent = `${items.length} ảnh • ${formatBytes(totalBytes)}`;
  updateDiffBarUI();

  const q = filter.trim().toLowerCase();
  const filtered = q
    ? items.filter((it) => (it.title || '').toLowerCase().includes(q) || (it.url || '').toLowerCase().includes(q))
    : items;

  historyList.innerHTML = '';
  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.style.cssText = 'text-align:center;color:var(--grey-700);padding:32px 12px;font-size:12px;';
    empty.textContent = q ? 'Không tìm thấy ảnh.' : 'Chưa có ảnh trong lịch sử.';
    historyList.appendChild(empty);
    return;
  }

  for (const item of filtered) {
    const isChecked = state.diffSelection.includes(item.id);
    const card = document.createElement('div');
    card.className = `history-item${isChecked ? ' selected-diff' : ''}`;

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'history-check';
    cb.checked = isChecked;
    cb.title = 'Chọn để so sánh Trước/Sau';
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', () => {
      if (cb.checked) {
        if (state.diffSelection.length >= 2) state.diffSelection.shift();
        state.diffSelection.push(item.id);
      } else {
        state.diffSelection = state.diffSelection.filter((id) => id !== item.id);
      }
      renderHistoryList(historySearch.value);
    });

    const img = document.createElement('img');
    img.className = 'history-thumb';
    img.src = item.thumbDataUrl || '';
    img.alt = item.title || 'Capture';

    const info = document.createElement('div');
    info.className = 'history-info';

    const title = document.createElement('div');
    title.className = 'history-title';
    title.textContent = item.title || 'Không tiêu đề';

    const meta1 = document.createElement('div');
    meta1.className = 'history-meta';
    meta1.textContent = `${item.width}×${item.height} • ${MODE_LABELS[item.mode] || item.mode}`;

    const meta2 = document.createElement('div');
    meta2.className = 'history-meta';
    meta2.textContent = `${new Date(item.createdAt).toLocaleString('vi-VN')} • ${formatBytes(item.sizeBytes)}`;

    info.append(title, meta1, meta2);

    const delBtn = document.createElement('button');
    delBtn.className = 'history-del';
    delBtn.title = 'Xóa';
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      state.diffSelection = state.diffSelection.filter((id) => id !== item.id);
      await deleteHistoryItem(item.id);
      renderHistoryList(historySearch.value);
    });

    card.append(cb, img, info, delBtn);
    card.addEventListener('click', async () => {
      await loadFromHistory(item.id);
      historyDrawer.classList.add('hidden');
    });
    historyList.appendChild(card);
  }
}

async function loadFromHistory(id) {
  loadingOverlay.classList.remove('hidden');
  loadingText.textContent = 'Đang mở ảnh...';
  try {
    const item = await getHistoryItem(id);
    if (!item?.blob) { showToast('Không tìm thấy ảnh.'); return; }
    const bmp = await createImageBitmap(item.blob);
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close();

    mountLoadedCanvas(c, {
      id: item.id,
      url: item.url,
      title: item.title,
      mode: item.mode,
      createdAt: item.createdAt,
      devMeta: item.devMeta || null,
      piiRects: item.piiRects || [],
      effectiveScale: item.effectiveScale || 1
    });
  } finally {
    loadingOverlay.classList.add('hidden');
  }
}

function mountLoadedCanvas(canvas, meta) {
  state.baseCanvas = canvas;
  state.captureMeta = meta;
  state.annotations = [];
  state.undoStack = [];
  state.redoStack = [];
  state.selectedId = null;
  state.stepCounter = 1;
  state.piiApplied = false;
  updateUndoButtons();
  updateSelectedUI();
  updatePiiButtonUI();

  emptyState.classList.add('hidden');
  filenameInput.value = formatFilename({
    template: state.settings?.filenameTemplate,
    title: meta.title,
    url: meta.url,
    mode: meta.mode,
    extension: 'png',
    date: new Date(meta.createdAt || Date.now())
  }).replace(/\.png$/i, '');

  metaUrl.textContent = (meta.url || '').replace(/^https?:\/\//, '');
  metaUrl.href = meta.url || '#';
  updateMetaDimensions();
  renderPreview();

  if (canvas.height > canvas.width * 1.25) fitToWidth();
  else fitToScreen();
}

// ============================================================================
// UI EVENT WIRING
// ============================================================================

function initBackgroundPresets() {
  const container = document.getElementById('bg-presets');
  container.innerHTML = '';
  for (const preset of GRADIENT_PRESETS) {
    const btn = document.createElement('button');
    btn.className = `bg-chip${preset.id === 'none' ? ' checker active' : ''}`;
    btn.title = preset.name;
    btn.dataset.bgId = preset.id;
    if (preset.id !== 'none') btn.style.background = preset.css;
    btn.addEventListener('click', () => {
      state.mockup.backgroundId = preset.id;
      if (preset.id !== 'none' && state.mockup.padding === 0) {
        state.mockup.padding = 48;
        document.getElementById('mockup-padding').value = '48';
        document.getElementById('mockup-padding-val').textContent = '48 px';
      }
      container.querySelectorAll('.bg-chip').forEach((c) => c.classList.remove('active'));
      btn.classList.add('active');
      renderPreview();
    });
    container.appendChild(btn);
  }
}

function syncMockupUI() {
  document.getElementById('mockup-padding').value = String(state.mockup.padding);
  document.getElementById('mockup-padding-val').textContent = `${state.mockup.padding} px`;
  document.getElementById('mockup-radius').value = String(state.mockup.radius);
  document.getElementById('mockup-radius-val').textContent = `${state.mockup.radius} px`;
  btnDevFooter.classList.toggle('active', Boolean(state.mockup.devFooter));
  optWatermark.checked = Boolean(state.mockup.watermark);
  watermarkTextInput.classList.toggle('hidden', !state.mockup.watermark);
  optStampPalette.checked = Boolean(state.mockup.stampPalette);
  document.querySelectorAll('#aspect-mode-group .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.aspect === state.mockup.aspectRatio);
  });
  document.querySelectorAll('#frame-mode-group .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.frame === state.mockup.frame);
  });
  document.querySelectorAll('#shadow-mode-group .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.shadow === state.mockup.shadow);
  });
  document.querySelectorAll('#bg-presets .bg-chip').forEach((c) => {
    c.classList.toggle('active', c.dataset.bgId === state.mockup.backgroundId);
  });
}

function deleteSelectedAnnotation() {
  if (!state.selectedId) return;
  pushUndoSnapshot(false);
  state.annotations = state.annotations.filter((a) => a.id !== state.selectedId);
  state.selectedId = null;
  updateSelectedUI();
  renderPreview();
}

function bindEvents() {
  document.querySelectorAll('.tool-btn').forEach((btn) => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('tab-style').classList.toggle('hidden', btn.dataset.tab !== 'style');
      document.getElementById('tab-mockup').classList.toggle('hidden', btn.dataset.tab !== 'mockup');
    });
  });

  // 1-Click Magic actions (all 14)
  document.getElementById('btn-auto-trim').addEventListener('click', runAutoTrim);
  document.getElementById('btn-collapse-gaps').addEventListener('click', runCollapseGaps);
  document.getElementById('btn-scale-half').addEventListener('click', runScaleHalf);
  document.getElementById('btn-above-fold').addEventListener('click', runAboveTheFold);
  btnAutoPii.addEventListener('click', () => toggleAutoPii(false));
  btnSpotlight.addEventListener('click', toggleSpotlight);

  btnDevFooter.addEventListener('click', () => {
    state.mockup.devFooter = !state.mockup.devFooter;
    btnDevFooter.classList.toggle('active', state.mockup.devFooter);
    renderPreview();
  });
  document.getElementById('btn-copy-bug-md').addEventListener('click', copyBugReportMarkdown);
  btnExtractPalette.addEventListener('click', runExtractPalette);
  optStampPalette.addEventListener('change', () => {
    state.mockup.stampPalette = optStampPalette.checked;
    renderPreview();
  });
  btnSquintGray.addEventListener('click', () => {
    state.effects.grayscale = !state.effects.grayscale;
    btnSquintGray.classList.toggle('active', state.effects.grayscale);
    renderPreview();
  });
  btnSmartInvert.addEventListener('click', () => {
    state.effects.smartInvert = !state.effects.smartInvert;
    btnSmartInvert.classList.toggle('active', state.effects.smartInvert);
    renderPreview();
  });
  document.getElementById('btn-copy-base64').addEventListener('click', copyBase64ImgTag);

  // Colors & stroke
  document.querySelectorAll('.swatch').forEach((sw) => {
    sw.addEventListener('click', () => {
      state.color = sw.dataset.color;
      document.getElementById('custom-color').value = state.color;
      document.querySelectorAll('.swatch').forEach((s) => s.classList.remove('active'));
      sw.classList.add('active');
    });
  });
  document.getElementById('custom-color').addEventListener('input', (e) => {
    state.color = e.target.value;
    document.querySelectorAll('.swatch').forEach((s) => s.classList.remove('active'));
  });

  const strokeSlider = document.getElementById('stroke-width');
  strokeSlider.addEventListener('input', () => {
    state.strokeWidth = Number(strokeSlider.value);
    document.getElementById('stroke-width-val').textContent = `${state.strokeWidth} px`;
  });

  document.getElementById('opt-shape-fill').addEventListener('change', (e) => {
    state.fillShape = e.target.checked;
  });

  document.querySelectorAll('#blur-mode-group .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.blurMode = btn.dataset.blurMode;
      document.querySelectorAll('#blur-mode-group .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  // Mockup controls
  document.querySelectorAll('#aspect-mode-group .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mockup.aspectRatio = btn.dataset.aspect;
      if (state.mockup.aspectRatio !== 'auto' && state.mockup.backgroundId === 'none') {
        state.mockup.backgroundId = 'slate';
        state.mockup.padding = Math.max(36, state.mockup.padding);
        state.mockup.radius = Math.max(12, state.mockup.radius);
        state.mockup.shadow = state.mockup.shadow === 'none' ? 'soft' : state.mockup.shadow;
      }
      syncMockupUI();
      renderPreview();
      fitToScreen();
    });
  });
  optWatermark.addEventListener('change', () => {
    state.mockup.watermark = optWatermark.checked;
    watermarkTextInput.classList.toggle('hidden', !state.mockup.watermark);
    if (state.mockup.watermark && watermarkTextInput.value === 'CONFIDENTIAL' && state.captureMeta?.url) {
      try {
        watermarkTextInput.value = new URL(state.captureMeta.url).hostname.replace(/^www\./, '').toUpperCase();
        state.mockup.watermarkText = watermarkTextInput.value;
      } catch {
        // keep default
      }
    }
    renderPreview();
  });
  watermarkTextInput.addEventListener('input', () => {
    state.mockup.watermarkText = watermarkTextInput.value;
    renderPreview();
  });

  document.querySelectorAll('#frame-mode-group .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mockup.frame = btn.dataset.frame;
      syncMockupUI();
      renderPreview();
    });
  });
  document.querySelectorAll('#shadow-mode-group .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mockup.shadow = btn.dataset.shadow;
      syncMockupUI();
      renderPreview();
    });
  });
  document.getElementById('mockup-padding').addEventListener('input', (e) => {
    state.mockup.padding = Number(e.target.value);
    document.getElementById('mockup-padding-val').textContent = `${state.mockup.padding} px`;
    renderPreview();
  });
  document.getElementById('mockup-radius').addEventListener('input', (e) => {
    state.mockup.radius = Number(e.target.value);
    document.getElementById('mockup-radius-val').textContent = `${state.mockup.radius} px`;
    renderPreview();
  });

  document.getElementById('btn-mockup-preset').addEventListener('click', () => {
    state.mockup = {
      ...state.mockup,
      frame: 'mac-light',
      backgroundId: 'ocean',
      padding: 48,
      radius: 12,
      shadow: 'deep'
    };
    syncMockupUI();
    renderPreview();
    showToast('Đã áp dụng Mockup đẹp!');
  });

  document.getElementById('btn-mockup-reset').addEventListener('click', () => {
    state.mockup = {
      aspectRatio: 'auto',
      frame: 'none',
      backgroundId: 'none',
      padding: 0,
      radius: 0,
      shadow: 'none',
      devFooter: false,
      watermark: false,
      watermarkText: state.mockup.watermarkText || 'CONFIDENTIAL',
      stampPalette: false
    };
    syncMockupUI();
    renderPreview();
  });

  // Topbar actions
  btnUndo.addEventListener('click', undo);
  btnRedo.addEventListener('click', redo);
  document.getElementById('btn-clear-annotations').addEventListener('click', () => {
    if (state.annotations.length === 0) return;
    pushUndoSnapshot(false);
    state.annotations = [];
    state.selectedId = null;
    state.stepCounter = 1;
    state.piiApplied = false;
    updateSelectedUI();
    updatePiiButtonUI();
    renderPreview();
  });

  document.getElementById('btn-delete-selected').addEventListener('click', deleteSelectedAnnotation);
  document.getElementById('btn-apply-crop').addEventListener('click', applyCrop);
  document.getElementById('btn-cancel-crop').addEventListener('click', () => setTool('select'));
  document.getElementById('btn-copy').addEventListener('click', copyImageToClipboard);
  document.getElementById('btn-download-png').addEventListener('click', () => downloadImage('png'));
  document.getElementById('btn-settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

  // Zoom controls
  document.getElementById('btn-zoom-in').addEventListener('click', () => {
    state.zoom = Math.min(3, +(state.zoom + 0.15).toFixed(2));
    applyZoomCSS();
  });
  document.getElementById('btn-zoom-out').addEventListener('click', () => {
    state.zoom = Math.max(0.1, +(state.zoom - 0.15).toFixed(2));
    applyZoomCSS();
  });
  document.getElementById('btn-zoom-fit-w').addEventListener('click', fitToWidth);
  document.getElementById('btn-zoom-fit').addEventListener('click', fitToScreen);
  document.getElementById('btn-zoom-100').addEventListener('click', () => { state.zoom = 1; applyZoomCSS(); });

  stage.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        state.zoom = Math.min(3, Math.max(0.1, +(state.zoom + (e.deltaY < 0 ? 0.1 : -0.1)).toFixed(2)));
        applyZoomCSS();
      }
    },
    { passive: false }
  );

  // History & Visual Diff
  const openHistory = () => {
    historyDrawer.classList.remove('hidden');
    renderHistoryList(historySearch.value);
  };
  document.getElementById('btn-history').addEventListener('click', openHistory);
  document.getElementById('btn-empty-history').addEventListener('click', openHistory);
  document.getElementById('btn-close-history').addEventListener('click', () => historyDrawer.classList.add('hidden'));
  document.getElementById('history-backdrop').addEventListener('click', () => historyDrawer.classList.add('hidden'));
  historySearch.addEventListener('input', () => renderHistoryList(historySearch.value));
  document.getElementById('btn-clear-history').addEventListener('click', async () => {
    state.diffSelection = [];
    await clearAllHistory();
    renderHistoryList('');
    showToast('Đã xóa sạch lịch sử.');
  });

  btnRunDiff.addEventListener('click', () => {
    if (state.diffSelection.length === 2) {
      openVisualDiffStudio(state.diffSelection[0], state.diffSelection[1]);
    }
  });

  // Diff Modal controls
  document.getElementById('btn-close-diff').addEventListener('click', () => diffModal.classList.add('hidden'));
  document.getElementById('diff-backdrop').addEventListener('click', () => diffModal.classList.add('hidden'));
  diffRange.addEventListener('input', () => {
    diffBeforeClip.style.width = `${diffRange.value}%`;
  });
  document.querySelectorAll('#diff-mode-group .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#diff-mode-group .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const isSlider = btn.dataset.diffMode === 'slider';
      diffSliderWrap.classList.toggle('hidden', !isSlider);
      diffCanvasHeatmap.classList.toggle('hidden', isSlider);
    });
  });
  document.getElementById('btn-download-diff').addEventListener('click', async () => {
    if (!state.diffHeatmapCanvas) return;
    const blob = await canvasToBlob(state.diffHeatmapCanvas, 'image/png');
    triggerBlobDownload(blob, `${getBaseFileName()}_diff.png`);
    showToast('Đã tải ảnh Visual Diff PNG!');
  });

  // Export modal
  document.getElementById('btn-export-modal').addEventListener('click', () => {
    updateSplitInfo();
    exportModal.classList.remove('hidden');
  });
  document.getElementById('btn-close-export').addEventListener('click', () => exportModal.classList.add('hidden'));
  document.getElementById('export-backdrop').addEventListener('click', () => exportModal.classList.add('hidden'));

  document.querySelectorAll('#target-size-group .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.targetSizeKb = Number(btn.dataset.targetKb) || 0;
      document.querySelectorAll('#target-size-group .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('manual-quality-row').classList.toggle('hidden', state.targetSizeKb > 0);
    });
  });

  const qSlider = document.getElementById('export-quality');
  qSlider.addEventListener('input', () => {
    document.getElementById('export-quality-val').textContent = `${qSlider.value}%`;
  });
  splitHeightInput.addEventListener('input', updateSplitInfo);

  document.getElementById('btn-exp-png').addEventListener('click', () => {
    downloadImage('png');
    exportModal.classList.add('hidden');
  });
  document.getElementById('btn-exp-jpg').addEventListener('click', () => {
    downloadImage('jpg', Number(qSlider.value));
    exportModal.classList.add('hidden');
  });
  document.getElementById('btn-exp-webp').addEventListener('click', () => {
    downloadImage('webp', Number(qSlider.value));
    exportModal.classList.add('hidden');
  });
  document.getElementById('btn-exp-pdf').addEventListener('click', downloadPdf);
  document.getElementById('btn-exp-split').addEventListener('click', downloadSplitSlices);

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.code === 'Space') {
      e.preventDefault();
      state.isSpaceDown = true;
      previewCanvas.style.cursor = 'grab';
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      copyImageToClipboard();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (state.selectedId) { e.preventDefault(); deleteSelectedAnnotation(); }
      return;
    }

    const keyToolMap = {
      v: 'select', c: 'crop', a: 'arrow', r: 'rect', e: 'ellipse',
      p: 'pen', h: 'highlight', t: 'text', n: 'step', b: 'blur'
    };
    const nextTool = keyToolMap[e.key.toLowerCase()];
    if (nextTool) setTool(nextTool);
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      state.isSpaceDown = false;
      previewCanvas.style.cursor = getToolCursor();
    }
  });
}

// ============================================================================
// BOOTSTRAP
// ============================================================================

async function bootstrap() {
  initBackgroundPresets();
  bindEvents();

  state.settings = await getSettings();
  document.getElementById('pdf-size').value = state.settings.pdfPageSize || 'a4';
  document.getElementById('pdf-orient').value = state.settings.pdfOrientation || 'portrait';
  document.getElementById('pdf-margin').value = String(state.settings.pdfMarginMm ?? 10);
  document.getElementById('pdf-header').checked = Boolean(state.settings.pdfIncludeHeader);
  document.getElementById('pdf-smart-split').checked = Boolean(state.settings.smartContentSplit ?? true);
  document.getElementById('split-smart-cut').checked = Boolean(state.settings.smartContentSplit ?? true);
  splitHeightInput.value = String(state.settings.splitChunkHeight || 3500);

  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get('id');
  const view = params.get('view');
  const quickAction = params.get('action') || 'edit';

  if (view === 'history') {
    loadingOverlay.classList.add('hidden');
    emptyState.classList.remove('hidden');
    historyDrawer.classList.remove('hidden');
    renderHistoryList('');
    return;
  }

  if (sessionId) {
    try {
      const pending = await getPendingSession(sessionId);
      if (pending) {
        loadingText.textContent = `Đang ghép ${pending.tiles.length} khung ảnh...`;
        const { canvas, layout } = await stitchTilesToCanvas(pending, {
          maxEdge: state.settings.maxCanvasDimension,
          smartSeamAlign: state.settings.smartSeamAlign !== false
        });

        mountLoadedCanvas(canvas, {
          id: pending.id,
          url: pending.url,
          title: pending.title,
          mode: pending.mode,
          createdAt: pending.createdAt,
          devMeta: pending.devMeta || null,
          piiRects: pending.piiRects || [],
          effectiveScale: layout.effectiveScale
        });

        // Auto-apply PII redaction if toggled ON in Popup/Settings
        if (state.settings.autoRedactPii && pending.piiRects && pending.piiRects.length > 0) {
          toggleAutoPii(true);
          showToast(`Đã tự động che mờ ${pending.piiRects.length} vùng nhạy cảm (PII)!`, 3600);
        }

        const blob = await canvasToBlob(canvas, 'image/png');
        const thumbDataUrl = createThumbnailDataUrl(canvas);
        await saveHistoryItem(
          {
            id: pending.id,
            url: pending.url,
            title: pending.title,
            mode: pending.mode,
            createdAt: pending.createdAt,
            width: canvas.width,
            height: canvas.height,
            devMeta: pending.devMeta || null,
            piiRects: pending.piiRects || [],
            effectiveScale: layout.effectiveScale,
            thumbDataUrl,
            blob
          },
          state.settings.maxHistoryItems
        );
        await deletePendingSession(sessionId);

        if (layout.wasDownscaled) {
          showToast('Trang siêu dài — đã tự tối ưu độ nét an toàn.', 3800);
        }
        if (quickAction === 'download') {
          await downloadImage(state.settings.defaultFormat || 'png', state.settings.jpgQuality || 92);
        } else if (quickAction === 'copy') {
          await copyImageToClipboard();
        }
        return;
      }

      const saved = await getHistoryItem(sessionId);
      if (saved) {
        await loadFromHistory(sessionId);
        return;
      }
    } catch (err) {
      console.error(err);
      showToast(`Lỗi ghép ảnh: ${err.message}`, 4500);
    } finally {
      loadingOverlay.classList.add('hidden');
    }
  }

  loadingOverlay.classList.add('hidden');
  const recent = await listHistoryItems();
  if (recent.length > 0) await loadFromHistory(recent[0].id);
  else emptyState.classList.remove('hidden');
}

bootstrap();
