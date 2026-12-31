/**
 * Non-destructive post-processing Filter & Finish Engine.
 * Supports presets, live sliders, grain, vignette, age stains, fold creases,
 * and split-screen Before/After comparison.
 */

import { clamp, mulberry32 } from '../math/prng.js';

export const DEFAULT_FILTERS = {
  sepia: 0.06,
  warmth: 0.04,
  contrast: 1.03,
  brightness: 1.0,
  saturation: 1.0,
  vignette: 0.25,
  grain: 0.1,
  agedStains: 0.08,
  foldCreases: 0.0,
  inkCrispness: 0.0,
};

export const FILTER_PRESETS = [
  {
    id: 'original',
    name: 'Original',
    subtitle: 'Unveränderte Stil-Ausgabe',
    values: { sepia: 0, warmth: 0, contrast: 1.0, brightness: 1.0, saturation: 1.0, vignette: 0, grain: 0, agedStains: 0, foldCreases: 0, inkCrispness: 0 },
  },
  {
    id: 'classic_parchment',
    name: 'Antikes Pergament',
    subtitle: 'Warm, edel, leicht gealtert',
    values: { sepia: 0.16, warmth: 0.14, contrast: 1.06, brightness: 0.99, saturation: 0.96, vignette: 0.34, grain: 0.18, agedStains: 0.22, foldCreases: 0.12, inkCrispness: 0.1 },
  },
  {
    id: 'dark_chronicle',
    name: 'Dunkle Chronik',
    subtitle: 'Dramatischer Kontrast & Tiefe',
    values: { sepia: 0.24, warmth: 0.06, contrast: 1.22, brightness: 0.88, saturation: 0.84, vignette: 0.56, grain: 0.24, agedStains: 0.32, foldCreases: 0.25, inkCrispness: 0.2 },
  },
  {
    id: 'sun_bleached',
    name: 'Sonnengebleicht',
    subtitle: 'Helles Museums-Faksimile',
    values: { sepia: 0.12, warmth: 0.1, contrast: 0.94, brightness: 1.1, saturation: 0.72, vignette: 0.18, grain: 0.22, agedStains: 0.12, foldCreases: 0.18, inkCrispness: 0 },
  },
  {
    id: 'crisp_ink',
    name: 'Scharfe Tusche',
    subtitle: 'Druckreif, hoher Kontrast',
    values: { sepia: 0.04, warmth: 0.02, contrast: 1.26, brightness: 1.02, saturation: 1.08, vignette: 0.12, grain: 0.04, agedStains: 0, foldCreases: 0, inkCrispness: 0.35 },
  },
  {
    id: 'midnight_atlas',
    name: 'Nachtkarte',
    subtitle: 'Kühles Mondlicht-Ambiente',
    values: { sepia: 0.05, warmth: -0.25, contrast: 1.18, brightness: 0.78, saturation: 0.65, vignette: 0.58, grain: 0.14, agedStains: 0.06, foldCreases: 0.1, inkCrispness: 0.1 },
  },
];

let grainTile = null;
function getGrainPatternCanvas() {
  if (grainTile) return grainTile;
  const size = 180;
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(size, size) : document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const rng = mulberry32(8080);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.round(128 + (rng() - 0.5) * 110);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  grainTile = c;
  return c;
}

export function applyMapFilters(targetCtx, sourceCanvas, filterState = {}, options = {}) {
  const f = { ...DEFAULT_FILTERS, ...filterState };
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const compareSplit = options.compareSplit; // null or 0..1

  targetCtx.save();
  targetCtx.clearRect(0, 0, w, h);

  // If split comparison active, draw unfiltered left half first
  if (Number.isFinite(compareSplit)) {
    const splitX = Math.round(w * clamp(compareSplit, 0.02, 0.98));
    targetCtx.drawImage(sourceCanvas, 0, 0, w, h);
    targetCtx.save();
    targetCtx.beginPath();
    targetCtx.rect(splitX, 0, w - splitX, h);
    targetCtx.clip();
    drawFiltered(targetCtx, sourceCanvas, w, h, f);
    targetCtx.restore();

    // Crisp divider line & handle label
    targetCtx.strokeStyle = '#ffd166';
    targetCtx.lineWidth = 2;
    targetCtx.beginPath();
    targetCtx.moveTo(splitX, 0);
    targetCtx.lineTo(splitX, h);
    targetCtx.stroke();

    targetCtx.fillStyle = 'rgba(18, 16, 14, 0.78)';
    targetCtx.beginPath(); targetCtx.roundRect(14, 14, 72, 22, 4); targetCtx.fill();
    targetCtx.beginPath(); targetCtx.roundRect(w - 86, 14, 72, 22, 4); targetCtx.fill();
    targetCtx.fillStyle = '#f5eedc';
    targetCtx.font = '600 10.5px sans-serif';
    targetCtx.textAlign = 'center';
    targetCtx.textBaseline = 'middle';
    targetCtx.fillText('VORHER', 50, 25);
    targetCtx.fillText('NACHHER', w - 50, 25);
  } else {
    drawFiltered(targetCtx, sourceCanvas, w, h, f);
  }

  targetCtx.restore();
}

function drawFiltered(ctx, sourceCanvas, w, h, f) {
  const contrastBoost = (f.contrast ?? 1) + (f.inkCrispness ?? 0) * 0.25;
  const bright = f.brightness ?? 1;
  const sat = f.saturation ?? 1;
  const sepia = clamp(f.sepia ?? 0, 0, 1);

  ctx.save();
  if ('filter' in ctx) {
    ctx.filter = `contrast(${contrastBoost.toFixed(2)}) brightness(${bright.toFixed(2)}) saturate(${sat.toFixed(2)}) sepia(${sepia.toFixed(2)})`;
  }
  ctx.drawImage(sourceCanvas, 0, 0, w, h);
  if ('filter' in ctx) ctx.filter = 'none';

  // Warmth / Coolness tint wash
  const warmth = clamp(f.warmth ?? 0, -0.5, 0.5);
  if (Math.abs(warmth) > 0.01) {
    ctx.globalCompositeOperation = warmth > 0 ? 'soft-light' : 'multiply';
    ctx.fillStyle = warmth > 0
      ? `rgba(255, 188, 92, ${Math.min(0.45, warmth * 0.72)})`
      : `rgba(60, 108, 178, ${Math.min(0.45, -warmth * 0.75)})`;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }

  // Paper grain overlay
  if ((f.grain ?? 0) > 0.01) {
    const pattern = ctx.createPattern(getGrainPatternCanvas(), 'repeat');
    if (pattern) {
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = clamp(f.grain * 0.52, 0, 0.45);
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  // Aged stains near edges
  if ((f.agedStains ?? 0) > 0.01) {
    const rng = mulberry32(4242);
    const amt = clamp(f.agedStains, 0, 1);
    for (let i = 0; i < 6; i++) {
      const x = i % 2 === 0 ? rng() * w * 0.28 : w - rng() * w * 0.28;
      const y = rng() * h;
      const r = 90 + rng() * 140;
      const g = ctx.createRadialGradient(x, y, 8, x, y, r);
      g.addColorStop(0, `rgba(92, 58, 22, ${0.22 * amt})`);
      g.addColorStop(1, 'rgba(92, 58, 22, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Fold creases
  if ((f.foldCreases ?? 0) > 0.01) {
    const amt = clamp(f.foldCreases, 0, 1);
    ctx.strokeStyle = `rgba(38, 24, 10, ${0.28 * amt})`;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, 0); ctx.lineTo(w * 0.5, h);
    ctx.moveTo(0, h * 0.5); ctx.lineTo(w, h * 0.5);
    ctx.stroke();
    ctx.strokeStyle = `rgba(255, 246, 224, ${0.22 * amt})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(w * 0.5 + 2.5, 0); ctx.lineTo(w * 0.5 + 2.5, h);
    ctx.moveTo(0, h * 0.5 + 2.5); ctx.lineTo(w, h * 0.5 + 2.5);
    ctx.stroke();
  }

  // Post-process vignette
  if ((f.vignette ?? 0) > 0.01) {
    const vig = clamp(f.vignette, 0, 1);
    const g = ctx.createRadialGradient(
      w * 0.5, h * 0.5, Math.min(w, h) * 0.28,
      w * 0.5, h * 0.5, Math.max(w, h) * 0.68
    );
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(24, 14, 6, ${vig * 0.72})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  ctx.restore();
}
