export const MSG = {
  TRANSLATE_TEXT: 'TP_TRANSLATE_TEXT',
  TRANSLATE_BATCH: 'TP_TRANSLATE_BATCH',
  GET_SETTINGS: 'TP_GET_SETTINGS',
  SAVE_SETTINGS: 'TP_SAVE_SETTINGS',
  LIST_AI_MODELS: 'TP_LIST_AI_MODELS',
  TEST_AI_CONNECTION: 'TP_TEST_AI_CONNECTION',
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

export const OPENAI_COMPAT_PRESETS = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
    authMode: 'bearer'
  },
  {
    id: 'groq',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    authMode: 'bearer'
  },
  {
    id: 'together',
    label: 'Together',
    baseUrl: 'https://api.together.xyz/v1',
    model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    authMode: 'bearer'
  },
  {
    id: 'ollama',
    label: 'Ollama Local',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5:7b',
    authMode: 'none'
  }
];

export const DEFAULT_SETTINGS = {
  targetLang: 'vi',          // Default reading translation language
  inputTargetLang: 'en',     // Default language when translating inside chat/input (3xSpace)
  selectionPopup: true,      // Instant Light Mode popup on text selection
  altHoverTranslate: true,   // Hover any paragraph + press Alt to translate inline
  tripleSpaceInput: true,    // Type Vietnamese + Space x3 in any input -> English
  youtubeBilingual: true,    // 0-click bilingual YouTube subtitles
  protectCode: true,         // Never translate <code>, <pre>, variables, URLs
  engine: 'free',            // 'free' | 'custom' | 'gemini' | 'openai' | 'deepseek'
  apiBaseUrl: '',            // Base URL or full chat/completions endpoint for 'custom'
  apiAuthMode: 'bearer',     // 'bearer' | 'x-api-key' | 'both' | 'none'
  apiKey: '',                // Optional API key for AI engine
  aiModel: '',               // Optional custom model override
  tone: 'natural'            // 'natural' | 'dev' | 'formal'
};

export const BATCH_SEPARATOR = '\n<<<TP_SEP_9182>>>\n';
