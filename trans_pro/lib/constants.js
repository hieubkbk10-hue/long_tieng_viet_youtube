export const MSG = {
  TRANSLATE_TEXT: 'TP_TRANSLATE_TEXT',
  TRANSLATE_BATCH: 'TP_TRANSLATE_BATCH',
  GET_SETTINGS: 'TP_GET_SETTINGS',
  SAVE_SETTINGS: 'TP_SAVE_SETTINGS',
  GET_VOCAB: 'TP_GET_VOCAB',
  SAVE_VOCAB_ITEM: 'TP_SAVE_VOCAB_ITEM',
  DELETE_VOCAB_ITEM: 'TP_DELETE_VOCAB_ITEM',
  CLEAR_VOCAB: 'TP_CLEAR_VOCAB',
  GET_PAGE_STATUS: 'TP_GET_PAGE_STATUS',
  SET_PAGE_MODE: 'TP_SET_PAGE_MODE',
  TRANSLATE_SELECTION_NOW: 'TP_TRANSLATE_SELECTION_NOW'
};

export const STORAGE_KEYS = {
  SETTINGS: 'tp_settings_v1',
  VOCAB: 'tp_vocab_v1',
  AUTO_DOMAINS: 'tp_auto_domains_v1'
};

export const LANGUAGES = [
  { code: 'vi', label: 'Tiếng Việt' },
  { code: 'en', label: 'Tiếng Anh (EN)' },
  { code: 'ja', label: 'Tiếng Nhật (JA)' },
  { code: 'zh-CN', label: 'Tiếng Trung (ZH)' },
  { code: 'ko', label: 'Tiếng Hàn (KO)' },
  { code: 'fr', label: 'Tiếng Pháp (FR)' },
  { code: 'de', label: 'Tiếng Đức (DE)' },
  { code: 'es', label: 'Tiếng Tây Ban Nha (ES)' }
];

export const DEFAULT_SETTINGS = {
  targetLang: 'vi',          // Default reading translation language
  inputTargetLang: 'en',     // Default language when translating inside chat/input (3xSpace)
  selectionPopup: true,      // Instant Light Mode popup on text selection
  altHoverTranslate: true,   // Hover any paragraph + press Alt to translate inline
  tripleSpaceInput: true,    // Type Vietnamese + Space x3 in any input -> English
  youtubeBilingual: true,    // 0-click bilingual YouTube subtitles
  protectCode: true,         // Never translate <code>, <pre>, variables, URLs
  engine: 'free',            // 'free' | 'gemini' | 'openai' | 'deepseek'
  apiKey: '',                // Optional API key for AI engine
  aiModel: '',               // Optional custom model override
  tone: 'natural'            // 'natural' | 'dev' | 'formal'
};

export const BATCH_SEPARATOR = '\n<<<TP_SEP_9182>>>\n';
