/**
 * Cached procedural parchment, watercolor paper, and blueprint grid generator.
 * Creates rich tactile backgrounds without external image assets.
 */

import { clamp, fbm2D, mulberry32 } from '../math/prng.js';

const textureCache = new Map();

function hexToRgb(hex) {
  const clean = String(hex || '#d8c59d').replace('#', '');
  const full = clean.length === 3
    ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
    : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function makeOffscreen(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function getBackgroundTexture(width, height, style, seed = 42) {
  const p = style.palette;
  const t = style.texture || {};
  const key = `${width}x${height}|${style.id}|${t.type}|${p.oceanBase}|${p.oceanDeep}|${p.oceanVignette}|${t.grain}|${t.mottling}|${t.foxing}|${t.vignette}|${t.creases}|${seed}`;
  if (textureCache.has(key)) return textureCache.get(key);

  if (textureCache.size > 10) {
    const firstKey = textureCache.keys().next().value;
    textureCache.delete(firstKey);
  }

  const canvas = makeOffscreen(width, height);
  const ctx = canvas.getContext('2d');

  // Base radial gradient
  const grad = ctx.createRadialGradient(
    width * 0.48, height * 0.46, Math.min(width, height) * 0.08,
    width * 0.5, height * 0.5, Math.max(width, height) * 0.72
  );
  grad.addColorStop(0, p.oceanBase);
  grad.addColorStop(0.68, p.oceanDeep || p.oceanBase);
  grad.addColorStop(1, p.oceanVignette || p.oceanDeep || p.oceanBase);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Coarse mottling noise rendered at 1/4 res for speed & organic softness
  const nw = Math.max(120, Math.round(width / 4));
  const nh = Math.max(72, Math.round(height / 4));
  const noiseCanvas = makeOffscreen(nw, nh);
  const nCtx = noiseCanvas.getContext('2d');
  const img = nCtx.createImageData(nw, nh);
  const data = img.data;
  const baseRgb = hexToRgb(p.oceanBase);
  const deepRgb = hexToRgb(p.oceanVignette || p.oceanDeep || p.oceanBase);
  const mottling = clamp(t.mottling ?? 0.35, 0, 1);
  const grain = clamp(t.grain ?? 0.3, 0, 1);
  const rng = mulberry32(seed + 911);

  for (let y = 0; y < nh; y++) {
    for (let x = 0; x < nw; x++) {
      const f = fbm2D(x * 0.045, y * 0.045, seed + 19, 4);
      const fine = (rng() - 0.5) * grain * 0.45;
      const shade = clamp((f - 0.48) * mottling * 1.45 + fine, -0.45, 0.45);
      const i = (y * nw + x) * 4;
      if (shade >= 0) {
        data[i] = clamp(baseRgb[0] + (255 - baseRgb[0]) * shade * 0.55, 0, 255);
        data[i + 1] = clamp(baseRgb[1] + (246 - baseRgb[1]) * shade * 0.48, 0, 255);
        data[i + 2] = clamp(baseRgb[2] + (222 - baseRgb[2]) * shade * 0.38, 0, 255);
      } else {
        const k = -shade;
        data[i] = clamp(baseRgb[0] + (deepRgb[0] - baseRgb[0]) * k * 1.3, 0, 255);
        data[i + 1] = clamp(baseRgb[1] + (deepRgb[1] - baseRgb[1]) * k * 1.3, 0, 255);
        data[i + 2] = clamp(baseRgb[2] + (deepRgb[2] - baseRgb[2]) * k * 1.3, 0, 255);
      }
      data[i + 3] = Math.round((t.type === 'blueprint' ? 58 : 112) + grain * 45);
    }
  }
  nCtx.putImageData(img, 0, 0);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(noiseCanvas, 0, 0, width, height);
  ctx.restore();

  // Woven paper fibers
  const fiberAmt = clamp(t.paperFibers ?? 0.25, 0, 1);
  if (fiberAmt > 0.02 && t.type !== 'blueprint') {
    ctx.save();
    const fRng = mulberry32(seed + 404);
    const count = Math.round(fiberAmt * 420);
    for (let i = 0; i < count; i++) {
      const fx = fRng() * width;
      const fy = fRng() * height;
      const len = 8 + fRng() * 28;
      const ang = (fRng() - 0.5) * 0.45 + (fRng() > 0.5 ? 0 : Math.PI * 0.5);
      ctx.strokeStyle = fRng() > 0.5 ? `rgba(255, 248, 226, ${0.06 * fiberAmt + 0.02})` : `rgba(88, 60, 28, ${0.08 * fiberAmt + 0.02})`;
      ctx.lineWidth = 0.6 + fRng() * 0.7;
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(fx + Math.cos(ang) * len, fy + Math.sin(ang) * len);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Organic foxing / age speckles
  const foxing = clamp(t.foxing ?? 0.2, 0, 1);
  if (foxing > 0.02) {
    ctx.save();
    const sRng = mulberry32(seed + 777);
    const spots = Math.round(foxing * 180);
    for (let i = 0; i < spots; i++) {
      const sx = sRng() * width;
      const sy = sRng() * height;
      const sr = 0.8 + Math.pow(sRng(), 2.2) * 8.5;
      ctx.fillStyle = `rgba(92, 62, 28, ${(0.04 + sRng() * 0.14) * foxing})`;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
    // Larger soft tea-stain blooms near margins
    const blooms = Math.round(foxing * 9);
    for (let i = 0; i < blooms; i++) {
      const edge = sRng() > 0.5;
      const bx = edge ? (sRng() > 0.5 ? sRng() * 140 : width - sRng() * 140) : sRng() * width;
      const by = edge ? sRng() * height : (sRng() > 0.5 ? sRng() * 90 : height - sRng() * 90);
      const br = 45 + sRng() * 110;
      const bg = ctx.createRadialGradient(bx, by, 4, bx, by, br);
      bg.addColorStop(0, `rgba(116, 78, 36, ${0.1 * foxing})`);
      bg.addColorStop(1, 'rgba(116, 78, 36, 0)');
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Subtle folded parchment creases
  const creases = clamp(t.creases ?? 0, 0, 1);
  if (creases > 0.03) {
    ctx.save();
    const lines = [
      [width * 0.5, 0, width * 0.5, height],
      [0, height * 0.5, width, height * 0.5],
    ];
    for (const [x1, y1, x2, y2] of lines) {
      ctx.strokeStyle = `rgba(48, 32, 16, ${0.14 * creases})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.strokeStyle = `rgba(255, 248, 232, ${0.12 * creases})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x1 + 2, y1 + 2);
      ctx.lineTo(x2 + 2, y2 + 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Drafting blueprint grid
  if (t.type === 'blueprint') {
    ctx.save();
    const stepMinor = 24;
    const stepMajor = 120;
    ctx.strokeStyle = p.gridLine || 'rgba(135, 200, 255, 0.14)';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    for (let x = 0; x <= width; x += stepMinor) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, height);
    }
    for (let y = 0; y <= height; y += stepMinor) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(width, y + 0.5);
    }
    ctx.stroke();

    ctx.strokeStyle = 'rgba(155, 215, 255, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= width; x += stepMajor) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, height);
    }
    for (let y = 0; y <= height; y += stepMajor) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(width, y + 0.5);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Soft dark edge vignette
  const vig = clamp(t.vignette ?? 0.35, 0, 1);
  if (vig > 0.02) {
    const vGrad = ctx.createRadialGradient(
      width * 0.5, height * 0.5, Math.min(width, height) * 0.3,
      width * 0.5, height * 0.5, Math.max(width, height) * 0.66
    );
    vGrad.addColorStop(0, 'rgba(0,0,0,0)');
    vGrad.addColorStop(1, t.type === 'blueprint' ? `rgba(2, 8, 18, ${vig * 0.78})` : `rgba(58, 36, 16, ${vig * 0.68})`);
    ctx.fillStyle = vGrad;
    ctx.fillRect(0, 0, width, height);
  }

  textureCache.set(key, canvas);
  return canvas;
}
