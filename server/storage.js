/**
 * Local filesystem persistence for projects, custom styles, and API config.
 * Raw API keys are stored only in data/config.local.json (git-ignored) and NEVER returned to clients.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeMapDocument } from '../shared/schema/mapDocument.js';
import { BUILTIN_STYLES, normalizeStyleSpec } from '../shared/schema/styleSpec.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const PROJECTS_DIR = path.join(DATA_DIR, 'projects');
export const STYLES_DIR = path.join(DATA_DIR, 'styles');
export const HAUSMEISTER_DIR = path.join(DATA_DIR, 'hausmeister');
export const HAUSMEISTER_FILE = path.join(HAUSMEISTER_DIR, 'store.json');
export const CONFIG_FILE = path.join(DATA_DIR, 'config.local.json');

function safeSlug(id) {
  return String(id || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

async function ensureDirs() {
  await fs.mkdir(PROJECTS_DIR, { recursive: true });
  await fs.mkdir(STYLES_DIR, { recursive: true });
}

export async function listProjects() {
  await ensureDirs();
  const files = await fs.readdir(PROJECTS_DIR);
  const items = [];
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    try {
      const raw = JSON.parse(await fs.readFile(path.join(PROJECTS_DIR, file), 'utf8'));
      items.push({
        id: raw.id,
        title: raw.title || 'Unbenannt',
        subtitle: raw.subtitle || '',
        styleId: raw.styleId || 'tolkien-parchment',
        source: raw.source || 'manual',
        updatedAt: raw.updatedAt || '',
        counts: {
          polygons: raw.polygons?.length || 0,
          polylines: raw.polylines?.length || 0,
          points: raw.points?.length || 0,
          labels: raw.labels?.length || 0,
        },
      });
    } catch {
      // skip corrupt project file
    }
  }
  return items.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export async function getProject(id) {
  await ensureDirs();
  const slug = safeSlug(id);
  if (!slug) return null;
  const filePath = path.join(PROJECTS_DIR, `${slug}.json`);
  try {
    const raw = JSON.parse(await fs.readFile(filePath, 'utf8'));
    return normalizeMapDocument(raw);
  } catch {
    return null;
  }
}

export async function saveProject(doc) {
  await ensureDirs();
  const normalized = normalizeMapDocument(doc);
  const slug = safeSlug(normalized.id) || `map-${Date.now().toString(36)}`;
  normalized.id = slug;
  normalized.updatedAt = new Date().toISOString();
  const filePath = path.join(PROJECTS_DIR, `${slug}.json`);
  const tmpPath = `${filePath}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(normalized, null, 2), 'utf8');
  await fs.rename(tmpPath, filePath);
  return normalized;
}

export async function deleteProject(id) {
  await ensureDirs();
  const slug = safeSlug(id);
  if (!slug) return false;
  try {
    await fs.unlink(path.join(PROJECTS_DIR, `${slug}.json`));
    return true;
  } catch {
    return false;
  }
}

export async function listStyles() {
  await ensureDirs();
  const custom = [];
  const files = await fs.readdir(STYLES_DIR);
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    try {
      const raw = JSON.parse(await fs.readFile(path.join(STYLES_DIR, file), 'utf8'));
      const norm = normalizeStyleSpec({ ...raw, builtin: false });
      custom.push(norm);
    } catch {
      // skip corrupt style file
    }
  }
  return [...BUILTIN_STYLES, ...custom];
}

export async function saveStyle(spec) {
  await ensureDirs();
  const slug = safeSlug(spec?.id) || `style-${Date.now().toString(36)}`;
  if (BUILTIN_STYLES.some((b) => b.id === slug)) {
    throw new Error('Eingebaute Stile können nicht überschrieben werden.');
  }
  const normalized = normalizeStyleSpec({ ...spec, id: slug, builtin: false });
  const filePath = path.join(STYLES_DIR, `${slug}.json`);
  const tmpPath = `${filePath}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(normalized, null, 2), 'utf8');
  await fs.rename(tmpPath, filePath);
  return normalized;
}

export async function deleteStyle(id) {
  await ensureDirs();
  const slug = safeSlug(id);
  if (!slug || BUILTIN_STYLES.some((b) => b.id === slug)) return false;
  try {
    await fs.unlink(path.join(STYLES_DIR, `${slug}.json`));
    return true;
  } catch {
    return false;
  }
}

const DEFAULT_MODELS = {
  gemini: { textModel: 'gemini-2.5-flash', visionModel: 'gemini-2.5-flash' },
  openai: { textModel: 'gpt-4o-mini', visionModel: 'gpt-4o' },
  anthropic: { textModel: 'claude-3-5-sonnet-latest', visionModel: 'claude-3-5-sonnet-latest' },
  custom: { textModel: 'gpt-4o-mini', visionModel: 'gpt-4o-mini' },
};

export async function readRawConfig() {
  await ensureDirs();
  let fileCfg = {};
  try {
    fileCfg = JSON.parse(await fs.readFile(CONFIG_FILE, 'utf8'));
  } catch {
    fileCfg = {};
  }

  const provider = ['gemini', 'openai', 'anthropic', 'custom'].includes(fileCfg.provider)
    ? fileCfg.provider
    : process.env.GEMINI_API_KEY
      ? 'gemini'
      : process.env.OPENAI_API_KEY
        ? 'openai'
        : process.env.ANTHROPIC_API_KEY
          ? 'anthropic'
          : 'gemini';

  const envKey =
    provider === 'gemini'
      ? process.env.GEMINI_API_KEY
      : provider === 'openai'
        ? process.env.OPENAI_API_KEY
        : provider === 'anthropic'
          ? process.env.ANTHROPIC_API_KEY
          : process.env.CUSTOM_AI_API_KEY || '';

  const defaults = DEFAULT_MODELS[provider] || DEFAULT_MODELS.gemini;
  return {
    provider,
    apiKey: (fileCfg.apiKey || envKey || '').trim(),
    textModel: (fileCfg.textModel || defaults.textModel).trim(),
    visionModel: (fileCfg.visionModel || defaults.visionModel).trim(),
    customBaseUrl: (fileCfg.customBaseUrl || '').trim(),
    source: fileCfg.apiKey ? 'file' : envKey ? 'env' : 'none',
  };
}

function maskKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

export async function getPublicConfig() {
  const cfg = await readRawConfig();
  return {
    configured: Boolean(cfg.apiKey),
    provider: cfg.provider,
    maskedKey: maskKey(cfg.apiKey),
    textModel: cfg.textModel,
    visionModel: cfg.visionModel,
    customBaseUrl: cfg.customBaseUrl,
    source: cfg.source,
  };
}

export async function saveConfig(patch = {}) {
  await ensureDirs();
  let existing = {};
  try {
    existing = JSON.parse(await fs.readFile(CONFIG_FILE, 'utf8'));
  } catch {
    existing = {};
  }

  const provider = ['gemini', 'openai', 'anthropic', 'custom'].includes(patch.provider)
    ? patch.provider
    : existing.provider || 'gemini';
  const defaults = DEFAULT_MODELS[provider] || DEFAULT_MODELS.gemini;

  const next = {
    provider,
    apiKey: patch.clearKey
      ? ''
      : typeof patch.apiKey === 'string' && patch.apiKey.trim()
        ? patch.apiKey.trim()
        : existing.apiKey || '',
    textModel: typeof patch.textModel === 'string' && patch.textModel.trim()
      ? patch.textModel.trim()
      : existing.provider === provider && existing.textModel
        ? existing.textModel
        : defaults.textModel,
    visionModel: typeof patch.visionModel === 'string' && patch.visionModel.trim()
      ? patch.visionModel.trim()
      : existing.provider === provider && existing.visionModel
        ? existing.visionModel
        : defaults.visionModel,
    customBaseUrl: typeof patch.customBaseUrl === 'string'
      ? patch.customBaseUrl.trim()
      : existing.customBaseUrl || '',
  };

  await fs.writeFile(CONFIG_FILE, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
  return getPublicConfig();
}

// ── Hausmeister & Troubles Persistence ──────────────────────────────────────

async function readHausmeisterRaw() {
  await fs.mkdir(HAUSMEISTER_DIR, { recursive: true });
  try {
    const raw = JSON.parse(await fs.readFile(HAUSMEISTER_FILE, 'utf8'));
    return {
      entries: Array.isArray(raw.entries) ? raw.entries : [],
      troubles: Array.isArray(raw.troubles) ? raw.troubles : [],
      showReplies: raw.showReplies !== false,
    };
  } catch {
    return { entries: [], troubles: [], showReplies: true };
  }
}

async function writeHausmeisterRaw(data) {
  await fs.mkdir(HAUSMEISTER_DIR, { recursive: true });
  const tmp = `${HAUSMEISTER_FILE}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmp, HAUSMEISTER_FILE);
  return data;
}

export async function getHausmeisterState() {
  return readHausmeisterRaw();
}

export async function addHausmeisterEntry({ screen = 'App', text = '', attachments = [] } = {}) {
  const cleanText = String(text || '').trim();
  const cleanAtts = (Array.isArray(attachments) ? attachments : [])
    .filter((a) => a && typeof a.dataUrl === 'string' && a.dataUrl.startsWith('data:'))
    .slice(0, 6)
    .map((a) => ({
      name: String(a.name || 'screenshot.png').slice(0, 80),
      mimeType: String(a.mimeType || 'image/png').slice(0, 40),
      dataUrl: a.dataUrl,
    }));
  if (!cleanText && cleanAtts.length === 0) {
    throw Object.assign(new Error('Notiz oder Screenshot erforderlich.'), { status: 400 });
  }
  const store = await readHausmeisterRaw();
  const nextId = store.entries.reduce((m, e) => Math.max(m, Number(e.id) || 0), 0) + 1;
  const entry = {
    id: nextId,
    created_at: Date.now(),
    screen: String(screen || 'App').trim() || 'App',
    text: cleanText || '(Screenshot angehängt)',
    attachments: cleanAtts,
  };
  store.entries.push(entry);
  await writeHausmeisterRaw(store);
  return { entry, state: store };
}

export async function updateHausmeisterEntry(id, text) {
  const numId = Number(id);
  const cleanText = String(text || '').trim();
  if (!cleanText) throw Object.assign(new Error('Text darf nicht leer sein.'), { status: 400 });
  const store = await readHausmeisterRaw();
  let updated = null;
  store.entries = store.entries.map((e) => {
    if (Number(e.id) === numId) {
      updated = { ...e, text: cleanText };
      return updated;
    }
    return e;
  });
  if (!updated) return null;
  await writeHausmeisterRaw(store);
  return { entry: updated, state: store };
}

export async function deleteHausmeisterEntry(id) {
  const numId = Number(id);
  const store = await readHausmeisterRaw();
  const before = store.entries.length;
  store.entries = store.entries.filter((e) => Number(e.id) !== numId);
  if (store.entries.length === before) return null;
  await writeHausmeisterRaw(store);
  return store;
}

export async function addTroubleEntry({ source = 'App', category = 'APP_ERROR', userMessage = '', assistantReply = '', reason = '' } = {}) {
  const store = await readHausmeisterRaw();
  const nextId = store.troubles.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0) + 1;
  const entry = {
    id: nextId,
    created_at: Date.now(),
    source: String(source || 'App').trim().slice(0, 60),
    category: String(category || 'APP_ERROR').trim().slice(0, 40),
    user_message: String(userMessage || '').trim().slice(0, 500),
    assistant_reply: String(assistantReply || '').trim().slice(0, 500),
    reason: String(reason || '').trim().slice(0, 260),
  };
  store.troubles.push(entry);
  if (store.troubles.length > 200) store.troubles = store.troubles.slice(-200);
  await writeHausmeisterRaw(store);
  return { entry, state: store };
}

export async function clearHausmeister({ clearNotes = false, clearScreenshots = false, clearTroubles = false } = {}) {
  const store = await readHausmeisterRaw();
  if (clearNotes) {
    store.entries = [];
  } else if (clearScreenshots) {
    store.entries = store.entries.map((e) => ({ ...e, attachments: [] }));
  }
  if (clearTroubles) {
    store.troubles = [];
  }
  await writeHausmeisterRaw(store);
  return store;
}

export async function setHausmeisterPrefs({ showReplies }) {
  const store = await readHausmeisterRaw();
  if (typeof showReplies === 'boolean') store.showReplies = showReplies;
  await writeHausmeisterRaw(store);
  return store;
}
