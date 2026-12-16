/**
 * CSS X-Ray Pro — Pure Tailwind CSS v4 Mapper & Distance Ruler Geometry
 * Zero external dependencies, ES module usable in Popup, Content Script & Node tests.
 */

export const TAILWIND_PALETTE = {
  white: '#ffffff',
  black: '#000000',
  slate: {
    50: '#f8fafc', 100: '#f1f5f9', 200: '#e2e8f0', 300: '#cbd5e1', 400: '#94a3b8',
    500: '#64748b', 600: '#475569', 700: '#334155', 800: '#1e293b', 900: '#0f172a', 950: '#020617'
  },
  gray: {
    50: '#f9fafb', 100: '#f3f4f6', 200: '#e5e7eb', 300: '#d1d5db', 400: '#9ca3af',
    500: '#6b7280', 600: '#4b5563', 700: '#374151', 800: '#1f2937', 900: '#111827', 950: '#030712'
  },
  zinc: {
    50: '#fafafa', 100: '#f4f4f5', 200: '#e4e4e7', 300: '#d4d4d8', 400: '#a1a1aa',
    500: '#71717a', 600: '#52525b', 700: '#3f3f46', 800: '#27272a', 900: '#18181b', 950: '#09090b'
  },
  neutral: {
    50: '#fafafa', 100: '#f5f5f5', 200: '#e5e5e5', 300: '#d4d4d4', 400: '#a3a3a3',
    500: '#737373', 600: '#525252', 700: '#404040', 800: '#262626', 900: '#171717', 950: '#0a0a0a'
  },
  stone: {
    50: '#fafaf9', 100: '#f5f5f4', 200: '#e7e5e4', 300: '#d6d3d1', 400: '#a8a29e',
    500: '#78716c', 600: '#57534e', 700: '#44403c', 800: '#292524', 900: '#1c1917', 950: '#0c0a09'
  },
  red: {
    50: '#fef2f2', 100: '#fee2e2', 200: '#fecaca', 300: '#fca5a5', 400: '#f87171',
    500: '#ef4444', 600: '#dc2626', 700: '#b91c1c', 800: '#991b1b', 900: '#7f1d1d', 950: '#450a0a'
  },
  orange: {
    50: '#fff7ed', 100: '#ffedd5', 200: '#fed7aa', 300: '#fdba74', 400: '#fb923c',
    500: '#f97316', 600: '#ea580c', 700: '#c2410c', 800: '#9a3412', 900: '#7c2d12', 950: '#431407'
  },
  amber: {
    50: '#fffbeb', 100: '#fef3c7', 200: '#fde68a', 300: '#fcd34d', 400: '#fbbf24',
    500: '#f59e0b', 600: '#d97706', 700: '#b45309', 800: '#92400e', 900: '#78350f', 950: '#451a03'
  },
  yellow: {
    50: '#fefce8', 100: '#fef9c3', 200: '#fef08a', 300: '#fde047', 400: '#facc15',
    500: '#eab308', 600: '#ca8a04', 700: '#a16207', 800: '#854d0e', 900: '#713f12', 950: '#422006'
  },
  lime: {
    50: '#f7fee7', 100: '#ecfccb', 200: '#d9f99d', 300: '#bef264', 400: '#a3e635',
    500: '#84cc16', 600: '#65a30d', 700: '#4d7c0f', 800: '#3f6212', 900: '#365314', 950: '#1a2e05'
  },
  green: {
    50: '#f0fdf4', 100: '#dcfce7', 200: '#bbf7d0', 300: '#86efac', 400: '#4ade80',
    500: '#22c55e', 600: '#16a34a', 700: '#15803d', 800: '#166534', 900: '#14532d', 950: '#052e16'
  },
  emerald: {
    50: '#ecfdf5', 100: '#d1fae5', 200: '#a7f3d0', 300: '#6ee7b7', 400: '#34d399',
    500: '#10b981', 600: '#059669', 700: '#047857', 800: '#065f46', 900: '#064e3b', 950: '#022c22'
  },
  teal: {
    50: '#f0fdfa', 100: '#ccfbf1', 200: '#99f6e4', 300: '#5eead4', 400: '#2dd4bf',
    500: '#14b8a6', 600: '#0d9488', 700: '#0f766e', 800: '#115e59', 900: '#134e4a', 950: '#042f2e'
  },
  cyan: {
    50: '#ecfeff', 100: '#cffafe', 200: '#a5f3fc', 300: '#67e8f9', 400: '#22d3ee',
    500: '#06b6d4', 600: '#0891b2', 700: '#0e7490', 800: '#155e75', 900: '#164e63', 950: '#083344'
  },
  sky: {
    50: '#f0f9ff', 100: '#e0f2fe', 200: '#bae6fd', 300: '#7dd3fc', 400: '#38bdf8',
    500: '#0ea5e9', 600: '#0284c7', 700: '#0369a1', 800: '#075985', 900: '#0c4a6e', 950: '#082f49'
  },
  blue: {
    50: '#eff6ff', 100: '#dbeafe', 200: '#bfdbfe', 300: '#93c5fd', 400: '#60a5fa',
    500: '#3b82f6', 600: '#2563eb', 700: '#1d4ed8', 800: '#1e40af', 900: '#1e3a8a', 950: '#172554'
  },
  indigo: {
    50: '#eef2ff', 100: '#e0e7ff', 200: '#c7d2fe', 300: '#a5b4fc', 400: '#818cf8',
    500: '#6366f1', 600: '#4f46e5', 700: '#4338ca', 800: '#3730a3', 900: '#312e81', 950: '#1e1b4b'
  },
  violet: {
    50: '#f5f3ff', 100: '#ede9fe', 200: '#ddd6fe', 300: '#c4b5fd', 400: '#a78bfa',
    500: '#8b5cf6', 600: '#7c3aed', 700: '#6d28d9', 800: '#5b21b6', 900: '#4c1d95', 950: '#2e1065'
  },
  purple: {
    50: '#faf5ff', 100: '#f3e8ff', 200: '#e9d5ff', 300: '#d8b4fe', 400: '#c084fc',
    500: '#a855f7', 600: '#9333ea', 700: '#7e22ce', 800: '#6b21a8', 900: '#581c87', 950: '#3b0764'
  },
  fuchsia: {
    50: '#fdf4ff', 100: '#fae8ff', 200: '#f5d0fe', 300: '#f0abfc', 400: '#e879f9',
    500: '#d946ef', 600: '#c026d3', 700: '#a21caf', 800: '#86198f', 900: '#701a75', 950: '#4a044e'
  },
  pink: {
    50: '#fdf2f8', 100: '#fce7f3', 200: '#fbcfe8', 300: '#f9a8d4', 400: '#f472b6',
    500: '#ec4899', 600: '#db2777', 700: '#be185d', 800: '#9d174d', 900: '#831843', 950: '#500724'
  },
  rose: {
    50: '#fff1f2', 100: '#ffe4e6', 200: '#fecdd3', 300: '#fda4af', 400: '#fb7185',
    500: '#f43f5e', 600: '#e11d48', 700: '#be123c', 800: '#9f1239', 900: '#881337', 950: '#4c0519'
  }
};

const FLAT_PALETTE = [];
for (const [family, shades] of Object.entries(TAILWIND_PALETTE)) {
  if (typeof shades === 'string') {
    const rgb = parseColorToRgb(shades);
    FLAT_PALETTE.push({ token: family, hex: shades.toUpperCase(), ...rgb });
  } else {
    for (const [shade, hex] of Object.entries(shades)) {
      const rgb = parseColorToRgb(hex);
      FLAT_PALETTE.push({ token: `${family}-${shade}`, hex: hex.toUpperCase(), ...rgb });
    }
  }
}

export function parseColorToRgb(input) {
  if (!input || typeof input !== 'string') return null;
  const s = input.trim().toLowerCase();
  if (s === 'transparent' || s === 'none') {
    return { r: 0, g: 0, b: 0, a: 0 };
  }

  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
        a: 1
      };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if ([r, g, b].some(Number.isNaN)) return null;
      return { r, g, b, a };
    }
    return null;
  }

  const rgbMatch = s.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (rgbMatch) {
    const r = Math.max(0, Math.min(255, Math.round(Number(rgbMatch[1]))));
    const g = Math.max(0, Math.min(255, Math.round(Number(rgbMatch[2]))));
    const b = Math.max(0, Math.min(255, Math.round(Number(rgbMatch[3]))));
    let a = 1;
    if (rgbMatch[4] !== undefined) {
      a = rgbMatch[4].endsWith('%')
        ? parseFloat(rgbMatch[4]) / 100
        : parseFloat(rgbMatch[4]);
    }
    return { r, g, b, a };
  }

  return null;
}

export function rgbToHex(r, g, b) {
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  return '#' + [clamp(r), clamp(g), clamp(b)]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

export function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
        break;
      case gn:
        h = ((bn - rn) / d + 2) / 6;
        break;
      default:
        h = ((rn - gn) / d + 4) / 6;
        break;
    }
  }

  const hDeg = Math.round(h * 360);
  const sPct = Math.round(s * 100);
  const lPct = Math.round(l * 100);
  return { h: hDeg, s: sPct, l: lPct, css: `hsl(${hDeg}, ${sPct}%, ${lPct}%)` };
}

export function nearestTailwindColor(colorInput) {
  const rgb = typeof colorInput === 'string' ? parseColorToRgb(colorInput) : colorInput;
  if (!rgb || rgb.a === 0) return null;

  let best = null;
  let bestDist = Infinity;

  for (const entry of FLAT_PALETTE) {
    const dr = rgb.r - entry.r;
    const dg = rgb.g - entry.g;
    const db = rgb.b - entry.b;
    const dist = Math.sqrt(dr * dr + dg * dg + db * db);
    if (dist < bestDist) {
      bestDist = dist;
      best = entry;
      if (dist === 0) break;
    }
  }

  if (!best) return null;
  return {
    token: best.token,
    hex: best.hex,
    distance: Math.round(bestDist * 100) / 100,
    exact: bestDist === 0
  };
}

export function formatColorFormats(colorInput) {
  const rgb = typeof colorInput === 'string' ? parseColorToRgb(colorInput) : colorInput;
  if (!rgb) return null;
  const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
  const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
  const tw = nearestTailwindColor(rgb);
  return {
    hex,
    rgb: `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`,
    hsl: hsl.css,
    tailwind: tw ? tw.token : null,
    tailwindDistance: tw ? tw.distance : null
  };
}

const TW_SPACING_SCALE = [
  [0, '0'],
  [1, 'px'],
  [2, '0.5'],
  [4, '1'],
  [6, '1.5'],
  [8, '2'],
  [10, '2.5'],
  [12, '3'],
  [14, '3.5'],
  [16, '4'],
  [20, '5'],
  [24, '6'],
  [28, '7'],
  [32, '8'],
  [36, '9'],
  [40, '10'],
  [44, '11'],
  [48, '12'],
  [56, '14'],
  [64, '16'],
  [80, '20'],
  [96, '24'],
  [112, '28'],
  [128, '32'],
  [144, '36'],
  [160, '40'],
  [176, '44'],
  [192, '48'],
  [208, '52'],
  [224, '56'],
  [240, '60'],
  [256, '64'],
  [288, '72'],
  [320, '80'],
  [384, '96']
];

export function parsePx(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val !== 'string') return 0;
  const n = parseFloat(val);
  return Number.isFinite(n) ? n : 0;
}

export function pxToTwSpacing(value, prefix = '') {
  const num = parsePx(value);
  const isNeg = num < 0;
  const abs = Math.abs(num);

  if (abs < 0.5) {
    return prefix ? `${prefix}-0` : '0';
  }

  let bestToken = null;
  let bestDiff = Infinity;
  for (const [px, token] of TW_SPACING_SCALE) {
    const diff = Math.abs(abs - px);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestToken = token;
    }
  }

  const finalToken = bestDiff <= 1.5 ? bestToken : `[${Math.round(abs)}px]`;
  const sign = isNeg ? '-' : '';
  return prefix ? `${sign}${prefix}-${finalToken}` : `${sign}${finalToken}`;
}

export function boxSidesToTw(top, right, bottom, left, base) {
  const t = Math.round(parsePx(top));
  const r = Math.round(parsePx(right));
  const b = Math.round(parsePx(bottom));
  const l = Math.round(parsePx(left));

  if (t === 0 && r === 0 && b === 0 && l === 0) return [];
  if (t === r && r === b && b === l) {
    return [pxToTwSpacing(t, base)];
  }
  if (t === b && r === l) {
    const out = [];
    if (r !== 0) out.push(pxToTwSpacing(r, `${base}x`));
    if (t !== 0) out.push(pxToTwSpacing(t, `${base}y`));
    return out;
  }

  const out = [];
  if (t !== 0) out.push(pxToTwSpacing(t, `${base}t`));
  if (r !== 0) out.push(pxToTwSpacing(r, `${base}r`));
  if (b !== 0) out.push(pxToTwSpacing(b, `${base}b`));
  if (l !== 0) out.push(pxToTwSpacing(l, `${base}l`));
  return out;
}

const FONT_SIZE_SCALE = [
  [12, 'text-xs'],
  [14, 'text-sm'],
  [16, 'text-base'],
  [18, 'text-lg'],
  [20, 'text-xl'],
  [24, 'text-2xl'],
  [30, 'text-3xl'],
  [36, 'text-4xl'],
  [48, 'text-5xl'],
  [60, 'text-6xl'],
  [72, 'text-7xl']
];

export function pxToTwFontSize(value) {
  const px = parsePx(value);
  if (px <= 0) return '';
  for (const [step, cls] of FONT_SIZE_SCALE) {
    if (Math.abs(px - step) <= 0.75) return cls;
  }
  return `text-[${Math.round(px)}px]`;
}

const FONT_WEIGHT_MAP = {
  100: 'font-thin',
  200: 'font-extralight',
  300: 'font-light',
  400: 'font-normal',
  500: 'font-medium',
  600: 'font-semibold',
  700: 'font-bold',
  800: 'font-extrabold',
  900: 'font-black'
};

export function weightToTwFontWeight(weight) {
  const raw = String(weight || '').trim().toLowerCase();
  if (raw === 'bold') return 'font-bold';
  if (raw === 'normal') return 'font-normal';
  const n = Math.round(parsePx(raw) / 100) * 100;
  return FONT_WEIGHT_MAP[n] || '';
}

const RADIUS_SCALE = [
  [0, 'rounded-none'],
  [2, 'rounded-xs'],
  [4, 'rounded-sm'],
  [6, 'rounded-md'],
  [8, 'rounded-lg'],
  [12, 'rounded-xl'],
  [16, 'rounded-2xl'],
  [24, 'rounded-3xl']
];

export function pxToTwRadius(value) {
  const px = parsePx(value);
  if (px <= 0) return '';
  if (px >= 999) return 'rounded-full';
  for (const [step, cls] of RADIUS_SCALE) {
    if (Math.abs(px - step) <= 1) return cls;
  }
  return `rounded-[${Math.round(px)}px]`;
}

export function computedStylesToTailwind(styles) {
  if (!styles) return [];
  const classes = [];

  if (styles.display === 'flex' || styles.display === 'inline-flex') {
    classes.push(styles.display === 'inline-flex' ? 'inline-flex' : 'flex');
    if (styles.flexDirection === 'column') classes.push('flex-col');
    if (styles.alignItems === 'center') classes.push('items-center');
    if (styles.justifyContent === 'center') classes.push('justify-center');
    if (styles.justifyContent === 'space-between') classes.push('justify-between');
    const gapPx = parsePx(styles.gap);
    if (gapPx > 0) classes.push(pxToTwSpacing(gapPx, 'gap'));
  } else if (styles.display === 'grid') {
    classes.push('grid');
    const gapPx = parsePx(styles.gap);
    if (gapPx > 0) classes.push(pxToTwSpacing(gapPx, 'gap'));
  }

  const fs = pxToTwFontSize(styles.fontSize);
  if (fs) classes.push(fs);

  const fw = weightToTwFontWeight(styles.fontWeight);
  if (fw && fw !== 'font-normal') classes.push(fw);

  if (styles.textAlign === 'center') classes.push('text-center');
  else if (styles.textAlign === 'right') classes.push('text-right');

  const textColor = nearestTailwindColor(styles.color);
  if (textColor) classes.push(`text-${textColor.token}`);

  const bgRgb = parseColorToRgb(styles.backgroundColor);
  if (bgRgb && bgRgb.a > 0.05) {
    const bgColor = nearestTailwindColor(bgRgb);
    if (bgColor) classes.push(`bg-${bgColor.token}`);
  }

  classes.push(
    ...boxSidesToTw(
      styles.paddingTop,
      styles.paddingRight,
      styles.paddingBottom,
      styles.paddingLeft,
      'p'
    )
  );

  classes.push(
    ...boxSidesToTw(
      styles.marginTop,
      styles.marginRight,
      styles.marginBottom,
      styles.marginLeft,
      'm'
    )
  );

  const bw = parsePx(styles.borderTopWidth ?? styles.borderWidth);
  if (bw > 0) {
    classes.push(bw === 1 ? 'border' : `border-[${Math.round(bw)}px]`);
    const bc = nearestTailwindColor(styles.borderTopColor ?? styles.borderColor);
    if (bc) classes.push(`border-${bc.token}`);
  }

  const rad = pxToTwRadius(styles.borderTopLeftRadius ?? styles.borderRadius);
  if (rad) classes.push(rad);

  if (styles.boxShadow && styles.boxShadow !== 'none') {
    classes.push('shadow');
  }

  return Array.from(new Set(classes));
}

export function formatBoxShorthand(t, r, b, l) {
  const vals = [t, r, b, l].map((v) => Math.round(parsePx(v)));
  const [vt, vr, vb, vl] = vals;
  if (vt === 0 && vr === 0 && vb === 0 && vl === 0) return '0';
  if (vt === vr && vr === vb && vb === vl) return `${vt}px`;
  if (vt === vb && vr === vl) return `${vt}px ${vr}px`;
  if (vr === vl) return `${vt}px ${vr}px ${vb}px`;
  return `${vt}px ${vr}px ${vb}px ${vl}px`;
}

function normalizeRect(r) {
  const left = Number(r.left ?? r.x ?? 0);
  const top = Number(r.top ?? r.y ?? 0);
  const width = Number(r.width ?? (r.right - left));
  const height = Number(r.height ?? (r.bottom - top));
  return {
    left,
    top,
    right: Number(r.right ?? (left + width)),
    bottom: Number(r.bottom ?? (top + height)),
    width,
    height
  };
}

function containsRect(outer, inner) {
  return (
    inner.left >= outer.left &&
    inner.right <= outer.right &&
    inner.top >= outer.top &&
    inner.bottom <= outer.bottom
  );
}

/**
 * Computes Figma-style distance measurement lines between two element rects.
 * Returns exact SVG/DOM line coordinates + px labels for both nested & sibling boxes.
 */
export function computeElementDistances(rawA, rawB) {
  const a = normalizeRect(rawA);
  const b = normalizeRect(rawB);

  const lines = [];
  const guides = [];

  const aContainsB = containsRect(a, b);
  const bContainsA = !aContainsB && containsRect(b, a);

  if (aContainsB || bContainsA) {
    const outer = aContainsB ? a : b;
    const inner = aContainsB ? b : a;
    const midX = (inner.left + inner.right) / 2;
    const midY = (inner.top + inner.bottom) / 2;

    const topGap = Math.round(inner.top - outer.top);
    const bottomGap = Math.round(outer.bottom - inner.bottom);
    const leftGap = Math.round(inner.left - outer.left);
    const rightGap = Math.round(outer.right - inner.right);

    if (topGap > 0) {
      lines.push({ id: 'inset-top', orientation: 'v', x1: midX, y1: outer.top, x2: midX, y2: inner.top, distance: topGap, label: `${topGap}px` });
    }
    if (bottomGap > 0) {
      lines.push({ id: 'inset-bottom', orientation: 'v', x1: midX, y1: inner.bottom, x2: midX, y2: outer.bottom, distance: bottomGap, label: `${bottomGap}px` });
    }
    if (leftGap > 0) {
      lines.push({ id: 'inset-left', orientation: 'h', x1: outer.left, y1: midY, x2: inner.left, y2: midY, distance: leftGap, label: `${leftGap}px` });
    }
    if (rightGap > 0) {
      lines.push({ id: 'inset-right', orientation: 'h', x1: inner.right, y1: midY, x2: outer.right, y2: midY, distance: rightGap, label: `${rightGap}px` });
    }

    return { relation: 'nested', lines, guides };
  }

  let hasHorizontalGap = false;
  let hasVerticalGap = false;

  // Horizontal separation
  if (b.left >= a.right || a.left >= b.right) {
    hasHorizontalGap = true;
    const leftBox = a.right <= b.left ? a : b;
    const rightBox = leftBox === a ? b : a;
    const gap = Math.round(rightBox.left - leftBox.right);
    const overlapTop = Math.max(a.top, b.top);
    const overlapBottom = Math.min(a.bottom, b.bottom);
    const y = overlapBottom > overlapTop
      ? (overlapTop + overlapBottom) / 2
      : (a.top + a.bottom) / 2;

    if (gap > 0) {
      lines.push({
        id: 'gap-x',
        orientation: 'h',
        x1: leftBox.right,
        y1: y,
        x2: rightBox.left,
        y2: y,
        distance: gap,
        label: `${gap}px`
      });
    }

    if (overlapBottom <= overlapTop) {
      const targetEdgeY = y < rightBox.top ? rightBox.top : rightBox.bottom;
      guides.push({ x1: rightBox.left, y1: y, x2: rightBox.left, y2: targetEdgeY });
    }
  }

  // Vertical separation
  if (b.top >= a.bottom || a.top >= b.bottom) {
    hasVerticalGap = true;
    const topBox = a.bottom <= b.top ? a : b;
    const bottomBox = topBox === a ? b : a;
    const gap = Math.round(bottomBox.top - topBox.bottom);
    const overlapLeft = Math.max(a.left, b.left);
    const overlapRight = Math.min(a.right, b.right);
    const x = overlapRight > overlapLeft
      ? (overlapLeft + overlapRight) / 2
      : (a.left + a.right) / 2;

    if (gap > 0) {
      lines.push({
        id: 'gap-y',
        orientation: 'v',
        x1: x,
        y1: topBox.bottom,
        x2: x,
        y2: bottomBox.top,
        distance: gap,
        label: `${gap}px`
      });
    }

    if (overlapRight <= overlapLeft) {
      const targetEdgeX = x < bottomBox.left ? bottomBox.left : bottomBox.right;
      guides.push({ x1: x, y1: bottomBox.top, x2: targetEdgeX, y2: bottomBox.top });
    }
  }

  // Partial overlap (neither nested nor cleanly separated): measure nearest edge offsets
  if (!hasHorizontalGap && !hasVerticalGap) {
    const leftDiff = Math.round(Math.abs(b.left - a.left));
    const topDiff = Math.round(Math.abs(b.top - a.top));
    const midY = (Math.max(a.top, b.top) + Math.min(a.bottom, b.bottom)) / 2;
    const midX = (Math.max(a.left, b.left) + Math.min(a.right, b.right)) / 2;
    if (leftDiff > 0) {
      lines.push({
        id: 'offset-x',
        orientation: 'h',
        x1: Math.min(a.left, b.left),
        y1: midY,
        x2: Math.max(a.left, b.left),
        y2: midY,
        distance: leftDiff,
        label: `${leftDiff}px`
      });
    }
    if (topDiff > 0) {
      lines.push({
        id: 'offset-y',
        orientation: 'v',
        x1: midX,
        y1: Math.min(a.top, b.top),
        x2: midX,
        y2: Math.max(a.top, b.top),
        distance: topDiff,
        label: `${topDiff}px`
      });
    }
    return { relation: 'overlapping', lines, guides };
  }

  return { relation: 'separated', lines, guides };
}
