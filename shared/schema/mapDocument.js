/**
 * Canonical Vector IR (MapDocument v1) and Element Catalog.
 * Defines the background semantic vector data independent of visual style.
 */

export const DEFAULT_WIDTH = 1200;
export const DEFAULT_HEIGHT = 720;

export const LAYER_GROUPS = [
  { id: 'landmasses', label: 'Landmassen', icon: 'island' },
  { id: 'ripples', label: 'Meereswellen', icon: 'waves' },
  { id: 'biomes', label: 'Biome & Boden', icon: 'biome' },
  { id: 'lakes', label: 'Seen & Binnengewässer', icon: 'lake' },
  { id: 'rivers', label: 'Flüsse & Bäche', icon: 'river' },
  { id: 'roads', label: 'Straßen & Routen', icon: 'road' },
  { id: 'hills', label: 'Hügel & Anhöhen', icon: 'hills' },
  { id: 'forests', label: 'Wälder & Haine', icon: 'forest' },
  { id: 'mountains', label: 'Gebirge & Kämme', icon: 'mountain' },
  { id: 'settlements', label: 'Städte, Burgen & Symbole', icon: 'castle' },
  { id: 'labels', label: 'Beschriftungen', icon: 'text' },
  { id: 'ornaments', label: 'Rahmen, Kartusche & Kompass', icon: 'compass' },
];

export const ELEMENT_CATALOG = {
  // Polygons (Flächen)
  landmass: {
    geometry: 'polygon',
    label: 'Landmasse',
    layer: 'landmasses',
    color: '#c9a66b',
    defaultProps: { elevation: 0.4, coastalRipples: true },
  },
  lake: {
    geometry: 'polygon',
    label: 'See',
    layer: 'lakes',
    color: '#4e8ea8',
    defaultProps: { depth: 0.5 },
  },
  forest: {
    geometry: 'polygon',
    label: 'Wald',
    layer: 'forests',
    color: '#4a7043',
    defaultProps: { density: 0.85, subtype: 'mixed' },
  },
  mountain_range: {
    geometry: 'polygon',
    label: 'Gebirgszone',
    layer: 'mountains',
    color: '#7d6c5d',
    defaultProps: { elevation: 0.85, density: 0.8, snowLine: 0.78 },
  },
  hills: {
    geometry: 'polygon',
    label: 'Hügel',
    layer: 'hills',
    color: '#a3895d',
    defaultProps: { density: 0.7 },
  },
  marsh: {
    geometry: 'polygon',
    label: 'Sumpf / Moor',
    layer: 'biomes',
    color: '#5b6f59',
    defaultProps: { density: 0.7 },
  },
  snow: {
    geometry: 'polygon',
    label: 'Schnee & Eis',
    layer: 'biomes',
    color: '#dde6ee',
    defaultProps: { density: 0.8 },
  },
  desert: {
    geometry: 'polygon',
    label: 'Wüste & Dünen',
    layer: 'biomes',
    color: '#d8b46e',
    defaultProps: { density: 0.75 },
  },
  wasteland: {
    geometry: 'polygon',
    label: 'Ödland / Asche',
    layer: 'biomes',
    color: '#6b5748',
    defaultProps: { density: 0.7 },
  },
  grassland: {
    geometry: 'polygon',
    label: 'Grasland / Ebene',
    layer: 'biomes',
    color: '#9db17c',
    defaultProps: { density: 0.5 },
  },

  // Polylines (Linien)
  river: {
    geometry: 'polyline',
    label: 'Fluss',
    layer: 'rivers',
    color: '#3f7da0',
    defaultProps: { width: 1.8, mouthWidth: 4.8, taper: true },
  },
  mountain_ridge: {
    geometry: 'polyline',
    label: 'Gebirgskamm',
    layer: 'mountains',
    color: '#5f4938',
    defaultProps: { height: 1.0, peakSpacing: 26, snow: false, foothills: true },
  },
  road: {
    geometry: 'polyline',
    label: 'Straße',
    layer: 'roads',
    color: '#9a5b32',
    defaultProps: { width: 1.4, style: 'dashed' },
  },
  trail: {
    geometry: 'polyline',
    label: 'Pfad / Weg',
    layer: 'roads',
    color: '#7c624a',
    defaultProps: { width: 1.0, style: 'dotted' },
  },
  sea_route: {
    geometry: 'polyline',
    label: 'Seeroute',
    layer: 'roads',
    color: '#466882',
    defaultProps: { width: 1.2, style: 'dotted' },
  },
  border: {
    geometry: 'polyline',
    label: 'Grenze',
    layer: 'roads',
    color: '#a33a2b',
    defaultProps: { width: 1.5, style: 'dashdot' },
  },
  curved_label: {
    geometry: 'polyline',
    label: 'Gebogener Text',
    layer: 'labels',
    color: '#b8860b',
    defaultProps: { fontSize: 16, tracking: 3, role: 'region' },
  },

  // Points (Punkte)
  capital: {
    geometry: 'point',
    label: 'Hauptstadt',
    layer: 'settlements',
    color: '#b82a2a',
    defaultProps: { size: 1.25 },
  },
  city: {
    geometry: 'point',
    label: 'Stadt',
    layer: 'settlements',
    color: '#c94c2c',
    defaultProps: { size: 1.05 },
  },
  town: {
    geometry: 'point',
    label: 'Marktflecken',
    layer: 'settlements',
    color: '#d97a2b',
    defaultProps: { size: 0.9 },
  },
  village: {
    geometry: 'point',
    label: 'Dorf',
    layer: 'settlements',
    color: '#8f6537',
    defaultProps: { size: 0.75 },
  },
  castle: {
    geometry: 'point',
    label: 'Burg',
    layer: 'settlements',
    color: '#5a4332',
    defaultProps: { size: 1.1 },
  },
  fortress: {
    geometry: 'point',
    label: 'Festung',
    layer: 'settlements',
    color: '#3f3025',
    defaultProps: { size: 1.2 },
  },
  tower: {
    geometry: 'point',
    label: 'Turm',
    layer: 'settlements',
    color: '#6b5340',
    defaultProps: { size: 1.0 },
  },
  ruins: {
    geometry: 'point',
    label: 'Ruine',
    layer: 'settlements',
    color: '#7e7366',
    defaultProps: { size: 0.95 },
  },
  port: {
    geometry: 'point',
    label: 'Hafen',
    layer: 'settlements',
    color: '#2c6480',
    defaultProps: { size: 1.0 },
  },
  peak: {
    geometry: 'point',
    label: 'Einzelgipfel',
    layer: 'mountains',
    color: '#5c4b3c',
    defaultProps: { size: 1.15, snow: true },
  },
  volcano: {
    geometry: 'point',
    label: 'Vulkan',
    layer: 'mountains',
    color: '#a3321e',
    defaultProps: { size: 1.35, smoke: true },
  },
  ship: {
    geometry: 'point',
    label: 'Schiff',
    layer: 'settlements',
    color: '#3b4e63',
    defaultProps: { size: 1.0 },
  },
  sea_monster: {
    geometry: 'point',
    label: 'Seeungeheuer',
    layer: 'settlements',
    color: '#2d5c4e',
    defaultProps: { size: 1.0 },
  },
  label: {
    geometry: 'point',
    label: 'Beschriftung',
    layer: 'labels',
    color: '#9c7322',
    defaultProps: { fontSize: 15, role: 'region', rotation: 0 },
  },
};

export function makeId(prefix = 'f') {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-3)}`;
}

export function createEmptyMapDocument(options = {}) {
  const width = Number(options.width) || DEFAULT_WIDTH;
  const height = Number(options.height) || DEFAULT_HEIGHT;
  return {
    version: 1,
    id: options.id || makeId('map'),
    title: options.title || 'Unbenannte Karte',
    subtitle: options.subtitle || '',
    author: options.author || 'MapBuilder Studio',
    seed: Number.isFinite(options.seed) ? options.seed : 4201,
    source: options.source || 'manual',
    width,
    height,
    styleId: options.styleId || 'tolkien-parchment',
    filters: options.filters || {
      sepia: 0.08,
      warmth: 0.05,
      contrast: 1.03,
      brightness: 1.0,
      saturation: 1.0,
      vignette: 0.35,
      grain: 0.14,
      agedStains: 0.15,
      foldCreases: 0.0,
      inkCrispness: 0.0,
    },
    layersVisible: options.layersVisible || {
      landmasses: true,
      ripples: true,
      biomes: true,
      lakes: true,
      rivers: true,
      roads: true,
      hills: true,
      forests: true,
      mountains: true,
      settlements: true,
      labels: true,
      ornaments: true,
    },
    polygons: [],
    polylines: [],
    points: [],
    labels: [],
    ornaments: {
      border: true,
      cornerFlourishes: true,
      cartouche: {
        visible: true,
        x: 190,
        y: height - 155,
        width: 224,
        height: 122,
        title: options.title || 'Neue Welt',
        subtitle: options.subtitle || '',
      },
      compass: {
        visible: true,
        x: width - 92,
        y: 94,
        radius: 42,
      },
      scaleBar: {
        visible: true,
        x: width - 190,
        y: height - 56,
        unit: 'Meilen',
        maxValue: 200,
      },
    },
    updatedAt: new Date().toISOString(),
  };
}

function sanitizePointPair(p, maxW, maxH) {
  if (Array.isArray(p) && p.length >= 2) {
    const x = Number(p[0]);
    const y = Number(p[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      return [Math.max(-maxW * 0.25, Math.min(maxW * 1.25, Math.round(x * 10) / 10)),
              Math.max(-maxH * 0.25, Math.min(maxH * 1.25, Math.round(y * 10) / 10))];
    }
  } else if (p && typeof p === 'object' && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
    return [Math.round(Number(p.x) * 10) / 10, Math.round(Number(p.y) * 10) / 10];
  }
  return null;
}

export function normalizeMapDocument(raw) {
  const base = createEmptyMapDocument({
    id: raw?.id,
    title: raw?.title,
    subtitle: raw?.subtitle,
    seed: Number.isFinite(Number(raw?.seed)) ? Number(raw.seed) : 4201,
    source: raw?.source || 'manual',
    width: Number(raw?.width) > 200 ? Number(raw.width) : DEFAULT_WIDTH,
    height: Number(raw?.height) > 150 ? Number(raw.height) : DEFAULT_HEIGHT,
    styleId: typeof raw?.styleId === 'string' && raw.styleId ? raw.styleId : 'tolkien-parchment',
  });

  const w = base.width;
  const h = base.height;
  const usedIds = new Set();
  const uniqueId = (id, prefix) => {
    let candidate = typeof id === 'string' && id.trim() ? id.trim() : makeId(prefix);
    while (usedIds.has(candidate)) candidate = makeId(prefix);
    usedIds.add(candidate);
    return candidate;
  };

  if (raw?.filters && typeof raw.filters === 'object') {
    base.filters = { ...base.filters, ...raw.filters };
  }
  if (raw?.layersVisible && typeof raw.layersVisible === 'object') {
    base.layersVisible = { ...base.layersVisible, ...raw.layersVisible };
  }

  const polys = Array.isArray(raw?.polygons) ? raw.polygons : [];
  for (const poly of polys) {
    const pts = (Array.isArray(poly?.points) ? poly.points : [])
      .map((p) => sanitizePointPair(p, w, h))
      .filter(Boolean);
    if (pts.length < 3) continue;
    const kind = ELEMENT_CATALOG[poly?.kind]?.geometry === 'polygon' ? poly.kind : 'landmass';
    base.polygons.push({
      id: uniqueId(poly.id, 'poly'),
      kind,
      name: typeof poly.name === 'string' ? poly.name : '',
      seed: Number.isFinite(Number(poly.seed)) ? Number(poly.seed) : Math.floor(Math.random() * 9999),
      points: pts,
      props: { ...(ELEMENT_CATALOG[kind]?.defaultProps || {}), ...(poly.props || {}) },
    });
  }

  const lines = Array.isArray(raw?.polylines) ? raw.polylines : [];
  for (const line of lines) {
    const pts = (Array.isArray(line?.points) ? line.points : [])
      .map((p) => sanitizePointPair(p, w, h))
      .filter(Boolean);
    if (pts.length < 2) continue;
    const kind = ELEMENT_CATALOG[line?.kind]?.geometry === 'polyline' ? line.kind : 'river';
    base.polylines.push({
      id: uniqueId(line.id, 'line'),
      kind,
      name: typeof line.name === 'string' ? line.name : '',
      seed: Number.isFinite(Number(line.seed)) ? Number(line.seed) : Math.floor(Math.random() * 9999),
      points: pts,
      props: { ...(ELEMENT_CATALOG[kind]?.defaultProps || {}), ...(line.props || {}) },
    });
  }

  const ptsArr = Array.isArray(raw?.points) ? raw.points : [];
  for (const pt of ptsArr) {
    const x = Number(pt?.x ?? pt?.[0]);
    const y = Number(pt?.y ?? pt?.[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const kind = ELEMENT_CATALOG[pt?.kind]?.geometry === 'point' ? pt.kind : 'city';
    base.points.push({
      id: uniqueId(pt.id, 'pt'),
      kind,
      name: typeof pt.name === 'string' ? pt.name : '',
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      seed: Number.isFinite(Number(pt.seed)) ? Number(pt.seed) : Math.floor(Math.random() * 9999),
      props: { ...(ELEMENT_CATALOG[kind]?.defaultProps || {}), ...(pt.props || {}) },
    });
  }

  const lbls = Array.isArray(raw?.labels) ? raw.labels : [];
  for (const lb of lbls) {
    const text = typeof lb?.text === 'string' ? lb.text.trim() : '';
    if (!text) continue;
    const path = Array.isArray(lb.path)
      ? lb.path.map((p) => sanitizePointPair(p, w, h)).filter(Boolean)
      : null;
    base.labels.push({
      id: uniqueId(lb.id, 'lbl'),
      text,
      role: lb.role || 'region', // 'sea' | 'region' | 'mountain' | 'forest' | 'banner'
      x: Number.isFinite(Number(lb.x)) ? Number(lb.x) : path ? path[0][0] : w / 2,
      y: Number.isFinite(Number(lb.y)) ? Number(lb.y) : path ? path[0][1] : h / 2,
      fontSize: Number.isFinite(Number(lb.fontSize)) ? Number(lb.fontSize) : 16,
      tracking: Number.isFinite(Number(lb.tracking)) ? Number(lb.tracking) : 2.5,
      italic: Boolean(lb.italic),
      path: path && path.length >= 2 ? path : null,
      rotation: Number.isFinite(Number(lb.rotation)) ? Number(lb.rotation) : 0,
    });
  }

  if (raw?.ornaments && typeof raw.ornaments === 'object') {
    base.ornaments = {
      ...base.ornaments,
      ...raw.ornaments,
      cartouche: {
        ...base.ornaments.cartouche,
        ...(raw.ornaments.cartouche || {}),
        title: raw.ornaments.cartouche?.title ?? base.title,
        subtitle: raw.ornaments.cartouche?.subtitle ?? base.subtitle,
      },
      compass: {
        ...base.ornaments.compass,
        ...(raw.ornaments.compass || {}),
      },
      scaleBar: {
        ...base.ornaments.scaleBar,
        ...(raw.ornaments.scaleBar || {}),
      },
    };
  }

  // Persist fine-tuned style overrides alongside the document so style-lab
  // tweaks survive save/reload (kept opaque here; validated by styleSpec).
  if (raw?.styleOverride && typeof raw.styleOverride === 'object' && !Array.isArray(raw.styleOverride)) {
    try {
      base.styleOverride = JSON.parse(JSON.stringify(raw.styleOverride));
    } catch {
      // ignore non-serializable override
    }
  }

  base.updatedAt = raw?.updatedAt || new Date().toISOString();
  return base;
}

export function validateMapDocument(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object') {
    return { valid: false, errors: ['Dokument ist kein gültiges Objekt.'] };
  }
  if (doc.version !== 1) errors.push('version muss 1 sein.');
  if (!Number.isFinite(doc.width) || doc.width < 200) errors.push('width ungültig.');
  if (!Number.isFinite(doc.height) || doc.height < 150) errors.push('height ungültig.');
  if (!Array.isArray(doc.polygons)) errors.push('polygons muss ein Array sein.');
  if (!Array.isArray(doc.polylines)) errors.push('polylines muss ein Array sein.');
  if (!Array.isArray(doc.points)) errors.push('points muss ein Array sein.');
  if (!Array.isArray(doc.labels)) errors.push('labels muss ein Array sein.');

  const ids = new Set();
  for (const col of ['polygons', 'polylines', 'points', 'labels']) {
    if (!Array.isArray(doc[col])) continue;
    for (const item of doc[col]) {
      if (!item?.id) errors.push(`${col}: Element ohne id gefunden.`);
      else if (ids.has(item.id)) errors.push(`${col}: Doppelte id '${item.id}'.`);
      else ids.add(item.id);
    }
  }
  for (const poly of doc.polygons || []) {
    if (!Array.isArray(poly.points) || poly.points.length < 3) {
      errors.push(`Polygon '${poly.id}' hat weniger als 3 Punkte.`);
    }
  }
  for (const line of doc.polylines || []) {
    if (!Array.isArray(line.points) || line.points.length < 2) {
      errors.push(`Polyline '${line.id}' hat weniger als 2 Punkte.`);
    }
  }
  for (const pt of doc.points || []) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
      errors.push(`Punkt '${pt.id}' hat ungültige Koordinaten.`);
    }
  }
  return { valid: errors.length === 0, errors };
}

export function cloneMapDocument(doc) {
  return JSON.parse(JSON.stringify(doc));
}
