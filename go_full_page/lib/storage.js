import { DEFAULT_SETTINGS } from './constants.js';

const DB_NAME = 'GoFullPageProDB';
const DB_VERSION = 1;
const STORE_SESSIONS = 'pending_sessions';
const STORE_HISTORY = 'captures_history';

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
        db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_HISTORY)) {
        const store = db.createObjectStore(STORE_HISTORY, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txRequest(db, storeName, mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = fn(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// --- Pending raw capture sessions (tiles before stitching) ---

export async function savePendingSession(session) {
  const db = await openDB();
  try {
    await txRequest(db, STORE_SESSIONS, 'readwrite', (s) => s.put(session));
  } finally {
    db.close();
  }
}

export async function getPendingSession(id) {
  const db = await openDB();
  try {
    return await txRequest(db, STORE_SESSIONS, 'readonly', (s) => s.get(id));
  } finally {
    db.close();
  }
}

export async function deletePendingSession(id) {
  const db = await openDB();
  try {
    await txRequest(db, STORE_SESSIONS, 'readwrite', (s) => s.delete(id));
  } finally {
    db.close();
  }
}

// --- Saved stitched capture history ---

export async function saveHistoryItem(item, maxItems = DEFAULT_SETTINGS.maxHistoryItems) {
  const db = await openDB();
  try {
    await txRequest(db, STORE_HISTORY, 'readwrite', (s) => s.put(item));
    const all = await txRequest(db, STORE_HISTORY, 'readonly', (s) => s.getAll());
    if (all.length > maxItems) {
      all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      const toRemove = all.slice(maxItems);
      for (const old of toRemove) {
        await txRequest(db, STORE_HISTORY, 'readwrite', (s) => s.delete(old.id));
      }
    }
  } finally {
    db.close();
  }
}

export async function getHistoryItem(id) {
  const db = await openDB();
  try {
    return await txRequest(db, STORE_HISTORY, 'readonly', (s) => s.get(id));
  } finally {
    db.close();
  }
}

export async function listHistoryItems() {
  const db = await openDB();
  try {
    const all = await txRequest(db, STORE_HISTORY, 'readonly', (s) => s.getAll());
    all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return all.map(({ blob, ...meta }) => ({
      ...meta,
      sizeBytes: blob ? blob.size : (meta.sizeBytes || 0)
    }));
  } finally {
    db.close();
  }
}

export async function deleteHistoryItem(id) {
  const db = await openDB();
  try {
    await txRequest(db, STORE_HISTORY, 'readwrite', (s) => s.delete(id));
  } finally {
    db.close();
  }
}

export async function clearAllHistory() {
  const db = await openDB();
  try {
    await txRequest(db, STORE_HISTORY, 'readwrite', (s) => s.clear());
  } finally {
    db.close();
  }
}

// --- Extension Settings (chrome.storage.local with sync fallback) ---

export async function getSettings() {
  try {
    const data = await chrome.storage.local.get('gfp_settings');
    return { ...DEFAULT_SETTINGS, ...(data.gfp_settings || {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(partial) {
  const current = await getSettings();
  const next = { ...current, ...partial };
  await chrome.storage.local.set({ gfp_settings: next });
  return next;
}
