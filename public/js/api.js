/**
 * Frontend REST API client for MapBuilder backend.
 */

async function request(url, options = {}) {
  const token = window.AndroidBridge?.getApiToken?.();
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (token) headers['X-MapBuilder-Token'] = token;
  const res = await fetch(url, { ...options, headers });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

export const api = {
  health: () => request('/api/health'),
  listProjects: () => request('/api/projects'),
  getProject: (id) => request(`/api/projects/${encodeURIComponent(id)}`),
  saveProject: (doc) => request('/api/projects', { method: 'POST', body: JSON.stringify({ document: doc }) }),
  deleteProject: (id) => request(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listStyles: () => request('/api/styles'),
  saveStyle: (style) => request('/api/styles', { method: 'POST', body: JSON.stringify({ style }) }),
  deleteStyle: (id) => request(`/api/styles/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getConfig: () => request('/api/config'),
  saveConfig: (cfg) => request('/api/config', { method: 'POST', body: JSON.stringify(cfg) }),
  testAI: (cfg) => request('/api/ai/test', { method: 'POST', body: JSON.stringify(cfg || {}) }),

  aiTextToMap: (prompt) => request('/api/ai/text-to-map', { method: 'POST', body: JSON.stringify({ prompt }) }),
  aiImageToMap: (imageDataUrl, mode) => request('/api/ai/image-to-map', { method: 'POST', body: JSON.stringify({ imageDataUrl, mode }) }),
  aiAnalyzeStyle: (imageDataUrl) => request('/api/ai/analyze-style', { method: 'POST', body: JSON.stringify({ imageDataUrl }) }),

  extractOsm: (bbox) => request('/api/osm/extract', { method: 'POST', body: JSON.stringify(bbox) }),

  getHausmeister: () => request('/api/hausmeister'),
  addHausmeisterNote: (payload) => request('/api/hausmeister/entries', { method: 'POST', body: JSON.stringify(payload) }),
  updateHausmeisterNote: (id, text) => request(`/api/hausmeister/entries/${id}`, { method: 'PUT', body: JSON.stringify({ text }) }),
  deleteHausmeisterNote: (id) => request(`/api/hausmeister/entries/${id}`, { method: 'DELETE' }),
  logTrouble: (payload) => request('/api/hausmeister/troubles', { method: 'POST', body: JSON.stringify(payload) }),
  clearHausmeister: (opts) => request('/api/hausmeister/clear', { method: 'POST', body: JSON.stringify(opts) }),
  setHausmeisterPrefs: (prefs) => request('/api/hausmeister/prefs', { method: 'POST', body: JSON.stringify(prefs) }),
};
