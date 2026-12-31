/**
 * MapDocument -> standard GeoJSON FeatureCollection exporter.
 */

export function exportMapToGeoJson(doc) {
  const features = [];

  for (const poly of doc.polygons || []) {
    const ring = poly.points.map(([x, y]) => [x, doc.height - y]);
    if (ring.length >= 3) {
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
    }
    features.push({
      type: 'Feature',
      id: poly.id,
      properties: { kind: poly.kind, name: poly.name || '', seed: poly.seed, ...(poly.props || {}) },
      geometry: { type: 'Polygon', coordinates: [ring] },
    });
  }

  for (const line of doc.polylines || []) {
    features.push({
      type: 'Feature',
      id: line.id,
      properties: { kind: line.kind, name: line.name || '', seed: line.seed, ...(line.props || {}) },
      geometry: { type: 'LineString', coordinates: line.points.map(([x, y]) => [x, doc.height - y]) },
    });
  }

  for (const pt of doc.points || []) {
    features.push({
      type: 'Feature',
      id: pt.id,
      properties: { kind: pt.kind, name: pt.name || '', seed: pt.seed, ...(pt.props || {}) },
      geometry: { type: 'Point', coordinates: [pt.x, doc.height - pt.y] },
    });
  }

  return {
    type: 'FeatureCollection',
    name: doc.title || 'MapBuilder Export',
    properties: {
      width: doc.width,
      height: doc.height,
      styleId: doc.styleId,
      seed: doc.seed,
      coordinateSpace: 'pixel',
      yAxis: 'up',
    },
    features,
  };
}
