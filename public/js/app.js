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
import { BUILTIN_STYLES } from '/shared/schema/styleSpec.js';
import { makeId } from '/shared/schema/mapDocument.js';
import { api } from './api.js';
import { MapStage } from './canvas/mapStage.js';
import { renderLeftPanel, renderRightPanel } from './components/panels.js';
import { WORLD_PRESETS, mountWorldMapPicker } from './components/worldMapPicker.js';
import { openHausmeisterModal, recordTrouble } from './modals/hausmeisterModal.js';
import { openSettingsModal } from './modals/settingsModal.js';
import {
  findFeatureById,
  pushHistory,
  redo,
  replaceDocument,
  setActiveStyle,
  state,
  subscribe,
  undo,
} from './state.js';

const leftPanel = document.getElementById('left-panel');
const rightPanel = document.getElementById('right-panel');
const titleInput = document.getElementById('project-title-input');
const workspaceEl = document.querySelector('.workspace');

function showToast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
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

function updateStatus() {
  document.getElementById('status-counts').textContent =
    `${state.doc.polygons.length} P · ${state.doc.polylines.length} L · ${state.doc.points.length} Pt`;
  document.getElementById('status-style').textContent = state.activeStyle.shortName || state.activeStyle.name;
  document.getElementById('status-render').textContent = `${state.lastRenderMs} ms`;
  document.getElementById('btn-undo').disabled = state.history.length === 0;
  document.getElementById('btn-redo').disabled = state.future.length === 0;
  document.getElementById('btn-xray').classList.toggle('active', state.showVectorOverlay);
  document.getElementById('btn-grid-toggle').classList.toggle('active', state.showGrid);
  document.getElementById('btn-compare-toggle').classList.toggle('active', state.compareActive);
  titleInput.value = state.doc.title || 'Unbenannt';

  const dot = document.getElementById('ai-status-dot');
  const lbl = document.getElementById('ai-status-label');
  dot.className = `status-dot ${state.config.configured ? 'online' : 'offline'}`;
  lbl.textContent = state.config.configured ? `KI: ${state.config.provider}` : 'API & KI';
}

function setHint(text) {
  document.getElementById('status-hint').textContent = text;
}

const stage = new MapStage({
  stageEl: document.getElementById('stage'),
  viewportEl: document.getElementById('stage-viewport'),
  mapCanvas: document.getElementById('map-canvas'),
  overlayCanvas: document.getElementById('overlay-canvas'),
  onStatus: updateStatus,
  onCoords: (x, y) => {
    document.getElementById('status-coords').textContent = `X: ${x} · Y: ${y}`;
  },
  onToast: showToast,
});

function refreshPanels() {
  document.querySelectorAll('.phase-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.phase === state.phase);
  });
  renderLeftPanel(leftPanel, state);
  renderRightPanel(rightPanel, state);
  bindLeftPanelHandlers();
  bindRightPanelHandlers();
  updateStatus();
}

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

async function downloadBlob(blob, filename) {
  if (window.AndroidBridge?.saveExport) {
    try {
      const b64 = await blobToBase64(blob);
      const savedPath = window.AndroidBridge.saveExport(filename, blob.type || 'application/octet-stream', b64);
      showToast(`Gespeichert: ${savedPath || filename}`, 'success');
      return;
    } catch (err) {
      showToast(`Speicherfehler: ${err.message}`, 'error');
      return;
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
}

function slugTitle() {
  return (state.doc.title || 'mapbuilder').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'karte';
}

function bindLeftPanelHandlers() {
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

  const genAiBtn = leftPanel.querySelector('#btn-gen-ai');
  if (genAiBtn) {
    genAiBtn.onclick = async () => {
      if (!state.config.configured) {
        openSettingsModal(document.getElementById('settings-modal'), state, { onSaved: updateStatus, onToast: showToast });
        return;
      }
      genAiBtn.disabled = true;
      genAiBtn.textContent = 'Generiere mit KI...';
      try {
        const res = await api.aiTextToMap(state.textPrompt);
        replaceDocument({ ...res.document, styleId: state.activeStyle.id });
        showToast('KI-Karte erstellt!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        refreshPanels();
      }
    };
  }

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
        setHint(`Bild vektorisiert: ${result.stats.polygons} Flächen, ${result.stats.polylines} Linien.`);
        showToast('Bild erfolgreich vektorisiert!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        refreshPanels();
      }
    };
  }

  const vecAiBtn = leftPanel.querySelector('#btn-vectorize-ai');
  if (vecAiBtn) {
    vecAiBtn.onclick = async () => {
      if (!state.config.configured) {
        openSettingsModal(document.getElementById('settings-modal'), state, { onSaved: updateStatus, onToast: showToast });
        return;
      }
      vecAiBtn.disabled = true;
      vecAiBtn.textContent = 'KI analysiert Bild...';
      try {
        const res = await api.aiImageToMap(state.imageInput.dataUrl, state.imageInput.mode);
        replaceDocument({ ...res.document, styleId: state.activeStyle.id });
        showToast('KI-Vektorisierung abgeschlossen!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        refreshPanels();
      }
    };
  }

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
      setHint(`Werkzeug aktiv: ${btn.textContent.trim()} — Klicke oder ziehe auf der Karte.`);
      refreshPanels();
      stage.renderOverlay();
    };
  });
  const optBrush = leftPanel.querySelector('#opt-brush-size');
  if (optBrush) {
    optBrush.oninput = () => {
      state.toolOptions.brushSize = Number(optBrush.value);
      const valSpan = optBrush.parentElement.querySelector('.val');
      if (valSpan) valSpan.textContent = `${state.toolOptions.brushSize}px`;
    };
  }
  const optFor = leftPanel.querySelector('#opt-forest-subtype');
  if (optFor) optFor.onchange = () => { state.toolOptions.forestSubtype = optFor.value; };
  const optLbl = leftPanel.querySelector('#opt-label-text');
  if (optLbl) optLbl.oninput = () => { state.toolOptions.labelText = optLbl.value; };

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
    inp.oninput = () => {
      state.activeStyle.palette[inp.dataset.styleColor] = inp.value;
      stage.renderFull();
    };
  });
  leftPanel.querySelectorAll('[data-style-num]').forEach((inp) => {
    inp.oninput = () => {
      const [sec, key] = inp.dataset.styleNum.split('.');
      state.activeStyle[sec] = state.activeStyle[sec] || {};
      const num = Number(inp.value);
      state.activeStyle[sec][key] = num;
      const valSpan = inp.parentElement.querySelector('.val');
      if (valSpan) valSpan.textContent = key === 'rippleCount' ? String(num) : `${Math.round(num * 100)}%`;
      stage.renderFull();
    };
  });
  const cartTitle = leftPanel.querySelector('#cartouche-title-input');
  if (cartTitle) {
    cartTitle.oninput = () => {
      state.doc.ornaments.cartouche.title = cartTitle.value;
      state.doc.title = cartTitle.value;
      titleInput.value = cartTitle.value;
      stage.renderFull();
    };
  }
  const cartSub = leftPanel.querySelector('#cartouche-subtitle-input');
  if (cartSub) {
    cartSub.oninput = () => {
      state.doc.ornaments.cartouche.subtitle = cartSub.value;
      stage.renderFull();
    };
  }
  const ornBorder = leftPanel.querySelector('#orn-border-toggle');
  if (ornBorder) {
    ornBorder.onchange = () => { state.doc.ornaments.border = ornBorder.checked; stage.renderFull(); };
  }
  const ornCmp = leftPanel.querySelector('#orn-compass-toggle');
  if (ornCmp) {
    ornCmp.onchange = () => { state.doc.ornaments.compass.visible = ornCmp.checked; stage.renderFull(); };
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
        state.styleLab.analyzedStyle = res.style;
        state.styleLab.metrics = res.metrics;
        setActiveStyle(res.style);
        showToast(`Stil "${res.style.shortName}" lokal gelernt & angewandt!`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  }
  const anAi = leftPanel.querySelector('#btn-analyze-ai');
  if (anAi) {
    anAi.onclick = async () => {
      if (!state.config.configured) {
        openSettingsModal(document.getElementById('settings-modal'), state, { onSaved: updateStatus, onToast: showToast });
        return;
      }
      anAi.disabled = true;
      anAi.textContent = 'KI analysiert Stil...';
      try {
        const res = await api.aiAnalyzeStyle(state.styleLab.dataUrl);
        state.styleLab.analyzedStyle = res.style;
        setActiveStyle(res.style);
        showToast(`KI-Stil "${res.style.shortName}" erstellt!`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        refreshPanels();
      }
    };
  }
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
      state.filterPresetId = fp.id;
      state.filters = { ...DEFAULT_FILTERS, ...fp.values };
      state.doc.filters = { ...state.filters };
      stage.applyFiltersOnly();
      refreshPanels();
    };
  });
  leftPanel.querySelectorAll('[data-filter-key]').forEach((inp) => {
    inp.oninput = () => {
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
    exPng.onclick = () => {
      const dataUrl = stage.exportPngDataUrl(state.exportScale);
      const filename = `${slugTitle()}-${state.exportScale}x.png`;
      if (window.AndroidBridge?.saveExport) {
        const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
        const savedPath = window.AndroidBridge.saveExport(filename, 'image/png', b64);
        showToast(`PNG gespeichert: ${savedPath || filename}`, 'success');
        return;
      }
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = filename;
      a.click();
      showToast('PNG exportiert!', 'success');
    };
  }
  const exSvg = leftPanel.querySelector('#btn-export-svg');
  if (exSvg) {
    exSvg.onclick = () => {
      const svg = exportMapToSvg(state.doc, state.activeStyle);
      downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${slugTitle()}.svg`);
      showToast('Ebenen-SVG exportiert!', 'success');
    };
  }
  const exJson = leftPanel.querySelector('#btn-export-json');
  if (exJson) {
    exJson.onclick = () => {
      downloadBlob(new Blob([JSON.stringify(state.doc, null, 2)], { type: 'application/json' }), `${slugTitle()}.map.json`);
      showToast('MapDocument JSON exportiert!', 'success');
    };
  }
  const exGj = leftPanel.querySelector('#btn-export-geojson');
  if (exGj) {
    exGj.onclick = () => {
      const gj = exportMapToGeoJson(state.doc);
      downloadBlob(new Blob([JSON.stringify(gj, null, 2)], { type: 'application/geo+json' }), `${slugTitle()}.geojson`);
      showToast('GeoJSON exportiert!', 'success');
    };
  }

  const saveProjBtn = leftPanel.querySelector('#btn-save-as-project');
  if (saveProjBtn) saveProjBtn.onclick = saveCurrentProject;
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
      try {
        await api.deleteProject(btn.dataset.delProject);
        showToast('Projekt gelöscht.', 'info');
        await loadProjectList();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  });
}

function bindRightPanelHandlers() {
  rightPanel.querySelectorAll('[data-layer-toggle]').forEach((chk) => {
    chk.onchange = () => {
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
    inspName.oninput = () => {
      if (collection === 'labels') item.text = inspName.value;
      else item.name = inspName.value;
      stage.renderFull();
    };
  }
  const inspSub = rightPanel.querySelector('#insp-subtype');
  if (inspSub) {
    inspSub.onchange = () => { item.props.subtype = inspSub.value; stage.renderFull(); };
  }
  const inspSize = rightPanel.querySelector('#insp-size');
  if (inspSize) {
    inspSize.oninput = () => {
      item.props.size = Number(inspSize.value);
      const v = inspSize.parentElement.querySelector('.val');
      if (v) v.textContent = `${item.props.size.toFixed(2)}×`;
      stage.renderFull();
    };
  }
  const inspMouth = rightPanel.querySelector('#insp-mouth');
  if (inspMouth) {
    inspMouth.oninput = () => {
      item.props.mouthWidth = Number(inspMouth.value);
      const v = inspMouth.parentElement.querySelector('.val');
      if (v) v.textContent = `${item.props.mouthWidth.toFixed(1)}px`;
      stage.renderFull();
    };
  }
  const inspHeight = rightPanel.querySelector('#insp-height');
  if (inspHeight) {
    inspHeight.oninput = () => {
      item.props.height = Number(inspHeight.value);
      const v = inspHeight.parentElement.querySelector('.val');
      if (v) v.textContent = `${item.props.height.toFixed(2)}×`;
      stage.renderFull();
    };
  }
  const inspSnow = rightPanel.querySelector('#insp-snow');
  if (inspSnow) {
    inspSnow.onchange = () => { item.props.snow = inspSnow.checked; stage.renderFull(); };
  }
  const inspFs = rightPanel.querySelector('#insp-fontsize');
  if (inspFs) {
    inspFs.oninput = () => {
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
    delBtn.onclick = () => {
      pushHistory();
      state.doc[collection] = state.doc[collection].filter((x) => x.id !== item.id);
      state.selectedId = null;
      stage.renderFull();
      refreshPanels();
      showToast('Element gelöscht.', 'info');
    };
  }
}

async function saveCurrentProject() {
  try {
    state.doc.title = titleInput.value.trim() || state.doc.title;
    state.doc.filters = { ...state.filters };
    const res = await api.saveProject(state.doc);
    state.doc.id = res.project.id;
    state.dirty = false;
    await loadProjectList();
    showToast(`"${res.project.title}" gespeichert!`, 'success');
  } catch (err) {
    showToast(`Speichern fehlgeschlagen: ${err.message}`, 'error');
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

// Topbar & Floating Toolbar Wiring
const isMobileViewport = () => window.matchMedia('(max-width: 960px)').matches;
const toggleLeftBtn = document.getElementById('btn-toggle-left');
if (toggleLeftBtn) {
  toggleLeftBtn.onclick = () => {
    workspaceEl.classList.toggle('mobile-left-open');
    workspaceEl.classList.remove('mobile-right-open');
    toggleLeftBtn.classList.toggle('active', workspaceEl.classList.contains('mobile-left-open'));
  };
}

document.querySelectorAll('.phase-tab').forEach((btn) => {
  btn.onclick = () => {
    state.phase = btn.dataset.phase;
    if (state.phase !== 'edit') state.activeTool = 'select';
    if (isMobileViewport()) {
      workspaceEl.classList.add('mobile-left-open');
      workspaceEl.classList.remove('mobile-right-open');
      if (toggleLeftBtn) toggleLeftBtn.classList.add('active');
    }
    refreshPanels();
    stage.renderOverlay();
  };
});

titleInput.onchange = () => {
  const val = titleInput.value.trim() || 'Unbenannt';
  state.doc.title = val;
  if (state.doc.ornaments?.cartouche) state.doc.ornaments.cartouche.title = val;
  stage.renderFull();
};

document.getElementById('btn-undo').onclick = () => undo();
document.getElementById('btn-redo').onclick = () => redo();
document.getElementById('btn-xray').onclick = () => {
  state.showVectorOverlay = !state.showVectorOverlay;
  stage.renderOverlay();
  updateStatus();
};
document.getElementById('btn-settings').onclick = () => {
  openSettingsModal(document.getElementById('settings-modal'), state, {
    onSaved: updateStatus,
    onToast: showToast,
  });
};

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
document.getElementById('btn-save').onclick = saveCurrentProject;
document.getElementById('btn-toggle-inspector').onclick = (e) => {
  if (isMobileViewport()) {
    workspaceEl.classList.toggle('mobile-right-open');
    workspaceEl.classList.remove('mobile-left-open');
    e.currentTarget.classList.toggle('active', workspaceEl.classList.contains('mobile-right-open'));
    return;
  }
  state.inspectorOpen = !state.inspectorOpen;
  workspaceEl.classList.toggle('inspector-hidden', !state.inspectorOpen);
  e.currentTarget.classList.toggle('active', state.inspectorOpen);
  setTimeout(() => stage.fitToViewport(), 40);
};

// Tap on map stage closes open mobile drawers cleanly
document.getElementById('overlay-canvas').addEventListener('pointerdown', () => {
  if (isMobileViewport()) {
    workspaceEl.classList.remove('mobile-left-open', 'mobile-right-open');
    if (toggleLeftBtn) toggleLeftBtn.classList.remove('active');
  }
});

// Zoom controls
document.getElementById('btn-zoom-in').onclick = () => {
  state.zoom = Math.min(3.5, Math.round((state.zoom + 0.15) * 100) / 100);
  stage.applyTransform();
};
document.getElementById('btn-zoom-out').onclick = () => {
  state.zoom = Math.max(0.25, Math.round((state.zoom - 0.15) * 100) / 100);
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

// Bootstrap backend data + webfont re-render
async function init() {
  refreshPanels();
  try {
    const [cfgRes, stylesRes, projRes] = await Promise.all([
      api.getConfig(),
      api.listStyles(),
      api.listProjects(),
    ]);
    state.config = cfgRes;
    if (Array.isArray(stylesRes.styles)) {
      const custom = stylesRes.styles.filter((s) => s && !s.builtin && !BUILTIN_STYLES.some((b) => b.id === s.id));
      state.styles = [...BUILTIN_STYLES, ...custom];
      const cur = state.styles.find((s) => s.id === state.activeStyle.id);
      if (cur) state.activeStyle = structuredClone(cur);
    }
    state.projects = projRes.projects || [];
    refreshPanels();
  } catch {
    // Runs standalone cleanly if backend temporarily unavailable
  }

  if (document.fonts?.ready) {
    document.fonts.ready.then(() => stage.renderFull());
  }
}

init();
