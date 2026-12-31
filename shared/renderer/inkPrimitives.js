/**
 * Hand-drawn cartographic ink primitives.
 * Faithful Tolkien-style chiaroscuro mountains, clumped forests, medieval glyphs,
 * baroque corner flourishes, shield cartouche, 16-point compass rose, ships & sea serpent.
 */

import { jitterPoints, mulberry32 } from '../math/prng.js';

export function tracePath(ctx, points, closed = false) {
  if (!points || points.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i][0], points[i][1]);
  }
  if (closed) ctx.closePath();
}

export function drawInkPolyline(ctx, points, { closed = false, amplitude = 0.9, step = 14, seed = 7 } = {}) {
  const pts = amplitude > 0.05 ? jitterPoints(points, { amplitude, step, closed, seed }) : points;
  tracePath(ctx, pts, closed);
  ctx.stroke();
}

/**
 * Draws a single 2.5D Tolkien chiaroscuro mountain peak (or watercolor / blueprint variant).
 * Paints opaque land/parchment fill first so nearer peaks naturally occlude farther ones.
 */
export function drawMountainPeak(ctx, peak, style) {
  const { x, y, w, h, snow = false, volcano = false, seed = 17 } = peak;
  const rng = mulberry32(seed);
  const p = style.palette;
  const mStyle = style.mountains?.style || 'chiaroscuro';
  const hatchDens = style.mountains?.hatchDensity ?? 1.0;

  const hw = w * 0.5;
  const apexX = x + (rng() - 0.5) * w * 0.14;
  const apexY = y - h;
  const leftX = x - hw;
  const rightX = x + hw;
  const baseY = y + h * 0.09;

  // Jagged center ridge splitting sunlit left face from shadowed right face
  const rMid1X = apexX + (rng() - 0.42) * w * 0.14;
  const rMid1Y = apexY + h * 0.36;
  const rMid2X = apexX + (rng() - 0.55) * w * 0.12;
  const rMid2Y = apexY + h * 0.72;
  const ridgeBaseX = x + (rng() - 0.5) * w * 0.16;

  // Organic concave sweeping slopes flaring naturally into surrounding foothills (no hard baseline!)
  const lCtrlX = x - hw * (0.48 + rng() * 0.16);
  const lCtrlY = apexY + h * (0.58 + rng() * 0.14);
  const rCtrlX = x + hw * (0.46 + rng() * 0.16);
  const rCtrlY = apexY + h * (0.56 + rng() * 0.14);
  const lFootY = baseY + (rng() - 0.5) * 4;
  const rFootY = baseY + (rng() - 0.5) * 4;

  ctx.save();
  // 1. Opaque silhouette base to occlude peaks behind
  ctx.beginPath();
  ctx.moveTo(leftX, lFootY);
  ctx.quadraticCurveTo(lCtrlX, lCtrlY, apexX, apexY);
  ctx.quadraticCurveTo(rCtrlX, rCtrlY, rightX, rFootY);
  ctx.quadraticCurveTo(x, baseY + h * 0.18, leftX, lFootY);
  ctx.closePath();
  ctx.fillStyle = volcano ? p.wasteland : p.mountainLight;
  ctx.fill();

  // 2. Shadowed right face
  ctx.beginPath();
  ctx.moveTo(apexX, apexY);
  ctx.lineTo(rMid1X, rMid1Y);
  ctx.lineTo(rMid2X, rMid2Y);
  ctx.lineTo(ridgeBaseX, baseY + h * 0.08);
  ctx.quadraticCurveTo((ridgeBaseX + rightX) * 0.5, baseY + h * 0.12, rightX, rFootY);
  ctx.quadraticCurveTo(rCtrlX, rCtrlY, apexX, apexY);
  ctx.closePath();

  if (mStyle === 'blueprint') {
    ctx.fillStyle = p.mountainShadow;
    ctx.globalAlpha = 0.72;
    ctx.fill();
    ctx.globalAlpha = 1;
  } else if (mStyle === 'watercolor') {
    ctx.fillStyle = p.mountainShadow;
    ctx.globalAlpha = style.mountains?.shadowIntensity ?? 0.6;
    ctx.fill();
    ctx.globalAlpha = 1;
  } else {
    // Classic Tolkien heavy dark ink wedge + curving fanning hachures
    ctx.fillStyle = p.mountainShadow;
    ctx.globalAlpha = 0.36 + (style.mountains?.shadowIntensity ?? 0.9) * 0.48;
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.save();
    ctx.clip();
    const lines = Math.max(5, Math.round((8 + h * 0.22) * hatchDens));
    ctx.strokeStyle = p.ink;
    ctx.lineCap = 'round';
    for (let i = 0; i < lines; i++) {
      const t = i / Math.max(1, lines - 1);
      const sx = apexX + (ridgeBaseX - apexX) * t;
      const sy = apexY + (baseY - apexY) * t;
      const len = hw * (0.48 + t * 0.72);
      ctx.lineWidth = 0.75 + (1 - t) * 0.75;
      ctx.globalAlpha = 0.58 + rng() * 0.36;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(sx + len * 0.46, sy + len * 0.26, sx + len * 0.96, sy + len * 0.38 + (rng() - 0.5) * 3);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3. Sunlit left slope fine scree / contour ticks
  if (mStyle !== 'blueprint') {
    const ticks = Math.max(3, Math.round(5 * hatchDens));
    ctx.strokeStyle = p.inkSoft;
    ctx.lineWidth = 0.72;
    ctx.globalAlpha = 0.52;
    for (let i = 1; i <= ticks; i++) {
      const t = i / (ticks + 1.15);
      const tx = apexX + (rMid2X - apexX) * t;
      const ty = apexY + (rMid2Y - apexY) * t;
      const dx = -hw * (0.18 + rng() * 0.28) * t;
      const dy = h * (0.08 + rng() * 0.09);
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.quadraticCurveTo(tx + dx * 0.45, ty + dy * 0.35, tx + dx, ty + dy);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // 4. Optional snow cap highlight
  if (snow && !volcano) {
    ctx.beginPath();
    ctx.moveTo(apexX, apexY);
    ctx.lineTo(apexX - hw * 0.26, apexY + h * 0.28);
    ctx.lineTo(apexX - hw * 0.08, apexY + h * 0.22);
    ctx.lineTo(rMid1X, Math.min(rMid1Y, apexY + h * 0.32));
    ctx.lineTo(apexX + hw * 0.22, apexY + h * 0.29);
    ctx.closePath();
    ctx.fillStyle = p.snow;
    ctx.globalAlpha = 0.88;
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // 5. Sweeping outer contour & jagged center spine (open base!)
  ctx.strokeStyle = p.ink;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = mStyle === 'blueprint' ? 1.2 : 1.38;
  ctx.beginPath();
  ctx.moveTo(leftX, lFootY);
  ctx.quadraticCurveTo(lCtrlX, lCtrlY, apexX, apexY);
  ctx.quadraticCurveTo(rCtrlX, rCtrlY, rightX, rFootY);
  ctx.stroke();

  // Inner ridge spine
  ctx.lineWidth = mStyle === 'blueprint' ? 0.85 : 1.1;
  ctx.beginPath();
  ctx.moveTo(apexX, apexY);
  ctx.lineTo(rMid1X, rMid1Y);
  ctx.lineTo(rMid2X, rMid2Y);
  ctx.lineTo(ridgeBaseX, baseY + h * 0.05);
  ctx.stroke();

  // 6. Volcano caldera & smoke wisps
  if (volcano) {
    ctx.fillStyle = '#331c14';
    ctx.beginPath();
    ctx.ellipse(apexX, apexY + 2, w * 0.14, h * 0.075, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c85a2c';
    ctx.globalAlpha = 0.8;
    ctx.beginPath();
    ctx.ellipse(apexX, apexY + 1.5, w * 0.08, h * 0.04, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.45;
    ctx.strokeStyle = p.inkSoft;
    ctx.lineWidth = 1.6;
    for (let s = 0; s < 3; s++) {
      ctx.beginPath();
      ctx.moveTo(apexX + (s - 1) * 3, apexY - 2);
      ctx.bezierCurveTo(
        apexX + 10 + s * 6, apexY - h * 0.35,
        apexX + 22 + s * 9, apexY - h * 0.52,
        apexX + 42 + s * 10, apexY - h * 0.68 - s * 4
      );
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  ctx.restore();
}

/**
 * Draws a single tree crown (broadleaf cluster, conifer pine, or blueprint symbol).
 */
export function drawTreeGlyph(ctx, tree, style) {
  const { x, y, r, subtype = 'mixed', showTrunk = false, seed = 1 } = tree;
  const p = style.palette;
  const fStyle = style.forests?.style || 'clumped_ink';
  const rng = mulberry32(seed);

  ctx.save();
  if (fStyle === 'blueprint_symbol') {
    ctx.strokeStyle = p.forestShadow || p.inkSoft;
    ctx.fillStyle = p.forestCanopy;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.78, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - r * 0.35, y);
    ctx.lineTo(x + r * 0.35, y);
    ctx.moveTo(x, y - r * 0.35);
    ctx.lineTo(x, y + r * 0.35);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (fStyle === 'watercolor_cloud') {
    ctx.fillStyle = subtype === 'dark' ? p.forestDarkWash : p.forestCanopy;
    ctx.globalAlpha = 0.72;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = p.forestShadow;
    ctx.globalAlpha = 0.36;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.92, -Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Tolkien clumped ink trees
  if (showTrunk && style.forests?.showTrunks !== false) {
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(x - 0.6, y + r * 0.35);
    ctx.lineTo(x - 0.6, y + r * 1.08);
    ctx.moveTo(x + 1.0, y + r * 0.38);
    ctx.lineTo(x + 0.9, y + r * 1.0);
    ctx.stroke();
  }

  const isPine = subtype === 'pine' || (subtype === 'dark' && rng() > 0.32);
  if (isPine) {
    const h = r * 2.1;
    const hw = r * 0.92;
    ctx.beginPath();
    ctx.moveTo(x, y - h * 0.68);
    ctx.lineTo(x + hw, y + h * 0.28);
    ctx.lineTo(x + hw * 0.45, y + h * 0.2);
    ctx.lineTo(x + hw * 1.05, y + h * 0.56);
    ctx.lineTo(x - hw * 1.05, y + h * 0.56);
    ctx.lineTo(x - hw * 0.45, y + h * 0.2);
    ctx.lineTo(x - hw, y + h * 0.28);
    ctx.closePath();
    ctx.fillStyle = subtype === 'dark' ? p.forestWash : p.forestCanopy;
    ctx.fill();

    // Right shadow half
    ctx.beginPath();
    ctx.moveTo(x, y - h * 0.68);
    ctx.lineTo(x + hw, y + h * 0.28);
    ctx.lineTo(x + hw * 0.45, y + h * 0.2);
    ctx.lineTo(x + hw * 1.05, y + h * 0.56);
    ctx.lineTo(x, y + h * 0.56);
    ctx.closePath();
    ctx.fillStyle = p.forestShadow;
    ctx.globalAlpha = 0.52;
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 0.95;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y - h * 0.68);
    ctx.lineTo(x + hw, y + h * 0.28);
    ctx.lineTo(x - hw, y + h * 0.28);
    ctx.closePath();
    ctx.stroke();
  } else {
    // Scalloped broadleaf crown cluster
    ctx.fillStyle = subtype === 'dark' ? p.forestWash : p.forestCanopy;
    ctx.beginPath();
    const lobes = 5 + Math.floor(rng() * 3);
    for (let i = 0; i < lobes; i++) {
      const a = (i / lobes) * Math.PI * 2;
      const lx = x + Math.cos(a) * r * 0.42;
      const ly = y + Math.sin(a) * r * 0.36;
      const lr = r * (0.56 + rng() * 0.2);
      ctx.moveTo(lx + lr, ly);
      ctx.arc(lx, ly, lr, 0, Math.PI * 2);
    }
    ctx.fill();

    // Dark crescent shadow bottom-right
    if (style.forests?.hatchShadow !== false) {
      ctx.fillStyle = p.forestShadow;
      ctx.globalAlpha = 0.44;
      ctx.beginPath();
      ctx.arc(x + r * 0.14, y + r * 0.14, r * 0.86, -0.35, Math.PI * 0.88);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // Ink crown outline
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 0.92;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.94, Math.PI * 0.78, Math.PI * 2.25);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x - r * 0.22, y - r * 0.1, r * 0.56, Math.PI * 0.95, Math.PI * 1.9);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draws a rounded cartographic hill hump with right-side shading ticks.
 */
export function drawHillHump(ctx, x, y, rx, ry, style, seed = 1) {
  const p = style.palette;
  const rng = mulberry32(seed);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x - rx, y);
  ctx.quadraticCurveTo(x - rx * 0.2, y - ry * 1.5, x + rx * 0.08, y - ry * 1.05);
  ctx.quadraticCurveTo(x + rx * 0.6, y - ry * 0.85, x + rx, y);
  ctx.closePath();
  ctx.fillStyle = p.landBase;
  ctx.fill();

  ctx.strokeStyle = p.inkSoft;
  ctx.lineWidth = 1.1;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - rx, y);
  ctx.quadraticCurveTo(x, y - ry * 1.55, x + rx, y);
  ctx.stroke();

  // Right-slope fine hatch lines
  ctx.lineWidth = 0.75;
  ctx.globalAlpha = 0.65;
  for (let i = 0; i < 4; i++) {
    const t = 0.22 + i * 0.2;
    const sx = x + rx * t * 0.85;
    const sy = y - ry * (1 - t) * 0.68;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + 3 + rng() * 3, sy + ry * 0.38);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draws settlements, castles, towers, ruins, ports, ships & sea monsters.
 */
export function drawPointGlyph(ctx, pt, style) {
  const p = style.palette;
  const s = (pt.props?.size || 1.0);
  const { x, y, kind } = pt;

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.strokeStyle = p.ink;
  ctx.fillStyle = p.landBase;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (kind === 'capital') {
    // Walled multi-tower citadel
    ctx.fillRect(-9, -2, 18, 8);
    ctx.strokeRect(-9, -2, 18, 8);
    ctx.beginPath();
    ctx.moveTo(-8, -2); ctx.lineTo(-8, -10); ctx.lineTo(-4, -10); ctx.lineTo(-4, -2);
    ctx.moveTo(4, -2); ctx.lineTo(4, -10); ctx.lineTo(8, -10); ctx.lineTo(8, -2);
    ctx.moveTo(-3, -2); ctx.lineTo(-3, -15); ctx.lineTo(0, -19); ctx.lineTo(3, -15); ctx.lineTo(3, -2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = p.ink;
    ctx.fillRect(-1.5, 1, 3, 5);
  } else if (kind === 'city') {
    ctx.fillRect(-7, -1, 14, 6);
    ctx.strokeRect(-7, -1, 14, 6);
    ctx.beginPath();
    ctx.moveTo(-4, -1); ctx.lineTo(-4, -9); ctx.lineTo(0, -12); ctx.lineTo(4, -9); ctx.lineTo(4, -1);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = p.ink;
    ctx.beginPath(); ctx.arc(0, 2, 1.5, 0, Math.PI * 2); ctx.fill();
  } else if (kind === 'town') {
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(0, 0, 4.6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = p.ink;
    ctx.beginPath(); ctx.arc(0, 0, 1.8, 0, Math.PI * 2); ctx.fill();
  } else if (kind === 'village') {
    ctx.lineWidth = 1.2;
    ctx.fillStyle = p.ink;
    ctx.beginPath(); ctx.arc(0, 0, 2.7, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = p.landBase;
    ctx.lineWidth = 0.7;
    ctx.beginPath(); ctx.arc(0, 0, 3.6, 0, Math.PI * 2); ctx.stroke();
  } else if (kind === 'castle' || kind === 'fortress') {
    const w = kind === 'fortress' ? 9 : 7;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-w, 5);
    ctx.lineTo(-w, -6); ctx.lineTo(-w + 3, -6); ctx.lineTo(-w + 3, -3);
    ctx.lineTo(-2, -3); ctx.lineTo(-2, -7); ctx.lineTo(2, -7); ctx.lineTo(2, -3);
    ctx.lineTo(w - 3, -3); ctx.lineTo(w - 3, -6); ctx.lineTo(w, -6); ctx.lineTo(w, 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = p.ink;
    ctx.fillRect(-1.8, 0.5, 3.6, 4.5);
  } else if (kind === 'tower') {
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-4, 6);
    ctx.lineTo(-2.8, -11);
    ctx.lineTo(-4.2, -13);
    ctx.lineTo(4.2, -13);
    ctx.lineTo(2.8, -11);
    ctx.lineTo(4, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = p.ink;
    ctx.fillRect(-0.8, -9, 1.6, 3);
  } else if (kind === 'ruins') {
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(-6, 4); ctx.lineTo(-6, -4); ctx.lineTo(-3, -6); ctx.lineTo(-3, 4);
    ctx.moveTo(2, 4); ctx.lineTo(2, -2); ctx.lineTo(6, -5); ctx.lineTo(6, 4);
    ctx.moveTo(-8, 4); ctx.lineTo(8, 4);
    ctx.stroke();
  } else if (kind === 'port') {
    ctx.lineWidth = 1.35;
    ctx.beginPath(); ctx.arc(0, -4.5, 2, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -2.5); ctx.lineTo(0, 5.5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-4.5, 0); ctx.lineTo(4.5, 0); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 1.2, 4.8, 0.25, Math.PI - 0.25); ctx.stroke();
  } else if (kind === 'ship') {
    if (style.ornaments?.showShips === false) { ctx.restore(); return; }
    ctx.lineWidth = 1.15;
    // Hull
    ctx.beginPath();
    ctx.moveTo(-12, 2);
    ctx.quadraticCurveTo(0, 8, 13, 1);
    ctx.lineTo(9, 7);
    ctx.lineTo(-9, 7);
    ctx.closePath();
    ctx.fillStyle = p.ink;
    ctx.fill();
    // Mast & billowing sail
    ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(0, -16); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-1, -13);
    ctx.quadraticCurveTo(9, -7, 1, -1);
    ctx.lineTo(-7, -2);
    ctx.quadraticCurveTo(-2, -8, -1, -13);
    ctx.fillStyle = p.landBase;
    ctx.fill();
    ctx.stroke();
    // Pennant
    ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(-6, -14.5); ctx.lineTo(0, -13); ctx.stroke();
    // Water ripples under hull
    ctx.lineWidth = 0.85;
    ctx.globalAlpha = 0.7;
    ctx.beginPath(); ctx.moveTo(-14, 9); ctx.quadraticCurveTo(0, 11.5, 14, 9); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-8, 12); ctx.lineTo(8, 12); ctx.stroke();
  } else if (kind === 'sea_monster') {
    if (style.ornaments?.showMonsters === false) { ctx.restore(); return; }
    ctx.lineWidth = 1.25;
    ctx.fillStyle = p.oceanBase;
    // Coiled sea serpent emerging from water
    ctx.beginPath();
    ctx.moveTo(-22, 4);
    ctx.bezierCurveTo(-18, -8, -10, -8, -7, 4);
    ctx.bezierCurveTo(-3, -10, 6, -10, 9, 4);
    ctx.bezierCurveTo(13, -12, 22, -16, 26, -10);
    ctx.quadraticCurveTo(22, -8, 19, -7);
    ctx.stroke();
    ctx.fill();
    // Sea foam lines
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-25, 5); ctx.quadraticCurveTo(-12, 7.5, 2, 5);
    ctx.quadraticCurveTo(14, 7.5, 24, 5);
    ctx.stroke();
    // Dorsal fins
    ctx.beginPath();
    ctx.moveTo(-14, -4); ctx.lineTo(-16, -9); ctx.lineTo(-11, -5);
    ctx.moveTo(1, -5); ctx.lineTo(0, -11); ctx.lineTo(4, -5);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Draws the ornate baroque border + symmetrical corner flourishes.
 */
export function drawOrnateBorder(ctx, w, h, style) {
  const o = style.ornaments || {};
  const p = style.palette;
  const m = o.borderMargin || 16;

  ctx.save();
  ctx.strokeStyle = p.ink;

  // Outer heavy border
  ctx.lineWidth = o.borderStyle === 'minimal' ? 1.5 : 2.6;
  ctx.strokeRect(m, m, w - m * 2, h - m * 2);

  // Inner double border rule
  if (o.borderStyle !== 'minimal') {
    const gap = 5.5;
    ctx.lineWidth = 1.05;
    ctx.strokeRect(m + gap, m + gap, w - (m + gap) * 2, h - (m + gap) * 2);
  }

  // Blueprint / Atlas coordinate tick marks
  if (o.borderStyle === 'classic_atlas' || o.borderStyle === 'blueprint_grid') {
    ctx.fillStyle = p.inkSoft;
    ctx.font = `9px ${style.typography.labelFont}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const ticksX = 10;
    const ticksY = 6;
    for (let i = 1; i < ticksX; i++) {
      const tx = m + ((w - m * 2) * i) / ticksX;
      ctx.beginPath();
      ctx.moveTo(tx, m); ctx.lineTo(tx, m + 9);
      ctx.moveTo(tx, h - m); ctx.lineTo(tx, h - m - 9);
      ctx.stroke();
      ctx.fillText(String.fromCharCode(64 + i), tx, m * 0.5);
    }
    for (let i = 1; i < ticksY; i++) {
      const ty = m + ((h - m * 2) * i) / ticksY;
      ctx.beginPath();
      ctx.moveTo(m, ty); ctx.lineTo(m + 9, ty);
      ctx.moveTo(w - m, ty); ctx.lineTo(w - m - 9, ty);
      ctx.stroke();
      ctx.fillText(String(i), m * 0.48, ty);
    }
  }

  // Baroque corner flourishes (matching Tolkien reference)
  if (o.cornerFlourishes) {
    const corners = [
      { cx: m + 5.5, cy: m + 5.5, sx: 1, sy: 1 },
      { cx: w - m - 5.5, cy: m + 5.5, sx: -1, sy: 1 },
      { cx: m + 5.5, cy: h - m - 5.5, sx: 1, sy: -1 },
      { cx: w - m - 5.5, cy: h - m - 5.5, sx: -1, sy: -1 },
    ];
    for (const c of corners) {
      ctx.save();
      ctx.translate(c.cx, c.cy);
      ctx.scale(c.sx, c.sy);
      ctx.fillStyle = p.cartoucheFill || p.landBase;
      ctx.strokeStyle = p.ink;
      ctx.lineWidth = 1.3;
      // Corner bracket medallion
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(44, 0);
      ctx.bezierCurveTo(38, 12, 26, 6, 20, 18);
      ctx.bezierCurveTo(14, 24, 10, 32, 0, 44);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Spiral curl
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(6, 6);
      ctx.bezierCurveTo(22, 4, 24, 20, 14, 20);
      ctx.bezierCurveTo(8, 20, 8, 12, 13, 12);
      ctx.stroke();
      // Tendril
      ctx.beginPath();
      ctx.arc(32, 8, 3.2, 0, Math.PI * 1.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(8, 32, 3.2, 0, Math.PI * 1.6);
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.restore();
}

/**
 * Draws the ornate shield/ribbon cartouche (title plaque).
 */
export function drawCartouche(ctx, cart, style) {
  if (!cart || cart.visible === false) return;
  const p = style.palette;
  const cs = style.ornaments?.cartoucheStyle || 'shield_ribbon';
  const { x, y, width: w = 224, height: h = 122, title = '', subtitle = '' } = cart;
  const hw = w * 0.5;
  const hh = h * 0.5;

  ctx.save();
  ctx.translate(x, y);

  if (cs === 'tech_box') {
    ctx.fillStyle = p.cartoucheFill;
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 1.8;
    ctx.fillRect(-hw, -hh * 0.78, w, h * 0.78);
    ctx.strokeRect(-hw, -hh * 0.78, w, h * 0.78);
    ctx.strokeStyle = p.cartoucheAccent || p.inkSoft;
    ctx.lineWidth = 0.9;
    ctx.strokeRect(-hw + 6, -hh * 0.78 + 6, w - 12, h * 0.78 - 12);
  } else if (cs === 'rect_atlas') {
    ctx.fillStyle = p.cartoucheFill;
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-hw, -hh * 0.78, w, h * 0.78, 8);
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = p.cartoucheAccent || p.inkSoft;
    ctx.beginPath();
    ctx.roundRect(-hw + 7, -hh * 0.78 + 7, w - 14, h * 0.78 - 14, 5);
    ctx.stroke();
  } else {
    // Ornate baroque Tolkien shield cartouche with side scrolls & top/bottom diamond finials
    // Soft ambient shadow
    ctx.save();
    ctx.fillStyle = 'rgba(34, 22, 10, 0.22)';
    ctx.beginPath();
    ctx.roundRect(-hw + 4, -hh * 0.76 + 5, w, h * 0.76, 16);
    ctx.fill();
    ctx.restore();

    // Outer scalloped frame
    ctx.fillStyle = p.oceanDeep || p.cartoucheFill;
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(0, -hh * 1.12);
    ctx.bezierCurveTo(18, -hh * 0.92, hw * 0.52, -hh * 0.94, hw * 0.88, -hh * 0.78);
    ctx.bezierCurveTo(hw * 1.1, -hh * 0.54, hw * 1.08, -hh * 0.22, hw * 0.96, 0);
    ctx.bezierCurveTo(hw * 1.08, hh * 0.26, hw * 1.06, hh * 0.56, hw * 0.88, hh * 0.78);
    ctx.bezierCurveTo(hw * 0.52, hh * 0.94, 18, hh * 0.94, 0, hh * 1.14);
    ctx.bezierCurveTo(-18, hh * 0.94, -hw * 0.52, hh * 0.94, -hw * 0.88, hh * 0.78);
    ctx.bezierCurveTo(-hw * 1.06, hh * 0.56, -hw * 1.08, hh * 0.26, -hw * 0.96, 0);
    ctx.bezierCurveTo(-hw * 1.08, -hh * 0.22, -hw * 1.1, -hh * 0.54, -hw * 0.88, -hh * 0.78);
    ctx.bezierCurveTo(-hw * 0.52, -hh * 0.94, -18, -hh * 0.92, 0, -hh * 1.12);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner bright parchment shield plaque
    ctx.fillStyle = p.cartoucheFill;
    ctx.lineWidth = 1.45;
    ctx.beginPath();
    ctx.roundRect(-hw * 0.82, -hh * 0.66, w * 0.82, h * 0.66, 12);
    ctx.fill();
    ctx.stroke();

    // Subtle double inner hairline
    ctx.strokeStyle = p.inkSoft;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.roundRect(-hw * 0.77, -hh * 0.59, w * 0.77, h * 0.59, 9);
    ctx.stroke();

    // Top & bottom diamond crest medallions
    const drawFinial = (fy) => {
      ctx.fillStyle = p.ink;
      ctx.beginPath();
      ctx.moveTo(0, fy - 12);
      ctx.lineTo(10, fy);
      ctx.lineTo(0, fy + 12);
      ctx.lineTo(-10, fy);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = p.cartoucheFill;
      ctx.beginPath();
      ctx.moveTo(0, fy - 5);
      ctx.lineTo(4.5, fy);
      ctx.lineTo(0, fy + 5);
      ctx.lineTo(-4.5, fy);
      ctx.closePath();
      ctx.fill();
    };
    drawFinial(-hh * 0.74);
    drawFinial(hh * 0.74);
  }

  // Title & subtitle typography
  ctx.fillStyle = p.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const titleSize = title.length > 14 ? 19 : 23;
  ctx.font = `700 ${titleSize}px ${style.typography.displayFont}`;
  ctx.fillText(title || 'Neue Welt', 0, subtitle ? -6 : 1);

  if (subtitle) {
    ctx.fillStyle = p.inkSoft;
    ctx.font = `italic 12.5px ${style.typography.labelFont}`;
    ctx.fillText(subtitle.slice(0, 30), 0, 17);
  }

  ctx.restore();
}

/**
 * Draws a crisp 16-point split-shaded cartographic compass rose.
 */
export function drawCompassRose(ctx, cmp, style) {
  if (!cmp || cmp.visible === false) return;
  const p = style.palette;
  const { x, y, radius: r = 42 } = cmp;

  ctx.save();
  ctx.translate(x, y);

  // Subtle parchment backing disc so compass pops crisply over terrain/borders
  ctx.fillStyle = p.oceanBase;
  ctx.globalAlpha = 0.72;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.76, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  // Concentric calibration rings
  ctx.strokeStyle = p.ink;
  ctx.lineWidth = 1.25;
  ctx.beginPath(); ctx.arc(0, 0, r * 0.68, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 0.85;
  ctx.beginPath(); ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2); ctx.stroke();

  // Minor radial rays
  for (let i = 0; i < 16; i++) {
    if (i % 4 === 0) continue;
    const a = (i / 16) * Math.PI * 2;
    const isInter = i % 2 === 0;
    const len = isInter ? r * 0.72 : r * 0.48;
    const hw = isInter ? r * 0.1 : r * 0.06;
    ctx.save();
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(0, -len);
    ctx.lineTo(hw, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = p.ink;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, -len);
    ctx.lineTo(-hw, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = p.landBase;
    ctx.fill();
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.restore();
  }

  // Primary cardinal star points (split light/dark)
  const drawPoint = (angle, len, hw) => {
    ctx.save();
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, -len);
    ctx.lineTo(hw, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = p.ink;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, -len);
    ctx.lineTo(-hw, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = p.landBase;
    ctx.fill();
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.moveTo(0, -len); ctx.lineTo(hw, 0); ctx.lineTo(0, 0); ctx.lineTo(-hw, 0); ctx.closePath();
    ctx.stroke();
    ctx.restore();
  };
  for (let i = 0; i < 4; i++) {
    drawPoint((i * Math.PI) / 2, r * 0.96, r * 0.155);
  }

  // Center pin
  ctx.fillStyle = p.landBase;
  ctx.strokeStyle = p.ink;
  ctx.lineWidth = 1.1;
  ctx.beginPath(); ctx.arc(0, 0, 3.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

  // Cardinal labels (N / O / S / W)
  ctx.fillStyle = p.ink;
  ctx.font = `700 11.5px ${style.typography.displayFont}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lr = r + 10;
  ctx.fillText('N', 0, -lr);
  ctx.fillText('S', 0, lr);
  ctx.fillText('O', lr, 0);
  ctx.fillText('W', -lr, 0);

  ctx.restore();
}

/**
 * Draws a compact cartographic scale bar.
 */
export function drawScaleBar(ctx, scaleBar, style) {
  if (!scaleBar || scaleBar.visible === false) return;
  const p = style.palette;
  const { x, y, unit = 'Meilen', maxValue = 200 } = scaleBar;
  const totalW = 112;
  const segs = 4;
  const segW = totalW / segs;

  ctx.save();
  ctx.translate(x, y);
  // Subtle backdrop
  ctx.fillStyle = p.halo || 'rgba(232,217,181,0.75)';
  ctx.beginPath();
  ctx.roundRect(-8, -14, totalW + 16, 26, 4);
  ctx.fill();

  for (let i = 0; i < segs; i++) {
    ctx.fillStyle = i % 2 === 0 ? p.ink : p.landBase;
    ctx.fillRect(i * segW, 0, segW, 4.5);
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 0.85;
    ctx.strokeRect(i * segW, 0, segW, 4.5);
  }
  ctx.fillStyle = p.ink;
  ctx.font = `9.5px ${style.typography.labelFont}`;
  ctx.textAlign = 'center';
  ctx.fillText('0', 0, -4);
  ctx.fillText(String(Math.round(maxValue / 2)), totalW * 0.5, -4);
  ctx.fillText(`${maxValue} ${unit}`, totalW - 8, -4);
  ctx.restore();
}
