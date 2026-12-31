/**
 * Core Procedural Canvas Map Renderer.
 * Converts canonical MapDocument + StyleSpec into rich cartographic artwork.
 * Supports optional Vector X-Ray Overlay showing polygons, polylines, vertices & selection.
 */

import {
  clamp,
  getBounds,
  mulberry32,
  pointInPolygon,
  polylineLength,
  sampleCatmullRom,
  samplePolylineAt,
} from '../math/prng.js';
import { ELEMENT_CATALOG } from '../schema/mapDocument.js';
import { getBuiltinStyle } from '../schema/styleSpec.js';
import {
  drawCartouche,
  drawCompassRose,
  drawHillHump,
  drawInkPolyline,
  drawMountainPeak,
  drawOrnateBorder,
  drawPointGlyph,
  drawScaleBar,
  drawTreeGlyph,
  tracePath,
} from './inkPrimitives.js';
import { getBackgroundTexture } from './parchmentTexture.js';

function makeOffscreen(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Draws concentric coastal ripples cleanly using offscreen destination-out masking
 * so neighboring islands merge organically with zero self-intersection artifacts.
 */
function renderCoastalRipples(targetCtx, landPolys, width, height, style) {
  const c = style.coastline || {};
  const count = c.rippleCount ?? 4;
  if (count <= 0 || landPolys.length === 0) return;

  const off = makeOffscreen(width, height);
  const octx = off.getContext('2d');
  octx.lineJoin = 'round';
  octx.lineCap = 'round';

  const spacing = c.rippleSpacing ?? 6;
  const rWidth = c.rippleWidth ?? 0.9;

  for (let i = count; i >= 1; i--) {
    const outerW = i * spacing * 2;
    const innerW = Math.max(0.5, outerW - rWidth * 2.1);

    octx.globalCompositeOperation = 'source-over';
    octx.strokeStyle = style.palette.inkSoft;
    octx.lineWidth = outerW;
    octx.globalAlpha = clamp((c.rippleOpacity ?? 0.55) * (1 - (i - 1) / (count + 1.2)), 0.12, 0.85);
    for (const poly of landPolys) {
      if (poly.props?.coastalRipples === false) continue;
      tracePath(octx, poly.points, true);
      octx.stroke();
    }

    octx.globalCompositeOperation = 'destination-out';
    octx.globalAlpha = 1;
    octx.lineWidth = innerW;
    for (const poly of landPolys) {
      if (poly.props?.coastalRipples === false) continue;
      tracePath(octx, poly.points, true);
      octx.stroke();
    }
  }

  // Final punch-out of landmass interiors so ripples appear strictly on water
  octx.globalCompositeOperation = 'destination-out';
  octx.fillStyle = '#000';
  for (const poly of landPolys) {
    tracePath(octx, poly.points, true);
    octx.fill();
  }

  targetCtx.drawImage(off, 0, 0);
}

/**
 * Draws a tapered meandering river from narrow headwaters to wider estuary.
 */
function drawTaperedRiver(ctx, line, style) {
  const rawPts = line.points.length >= 3 ? sampleCatmullRom(line.points, 6) : line.points;
  if (rawPts.length < 2) return;
  const p = style.palette;
  const rCfg = style.rivers || {};
  const startW = Number(line.props?.width) || 1.2;
  const endW = Number(line.props?.mouthWidth) || Math.max(startW * 2.6, 3.8);
  const taper = line.props?.taper !== false;
  const totalSegs = rawPts.length - 1;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // First pass: dark bank / main stroke
  for (let i = 0; i < totalSegs; i++) {
    const t = i / Math.max(1, totalSegs);
    const w = taper ? startW + (endW - startW) * Math.pow(t, 1.35) * (rCfg.taperStrength ?? 1) : startW;
    ctx.strokeStyle = rCfg.colorMode === 'water' || rCfg.colorMode === 'blueprint' ? p.river : p.ink;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(rawPts[i][0], rawPts[i][1]);
    ctx.lineTo(rawPts[i + 1][0], rawPts[i + 1][1]);
    ctx.stroke();
  }

  // Second pass: inner water/parchment fill on wider downstream stretches for double-bank Tolkien look
  if (rCfg.doubleBank && endW > 2.4) {
    for (let i = Math.floor(totalSegs * 0.32); i < totalSegs; i++) {
      const t = i / Math.max(1, totalSegs);
      const w = (startW + (endW - startW) * Math.pow(t, 1.35)) - 1.7;
      if (w <= 0.6) continue;
      ctx.strokeStyle = rCfg.colorMode === 'water' ? p.riverFill : p.landBase;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(rawPts[i][0], rawPts[i][1]);
      ctx.lineTo(rawPts[i + 1][0], rawPts[i + 1][1]);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/**
 * Draws text rotated character-by-character along a smooth curved polyline path.
 */
function drawCurvedLabel(ctx, label, style) {
  const p = style.palette;
  const isSea = label.role === 'sea';
  const fontFamily = isSea ? style.typography.regionFont : style.typography.displayFont;
  const fontStyle = isSea && style.typography.seaItalic ? 'italic ' : '';
  const fontSize = label.fontSize || (isSea ? 20 : 16);
  const tracking = label.tracking ?? (isSea ? style.typography.seaTracking : style.typography.regionTracking);

  ctx.save();
  ctx.font = `${fontStyle}600 ${fontSize}px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const text = label.text || '';
  if (!label.path || label.path.length < 2) {
    ctx.translate(label.x, label.y);
    if (label.rotation) ctx.rotate((label.rotation * Math.PI) / 180);
    ctx.strokeStyle = p.halo;
    ctx.lineWidth = style.typography.haloWidth ?? 3.5;
    ctx.lineJoin = 'round';
    ctx.strokeText(text, 0, 0);
    ctx.fillStyle = p.ink;
    ctx.fillText(text, 0, 0);
    ctx.restore();
    return;
  }

  const smoothPts = sampleCatmullRom(label.path, 10);
  // Reverse direction check if curve runs right-to-left
  const reversed = smoothPts[smoothPts.length - 1][0] < smoothPts[0][0];
  const pts = reversed ? smoothPts.slice().reverse() : smoothPts;
  const pathLen = polylineLength(pts);

  const charWidths = Array.from(text).map((ch) => ctx.measureText(ch).width);
  const baseTextW = charWidths.reduce((a, b) => a + b, 0);
  const gaps = Math.max(1, text.length - 1);
  const effectiveTracking = baseTextW + tracking * gaps > pathLen * 0.96
    ? Math.max(0.2, (pathLen * 0.96 - baseTextW) / gaps)
    : tracking;
  const totalW = baseTextW + effectiveTracking * gaps;
  let cursor = Math.max(0, (pathLen - totalW) * 0.5);

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const cw = charWidths[i];
    if (ch !== ' ') {
      const s = samplePolylineAt(pts, Math.min(pathLen - 0.5, cursor + cw * 0.5));
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.angle);
      ctx.strokeStyle = p.halo;
      ctx.lineWidth = style.typography.haloWidth ?? 3.6;
      ctx.lineJoin = 'round';
      ctx.strokeText(ch, 0, 0);
      ctx.fillStyle = p.ink;
      ctx.globalAlpha = isSea ? 0.88 : 0.92;
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    }
    cursor += cw + effectiveTracking;
  }

  ctx.restore();
}

/**
 * Draws the interactive Vector X-Ray overlay showing all underlying geometries.
 */
function renderVectorOverlay(ctx, doc, options = {}) {
  const { selectedId = null, hoveredId = null, activeTool = 'select', showHandles = false } = options;

  ctx.save();
  // Polygons
  for (const poly of doc.polygons || []) {
    const cat = ELEMENT_CATALOG[poly.kind] || { color: '#ff5500' };
    const isSel = poly.id === selectedId;
    const isHov = poly.id === hoveredId;
    tracePath(ctx, poly.points, true);
    ctx.fillStyle = cat.color;
    ctx.globalAlpha = isSel ? 0.28 : isHov ? 0.2 : 0.12;
    ctx.fill();
    ctx.globalAlpha = isSel ? 1 : 0.78;
    ctx.strokeStyle = isSel ? '#fff7d6' : cat.color;
    ctx.lineWidth = isSel ? 2.5 : isHov ? 2.0 : 1.15;
    ctx.setLineDash(isSel ? [] : [5, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    if ((isSel || activeTool === 'vertices' || showHandles) && poly.points.length < 180) {
      for (const [vx, vy] of poly.points) {
        ctx.fillStyle = isSel ? '#ffb84d' : '#ffffff';
        ctx.strokeStyle = '#1b1410';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(vx, vy, isSel ? 3.8 : 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  // Polylines
  for (const line of doc.polylines || []) {
    const cat = ELEMENT_CATALOG[line.kind] || { color: '#00aaff' };
    const isSel = line.id === selectedId;
    const isHov = line.id === hoveredId;
    tracePath(ctx, line.points, false);
    ctx.strokeStyle = isSel ? '#fff7d6' : cat.color;
    ctx.lineWidth = isSel ? 3.2 : isHov ? 2.4 : 1.6;
    ctx.globalAlpha = 0.92;
    ctx.stroke();

    if (isSel || activeTool === 'vertices' || showHandles) {
      for (const [vx, vy] of line.points) {
        ctx.fillStyle = isSel ? '#ffb84d' : '#7dd3fc';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(vx, vy, isSel ? 4.2 : 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  // Points
  for (const pt of doc.points || []) {
    const cat = ELEMENT_CATALOG[pt.kind] || { color: '#ff3b30' };
    const isSel = pt.id === selectedId;
    const isHov = pt.id === hoveredId;
    ctx.fillStyle = cat.color;
    ctx.strokeStyle = isSel ? '#fff7d6' : '#111';
    ctx.lineWidth = isSel ? 2.5 : 1.2;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, isSel ? 8 : isHov ? 7 : 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Labels bounding indicators
  for (const lb of doc.labels || []) {
    const isSel = lb.id === selectedId;
    if (lb.path && lb.path.length >= 2) {
      tracePath(ctx, lb.path, false);
      ctx.strokeStyle = isSel ? '#ffd166' : 'rgba(255, 209, 102, 0.55)';
      ctx.lineWidth = isSel ? 2 : 1;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(lb.x, lb.y, isSel ? 5 : 3, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Main render function. Renders full map at logical doc.width x doc.height onto ctx.
 */
export function renderMapToCanvas(ctx, doc, styleSpec = null, options = {}) {
  const style = styleSpec || getBuiltinStyle(doc.styleId);
  const p = style.palette;
  const vis = doc.layersVisible || {};
  const w = doc.width;
  const h = doc.height;

  ctx.save();
  ctx.clearRect(0, 0, w, h);

  // 1. Background parchment / ocean texture
  const bg = getBackgroundTexture(w, h, style, doc.seed || 42);
  ctx.drawImage(bg, 0, 0, w, h);

  // Clip all map content neatly inside the ornate inner frame border
  const frameMargin = style.ornaments?.borderMargin || 16;
  const clipInset = doc.ornaments?.border !== false ? frameMargin + 5.5 : 0;
  ctx.save();
  if (clipInset > 0) {
    ctx.beginPath();
    ctx.rect(clipInset, clipInset, w - clipInset * 2, h - clipInset * 2);
    ctx.clip();
  }

  const landPolys = (doc.polygons || []).filter((pl) => pl.kind === 'landmass');

  // 2. Coastal concentric water ripples
  if (vis.ripples !== false && landPolys.length > 0) {
    renderCoastalRipples(ctx, landPolys, w, h, style);
  }

  // 3. Landmasses fill + subtle inner coastal shading
  if (vis.landmasses !== false && landPolys.length > 0) {
    ctx.save();
    for (const poly of landPolys) {
      tracePath(ctx, poly.points, true);
      ctx.fillStyle = p.landBase;
      ctx.fill();

      // Subtle inner coastal tint using clipped thick stroke
      ctx.save();
      tracePath(ctx, poly.points, true);
      ctx.clip();
      ctx.strokeStyle = p.landInnerShade || p.oceanDeep;
      ctx.lineWidth = style.coastline?.innerShadeWidth ?? 14;
      ctx.globalAlpha = 0.28;
      tracePath(ctx, poly.points, true);
      ctx.stroke();

      // Subtle mottled warmth inside landmass
      const b = getBounds(poly.points);
      const rng = mulberry32(poly.seed || 11);
      ctx.fillStyle = p.landInnerShade || p.oceanDeep;
      for (let i = 0; i < 6; i++) {
        const bx = b.minX + rng() * b.width;
        const by = b.minY + rng() * b.height;
        const br = 40 + rng() * 90;
        const gr = ctx.createRadialGradient(bx, by, 4, bx, by, br);
        gr.addColorStop(0, `rgba(145, 110, 62, 0.1)`);
        gr.addColorStop(1, 'rgba(145, 110, 62, 0)');
        ctx.fillStyle = gr;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  // 4. Biomes clipped to landmass
  if (vis.biomes !== false) {
    ctx.save();
    if (landPolys.length > 0) {
      ctx.beginPath();
      for (const lp of landPolys) {
        lp.points.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt[0], pt[1]) : ctx.lineTo(pt[0], pt[1])));
        ctx.closePath();
      }
      ctx.clip();
    }
    for (const poly of doc.polygons || []) {
      if (!['snow', 'desert', 'wasteland', 'grassland', 'marsh'].includes(poly.kind)) continue;
      const color = p[poly.kind] || p.landInnerShade;
      ctx.save();
      if ('filter' in ctx) ctx.filter = 'blur(8px)';
      tracePath(ctx, poly.points, true);
      ctx.fillStyle = color;
      ctx.globalAlpha = poly.kind === 'snow' ? 0.68 : poly.kind === 'wasteland' ? 0.44 : 0.36;
      ctx.fill();
      if ('filter' in ctx) ctx.filter = 'none';
      ctx.restore();

      // Biome micro-texture glyphs
      const b = getBounds(poly.points);
      const rng = mulberry32(poly.seed || 33);
      ctx.globalAlpha = 0.6;
      if (poly.kind === 'marsh') {
        ctx.strokeStyle = p.inkSoft;
        ctx.lineWidth = 0.9;
        for (let y = b.minY + 6; y < b.maxY - 4; y += 11) {
          for (let x = b.minX + 6; x < b.maxX - 4; x += 15) {
            const px = x + (rng() - 0.5) * 8;
            const py = y + (rng() - 0.5) * 5;
            if (!pointInPolygon([px, py], poly.points)) continue;
            ctx.beginPath();
            ctx.moveTo(px - 5, py); ctx.lineTo(px + 5, py);
            ctx.moveTo(px - 1, py); ctx.lineTo(px - 3, py - 4);
            ctx.moveTo(px + 2, py); ctx.lineTo(px + 3, py - 4);
            ctx.stroke();
          }
        }
      } else if (poly.kind === 'desert') {
        ctx.strokeStyle = p.inkMuted || p.inkSoft;
        ctx.lineWidth = 0.8;
        for (let y = b.minY + 10; y < b.maxY - 6; y += 16) {
          for (let x = b.minX + 10; x < b.maxX - 6; x += 28) {
            const px = x + (rng() - 0.5) * 10;
            const py = y + (rng() - 0.5) * 6;
            if (!pointInPolygon([px, py], poly.points)) continue;
            ctx.beginPath();
            ctx.moveTo(px - 8, py + 2);
            ctx.quadraticCurveTo(px, py - 3, px + 8, py + 2);
            ctx.stroke();
          }
        }
      } else if (poly.kind === 'wasteland') {
        ctx.strokeStyle = p.inkSoft;
        ctx.lineWidth = 0.7;
        for (let y = b.minY + 8; y < b.maxY - 6; y += 14) {
          for (let x = b.minX + 8; x < b.maxX - 6; x += 18) {
            const px = x + (rng() - 0.5) * 9;
            const py = y + (rng() - 0.5) * 7;
            if (!pointInPolygon([px, py], poly.points)) continue;
            ctx.beginPath();
            ctx.moveTo(px - 4, py);
            ctx.lineTo(px + 4, py + (rng() - 0.5) * 4);
            ctx.stroke();
          }
        }
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  // 5. Lakes with subtle inner water ripples
  if (vis.lakes !== false) {
    ctx.save();
    for (const poly of (doc.polygons || []).filter((pl) => pl.kind === 'lake')) {
      tracePath(ctx, poly.points, true);
      ctx.fillStyle = p.lakeFill || p.oceanDeep;
      ctx.fill();

      ctx.save();
      tracePath(ctx, poly.points, true);
      ctx.clip();
      ctx.strokeStyle = p.inkSoft;
      for (let i = 1; i <= 3; i++) {
        ctx.lineWidth = i * 5.2;
        ctx.globalAlpha = 0.16 / i;
        tracePath(ctx, poly.points, true);
        ctx.stroke();
      }
      ctx.restore();

      ctx.strokeStyle = p.ink;
      ctx.lineWidth = 1.35;
      drawInkPolyline(ctx, poly.points, { closed: true, amplitude: 0.55, seed: poly.seed || 9 });
    }
    ctx.restore();
  }

  // 6. Rivers
  if (vis.rivers !== false) {
    for (const line of (doc.polylines || []).filter((l) => l.kind === 'river')) {
      drawTaperedRiver(ctx, line, style);
    }
  }

  // 7. Roads, trails, sea routes, borders
  if (vis.roads !== false) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const line of (doc.polylines || []).filter((l) => ['road', 'trail', 'sea_route', 'border'].includes(l.kind))) {
      const smooth = line.points.length >= 3 ? sampleCatmullRom(line.points, 5) : line.points;
      ctx.strokeStyle = line.kind === 'border' ? p.border : line.kind === 'sea_route' ? p.seaRoute : p.road;
      ctx.lineWidth = line.props?.width || 1.25;
      ctx.globalAlpha = line.kind === 'sea_route' ? 0.65 : 0.85;
      if (line.kind === 'sea_route') ctx.setLineDash([2.5, 5.5]);
      else if (line.kind === 'trail') ctx.setLineDash([2.5, 4.5]);
      else if (line.kind === 'border') ctx.setLineDash([8, 4, 2, 4]);
      else ctx.setLineDash([5.5, 4]);
      tracePath(ctx, smooth, false);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  // 8. Y-sorted hills
  if (vis.hills !== false) {
    const hills = [];
    for (const poly of (doc.polygons || []).filter((pl) => pl.kind === 'hills')) {
      const b = getBounds(poly.points);
      const rng = mulberry32(poly.seed || 81);
      const dens = clamp(poly.props?.density ?? 0.75, 0.2, 1.3);
      for (let y = b.minY + 6; y < b.maxY - 3; y += 13 / dens) {
        for (let x = b.minX + 8; x < b.maxX - 4; x += 21 / dens) {
          const px = x + (rng() - 0.5) * 10;
          const py = y + (rng() - 0.5) * 6;
          if (!pointInPolygon([px, py], poly.points)) continue;
          hills.push({ x: px, y: py, rx: 9 + rng() * 5, ry: 5.5 + rng() * 3.5, seed: Math.round(px * 7 + py * 13) });
        }
      }
    }
    hills.sort((a, b) => a.y - b.y);
    for (const hl of hills) drawHillHump(ctx, hl.x, hl.y, hl.rx, hl.ry, style, hl.seed);
  }

  // 9. Y-sorted forest washes + clustered canopies
  if (vis.forests !== false) {
    const forestPolys = (doc.polygons || []).filter((pl) => pl.kind === 'forest');
    // Draw soft olive-ochre woodland wash beneath tree crowns
    ctx.save();
    for (const poly of forestPolys) {
      tracePath(ctx, poly.points, true);
      ctx.fillStyle = poly.props?.subtype === 'dark' ? p.forestDarkWash : p.forestWash;
      ctx.globalAlpha = style.forests?.style === 'blueprint_symbol' ? 0.35 : 0.62;
      ctx.fill();
    }
    ctx.restore();

    const trees = [];
    for (const poly of forestPolys) {
      const b = getBounds(poly.points);
      const rng = mulberry32(poly.seed || 101);
      const dens = clamp((poly.props?.density ?? 0.9) * (style.forests?.density ?? 1), 0.3, 1.4);
      const stepX = 9.5 / Math.sqrt(dens);
      const stepY = 7.4 / Math.sqrt(dens);
      for (let y = b.minY + 4; y < b.maxY - 2; y += stepY) {
        for (let x = b.minX + 4; x < b.maxX - 2; x += stepX) {
          const px = x + (rng() - 0.5) * 6.5;
          const py = y + (rng() - 0.5) * 5;
          if (!pointInPolygon([px, py], poly.points)) continue;
          const isBottomEdge = !pointInPolygon([px, py + 11], poly.points);
          trees.push({
            x: px,
            y: py,
            r: (4.4 + rng() * 2.8) * (style.forests?.canopyScale ?? 1),
            subtype: poly.props?.subtype || 'mixed',
            showTrunk: isBottomEdge && rng() > 0.25,
            seed: Math.round(px * 19 + py * 37) + (poly.seed || 1),
          });
        }
      }
    }
    trees.sort((a, b) => a.y - b.y);
    for (const tr of trees) drawTreeGlyph(ctx, tr, style);
  }

  // 10. Y-sorted mountain ranges, ridges, peaks & volcanoes
  if (vis.mountains !== false) {
    const peaks = [];
    const mScale = style.mountains?.scale ?? 1.05;

    for (const line of (doc.polylines || []).filter((l) => l.kind === 'mountain_ridge')) {
      const rng = mulberry32(line.seed || 201);
      const smooth = line.points.length >= 3 ? sampleCatmullRom(line.points, 4) : line.points;
      const len = polylineLength(smooth);
      const spacing = line.props?.peakSpacing || 21;
      const count = Math.max(2, Math.floor(len / spacing));
      const baseH = (line.props?.height || 1.0) * mScale;

      for (let i = 0; i <= count; i++) {
        const t = i / count;
        const s = samplePolylineAt(smooth, t * len);
        const endTaper = 0.72 + Math.sin(t * Math.PI) * 0.42;
        const sc = baseH * endTaper * (0.82 + rng() * 0.38);
        peaks.push({
          x: s.x + (rng() - 0.5) * 9,
          y: s.y + (rng() - 0.5) * 8,
          w: 32 * sc,
          h: 26 * sc,
          snow: Boolean(line.props?.snow) && rng() > 0.28,
          seed: (line.seed || 1) + i * 29,
        });
        // Flanking foothills for natural depth
        if (line.props?.foothills !== false && style.mountains?.drawFoothills !== false && rng() > 0.22) {
          const side = rng() > 0.5 ? 1 : -1;
          const ox = -Math.sin(s.angle) * side * (12 + rng() * 11);
          const oy = Math.cos(s.angle) * side * (9 + rng() * 8);
          const fsc = sc * (0.48 + rng() * 0.24);
          peaks.push({
            x: s.x + ox,
            y: s.y + oy,
            w: 28 * fsc,
            h: 20 * fsc,
            snow: false,
            seed: (line.seed || 1) + i * 53 + 7,
          });
        }
      }
    }

    for (const poly of (doc.polygons || []).filter((pl) => pl.kind === 'mountain_range')) {
      const b = getBounds(poly.points);
      const rng = mulberry32(poly.seed || 301);
      const dens = clamp(poly.props?.density ?? 0.85, 0.3, 1.3);
      for (let y = b.minY + 10; y < b.maxY - 3; y += 16 / dens) {
        for (let x = b.minX + 10; x < b.maxX - 3; x += 24 / dens) {
          const px = x + (rng() - 0.5) * 12;
          const py = y + (rng() - 0.5) * 8;
          if (!pointInPolygon([px, py], poly.points)) continue;
          const sc = (0.76 + rng() * 0.44) * mScale * (poly.props?.elevation || 0.9);
          peaks.push({
            x: px,
            y: py,
            w: 30 * sc,
            h: 24 * sc,
            snow: rng() > (poly.props?.snowLine ?? 0.78),
            seed: Math.round(px * 13 + py * 31) + (poly.seed || 1),
          });
        }
      }
    }

    for (const pt of (doc.points || []).filter((x) => x.kind === 'peak' || x.kind === 'volcano')) {
      const sc = (pt.props?.size || 1.25) * mScale;
      peaks.push({
        x: pt.x,
        y: pt.y,
        w: 36 * sc,
        h: 31 * sc,
        snow: pt.kind === 'peak' && pt.props?.snow !== false,
        volcano: pt.kind === 'volcano',
        seed: pt.seed || 44,
      });
    }

    peaks.sort((a, b) => a.y - b.y);
    for (const pk of peaks) drawMountainPeak(ctx, pk, style);
  }

  // 11. Crisp hand-inked coastlines over terrain bases
  if (vis.landmasses !== false && landPolys.length > 0) {
    ctx.save();
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = style.coastline?.width ?? 1.7;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const poly of landPolys) {
      drawInkPolyline(ctx, poly.points, {
        closed: true,
        amplitude: style.coastline?.jitter ?? 0.85,
        step: 16,
        seed: poly.seed || 13,
      });
    }
    ctx.restore();
  }

  // 12. Settlements, castles, towers, ruins, ports, ships & sea monsters
  const placedBoxes = [];
  if (vis.settlements !== false) {
    const pts = (doc.points || []).filter((x) => !['peak', 'volcano'].includes(x.kind));
    for (const pt of pts) {
      drawPointGlyph(ctx, pt, style);
      if (pt.kind !== 'ship' && pt.kind !== 'sea_monster') {
        placedBoxes.push({ x1: pt.x - 10, y1: pt.y - 12, x2: pt.x + 10, y2: pt.y + 8 });
      }
    }
  }

  // 13. Typography (curved labels first, then collision-avoidant point labels)
  if (vis.labels !== false) {
    for (const lb of doc.labels || []) {
      drawCurvedLabel(ctx, lb, style);
    }

    // Settlement & landmark names
    ctx.save();
    ctx.font = `500 11.2px ${style.typography.labelFont}`;
    ctx.textBaseline = 'middle';
    const labeledPts = (doc.points || []).filter((pt) => pt.name && pt.kind !== 'ship' && pt.kind !== 'sea_monster');
    const overlaps = (box) => placedBoxes.some((b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2));

    for (const pt of labeledPts) {
      const tw = ctx.measureText(pt.name).width;
      const th = 12;
      const candidates = [
        { tx: pt.x + 9, ty: pt.y + 1, align: 'left', bx1: pt.x + 8, bx2: pt.x + 11 + tw, by1: pt.y - 6, by2: pt.y + 7 },
        { tx: pt.x - 9, ty: pt.y + 1, align: 'right', bx1: pt.x - 11 - tw, bx2: pt.x - 8, by1: pt.y - 6, by2: pt.y + 7 },
        { tx: pt.x, ty: pt.y + 13, align: 'center', bx1: pt.x - tw * 0.5, bx2: pt.x + tw * 0.5, by1: pt.y + 7, by2: pt.y + 19 },
        { tx: pt.x, ty: pt.y - 15, align: 'center', bx1: pt.x - tw * 0.5, bx2: pt.x + tw * 0.5, by1: pt.y - 21, by2: pt.y - 9 },
      ];
      let chosen = candidates[0];
      for (const c of candidates) {
        if (c.bx1 > 26 && c.bx2 < w - 26 && c.by1 > 26 && c.by2 < h - 26 && !overlaps({ x1: c.bx1, y1: c.by1, x2: c.bx2, y2: c.by2 })) {
          chosen = c;
          break;
        }
      }
      placedBoxes.push({ x1: chosen.bx1, y1: chosen.by1, x2: chosen.bx2, y2: chosen.by2 });

      ctx.textAlign = chosen.align;
      ctx.strokeStyle = p.halo;
      ctx.lineWidth = 3.2;
      ctx.lineJoin = 'round';
      ctx.strokeText(pt.name, chosen.tx, chosen.ty);
      ctx.fillStyle = p.ink;
      ctx.fillText(pt.name, chosen.tx, chosen.ty);
    }
    ctx.restore();
  }

  // End inner frame clip so ornate border renders cleanly on top
  ctx.restore();

  // 14. Ornate frame, corner flourishes, cartouche, compass rose & scale bar
  if (vis.ornaments !== false) {
    if (doc.ornaments?.border !== false) drawOrnateBorder(ctx, w, h, style);
    drawCartouche(ctx, doc.ornaments?.cartouche, style);
    drawCompassRose(ctx, doc.ornaments?.compass, style);
    drawScaleBar(ctx, doc.ornaments?.scaleBar, style);
  }

  // 15. Optional Vector X-Ray overlay (hidden during exports!)
  if (options.showVectorOverlay) {
    renderVectorOverlay(ctx, doc, options);
  }

  ctx.restore();
}
