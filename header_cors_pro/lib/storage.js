import { DEFAULT_STATE, normalizeState } from './dnr-compiler.js';

const STORAGE_KEY = 'hcp_state_v1';

export async function loadState() {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  return normalizeState(res[STORAGE_KEY] || DEFAULT_STATE);
}

export async function saveState(state) {
  const clean = normalizeState(state);
  await chrome.storage.local.set({ [STORAGE_KEY]: clean });
  return clean;
}

export function createId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
