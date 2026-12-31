/**
 * Reactive central studio state with Undo/Redo stack.
 */

import { getDemoMap } from '/shared/presets/demoMaps.js';
import { DEFAULT_FILTERS } from '/shared/renderer/filterEngine.js';
import { cloneMapDocument } from '/shared/schema/mapDocument.js';
import { BUILTIN_STYLES } from '/shared/schema/styleSpec.js';

const MAX_HISTORY = 45;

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

export function pushHistory() {
  state.history.push(cloneMapDocument(state.doc));
  if (state.history.length > MAX_HISTORY) state.history.shift();
  state.future = [];
  state.dirty = true;
}

export function undo() {
  if (state.history.length === 0) return false;
  state.future.push(cloneMapDocument(state.doc));
  state.doc = state.history.pop();
  state.selectedId = null;
  emit('doc');
  emit('ui');
  return true;
}

export function redo() {
  if (state.future.length === 0) return false;
  state.history.push(cloneMapDocument(state.doc));
  state.doc = state.future.pop();
  state.selectedId = null;
  emit('doc');
  emit('ui');
  return true;
}

export function replaceDocument(nextDoc, { keepHistory = true } = {}) {
  if (keepHistory) pushHistory();
  state.doc = nextDoc;
  state.selectedId = null;
  if (nextDoc.filters) state.filters = { ...DEFAULT_FILTERS, ...nextDoc.filters };
  const matchedStyle = state.styles.find((s) => s.id === nextDoc.styleId);
  if (matchedStyle) state.activeStyle = structuredClone(matchedStyle);
  emit('doc');
  emit('ui');
}

export function setActiveStyle(styleSpec) {
  state.activeStyle = structuredClone(styleSpec);
  state.doc.styleId = styleSpec.id;
  emit('render');
  emit('ui');
}

export function findFeatureById(id) {
  if (!id) return null;
  for (const poly of state.doc.polygons) if (poly.id === id) return { collection: 'polygons', item: poly };
  for (const line of state.doc.polylines) if (line.id === id) return { collection: 'polylines', item: line };
  for (const pt of state.doc.points) if (pt.id === id) return { collection: 'points', item: pt };
  for (const lb of state.doc.labels) if (lb.id === id) return { collection: 'labels', item: lb };
  return null;
}
