import { ENGINE_BASE_URL } from './constants.js';

async function fetchJson(path, options = {}, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${ENGINE_BASE_URL}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Engine lỗi HTTP ${res.status}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkEngineHealth() {
  try {
    const data = await fetchJson('/health', { method: 'GET' }, 1200);
    return {
      online: Boolean(data?.ok),
      version: data?.version || '1.0.0',
      ffmpeg: Boolean(data?.ffmpeg),
      ytdlp: Boolean(data?.ytdlp),
      downloadDir: data?.download_dir || '',
      activeTasks: Number(data?.active_tasks || 0),
    };
  } catch {
    return {
      online: false,
      version: null,
      ffmpeg: false,
      ytdlp: false,
      downloadDir: '',
      activeTasks: 0,
    };
  }
}

export async function startEngineDownload(payload) {
  return fetchJson('/api/download', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, 6000);
}

export async function listEngineTasks() {
  const data = await fetchJson('/api/tasks', { method: 'GET' }, 2500);
  return Array.isArray(data?.tasks) ? data.tasks : [];
}

export async function cancelEngineTask(id) {
  return fetchJson(`/api/tasks/${encodeURIComponent(id)}/cancel`, { method: 'POST' }, 2500);
}

export async function openEngineTaskFile(id) {
  return fetchJson(`/api/tasks/${encodeURIComponent(id)}/open`, { method: 'POST' }, 2500);
}

export async function clearEngineTasks() {
  return fetchJson('/api/tasks/clear', { method: 'POST' }, 2500);
}

export async function fetchPageViaEngine({ url, cookie, userAgent }) {
  const res = await fetchJson(
    '/api/fetch-page',
    {
      method: 'POST',
      body: JSON.stringify({
        url,
        cookie: cookie || null,
        user_agent: userAgent || null,
      }),
    },
    12000
  );
  return res?.data || null;
}
