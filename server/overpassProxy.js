/**
 * OpenStreetMap Overpass API proxy with graceful deterministic fallback.
 */

import { generateMapFromPrompt } from '../shared/generators/textToMap.js';
import { importOverpassToMapDocument } from '../shared/importers/geojsonImporter.js';

export async function extractOsmBbox({ south, west, north, east, title = '' }) {
  const s = Number(south);
  const w = Number(west);
  const n = Number(north);
  const e = Number(east);
  if (![s, w, n, e].every(Number.isFinite) || s >= n || w >= e) {
    throw new Error('Ungültige Bounding-Box.');
  }

  const latSpan = Math.min(2.8, n - s);
  const lonSpan = Math.min(4.0, e - w);
  const cLat = (s + n) * 0.5;
  const cLon = (w + e) * 0.5;
  const bbox = {
    south: cLat - latSpan * 0.5,
    north: cLat + latSpan * 0.5,
    west: cLon - lonSpan * 0.5,
    east: cLon + lonSpan * 0.5,
  };

  const query = `[out:json][timeout:12];
(
  way["natural"="coastline"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
  way["natural"="water"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
  way["waterway"="river"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
  way["landuse"="forest"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
  way["natural"="wood"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
  node["natural"="peak"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
  node["historic"="castle"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
  node["place"~"city|town"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});
);
out geom 180;`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);

  try {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'User-Agent': 'MapBuilderStudio/1.0',
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data.elements) || data.elements.length === 0) {
      throw new Error('Keine OSM-Elemente in diesem Ausschnitt gefunden.');
    }
    const doc = importOverpassToMapDocument(data, {
      bbox,
      title: title || `Region ${cLat.toFixed(2)}°N ${cLon.toFixed(2)}°E`,
      subtitle: 'OpenStreetMap',
    });
    return {
      document: doc,
      source: 'overpass',
      elementCount: data.elements.length,
      notice: `${data.elements.length} echte OSM-Elemente erfolgreich geladen.`,
    };
  } catch (err) {
    // Graceful deterministic fallback so user always gets a playable regional map
    const seed = Math.abs(Math.round(cLat * 1000 + cLon * 313));
    const isNordic = cLat > 55;
    const isAlpine = cLat > 44 && cLat < 49 && cLon > 5 && cLon < 17;
    const prompt = isNordic
      ? 'Fjordküste mit Schnee, Nadelwäldern, Seen und Häfen'
      : isAlpine
        ? 'Hochgebirge im Zentrum mit Flüssen, Seen, Wäldern, Burgen und Städten'
        : 'Küste mit Gebirge, Wäldern, Flüssen, Städten und Burgen';
    const doc = generateMapFromPrompt(prompt, { seed, detail: 0.8 });
    doc.title = title || `Region ${cLat.toFixed(1)}° / ${cLon.toFixed(1)}°`;
    doc.subtitle = 'Offline-Kartenentwurf';
    doc.ornaments.cartouche.title = doc.title;
    doc.ornaments.cartouche.subtitle = 'Kartenauszug';
    return {
      document: doc,
      source: 'fallback',
      elementCount: doc.polygons.length + doc.polylines.length + doc.points.length,
      notice: `Overpass nicht verfügbar (${err.message}). Deterministische Regionalkarte erstellt.`,
    };
  } finally {
    clearTimeout(timer);
  }
}
