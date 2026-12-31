/**
 * Curated demo maps for MapBuilder.
 * 'mittelland' is the default showcase map crafted to highlight the Tolkien Parchment style.
 */

import { fbm2D, mulberry32, smoothPolygon } from '../math/prng.js';
import { createEmptyMapDocument, normalizeMapDocument } from '../schema/mapDocument.js';

function organicContour(basePoints, { seed = 11, amplitude = 9, freq = 0.015, smooth = 2, skipOffCanvas = false, w = 1200, h = 720 } = {}) {
  const result = [];
  const n = basePoints.length;
  for (let i = 0; i < n; i++) {
    const a = basePoints[i];
    const b = basePoints[(i + 1) % n];
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(2, Math.round(dist / 26));
    const nx = dist > 1e-5 ? -(b[1] - a[1]) / dist : 0;
    const ny = dist > 1e-5 ? (b[0] - a[0]) / dist : 0;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const x = a[0] + (b[0] - a[0]) * t;
      const y = a[1] + (b[1] - a[1]) * t;
      if (skipOffCanvas && (x <= 0 || x >= w || y <= 0 || y >= h)) {
        result.push([x, y]);
        continue;
      }
      const nVal = fbm2D(x * freq, y * freq, seed, 4) - 0.5;
      const nFine = fbm2D(x * freq * 3.1, y * freq * 3.1, seed + 77, 2) - 0.5;
      const off = (nVal * 1.4 + nFine * 0.55) * amplitude;
      result.push([x + nx * off, y + ny * off]);
    }
  }
  return smoothPolygon(result, smooth);
}

function organicBlob(cx, cy, rx, ry, { seed = 17, points = 20, wobble = 0.24, smooth = 2 } = {}) {
  const pts = [];
  for (let i = 0; i < points; i++) {
    const a = (i / points) * Math.PI * 2;
    const n = fbm2D(Math.cos(a) * 1.4 + 4, Math.sin(a) * 1.4 + 4, seed, 3) - 0.5;
    const scale = 1 + n * 2 * wobble;
    pts.push([cx + Math.cos(a) * rx * scale, cy + Math.sin(a) * ry * scale]);
  }
  return smoothPolygon(pts, smooth);
}

export function buildMittellandDemo() {
  const doc = createEmptyMapDocument({
    id: 'demo-mittelland',
    title: 'Mittelland',
    subtitle: 'Das Alte Reich',
    seed: 1337,
    source: 'preset',
    width: 1200,
    height: 720,
    styleId: 'tolkien-parchment',
  });

  // Main sweeping continent extended off-canvas on top/right/bottom so coastal ripples
  // wrap ONLY the genuine western/southern ocean coastlines (zero frame moat!).
  const mainContinent = organicContour(
    [
      [428, -55],
      [1270, -55],
      [1270, 775],
      [645, 775],
      [632, 682],
      [615, 620],
      [588, 560],
      [554, 514],
      [505, 488],
      [464, 468],
      [452, 434],
      [492, 396],
      [456, 376],
      [414, 344],
      [392, 314],
      [418, 286],
      [372, 260],
      [318, 250],
      [278, 232],
      [288, 198],
      [340, 184],
      [296, 152],
      [308, 118],
      [346, 102],
      [338, 66],
      [386, 42],
      [420, -2],
    ],
    { seed: 21, amplitude: 18, freq: 0.017, smooth: 2, skipOffCanvas: true }
  );

  // Western islands in the Sundering-style ocean
  const westIslandNorth = organicBlob(104, 134, 42, 16, { seed: 31, wobble: 0.34, points: 16 });
  const westIslandSouth = organicBlob(148, 114, 16, 8, { seed: 33, wobble: 0.32, points: 12 });
  const westIslandIsle = organicBlob(324, 282, 20, 11, { seed: 35, wobble: 0.3, points: 12 });
  const southHavenIsle = organicBlob(522, 622, 22, 12, { seed: 37, wobble: 0.32, points: 12 });

  doc.polygons.push(
    { id: 'land-main', kind: 'landmass', name: 'Festland von Mittelland', seed: 21, points: mainContinent, props: { elevation: 0.5, coastalRipples: true } },
    { id: 'land-west-1', kind: 'landmass', name: 'Tol Fuin', seed: 31, points: westIslandNorth, props: { elevation: 0.4, coastalRipples: true } },
    { id: 'land-west-2', kind: 'landmass', name: 'Himring-Eiland', seed: 33, points: westIslandSouth, props: { elevation: 0.35, coastalRipples: true } },
    { id: 'land-bay-isle', kind: 'landmass', name: 'Silberinsel', seed: 35, points: westIslandIsle, props: { elevation: 0.35, coastalRipples: true } },
    { id: 'land-south-isle', kind: 'landmass', name: 'Tolfalas', seed: 37, points: southHavenIsle, props: { elevation: 0.3, coastalRipples: true } },

    // Lakes
    { id: 'lake-evendim', kind: 'lake', name: 'Nenuial-See', seed: 51, points: organicBlob(446, 146, 20, 13, { seed: 51, wobble: 0.25, points: 14 }), props: { depth: 0.55 } },
    { id: 'lake-rhun', kind: 'lake', name: 'Ostsee von Rhûn', seed: 53, points: organicBlob(978, 258, 42, 34, { seed: 53, wobble: 0.28, points: 18 }), props: { depth: 0.65 } },
    { id: 'lake-nurn', kind: 'lake', name: 'Nurnen-See', seed: 55, points: organicBlob(872, 496, 26, 13, { seed: 55, wobble: 0.22, points: 14 }), props: { depth: 0.6 } },

    // Biomes (rendered with soft feathered edges)
    { id: 'bio-north-snow', kind: 'snow', name: 'Eiswüste Forod', seed: 61, points: organicBlob(512, 54, 126, 36, { seed: 61, wobble: 0.28, points: 18 }), props: { density: 0.7 } },
    { id: 'bio-mordor-ash', kind: 'wasteland', name: 'Aschefeld Gorgoroth', seed: 63, points: organicBlob(868, 444, 96, 60, { seed: 63, wobble: 0.22, points: 18 }), props: { density: 0.85 } },
    { id: 'bio-brown-lands', kind: 'desert', name: 'Die Braunen Lande', seed: 65, points: organicBlob(755, 312, 68, 36, { seed: 65, wobble: 0.26, points: 16 }), props: { density: 0.7 } },
    { id: 'bio-harad-desert', kind: 'desert', name: 'Südliche Wüste', seed: 67, points: organicBlob(900, 615, 165, 62, { seed: 67, wobble: 0.25, points: 18 }), props: { density: 0.75 } },
    { id: 'bio-marsh-dead', kind: 'marsh', name: 'Totensümpfe', seed: 69, points: organicBlob(724, 376, 36, 22, { seed: 69, wobble: 0.3, points: 14 }), props: { density: 0.85 } },
    { id: 'bio-marsh-west', kind: 'marsh', name: 'Schwanenmarsch', seed: 71, points: organicBlob(520, 326, 28, 18, { seed: 71, wobble: 0.3, points: 14 }), props: { density: 0.7 } },

    // Hills
    { id: 'hill-barrow', kind: 'hills', name: 'Hügelgräber', seed: 81, points: organicBlob(452, 232, 34, 24, { seed: 81, wobble: 0.25, points: 14 }), props: { density: 0.8 } },
    { id: 'hill-weather', kind: 'hills', name: 'Wetterhügel', seed: 83, points: organicBlob(536, 178, 36, 20, { seed: 83, wobble: 0.24, points: 14 }), props: { density: 0.8 } },
    { id: 'hill-emyn', kind: 'hills', name: 'Emyn Muil', seed: 85, points: organicBlob(718, 336, 34, 22, { seed: 85, wobble: 0.26, points: 14 }), props: { density: 0.85 } },
    { id: 'hill-wold', kind: 'hills', name: 'Die Wold', seed: 87, points: organicBlob(668, 318, 38, 22, { seed: 87, wobble: 0.24, points: 14 }), props: { density: 0.7 } },
    { id: 'hill-iron', kind: 'hills', name: 'Eisenberge-Vorland', seed: 89, points: organicBlob(968, 148, 36, 22, { seed: 89, wobble: 0.24, points: 14 }), props: { density: 0.75 } },

    // Forests — lush Tolkien-style clustered canopies
    { id: 'for-mirkwood', kind: 'forest', name: 'Düsterforst', seed: 101, points: organicBlob(756, 210, 62, 76, { seed: 101, wobble: 0.24, points: 22 }), props: { density: 1.0, subtype: 'dark' } },
    { id: 'for-lindon', kind: 'forest', name: 'Westforst Lindon', seed: 103, points: organicBlob(328, 180, 26, 46, { seed: 103, wobble: 0.28, points: 16 }), props: { density: 0.9, subtype: 'mixed' } },
    { id: 'for-harlindon', kind: 'forest', name: 'Süd-Hain', seed: 105, points: organicBlob(366, 250, 28, 22, { seed: 105, wobble: 0.28, points: 14 }), props: { density: 0.85, subtype: 'mixed' } },
    { id: 'for-old', kind: 'forest', name: 'Alter Wald', seed: 107, points: organicBlob(412, 206, 28, 20, { seed: 107, wobble: 0.26, points: 14 }), props: { density: 0.9, subtype: 'oak' } },
    { id: 'for-trollshaws', kind: 'forest', name: 'Trollhöhen', seed: 109, points: organicBlob(562, 166, 30, 18, { seed: 109, wobble: 0.26, points: 14 }), props: { density: 0.85, subtype: 'pine' } },
    { id: 'for-lorien', kind: 'forest', name: 'Goldener Hain', seed: 111, points: organicBlob(642, 262, 24, 22, { seed: 111, wobble: 0.24, points: 14 }), props: { density: 0.95, subtype: 'oak' } },
    { id: 'for-fangorn', kind: 'forest', name: 'Urwald Fangorn', seed: 113, points: organicBlob(616, 342, 34, 28, { seed: 113, wobble: 0.25, points: 16 }), props: { density: 1.0, subtype: 'dark' } },
    { id: 'for-ithilien', kind: 'forest', name: 'Ithilien-Wald', seed: 115, points: organicBlob(742, 468, 20, 48, { seed: 115, wobble: 0.24, points: 16 }), props: { density: 0.9, subtype: 'mixed' } },
    { id: 'for-rhun', kind: 'forest', name: 'Ostwald', seed: 117, points: organicBlob(1032, 224, 34, 34, { seed: 117, wobble: 0.28, points: 16 }), props: { density: 0.9, subtype: 'pine' } },
    { id: 'for-far-east', kind: 'forest', name: 'Grüne Mark', seed: 119, points: organicBlob(1118, 282, 32, 54, { seed: 119, wobble: 0.26, points: 16 }), props: { density: 0.85, subtype: 'mixed' } },
    { id: 'for-minhiriath', kind: 'forest', name: 'Uferhaine', seed: 121, points: organicBlob(458, 304, 24, 22, { seed: 121, wobble: 0.3, points: 14 }), props: { density: 0.8, subtype: 'oak' } },
  );

  // Mountain ridges (spines of 2.5D chiaroscuro Tolkien peaks)
  doc.polylines.push(
    {
      id: 'ridge-blue-n',
      kind: 'mountain_ridge',
      name: 'Blaue Berge',
      seed: 201,
      points: [[352, 88], [344, 146], [358, 202], [386, 236]],
      props: { height: 0.92, peakSpacing: 22, snow: false, foothills: true },
    },
    {
      id: 'ridge-misty',
      kind: 'mountain_ridge',
      name: 'Nebelgrat',
      seed: 203,
      points: [[610, 82], [616, 134], [610, 188], [600, 242], [586, 294], [566, 344], [552, 386]],
      props: { height: 1.18, peakSpacing: 21, snow: true, foothills: true },
    },
    {
      id: 'ridge-grey',
      kind: 'mountain_ridge',
      name: 'Graues Gebirge',
      seed: 205,
      points: [[624, 80], [674, 72], [726, 74], [768, 86]],
      props: { height: 0.95, peakSpacing: 23, snow: true, foothills: true },
    },
    {
      id: 'ridge-angmar',
      kind: 'mountain_ridge',
      name: 'Hexengebirge',
      seed: 207,
      points: [[534, 92], [566, 108], [604, 122]],
      props: { height: 0.88, peakSpacing: 22, snow: true, foothills: true },
    },
    {
      id: 'ridge-white',
      kind: 'mountain_ridge',
      name: 'Weißes Gebirge',
      seed: 209,
      points: [[476, 444], [534, 424], [592, 412], [648, 416], [696, 434]],
      props: { height: 1.1, peakSpacing: 21, snow: true, foothills: true },
    },
    {
      id: 'ridge-ash',
      kind: 'mountain_ridge',
      name: 'Aschengebirge',
      seed: 211,
      points: [[774, 384], [834, 378], [898, 384], [956, 398]],
      props: { height: 1.05, peakSpacing: 21, snow: false, foothills: true },
    },
    {
      id: 'ridge-shadow',
      kind: 'mountain_ridge',
      name: 'Schattengebirge',
      seed: 213,
      points: [[776, 388], [768, 442], [768, 496], [802, 536], [866, 540], [936, 526], [964, 488]],
      props: { height: 1.12, peakSpacing: 20, snow: false, foothills: true },
    },
    {
      id: 'ridge-iron',
      kind: 'mountain_ridge',
      name: 'Eisenberge',
      seed: 215,
      points: [[882, 134], [928, 124], [976, 128]],
      props: { height: 0.85, peakSpacing: 22, snow: false, foothills: true },
    },
    {
      id: 'ridge-east',
      kind: 'mountain_ridge',
      name: 'Ostgebirge',
      seed: 217,
      points: [[1118, 180], [1132, 240], [1142, 310], [1134, 390], [1110, 448]],
      props: { height: 1.0, peakSpacing: 23, snow: true, foothills: true },
    },

    // Major meandering rivers — every river connects cleanly to coast or confluence
    {
      id: 'river-anduin',
      kind: 'river',
      name: 'Großer Strom Anduin',
      seed: 301,
      points: [
        [682, 80], [686, 138], [676, 194], [662, 250], [666, 304], [692, 354],
        [710, 404], [708, 458], [678, 502], [634, 522], [584, 538], [546, 514],
      ],
      props: { width: 1.15, mouthWidth: 4.1, taper: true },
    },
    {
      id: 'river-celduin',
      kind: 'river',
      name: 'Eilstrom',
      seed: 303,
      points: [[834, 150], [858, 196], [898, 224], [944, 246]],
      props: { width: 0.95, mouthWidth: 2.6, taper: true },
    },
    {
      id: 'river-forest',
      kind: 'river',
      name: 'Waldfluss',
      seed: 305,
      points: [[720, 82], [752, 136], [802, 168], [858, 196]],
      props: { width: 0.85, mouthWidth: 2.0, taper: true },
    },
    {
      id: 'river-brandywine',
      kind: 'river',
      name: 'Brandywein',
      seed: 307,
      points: [[442, 158], [430, 206], [422, 260], [434, 314], [418, 354]],
      props: { width: 0.95, mouthWidth: 3.1, taper: true },
    },
    {
      id: 'river-greyflood',
      kind: 'river',
      name: 'Grauflut',
      seed: 309,
      points: [[598, 194], [556, 244], [516, 294], [488, 342], [456, 378]],
      props: { width: 0.95, mouthWidth: 3.0, taper: true },
    },
    {
      id: 'river-isen',
      kind: 'river',
      name: 'Eisenfluss',
      seed: 311,
      points: [[562, 368], [526, 396], [492, 420], [454, 440]],
      props: { width: 0.85, mouthWidth: 2.4, taper: true },
    },

    // Great roads
    {
      id: 'road-east-west',
      kind: 'road',
      name: 'Große Oststraße',
      seed: 401,
      points: [[358, 188], [418, 198], [478, 194], [538, 184], [596, 180], [668, 186]],
      props: { width: 1.25, style: 'dashed' },
    },
    {
      id: 'road-south',
      kind: 'road',
      name: 'Königsstraße',
      seed: 403,
      points: [[478, 194], [488, 264], [508, 326], [548, 384], [612, 392], [678, 404], [700, 442]],
      props: { width: 1.25, style: 'dashed' },
    },
    {
      id: 'road-harad',
      kind: 'road',
      name: 'Wüstenpfad',
      seed: 405,
      points: [[700, 470], [702, 540], [672, 608], [660, 658]],
      props: { width: 1.1, style: 'dotted' },
    },

    // Sea route
    {
      id: 'sea-route-1',
      kind: 'sea_route',
      name: 'Westliche Passage',
      seed: 407,
      points: [[306, 194], [250, 224], [218, 310], [272, 412], [408, 498], [520, 566]],
      props: { width: 1.1, style: 'dotted' },
    },
  );

  // Settlements, Castles, Towers, Volcano, Ships, Sea Monster — carefully spaced to avoid label collisions
  doc.points.push(
    { id: 'pt-havens', kind: 'port', name: 'Graue Anfurten', x: 350, y: 186, seed: 501, props: { size: 1.05 } },
    { id: 'pt-shire', kind: 'village', name: 'Auenland', x: 422, y: 204, seed: 502, props: { size: 0.9 } },
    { id: 'pt-bree', kind: 'town', name: 'Bree', x: 484, y: 192, seed: 503, props: { size: 0.95 } },
    { id: 'pt-rivendell', kind: 'city', name: 'Bruchtal', x: 586, y: 176, seed: 504, props: { size: 1.05 } },
    { id: 'pt-erebor', kind: 'fortress', name: 'Einsamer Berg', x: 830, y: 146, seed: 505, props: { size: 1.2 } },
    { id: 'pt-laketown', kind: 'port', name: 'Seestadt', x: 856, y: 182, seed: 506, props: { size: 0.95 } },
    { id: 'pt-isengard', kind: 'tower', name: 'Orthanc', x: 548, y: 374, seed: 507, props: { size: 1.15 } },
    { id: 'pt-edoras', kind: 'city', name: 'Edoras', x: 632, y: 390, seed: 508, props: { size: 1.05 } },
    { id: 'pt-helm', kind: 'castle', name: 'Helms Klamm', x: 588, y: 420, seed: 509, props: { size: 1.0 } },
    { id: 'pt-minas-tirith', kind: 'capital', name: 'Weiße Stadt', x: 686, y: 444, seed: 510, props: { size: 1.3 } },
    { id: 'pt-osgiliath', kind: 'ruins', name: 'Osgiliath', x: 716, y: 476, seed: 511, props: { size: 0.95 } },
    { id: 'pt-dol-amroth', kind: 'castle', name: 'Dol Amroth', x: 572, y: 506, seed: 512, props: { size: 1.0 } },
    { id: 'pt-pelargir', kind: 'port', name: 'Pelargir', x: 668, y: 508, seed: 513, props: { size: 0.95 } },
    { id: 'pt-umbar', kind: 'port', name: 'Umbar', x: 656, y: 658, seed: 514, props: { size: 1.0 } },
    { id: 'pt-barad-dur', kind: 'tower', name: 'Dunkler Turm', x: 866, y: 420, seed: 515, props: { size: 1.25 } },
    { id: 'pt-mount-doom', kind: 'volcano', name: 'Schicksalsberg', x: 814, y: 428, seed: 516, props: { size: 1.4, smoke: true } },
    { id: 'pt-karn-dum', kind: 'fortress', name: 'Karn Dûm', x: 508, y: 88, seed: 517, props: { size: 1.05 } },
    { id: 'pt-fornost', kind: 'ruins', name: 'Fornost', x: 486, y: 146, seed: 518, props: { size: 0.9 } },
    { id: 'pt-dol-guldur', kind: 'castle', name: 'Dol Guldur', x: 730, y: 266, seed: 519, props: { size: 1.0 } },
    { id: 'pt-thorn-peak', kind: 'peak', name: 'Sturmzacke', x: 618, y: 226, seed: 520, props: { size: 1.1, snow: true } },

    // Decorative ocean ornaments
    { id: 'pt-ship-1', kind: 'ship', name: '', x: 368, y: 382, seed: 601, props: { size: 1.15 } },
    { id: 'pt-ship-2', kind: 'ship', name: '', x: 590, y: 596, seed: 602, props: { size: 1.0 } },
    { id: 'pt-monster-1', kind: 'sea_monster', name: '', x: 428, y: 632, seed: 603, props: { size: 1.15 } },
  );

  // Curved cartographic labels matching reference typography
  doc.labels.push(
    {
      id: 'lbl-seas',
      text: 'Die Trennenden Meere',
      role: 'sea',
      x: 196,
      y: 356,
      fontSize: 21,
      tracking: 3.5,
      italic: true,
      path: [[52, 392], [148, 338], [260, 344], [356, 396]],
    },
    {
      id: 'lbl-eriador',
      text: 'ERIADOR',
      role: 'region',
      x: 446,
      y: 268,
      fontSize: 16.5,
      tracking: 7,
      path: [[378, 250], [442, 268], [502, 300]],
    },
    {
      id: 'lbl-arnor',
      text: 'ARNOR',
      role: 'region',
      x: 468,
      y: 108,
      fontSize: 15,
      tracking: 6,
      path: [[418, 102], [468, 106], [516, 118]],
    },
    {
      id: 'lbl-rhovanion',
      text: 'RHOVANION',
      role: 'region',
      x: 822,
      y: 204,
      fontSize: 16,
      tracking: 7,
      path: [[744, 128], [810, 178], [860, 246], [892, 318]],
    },
    {
      id: 'lbl-rohan',
      text: 'ROHAN',
      role: 'region',
      x: 642,
      y: 364,
      fontSize: 14,
      tracking: 5,
      path: [[592, 358], [642, 364], [690, 380]],
    },
    {
      id: 'lbl-gondor',
      text: 'GONDOR',
      role: 'region',
      x: 626,
      y: 472,
      fontSize: 15,
      tracking: 6,
      path: [[576, 474], [634, 476], [688, 464]],
    },
    {
      id: 'lbl-mordor',
      text: 'SCHATTENLAND',
      role: 'region',
      x: 868,
      y: 474,
      fontSize: 12.5,
      tracking: 3.5,
      path: [[784, 480], [868, 468], [954, 452]],
    },
    {
      id: 'lbl-harad',
      text: 'HARADWAITH',
      role: 'region',
      x: 826,
      y: 632,
      fontSize: 17,
      tracking: 8,
      path: [[718, 628], [834, 628], [956, 636]],
    },
    {
      id: 'lbl-rhun-sea',
      text: 'RHÛN',
      role: 'region',
      x: 974,
      y: 188,
      fontSize: 16,
      tracking: 6,
      path: [[916, 172], [968, 186], [1016, 210]],
    },
    {
      id: 'lbl-bay',
      text: 'Bucht von Belfalas',
      role: 'sea',
      x: 504,
      y: 552,
      fontSize: 13.5,
      tracking: 1.8,
      italic: true,
      path: [[432, 536], [510, 550], [588, 578]],
    },
  );

  doc.ornaments.cartouche = {
    visible: true,
    x: 186,
    y: 518,
    width: 224,
    height: 126,
    title: 'Mittelland',
    subtitle: 'Das Alte Reich',
  };
  doc.ornaments.compass = {
    visible: true,
    x: 1112,
    y: 94,
    radius: 44,
  };
  doc.ornaments.scaleBar = {
    visible: true,
    x: 1004,
    y: 668,
    unit: 'Meilen',
    maxValue: 300,
  };

  return normalizeMapDocument(doc);
}

export function buildNordfjordDemo() {
  const doc = createEmptyMapDocument({
    id: 'demo-nordfjord',
    title: 'Nordfjord',
    subtitle: 'Küste der Stürme',
    seed: 2048,
    source: 'preset',
    width: 1200,
    height: 720,
    styleId: 'watercolor-atlas',
  });

  // Extended off-canvas on top/left/right so waves trace only the fjord coastline
  const coast = organicContour(
    [
      [-60, -60], [1260, -60], [1260, 410],
      [980, 440], [920, 360], [870, 470], [790, 510],
      [740, 380], [670, 520], [580, 545], [535, 390],
      [480, 480], [420, 520], [360, 360], [300, 490],
      [210, 440], [160, 320], [-60, 360],
    ],
    { seed: 88, amplitude: 18, freq: 0.018, smooth: 2, skipOffCanvas: true }
  );

  doc.polygons.push(
    { id: 'nf-land', kind: 'landmass', name: 'Nordland', seed: 88, points: coast, props: { elevation: 0.65, coastalRipples: true } },
    { id: 'nf-snow-1', kind: 'snow', name: 'Eiskamm', seed: 91, points: organicBlob(600, 128, 380, 86, { seed: 91, wobble: 0.25, points: 22 }), props: { density: 0.9 } },
    { id: 'nf-lake-1', kind: 'lake', name: 'Gletschersee', seed: 93, points: organicBlob(450, 260, 46, 26, { seed: 93, wobble: 0.26, points: 14 }), props: { depth: 0.7 } },
    { id: 'nf-lake-2', kind: 'lake', name: 'Silbersee', seed: 95, points: organicBlob(820, 248, 52, 24, { seed: 95, wobble: 0.24, points: 14 }), props: { depth: 0.65 } },
    { id: 'nf-for-1', kind: 'forest', name: 'Tannenmark', seed: 97, points: organicBlob(260, 286, 92, 62, { seed: 97, wobble: 0.28, points: 16 }), props: { density: 0.95, subtype: 'pine' } },
    { id: 'nf-for-2', kind: 'forest', name: 'Ostwald', seed: 99, points: organicBlob(640, 294, 88, 56, { seed: 99, wobble: 0.25, points: 16 }), props: { density: 0.9, subtype: 'pine' } },
    { id: 'nf-for-3', kind: 'forest', name: 'Fjordhain', seed: 101, points: organicBlob(975, 292, 74, 52, { seed: 101, wobble: 0.26, points: 16 }), props: { density: 0.85, subtype: 'pine' } },
  );

  doc.polylines.push(
    { id: 'nf-ridge-1', kind: 'mountain_ridge', name: 'Hochgebirge', seed: 111, points: [[160, 150], [340, 128], [560, 146], [760, 118], [980, 142]], props: { height: 1.25, peakSpacing: 22, snow: true, foothills: true } },
    { id: 'nf-river-1', kind: 'river', name: 'Schneestrom', seed: 121, points: [[450, 156], [448, 224], [450, 260], [430, 350], [420, 496]], props: { width: 1.15, mouthWidth: 3.6, taper: true } },
    { id: 'nf-river-2', kind: 'river', name: 'Eisbach', seed: 123, points: [[800, 138], [818, 210], [820, 248], [802, 344], [790, 492]], props: { width: 1.1, mouthWidth: 3.4, taper: true } },
    { id: 'nf-road-1', kind: 'road', name: 'Küstenweg', seed: 131, points: [[236, 404], [412, 422], [608, 434], [806, 420], [974, 384]], props: { width: 1.25, style: 'dashed' } },
    { id: 'nf-sea-1', kind: 'sea_route', name: 'Handelsroute', seed: 133, points: [[210, 560], [440, 594], [690, 588], [920, 540]], props: { width: 1.2, style: 'dotted' } },
  );

  doc.points.push(
    { id: 'nf-p1', kind: 'port', name: 'Skaldhafen', x: 242, y: 410, seed: 201, props: { size: 1.1 } },
    { id: 'nf-p2', kind: 'capital', name: 'Frostburg', x: 604, y: 432, seed: 202, props: { size: 1.28 } },
    { id: 'nf-p3', kind: 'castle', name: 'Eiswacht', x: 540, y: 214, seed: 203, props: { size: 1.05 } },
    { id: 'nf-p4', kind: 'port', name: 'Nebelfjord', x: 808, y: 422, seed: 204, props: { size: 1.0 } },
    { id: 'nf-p5', kind: 'village', name: 'Runendorf', x: 356, y: 318, seed: 205, props: { size: 0.85 } },
    { id: 'nf-p6', kind: 'tower', name: 'Nordwarte', x: 960, y: 208, seed: 206, props: { size: 1.05 } },
    { id: 'nf-ship', kind: 'ship', name: '', x: 520, y: 618, seed: 207, props: { size: 1.2 } },
  );

  doc.labels.push(
    { id: 'nf-l1', text: 'Nordmeer', role: 'sea', x: 640, y: 610, fontSize: 22, tracking: 5, italic: true, path: [[430, 622], [650, 606], [860, 620]] },
    { id: 'nf-l2', text: 'EISREICH', role: 'region', x: 600, y: 184, fontSize: 18, tracking: 8, path: [[450, 186], [600, 178], [750, 188]] },
  );

  doc.ornaments.cartouche = { visible: true, x: 180, y: 580, width: 220, height: 112, title: 'Nordfjord', subtitle: 'Küste der Stürme' };
  doc.ornaments.compass = { visible: true, x: 1106, y: 98, radius: 42 };
  doc.ornaments.scaleBar = { visible: true, x: 980, y: 658, unit: 'Seemeilen', maxValue: 180 };

  return normalizeMapDocument(doc);
}

export function buildArchipelagoDemo() {
  const doc = createEmptyMapDocument({
    id: 'demo-archipelago',
    title: 'Feuerinseln',
    subtitle: 'Archipel der Asche',
    seed: 9012,
    source: 'preset',
    width: 1200,
    height: 720,
    styleId: 'tolkien-parchment',
  });

  const mainIsle = organicBlob(612, 354, 176, 134, { seed: 301, wobble: 0.34, points: 24 });
  const westIsle = organicBlob(324, 248, 92, 68, { seed: 303, wobble: 0.32, points: 18 });
  const eastIsle = organicBlob(902, 276, 86, 62, { seed: 305, wobble: 0.34, points: 18 });
  const southIsle = organicBlob(826, 514, 78, 52, { seed: 307, wobble: 0.34, points: 18 });
  const smallIsle = organicBlob(410, 488, 52, 36, { seed: 309, wobble: 0.32, points: 14 });

  doc.polygons.push(
    { id: 'ar-l1', kind: 'landmass', name: 'Große Vulkaninsel', seed: 301, points: mainIsle, props: { elevation: 0.7, coastalRipples: true } },
    { id: 'ar-l2', kind: 'landmass', name: 'Westkap', seed: 303, points: westIsle, props: { elevation: 0.45, coastalRipples: true } },
    { id: 'ar-l3', kind: 'landmass', name: 'Ostatoll', seed: 305, points: eastIsle, props: { elevation: 0.4, coastalRipples: true } },
    { id: 'ar-l4', kind: 'landmass', name: 'Korallenriff', seed: 307, points: southIsle, props: { elevation: 0.35, coastalRipples: true } },
    { id: 'ar-l5', kind: 'landmass', name: 'Wächterinsel', seed: 309, points: smallIsle, props: { elevation: 0.35, coastalRipples: true } },

    { id: 'ar-waste', kind: 'wasteland', name: 'Lavaplateau', seed: 321, points: organicBlob(608, 326, 76, 54, { seed: 321, wobble: 0.25, points: 14 }), props: { density: 0.8 } },
    { id: 'ar-for1', kind: 'forest', name: 'Palmenhain', seed: 323, points: organicBlob(540, 412, 54, 34, { seed: 323, wobble: 0.25, points: 14 }), props: { density: 0.9, subtype: 'oak' } },
    { id: 'ar-for2', kind: 'forest', name: 'Nebelwald', seed: 325, points: organicBlob(324, 248, 46, 34, { seed: 325, wobble: 0.25, points: 14 }), props: { density: 0.85, subtype: 'mixed' } },
    { id: 'ar-for3', kind: 'forest', name: 'Ost-Dschungel', seed: 327, points: organicBlob(900, 276, 40, 30, { seed: 327, wobble: 0.28, points: 14 }), props: { density: 0.85, subtype: 'dark' } },
    { id: 'ar-lake', kind: 'lake', name: 'Kraterlagune', seed: 329, points: organicBlob(686, 396, 28, 18, { seed: 329, wobble: 0.2, points: 12 }), props: { depth: 0.65 } },
  );

  doc.polylines.push(
    { id: 'ar-r1', kind: 'river', name: 'Schwefelfluss', seed: 341, points: [[608, 336], [648, 368], [686, 396], [716, 434]], props: { width: 1.0, mouthWidth: 3.0, taper: true } },
    { id: 'ar-sr1', kind: 'sea_route', name: 'Perlenroute', seed: 351, points: [[396, 276], [492, 326], [462, 470]], props: { width: 1.2, style: 'dotted' } },
    { id: 'ar-sr2', kind: 'sea_route', name: 'Ostpassage', seed: 353, points: [[744, 348], [834, 294], [834, 472]], props: { width: 1.2, style: 'dotted' } },
  );

  doc.points.push(
    { id: 'ar-v1', kind: 'volcano', name: 'Feuerschlund', x: 608, y: 316, seed: 401, props: { size: 1.55, smoke: true } },
    { id: 'ar-p1', kind: 'capital', name: 'Aschenhafen', x: 562, y: 446, seed: 402, props: { size: 1.2 } },
    { id: 'ar-p2', kind: 'port', name: 'Westanker', x: 382, y: 268, seed: 403, props: { size: 1.0 } },
    { id: 'ar-p3', kind: 'ruins', name: 'Sonnentempel', x: 904, y: 264, seed: 404, props: { size: 1.0 } },
    { id: 'ar-p4', kind: 'tower', name: 'Leuchtturm', x: 422, y: 478, seed: 405, props: { size: 1.05 } },
    { id: 'ar-p5', kind: 'port', name: 'Südkap', x: 812, y: 504, seed: 406, props: { size: 0.95 } },
    { id: 'ar-s1', kind: 'ship', name: '', x: 486, y: 204, seed: 407, props: { size: 1.15 } },
    { id: 'ar-s2', kind: 'ship', name: '', x: 750, y: 570, seed: 408, props: { size: 1.1 } },
    { id: 'ar-m1', kind: 'sea_monster', name: '', x: 248, y: 416, seed: 409, props: { size: 1.2 } },
  );

  doc.labels.push(
    { id: 'ar-l1-lbl', text: 'Spiegelndes Meer', role: 'sea', x: 580, y: 120, fontSize: 22, tracking: 4.5, italic: true, path: [[380, 128], [600, 108], [810, 134]] },
    { id: 'ar-l2-lbl', text: 'Südstrom-See', role: 'sea', x: 590, y: 610, fontSize: 16, tracking: 3.5, italic: true, path: [[470, 608], [600, 616], [716, 602]] },
  );

  doc.ornaments.cartouche = { visible: true, x: 184, y: 548, width: 220, height: 118, title: 'Feuerinseln', subtitle: 'Archipel der Asche' };
  doc.ornaments.compass = { visible: true, x: 1106, y: 98, radius: 42 };
  doc.ornaments.scaleBar = { visible: true, x: 1002, y: 660, unit: 'Seemeilen', maxValue: 120 };

  return normalizeMapDocument(doc);
}

export function buildBlankDemo() {
  const doc = createEmptyMapDocument({
    id: 'demo-blank',
    title: 'Neue Karte',
    subtitle: 'Handzeichnung',
    seed: Math.floor(mulberry32(Date.now())() * 99999),
    source: 'manual',
    width: 1200,
    height: 720,
    styleId: 'tolkien-parchment',
  });
  return normalizeMapDocument(doc);
}

export const DEMO_PRESETS = [
  {
    id: 'mittelland',
    name: 'Mittelland (Tolkien)',
    subtitle: 'Kontinent, Gebirgskämme, Düsterforst & Bucht',
    styleId: 'tolkien-parchment',
    build: buildMittellandDemo,
  },
  {
    id: 'nordfjord',
    name: 'Nordfjord',
    subtitle: 'Gletscherküste, Fjorde & Nadelwälder',
    styleId: 'watercolor-atlas',
    build: buildNordfjordDemo,
  },
  {
    id: 'archipelago',
    name: 'Feuerinseln',
    subtitle: 'Vulkan-Archipel, Atolle & Seewege',
    styleId: 'tolkien-parchment',
    build: buildArchipelagoDemo,
  },
  {
    id: 'blank',
    name: 'Leere Karte',
    subtitle: 'Frisches Pergament zum freien Malen',
    styleId: 'tolkien-parchment',
    build: buildBlankDemo,
  },
];

export function getDemoMap(id = 'mittelland') {
  const preset = DEMO_PRESETS.find((p) => p.id === id) || DEMO_PRESETS[0];
  return preset.build();
}
