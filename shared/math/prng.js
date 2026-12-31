/**
 * Deterministic PRNG, 2D noise, geometry helpers, and curve smoothing.
 * Zero dependencies — runs identically in Node.js and the browser.
 */

export function hashString(str) {
  let h = 2166136261 >>> 0;
  const s = String(str ?? 'mapbuilder');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = (typeof seed === 'string' ? hashString(seed) : (seed >>> 0)) || 1337;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function hash2D(ix, iy, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function valueNoise2D(x, y, seed = 101) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);

  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);

  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
}

export function fbm2D(x, y, seed = 101, octaves = 4, lacunarity = 2.0, gain = 0.5) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, y * freq, seed + i * 977);
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return norm > 0 ? sum / norm : 0;
}

/**
 * Chaikin corner-cutting smoothing for polygons.
 */
export function smoothPolygon(points, iterations = 2) {
  if (!Array.isArray(points) || points.length < 3 || iterations <= 0) return points ? points.slice() : [];
  let pts = points.map((p) => [p[0], p[1]]);
  for (let it = 0; it < iterations; it++) {
    const next = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      next.push([lerp(a[0], b[0], 0.25), lerp(a[1], b[1], 0.25)]);
      next.push([lerp(a[0], b[0], 0.75), lerp(a[1], b[1], 0.75)]);
    }
    pts = next;
  }
  return pts;
}

/**
 * Chaikin corner-cutting smoothing for open polylines (keeps endpoints).
 */
export function smoothPolyline(points, iterations = 2) {
  if (!Array.isArray(points) || points.length < 3 || iterations <= 0) return points ? points.slice() : [];
  let pts = points.map((p) => [p[0], p[1]]);
  for (let it = 0; it < iterations; it++) {
    const next = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (i > 0) next.push([lerp(a[0], b[0], 0.25), lerp(a[1], b[1], 0.25)]);
      if (i < pts.length - 2) next.push([lerp(a[0], b[0], 0.75), lerp(a[1], b[1], 0.75)]);
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }
  return pts;
}

/**
 * Distance from point p to line segment ab.
 */
export function distToSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq, 0, 1);
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/**
 * Douglas-Peucker path simplification.
 */
export function simplifyPath(points, tolerance = 2.0) {
  if (!Array.isArray(points) || points.length <= 2) return points ? points.slice() : [];
  const tolSq = tolerance * tolerance;

  function simplifySection(pts, start, end, out) {
    let maxDistSq = 0;
    let index = start;
    const a = pts[start];
    const b = pts[end];
    for (let i = start + 1; i < end; i++) {
      const d = distToSegment(pts[i], a, b);
      const dSq = d * d;
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        index = i;
      }
    }
    if (maxDistSq > tolSq && index !== start && index !== end) {
      simplifySection(pts, start, index, out);
      out.push(pts[index]);
      simplifySection(pts, index, end, out);
    }
  }

  const out = [points[0]];
  simplifySection(points, 0, points.length - 1, out);
  out.push(points[points.length - 1]);
  return out;
}

/**
 * Catmull-Rom spline sampling for open polylines.
 */
export function sampleCatmullRom(points, samplesPerSegment = 8) {
  if (!Array.isArray(points) || points.length < 2) return points ? points.slice() : [];
  if (points.length === 2) {
    const out = [];
    for (let i = 0; i <= samplesPerSegment; i++) {
      const t = i / samplesPerSegment;
      out.push([lerp(points[0][0], points[1][0], t), lerp(points[0][1], points[1][1], t)]);
    }
    return out;
  }
  const out = [];
  const n = points.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(n - 1, i + 2)];
    for (let s = 0; s < samplesPerSegment; s++) {
      const t = s / samplesPerSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, y]);
    }
  }
  out.push([points[n - 1][0], points[n - 1][1]]);
  return out;
}

/**
 * Ray-casting point-in-polygon check.
 */
export function pointInPolygon(point, polygon) {
  if (!polygon || polygon.length < 3) return false;
  const x = point[0];
  const y = point[1];
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function polygonSignedArea(points) {
  if (!points || points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum * 0.5;
}

export function polygonArea(points) {
  return Math.abs(polygonSignedArea(points));
}

export function polygonCentroid(points) {
  if (!points || points.length === 0) return [0, 0];
  if (points.length < 3) {
    let sx = 0;
    let sy = 0;
    for (const p of points) {
      sx += p[0];
      sy += p[1];
    }
    return [sx / points.length, sy / points.length];
  }
  let cx = 0;
  let cy = 0;
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const cross = a[0] * b[1] - b[0] * a[1];
    area += cross;
    cx += (a[0] + b[0]) * cross;
    cy += (a[1] + b[1]) * cross;
  }
  area *= 0.5;
  if (Math.abs(area) < 1e-6) {
    let sx = 0;
    let sy = 0;
    for (const p of points) {
      sx += p[0];
      sy += p[1];
    }
    return [sx / points.length, sy / points.length];
  }
  return [cx / (6 * area), cy / (6 * area)];
}

export function getBounds(points) {
  if (!points || points.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

export function polylineLength(points) {
  if (!points || points.length < 2) return 0;
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  return len;
}

/**
 * Computes position and tangent angle along a polyline at normalized distance t in [0, 1].
 */
export function samplePolylineAt(points, dist) {
  if (!points || points.length === 0) return { x: 0, y: 0, angle: 0 };
  if (points.length === 1) return { x: points[0][0], y: points[0][1], angle: 0 };
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc + seg >= dist || i === points.length - 1) {
      const local = seg > 1e-6 ? clamp((dist - acc) / seg, 0, 1) : 0;
      return {
        x: lerp(a[0], b[0], local),
        y: lerp(a[1], b[1], local),
        angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
      };
    }
    acc += seg;
  }
  const last = points[points.length - 1];
  return { x: last[0], y: last[1], angle: 0 };
}

/**
 * Organic ink path jitter using deterministic seeded subdivision.
 */
export function jitterPoints(points, { amplitude = 1.2, step = 12, closed = false, seed = 7 } = {}) {
  if (!points || points.length < 2 || amplitude <= 0) return points ? points.slice() : [];
  const rng = mulberry32(seed);
  const out = [];
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dist = Math.hypot(dx, dy);
    const nx = dist > 1e-5 ? -dy / dist : 0;
    const ny = dist > 1e-5 ? dx / dist : 0;
    const segs = Math.max(1, Math.round(dist / Math.max(4, step)));
    for (let s = 0; s < segs; s++) {
      const t = s / segs;
      const envelope = s === 0 ? 0.35 : Math.sin(t * Math.PI);
      const offset = (rng() - 0.5) * 2 * amplitude * envelope;
      out.push([a[0] + dx * t + nx * offset, a[1] + dy * t + ny * offset]);
    }
  }
  if (!closed) {
    out.push([points[points.length - 1][0], points[points.length - 1][1]]);
  }
  return out;
}

/**
 * Distance from point to polygon boundary segments.
 */
export function distToPolygonEdge(point, polygon) {
  if (!polygon || polygon.length < 2) return Infinity;
  let min = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const d = distToSegment(point, polygon[i], polygon[(i + 1) % polygon.length]);
    if (d < min) min = d;
  }
  return min;
}
