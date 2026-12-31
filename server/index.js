/**
 * MapBuilder Node.js HTTP server (zero external dependencies).
 * Serves static frontend (public/), shared ESM core (shared/), and REST API (/api/*).
 */

import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_VERSION } from '../shared/version.js';
import { analyzeStyleWithAI, extractMapFromImageWithAI, generateMapWithAI, testAIConnection } from './aiGateway.js';
import { extractOsmBbox } from './overpassProxy.js';
import {
  ROOT_DIR,
  addHausmeisterEntry,
  addTroubleEntry,
  clearHausmeister,
  deleteHausmeisterEntry,
  deleteProject,
  deleteStyle,
  getHausmeisterState,
  getProject,
  getPublicConfig,
  listProjects,
  listStyles,
  readRawConfig,
  saveConfig,
  saveProject,
  saveStyle,
  setHausmeisterPrefs,
  updateHausmeisterEntry,
} from './storage.js';

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const SHARED_DIR = path.join(ROOT_DIR, 'shared');
const MAX_BODY_BYTES = 18 * 1024 * 1024; // allow base64 image uploads

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      throw Object.assign(new Error('Anfrage zu groß (max. 18 MB).'), { status: 413 });
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('Ungültiges JSON im Request-Body.'), { status: 400 });
  }
}

async function serveStatic(res, baseDir, relPath) {
  const decoded = decodeURIComponent(relPath.split('?')[0]);
  const target = path.resolve(baseDir, `.${decoded.startsWith('/') ? decoded : `/${decoded}`}`);
  if (!target.startsWith(baseDir + path.sep) && target !== baseDir) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  let filePath = target;
  try {
    const stat = await fs.stat(filePath);
    if (stat.isDirectory()) filePath = path.join(filePath, 'index.html');
    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=60',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  const m = req.method;

  if (m === 'GET' && p === '/api/health') {
    const cfg = await getPublicConfig();
    return sendJson(res, 200, { ok: true, service: 'mapbuilder', version: APP_VERSION, aiConfigured: cfg.configured });
  }

  // Projects CRUD
  if (m === 'GET' && p === '/api/projects') {
    return sendJson(res, 200, { projects: await listProjects() });
  }
  if (m === 'POST' && p === '/api/projects') {
    const body = await readJsonBody(req);
    const saved = await saveProject(body.document || body);
    return sendJson(res, 201, { project: saved });
  }
  const projMatch = p.match(/^\/api\/projects\/([^/]+)$/);
  if (projMatch) {
    const id = decodeURIComponent(projMatch[1]);
    if (m === 'GET') {
      const proj = await getProject(id);
      if (!proj) return sendJson(res, 404, { error: 'Projekt nicht gefunden.' });
      return sendJson(res, 200, { project: proj });
    }
    if (m === 'DELETE') {
      const ok = await deleteProject(id);
      if (!ok) return sendJson(res, 404, { error: 'Projekt nicht gefunden.' });
      return sendJson(res, 200, { ok: true });
    }
  }

  // Styles CRUD
  if (m === 'GET' && p === '/api/styles') {
    return sendJson(res, 200, { styles: await listStyles() });
  }
  if (m === 'POST' && p === '/api/styles') {
    const body = await readJsonBody(req);
    const saved = await saveStyle(body.style || body);
    return sendJson(res, 201, { style: saved });
  }
  const styleMatch = p.match(/^\/api\/styles\/([^/]+)$/);
  if (styleMatch && m === 'DELETE') {
    const ok = await deleteStyle(decodeURIComponent(styleMatch[1]));
    if (!ok) return sendJson(res, 400, { error: 'Stil kann nicht gelöscht werden (nicht gefunden oder eingebaut).' });
    return sendJson(res, 200, { ok: true });
  }

  // AI Configuration (masked!)
  if (m === 'GET' && p === '/api/config') {
    return sendJson(res, 200, await getPublicConfig());
  }
  if (m === 'POST' && p === '/api/config') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await saveConfig(body));
  }
  if (m === 'POST' && p === '/api/ai/test') {
    const body = await readJsonBody(req);
    const saved = await readRawConfig();
    const cfg = body?.apiKey ? { ...saved, ...body } : saved;
    const result = await testAIConnection(cfg);
    return sendJson(res, 200, result);
  }

  // AI generation & Vision analysis
  if (m === 'POST' && p === '/api/ai/text-to-map') {
    const body = await readJsonBody(req);
    if (!body.prompt?.trim()) return sendJson(res, 400, { error: 'Prompt fehlt.' });
    const cfg = await readRawConfig();
    const document = await generateMapWithAI(body.prompt, cfg);
    return sendJson(res, 200, { document });
  }
  if (m === 'POST' && p === '/api/ai/image-to-map') {
    const body = await readJsonBody(req);
    if (!body.imageDataUrl) return sendJson(res, 400, { error: 'Bilddaten fehlen.' });
    const cfg = await readRawConfig();
    const document = await extractMapFromImageWithAI(body.imageDataUrl, body.mode || 'atlas_photo', cfg);
    return sendJson(res, 200, { document });
  }
  if (m === 'POST' && p === '/api/ai/analyze-style') {
    const body = await readJsonBody(req);
    if (!body.imageDataUrl) return sendJson(res, 400, { error: 'Referenzbild fehlt.' });
    const cfg = await readRawConfig();
    const result = await analyzeStyleWithAI(body.imageDataUrl, cfg);
    return sendJson(res, 200, result);
  }

  // OSM Overpass extractor
  if (m === 'POST' && p === '/api/osm/extract') {
    const body = await readJsonBody(req);
    const result = await extractOsmBbox(body);
    return sendJson(res, 200, result);
  }

  // Hausmeister & Troubles endpoints
  if (m === 'GET' && p === '/api/hausmeister') {
    return sendJson(res, 200, await getHausmeisterState());
  }
  if (m === 'POST' && p === '/api/hausmeister/entries') {
    const body = await readJsonBody(req);
    return sendJson(res, 201, await addHausmeisterEntry(body));
  }
  const hmMatch = p.match(/^\/api\/hausmeister\/entries\/(\d+)$/);
  if (hmMatch) {
    const id = Number(hmMatch[1]);
    if (m === 'PUT') {
      const body = await readJsonBody(req);
      const resData = await updateHausmeisterEntry(id, body.text);
      if (!resData) return sendJson(res, 404, { error: 'Notiz nicht gefunden.' });
      return sendJson(res, 200, resData);
    }
    if (m === 'DELETE') {
      const state = await deleteHausmeisterEntry(id);
      if (!state) return sendJson(res, 404, { error: 'Notiz nicht gefunden.' });
      return sendJson(res, 200, { ok: true, state });
    }
  }
  if (m === 'POST' && p === '/api/hausmeister/troubles') {
    const body = await readJsonBody(req);
    return sendJson(res, 201, await addTroubleEntry(body));
  }
  if (m === 'POST' && p === '/api/hausmeister/clear') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await clearHausmeister(body));
  }
  if (m === 'POST' && p === '/api/hausmeister/prefs') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, await setHausmeisterPrefs(body));
  }

  return sendJson(res, 404, { error: `Unbekannter API-Endpunkt: ${p}` });
}

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url);
        return;
      }
      if (url.pathname.startsWith('/shared/')) {
        await serveStatic(res, SHARED_DIR, url.pathname.slice('/shared'.length));
        return;
      }
      if (url.pathname === '/assets/icon.svg') {
        await serveStatic(res, path.join(ROOT_DIR, 'assets'), '/icon.svg');
        return;
      }
      const target = url.pathname === '/' ? '/index.html' : url.pathname;
      await serveStatic(res, PUBLIC_DIR, target);
    } catch (err) {
      const status = err?.status || 500;
      console.error(`[MapBuilder API Error ${status}]`, err?.message || err);
      sendJson(res, status, { error: err?.message || 'Interner Serverfehler' });
    }
  });
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const port = Number(process.env.PORT) || 4173;
  const server = createServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`MapBuilder Studio läuft unter http://127.0.0.1:${port}`);
  });
}
