/**
 * MapBuilder Studio main entry point.
 * Coordinates Canvas Stage, Panels, Modals, Drag-and-Drop, Shortcuts & Exports.
 */

import { exportMapToGeoJson } from '/shared/exporters/geojsonExporter.js';
import { exportMapToSvg } from '/shared/exporters/svgExporter.js';
import { generateMapFromPrompt } from '/shared/generators/textToMap.js';
import { importGeoJsonToMapDocument } from '/shared/importers/geojsonImporter.js';
import { vectorizeImageData } from '/shared/importers/imageVectorizer.js';
import { analyzeStyleFromImageData } from '/shared/importers/styleAnalyzer.js';
import { importSvgToMapDocument } from '/shared/importers/svgImporter.js';
import { getDemoMap } from '/shared/presets/demoMaps.js';
import { DEFAULT_FILTERS, FILTER_PRESETS } from '/shared/renderer/filterEngine.js';
import { BUILTIN_STYLES, normalizeStyleSpec } from '/shared/schema/styleSpec.js';
import { makeId, normalizeMapDocument } from '/shared/schema/mapDocument.js';
import { APP_VERSION } from '/shared/version.js';
import { api } from './api.js';
import { MapStage } from './canvas/mapStage.js';
import { renderLeftPanel, renderRightPanel } from './components/panels.js';
import { WORLD_PRESETS, mountWorldMapPicker } from './components/worldMapPicker.js';
import { icon } from './icons.js';
import { confirmDialog } from './modals/confirm.js';
import { openHausmeisterModal, recordTrouble } from './modals/hausmeisterModal.js';
import { handleBackModal, hasOpenModal } from './modals/modalA11y.js';
import { openSettingsModal } from './modals/settingsModal.js';
import {
  WORKSTATE_KEY,
  findFeatureById,
  markStyleOverride,
  pushHistory,
  redo,
  replaceDocument,
  restoreWorkstate,
  serializeWorkstate,
  setActiveStyle,
  state,
  subscribe,
  undo,
} from './state.js';

const leftPanel = document.getElementById('left-panel');
const rightPanel = document.getElementById('right-panel');
const titleInput = document.getElementById('project-title-input');
const workspaceEl = document.querySelector('.workspace');
const toggleLeftBtn = document.getElementById('btn-toggle-left');
const toggleRightBtn = document.getElementById('btn-toggle-inspector');
const mobileScrim = document.getElementById('mobile-scrim');
const mobileMQ = window.matchMedia('(max-width: 960px)');

// ---------- Toast & trouble logging ----------

function showToast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3400);
  if (type === 'error') {
    recordTrouble({
      source: currentScreenLabel(),
      category: 'APP_ERROR',
      userMessage: `Phase=${state.phase} Tool=${state.activeTool}`,
      assistantReply: '',
      reason: String(msg || 'Unbekannter Fehler'),
    });
  }
}

function currentScreenLabel() {
  const phaseNames = { input: 'Eingabe', edit: 'Bearbeiten', style: 'Stile & Labor', filter: 'Filter', export: 'Export' };
  const base = phaseNames[state.phase] || state.phase;
  if (state.phase === 'input') return `${base} · ${state.inputTab}`;
  if (state.phase === 'edit') return `${base} · ${state.activeTool}`;
  if (state.phase === 'style') return `${base} · ${state.activeStyle.shortName || state.activeStyle.name}`;
  return base;
}

// ---------- Local autosave (workstate) ----------

const AUTOSAVE_DEBOUNCE_MS = 350;
let autosaveEnabled = false;
let autosaveTimer = null;
let autosaveWarned = false;

function saveWorkstateNow() {
  if (!autosaveEnabled) return;
  if (autosaveTimer) {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
  }
  try {
    localStorage.setItem(WORKSTATE_KEY, JSON.stringify(serializeWorkstate()));
    autosaveWarned = false;
  } catch {
    if (!autosaveWarned) {
      autosaveWarned = true;
      showToast('Autosave fehlgeschlagen: lokaler Speicher voll.', 'error');
    }
  }
}

function scheduleAutosave() {
  if (!autosaveEnabled) return;
  if (autosaveTimer) clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    autosaveTimer = null;
    saveWorkstateNow();
  }, AUTOSAVE_DEBOUNCE_MS);
}

document.addEventListener('input', scheduleAutosave, true);
document.addEventListener('change', scheduleAutosave, true);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveWorkstateNow();
});
window.addEventListener('pagehide', saveWorkstateNow);

// ---------- Status line ----------

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function setPressed(id, active) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.toggle('active', active);
  el.setAttribute('aria-pressed', String(Boolean(active)));
}

function updateStatus() {
  setText('status-counts', `${state.doc.polygons.length} P · ${state.doc.polylines.length} L · ${state.doc.points.length} Pt`);
  setText('status-style', state.activeStyle.shortName || state.activeStyle.name);
  setText('status-render', `${state.lastRenderMs} ms`);

  const undoBtn = document.getElementById('btn-undo');
  if (undoBtn) undoBtn.disabled = state.history.length === 0;
  const redoBtn = document.getElementById('btn-redo');
  if (redoBtn) redoBtn.disabled = state.future.length === 0;

  const xrayBtn = document.getElementById('btn-xray');
  if (xrayBtn) {
    xrayBtn.classList.toggle('active', state.showVectorOverlay);
    xrayBtn.setAttribute('aria-pressed', String(state.showVectorOverlay));
  }
  setPressed('btn-grid-toggle', state.showGrid);
  setPressed('btn-compare-toggle', state.compareActive);

  if (titleInput && document.activeElement !== titleInput) {
    titleInput.value = state.doc.title || 'Unbenannt';
  }

  const dot = document.getElementById('ai-status-dot');
  const lbl = document.getElementById('ai-status-label');
  if (dot) dot.className = `status-dot ${state.config.configured ? 'online' : 'offline'}`;
  if (lbl) lbl.textContent = state.config.configured ? `KI: ${state.config.provider}` : 'API & KI';

  scheduleAutosave();
}

function setHint(text) {
  setText('status-hint', text);
}

// ---------- Settings helper (pending AI action) ----------

let pendingAiAction = null;

function openSettings(action = null) {
  pendingAiAction = action;
  openSettingsModal(document.getElementById('settings-modal'), state, {
    onSaved: () => updateStatus(),
    onToast: showToast,
    onClosed: (saved) => {
      const act = pendingAiAction;
      pendingAiAction = null;
      if (saved && typeof act === 'function') act();
    },
  });
}

// ---------- Canvas stage ----------

const stage = new MapStage({
  stageEl: document.getElementById('stage'),
  viewportEl: document.getElementById('stage-viewport'),
  mapCanvas: document.getElementById('map-canvas'),
  overlayCanvas: document.getElementById('overlay-canvas'),
  onStatus: updateStatus,
  onCoords: (x, y) => setText('status-coords', `X: ${x} · Y: ${y}`),
  onToast: showToast,
});

// ---------- Mobile drawers ----------

let mobileDrawer = null; // 'left' | 'right' | null

function isMobileViewport() {
  return mobileMQ.matches;
}

function syncTopbarButtons() {
  const mobile = isMobileViewport();
  const leftOpen = mobile && mobileDrawer === 'left';
  const rightOpen = mobile && mobileDrawer === 'right';
  if (toggleLeftBtn) {
    toggleLeftBtn.classList.toggle('active', leftOpen);
    toggleLeftBtn.setAttribute('aria-expanded', String(leftOpen));
  }
  if (toggleRightBtn) {
    const active = mobile ? rightOpen : state.inspectorOpen;
    toggleRightBtn.classList.toggle('active', active);
    toggleRightBtn.setAttribute('aria-expanded', String(active));
  }
}

function syncPanelInteractivity() {
  const mobile = isMobileViewport();
  const leftOpen = mobile && mobileDrawer === 'left';
  const rightOpen = mobile && mobileDrawer === 'right';

  if (mobile && !leftOpen) leftPanel.setAttribute('inert', '');
  else leftPanel.removeAttribute('inert');
  if (mobile && !rightOpen) rightPanel.setAttribute('inert', '');
  else rightPanel.removeAttribute('inert');

  if (mobile) {
    leftPanel.setAttribute('aria-hidden', String(!leftOpen));
    rightPanel.setAttribute('aria-hidden', String(!rightOpen));
  } else {
    leftPanel.removeAttribute('aria-hidden');
    rightPanel.removeAttribute('aria-hidden');
  }

  if (mobileScrim) mobileScrim.setAttribute('aria-hidden', String(!(leftOpen || rightOpen)));

  syncTopbarButtons();
}

function setMobileDrawer(side) {
  if (side && !isMobileViewport()) return;
  mobileDrawer = side || null;
  const mobile = isMobileViewport();
  workspaceEl.classList.toggle('mobile-left-open', mobile && mobileDrawer === 'left');
  workspaceEl.classList.toggle('mobile-right-open', mobile && mobileDrawer === 'right');
  syncPanelInteractivity();
}

mobileMQ.addEventListener?.('change', () => {
  if (!isMobileViewport()) mobileDrawer = null;
  if (isMobileViewport()) {
    workspaceEl.classList.remove('inspector-hidden');
  } else {
    workspaceEl.classList.remove('mobile-left-open', 'mobile-right-open');
    workspaceEl.classList.toggle('inspector-hidden', !state.inspectorOpen);
  }
  setMobileDrawer(null);
  setTimeout(() => stage.fitToViewport(), 40);
});

if (toggleLeftBtn) {
  toggleLeftBtn.onclick = () => setMobileDrawer(mobileDrawer === 'left' ? null : 'left');
}
if (mobileScrim) {
  mobileScrim.onclick = () => setMobileDrawer(null);
}

// ---------- Panel rendering ----------

function refreshPanels() {
  document.querySelectorAll('.phase-tab').forEach((btn) => {
    const active = btn.dataset.phase === state.phase;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-current', active ? 'step' : 'false');
  });
  renderLeftPanel(leftPanel, state);
  renderRightPanel(rightPanel, state);
  bindLeftPanelHandlers();
  bindRightPanelHandlers();
  syncPanelInteractivity();
  updateStatus();
}

// ---------- Helpers ----------

function loadImageFileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
    reader.readAsDataURL(file);
  });
}

function dataUrlToImageData(dataUrl, maxW = 560) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxW / img.width);
      const w = Math.max(16, Math.round(img.width * scale));
      const h = Math.max(16, Math.round(img.height * scale));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const id = ctx.getImageData(0, 0, w, h);
      resolve({ data: id.data, width: w, height: h });
    };
    img.onerror = () => reject(new Error('Bild konnte nicht dekodiert werden.'));
    img.src = dataUrl;
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = String(reader.result || '');
      const comma = str.indexOf(',');
      resolve(comma >= 0 ? str.slice(comma + 1) : str);
    };
    reader.onerror = () => reject(new Error('Export-Daten konnten nicht kodiert werden.'));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl) {
  const str = String(dataUrl || '');
  const comma = str.indexOf(',');
  const meta = comma >= 0 ? str.slice(0, comma) : 'data:application/octet-stream;base64';
  const mime = /data:([^;]+)/.exec(meta)?.[1] || 'application/octet-stream';
  const b64 = comma >= 0 ? str.slice(comma + 1) : '';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function downloadBlob(blob, filename, label = 'Datei') {
  if (window.AndroidBridge?.saveExport) {
    try {
      const b64 = await blobToBase64(blob);
      const saved = window.AndroidBridge.saveExport(filename, blob.type || 'application/octet-stream', b64);
      if (saved && String(saved).startsWith('Geteilt')) {
        showToast(String(saved), 'success');
      } else {
        showToast(`Gespeichert: ${saved || filename}`, 'success');
      }
      return { ok: true, label };
    } catch (err) {
      showToast(`Speicherfehler: ${err.message}`, 'error');
      return { ok: false, label };
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`${label} exportiert!`, 'success');
  return { ok: true, label };
}

async function runExport(btn, fn) {
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  try {
    await fn();
  } catch (err) {
    showToast(`Export fehlgeschlagen: ${err.message}`, 'error');
  } finally {
    btn.disabled = false;
  }
}

function slugTitle() {
  return (state.doc.title || 'mapbuilder').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'karte';
}

// ---------- History gating for continuous inputs ----------

const historyGate = new WeakMap();

function pushHistoryOnce(el) {
  if (!el) {
    pushHistory();
    return;
  }
  if (historyGate.get(el)) return;
  historyGate.set(el, true);
  pushHistory();
}

function trackHistory(el) {
  if (!el) return;
  const reset = () => historyGate.delete(el);
  el.addEventListener('focus', reset);
  el.addEventListener('pointerdown', reset);
  el.addEventListener('change', reset);
}

// ---------- Left panel handlers ----------

function bindLeftPanelHandlers() {
  leftPanel.querySelectorAll('[data-close-drawer]').forEach((btn) => {
    btn.onclick = () => setMobileDrawer(null);
  });

  // Input sub-tabs
  leftPanel.querySelectorAll('[data-input-tab]').forEach((btn) => {
    btn.onclick = () => {
      state.inputTab = btn.dataset.inputTab;
      refreshPanels();
    };
  });

  // Text-to-Map
  const promptInput = leftPanel.querySelector('#prompt-input');
  if (promptInput) promptInput.oninput = () => { state.textPrompt = promptInput.value; };
  leftPanel.querySelectorAll('[data-prompt-chip]').forEach((ch) => {
    ch.onclick = () => {
      state.textPrompt = ch.dataset.promptChip;
      if (promptInput) promptInput.value = state.textPrompt;
    };
  });
  const seedInput = leftPanel.querySelector('#text-seed-input');
  if (seedInput) seedInput.onchange = () => { state.textSeed = Number(seedInput.value) || 4201; };
  const detailInput = leftPanel.querySelector('#text-detail-input');
  if (detailInput) {
    detailInput.oninput = () => {
      state.textDetail = Number(detailInput.value) || 0.8;
      const val = leftPanel.querySelector('#text-detail-val');
      if (val) val.textContent = `${Math.round(state.textDetail * 100)}%`;
    };
  }

  const genLocalBtn = leftPanel.querySelector('#btn-gen-local');
  if (genLocalBtn) {
    genLocalBtn.onclick = () => {
      const prompt = (state.textPrompt || '').trim() || 'Ein Kontinent mit Bergen, Wäldern und Flüssen';
      const doc = generateMapFromPrompt(prompt, { seed: state.textSeed, detail: state.textDetail, styleId: state.activeStyle.id });
      replaceDocument(doc);
      stage.fitToViewport();
      setHint(`Karte "${doc.title}" lokal aus Text generiert.`);
      showToast(`"${doc.title}" generiert!`, 'success');
    };
  }

  const runAiTextToMap = async () => {
    if (!state.config.configured) {
      openSettings(runAiTextToMap);
      return;
    }
    const btn = leftPanel.querySelector('#btn-gen-ai');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `${icon('compass', { size: 16 })}<span>Generiere mit KI…</span>`;
    }
    try {
      const res = await api.aiTextToMap(state.textPrompt);
      const doc = normalizeMapDocument({ ...res.document, styleId: state.activeStyle.id });
      replaceDocument(doc);
      stage.fitToViewport();
      showToast('KI-Karte erstellt!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      refreshPanels();
    }
  };
  const genAiBtn = leftPanel.querySelector('#btn-gen-ai');
  if (genAiBtn) genAiBtn.onclick = () => { runAiTextToMap(); };

  // Image Input
  const imgFileInput = leftPanel.querySelector('#image-file-input');
  if (imgFileInput) {
    imgFileInput.onchange = async () => {
      const file = imgFileInput.files?.[0];
      if (!file) return;
      try {
        state.imageInput.dataUrl = await loadImageFileToDataUrl(file);
        state.imageInput.name = file.name;
        state.imageInput.stats = null;
        refreshPanels();
        showToast(`Bild "${file.name}" bereit zur Vektorisierung.`, 'info');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }
  const bindDropZone = (zoneEl, onFile) => {
    if (!zoneEl) return;
    zoneEl.ondragover = (e) => { e.preventDefault(); zoneEl.classList.add('drag'); };
    zoneEl.ondragleave = () => zoneEl.classList.remove('drag');
    zoneEl.ondrop = async (e) => {
      e.preventDefault();
      zoneEl.classList.remove('drag');
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith('image/')) await onFile(file);
    };
  };
  bindDropZone(leftPanel.querySelector('#image-upload-zone'), async (file) => {
    try {
      state.imageInput.dataUrl = await loadImageFileToDataUrl(file);
      state.imageInput.name = file.name;
      state.imageInput.stats = null;
      refreshPanels();
      showToast(`Bild "${file.name}" bereit zur Vektorisierung.`, 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
  const imgMode = leftPanel.querySelector('#image-mode-select');
  if (imgMode) imgMode.onchange = () => { state.imageInput.mode = imgMode.value; };
  const imgSens = leftPanel.querySelector('#image-sens-input');
  if (imgSens) {
    imgSens.oninput = () => {
      state.imageInput.sensitivity = Number(imgSens.value);
      const valSpan = imgSens.parentElement.querySelector('.val');
      if (valSpan) valSpan.textContent = `${Math.round(state.imageInput.sensitivity * 100)}%`;
    };
  }
  const imgSmooth = leftPanel.querySelector('#image-smooth-input');
  if (imgSmooth) {
    imgSmooth.oninput = () => {
      state.imageInput.smoothing = Number(imgSmooth.value);
      const valSpan = imgSmooth.parentElement.querySelector('.val');
      if (valSpan) valSpan.textContent = String(state.imageInput.smoothing);
    };
  }

  const vecLocalBtn = leftPanel.querySelector('#btn-vectorize-local');
  if (vecLocalBtn) {
    vecLocalBtn.onclick = async () => {
      if (!state.imageInput.dataUrl) return;
      vecLocalBtn.disabled = true;
      vecLocalBtn.textContent = 'Vektorisiere...';
      try {
        const imgData = await dataUrlToImageData(state.imageInput.dataUrl, 480);
        const result = vectorizeImageData(imgData.data, imgData.width, imgData.height, {
          mode: state.imageInput.mode,
          sensitivity: state.imageInput.sensitivity,
          smoothing: state.imageInput.smoothing,
          title: state.imageInput.name.replace(/\.[^.]+$/, '') || 'Bildkarte',
          styleId: state.activeStyle.id,
        });
        state.imageInput.stats = result.stats;
        replaceDocument(result.document);
        stage.fitToViewport();
        setHint(`Bild vektorisiert: ${result.stats.polygons} Flächen, ${result.stats.polylines} Linien.`);
        showToast('Bild erfolgreich vektorisiert!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        refreshPanels();
      }
    };
  }

  const runAiImageToMap = async () => {
    if (!state.config.configured) {
      openSettings(runAiImageToMap);
      return;
    }
    if (!state.imageInput.dataUrl) {
      showToast('Bitte zuerst ein Bild auswählen.', 'info');
      return;
    }
    const btn = leftPanel.querySelector('#btn-vectorize-ai');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `${icon('scan', { size: 16 })}<span>KI analysiert Bild…</span>`;
    }
    try {
      const res = await api.aiImageToMap(state.imageInput.dataUrl, state.imageInput.mode);
      const doc = normalizeMapDocument({ ...res.document, styleId: state.activeStyle.id });
      replaceDocument(doc);
      stage.fitToViewport();
      showToast('KI-Vektorisierung abgeschlossen!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      refreshPanels();
    }
  };
  const vecAiBtn = leftPanel.querySelector('#btn-vectorize-ai');
  if (vecAiBtn) vecAiBtn.onclick = () => { runAiImageToMap(); };

  // Vector import (SVG / GeoJSON)
  const vecFileInput = leftPanel.querySelector('#vector-file-input');
  const vecPaste = leftPanel.querySelector('#vector-paste-input');
  const importVectorString = (raw, fileName = 'Vektor-Import') => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) throw new Error('Bitte SVG- oder GeoJSON-Text einfügen.');
    let doc;
    if (trimmed.startsWith('<')) {
      doc = importSvgToMapDocument(trimmed, { title: fileName.replace(/\.[^.]+$/, ''), styleId: state.activeStyle.id });
    } else {
      doc = importGeoJsonToMapDocument(trimmed, { title: fileName.replace(/\.[^.]+$/, ''), styleId: state.activeStyle.id });
    }
    replaceDocument(doc);
    stage.fitToViewport();
    showToast(`Importiert: ${doc.polygons.length} Flächen, ${doc.polylines.length} Linien.`, 'success');
  };
  if (vecFileInput) {
    vecFileInput.onchange = async () => {
      const file = vecFileInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        importVectorString(text, file.name);
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }
  const vecImportBtn = leftPanel.querySelector('#btn-import-vector');
  if (vecImportBtn) {
    vecImportBtn.onclick = () => {
      try {
        importVectorString(vecPaste?.value || '');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }

  // World Map Picker
  const worldCanvas = leftPanel.querySelector('#world-picker-canvas');
  if (worldCanvas) {
    mountWorldMapPicker(worldCanvas, state.worldPicker, (bbox) => {
      const el = leftPanel.querySelector('#world-bbox-readout');
      if (el) el.textContent = `${bbox.south.toFixed(1)}°..${bbox.north.toFixed(1)}° N · ${bbox.west.toFixed(1)}°..${bbox.east.toFixed(1)}° E`;
    });
  }
  leftPanel.querySelectorAll('[data-world-preset]').forEach((btn) => {
    btn.onclick = () => {
      const wp = WORLD_PRESETS.find((x) => x.id === btn.dataset.worldPreset);
      if (!wp) return;
      state.worldPicker.bbox = { south: wp.south, west: wp.west, north: wp.north, east: wp.east };
      state.worldPicker.name = wp.name;
      refreshPanels();
    };
  });
  const osmBtn = leftPanel.querySelector('#btn-extract-osm');
  if (osmBtn) {
    osmBtn.onclick = async () => {
      osmBtn.disabled = true;
      osmBtn.textContent = 'Lade Kartendaten...';
      try {
        const res = await api.extractOsm({ ...state.worldPicker.bbox, title: state.worldPicker.name });
        let nextDoc = res.document;
        let notice = res.notice;
        if (!nextDoc && res.elements) {
          nextDoc = importGeoJsonToMapDocument(res, { title: state.worldPicker.name, styleId: state.activeStyle.id });
          notice = `${res.elements.length} echte OSM-Elemente geladen.`;
        } else if (!nextDoc) {
          const b = state.worldPicker.bbox;
          const cLat = (b.south + b.north) * 0.5;
          const cLon = (b.west + b.east) * 0.5;
          const seed = Math.abs(Math.round(cLat * 1000 + cLon * 313));
          const prompt = cLat > 55
            ? 'Fjordküste mit Schnee, Nadelwäldern, Seen und Häfen'
            : (cLat > 44 && cLat < 49 && cLon > 5 && cLon < 17)
              ? 'Hochgebirge im Zentrum mit Flüssen, Seen, Wäldern, Burgen und Städten'
              : 'Küste mit Gebirge, Wäldern, Flüssen, Städten und Burgen';
          nextDoc = generateMapFromPrompt(prompt, { seed, detail: 0.8, styleId: state.activeStyle.id });
          nextDoc.title = state.worldPicker.name || `Region ${cLat.toFixed(1)}° / ${cLon.toFixed(1)}°`;
          nextDoc.ornaments.cartouche.title = nextDoc.title;
          notice = res.notice || 'Deterministische Regionalkarte erstellt.';
        }
        replaceDocument({ ...nextDoc, styleId: state.activeStyle.id });
        stage.fitToViewport();
        showToast(notice, res.source === 'overpass' ? 'success' : 'info');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        refreshPanels();
      }
    };
  }

  // Presets
  leftPanel.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.onclick = () => {
      const doc = getDemoMap(btn.dataset.preset);
      replaceDocument(doc);
      stage.fitToViewport();
      showToast(`Vorlage "${doc.title}" geladen.`, 'success');
    };
  });

  // Edit tools
  leftPanel.querySelectorAll('[data-tool]').forEach((btn) => {
    btn.onclick = () => {
      state.activeTool = btn.dataset.tool;
      const label = btn.querySelector('.lbl')?.textContent || btn.textContent.trim();
      setHint(`Werkzeug aktiv: ${label} — Klicke oder ziehe auf der Karte.`);
      refreshPanels();
      stage.renderOverlay();
    };
  });
  const optBrush = leftPanel.querySelector('#opt-brush-size');
  if (optBrush) {
    trackHistory(optBrush);
    optBrush.oninput = () => {
      pushHistoryOnce(optBrush);
      state.toolOptions.brushSize = Number(optBrush.value);
      const valSpan = optBrush.parentElement.querySelector('.val');
      if (valSpan) valSpan.textContent = `${state.toolOptions.brushSize}px`;
    };
  }
  const optFor = leftPanel.querySelector('#opt-forest-subtype');
  if (optFor) {
    trackHistory(optFor);
    optFor.onchange = () => {
      pushHistoryOnce(optFor);
      state.toolOptions.forestSubtype = optFor.value;
    };
  }
  const optLbl = leftPanel.querySelector('#opt-label-text');
  if (optLbl) {
    trackHistory(optLbl);
    optLbl.oninput = () => {
      pushHistoryOnce(optLbl);
      state.toolOptions.labelText = optLbl.value;
    };
  }

  // Styles
  leftPanel.querySelectorAll('[data-style-id]').forEach((card) => {
    card.onclick = () => {
      const spec = state.styles.find((s) => s.id === card.dataset.styleId);
      if (spec) {
        setActiveStyle(spec);
        showToast(`Stil "${spec.shortName || spec.name}" aktiviert.`, 'info');
      }
    };
  });
  leftPanel.querySelectorAll('[data-delete-style]').forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const id = btn.dataset.deleteStyle;
      const style = state.styles.find((s) => s.id === id);
      const ok = await confirmDialog({
        title: 'Stil löschen?',
        message: `Der benutzerdefinierte Stil „${style?.shortName || style?.name || id}“ wird dauerhaft aus der Bibliothek entfernt.`,
        confirmLabel: 'Stil löschen',
        cancelLabel: 'Behalten',
        danger: true,
      });
      if (!ok) return;
      try {
        await api.deleteStyle(id);
        state.styles = state.styles.filter((s) => s.id !== id);
        if (state.activeStyle.id === id && state.styles[0]) {
          setActiveStyle(state.styles[0]);
        }
        showToast('Benutzerdefinierter Stil gelöscht.', 'info');
        refreshPanels();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });
  leftPanel.querySelectorAll('[data-style-color]').forEach((inp) => {
    trackHistory(inp);
    inp.oninput = () => {
      pushHistoryOnce(inp);
      state.activeStyle.palette[inp.dataset.styleColor] = inp.value;
      markStyleOverride();
      stage.renderFull();
    };
  });
  leftPanel.querySelectorAll('[data-style-num]').forEach((inp) => {
    trackHistory(inp);
    inp.oninput = () => {
      pushHistoryOnce(inp);
      const [sec, key] = inp.dataset.styleNum.split('.');
      state.activeStyle[sec] = state.activeStyle[sec] || {};
      const num = Number(inp.value);
      state.activeStyle[sec][key] = num;
      const valSpan = inp.parentElement.querySelector('.val');
      if (valSpan) valSpan.textContent = key === 'rippleCount' ? String(num) : `${Math.round(num * 100)}%`;
      markStyleOverride();
      stage.renderFull();
    };
  });
  const cartTitle = leftPanel.querySelector('#cartouche-title-input');
  if (cartTitle) {
    trackHistory(cartTitle);
    cartTitle.oninput = () => {
      pushHistoryOnce(cartTitle);
      state.doc.ornaments.cartouche.title = cartTitle.value;
      state.doc.title = cartTitle.value;
      if (titleInput) titleInput.value = cartTitle.value;
      stage.renderFull();
    };
  }
  const cartSub = leftPanel.querySelector('#cartouche-subtitle-input');
  if (cartSub) {
    trackHistory(cartSub);
    cartSub.oninput = () => {
      pushHistoryOnce(cartSub);
      state.doc.ornaments.cartouche.subtitle = cartSub.value;
      stage.renderFull();
    };
  }
  const ornBorder = leftPanel.querySelector('#orn-border-toggle');
  if (ornBorder) {
    ornBorder.onchange = () => {
      pushHistory();
      state.doc.ornaments.border = ornBorder.checked;
      stage.renderFull();
    };
  }
  const ornCmp = leftPanel.querySelector('#orn-compass-toggle');
  if (ornCmp) {
    ornCmp.onchange = () => {
      pushHistory();
      state.doc.ornaments.compass.visible = ornCmp.checked;
      stage.renderFull();
    };
  }

  // Style Lab
  const refInput = leftPanel.querySelector('#style-ref-input');
  const loadStyleRef = async (file) => {
    try {
      state.styleLab.dataUrl = await loadImageFileToDataUrl(file);
      state.styleLab.name = file.name;
      state.styleLab.analyzedStyle = null;
      refreshPanels();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };
  if (refInput) {
    refInput.onchange = async () => {
      const file = refInput.files?.[0];
      if (file) await loadStyleRef(file);
    };
  }
  bindDropZone(leftPanel.querySelector('#style-upload-zone'), loadStyleRef);
  const anLocal = leftPanel.querySelector('#btn-analyze-local');
  if (anLocal) {
    anLocal.onclick = async () => {
      if (!state.styleLab.dataUrl) return;
      try {
        const img = await dataUrlToImageData(state.styleLab.dataUrl, 360);
        const res = analyzeStyleFromImageData(img.data, img.width, img.height, { name: state.styleLab.name });
        state.styleLab.analyzedStyle = normalizeStyleSpec(res.style, res.style?.id);
        state.styleLab.metrics = res.metrics;
        setActiveStyle(state.styleLab.analyzedStyle);
        showToast(`Stil "${state.styleLab.analyzedStyle.shortName}" lokal gelernt & angewandt!`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }
  const runAiAnalyzeStyle = async () => {
    if (!state.config.configured) {
      openSettings(runAiAnalyzeStyle);
      return;
    }
    if (!state.styleLab.dataUrl) {
      showToast('Bitte zuerst eine Referenzkarte auswählen.', 'info');
      return;
    }
    const btn = leftPanel.querySelector('#btn-analyze-ai');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `${icon('scan', { size: 16 })}<span>KI analysiert Stil…</span>`;
    }
    try {
      const res = await api.aiAnalyzeStyle(state.styleLab.dataUrl);
      const style = normalizeStyleSpec(res.style, res.style?.id);
      state.styleLab.analyzedStyle = style;
      setActiveStyle(style);
      showToast(`KI-Stil "${style.shortName}" erstellt!`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      refreshPanels();
    }
  };
  const anAi = leftPanel.querySelector('#btn-analyze-ai');
  if (anAi) anAi.onclick = () => { runAiAnalyzeStyle(); };
  const applyLearned = leftPanel.querySelector('#btn-apply-learned');
  if (applyLearned) {
    applyLearned.onclick = () => {
      if (state.styleLab.analyzedStyle) setActiveStyle(state.styleLab.analyzedStyle);
    };
  }
  const saveLearned = leftPanel.querySelector('#btn-save-learned');
  if (saveLearned) {
    saveLearned.onclick = async () => {
      if (!state.styleLab.analyzedStyle) return;
      try {
        const res = await api.saveStyle(state.styleLab.analyzedStyle);
        const idx = state.styles.findIndex((s) => s.id === res.style.id);
        if (idx >= 0) state.styles[idx] = res.style;
        else state.styles.push(res.style);
        showToast('Stil in Bibliothek gespeichert!', 'success');
        refreshPanels();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }

  // Filters
  leftPanel.querySelectorAll('[data-filter-preset]').forEach((btn) => {
    btn.onclick = () => {
      const fp = FILTER_PRESETS.find((x) => x.id === btn.dataset.filterPreset);
      if (!fp) return;
      pushHistory();
      state.filterPresetId = fp.id;
      state.filters = { ...DEFAULT_FILTERS, ...fp.values };
      state.doc.filters = { ...state.filters };
      stage.applyFiltersOnly();
      refreshPanels();
    };
  });
  leftPanel.querySelectorAll('[data-filter-key]').forEach((inp) => {
    trackHistory(inp);
    inp.oninput = () => {
      pushHistoryOnce(inp);
      const k = inp.dataset.filterKey;
      const v = Number(inp.value);
      state.filters[k] = v;
      state.doc.filters[k] = v;
      state.filterPresetId = 'custom';
      const valSpan = inp.parentElement.querySelector('.val');
      if (valSpan) valSpan.textContent = v.toFixed(2);
      stage.applyFiltersOnly();
    };
  });
  const resetFlt = leftPanel.querySelector('#btn-reset-filters');
  if (resetFlt) {
    resetFlt.onclick = () => {
      pushHistory();
      state.filterPresetId = 'original';
      state.filters = { ...FILTER_PRESETS[0].values };
      state.doc.filters = { ...state.filters };
      stage.applyFiltersOnly();
      refreshPanels();
    };
  }
  const cmpCheck = leftPanel.querySelector('#filter-compare-checkbox');
  if (cmpCheck) {
    cmpCheck.onchange = () => {
      state.compareActive = cmpCheck.checked;
      stage.applyFiltersOnly();
      updateStatus();
    };
  }

  // Export
  leftPanel.querySelectorAll('[data-aspect]').forEach((btn) => {
    btn.onclick = () => {
      const [nw, nh] = btn.dataset.aspect.split('x').map(Number);
      if (!nw || !nh || (nw === state.doc.width && nh === state.doc.height)) return;
      pushHistory();
      const sx = nw / state.doc.width;
      const sy = nh / state.doc.height;
      state.doc.width = nw;
      state.doc.height = nh;
      for (const poly of state.doc.polygons) {
        poly.points = poly.points.map(([x, y]) => [Math.round(x * sx * 10) / 10, Math.round(y * sy * 10) / 10]);
      }
      for (const line of state.doc.polylines) {
        line.points = line.points.map(([x, y]) => [Math.round(x * sx * 10) / 10, Math.round(y * sy * 10) / 10]);
      }
      for (const pt of state.doc.points) {
        pt.x = Math.round(pt.x * sx * 10) / 10;
        pt.y = Math.round(pt.y * sy * 10) / 10;
      }
      for (const lb of state.doc.labels) {
        lb.x = Math.round(lb.x * sx * 10) / 10;
        lb.y = Math.round(lb.y * sy * 10) / 10;
        if (lb.path) lb.path = lb.path.map(([x, y]) => [Math.round(x * sx * 10) / 10, Math.round(y * sy * 10) / 10]);
      }
      if (state.doc.ornaments?.cartouche) {
        state.doc.ornaments.cartouche.x = Math.round(state.doc.ornaments.cartouche.x * sx);
        state.doc.ornaments.cartouche.y = Math.round(state.doc.ornaments.cartouche.y * sy);
      }
      if (state.doc.ornaments?.compass) {
        state.doc.ornaments.compass.x = Math.round(state.doc.ornaments.compass.x * sx);
        state.doc.ornaments.compass.y = Math.round(state.doc.ornaments.compass.y * sy);
      }
      if (state.doc.ornaments?.scaleBar) {
        state.doc.ornaments.scaleBar.x = Math.round(state.doc.ornaments.scaleBar.x * sx);
        state.doc.ornaments.scaleBar.y = Math.round(state.doc.ornaments.scaleBar.y * sy);
      }
      stage.renderFull();
      stage.fitToViewport();
      refreshPanels();
      showToast(`Format auf ${nw}×${nh} px angepasst.`, 'info');
    };
  });
  leftPanel.querySelectorAll('[data-export-scale]').forEach((btn) => {
    btn.onclick = () => { state.exportScale = Number(btn.dataset.exportScale); refreshPanels(); };
  });
  const exPng = leftPanel.querySelector('#btn-export-png');
  if (exPng) {
    exPng.onclick = () => runExport(exPng, async () => {
      const dataUrl = stage.exportPngDataUrl(state.exportScale);
      const filename = `${slugTitle()}-${state.exportScale}x.png`;
      const blob = dataUrlToBlob(dataUrl);
      await downloadBlob(blob, filename, 'PNG');
    });
  }
  const exSvg = leftPanel.querySelector('#btn-export-svg');
  if (exSvg) {
    exSvg.onclick = () => runExport(exSvg, async () => {
      const svg = exportMapToSvg(state.doc, state.activeStyle);
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      await downloadBlob(blob, `${slugTitle()}.svg`, 'Ebenen-SVG');
    });
  }
  const exJson = leftPanel.querySelector('#btn-export-json');
  if (exJson) {
    exJson.onclick = () => runExport(exJson, async () => {
      const blob = new Blob([JSON.stringify(state.doc, null, 2)], { type: 'application/json' });
      await downloadBlob(blob, `${slugTitle()}.map.json`, 'MapDocument JSON');
    });
  }
  const exGj = leftPanel.querySelector('#btn-export-geojson');
  if (exGj) {
    exGj.onclick = () => runExport(exGj, async () => {
      const gj = exportMapToGeoJson(state.doc);
      const blob = new Blob([JSON.stringify(gj, null, 2)], { type: 'application/geo+json' });
      await downloadBlob(blob, `${slugTitle()}.geojson`, 'GeoJSON');
    });
  }

  const saveProjBtn = leftPanel.querySelector('#btn-save-as-project');
  if (saveProjBtn) saveProjBtn.onclick = () => { saveCurrentProject(); };
  const refProjBtn = leftPanel.querySelector('#btn-refresh-projects');
  if (refProjBtn) refProjBtn.onclick = loadProjectList;

  leftPanel.querySelectorAll('[data-load-project]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        const res = await api.getProject(btn.dataset.loadProject);
        replaceDocument(res.project);
        stage.fitToViewport();
        showToast(`Projekt "${res.project.title}" geladen.`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });
  leftPanel.querySelectorAll('[data-del-project]').forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.dataset.delProject;
      const proj = state.projects.find((p) => p.id === id);
      const ok = await confirmDialog({
        title: 'Projekt löschen?',
        message: `Das gespeicherte Projekt „${proj?.title || id}“ wird dauerhaft gelöscht.`,
        confirmLabel: 'Projekt löschen',
        cancelLabel: 'Behalten',
        danger: true,
      });
      if (!ok) return;
      try {
        await api.deleteProject(id);
        showToast('Projekt gelöscht.', 'info');
        await loadProjectList();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });
}

// ---------- Right panel handlers ----------

function bindRightPanelHandlers() {
  rightPanel.querySelectorAll('[data-close-drawer]').forEach((btn) => {
    btn.onclick = () => setMobileDrawer(null);
  });

  const xrayBtn = rightPanel.querySelector('#btn-xray');
  if (xrayBtn) {
    xrayBtn.onclick = () => {
      state.showVectorOverlay = !state.showVectorOverlay;
      stage.renderOverlay();
      updateStatus();
    };
  }
  const settingsBtn = rightPanel.querySelector('#btn-settings');
  if (settingsBtn) {
    settingsBtn.onclick = () => openSettings();
  }

  rightPanel.querySelectorAll('[data-layer-toggle]').forEach((chk) => {
    chk.onchange = () => {
      pushHistory();
      state.doc.layersVisible[chk.dataset.layerToggle] = chk.checked;
      stage.renderFull();
    };
  });

  const reroll = rightPanel.querySelector('#btn-reroll-seed');
  if (reroll) {
    reroll.onclick = () => {
      pushHistory();
      state.doc.seed = Math.floor(Math.random() * 99999);
      stage.renderFull();
      showToast(`Neuer Seed: ${state.doc.seed}`, 'info');
    };
  }
  const jumpEdit = rightPanel.querySelector('[data-jump-edit]');
  if (jumpEdit) {
    jumpEdit.onclick = () => { state.phase = 'edit'; refreshPanels(); };
  }

  const found = findFeatureById(state.selectedId);
  if (!found) return;
  const { collection, item } = found;

  const inspName = rightPanel.querySelector('#insp-name');
  if (inspName) {
    trackHistory(inspName);
    inspName.oninput = () => {
      pushHistoryOnce(inspName);
      if (collection === 'labels') item.text = inspName.value;
      else item.name = inspName.value;
      stage.renderFull();
    };
  }
  const inspSub = rightPanel.querySelector('#insp-subtype');
  if (inspSub) {
    inspSub.onchange = () => {
      pushHistory();
      item.props.subtype = inspSub.value;
      stage.renderFull();
    };
  }
  const inspSize = rightPanel.querySelector('#insp-size');
  if (inspSize) {
    trackHistory(inspSize);
    inspSize.oninput = () => {
      pushHistoryOnce(inspSize);
      item.props.size = Number(inspSize.value);
      const v = inspSize.parentElement.querySelector('.val');
      if (v) v.textContent = `${item.props.size.toFixed(2)}×`;
      stage.renderFull();
    };
  }
  const inspMouth = rightPanel.querySelector('#insp-mouth');
  if (inspMouth) {
    trackHistory(inspMouth);
    inspMouth.oninput = () => {
      pushHistoryOnce(inspMouth);
      item.props.mouthWidth = Number(inspMouth.value);
      const v = inspMouth.parentElement.querySelector('.val');
      if (v) v.textContent = `${item.props.mouthWidth.toFixed(1)}px`;
      stage.renderFull();
    };
  }
  const inspHeight = rightPanel.querySelector('#insp-height');
  if (inspHeight) {
    trackHistory(inspHeight);
    inspHeight.oninput = () => {
      pushHistoryOnce(inspHeight);
      item.props.height = Number(inspHeight.value);
      const v = inspHeight.parentElement.querySelector('.val');
      if (v) v.textContent = `${item.props.height.toFixed(2)}×`;
      stage.renderFull();
    };
  }
  const inspSnow = rightPanel.querySelector('#insp-snow');
  if (inspSnow) {
    inspSnow.onchange = () => {
      pushHistory();
      item.props.snow = inspSnow.checked;
      stage.renderFull();
    };
  }
  const inspFs = rightPanel.querySelector('#insp-fontsize');
  if (inspFs) {
    trackHistory(inspFs);
    inspFs.oninput = () => {
      pushHistoryOnce(inspFs);
      item.fontSize = Number(inspFs.value);
      const v = inspFs.parentElement.querySelector('.val');
      if (v) v.textContent = `${item.fontSize}px`;
      stage.renderFull();
    };
  }
  const dupBtn = rightPanel.querySelector('#insp-duplicate');
  if (dupBtn) {
    dupBtn.onclick = () => {
      pushHistory();
      const copy = JSON.parse(JSON.stringify(item));
      copy.id = makeId(collection.slice(0, 3));
      if (collection === 'points' || collection === 'labels') { copy.x += 22; copy.y += 18; }
      if (copy.points) copy.points = copy.points.map(([x, y]) => [x + 22, y + 18]);
      state.doc[collection].push(copy);
      state.selectedId = copy.id;
      stage.renderFull();
      refreshPanels();
    };
  }
  const delBtn = rightPanel.querySelector('#insp-delete');
  if (delBtn) {
    delBtn.onclick = async () => {
      const label = collection === 'labels' ? item.text : (item.name || 'Element');
      const ok = await confirmDialog({
        title: 'Element löschen?',
        message: `„${label}“ wird von der Karte entfernt. Mit Undo lässt sich das rückgängig machen.`,
        confirmLabel: 'Löschen',
        cancelLabel: 'Behalten',
        danger: true,
      });
      if (!ok) return;
      pushHistory();
      state.doc[collection] = state.doc[collection].filter((x) => x.id !== item.id);
      state.selectedId = null;
      stage.renderFull();
      refreshPanels();
      showToast('Element gelöscht.', 'info');
    };
  }
}

// ---------- Project persistence ----------

let savingProject = false;

async function saveCurrentProject() {
  if (savingProject) return;
  savingProject = true;
  const btn = document.getElementById('btn-save');
  if (btn) btn.disabled = true;
  try {
    state.doc.title = titleInput?.value.trim() || state.doc.title;
    state.doc.styleOverride = structuredClone(state.activeStyle);
    state.doc.filters = { ...state.filters };
    const res = await api.saveProject(state.doc);
    state.doc.id = res.project.id;
    state.dirty = false;
    await loadProjectList();
    refreshPanels();
    showToast(`"${res.project.title}" gespeichert!`, 'success');
  } catch (err) {
    showToast(`Speichern fehlgeschlagen: ${err.message}`, 'error');
  } finally {
    savingProject = false;
    if (btn) btn.disabled = false;
  }
}

async function loadProjectList() {
  try {
    const res = await api.listProjects();
    state.projects = res.projects || [];
    if (state.phase === 'export') refreshPanels();
  } catch {
    // offline safe
  }
}

// ---------- Topbar & Toolbar Wiring ----------

document.title = `MapBuilder ${APP_VERSION} — Studio`;

document.querySelectorAll('.phase-tab').forEach((btn) => {
  btn.onclick = () => {
    state.phase = btn.dataset.phase;
    if (state.phase !== 'edit') state.activeTool = 'select';
    if (isMobileViewport()) setMobileDrawer('left');
    refreshPanels();
    stage.renderOverlay();
  };
});

if (titleInput) {
  trackHistory(titleInput);
  titleInput.oninput = () => {
    pushHistoryOnce(titleInput);
    const val = titleInput.value.trim() || 'Unbenannt';
    state.doc.title = val;
    if (state.doc.ornaments?.cartouche) state.doc.ornaments.cartouche.title = val;
    const cartTitle = leftPanel.querySelector('#cartouche-title-input');
    if (cartTitle) cartTitle.value = val;
    stage.renderFull();
  };
}

document.getElementById('btn-undo').onclick = () => undo();
document.getElementById('btn-redo').onclick = () => redo();

const hausmeisterFab = document.getElementById('btn-hausmeister-fab');
if (hausmeisterFab) {
  hausmeisterFab.onclick = () => {
    openHausmeisterModal(document.getElementById('hausmeister-modal'), {
      originScreen: currentScreenLabel(),
      captureMapScreenshot: () => stage.exportPngDataUrl(0.75),
      onToast: showToast,
    });
  };
}

// Automatically capture uncaught runtime errors into Hausmeister Troubles-Log
window.addEventListener('error', (ev) => {
  recordTrouble({
    source: currentScreenLabel(),
    category: 'RENDER_ERROR',
    userMessage: ev.filename ? `${ev.filename}:${ev.lineno}` : 'window.error',
    assistantReply: '',
    reason: ev.message || 'Unbehandelter Laufzeitfehler',
  });
});
window.addEventListener('unhandledrejection', (ev) => {
  recordTrouble({
    source: currentScreenLabel(),
    category: 'APP_ERROR',
    userMessage: 'unhandledrejection',
    assistantReply: '',
    reason: String(ev.reason?.message || ev.reason || 'Promise abgelehnt'),
  });
});

const saveBtn = document.getElementById('btn-save');
if (saveBtn) saveBtn.onclick = () => { saveCurrentProject(); };

if (toggleRightBtn) {
  toggleRightBtn.onclick = () => {
    if (isMobileViewport()) {
      setMobileDrawer(mobileDrawer === 'right' ? null : 'right');
      return;
    }
    state.inspectorOpen = !state.inspectorOpen;
    workspaceEl.classList.toggle('inspector-hidden', !state.inspectorOpen);
    syncTopbarButtons();
    setTimeout(() => stage.fitToViewport(), 40);
  };
}

// Global predictive/hardware back hook for Android
window.__mapbuilderHandleBack = () => {
  if (handleBackModal()) return true;
  if (mobileDrawer) {
    setMobileDrawer(null);
    return true;
  }
  return false;
};

// Tap on map stage closes open mobile drawers cleanly
document.getElementById('overlay-canvas').addEventListener('pointerdown', () => {
  if (mobileDrawer) setMobileDrawer(null);
});

// Zoom controls
document.getElementById('btn-zoom-in').onclick = () => {
  state.zoom = Math.min(3.5, Math.round((state.zoom + 0.15) * 100) / 100);
  stage.applyTransform();
};
document.getElementById('btn-zoom-out').onclick = () => {
  state.zoom = Math.max(0.12, Math.round((state.zoom - 0.15) * 100) / 100);
  stage.applyTransform();
};
document.getElementById('btn-zoom-fit').onclick = () => stage.fitToViewport();
document.getElementById('btn-grid-toggle').onclick = () => {
  state.showGrid = !state.showGrid;
  stage.renderOverlay();
  updateStatus();
};
document.getElementById('btn-compare-toggle').onclick = () => {
  state.compareActive = !state.compareActive;
  stage.applyFiltersOnly();
  updateStatus();
};

// Global Drag & Drop on Stage
const stageEl = document.getElementById('stage');
const dropOverlay = document.getElementById('drop-overlay');
stageEl.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropOverlay.classList.remove('hidden');
});
stageEl.addEventListener('dragleave', (e) => {
  if (e.target === stageEl) dropOverlay.classList.add('hidden');
});
stageEl.addEventListener('drop', async (e) => {
  e.preventDefault();
  dropOverlay.classList.add('hidden');
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  try {
    if (file.type.startsWith('image/')) {
      state.imageInput.dataUrl = await loadImageFileToDataUrl(file);
      state.imageInput.name = file.name;
      state.phase = 'input';
      state.inputTab = 'image';
      refreshPanels();
      showToast(`Bild "${file.name}" bereit — klicke "Lokal vektorisieren".`, 'info');
    } else {
      const text = await file.text();
      const doc = text.trim().startsWith('<')
        ? importSvgToMapDocument(text, { title: file.name })
        : importGeoJsonToMapDocument(text, { title: file.name });
      replaceDocument(doc);
      stage.fitToViewport();
      showToast(`Vektordatei "${file.name}" importiert!`, 'success');
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  const isTyping = /input|textarea|select/i.test(e.target?.tagName || '');
  if (isTyping) return;
  if (hasOpenModal()) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    e.preventDefault();
    undo();
  } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
    e.preventDefault();
    redo();
  } else if (e.key.toLowerCase() === 'v') {
    state.showVectorOverlay = !state.showVectorOverlay;
    stage.renderOverlay();
    updateStatus();
  } else if (e.key === 'Escape') {
    if (mobileDrawer) {
      setMobileDrawer(null);
      return;
    }
    state.selectedId = null;
    state.activeTool = 'select';
    stage.renderOverlay();
    refreshPanels();
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedId) {
    const found = findFeatureById(state.selectedId);
    if (found) {
      pushHistory();
      state.doc[found.collection] = state.doc[found.collection].filter((x) => x.id !== state.selectedId);
      state.selectedId = null;
      stage.renderFull();
      refreshPanels();
    }
  }
});

// Subscribe to state events
subscribe((channel) => {
  if (channel === 'doc' || channel === 'render' || channel === 'all') {
    stage.renderFull();
  }
  if (channel === 'ui' || channel === 'all') {
    refreshPanels();
  }
});

// Bootstrap backend data + restored workstate + webfont re-render
async function init() {
  let restored = false;
  try {
    const raw = localStorage.getItem(WORKSTATE_KEY);
    if (raw) restored = restoreWorkstate(JSON.parse(raw));
  } catch {
    restored = false;
  }

  if (isMobileViewport()) workspaceEl.classList.remove('inspector-hidden');
  else workspaceEl.classList.toggle('inspector-hidden', !state.inspectorOpen);
  setMobileDrawer(null);
  refreshPanels();
  if (restored) {
    stage.fitToViewport();
    stage.renderFull();
  }

  try {
    const [cfgRes, stylesRes, projRes] = await Promise.all([
      api.getConfig(),
      api.listStyles(),
      api.listProjects(),
    ]);
    state.config = cfgRes || state.config;
    if (Array.isArray(stylesRes.styles)) {
      const custom = stylesRes.styles.filter((s) => s && !s.builtin && !BUILTIN_STYLES.some((b) => b.id === s.id));
      state.styles = [...BUILTIN_STYLES, ...custom];
      if (!restored) {
        const cur = state.styles.find((s) => s.id === state.activeStyle.id);
        if (cur) state.activeStyle = structuredClone(cur);
      }
    }
    state.projects = projRes.projects || [];
    refreshPanels();
    if (restored) {
      stage.fitToViewport();
      stage.renderFull();
    }
  } catch {
    // Runs standalone cleanly if backend temporarily unavailable
  }

  if (document.fonts?.ready) {
    document.fonts.ready.then(() => {
      if (state.phase === 'style') refreshPanels();
      stage.renderFull();
    });
  }

  autosaveEnabled = true;
  scheduleAutosave();
}

init();
