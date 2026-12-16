export const CAPTURE_MODES = {
  FULL_PAGE: 'full_page',
  VISIBLE: 'visible',
  REGION: 'region',
  ELEMENT: 'element',
  SCROLL_CONTAINER: 'scroll_container',
  ZAP_CLEAN: 'zap_clean'
};

export const MODE_LABELS = {
  [CAPTURE_MODES.FULL_PAGE]: 'Toàn trang',
  [CAPTURE_MODES.VISIBLE]: 'Màn hình',
  [CAPTURE_MODES.REGION]: 'Chọn vùng',
  [CAPTURE_MODES.ELEMENT]: 'Phần tử',
  [CAPTURE_MODES.SCROLL_CONTAINER]: 'Khung cuộn',
  [CAPTURE_MODES.ZAP_CLEAN]: 'Dọn rác & Chụp'
};

export const MSG = {
  START_CAPTURE: 'GFP_START_CAPTURE',
  CANCEL_CAPTURE: 'GFP_CANCEL_CAPTURE',
  GET_STATUS: 'GFP_GET_STATUS',
  CAPTURE_PROGRESS: 'GFP_CAPTURE_PROGRESS',
  CAPTURE_DONE: 'GFP_CAPTURE_DONE',
  CAPTURE_ERROR: 'GFP_CAPTURE_ERROR',
  OPEN_HISTORY: 'GFP_OPEN_HISTORY',
  OPEN_OPTIONS: 'GFP_OPEN_OPTIONS',

  // Content script internal messages
  CS_PING: 'GFP_CS_PING',
  CS_PREPARE_FULL: 'GFP_CS_PREPARE_FULL',
  CS_SCROLL_TO: 'GFP_CS_SCROLL_TO',
  CS_RESTORE: 'GFP_CS_RESTORE',
  CS_COUNTDOWN: 'GFP_CS_COUNTDOWN',
  CS_COLLECT_META: 'GFP_CS_COLLECT_META',
  CS_START_REGION_PICKER: 'GFP_CS_START_REGION_PICKER',
  CS_START_ELEMENT_PICKER: 'GFP_CS_START_ELEMENT_PICKER',
  CS_START_SCROLL_PICKER: 'GFP_CS_START_SCROLL_PICKER',
  CS_START_ZAP_MODE: 'GFP_CS_START_ZAP_MODE',
  CS_PICKER_RESULT: 'GFP_CS_PICKER_RESULT',
  CS_PICKER_CANCEL: 'GFP_CS_PICKER_CANCEL',
  CS_FINISH_QUICK_ACTION: 'GFP_CS_FINISH_QUICK_ACTION',
  CS_USER_CANCEL: 'GFP_CS_USER_CANCEL'
};

export const DEFAULT_SETTINGS = {
  oneClickFullPage: false,
  captureDelaySec: 0,
  hideStickyElements: true,
  waitLazyImages: true,
  autoDetectScrollContainer: true,
  autoRedactPii: false,
  smartSeamAlign: true,
  smartContentSplit: true,
  scrollDelayMs: 250,
  defaultFormat: 'png',
  jpgQuality: 92,
  webpQuality: 90,
  filenameTemplate: '{domain}_{date}_{time}_{mode}',
  autoCopyAfterCapture: false,
  autoDownloadAfterCapture: false,
  maxHistoryItems: 30,
  maxCanvasDimension: 16384,
  splitChunkHeight: 3500,
  pdfPageSize: 'a4',
  pdfOrientation: 'portrait',
  pdfMarginMm: 10,
  pdfIncludeHeader: true
};

export const CAPTURE_RATE_LIMIT_MS = 560;
export const MAX_CAPTURE_TILES = 120;
export const SEAM_OVERLAP_CSS_PX = 48;

export const GRADIENT_PRESETS = [
  { id: 'none', name: 'Trong suốt', css: 'transparent', stops: null },
  { id: 'white', name: 'Trắng', css: '#ffffff', stops: ['#ffffff', '#ffffff'] },
  { id: 'slate', name: 'Xám sáng', css: '#f1f5f9', stops: ['#f1f5f9', '#e2e8f0'] },
  { id: 'dark', name: 'Tối', css: '#0f172a', stops: ['#0f172a', '#1e293b'] },
  { id: 'ocean', name: 'Biển', css: 'linear-gradient(135deg, #2563eb 0%, #06b6d4 100%)', stops: ['#2563eb', '#06b6d4'] },
  { id: 'sunset', name: 'Hoàng hôn', css: 'linear-gradient(135deg, #f97316 0%, #ec4899 100%)', stops: ['#f97316', '#ec4899'] },
  { id: 'aurora', name: 'Cực quang', css: 'linear-gradient(135deg, #7c3aed 0%, #2563eb 50%, #10b981 100%)', stops: ['#7c3aed', '#2563eb', '#10b981'] },
  { id: 'peach', name: 'Đào', css: 'linear-gradient(135deg, #ffecd2 0%, #fcb69f 100%)', stops: ['#ffecd2', '#fcb69f'] },
  { id: 'mint', name: 'Bạc hà', css: 'linear-gradient(135deg, #d1fae5 0%, #a5f3fc 100%)', stops: ['#d1fae5', '#a5f3fc'] },
  { id: 'midnight', name: 'Đêm tím', css: 'linear-gradient(135deg, #1e1b4b 0%, #4c1d95 50%, #831843 100%)', stops: ['#1e1b4b', '#4c1d95', '#831843'] }
];
