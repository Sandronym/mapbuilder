/**
 * GeoJSON and Overpass API JSON -> MapDocument converter.
 * Projects lon/lat using aspect-preserving Web Mercator into the canonical 1200x720 canvas.
 */

import { simplifyPath } from '../math/prng.js';
import { DEFAULT_HEIGHT, DEFAULT_WIDTH, createEmptyMapDocument, normalizeMapDocument } from '../schema/mapDocument.js';

function mercatorY(lat) {
  const rad = Math.max(-85, Math.min(85, lat)) * (Math.PI / 180);
  return Math.log(Math.tan(Math.PI / 4 + rad / 2));
}

function makeProjector(coords, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT, pad = 42) {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minMy = Infinity;
  let maxMy = -Infinity;

  for (const [lon, lat] of coords) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    const my = mercatorY(lat);
    if (my < minMy) minMy = my;
    if (my > maxMy) maxMy = my;
  }

  if (!Number.isFinite(minLon) || maxLon - minLon < 1e-6 || maxMy - minMy < 1e-6) {
    return (lon, lat) => [width / 2, height / 2];
  }

  const lonSpan = maxLon - minLon;
  const mySpan = maxMy - minMy;
  const radSpanX = lonSpan * (Math.PI / 180);
  const scale = Math.min((width - pad * 2) / radSpanX, (height - pad * 2) / mySpan);
  const drawnW = radSpanX * scale;
  const drawnH = mySpan * scale;
  const offX = (width - drawnW) * 0.5;
  const offY = (height - drawnH) * 0.5;

  return (lon, lat) => {
    const x = offX + (lon - minLon) * (Math.PI / 180) * scale;
    const y = offY + (maxMy - mercatorY(lat)) * scale;
    return [x, y];
  };
}

function classifyTags(props = {}, geomType = 'polygon') {
  const p = props || {};
  const kindHint = String(p.kind || p.type || p.layer || '').toLowerCase();
  if (kindHint) {
    if (['landmass', 'lake', 'forest', 'mountain_range', 'hills', 'marsh', 'snow', 'desert', 'wasteland', 'grassland'].includes(kindHint) && geomType === 'polygon') return kindHint;
    if (['river', 'mountain_ridge', 'road', 'trail', 'sea_route', 'border'].includes(kindHint) && geomType === 'polyline') return kindHint;
    if (['capital', 'city', 'town', 'village', 'castle', 'fortress', 'tower', 'ruins', 'port', 'peak', 'volcano', 'ship', 'sea_monster'].includes(kindHint) && geomType === 'point') return kindHint;
  }

  if (geomType === 'polygon') {
    if (p.natural === 'water' || p.water || p.landuse === 'reservoir') return 'lake';
    if (p.natural === 'wood' || p.landuse === 'forest' || p.natural === 'scrub') return 'forest';
    if (p.natural === 'wetland') return 'marsh';
    if (p.natural === 'glacier' || p.natural === 'snow') return 'snow';
    if (p.natural === 'sand' || p.natural === 'desert') return 'desert';
    if (p.natural === 'bare_rock' || p.natural === 'scree') return 'mountain_range';
    if (p.landuse === 'meadow' || p.landuse === 'grass') return 'grassland';
    return 'landmass';
  }
  if (geomType === 'polyline') {
    if (p.waterway || p.natural === 'water') return 'river';
    if (p.natural === 'ridge' || p.natural === 'cliff' || p.natural === 'arete') return 'mountain_ridge';
    if (p.boundary === 'administrative') return 'border';
    if (p.highway === 'path' || p.highway === 'track') return 'trail';
    return 'road';
  }
  if (p.natural === 'volcano') return 'volcano';
  if (p.natural === 'peak') return 'peak';
  if (p.historic === 'castle') return 'castle';
  if (p.historic === 'ruins') return 'ruins';
  if (p.man_made === 'tower') return 'tower';
  if (p.place === 'city') return 'city';
  if (p.place === 'town') return 'town';
  if (p.place === 'village' || p.place === 'hamlet') return 'village';
  if (p.harbour || p.amenity === 'ferry_terminal') return 'port';
  return 'town';
}

export function importGeoJsonToMapDocument(input, options = {}) {
  const data = typeof input === 'string' ? JSON.parse(input) : input;
  if (!data || typeof data !== 'object') {
    throw new Error('Ungültige GeoJSON-Daten.');
  }

  // Handle Overpass API response seamlessly
  if (Array.isArray(data.elements)) {
    return importOverpassToMapDocument(data, options);
  }

  const features = data.type === 'FeatureCollection'
    ? data.features || []
    : data.type === 'Feature'
      ? [data]
      : [{ type: 'Feature', properties: {}, geometry: data }];

  const allCoords = [];
  const collect = (c) => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === 'number' && typeof c[1] === 'number') {
      allCoords.push(c);
    } else {
      for (const child of c) collect(child);
    }
  };
  for (const f of features) collect(f?.geometry?.coordinates);

  // Exports produced by MapBuilder carry pixel-space coordinates (y-up) in
  // top-level properties. Re-import those 1:1 instead of treating them as
  // WGS84 lon/lat (which collapsed everything onto the equator).
  const propsMeta = data.properties && typeof data.properties === 'object' ? data.properties : {};
  const srcW = Number(propsMeta.width) > 0 ? Number(propsMeta.width) : null;
  const srcH = Number(propsMeta.height) > 0 ? Number(propsMeta.height) : null;
  const looksPixelRange = allCoords.length > 0 && allCoords.every(([x, y]) => {
    const nx = Number(x);
    const ny = Number(y);
    return Number.isFinite(nx) && Number.isFinite(ny)
      && Math.abs(nx) <= Math.max(100000, (srcW || 0) * 2)
      && Math.abs(ny) <= Math.max(100000, (srcH || 0) * 2)
      && (Math.abs(nx) > 180 || Math.abs(ny) > 90 || nx >= 0);
  });
  const isPixelSpace = propsMeta.coordinateSpace === 'pixel'
    || (srcW && srcH && looksPixelRange && allCoords.some(([x, y]) => Math.abs(x) > 180 || Math.abs(y) > 90));
  const project = isPixelSpace
    ? (() => {
        const pw = srcW || DEFAULT_WIDTH;
        const ph = srcH || DEFAULT_HEIGHT;
        const sx = DEFAULT_WIDTH / pw;
        const sy = DEFAULT_HEIGHT / ph;
        const yUp = propsMeta.yAxis !== 'down';
        return (x, y) => [Number(x) * sx, yUp ? (ph - Number(y)) * sy : Number(y) * sy];
      })()
    : makeProjector(allCoords);
  const doc = createEmptyMapDocument({
    title: options.title || propsMeta.name || (typeof data.name === 'string' ? data.name : '') || 'GeoJSON Karte',
    subtitle: 'Kartendaten-Import',
    source: 'geojson_import',
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
    styleId: options.styleId || 'tolkien-parchment',
  });

  features.forEach((f, idx) => {
    const geom = f?.geometry;
    if (!geom) return;
    const props = f.properties || {};
    const name = props.name || props.title || '';

    if (geom.type === 'Polygon' && Array.isArray(geom.coordinates?.[0])) {
      const pts = simplifyPath(geom.coordinates[0].map(([lon, lat]) => project(lon, lat)), 1.4);
      if (pts.length >= 3) {
        doc.polygons.push({ id: `gj_poly_${idx}`, kind: classifyTags(props, 'polygon'), name, points: pts, props: {} });
      }
    } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
      geom.coordinates.forEach((poly, pIdx) => {
        if (!Array.isArray(poly?.[0])) return;
        const pts = simplifyPath(poly[0].map(([lon, lat]) => project(lon, lat)), 1.4);
        if (pts.length >= 3) {
          doc.polygons.push({ id: `gj_mpoly_${idx}_${pIdx}`, kind: classifyTags(props, 'polygon'), name, points: pts, props: {} });
        }
      });
    } else if (geom.type === 'LineString' && Array.isArray(geom.coordinates)) {
      const pts = simplifyPath(geom.coordinates.map(([lon, lat]) => project(lon, lat)), 1.2);
      if (pts.length >= 2) {
        doc.polylines.push({ id: `gj_line_${idx}`, kind: classifyTags(props, 'polyline'), name, points: pts, props: {} });
      }
    } else if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)) {
      geom.coordinates.forEach((line, lIdx) => {
        const pts = simplifyPath(line.map(([lon, lat]) => project(lon, lat)), 1.2);
        if (pts.length >= 2) {
          doc.polylines.push({ id: `gj_mline_${idx}_${lIdx}`, kind: classifyTags(props, 'polyline'), name, points: pts, props: {} });
        }
      });
    } else if (geom.type === 'Point' && Array.isArray(geom.coordinates)) {
      const [x, y] = project(geom.coordinates[0], geom.coordinates[1]);
      doc.points.push({ id: `gj_pt_${idx}`, kind: classifyTags(props, 'point'), name, x, y, props: {} });
    }
  });

  return normalizeMapDocument(doc);
}

export function importOverpassToMapDocument(overpassData, options = {}) {
  const elements = Array.isArray(overpassData?.elements) ? overpassData.elements : [];
  const nodeMap = new Map();
  const allCoords = [];

  for (const el of elements) {
    if (el.type === 'node' && Number.isFinite(el.lon) && Number.isFinite(el.lat)) {
      nodeMap.set(el.id, [el.lon, el.lat]);
      allCoords.push([el.lon, el.lat]);
    } else if (Array.isArray(el.geometry)) {
      for (const g of el.geometry) {
        if (Number.isFinite(g.lon) && Number.isFinite(g.lat)) allCoords.push([g.lon, g.lat]);
      }
    }
  }

  if (options.bbox) {
    allCoords.push([options.bbox.west, options.bbox.south], [options.bbox.east, options.bbox.north]);
  }

  const project = makeProjector(allCoords);
  const doc = createEmptyMapDocument({
    title: options.title || 'OSM Ausschnitt',
    subtitle: options.subtitle || 'OpenStreetMap',
    source: 'osm_overpass',
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
    styleId: options.styleId || 'tolkien-parchment',
  });

  // Base landmass framing the map if coastlines aren't closed polygons
  doc.polygons.push({
    id: 'osm-base-land',
    kind: 'landmass',
    name: 'Kartenregion',
    points: [[38, 34], [1162, 34], [1162, 686], [38, 686]],
    props: { elevation: 0.45, coastalRipples: false },
  });

  for (const el of elements) {
    const tags = el.tags || {};
    const name = tags.name || tags['name:de'] || '';
    if (el.type === 'node' && (tags.place || tags.natural === 'peak' || tags.natural === 'volcano' || tags.historic)) {
      const [x, y] = project(el.lon, el.lat);
      doc.points.push({
        id: `osm_n_${el.id}`,
        kind: classifyTags(tags, 'point'),
        name,
        x,
        y,
        props: {},
      });
    } else if (el.type === 'way') {
      const rawCoords = Array.isArray(el.geometry)
        ? el.geometry.map((g) => [g.lon, g.lat])
        : Array.isArray(el.nodes)
          ? el.nodes.map((nid) => nodeMap.get(nid)).filter(Boolean)
          : [];
      if (rawCoords.length < 2) continue;
      const pts = simplifyPath(rawCoords.map(([lon, lat]) => project(lon, lat)), 1.5);
      const isClosed = pts.length >= 4 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 8;

      if (isClosed && (tags.natural === 'water' || tags.natural === 'wood' || tags.landuse === 'forest' || tags.natural === 'wetland' || tags.natural === 'glacier' || tags.natural === 'sand')) {
        doc.polygons.push({
          id: `osm_w_${el.id}`,
          kind: classifyTags(tags, 'polygon'),
          name,
          points: pts,
          props: {},
        });
      } else if (tags.waterway || tags.highway || tags.natural === 'coastline' || tags.natural === 'ridge') {
        doc.polylines.push({
          id: `osm_w_${el.id}`,
          kind: tags.natural === 'coastline' ? 'border' : classifyTags(tags, 'polyline'),
          name,
          points: pts,
          props: {},
        });
      }
    }
  }

  return normalizeMapDocument(doc);
}
