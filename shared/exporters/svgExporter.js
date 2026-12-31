/**
 * Standalone layered SVG exporter for MapDocument + StyleSpec.
 * Produces clean semantic <g id="layer-..."> groups suitable for print,
 * Inkscape, Illustrator, librsvg, and all modern browsers.
 *
 * Renders curved labels as individually rotated glyphs along Catmull-Rom splines
 * so typography renders identically across every SVG engine (including librsvg).
 */

import {
  getBounds,
  mulberry32,
  pointInPolygon,
  polylineLength,
  sampleCatmullRom,
  samplePolylineAt,
} from '../math/prng.js';
import { getBuiltinStyle } from '../schema/styleSpec.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function ptsToPath(pts, closed = false) {
  if (!pts || pts.length === 0) return '';
  const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  return closed ? `${d} Z` : d;
}

/**
 * Concave sweeping chiaroscuro Tolkien mountain peak (no rigid horizontal base line).
 */
function peakSvg(peak, style, rng) {
  const { x: cx, y: cy, w, h, snow = false, volcano = false } = peak;
  const p = style.palette;
  const mStyle = style.mountains?.style || 'chiaroscuro';
  const hw = w * 0.5;
  const apexX = cx + (rng() - 0.5) * w * 0.14;
  const apexY = cy - h;
  const leftX = cx - hw;
  const rightX = cx + hw;
  const baseY = cy + h * 0.08;
  const lFootY = baseY + (rng() - 0.5) * 4;
  const rFootY = baseY + (rng() - 0.5) * 4;

  const lCtrlX = cx - hw * (0.48 + rng() * 0.16);
  const lCtrlY = apexY + h * (0.58 + rng() * 0.14);
  const rCtrlX = cx + hw * (0.46 + rng() * 0.16);
  const rCtrlY = apexY + h * (0.56 + rng() * 0.14);

  const rMid1X = apexX + (rng() - 0.42) * w * 0.14;
  const rMid1Y = apexY + h * 0.36;
  const rMid2X = apexX + (rng() - 0.55) * w * 0.12;
  const rMid2Y = apexY + h * 0.72;
  const ridgeBaseX = cx + (rng() - 0.5) * w * 0.16;

  const out = [];
  // Opaque silhouette backing so nearer peaks occlude background ones
  out.push(
    `<path d="M${leftX.toFixed(1)},${lFootY.toFixed(1)} Q${lCtrlX.toFixed(1)},${lCtrlY.toFixed(1)} ${apexX.toFixed(1)},${apexY.toFixed(1)} Q${rCtrlX.toFixed(1)},${rCtrlY.toFixed(1)} ${rightX.toFixed(1)},${rFootY.toFixed(1)} Q${cx.toFixed(1)},${(baseY + h * 0.18).toFixed(1)} ${leftX.toFixed(1)},${lFootY.toFixed(1)} Z" fill="${volcano ? p.wasteland : p.mountainLight}" stroke="none"/>`
  );

  // Dark shadowed right face
  const shadowOp = mStyle === 'watercolor' ? (style.mountains?.shadowIntensity ?? 0.6) : mStyle === 'blueprint' ? 0.72 : 0.78;
  out.push(
    `<path d="M${apexX.toFixed(1)},${apexY.toFixed(1)} L${rMid1X.toFixed(1)},${rMid1Y.toFixed(1)} L${rMid2X.toFixed(1)},${rMid2Y.toFixed(1)} L${ridgeBaseX.toFixed(1)},${(baseY + h * 0.08).toFixed(1)} Q${((ridgeBaseX + rightX) * 0.5).toFixed(1)},${(baseY + h * 0.12).toFixed(1)} ${rightX.toFixed(1)},${rFootY.toFixed(1)} Q${rCtrlX.toFixed(1)},${rCtrlY.toFixed(1)} ${apexX.toFixed(1)},${apexY.toFixed(1)} Z" fill="${p.mountainShadow}" opacity="${shadowOp.toFixed(2)}"/>`
  );

  // Fanning diagonal hatch strokes on shadowed right slope
  if (mStyle !== 'blueprint' && mStyle !== 'watercolor') {
    const hatchCount = 5;
    for (let i = 1; i <= hatchCount; i++) {
      const t = i / (hatchCount + 1);
      const sx = apexX + (ridgeBaseX - apexX) * t;
      const sy = apexY + (baseY - apexY) * t;
      const len = hw * (0.36 + t * 0.42);
      out.push(
        `<path d="M${sx.toFixed(1)},${sy.toFixed(1)} Q${(sx + len * 0.45).toFixed(1)},${(sy + len * 0.2).toFixed(1)} ${(sx + len * 0.85).toFixed(1)},${(sy + len * 0.34).toFixed(1)}" fill="none" stroke="${p.ink}" stroke-width="0.7" opacity="0.68" stroke-linecap="round"/>`
      );
    }
    // Delicate left-slope scree ticks
    for (let i = 1; i <= 3; i++) {
      const t = i / 4.2;
      const tx = apexX + (rMid2X - apexX) * t;
      const ty = apexY + (rMid2Y - apexY) * t;
      const dx = -hw * (0.16 + rng() * 0.2) * t;
      const dy = h * (0.08 + rng() * 0.07);
      out.push(
        `<path d="M${tx.toFixed(1)},${ty.toFixed(1)} L${(tx + dx).toFixed(1)},${(ty + dy).toFixed(1)}" fill="none" stroke="${p.inkSoft}" stroke-width="0.65" opacity="0.52" stroke-linecap="round"/>`
      );
    }
  }

  // Snow cap
  if (snow && !volcano) {
    out.push(
      `<path d="M${apexX.toFixed(1)},${apexY.toFixed(1)} L${(apexX - hw * 0.25).toFixed(1)},${(apexY + h * 0.28).toFixed(1)} L${(apexX - hw * 0.06).toFixed(1)},${(apexY + h * 0.22).toFixed(1)} L${rMid1X.toFixed(1)},${Math.min(rMid1Y, apexY + h * 0.32).toFixed(1)} L${(apexX + hw * 0.22).toFixed(1)},${(apexY + h * 0.29).toFixed(1)} Z" fill="${p.snow}" opacity="0.88"/>`
    );
  }

  // Open sweeping outer contour & central ridge spine
  out.push(
    `<path d="M${leftX.toFixed(1)},${lFootY.toFixed(1)} Q${lCtrlX.toFixed(1)},${lCtrlY.toFixed(1)} ${apexX.toFixed(1)},${apexY.toFixed(1)} Q${rCtrlX.toFixed(1)},${rCtrlY.toFixed(1)} ${rightX.toFixed(1)},${rFootY.toFixed(1)}" fill="none" stroke="${p.ink}" stroke-width="1.35" stroke-linejoin="round" stroke-linecap="round"/>`
  );
  out.push(
    `<path d="M${apexX.toFixed(1)},${apexY.toFixed(1)} L${rMid1X.toFixed(1)},${rMid1Y.toFixed(1)} L${rMid2X.toFixed(1)},${rMid2Y.toFixed(1)} L${ridgeBaseX.toFixed(1)},${(baseY + h * 0.05).toFixed(1)}" fill="none" stroke="${p.ink}" stroke-width="1.05" stroke-linecap="round"/>`
  );

  // Volcano crater & drifting smoke wisps
  if (volcano) {
    out.push(`<ellipse cx="${apexX.toFixed(1)}" cy="${(apexY + 2).toFixed(1)}" rx="${(w * 0.14).toFixed(1)}" ry="${(h * 0.075).toFixed(1)}" fill="#331c14"/>`);
    out.push(`<ellipse cx="${apexX.toFixed(1)}" cy="${(apexY + 1.5).toFixed(1)}" rx="${(w * 0.08).toFixed(1)}" ry="${(h * 0.04).toFixed(1)}" fill="#c85a2c" opacity="0.82"/>`);
    for (let s = 0; s < 3; s++) {
      out.push(
        `<path d="M${(apexX + (s - 1) * 3).toFixed(1)},${(apexY - 2).toFixed(1)} C${(apexX + 10 + s * 6).toFixed(1)},${(apexY - h * 0.35).toFixed(1)} ${(apexX + 22 + s * 9).toFixed(1)},${(apexY - h * 0.52).toFixed(1)} ${(apexX + 42 + s * 10).toFixed(1)},${(apexY - h * 0.68 - s * 4).toFixed(1)}" fill="none" stroke="${p.inkSoft}" stroke-width="1.5" opacity="0.45" stroke-linecap="round"/>`
      );
    }
  }
  return out.join('');
}

/**
 * Organic scalloped clumped tree glyph with southern trunk & crescent shadow.
 */
function treeSvg(x, y, r, subtype, showTrunk, style, rng) {
  const p = style.palette;
  const fStyle = style.forests?.style || 'clumped_ink';

  if (fStyle === 'blueprint_symbol') {
    return `<g><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(r * 0.78).toFixed(1)}" fill="${p.forestCanopy}" stroke="${p.forestShadow || p.inkSoft}" stroke-width="0.9"/><path d="M${(x - r * 0.35).toFixed(1)},${y.toFixed(1)} H${(x + r * 0.35).toFixed(1)} M${x.toFixed(1)},${(y - r * 0.35).toFixed(1)} V${(y + r * 0.35).toFixed(1)}" stroke="${p.forestShadow || p.inkSoft}" stroke-width="0.7"/></g>`;
  }

  if (fStyle === 'watercolor_cloud') {
    const fill = subtype === 'dark' ? p.forestDarkWash : p.forestCanopy;
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(r * 1.05).toFixed(1)}" fill="${fill}" opacity="0.72" stroke="${p.forestShadow}" stroke-width="0.6" stroke-opacity="0.35"/>`;
  }

  const out = [];
  if (showTrunk && style.forests?.showTrunks !== false) {
    out.push(`<path d="M${(x - 0.8).toFixed(1)},${(y + r * 0.35).toFixed(1)} L${(x - 0.8).toFixed(1)},${(y + r * 1.15).toFixed(1)} M${(x + 1.1).toFixed(1)},${(y + r * 0.35).toFixed(1)} L${(x + 1.0).toFixed(1)},${(y + r * 1.05).toFixed(1)}" stroke="${p.ink}" stroke-width="0.9"/>`);
  }

  const isPine = subtype === 'pine' || (subtype === 'dark' && rng() > 0.36);
  if (isPine) {
    const h = r * 2.1;
    const hw = r * 0.92;
    const fill = subtype === 'dark' ? p.forestWash : p.forestCanopy;
    out.push(`<path d="M${x.toFixed(1)},${(y - h * 0.68).toFixed(1)} L${(x + hw).toFixed(1)},${(y + h * 0.28).toFixed(1)} L${(x + hw * 0.45).toFixed(1)},${(y + h * 0.2).toFixed(1)} L${(x + hw * 1.02).toFixed(1)},${(y + h * 0.52).toFixed(1)} L${(x - hw * 1.02).toFixed(1)},${(y + h * 0.52).toFixed(1)} L${(x - hw * 0.45).toFixed(1)},${(y + h * 0.2).toFixed(1)} L${(x - hw).toFixed(1)},${(y + h * 0.28).toFixed(1)} Z" fill="${fill}" stroke="${p.ink}" stroke-width="0.82" stroke-linejoin="round"/>`);
    out.push(`<path d="M${x.toFixed(1)},${(y - h * 0.68).toFixed(1)} L${(x + hw).toFixed(1)},${(y + h * 0.28).toFixed(1)} L${x.toFixed(1)},${(y + h * 0.52).toFixed(1)} Z" fill="${p.forestShadow}" opacity="0.48"/>`);
  } else {
    // Scalloped billowing oak/mixed canopy cluster
    const fill = subtype === 'dark' ? p.forestWash : p.forestCanopy;
    const rx = r * 0.96;
    const ry = r * 0.82;
    const d = `M${(x - rx).toFixed(1)},${(y + ry * 0.2).toFixed(1)}
      C${(x - rx * 1.08).toFixed(1)},${(y - ry * 0.65).toFixed(1)} ${(x - rx * 0.35).toFixed(1)},${(y - ry * 1.15).toFixed(1)} ${(x + rx * 0.05).toFixed(1)},${(y - ry * 0.88).toFixed(1)}
      C${(x + rx * 0.52).toFixed(1)},${(y - ry * 1.18).toFixed(1)} ${(x + rx * 1.15).toFixed(1)},${(y - ry * 0.48).toFixed(1)} ${(x + rx * 0.92).toFixed(1)},${(y + ry * 0.26).toFixed(1)}
      C${(x + rx * 0.62).toFixed(1)},${(y + ry * 0.92).toFixed(1)} ${(x - rx * 0.58).toFixed(1)},${(y + ry * 0.95).toFixed(1)} ${(x - rx).toFixed(1)},${(y + ry * 0.2).toFixed(1)} Z`;
    out.push(`<path d="${d}" fill="${fill}" stroke="none"/>`);
    if (style.forests?.hatchShadow !== false) {
      out.push(`<path d="M${(x + rx * 0.1).toFixed(1)},${(y - ry * 0.55).toFixed(1)} C${(x + rx * 1.05).toFixed(1)},${(y - ry * 0.32).toFixed(1)} ${(x + rx * 1.02).toFixed(1)},${(y + ry * 0.88).toFixed(1)} ${(x - rx * 0.3).toFixed(1)},${(y + ry * 0.72).toFixed(1)} C${(x + rx * 0.36).toFixed(1)},${(y + ry * 0.45).toFixed(1)} ${(x + rx * 0.42).toFixed(1)},${(y - ry * 0.05).toFixed(1)} ${(x + rx * 0.1).toFixed(1)},${(y - ry * 0.55).toFixed(1)} Z" fill="${p.forestShadow}" opacity="0.4"/>`);
    }
    out.push(`<path d="M${(x - rx).toFixed(1)},${(y + ry * 0.2).toFixed(1)} C${(x - rx * 1.08).toFixed(1)},${(y - ry * 0.65).toFixed(1)} ${(x - rx * 0.35).toFixed(1)},${(y - ry * 1.15).toFixed(1)} ${(x + rx * 0.05).toFixed(1)},${(y - ry * 0.88).toFixed(1)} C${(x + rx * 0.52).toFixed(1)},${(y - ry * 1.18).toFixed(1)} ${(x + rx * 1.15).toFixed(1)},${(y - ry * 0.48).toFixed(1)} ${(x + rx * 0.92).toFixed(1)},${(y + ry * 0.26).toFixed(1)}" fill="none" stroke="${p.ink}" stroke-width="0.85" stroke-linecap="round"/>`);
  }
  return out.join('');
}

function pointGlyphSvg(pt, style) {
  const p = style.palette;
  const s = pt.props?.size || 1.0;
  const { x, y, kind } = pt;
  let body = '';

  if (kind === 'capital') {
    body = `<rect x="-9" y="-2" width="18" height="8" fill="${p.landBase}" stroke="${p.ink}" stroke-width="1.2"/>
      <path d="M-8,-2 V-10 H-4 V-2 M4,-2 V-10 H8 V-2 M-3,-2 V-15 L0,-19 L3,-15 V-2" fill="${p.landBase}" stroke="${p.ink}" stroke-width="1.2" stroke-linejoin="round"/>
      <rect x="-1.5" y="1" width="3" height="5" fill="${p.ink}"/>`;
  } else if (kind === 'city') {
    body = `<rect x="-7" y="-1" width="14" height="6" fill="${p.landBase}" stroke="${p.ink}" stroke-width="1.2"/>
      <path d="M-4,-1 V-9 L0,-12 L4,-9 V-1" fill="${p.landBase}" stroke="${p.ink}" stroke-width="1.2"/>
      <circle cx="0" cy="2" r="1.4" fill="${p.ink}"/>`;
  } else if (kind === 'castle' || kind === 'fortress') {
    const w = kind === 'fortress' ? 9 : 7;
    body = `<path d="M${-w},5 V-6 H${-w + 3} V-3 H-2 V-7 H2 V-3 H${w - 3} V-6 H${w} V5 Z" fill="${p.landBase}" stroke="${p.ink}" stroke-width="1.2" stroke-linejoin="round"/>
      <rect x="-1.8" y="0.5" width="3.6" height="4.5" fill="${p.ink}"/>`;
  } else if (kind === 'tower') {
    body = `<path d="M-4,6 L-2.8,-11 L-4.2,-13 H4.2 L2.8,-11 L4,6 Z" fill="${p.landBase}" stroke="${p.ink}" stroke-width="1.2"/>
      <rect x="-0.8" y="-9" width="1.6" height="3" fill="${p.ink}"/>`;
  } else if (kind === 'ruins') {
    body = `<path d="M-6,4 V-4 L-3,-6 V4 M2,4 V-2 L6,-5 V4 M-8,4 H8" fill="none" stroke="${p.ink}" stroke-width="1.3" stroke-linecap="round"/>`;
  } else if (kind === 'port') {
    body = `<circle cx="0" cy="-4.5" r="2" fill="none" stroke="${p.ink}" stroke-width="1.3"/>
      <path d="M0,-2.5 V5.5 M-4.5,0 H4.5 M-4.6,2.2 A4.8,4.8 0 0 0 4.6,2.2" fill="none" stroke="${p.ink}" stroke-width="1.3" stroke-linecap="round"/>`;
  } else if (kind === 'village') {
    body = `<circle r="2.7" fill="${p.ink}" stroke="${p.landBase}" stroke-width="0.9"/>`;
  } else if (kind === 'ship') {
    if (style.ornaments?.showShips === false) return '';
    body = `<path d="M-12,2 Q0,8 13,1 L9,7 H-9 Z" fill="${p.ink}"/>
      <path d="M0,2 V-16 M0,-16 L-6,-14.5 L0,-13" fill="none" stroke="${p.ink}" stroke-width="1.15"/>
      <path d="M-1,-13 Q9,-7 1,-1 L-7,-2 Q-2,-8 -1,-13 Z" fill="${p.landBase}" stroke="${p.ink}" stroke-width="1.1"/>
      <path d="M-14,9 Q0,11.5 14,9 M-8,12 H8" fill="none" stroke="${p.ink}" stroke-width="0.85" opacity="0.7"/>`;
  } else if (kind === 'sea_monster') {
    if (style.ornaments?.showMonsters === false) return '';
    body = `<path d="M-22,4 C-18,-8 -10,-8 -7,4 C-3,-10 6,-10 9,4 C13,-12 22,-16 26,-10 Q22,-8 19,-7" fill="${p.oceanBase}" stroke="${p.ink}" stroke-width="1.25" stroke-linejoin="round"/>
      <path d="M-14,-4 L-16,-9 L-11,-5 M1,-5 L0,-11 L4,-5" fill="none" stroke="${p.ink}" stroke-width="1.15"/>
      <path d="M-25,5 Q-12,7.5 2,5 Q14,7.5 24,5" fill="none" stroke="${p.ink}" stroke-width="0.9"/>`;
  } else {
    body = `<circle r="4.6" fill="${p.landBase}" stroke="${p.ink}" stroke-width="1.35"/><circle r="1.8" fill="${p.ink}"/>`;
  }

  return `<g transform="translate(${x.toFixed(1)},${y.toFixed(1)}) scale(${s.toFixed(2)})">${body}</g>`;
}

/**
 * Renders curved labels using individually rotated glyph <text> elements
 * along Catmull-Rom spline paths (100% compatible with browsers, Inkscape, and librsvg).
 */
function curvedLabelSvg(label, style) {
  const p = style.palette;
  const isSea = label.role === 'sea';
  const font = isSea ? style.typography.regionFont : style.typography.displayFont;
  const fStyle = isSea && style.typography.seaItalic ? 'font-style="italic"' : '';
  const fontSize = label.fontSize || (isSea ? 20 : 16);
  const tracking = label.tracking ?? (isSea ? style.typography.seaTracking : style.typography.regionTracking);
  const text = label.text || '';
  if (!text) return '';

  if (!label.path || label.path.length < 2) {
    return `<text x="${label.x.toFixed(1)}" y="${label.y.toFixed(1)}" font-family="${esc(font)}" font-size="${fontSize}" font-weight="600" ${fStyle} letter-spacing="${tracking}" fill="${p.ink}" stroke="${p.halo}" stroke-width="${style.typography.haloWidth}" paint-order="stroke fill" text-anchor="middle" dominant-baseline="central">${esc(text)}</text>`;
  }

  const smoothPts = sampleCatmullRom(label.path, 10);
  const reversed = smoothPts[smoothPts.length - 1][0] < smoothPts[0][0];
  const pts = reversed ? smoothPts.slice().reverse() : smoothPts;
  const pathLen = polylineLength(pts);

  const charWidths = Array.from(text).map((ch) => {
    if (ch === ' ') return fontSize * 0.36;
    if ('ilIj1.,'.includes(ch)) return fontSize * 0.36;
    if ('MWm'.includes(ch)) return fontSize * 0.86;
    return fontSize * (isSea ? 0.56 : 0.68);
  });
  const baseTextW = charWidths.reduce((a, b) => a + b, 0);
  const gaps = Math.max(1, text.length - 1);
  // Fit tracking gracefully so curved labels NEVER clip or pile up at path endpoints!
  const effectiveTracking = baseTextW + tracking * gaps > pathLen * 0.96
    ? Math.max(0.2, (pathLen * 0.96 - baseTextW) / gaps)
    : tracking;
  const totalW = baseTextW + effectiveTracking * gaps;
  let cursor = Math.max(0, (pathLen - totalW) * 0.5);

  const glyphs = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const cw = charWidths[i];
    if (ch !== ' ') {
      const s = samplePolylineAt(pts, Math.min(pathLen - 0.5, cursor + cw * 0.5));
      const deg = (s.angle * 180) / Math.PI;
      glyphs.push(
        `<text transform="translate(${s.x.toFixed(1)},${s.y.toFixed(1)}) rotate(${deg.toFixed(1)})" font-family="${esc(font)}" font-size="${fontSize}" font-weight="600" ${fStyle} fill="${p.ink}" opacity="${isSea ? '0.88' : '0.94'}" stroke="${p.halo}" stroke-width="${(style.typography.haloWidth ?? 3.4).toFixed(1)}" stroke-linejoin="round" paint-order="stroke fill" text-anchor="middle" dominant-baseline="central">${esc(ch)}</text>`
      );
    }
    cursor += cw + effectiveTracking;
  }
  return `<g>${glyphs.join('')}</g>`;
}

function cornerFlourishSvg(cx, cy, sx, sy, p) {
  return `<g transform="translate(${cx},${cy}) scale(${sx},${sy})">
    <path d="M0,0 L44,0 C38,12 26,6 20,18 C14,24 10,32 0,44 Z" fill="${p.cartoucheFill || p.landBase}" stroke="${p.ink}" stroke-width="1.3"/>
    <path d="M6,6 C22,4 24,20 14,20 C8,20 8,12 13,12" fill="none" stroke="${p.ink}" stroke-width="1.1"/>
    <path d="M35.2,8 A3.2,3.2 0 1 1 32,4.8" fill="none" stroke="${p.ink}" stroke-width="1.0"/>
    <path d="M11.2,32 A3.2,3.2 0 1 1 8,28.8" fill="none" stroke="${p.ink}" stroke-width="1.0"/>
  </g>`;
}

function cartoucheSvg(cart, doc, style) {
  if (!cart || cart.visible === false) return '';
  const p = style.palette;
  const cs = style.ornaments?.cartoucheStyle || 'shield_ribbon';
  const w = cart.width || 224;
  const h = cart.height || 122;
  const hw = w * 0.5;
  const hh = h * 0.5;
  const title = cart.title || doc.title || 'Neue Welt';
  const subtitle = cart.subtitle || '';
  const titleSize = title.length > 14 ? 19 : 23;

  let frame = '';
  if (cs === 'tech_box') {
    frame = `<rect x="${-hw}" y="${-hh * 0.78}" width="${w}" height="${h * 0.78}" fill="${p.cartoucheFill}" stroke="${p.ink}" stroke-width="1.8"/>
      <rect x="${-hw + 6}" y="${-hh * 0.78 + 6}" width="${w - 12}" height="${h * 0.78 - 12}" fill="none" stroke="${p.cartoucheAccent || p.inkSoft}" stroke-width="0.9"/>`;
  } else if (cs === 'rect_atlas') {
    frame = `<rect x="${-hw}" y="${-hh * 0.78}" width="${w}" height="${h * 0.78}" rx="8" fill="${p.cartoucheFill}" stroke="${p.ink}" stroke-width="2"/>
      <rect x="${-hw + 7}" y="${-hh * 0.78 + 7}" width="${w - 14}" height="${h * 0.78 - 14}" rx="5" fill="none" stroke="${p.cartoucheAccent || p.inkSoft}" stroke-width="0.9"/>`;
  } else {
    const outer = `M0,${(-hh * 1.12).toFixed(1)}
      C18,${(-hh * 0.92).toFixed(1)} ${(hw * 0.52).toFixed(1)},${(-hh * 0.94).toFixed(1)} ${(hw * 0.88).toFixed(1)},${(-hh * 0.78).toFixed(1)}
      C${(hw * 1.1).toFixed(1)},${(-hh * 0.54).toFixed(1)} ${(hw * 1.08).toFixed(1)},${(-hh * 0.22).toFixed(1)} ${(hw * 0.96).toFixed(1)},0
      C${(hw * 1.08).toFixed(1)},${(hh * 0.26).toFixed(1)} ${(hw * 1.06).toFixed(1)},${(hh * 0.56).toFixed(1)} ${(hw * 0.88).toFixed(1)},${(hh * 0.78).toFixed(1)}
      C${(hw * 0.52).toFixed(1)},${(hh * 0.94).toFixed(1)} 18,${(hh * 0.94).toFixed(1)} 0,${(hh * 1.14).toFixed(1)}
      C-18,${(hh * 0.94).toFixed(1)} ${(-hw * 0.52).toFixed(1)},${(hh * 0.94).toFixed(1)} ${(-hw * 0.88).toFixed(1)},${(hh * 0.78).toFixed(1)}
      C${(-hw * 1.06).toFixed(1)},${(hh * 0.56).toFixed(1)} ${(-hw * 1.08).toFixed(1)},${(hh * 0.26).toFixed(1)} ${(-hw * 0.96).toFixed(1)},0
      C${(-hw * 1.08).toFixed(1)},${(-hh * 0.22).toFixed(1)} ${(-hw * 1.1).toFixed(1)},${(-hh * 0.54).toFixed(1)} ${(-hw * 0.88).toFixed(1)},${(-hh * 0.78).toFixed(1)}
      C${(-hw * 0.52).toFixed(1)},${(-hh * 0.94).toFixed(1)} -18,${(-hh * 0.92).toFixed(1)} 0,${(-hh * 1.12).toFixed(1)} Z`;
    const finial = (fy) => `<path d="M0,${(fy - 12).toFixed(1)} L10,${fy.toFixed(1)} L0,${(fy + 12).toFixed(1)} L-10,${fy.toFixed(1)} Z" fill="${p.ink}"/>
      <path d="M0,${(fy - 5).toFixed(1)} L4.5,${fy.toFixed(1)} L0,${(fy + 5).toFixed(1)} L-4.5,${fy.toFixed(1)} Z" fill="${p.cartoucheFill}"/>`;
    frame = `<rect x="${-hw + 4}" y="${-hh * 0.76 + 5}" width="${w}" height="${h * 0.76}" rx="16" fill="rgba(34,22,10,0.22)"/>
      <path d="${outer}" fill="${p.oceanDeep || p.cartoucheFill}" stroke="${p.ink}" stroke-width="2"/>
      <rect x="${(-hw * 0.82).toFixed(1)}" y="${(-hh * 0.66).toFixed(1)}" width="${(w * 0.82).toFixed(1)}" height="${(h * 0.66).toFixed(1)}" rx="12" fill="${p.cartoucheFill}" stroke="${p.ink}" stroke-width="1.45"/>
      <rect x="${(-hw * 0.77).toFixed(1)}" y="${(-hh * 0.59).toFixed(1)}" width="${(w * 0.77).toFixed(1)}" height="${(h * 0.59).toFixed(1)}" rx="9" fill="none" stroke="${p.inkSoft}" stroke-width="0.8"/>
      ${finial(-hh * 0.74)}
      ${finial(hh * 0.74)}`;
  }

  return `<g transform="translate(${cart.x},${cart.y})">
    ${frame}
    <text y="${subtitle ? -5 : 2}" text-anchor="middle" dominant-baseline="central" font-family="${esc(style.typography.displayFont)}" font-size="${titleSize}" font-weight="700" fill="${p.ink}">${esc(title)}</text>
    ${subtitle ? `<text y="18" text-anchor="middle" dominant-baseline="central" font-family="${esc(style.typography.labelFont)}" font-size="12.5" font-style="italic" fill="${p.inkSoft}">${esc(subtitle.slice(0, 30))}</text>` : ''}
  </g>`;
}

function compassSvg(cmp, style) {
  if (!cmp || cmp.visible === false) return '';
  const p = style.palette;
  const r = cmp.radius || 42;
  const rays = [];
  for (let i = 0; i < 16; i++) {
    if (i % 4 === 0) continue;
    const deg = (i / 16) * 360;
    const isInter = i % 2 === 0;
    const len = isInter ? r * 0.72 : r * 0.48;
    const hw = isInter ? r * 0.1 : r * 0.06;
    rays.push(`<g transform="rotate(${deg})">
      <path d="M0,${(-len).toFixed(1)} L${hw.toFixed(1)},0 L0,0 Z" fill="${p.ink}"/>
      <path d="M0,${(-len).toFixed(1)} L${(-hw).toFixed(1)},0 L0,0 Z" fill="${p.landBase}" stroke="${p.ink}" stroke-width="0.6"/>
    </g>`);
  }
  const card = (deg) => `<g transform="rotate(${deg})">
    <path d="M0,${(-r * 0.96).toFixed(1)} L${(r * 0.155).toFixed(1)},0 L0,0 Z" fill="${p.ink}"/>
    <path d="M0,${(-r * 0.96).toFixed(1)} L${(-r * 0.155).toFixed(1)},0 L0,0 Z" fill="${p.landBase}"/>
    <path d="M0,${(-r * 0.96).toFixed(1)} L${(r * 0.155).toFixed(1)},0 L0,0 L${(-r * 0.155).toFixed(1)},0 Z" fill="none" stroke="${p.ink}" stroke-width="1"/>
  </g>`;
  return `<g transform="translate(${cmp.x},${cmp.y})">
    <circle r="${(r * 0.76).toFixed(1)}" fill="${p.oceanBase}" opacity="0.72"/>
    <circle r="${(r * 0.68).toFixed(1)}" fill="none" stroke="${p.ink}" stroke-width="1.25"/>
    <circle r="${(r * 0.56).toFixed(1)}" fill="none" stroke="${p.ink}" stroke-width="0.85"/>
    ${rays.join('')}
    ${[0, 90, 180, 270].map(card).join('')}
    <circle r="3.2" fill="${p.landBase}" stroke="${p.ink}" stroke-width="1.1"/>
    <text y="${(-r - 8).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="11.5" font-weight="700" font-family="${esc(style.typography.displayFont)}" fill="${p.ink}">N</text>
    <text y="${(r + 10).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="11.5" font-weight="700" font-family="${esc(style.typography.displayFont)}" fill="${p.ink}">S</text>
    <text x="${(r + 10).toFixed(1)}" y="0" text-anchor="middle" dominant-baseline="central" font-size="11.5" font-weight="700" font-family="${esc(style.typography.displayFont)}" fill="${p.ink}">O</text>
    <text x="${(-r - 10).toFixed(1)}" y="0" text-anchor="middle" dominant-baseline="central" font-size="11.5" font-weight="700" font-family="${esc(style.typography.displayFont)}" fill="${p.ink}">W</text>
  </g>`;
}

export function exportMapToSvg(doc, styleSpec = null) {
  const style = styleSpec || getBuiltinStyle(doc.styleId);
  const p = style.palette;
  const w = doc.width;
  const h = doc.height;
  const vis = doc.layersVisible || {};
  const frameMargin = style.ornaments?.borderMargin || 16;
  const clipInset = doc.ornaments?.border !== false ? frameMargin + 5.5 : 0;

  const defs = [];
  defs.push(`<radialGradient id="oceanGrad" cx="48%" cy="46%" r="72%">
    <stop offset="0%" stop-color="${p.oceanBase}"/>
    <stop offset="68%" stop-color="${p.oceanDeep}"/>
    <stop offset="100%" stop-color="${p.oceanVignette}"/>
  </radialGradient>`);
  defs.push(`<filter id="softBiome" x="-15%" y="-15%" width="130%" height="130%"><feGaussianBlur stdDeviation="8"/></filter>`);
  defs.push(`<clipPath id="frameClip"><rect x="${clipInset}" y="${clipInset}" width="${w - clipInset * 2}" height="${h - clipInset * 2}"/></clipPath>`);

  const landPolys = (doc.polygons || []).filter((pl) => pl.kind === 'landmass');
  const landUnionPath = landPolys.map((pl) => ptsToPath(pl.points, true)).join(' ');
  if (landUnionPath) {
    defs.push(`<clipPath id="landClip"><path d="${landUnionPath}"/></clipPath>`);
    defs.push(`<mask id="rippleMask">
      <rect x="0" y="0" width="${w}" height="${h}" fill="white"/>
      <path d="${landUnionPath}" fill="black"/>
    </mask>`);
  }

  const layers = [];
  layers.push(`<g id="layer-ocean"><rect width="${w}" height="${h}" fill="url(#oceanGrad)"/></g>`);

  // Coastal ripples
  if (vis.ripples !== false && landUnionPath && style.coastline.rippleCount > 0) {
    const rings = [];
    for (let i = style.coastline.rippleCount; i >= 1; i--) {
      const sw = i * style.coastline.rippleSpacing * 2;
      const op = (style.coastline.rippleOpacity * (1 - (i - 1) / (style.coastline.rippleCount + 1.2))).toFixed(2);
      rings.push(`<path d="${landUnionPath}" fill="none" stroke="${p.inkSoft}" stroke-width="${sw.toFixed(1)}" opacity="${op}" stroke-linejoin="round"/>`);
      rings.push(`<path d="${landUnionPath}" fill="none" stroke="${p.oceanBase}" stroke-width="${Math.max(1, sw - style.coastline.rippleWidth * 2).toFixed(1)}" stroke-linejoin="round"/>`);
    }
    layers.push(`<g id="layer-ripples" mask="url(#rippleMask)">${rings.join('')}</g>`);
  }

  // Landmasses
  if (vis.landmasses !== false) {
    const landNodes = landPolys.map((pl) => `<path d="${ptsToPath(pl.points, true)}" fill="${p.landBase}" stroke="none"/>`);
    layers.push(`<g id="layer-landmasses">${landNodes.join('')}</g>`);
  }

  // Soft feathered Biomes
  if (vis.biomes !== false) {
    const bioColors = { snow: p.snow, desert: p.desert, wasteland: p.wasteland, grassland: p.grassland, marsh: p.marsh };
    const nodes = (doc.polygons || [])
      .filter((pl) => bioColors[pl.kind])
      .map((pl) => `<path d="${ptsToPath(pl.points, true)}" fill="${bioColors[pl.kind]}" opacity="${pl.kind === 'snow' ? '0.68' : pl.kind === 'wasteland' ? '0.46' : '0.38'}" filter="url(#softBiome)"/>`);
    layers.push(`<g id="layer-biomes"${landUnionPath ? ' clip-path="url(#landClip)"' : ''}>${nodes.join('')}</g>`);
  }

  // Lakes
  if (vis.lakes !== false) {
    const lakeNodes = (doc.polygons || [])
      .filter((pl) => pl.kind === 'lake')
      .map((pl) => `<path d="${ptsToPath(pl.points, true)}" fill="${p.lakeFill}" stroke="${p.ink}" stroke-width="1.25"/>`);
    layers.push(`<g id="layer-lakes">${lakeNodes.join('')}</g>`);
  }

  // Tapered Rivers
  if (vis.rivers !== false) {
    const rivNodes = [];
    for (const l of (doc.polylines || []).filter((x) => x.kind === 'river')) {
      const pts = l.points.length >= 3 ? sampleCatmullRom(l.points, 6) : l.points;
      const startW = Number(l.props?.width) || 1.0;
      const endW = Number(l.props?.mouthWidth) || 3.4;
      const col = style.rivers?.colorMode === 'water' || style.rivers?.colorMode === 'blueprint' ? p.river : p.ink;
      const segs = pts.length - 1;
      for (let i = 0; i < segs; i++) {
        const t = i / Math.max(1, segs);
        const sw = startW + (endW - startW) * Math.pow(t, 1.35);
        rivNodes.push(`<line x1="${pts[i][0].toFixed(1)}" y1="${pts[i][1].toFixed(1)}" x2="${pts[i + 1][0].toFixed(1)}" y2="${pts[i + 1][1].toFixed(1)}" stroke="${col}" stroke-width="${sw.toFixed(2)}" stroke-linecap="round"/>`);
      }
    }
    layers.push(`<g id="layer-rivers">${rivNodes.join('')}</g>`);
  }

  // Roads / Sea routes / Borders
  if (vis.roads !== false) {
    const rNodes = (doc.polylines || [])
      .filter((l) => ['road', 'trail', 'sea_route', 'border'].includes(l.kind))
      .map((l) => {
        const col = l.kind === 'border' ? p.border : l.kind === 'sea_route' ? p.seaRoute : p.road;
        const dash = l.kind === 'sea_route' ? '2,5' : l.kind === 'trail' ? '2,4' : l.kind === 'border' ? '8,4,2,4' : '5.5,4';
        const pts = l.points.length >= 3 ? sampleCatmullRom(l.points, 4) : l.points;
        return `<path d="${ptsToPath(pts, false)}" fill="none" stroke="${col}" stroke-width="${l.props?.width || 1.2}" stroke-dasharray="${dash}" stroke-linecap="round" opacity="${l.kind === 'sea_route' ? '0.68' : '0.88'}"/>`;
      });
    layers.push(`<g id="layer-roads">${rNodes.join('')}</g>`);
  }

  // Hills
  if (vis.hills !== false) {
    const hNodes = [];
    for (const pl of (doc.polygons || []).filter((x) => x.kind === 'hills')) {
      const b = getBounds(pl.points);
      const rng = mulberry32(pl.seed || 77);
      for (let y = b.minY + 8; y < b.maxY - 4; y += 14) {
        for (let x = b.minX + 8; x < b.maxX - 4; x += 21) {
          const px = x + (rng() - 0.5) * 10;
          const py = y + (rng() - 0.5) * 6;
          if (!pointInPolygon([px, py], pl.points)) continue;
          const rx = 9 + rng() * 5;
          const ry = 5.5 + rng() * 3.5;
          hNodes.push(`<path d="M${(px - rx).toFixed(1)},${py.toFixed(1)} Q${px.toFixed(1)},${(py - ry * 1.5).toFixed(1)} ${(px + rx).toFixed(1)},${py.toFixed(1)}" fill="${p.landBase}" stroke="${p.inkSoft}" stroke-width="1.0"/>`);
        }
      }
    }
    layers.push(`<g id="layer-hills">${hNodes.join('')}</g>`);
  }

  // Scalloped clumped Forests
  if (vis.forests !== false) {
    const fNodes = [];
    const trees = [];
    for (const pl of (doc.polygons || []).filter((x) => x.kind === 'forest')) {
      const wash = pl.props?.subtype === 'dark' ? p.forestDarkWash : p.forestWash;
      fNodes.push(`<path d="${ptsToPath(pl.points, true)}" fill="${wash}" opacity="${style.forests?.style === 'blueprint_symbol' ? '0.35' : '0.62'}"/>`);
      const b = getBounds(pl.points);
      const rng = mulberry32(pl.seed || 101);
      for (let y = b.minY + 4; y < b.maxY - 2; y += 7.8) {
        for (let x = b.minX + 4; x < b.maxX - 2; x += 9.8) {
          const px = x + (rng() - 0.5) * 6;
          const py = y + (rng() - 0.5) * 4.8;
          if (!pointInPolygon([px, py], pl.points)) continue;
          const isBottom = !pointInPolygon([px, py + 11], pl.points);
          trees.push({ x: px, y: py, r: 4.5 + rng() * 2.7, subtype: pl.props?.subtype || 'mixed', showTrunk: isBottom && rng() > 0.25, seed: Math.round(px * 19 + py * 37) + (pl.seed || 1) });
        }
      }
    }
    trees.sort((a, b) => a.y - b.y);
    for (const tr of trees) fNodes.push(treeSvg(tr.x, tr.y, tr.r, tr.subtype, tr.showTrunk, style, mulberry32(tr.seed)));
    layers.push(`<g id="layer-forests">${fNodes.join('')}</g>`);
  }

  // Mountains (concave chiaroscuro Tolkien peaks with foothills)
  if (vis.mountains !== false) {
    const peaks = [];
    const mScale = style.mountains?.scale ?? 1.05;
    for (const line of (doc.polylines || []).filter((l) => l.kind === 'mountain_ridge')) {
      const rng = mulberry32(line.seed || 201);
      const smooth = line.points.length >= 3 ? sampleCatmullRom(line.points, 4) : line.points;
      const len = polylineLength(smooth);
      const count = Math.max(2, Math.floor(len / (line.props?.peakSpacing || 21)));
      for (let i = 0; i <= count; i++) {
        const t = i / count;
        const s = samplePolylineAt(smooth, t * len);
        const sc = (line.props?.height || 1) * (0.74 + Math.sin(t * Math.PI) * 0.4) * (0.82 + rng() * 0.36) * mScale;
        peaks.push({ x: s.x + (rng() - 0.5) * 8, y: s.y + (rng() - 0.5) * 7, w: 32 * sc, h: 26 * sc, snow: Boolean(line.props?.snow) && rng() > 0.28, seed: i * 29 + (line.seed || 1) });
        if (line.props?.foothills !== false && rng() > 0.25) {
          const side = rng() > 0.5 ? 1 : -1;
          const ox = -Math.sin(s.angle) * side * (12 + rng() * 10);
          const oy = Math.cos(s.angle) * side * (9 + rng() * 7);
          const fsc = sc * (0.48 + rng() * 0.22);
          peaks.push({ x: s.x + ox, y: s.y + oy, w: 28 * fsc, h: 20 * fsc, snow: false, seed: i * 53 + (line.seed || 7) });
        }
      }
    }
    for (const pl of (doc.polygons || []).filter((x) => x.kind === 'mountain_range')) {
      const b = getBounds(pl.points);
      const rng = mulberry32(pl.seed || 301);
      for (let y = b.minY + 12; y < b.maxY - 4; y += 16) {
        for (let x = b.minX + 12; x < b.maxX - 4; x += 24) {
          const px = x + (rng() - 0.5) * 12;
          const py = y + (rng() - 0.5) * 8;
          if (!pointInPolygon([px, py], pl.points)) continue;
          const sc = (0.78 + rng() * 0.44) * mScale;
          peaks.push({ x: px, y: py, w: 30 * sc, h: 24 * sc, snow: rng() > 0.78, seed: Math.round(px * 13 + py) });
        }
      }
    }
    for (const pt of (doc.points || []).filter((x) => x.kind === 'peak' || x.kind === 'volcano')) {
      const sc = (pt.props?.size || 1.25) * mScale;
      peaks.push({ x: pt.x, y: pt.y, w: 36 * sc, h: 31 * sc, snow: pt.kind === 'peak' && pt.props?.snow !== false, volcano: pt.kind === 'volcano', seed: pt.seed || 44 });
    }
    peaks.sort((a, b) => a.y - b.y);
    layers.push(`<g id="layer-mountains">${peaks.map((pk) => peakSvg(pk, style, mulberry32(pk.seed))).join('')}</g>`);
  }

  // Crisp Coastlines
  if (vis.landmasses !== false && landUnionPath) {
    layers.push(`<g id="layer-coastlines"><path d="${landUnionPath}" fill="none" stroke="${p.ink}" stroke-width="${style.coastline.width}" stroke-linejoin="round"/></g>`);
  }

  // Settlements, ships & sea monster glyphs
  const placedBoxes = [];
  if (vis.settlements !== false) {
    const pts = (doc.points || []).filter((x) => !['peak', 'volcano'].includes(x.kind));
    const sNodes = pts.map((pt) => {
      if (pt.kind !== 'ship' && pt.kind !== 'sea_monster') {
        placedBoxes.push({ x1: pt.x - 10, y1: pt.y - 12, x2: pt.x + 10, y2: pt.y + 8 });
      }
      return pointGlyphSvg(pt, style);
    });
    layers.push(`<g id="layer-settlements">${sNodes.join('')}</g>`);
  }

  // Curved region/sea labels + collision-avoidant point labels
  if (vis.labels !== false) {
    const labelNodes = (doc.labels || []).map((lb) => curvedLabelSvg(lb, style));
    const labeledPts = (doc.points || []).filter((pt) => pt.name && pt.kind !== 'ship' && pt.kind !== 'sea_monster');
    const overlaps = (box) => placedBoxes.some((b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2));

    for (const pt of labeledPts) {
      const tw = pt.name.length * 6.4;
      const candidates = [
        { tx: pt.x + 10, ty: pt.y + 2, anchor: 'start', bx1: pt.x + 8, bx2: pt.x + 12 + tw, by1: pt.y - 6, by2: pt.y + 8 },
        { tx: pt.x - 10, ty: pt.y + 2, anchor: 'end', bx1: pt.x - 12 - tw, bx2: pt.x - 8, by1: pt.y - 6, by2: pt.y + 8 },
        { tx: pt.x, ty: pt.y + 15, anchor: 'middle', bx1: pt.x - tw * 0.5, bx2: pt.x + tw * 0.5, by1: pt.y + 8, by2: pt.y + 21 },
        { tx: pt.x, ty: pt.y - 16, anchor: 'middle', bx1: pt.x - tw * 0.5, bx2: pt.x + tw * 0.5, by1: pt.y - 22, by2: pt.y - 9 },
      ];
      let chosen = candidates[0];
      for (const c of candidates) {
        if (c.bx1 > 28 && c.bx2 < w - 28 && c.by1 > 28 && c.by2 < h - 28 && !overlaps({ x1: c.bx1, y1: c.by1, x2: c.bx2, y2: c.by2 })) {
          chosen = c;
          break;
        }
      }
      placedBoxes.push({ x1: chosen.bx1, y1: chosen.by1, x2: chosen.bx2, y2: chosen.by2 });
      labelNodes.push(
        `<text x="${chosen.tx.toFixed(1)}" y="${chosen.ty.toFixed(1)}" text-anchor="${chosen.anchor}" dominant-baseline="central" font-family="${esc(style.typography.labelFont)}" font-size="11.2" font-weight="500" fill="${p.ink}" stroke="${p.halo}" stroke-width="3.2" stroke-linejoin="round" paint-order="stroke fill">${esc(pt.name)}</text>`
      );
    }
    layers.push(`<g id="layer-labels">${labelNodes.join('')}</g>`);
  }

  // Ornaments (outside frameClip so border & flourishes sit razor-sharp on top)
  let ornamentLayer = '';
  if (vis.ornaments !== false) {
    const oNodes = [];
    const m = frameMargin;
    if (doc.ornaments?.border !== false) {
      oNodes.push(`<rect x="${m}" y="${m}" width="${w - m * 2}" height="${h - m * 2}" fill="none" stroke="${p.ink}" stroke-width="2.6"/>`);
      if (style.ornaments?.borderStyle !== 'minimal') {
        oNodes.push(`<rect x="${m + 5.5}" y="${m + 5.5}" width="${w - (m + 5.5) * 2}" height="${h - (m + 5.5) * 2}" fill="none" stroke="${p.ink}" stroke-width="1.05"/>`);
      }
      if (style.ornaments?.cornerFlourishes) {
        oNodes.push(cornerFlourishSvg(m + 5.5, m + 5.5, 1, 1, p));
        oNodes.push(cornerFlourishSvg(w - m - 5.5, m + 5.5, -1, 1, p));
        oNodes.push(cornerFlourishSvg(m + 5.5, h - m - 5.5, 1, -1, p));
        oNodes.push(cornerFlourishSvg(w - m - 5.5, h - m - 5.5, -1, -1, p));
      }
      if (style.ornaments?.borderStyle === 'classic_atlas' || style.ornaments?.borderStyle === 'blueprint_grid') {
        for (let i = 1; i < 10; i++) {
          const tx = m + ((w - m * 2) * i) / 10;
          oNodes.push(`<path d="M${tx.toFixed(1)},${m} v8 M${tx.toFixed(1)},${h - m} v-8" stroke="${p.inkSoft}" stroke-width="0.9"/>`);
          oNodes.push(`<text x="${tx.toFixed(1)}" y="${(m * 0.52).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="8.5" font-family="${esc(style.typography.labelFont)}" fill="${p.inkSoft}">${String.fromCharCode(64 + i)}</text>`);
        }
        for (let i = 1; i < 6; i++) {
          const ty = m + ((h - m * 2) * i) / 6;
          oNodes.push(`<path d="M${m},${ty.toFixed(1)} h8 M${w - m},${ty.toFixed(1)} h-8" stroke="${p.inkSoft}" stroke-width="0.9"/>`);
          oNodes.push(`<text x="${(m * 0.48).toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="8.5" font-family="${esc(style.typography.labelFont)}" fill="${p.inkSoft}">${i}</text>`);
        }
      }
    }
    oNodes.push(cartoucheSvg(doc.ornaments?.cartouche, doc, style));
    oNodes.push(compassSvg(doc.ornaments?.compass, style));
    const sb = doc.ornaments?.scaleBar;
    if (sb && sb.visible !== false) {
      const segW = 28;
      oNodes.push(`<g transform="translate(${sb.x},${sb.y})">
        <rect x="-8" y="-14" width="128" height="26" rx="4" fill="${p.halo}"/>
        ${[0, 1, 2, 3].map((i) => `<rect x="${i * segW}" y="0" width="${segW}" height="4.5" fill="${i % 2 === 0 ? p.ink : p.landBase}" stroke="${p.ink}" stroke-width="0.8"/>`).join('')}
        <text x="0" y="-6" text-anchor="middle" font-size="9" font-family="${esc(style.typography.labelFont)}" fill="${p.ink}">0</text>
        <text x="56" y="-6" text-anchor="middle" font-size="9" font-family="${esc(style.typography.labelFont)}" fill="${p.ink}">${Math.round((sb.maxValue || 200) / 2)}</text>
        <text x="104" y="-6" text-anchor="middle" font-size="9" font-family="${esc(style.typography.labelFont)}" fill="${p.ink}">${sb.maxValue || 200} ${esc(sb.unit || 'Meilen')}</text>
      </g>`);
    }
    ornamentLayer = `<g id="layer-ornaments">${oNodes.join('')}</g>`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" data-generator="MapBuilder v1" data-style="${esc(style.id)}">
  <title>${esc(doc.title || 'MapBuilder Karte')}</title>
  <defs>${defs.join('\n')}</defs>
  <g clip-path="url(#frameClip)">
    ${layers.join('\n    ')}
  </g>
  ${ornamentLayer}
</svg>`;
}
