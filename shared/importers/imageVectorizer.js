/**
 * Pure JS Image RGBA -> MapDocument Vectorizer.
 * Supports 4 tuned modes: 'sketch', 'maps_screenshot', 'atlas_photo', 'color_key'.
 * Zero external deps — runs identically in Node.js (tests) and the Browser.
 */

import { clamp, polygonArea, simplifyPath, smoothPolygon } from '../math/prng.js';
import { DEFAULT_HEIGHT, DEFAULT_WIDTH, createEmptyMapDocument, normalizeMapDocument } from '../schema/mapDocument.js';

function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) * 0.5;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

/**
 * Classifies each grid cell into semantic terrain classes:
 * 0 = ocean/water, 1 = land, 2 = forest, 3 = mountain, 4 = snow, 5 = lake
 */
function classifyPixel(r, g, b, mode, sensitivity) {
  const [h, s, l] = rgbToHsl(r, g, b);
  const threshBias = (sensitivity - 0.5) * 0.2;

  if (mode === 'sketch') {
    if (l < 0.42 + threshBias) return 3; // dark ink stroke / mountain ridge
    if (b > r + 20 && b > g + 10) return 0;
    if (g > r + 15 && g > b + 12) return 2;
    return 1;
  }

  if (mode === 'color_key') {
    if (b > r + 35 && b > g + 15) return 0; // blue = water
    if (g > r + 25 && g > b + 20) return 2; // green = forest
    if (l > 0.86 && s < 0.18) return 4;     // white = snow
    if (l < 0.42 || (s < 0.22 && l < 0.6)) return 3; // dark/grey = mountain
    return 1; // warm/tan/yellow = land
  }

  if (mode === 'maps_screenshot') {
    if (h >= 180 && h <= 245 && s > 0.14 && l > 0.3 && l < 0.92) return 0; // maps blue water
    if (h >= 75 && h <= 165 && s > 0.12 && l > 0.25 && l < 0.86) return 2; // maps green parks/forest
    if (l > 0.9 && s < 0.14) return 4; // snow
    if (l < 0.42) return 3;
    return 1;
  }

  // 'atlas_photo' (handles parchment maps like Middle-earth as well as classic atlases)
  if (b > r + 18 && b > g + 5 && s > 0.1) return 0; // classic atlas blue water
  if (l < 0.33 + threshBias) return 3; // dark ink mountains/clusters
  if (g > r + 8 && g > b + 16 && s > 0.12) return 2; // green vegetation
  if (h >= 34 && h <= 68 && l >= 0.34 && l <= 0.64 && s > 0.2) return 2; // parchment olive forest wash
  if (l > 0.88 && s < 0.16) return 4; // snow/highlight
  if (l < 0.56 - threshBias * 0.5 && s < 0.26) return 3; // mountain mid-shadow
  return 1;
}

/**
 * Connected component labeling + boundary polygon extraction on binary mask.
 */
function extractPolygonsFromMask(mask, gw, gh, minCells, targetW, targetH, pad) {
  const visited = new Uint8Array(gw * gh);
  const components = [];
  const scaleX = (targetW - pad * 2) / gw;
  const scaleY = (targetH - pad * 2) / gh;

  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const idx = y * gw + x;
      if (!mask[idx] || visited[idx]) continue;

      const queue = [idx];
      visited[idx] = 1;
      const cells = [];
      let minX = gw;
      let maxX = 0;
      let minY = gh;
      let maxY = 0;

      for (let q = 0; q < queue.length; q++) {
        const ci = queue[q];
        const cx = ci % gw;
        const cy = (ci - cx) / gw;
        cells.push([cx, cy]);
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const neighbors = [
          cx > 0 ? ci - 1 : -1,
          cx < gw - 1 ? ci + 1 : -1,
          cy > 0 ? ci - gw : -1,
          cy < gh - 1 ? ci + gw : -1,
        ];
        for (const ni of neighbors) {
          if (ni >= 0 && mask[ni] && !visited[ni]) {
            visited[ni] = 1;
            queue.push(ni);
          }
        }
      }

      if (cells.length < minCells) continue;

      // Trace outer boundary via directed edge segments around component pixels
      const cellSet = new Set(cells.map(([cx, cy]) => cy * gw + cx));
      const edges = new Map();
      const addEdge = (x1, y1, x2, y2) => {
        const k = `${x1},${y1}`;
        if (!edges.has(k)) edges.set(k, []);
        edges.get(k).push([x2, y2]);
      };

      for (const [cx, cy] of cells) {
        if (cy === 0 || !cellSet.has((cy - 1) * gw + cx)) addEdge(cx, cy, cx + 1, cy);
        if (cx === gw - 1 || !cellSet.has(cy * gw + cx + 1)) addEdge(cx + 1, cy, cx + 1, cy + 1);
        if (cy === gh - 1 || !cellSet.has((cy + 1) * gw + cx)) addEdge(cx + 1, cy + 1, cx, cy + 1);
        if (cx === 0 || !cellSet.has(cy * gw + cx - 1)) addEdge(cx, cy + 1, cx, cy);
      }

      // Walk the longest closed boundary loop
      let bestLoop = [];
      for (const [startKey, targets] of edges.entries()) {
        while (targets.length > 0) {
          const [sx, sy] = startKey.split(',').map(Number);
          const loop = [[sx, sy]];
          let cur = targets.pop();
          let guard = 0;
          while ((cur[0] !== sx || cur[1] !== sy) && guard++ < 25000) {
            loop.push(cur);
            const nextList = edges.get(`${cur[0]},${cur[1]}`);
            if (!nextList || nextList.length === 0) break;
            cur = nextList.pop();
          }
          if (loop.length > bestLoop.length) bestLoop = loop;
        }
      }

      if (bestLoop.length >= 4) {
        const mapped = bestLoop.map(([px, py]) => [pad + px * scaleX, pad + py * scaleY]);
        const cx = pad + ((minX + maxX + 1) * 0.5) * scaleX;
        const cy = pad + ((minY + maxY + 1) * 0.5) * scaleY;
        components.push({
          points: mapped,
          area: cells.length,
          centroid: [cx, cy],
          bounds: { minX, maxX, minY, maxY },
        });
      }
    }
  }

  return components.sort((a, b) => b.area - a.area);
}

/**
 * Downsamples RGBA buffer into grid and vectorizes into MapDocument.
 */
export function vectorizeImageData(rgba, width, height, options = {}) {
  const mode = options.mode || 'atlas_photo';
  const sensitivity = clamp(Number(options.sensitivity ?? 0.5), 0.1, 0.95);
  const smoothing = clamp(Math.round(Number(options.smoothing ?? 2)), 0, 3);
  const gw = Math.min(128, Math.max(48, Math.round(Number(options.gridWidth) || 112)));
  const gh = Math.max(36, Math.round((gw * height) / Math.max(1, width)));

  const grid = new Uint8Array(gw * gh);
  const cellW = width / gw;
  const cellH = height / gh;

  for (let gy = 0; gy < gh; gy++) {
    const sy = Math.min(height - 1, Math.floor((gy + 0.5) * cellH));
    for (let gx = 0; gx < gw; gx++) {
      const sx = Math.min(width - 1, Math.floor((gx + 0.5) * cellW));
      const idx = (sy * width + sx) * 4;
      grid[gy * gw + gx] = classifyPixel(rgba[idx], rgba[idx + 1], rgba[idx + 2], mode, sensitivity);
    }
  }

  // Majority pass to remove single-pixel speckles
  const clean = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const counts = [0, 0, 0, 0, 0, 0];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = clamp(x + dx, 0, gw - 1);
          const ny = clamp(y + dy, 0, gh - 1);
          counts[grid[ny * gw + nx]]++;
        }
      }
      let best = grid[y * gw + x];
      let bestC = -1;
      for (let c = 0; c < counts.length; c++) {
        if (counts[c] > bestC) {
          bestC = counts[c];
          best = c;
        }
      }
      clean[y * gw + x] = best;
    }
  }

  const landMask = new Uint8Array(gw * gh);
  const forestMask = new Uint8Array(gw * gh);
  const mountainMask = new Uint8Array(gw * gh);
  const snowMask = new Uint8Array(gw * gh);
  const waterMask = new Uint8Array(gw * gh);

  let waterCount = 0;
  for (let i = 0; i < gw * gh; i++) {
    const c = clean[i];
    if (c === 0) {
      waterMask[i] = 1;
      waterCount++;
    } else {
      landMask[i] = 1;
      if (c === 2) forestMask[i] = 1;
      if (c === 3) mountainMask[i] = 1;
      if (c === 4) snowMask[i] = 1;
    }
  }

  const pad = 34;
  const simplifyTol = Math.max(1.8, (3 - smoothing) * 0.9 + 2.2);

  const doc = createEmptyMapDocument({
    title: options.title || 'Vektorisierte Karte',
    subtitle: `Modus: ${mode}`,
    source: `image_${mode}`,
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
    styleId: options.styleId || 'tolkien-parchment',
  });

  // For sketch / parchment-dominant maps without blue ocean, invert border-connected land fallback nicely
  const landRatio = 1 - waterCount / (gw * gh);
  const lands = extractPolygonsFromMask(landMask, gw, gh, 24, DEFAULT_WIDTH, DEFAULT_HEIGHT, pad);

  if (lands.length > 0 && landRatio < 0.96) {
    lands.slice(0, 18).forEach((comp, i) => {
      const simplified = simplifyPath(comp.points, simplifyTol);
      const pts = smoothing > 0 ? smoothPolygon(simplified, smoothing) : simplified;
      if (pts.length >= 3 && polygonArea(pts) > 120) {
        doc.polygons.push({
          id: `vec-land-${i}`,
          kind: 'landmass',
          name: i === 0 ? 'Hauptland' : `Insel ${i}`,
          points: pts,
          props: { elevation: 0.5, coastalRipples: true },
        });
      }
    });
  } else {
    // Full-frame landmass if image is predominantly paper/land
    doc.polygons.push({
      id: 'vec-land-frame',
      kind: 'landmass',
      name: 'Kartenfläche',
      points: [[42, 42], [DEFAULT_WIDTH - 42, 42], [DEFAULT_WIDTH - 42, DEFAULT_HEIGHT - 42], [42, DEFAULT_HEIGHT - 42]],
      props: { elevation: 0.45, coastalRipples: false },
    });
  }

  const forests = extractPolygonsFromMask(forestMask, gw, gh, 10, DEFAULT_WIDTH, DEFAULT_HEIGHT, pad);
  forests.slice(0, 26).forEach((comp, i) => {
    const simplified = simplifyPath(comp.points, simplifyTol);
    const pts = smoothing > 0 ? smoothPolygon(simplified, Math.min(2, smoothing)) : simplified;
    if (pts.length >= 3 && polygonArea(pts) > 90) {
      doc.polygons.push({
        id: `vec-for-${i}`,
        kind: 'forest',
        name: `Wald ${i + 1}`,
        points: pts,
        props: { density: 0.9, subtype: mode === 'atlas_photo' ? 'dark' : 'mixed' },
      });
    }
  });

  const snows = extractPolygonsFromMask(snowMask, gw, gh, 14, DEFAULT_WIDTH, DEFAULT_HEIGHT, pad);
  snows.slice(0, 12).forEach((comp, i) => {
    const simplified = simplifyPath(comp.points, simplifyTol + 0.6);
    const pts = smoothing > 0 ? smoothPolygon(simplified, 1) : simplified;
    if (pts.length >= 3 && polygonArea(pts) > 150 && polygonArea(pts) < 350000) {
      doc.polygons.push({
        id: `vec-snow-${i}`,
        kind: 'snow',
        name: `Schnee ${i + 1}`,
        points: pts,
        props: { density: 0.8 },
      });
    }
  });

  const mountains = extractPolygonsFromMask(mountainMask, gw, gh, 9, DEFAULT_WIDTH, DEFAULT_HEIGHT, pad);
  mountains.slice(0, 22).forEach((comp, i) => {
    const wCells = comp.bounds.maxX - comp.bounds.minX;
    const hCells = comp.bounds.maxY - comp.bounds.minY;
    const scaleX = (DEFAULT_WIDTH - pad * 2) / gw;
    const scaleY = (DEFAULT_HEIGHT - pad * 2) / gh;
    if (wCells > hCells * 1.5 || hCells > wCells * 1.5) {
      // elongated cluster -> mountain ridge spine
      const p1 = wCells >= hCells
        ? [pad + comp.bounds.minX * scaleX, comp.centroid[1]]
        : [comp.centroid[0], pad + comp.bounds.minY * scaleY];
      const p2 = wCells >= hCells
        ? [pad + comp.bounds.maxX * scaleX, comp.centroid[1]]
        : [comp.centroid[0], pad + comp.bounds.maxY * scaleY];
      doc.polylines.push({
        id: `vec-ridge-${i}`,
        kind: 'mountain_ridge',
        name: `Gebirgskamm ${i + 1}`,
        points: [p1, comp.centroid, p2],
        props: { height: 0.95, peakSpacing: 22, snow: false, foothills: true },
      });
    } else if (comp.area < 18) {
      doc.points.push({
        id: `vec-peak-${i}`,
        kind: 'peak',
        name: '',
        x: comp.centroid[0],
        y: comp.centroid[1],
        props: { size: 1.0, snow: false },
      });
    } else {
      const simplified = simplifyPath(comp.points, simplifyTol + 0.5);
      const pts = smoothing > 0 ? smoothPolygon(simplified, 1) : simplified;
      if (pts.length >= 3) {
        doc.polygons.push({
          id: `vec-mtn-${i}`,
          kind: 'mountain_range',
          name: `Bergland ${i + 1}`,
          points: pts,
          props: { elevation: 0.85, density: 0.8 },
        });
      }
    }
  });

  // Detect inland lakes when land surrounds water
  if (lands.length > 0 && landRatio >= 0.35) {
    const waters = extractPolygonsFromMask(waterMask, gw, gh, 8, DEFAULT_WIDTH, DEFAULT_HEIGHT, pad);
    waters.forEach((comp, i) => {
      const touchesEdge =
        comp.bounds.minX <= 1 || comp.bounds.minY <= 1 ||
        comp.bounds.maxX >= gw - 2 || comp.bounds.maxY >= gh - 2;
      if (!touchesEdge && comp.area < gw * gh * 0.12) {
        const simplified = simplifyPath(comp.points, simplifyTol);
        const pts = smoothing > 0 ? smoothPolygon(simplified, 1) : simplified;
        if (pts.length >= 3) {
          doc.polygons.push({
            id: `vec-lake-${i}`,
            kind: 'lake',
            name: `See ${i + 1}`,
            points: pts,
            props: { depth: 0.6 },
          });
        }
      }
    });
  }

  doc.ornaments.cartouche.title = doc.title;
  doc.ornaments.cartouche.subtitle = 'Bild-Vektorisierung';

  const normalized = normalizeMapDocument(doc);
  return {
    document: normalized,
    stats: {
      polygons: normalized.polygons.length,
      polylines: normalized.polylines.length,
      points: normalized.points.length,
      landRatio: Math.round(landRatio * 100),
      mode,
    },
  };
}
