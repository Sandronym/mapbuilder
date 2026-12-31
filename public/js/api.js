/**
 * Frontend REST API client for MapBuilder backend.
 */

async function request(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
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
};
