/**
 * Deterministic offline reference-image style analyzer.
 * Extracts color palette, warmth, contrast, line ratio & grain from RGBA pixels
 * and generates a ready-to-run StyleSpec + structured German element breakdown.
 */

import { clamp } from '../math/prng.js';
import { getBuiltinStyle, normalizeStyleSpec } from '../schema/styleSpec.js';

function toHex(r, g, b) {
  const c = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

function mixRgb(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function luminance(r, g, b) {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

export function analyzeStyleFromImageData(rgba, width, height, meta = {}) {
  const totalPixels = Math.max(1, width * height);
  const stride = Math.max(1, Math.floor(Math.sqrt(totalPixels / 8000)));

  let lumSum = 0;
  let lumSqSum = 0;
  let warmthSum = 0;
  let blueCount = 0;
  let greenCount = 0;
  let darkCount = 0;
  let sampleCount = 0;

  let darkAcc = [0, 0, 0, 0];
  let midAcc = [0, 0, 0, 0];
  let lightAcc = [0, 0, 0, 0];
  let blueAcc = [0, 0, 0, 0];
  let greenAcc = [0, 0, 0, 0];

  let edgeAcc = 0;

  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const idx = (y * width + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const l = luminance(r, g, b);
      lumSum += l;
      lumSqSum += l * l;
      warmthSum += (r - b) / 255;
      sampleCount++;

      if (x + stride < width) {
        const idxR = (y * width + x + stride) * 4;
        const lR = luminance(rgba[idxR], rgba[idxR + 1], rgba[idxR + 2]);
        edgeAcc += Math.abs(l - lR);
      }

      if (l < 0.34) {
        darkAcc[0] += r; darkAcc[1] += g; darkAcc[2] += b; darkAcc[3]++;
        darkCount++;
      } else if (l > 0.68) {
        lightAcc[0] += r; lightAcc[1] += g; lightAcc[2] += b; lightAcc[3]++;
      } else {
        midAcc[0] += r; midAcc[1] += g; midAcc[2] += b; midAcc[3]++;
      }

      if (b > r + 18 && b > g + 6) {
        blueAcc[0] += r; blueAcc[1] += g; blueAcc[2] += b; blueAcc[3]++;
        blueCount++;
      }
      if (g > r + 6 && g > b + 12) {
        greenAcc[0] += r; greenAcc[1] += g; greenAcc[2] += b; greenAcc[3]++;
        greenCount++;
      }
    }
  }

  const avgLum = lumSum / Math.max(1, sampleCount);
  const contrast = Math.sqrt(Math.max(0, lumSqSum / Math.max(1, sampleCount) - avgLum * avgLum));
  const avgWarmth = warmthSum / Math.max(1, sampleCount);
  const edgeDensity = edgeAcc / Math.max(1, sampleCount);
  const inkRatio = darkCount / Math.max(1, sampleCount);
  const blueRatio = blueCount / Math.max(1, sampleCount);
  const greenRatio = greenCount / Math.max(1, sampleCount);

  const avg = (acc, fallback) =>
    acc[3] > 5 ? [acc[0] / acc[3], acc[1] / acc[3], acc[2] / acc[3]] : fallback;

  const isDarkTheme = avgLum < 0.38;
  const isWarmParchment = avgWarmth > 0.1 && !isDarkTheme;
  const isBlueAtlas = blueRatio > 0.12 && !isDarkTheme;

  const inkRgb = avg(darkAcc, isDarkTheme ? [228, 240, 255] : [35, 24, 15]);
  const lightRgb = avg(lightAcc, isDarkTheme ? [22, 46, 74] : [229, 213, 174]);
  const midRgb = avg(midAcc, isDarkTheme ? [30, 62, 92] : [182, 156, 112]);
  const oceanRgb = blueRatio > 0.08
    ? avg(blueAcc, [152, 188, 196])
    : mixRgb(lightRgb, midRgb, 0.36);
  const forestRgb = greenRatio > 0.05
    ? avg(greenAcc, [120, 148, 102])
    : mixRgb(midRgb, inkRgb, isWarmParchment ? 0.22 : 0.16);

  const fallbackId = isDarkTheme
    ? 'cartographic-blueprint'
    : isBlueAtlas && !isWarmParchment
      ? 'watercolor-atlas'
      : 'tolkien-parchment';

  const base = getBuiltinStyle(fallbackId);
  const nameBase = meta.name ? meta.name.replace(/\.[^.]+$/, '') : 'Referenz-Stil';
  const learnedId = `learned-${Date.now().toString(36).slice(-6)}`;

  const spec = normalizeStyleSpec(
    {
      id: learnedId,
      name: `${nameBase} (Gelernt)`,
      shortName: nameBase.slice(0, 18),
      builtin: false,
      description: isWarmParchment
        ? 'Aus Referenzbild extrahierter warmer Pergament- & Tuschestil mit hohem Linienkontrast.'
        : isDarkTheme
          ? 'Aus dunklem Referenzdesign abgeleiteter technischer Kontraststil.'
          : 'Aus Referenzkarte gelernter Aquarell- & Atlas-Farbstil.',
      referenceNote: `Analysiert lokal (${width}×${height}px, Kontrast ${(contrast * 100).toFixed(0)}%, Wärme ${avgWarmth >= 0 ? '+' : ''}${(avgWarmth * 100).toFixed(0)}%).`,
      palette: {
        ...base.palette,
        oceanBase: toHex(...oceanRgb),
        oceanDeep: toHex(...mixRgb(oceanRgb, inkRgb, 0.18)),
        oceanVignette: toHex(...mixRgb(oceanRgb, inkRgb, 0.34)),
        landBase: toHex(...lightRgb),
        landInnerShade: toHex(...mixRgb(lightRgb, midRgb, 0.38)),
        ink: isDarkTheme ? '#e8f3ff' : toHex(...inkRgb),
        inkSoft: isDarkTheme ? '#a5d0ff' : toHex(...mixRgb(inkRgb, midRgb, 0.35)),
        forestWash: toHex(...forestRgb),
        forestDarkWash: toHex(...mixRgb(forestRgb, inkRgb, 0.22)),
        forestCanopy: toHex(...mixRgb(forestRgb, lightRgb, 0.55)),
        mountainLight: toHex(...mixRgb(lightRgb, [248, 244, 232], 0.35)),
        mountainShadow: isDarkTheme ? '#0e1e33' : toHex(...mixRgb(inkRgb, midRgb, 0.14)),
        river: isBlueAtlas ? toHex(...mixRgb(oceanRgb, [25, 70, 110], 0.45)) : toHex(...inkRgb),
        cartoucheFill: toHex(...lightRgb),
        halo: isDarkTheme ? 'rgba(15, 32, 54, 0.85)' : `rgba(${Math.round(lightRgb[0])}, ${Math.round(lightRgb[1])}, ${Math.round(lightRgb[2])}, 0.82)`,
      },
      texture: {
        ...base.texture,
        grain: clamp(0.18 + edgeDensity * 2.2, 0.1, 0.65),
        vignette: clamp(0.2 + (1 - avgLum) * 0.4, 0.18, 0.58),
      },
      mountains: {
        ...base.mountains,
        shadowIntensity: clamp(0.6 + contrast * 1.2, 0.5, 0.96),
        hatchDensity: clamp(0.6 + inkRatio * 2.0, 0.45, 1.2),
      },
      analysis: {
        berge: `Erkannter Kontrast ${(contrast * 100).toFixed(0)}%: ${contrast > 0.2 ? 'harte Licht-Schatten-Flächen mit dichter Schraffur' : 'weiche tonal abgestufte Bergflanken'}.`,
        fluesse: isBlueAtlas ? 'Farblich abgesetzte blaue Wasserläufe mit feiner Uferbetonung.' : 'Tuschelinien in der Haupt-Konturfarbe mit natürlicher Verjüngung.',
        waelder: `Dominanter Laub-/Waldton ${toHex(...forestRgb)} (${(greenRatio * 100).toFixed(1)}% Grünanteil) als ${isWarmParchment ? 'dichte Tusche-Cluster' : 'weiche Flächen-Wolken'}.`,
        meere: `Wasser-Grundton ${toHex(...oceanRgb)} (${(blueRatio * 100).toFixed(1)}% Blauanteil) mit ${isWarmParchment ? 'konzentrischen Pergament-Küstenwellen' : 'abgestufter Wassertiefe'}.`,
        seen: 'Binnengewässer mit dunklerer Uferkante und konzentrischer Wellenandeutung.',
        staedte: `Linienanteil ${(inkRatio * 100).toFixed(1)}% — ${edgeDensity > 0.08 ? 'filigrane mittelalterliche Tusche-Silhouetten' : 'klare geometrische Atlas-Marker'}.`,
        burgen: 'Markante Turm- und Kastell-Glyphen in der dominanten Linienfarbe.',
        vegetation: isWarmParchment ? 'Gedeckte Ocker-/Oliv-Lasuren mit Schraffur-Hügeln.' : 'Sanfte Vegetations-Zonen passend zur Landmasse.',
        schnee: 'Helle Lichter für Gletscherflächen und Gipfelspitzen.',
        typografie: isDarkTheme ? 'Technische Monospace-Typografie mit hohem Kontrast.' : 'Historische Antiqua/Unzial-Schrift mit weichem Hintergrund-Halo.',
        rahmen: isWarmParchment ? 'Barocker Doppelrahmen mit Eck-Schnörkeln und Wappen-Kartusche.' : 'Sauberer Atlas-/Vermessungsrahmen mit Maßstab.',
      },
    },
    fallbackId
  );

  return {
    style: spec,
    metrics: {
      avgLum: Number(avgLum.toFixed(2)),
      contrast: Number(contrast.toFixed(2)),
      warmth: Number(avgWarmth.toFixed(2)),
      edgeDensity: Number(edgeDensity.toFixed(3)),
      inkRatio: Number(inkRatio.toFixed(2)),
      blueRatio: Number(blueRatio.toFixed(2)),
      greenRatio: Number(greenRatio.toFixed(2)),
      classification: isDarkTheme ? 'dark_technical' : isWarmParchment ? 'parchment_ink' : 'watercolor_atlas',
    },
  };
}
