export const MSG = {
  SCAN_ACTIVE_TAB: 'IVD_SCAN_ACTIVE_TAB',
  DEEP_SCAN_TAB: 'IVD_DEEP_SCAN_TAB',
  START_PICKER: 'IVD_START_PICKER',
  OPEN_GALLERY: 'IVD_OPEN_GALLERY',
  DOWNLOAD_ITEM: 'IVD_DOWNLOAD_ITEM',
  DOWNLOAD_BATCH: 'IVD_DOWNLOAD_BATCH',
  GET_LAST_SCAN: 'IVD_GET_LAST_SCAN',

  // Content script internal messages
  CS_PING: 'IVD_CS_PING',
  CS_SCAN_MEDIA: 'IVD_CS_SCAN_MEDIA',
  CS_DEEP_SCROLL_SCAN: 'IVD_CS_DEEP_SCROLL_SCAN',
  CS_START_PICKER: 'IVD_CS_START_PICKER',
  CS_PICKED_MEDIA: 'IVD_CS_PICKED_MEDIA'
};

export const MEDIA_KINDS = {
  IMAGE: 'image',
  VIDEO: 'video',
  SVG: 'svg'
};

export const DEFAULT_PREFS = {
  hideSmallIcons: true,
  minSizePx: 100,
  hdOnly: false,
  upgradeHdUrl: true,
  dedupeMedia: true,
  convertFormat: 'original', // 'original' | 'png' | 'jpg'
  subfolderByDomain: true,
  sortBy: 'largest' // 'largest' | 'order' | 'type'
};
