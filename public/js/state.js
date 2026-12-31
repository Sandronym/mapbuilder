/**
 * Reactive central studio state with Undo/Redo stack and autosave helpers.
 * History snapshots capture the document, active style, filters and preset so
 * style-lab tweaks and filter changes undo/redo together with geometry edits.
 */

import { getDemoMap } from '/shared/presets/demoMaps.js';
import { DEFAULT_FILTERS } from '/shared/renderer/filterEngine.js';
import { cloneMapDocument, normalizeMapDocument } from '/shared/schema/mapDocument.js';
import { BUILTIN_STYLES, deepMerge, normalizeStyleSpec } from '/shared/schema/styleSpec.js';

const MAX_HISTORY = 45;
export const WORKSTATE_KEY = 'mapbuilder_workstate_v1';

export const state = {
  doc: getDemoMap('mittelland'),
  styles: BUILTIN_STYLES.slice(),
  activeStyle: structuredClone(BUILTIN_STYLES[0]),
  projects: [],
  config: { configured: false, provider: 'gemini', maskedKey: '', textModel: 'gemini-2.5-flash', visionModel: 'gemini-2.5-flash', customBaseUrl: '' },

  phase: 'input',          // 'input' | 'edit' | 'style' | 'filter' | 'export'
  inputTab: 'text',        // 'image' | 'vector' | 'world' | 'text' | 'presets'
  activeTool: 'select',    // 'select' | 'vertices' | 'eraser' | element kind
  toolOptions: {
    brushSize: 38,
    forestSubtype: 'mixed',
    labelText: 'Neuer Ort',
    snowPeak: true,
  },

  selectedId: null,
  hoveredId: null,
  showVectorOverlay: false,
  showGrid: false,
  compareActive: false,
  compareSplit: 0.5,
  inspectorOpen: true,
  exportScale: 1,

  filterPresetId: 'classic_parchment',
  filters: { ...DEFAULT_FILTERS, sepia: 0.08, warmth: 0.05, vignette: 0.35, grain: 0.14, agedStains: 0.15 },

  zoom: 1,
  panX: 0,
  panY: 0,
  lastRenderMs: 0,
  dirty: false,

  // Image input & style lab transient data
  imageInput: {
    dataUrl: null,
    name: '',
    mode: 'atlas_photo',
    sensitivity: 0.5,
    smoothing: 2,
    stats: null,
  },
  styleLab: {
    dataUrl: null,
    name: '',
    analyzedStyle: null,
    metrics: null,
  },
  textPrompt: 'Ein Kontinent mit schroffem Gebirge im Norden, großem Düsterwald im Osten, mäandrierendem Strom zur Südbucht, Burgen, Städten und einem Vulkan',
  textSeed: 4201,
  textDetail: 0.8,

  worldPicker: {
    centerLat: 47.0,
    centerLon: 11.4,
    spanLat: 1.6,
    spanLon: 2.6,
    bbox: { south: 46.2, west: 10.1, north: 47.8, east: 12.7 },
    name: 'Alpenregion',
  },

  history: [],
  future: [],
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emit(channel = 'all') {
  for (const fn of listeners) fn(channel, state);
}

function makeSnapshot() {
  return {
    doc: cloneMapDocument(state.doc),
    activeStyle: structuredClone(state.activeStyle),
    filters: { ...state.filters },
    filterPresetId: state.filterPresetId,
  };
}

function applySnapshot(snapshot) {
  if (!snapshot) return;
  state.doc = cloneMapDocument(snapshot.doc);
  if (snapshot.activeStyle) state.activeStyle = structuredClone(snapshot.activeStyle);
  state.filters = { ...DEFAULT_FILTERS, ...(snapshot.filters || {}) };
  state.doc.filters = { ...state.filters };
  state.filterPresetId = snapshot.filterPresetId || state.filterPresetId;
  state.selectedId = null;
  state.hoveredId = null;
}

export function pushHistory() {
  state.history.push(makeSnapshot());
  if (state.history.length > MAX_HISTORY) state.history.shift();
  state.future = [];
  state.dirty = true;
}

export function undo() {
  if (state.history.length === 0) return false;
  state.future.push(makeSnapshot());
  applySnapshot(state.history.pop());
  emit('doc');
  emit('ui');
  return true;
}

export function redo() {
  if (state.future.length === 0) return false;
  state.history.push(makeSnapshot());
  applySnapshot(state.future.pop());
  emit('doc');
  emit('ui');
  return true;
}

export function replaceDocument(nextDoc, { keepHistory = true } = {}) {
  if (keepHistory) pushHistory();
  const doc = normalizeMapDocument(nextDoc);
  state.doc = doc;
  state.selectedId = null;
  state.hoveredId = null;
  if (doc.filters) state.filters = { ...DEFAULT_FILTERS, ...doc.filters };
  doc.filters = { ...state.filters };

  const matchedStyle = state.styles.find((s) => s.id === doc.styleId)
    || BUILTIN_STYLES.find((s) => s.id === doc.styleId)
    || null;
  if (matchedStyle) {
    let style = matchedStyle;
    if (doc.styleOverride && typeof doc.styleOverride === 'object') {
      style = normalizeStyleSpec(deepMerge(matchedStyle, doc.styleOverride), matchedStyle.id);
    }
    state.activeStyle = structuredClone(style);
  }
  emit('doc');
  emit('ui');
}

export function setActiveStyle(styleSpec) {
  pushHistory();
  state.activeStyle = normalizeStyleSpec(styleSpec, styleSpec?.id || 'tolkien-parchment');
  if (styleSpec?.id) state.activeStyle.id = styleSpec.id;
  state.doc.styleId = state.activeStyle.id;
  delete state.doc.styleOverride;
  state.dirty = true;
  emit('render');
  emit('ui');
}

/**
 * Persist the current fine-tuned style on the document so save/reload and
 * project switching keep custom palette/scale tweaks.
 */
export function markStyleOverride() {
  try {
    state.doc.styleOverride = JSON.parse(JSON.stringify(state.activeStyle));
  } catch {
    state.doc.styleOverride = structuredClone(state.activeStyle);
  }
  state.dirty = true;
}

export function serializeWorkstate() {
  return {
    version: 1,
    savedAt: new Date().toISOString(),
    doc: state.doc,
    activeStyle: state.activeStyle,
    filters: state.filters,
    filterPresetId: state.filterPresetId,
    phase: state.phase,
    inputTab: state.inputTab,
    activeTool: state.activeTool,
  };
}

export function restoreWorkstate(raw) {
  if (!raw || typeof raw !== 'object' || !raw.doc || typeof raw.doc !== 'object') return false;
  try {
    const doc = normalizeMapDocument(raw.doc);
    const matched = state.styles.find((s) => s.id === doc.styleId)
      || BUILTIN_STYLES.find((s) => s.id === doc.styleId)
      || BUILTIN_STYLES[0];
    let active = raw.activeStyle && typeof raw.activeStyle === 'object'
      ? normalizeStyleSpec(raw.activeStyle, matched.id)
      : structuredClone(matched);
    if (!raw.activeStyle && doc.styleOverride && typeof doc.styleOverride === 'object') {
      active = normalizeStyleSpec(deepMerge(matched, doc.styleOverride), matched.id);
    } else if (raw.activeStyle && doc.styleOverride && typeof doc.styleOverride === 'object') {
      active = normalizeStyleSpec(deepMerge(active, doc.styleOverride), active.id);
    }
    state.doc = doc;
    state.activeStyle = structuredClone(active);
    state.filters = { ...DEFAULT_FILTERS, ...(raw.filters || doc.filters || {}) };
    state.doc.filters = { ...state.filters };
    state.filterPresetId = typeof raw.filterPresetId === 'string' ? raw.filterPresetId : 'custom';
    if (['input', 'edit', 'style', 'filter', 'export'].includes(raw.phase)) state.phase = raw.phase;
    if (typeof raw.inputTab === 'string') state.inputTab = raw.inputTab;
    if (typeof raw.activeTool === 'string') state.activeTool = raw.activeTool;
    state.selectedId = null;
    state.hoveredId = null;
    return true;
  } catch {
    return false;
  }
}

export function findFeatureById(id) {
  if (!id) return null;
  for (const poly of state.doc.polygons) if (poly.id === id) return { collection: 'polygons', item: poly };
  for (const line of state.doc.polylines) if (line.id === id) return { collection: 'polylines', item: line };
  for (const pt of state.doc.points) if (pt.id === id) return { collection: 'points', item: pt };
  for (const lb of state.doc.labels) if (lb.id === id) return { collection: 'labels', item: lb };
  return null;
}
