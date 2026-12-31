/**
 * Pure JS SVG-to-MapDocument importer.
 * Parses <path>, <polygon>, <polyline>, <rect>, <circle>, <ellipse>, <line>, and <text>
 * without requiring DOMParser so it runs identically in Node.js and browsers.
 */

import { DEFAULT_HEIGHT, DEFAULT_WIDTH, createEmptyMapDocument, normalizeMapDocument } from '../schema/mapDocument.js';

function parseAttr(tagStr, attrName) {
  const rx = new RegExp(`\\b${attrName}\\s*=\\s*["']([^"']*)["']`, 'i');
  const m = tagStr.match(rx);
  return m ? m[1] : null;
}

function parseStyleProp(styleStr, prop) {
  if (!styleStr) return null;
  const rx = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i');
  const m = styleStr.match(rx);
  return m ? m[1].trim() : null;
}

function parseHexColor(color) {
  if (!color) return null;
  const c = color.trim().toLowerCase();
  if (c === 'none' || c === 'transparent') return null;
  if (/^#[0-9a-f]{6}$/.test(c)) {
    return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  }
  if (/^#[0-9a-f]{3}$/.test(c)) {
    return [
      parseInt(c[1] + c[1], 16),
      parseInt(c[2] + c[2], 16),
      parseInt(c[3] + c[3], 16),
    ];
  }
  const rgb = c.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  if (c === 'blue' || c === 'navy' || c === 'aqua' || c === 'cyan') return [40, 110, 190];
  if (c === 'green' || c === 'forestgreen' || c === 'darkgreen' || c === 'olive') return [50, 125, 65];
  if (c === 'brown' || c === 'tan' || c === 'beige') return [175, 140, 95];
  if (c === 'white') return [245, 245, 245];
  return null;
}

function classifyByMeta(id, cls, fill, stroke, isClosed) {
  const hint = `${id || ''} ${cls || ''}`.toLowerCase();
  if (/ocean|sea|meer|wasser|water|lake|see/.test(hint)) return isClosed ? 'lake' : 'river';
  if (/forest|wald|wood|tree|baum/.test(hint)) return 'forest';
  if (/mountain|berg|gebirg|ridge|peak|kamm/.test(hint)) return isClosed ? 'mountain_range' : 'mountain_ridge';
  if (/hill|hügel/.test(hint)) return 'hills';
  if (/snow|ice|schnee|eis/.test(hint)) return 'snow';
  if (/desert|wüste|sand/.test(hint)) return 'desert';
  if (/marsh|swamp|sumpf|moor/.test(hint)) return 'marsh';
  if (/river|fluss|stream|waterway/.test(hint)) return 'river';
  if (/road|street|straße|weg|path/.test(hint)) return 'road';
  if (/border|grenze/.test(hint)) return 'border';
  if (/land|continent|island|insel|küste|coast/.test(hint)) return 'landmass';

  const rgb = parseHexColor(isClosed ? fill : stroke || fill);
  if (rgb) {
    const [r, g, b] = rgb;
    if (b > r + 25 && b > g + 10) return isClosed ? 'lake' : 'river';
    if (g > r + 18 && g > b + 15) return 'forest';
    if (r > 228 && g > 228 && b > 228) return 'snow';
    if (r > 195 && g > 170 && b < 130) return isClosed ? 'landmass' : 'road';
    if (Math.abs(r - g) < 20 && Math.abs(g - b) < 20 && r < 150) return isClosed ? 'mountain_range' : 'mountain_ridge';
  }
  return isClosed ? 'landmass' : 'river';
}

function sampleCubic(p0, p1, p2, p3, steps = 6) {
  const pts = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    pts.push([
      mt ** 3 * p0[0] + 3 * mt ** 2 * t * p1[0] + 3 * mt * t ** 2 * p2[0] + t ** 3 * p3[0],
      mt ** 3 * p0[1] + 3 * mt ** 2 * t * p1[1] + 3 * mt * t ** 2 * p2[1] + t ** 3 * p3[1],
    ]);
  }
  return pts;
}

function sampleQuad(p0, p1, p2, steps = 5) {
  const pts = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    pts.push([
      mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0],
      mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1],
    ]);
  }
  return pts;
}

function parseSvgPathData(d) {
  if (!d) return [];
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return [];

  const subpaths = [];
  let current = [];
  let closed = false;
  let cmd = '';
  let i = 0;
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;

  const num = () => Number(tokens[i++]);
  const isNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
    }
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();

    if (C === 'M') {
      if (current.length >= 2) subpaths.push({ points: current, closed });
      current = [];
      closed = false;
      const nx = (rel ? x : 0) + num();
      const ny = (rel ? y : 0) + num();
      x = startX = nx;
      y = startY = ny;
      current.push([x, y]);
      cmd = rel ? 'l' : 'L';
    } else if (C === 'L') {
      while (isNum()) {
        x = (rel ? x : 0) + num();
        y = (rel ? y : 0) + num();
        current.push([x, y]);
      }
    } else if (C === 'H') {
      while (isNum()) {
        x = (rel ? x : 0) + num();
        current.push([x, y]);
      }
    } else if (C === 'V') {
      while (isNum()) {
        y = (rel ? y : 0) + num();
        current.push([x, y]);
      }
    } else if (C === 'C') {
      while (isNum()) {
        const x1 = (rel ? x : 0) + num();
        const y1 = (rel ? y : 0) + num();
        const x2 = (rel ? x : 0) + num();
        const y2 = (rel ? y : 0) + num();
        const ex = (rel ? x : 0) + num();
        const ey = (rel ? y : 0) + num();
        current.push(...sampleCubic([x, y], [x1, y1], [x2, y2], [ex, ey]));
        x = ex;
        y = ey;
      }
    } else if (C === 'Q') {
      while (isNum()) {
        const x1 = (rel ? x : 0) + num();
        const y1 = (rel ? y : 0) + num();
        const ex = (rel ? x : 0) + num();
        const ey = (rel ? y : 0) + num();
        current.push(...sampleQuad([x, y], [x1, y1], [ex, ey]));
        x = ex;
        y = ey;
      }
    } else if (C === 'S' || C === 'T') {
      while (isNum()) {
        if (C === 'S') { num(); num(); }
        const ex = (rel ? x : 0) + num();
        const ey = (rel ? y : 0) + num();
        current.push([ex, ey]);
        x = ex;
        y = ey;
      }
    } else if (C === 'A') {
      while (isNum()) {
        num(); num(); num(); num(); num();
        const ex = (rel ? x : 0) + num();
        const ey = (rel ? y : 0) + num();
        current.push([ex, ey]);
        x = ex;
        y = ey;
      }
    } else if (C === 'Z') {
      closed = true;
      x = startX;
      y = startY;
      if (current.length >= 2) subpaths.push({ points: current, closed: true });
      current = [];
      cmd = '';
    } else {
      i++;
    }
  }
  if (current.length >= 2) subpaths.push({ points: current, closed });
  return subpaths;
}

function parsePointsAttr(str) {
  if (!str) return [];
  const nums = str.match(/[-+]?(?:\d+\.?\d*|\.\d+)/g);
  if (!nums) return [];
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    pts.push([Number(nums[i]), Number(nums[i + 1])]);
  }
  return pts;
}

const IDENTITY = [1, 0, 0, 1, 0, 0];

function mulMatrix(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function applyMatrix(m, [x, y]) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function parseTransformMatrix(str) {
  if (!str) return IDENTITY;
  let mat = IDENTITY;
  const rx = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/gi;
  let m;
  while ((m = rx.exec(str)) !== null) {
    const fn = m[1].toLowerCase();
    const args = (m[2].match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || []).map(Number);
    let t = IDENTITY;
    if (fn === 'matrix' && args.length >= 6) {
      t = args.slice(0, 6);
    } else if (fn === 'translate') {
      t = [1, 0, 0, 1, args[0] || 0, args[1] || 0];
    } else if (fn === 'scale') {
      const sx = args[0] ?? 1;
      const sy = args[1] ?? sx;
      t = [sx, 0, 0, sy, 0, 0];
    } else if (fn === 'rotate') {
      const rad = ((args[0] || 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const rot = [cos, sin, -sin, cos, 0, 0];
      if (args.length >= 3) {
        const [, cx, cy] = args;
        t = mulMatrix(mulMatrix([1, 0, 0, 1, cx, cy], rot), [1, 0, 0, 1, -cx, -cy]);
      } else {
        t = rot;
      }
    } else if (fn === 'skewx') {
      t = [1, 0, Math.tan(((args[0] || 0) * Math.PI) / 180), 1, 0, 0];
    } else if (fn === 'skewy') {
      t = [1, Math.tan(((args[0] || 0) * Math.PI) / 180), 0, 1, 0, 0];
    }
    mat = mulMatrix(mat, t);
  }
  return mat;
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));
}

const SKIP_SUBTREES = new Set(['defs', 'clippath', 'mask', 'pattern', 'marker', 'symbol', 'metadata', 'title', 'desc', 'style', 'script']);

export function importSvgToMapDocument(svgString, options = {}) {
  const src = String(svgString || '');
  const rootMatch = src.match(/<svg\b[^>]*>/i);
  const rootTag = rootMatch ? rootMatch[0] : '';

  let vbX = 0;
  let vbY = 0;
  let vbW = DEFAULT_WIDTH;
  let vbH = DEFAULT_HEIGHT;
  const vb = parseAttr(rootTag, 'viewBox');
  if (vb) {
    const parts = vb.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      [vbX, vbY, vbW, vbH] = parts;
    }
  } else {
    const wAttr = parseFloat(parseAttr(rootTag, 'width') || '');
    const hAttr = parseFloat(parseAttr(rootTag, 'height') || '');
    if (wAttr > 0 && hAttr > 0) {
      vbW = wAttr;
      vbH = hAttr;
    }
  }

  const pad = 42;
  const scale = Math.min((DEFAULT_WIDTH - pad * 2) / vbW, (DEFAULT_HEIGHT - pad * 2) / vbH);
  const offsetX = (DEFAULT_WIDTH - vbW * scale) * 0.5 - vbX * scale;
  const offsetY = (DEFAULT_HEIGHT - vbH * scale) * 0.5 - vbY * scale;
  const tx = (p) => [p[0] * scale + offsetX, p[1] * scale + offsetY];

  const doc = createEmptyMapDocument({
    title: options.title || 'SVG Import',
    subtitle: 'Vektor-Import',
    source: 'svg_import',
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
    styleId: options.styleId || 'tolkien-parchment',
  });

  let count = 0;
  let skipDepth = 0;
  const matStack = [IDENTITY];

  const tagRx = /<(\/?)([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  let match;
  while ((match = tagRx.exec(src)) !== null) {
    const isClose = match[1] === '/';
    const rawTag = match[2].toLowerCase();
    const tag = rawTag.includes(':') ? rawTag.split(':').pop() : rawTag;
    const attrs = match[3] || '';
    const selfClose = match[4] === '/' || /\/\s*$/.test(attrs);

    if (isClose) {
      if (SKIP_SUBTREES.has(tag)) {
        if (skipDepth > 0) skipDepth--;
        continue;
      }
      if (skipDepth > 0) continue;
      if (tag === 'g' || tag === 'a' || tag === 'svg' || tag === 'svg') {
        if (matStack.length > 1) matStack.pop();
      }
      continue;
    }

    if (SKIP_SUBTREES.has(tag)) {
      if (!selfClose) skipDepth++;
      continue;
    }
    if (skipDepth > 0) continue;

    const parentMat = matStack[matStack.length - 1];
    const localMat = parseTransformMatrix(parseAttr(attrs, 'transform'));
    const mat = mulMatrix(parentMat, localMat);

    if (tag === 'g' || tag === 'a' || tag === 'svg') {
      if (!selfClose) matStack.push(mat);
      continue;
    }

    if (tag === 'text') {
      if (selfClose) continue;
      const closeIdx = src.toLowerCase().indexOf('</text>', tagRx.lastIndex);
      const inner = closeIdx >= 0 ? src.slice(tagRx.lastIndex, closeIdx) : '';
      if (closeIdx >= 0) {
        const closeEnd = src.indexOf('>', closeIdx);
        tagRx.lastIndex = closeEnd >= 0 ? closeEnd + 1 : closeIdx + 7;
      }
      const rawText = decodeXmlEntities(inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).trim();
      if (!rawText) continue;
      const x = parseFloat(parseAttr(attrs, 'x') || String(vbW / 2));
      const y = parseFloat(parseAttr(attrs, 'y') || String(vbH / 2));
      const p = tx(applyMatrix(mat, [x, y]));
      doc.labels.push({
        id: `lbl_svg_${doc.labels.length + 1}`,
        text: rawText,
        role: 'region',
        x: p[0],
        y: p[1],
        fontSize: 15,
        tracking: 2,
      });
      continue;
    }

    if (!['path', 'polygon', 'polyline', 'rect', 'circle', 'ellipse', 'line'].includes(tag)) continue;

    const mapPt = (p) => tx(applyMatrix(mat, p));
    const det = Math.abs(mat[0] * mat[3] - mat[1] * mat[2]);
    const transformScale = Math.sqrt(det) || 1;
    const id = parseAttr(attrs, 'id') || `svg_${++count}`;
    const cls = parseAttr(attrs, 'class') || '';
    const style = parseAttr(attrs, 'style') || '';
    const fill = parseAttr(attrs, 'fill') || parseStyleProp(style, 'fill');
    const stroke = parseAttr(attrs, 'stroke') || parseStyleProp(style, 'stroke');

    if (tag === 'path') {
      const d = parseAttr(attrs, 'd');
      const subpaths = parseSvgPathData(d);
      subpaths.forEach((sp, si) => {
        const mapped = sp.points.map(mapPt);
        const closed = sp.closed || (mapped.length > 3 && Math.hypot(mapped[0][0] - mapped[mapped.length - 1][0], mapped[0][1] - mapped[mapped.length - 1][1]) < 6);
        const kind = classifyByMeta(id, cls, fill, stroke, closed);
        if (closed && mapped.length >= 3) {
          doc.polygons.push({ id: `${id}_${si}`, kind, name: id, points: mapped, props: {} });
        } else if (mapped.length >= 2) {
          const lineKind = kind === 'landmass' || kind === 'forest' ? 'road' : kind === 'lake' ? 'river' : kind;
          doc.polylines.push({ id: `${id}_${si}`, kind: lineKind, name: id, points: mapped, props: {} });
        }
      });
    } else if (tag === 'polygon') {
      const pts = parsePointsAttr(parseAttr(attrs, 'points')).map(mapPt);
      if (pts.length >= 3) {
        const kind = classifyByMeta(id, cls, fill, stroke, true);
        doc.polygons.push({ id, kind, name: id, points: pts, props: {} });
      }
    } else if (tag === 'polyline') {
      const pts = parsePointsAttr(parseAttr(attrs, 'points')).map(mapPt);
      if (pts.length >= 2) {
        const kind = classifyByMeta(id, cls, fill, stroke, false);
        doc.polylines.push({ id, kind, name: id, points: pts, props: {} });
      }
    } else if (tag === 'rect') {
      const x = parseFloat(parseAttr(attrs, 'x') || '0');
      const y = parseFloat(parseAttr(attrs, 'y') || '0');
      const w = parseFloat(parseAttr(attrs, 'width') || '0');
      const h = parseFloat(parseAttr(attrs, 'height') || '0');
      if (w > 2 && h > 2 && !(w >= vbW * 0.96 && h >= vbH * 0.96)) {
        const pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(mapPt);
        const kind = classifyByMeta(id, cls, fill, stroke, true);
        doc.polygons.push({ id, kind, name: id, points: pts, props: {} });
      }
    } else if (tag === 'circle' || tag === 'ellipse') {
      const cx = parseFloat(parseAttr(attrs, 'cx') || '0');
      const cy = parseFloat(parseAttr(attrs, 'cy') || '0');
      const rx = parseFloat(parseAttr(attrs, tag === 'circle' ? 'r' : 'rx') || '0');
      const ry = parseFloat(parseAttr(attrs, tag === 'circle' ? 'r' : 'ry') || '0');
      const center = mapPt([cx, cy]);
      if (rx * scale * transformScale < 9 && ry * scale * transformScale < 9) {
        doc.points.push({ id, kind: 'city', name: '', x: center[0], y: center[1], props: { size: 0.95 } });
      } else if (rx > 0 && ry > 0) {
        const pts = [];
        for (let a = 0; a < 16; a++) {
          const ang = (a / 16) * Math.PI * 2;
          pts.push(mapPt([cx + Math.cos(ang) * rx, cy + Math.sin(ang) * ry]));
        }
        const kind = classifyByMeta(id, cls, fill, stroke, true);
        doc.polygons.push({ id, kind, name: id, points: pts, props: {} });
      }
    } else if (tag === 'line') {
      const x1 = parseFloat(parseAttr(attrs, 'x1') || '0');
      const y1 = parseFloat(parseAttr(attrs, 'y1') || '0');
      const x2 = parseFloat(parseAttr(attrs, 'x2') || '0');
      const y2 = parseFloat(parseAttr(attrs, 'y2') || '0');
      const kind = classifyByMeta(id, cls, fill, stroke, false);
      doc.polylines.push({ id, kind, name: id, points: [mapPt([x1, y1]), mapPt([x2, y2])], props: {} });
    }
  }

  return normalizeMapDocument(doc);
}
