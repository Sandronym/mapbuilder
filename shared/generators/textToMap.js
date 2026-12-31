/**
 * Deterministic German & English semantic Text-to-Map procedural generator.
 * Produces a rich, balanced canonical MapDocument from natural language prompts.
 */

import {
  clamp,
  fbm2D,
  hashString,
  mulberry32,
  pointInPolygon,
  polygonCentroid,
  smoothPolygon,
  smoothPolyline,
} from '../math/prng.js';
import { createEmptyMapDocument, normalizeMapDocument } from '../schema/mapDocument.js';

const NAME_POOL = {
  towns: [
    'Silberbrück', 'Steinhafen', 'Eichenfels', 'Nebelwacht', 'Kronenburg', 'Westmark',
    'Aschenwall', 'Kaltbach', 'Morgenau', 'Tiefengrund', 'Dornfeld', 'Sturmhafen',
    'Goldtal', 'Rabenhöhe', 'Felswacht', 'Elbenhain', 'Drachenstein', 'Brunnenstadt',
  ],
  regions: [
    'NORDMARK', 'SILBERTAL', 'KÖNIGSLAND', 'WESTWEITE', 'OSTMARK', 'GRAUHEIDE',
    'SONNENAU', 'HOCHLAND', 'STURMKÜSTE', 'SCHATTENGRUND',
  ],
  seas: [
    'Großes Westmeer', 'Spiegelbucht', 'Nebelmeer', 'Trennende See', 'Südlicher Sund',
    'Silberne See', 'Dunkles Meer',
  ],
  forests: ['Düsterforst', 'Silberwald', 'Grünhain', 'Urwald', 'Tannenmark', 'Nebelholz'],
  mountains: ['Nebelgrat', 'Drachenzähne', 'Eisenkamm', 'Silberberge', 'Schattengrat'],
};

function parseDirection(text, featureWords) {
  const lower = text.toLowerCase();
  const dirPatterns = [
    { key: 'nw', rx: /(nordwest|north[- ]?west)/ },
    { key: 'ne', rx: /(nordost|north[- ]?east)/ },
    { key: 'sw', rx: /(südwest|south[- ]?west)/ },
    { key: 'se', rx: /(südost|south[- ]?east)/ },
    { key: 'n', rx: /(norden|nördlich|im nord|\bnorth\b|northern)/ },
    { key: 's', rx: /(süden|südlich|im süd|\bsouth\b|southern)/ },
    { key: 'w', rx: /(westen|westlich|im west|\bwest\b|western)/ },
    { key: 'e', rx: /(osten|östlich|im ost|\beast\b|eastern)/ },
    { key: 'c', rx: /(zentrum|mitte|zentral|center|middle|central)/ },
  ];
  for (const fw of featureWords) {
    const idx = lower.indexOf(fw);
    if (idx === -1) continue;
    const windowStr = lower.slice(Math.max(0, idx - 36), Math.min(lower.length, idx + fw.length + 36));
    for (const d of dirPatterns) {
      if (d.rx.test(windowStr)) return d.key;
    }
  }
  return null;
}

function directionToZone(dir, rng) {
  switch (dir) {
    case 'n': return [0.35 + rng() * 0.3, 0.22 + rng() * 0.14];
    case 's': return [0.35 + rng() * 0.3, 0.66 + rng() * 0.16];
    case 'w': return [0.22 + rng() * 0.16, 0.35 + rng() * 0.3];
    case 'e': return [0.64 + rng() * 0.16, 0.35 + rng() * 0.3];
    case 'nw': return [0.24 + rng() * 0.14, 0.24 + rng() * 0.14];
    case 'ne': return [0.64 + rng() * 0.14, 0.24 + rng() * 0.14];
    case 'sw': return [0.24 + rng() * 0.14, 0.64 + rng() * 0.14];
    case 'se': return [0.64 + rng() * 0.14, 0.64 + rng() * 0.14];
    case 'c': return [0.46 + rng() * 0.1, 0.44 + rng() * 0.12];
    default: return [0.3 + rng() * 0.42, 0.25 + rng() * 0.48];
  }
}

export function parseMapPrompt(prompt) {
  const text = String(prompt || '').trim();
  const lower = text.toLowerCase();

  let archetype = 'continent';
  if (/(archipel|inselgruppe|inseln|islands|archipelago)/.test(lower)) archetype = 'archipelago';
  else if (/(fjord|fjorde|norweg)/.test(lower)) archetype = 'fjord';
  else if (/(halbinsel|peninsula)/.test(lower)) archetype = 'peninsula';
  else if (/(küste|bucht|coast|bay)/.test(lower)) archetype = 'coast';
  else if (/(insel|island)/.test(lower)) archetype = 'island';
  else if (/(tal|valley|krater|becken)/.test(lower)) archetype = 'valley';

  const hasMountains = /(berg|gebirg|gipfel|alpen|mountain|peak|ridge|kamm)/.test(lower) || text.length < 18;
  const hasVolcano = /(vulkan|lava|krater|asche|volcano|caldera|doom|schicksal)/.test(lower);
  const hasForest = /(wald|wälder|forst|hain|baum|forest|wood|dschungel|jungle)/.test(lower) || text.length < 18;
  const hasRiver = /(fluss|flüsse|strom|bach|river|stream|delta)/.test(lower) || text.length < 18;
  const hasLake = /(see|seen|lagune|lake|pond|lagoon)/.test(lower);
  const hasSnow = /(schnee|eis|gletscher|winter|tundra|arcti|snow|ice|glacier)/.test(lower);
  const hasDesert = /(wüste|düne|sand|steppe|desert|dune|arid|savann)/.test(lower);
  const hasMarsh = /(sumpf|moor|marsch|marsh|swamp|bog)/.test(lower);
  const hasHills = /(hügel|anhöhe|hills|downs)/.test(lower) || hasForest;
  const hasCastles = /(burg|burgen|festung|zitadelle|turm|castle|fortress|tower|keep)/.test(lower);
  const hasRuins = /(ruine|ruinen|tempel|ruin|temple)/.test(lower);
  const hasPorts = /(hafen|häfen|küstenstadt|port|harbor|harbour)/.test(lower) || archetype !== 'valley';

  const quoted = [];
  const qRx = /["„'»]([^"“'«]{2,28})["“'«]/g;
  let m;
  while ((m = qRx.exec(text)) !== null) {
    quoted.push(m[1].trim());
  }

  let styleId = null;
  if (/(blaupause|blueprint|technisch|vermessung)/.test(lower)) styleId = 'cartographic-blueprint';
  else if (/(aquarell|watercolor|atlas)/.test(lower)) styleId = 'watercolor-atlas';
  else if (/(tolkien|pergament|mittelerde|parchment|mittelalter|fantasy)/.test(lower)) styleId = 'tolkien-parchment';

  return {
    text,
    archetype,
    styleId,
    hasMountains,
    hasVolcano,
    hasForest,
    hasRiver,
    hasLake,
    hasSnow,
    hasDesert,
    hasMarsh,
    hasHills,
    hasCastles,
    hasRuins,
    hasPorts,
    mountainDir: parseDirection(lower, ['gebirg', 'berg', 'mountain', 'kamm', 'ridge', 'alpen']),
    forestDir: parseDirection(lower, ['wald', 'forst', 'hain', 'forest', 'wood']),
    desertDir: parseDirection(lower, ['wüste', 'desert', 'düne']),
    snowDir: parseDirection(lower, ['schnee', 'eis', 'snow', 'ice', 'gletscher']),
    volcanoDir: parseDirection(lower, ['vulkan', 'volcano', 'lava']),
    lakeDir: parseDirection(lower, ['see', 'lake', 'lagune']),
    quotedNames: quoted,
  };
}

function buildBlob(cx, cy, rx, ry, seed, wobble = 0.28, count = 28) {
  const pts = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const n1 = fbm2D(Math.cos(a) * 1.5 + 3.1, Math.sin(a) * 1.5 + 3.1, seed, 4) - 0.5;
    const n2 = fbm2D(Math.cos(a) * 3.8 + 9.2, Math.sin(a) * 3.8 + 9.2, seed + 53, 2) - 0.5;
    const factor = 1 + n1 * 2 * wobble + n2 * wobble * 0.6;
    pts.push([clamp(cx + Math.cos(a) * rx * factor, 38, 1162), clamp(cy + Math.sin(a) * ry * factor, 36, 684)]);
  }
  return smoothPolygon(pts, 2);
}

function pickName(pool, rng, used) {
  for (let i = 0; i < pool.length * 2; i++) {
    const n = pool[Math.floor(rng() * pool.length)];
    if (!used.has(n)) {
      used.add(n);
      return n;
    }
  }
  return `${pool[0]} ${used.size + 1}`;
}

function randomPointInLand(landPolys, rng, centerX, centerY, spreadX, spreadY, fallback) {
  for (let i = 0; i < 80; i++) {
    const x = clamp(centerX + (rng() - 0.5) * 2 * spreadX, 72, 1128);
    const y = clamp(centerY + (rng() - 0.5) * 2 * spreadY, 64, 656);
    if (landPolys.some((p) => pointInPolygon([x, y], p.points))) {
      return [x, y];
    }
  }
  return fallback;
}

export function generateMapFromPrompt(prompt, options = {}) {
  const parsed = parseMapPrompt(prompt);
  const seed = Number.isFinite(Number(options.seed))
    ? Number(options.seed)
    : hashString(prompt || 'MapBuilder') % 100000;
  const detail = clamp(Number(options.detail) || 0.75, 0.3, 1.0);
  const rng = mulberry32(seed);
  const usedNames = new Set();

  const title = parsed.quotedNames[0] || deriveTitle(parsed, rng);
  const doc = createEmptyMapDocument({
    title,
    subtitle: parsed.text ? parsed.text.slice(0, 32) : 'Generierte Karte',
    seed,
    source: 'text_local',
    width: 1200,
    height: 720,
    styleId: parsed.styleId || options.styleId || 'tolkien-parchment',
  });

  // 1. Build landmasses according to archetype
  const landPolys = [];
  if (parsed.archetype === 'archipelago') {
    const count = 4 + Math.round(detail * 3);
    const centers = [
      [590, 355, 165, 128],
      [330, 230, 96, 72],
      [885, 255, 102, 74],
      [410, 495, 76, 54],
      [815, 510, 86, 62],
      [620, 155, 68, 44],
      [250, 410, 56, 40],
    ];
    for (let i = 0; i < Math.min(count, centers.length); i++) {
      const [cx, cy, rx, ry] = centers[i];
      const poly = {
        id: `gen-land-${i}`,
        kind: 'landmass',
        name: i === 0 ? title : `Eiland ${i + 1}`,
        seed: seed + i * 31,
        points: buildBlob(cx + (rng() - 0.5) * 34, cy + (rng() - 0.5) * 28, rx, ry, seed + i * 31, 0.34, 24),
        props: { elevation: i === 0 ? 0.65 : 0.45, coastalRipples: true },
      };
      landPolys.push(poly);
      doc.polygons.push(poly);
    }
  } else if (parsed.archetype === 'island') {
    const main = {
      id: 'gen-land-0',
      kind: 'landmass',
      name: title,
      seed: seed + 1,
      points: buildBlob(615, 360, 320, 224, seed + 1, 0.3, 34),
      props: { elevation: 0.6, coastalRipples: true },
    };
    landPolys.push(main);
    doc.polygons.push(main);
    for (let i = 0; i < 2; i++) {
      const ang = rng() * Math.PI * 2;
      const small = {
        id: `gen-isle-${i}`,
        kind: 'landmass',
        name: `Nebeninsel ${i + 1}`,
        seed: seed + 40 + i,
        points: buildBlob(615 + Math.cos(ang) * 390, 360 + Math.sin(ang) * 240, 48 + rng() * 24, 30 + rng() * 14, seed + 40 + i, 0.32, 16),
        props: { elevation: 0.35, coastalRipples: true },
      };
      landPolys.push(small);
      doc.polygons.push(small);
    }
  } else if (parsed.archetype === 'fjord' || parsed.archetype === 'coast') {
    const base = [
      [42, 34], [1162, 34], [1162, 415],
      [990, 440], [925, 350], [860, 465], [775, 495], [710, 370],
      [635, 515], [545, 505], [475, 385], [405, 505], [320, 465],
      [255, 340], [185, 430], [42, 385],
    ].map(([x, y]) => {
      const n = (fbm2D(x * 0.02, y * 0.02, seed + 7, 3) - 0.5) * 44;
      return [x, clamp(y + (y > 100 && y < 600 ? n : 0), 34, 686)];
    });
    const main = {
      id: 'gen-land-0',
      kind: 'landmass',
      name: title,
      seed: seed + 7,
      points: smoothPolygon(base, 2),
      props: { elevation: 0.65, coastalRipples: true },
    };
    landPolys.push(main);
    doc.polygons.push(main);
  } else if (parsed.archetype === 'valley') {
    const main = {
      id: 'gen-land-0',
      kind: 'landmass',
      name: title,
      seed: seed + 12,
      points: smoothPolygon([
        [36, 36], [1164, 36], [1164, 684], [36, 684],
      ], 1),
      props: { elevation: 0.5, coastalRipples: false },
    };
    landPolys.push(main);
    doc.polygons.push(main);
  } else {
    // continent / peninsula (default sweeping landmass with open western sea for cartouche)
    const cx = parsed.archetype === 'peninsula' ? 680 : 710;
    const base = [
      [340, 42], [580, 34], [850, 36], [1162, 42],
      [1164, 680], [890, 684], [610, 678], [565, 595],
      [510, 505], [430, 468], [390, 400], [435, 345],
      [365, 290], [295, 240], [312, 160], [295, 92],
    ].map(([x, y], i) => {
      if (x > 1100 || y < 50 || y > 670) return [x, y];
      const n = (fbm2D(x * 0.015, y * 0.015, seed + 15 + i, 3) - 0.5) * 62;
      return [clamp(x + n + (cx - 710) * 0.4, 160, 1140), clamp(y + n * 0.5, 42, 678)];
    });
    const main = {
      id: 'gen-land-0',
      kind: 'landmass',
      name: title,
      seed: seed + 15,
      points: smoothPolygon(base, 2),
      props: { elevation: 0.55, coastalRipples: true },
    };
    landPolys.push(main);
    doc.polygons.push(main);

    // 2 offshore islands
    const isle = {
      id: 'gen-isle-1',
      kind: 'landmass',
      name: 'Westinsel',
      seed: seed + 25,
      points: buildBlob(195 + rng() * 55, 195 + rng() * 75, 42, 22, seed + 25, 0.34, 16),
      props: { elevation: 0.35, coastalRipples: true },
    };
    landPolys.push(isle);
    doc.polygons.push(isle);
  }

  const primaryLand = landPolys[0];
  const primaryCentroid = polygonCentroid(primaryLand.points);

  // 2. Biomes (snow, desert, marsh, wasteland)
  if (parsed.hasSnow || parsed.archetype === 'fjord') {
    const [zx, zy] = directionToZone(parsed.snowDir || 'n', rng);
    const p = randomPointInLand(landPolys, rng, zx * 1200, zy * 720, 90, 50, primaryCentroid);
    doc.polygons.push({
      id: 'gen-snow-0',
      kind: 'snow',
      name: 'Eisfeld',
      seed: seed + 51,
      points: buildBlob(p[0], p[1], 195 + detail * 65, 62 + detail * 28, seed + 51, 0.25, 18),
      props: { density: 0.85 },
    });
  }
  if (parsed.hasDesert) {
    const [zx, zy] = directionToZone(parsed.desertDir || 's', rng);
    const p = randomPointInLand(landPolys, rng, zx * 1200, zy * 720, 110, 60, primaryCentroid);
    doc.polygons.push({
      id: 'gen-desert-0',
      kind: 'desert',
      name: 'Sonnenwüste',
      seed: seed + 61,
      points: buildBlob(p[0], p[1], 145 + detail * 55, 72 + detail * 24, seed + 61, 0.24, 18),
      props: { density: 0.8 },
    });
  }
  if (parsed.hasMarsh) {
    const p = randomPointInLand(landPolys, rng, primaryCentroid[0] - 40, primaryCentroid[1] + 55, 180, 90, primaryCentroid);
    doc.polygons.push({
      id: 'gen-marsh-0',
      kind: 'marsh',
      name: 'Nebelmoor',
      seed: seed + 65,
      points: buildBlob(p[0], p[1], 68, 42, seed + 65, 0.28, 14),
      props: { density: 0.8 },
    });
  }

  // 3. Mountain ridges
  const ridgeAnchor = [];
  if (parsed.hasMountains) {
    const ridgeCount = Math.max(1, Math.round(1 + detail * 2.2));
    for (let r = 0; r < ridgeCount; r++) {
      const dir = r === 0 ? parsed.mountainDir : null;
      const [zx, zy] = directionToZone(dir || (r === 0 ? 'n' : r === 1 ? 'e' : 'c'), rng);
      const start = randomPointInLand(landPolys, rng, zx * 1200, zy * 720, 120, 80, primaryCentroid);
      const angle = (dir === 'w' || dir === 'e') ? Math.PI * 0.5 + (rng() - 0.5) * 0.5 : (rng() - 0.5) * 0.9;
      const segs = 4 + Math.round(detail * 2);
      const stepLen = 38 + rng() * 18;
      const pts = [];
      let x = start[0] - Math.cos(angle) * stepLen * (segs * 0.45);
      let y = start[1] - Math.sin(angle) * stepLen * (segs * 0.45);
      for (let s = 0; s < segs; s++) {
        const px = clamp(x + (rng() - 0.5) * 26, 110, 1090);
        const py = clamp(y + (rng() - 0.5) * 26, 80, 635);
        if (landPolys.some((lp) => pointInPolygon([px, py], lp.points))) {
          pts.push([px, py]);
        }
        x += Math.cos(angle + (rng() - 0.5) * 0.45) * stepLen;
        y += Math.sin(angle + (rng() - 0.5) * 0.45) * stepLen;
      }
      if (pts.length >= 2) {
        ridgeAnchor.push(pts[0]);
        doc.polylines.push({
          id: `gen-ridge-${r}`,
          kind: 'mountain_ridge',
          name: pickName(NAME_POOL.mountains, rng, usedNames),
          seed: seed + 100 + r * 17,
          points: smoothPolyline(pts, 1),
          props: {
            height: 0.92 + rng() * 0.3,
            peakSpacing: 21,
            snow: parsed.hasSnow || parsed.archetype === 'fjord' || r === 0,
            foothills: true,
          },
        });
      }
    }
  }

  // 4. Volcano
  if (parsed.hasVolcano) {
    const [zx, zy] = directionToZone(parsed.volcanoDir || 'c', rng);
    const vp = randomPointInLand(landPolys, rng, zx * 1200, zy * 720, 100, 70, primaryCentroid);
    doc.polygons.push({
      id: 'gen-waste-v',
      kind: 'wasteland',
      name: 'Aschefeld',
      seed: seed + 188,
      points: buildBlob(vp[0], vp[1], 74, 48, seed + 188, 0.28, 14),
      props: { density: 0.85 },
    });
    doc.points.push({
      id: 'gen-volcano',
      kind: 'volcano',
      name: 'Feuerberg',
      x: vp[0],
      y: vp[1],
      seed: seed + 189,
      props: { size: 1.45, smoke: true },
    });
  }

  // 5. Lakes
  let lakeCenter = null;
  if (parsed.hasLake || (rng() > 0.35 && detail > 0.5)) {
    const [zx, zy] = directionToZone(parsed.lakeDir || 'c', rng);
    const lp = randomPointInLand(landPolys, rng, zx * 1200, zy * 720, 130, 90, primaryCentroid);
    lakeCenter = lp;
    doc.polygons.push({
      id: 'gen-lake-0',
      kind: 'lake',
      name: 'Spiegelsee',
      seed: seed + 201,
      points: buildBlob(lp[0], lp[1], 36 + rng() * 18, 22 + rng() * 12, seed + 201, 0.26, 14),
      props: { depth: 0.6 },
    });
  }

  // 6. Forests & Hills
  if (parsed.hasForest) {
    const fCount = 2 + Math.round(detail * 3.2);
    for (let f = 0; f < fCount; f++) {
      const [zx, zy] = directionToZone(f === 0 ? parsed.forestDir : null, rng);
      const fp = randomPointInLand(landPolys, rng, zx * 1200, zy * 720, 210, 150, primaryCentroid);
      const subtypes = ['mixed', 'oak', 'pine', 'dark'];
      doc.polygons.push({
        id: `gen-forest-${f}`,
        kind: 'forest',
        name: pickName(NAME_POOL.forests, rng, usedNames),
        seed: seed + 220 + f * 19,
        points: buildBlob(fp[0], fp[1], 44 + rng() * 38, 34 + rng() * 32, seed + 220 + f * 19, 0.26, 16),
        props: {
          density: 0.85 + rng() * 0.15,
          subtype: parsed.hasSnow ? 'pine' : subtypes[Math.floor(rng() * subtypes.length)],
        },
      });
    }
  }
  if (parsed.hasHills) {
    for (let h = 0; h < 2; h++) {
      const hp = randomPointInLand(landPolys, rng, primaryCentroid[0] + (rng() - 0.5) * 320, primaryCentroid[1] + (rng() - 0.5) * 200, 100, 70, primaryCentroid);
      doc.polygons.push({
        id: `gen-hills-${h}`,
        kind: 'hills',
        name: `Hügelkette ${h + 1}`,
        seed: seed + 280 + h * 13,
        points: buildBlob(hp[0], hp[1], 48 + rng() * 20, 28 + rng() * 14, seed + 280 + h * 13, 0.24, 14),
        props: { density: 0.75 },
      });
    }
  }

  // 7. Rivers flowing from mountains/center outward
  const settlementPts = [];
  if (parsed.hasRiver) {
    const rCount = Math.max(1, Math.round(1 + detail * 1.8));
    for (let rv = 0; rv < rCount; rv++) {
      const start = ridgeAnchor[rv]
        ? [ridgeAnchor[rv][0], ridgeAnchor[rv][1] + 10]
        : (lakeCenter && rv === 0 ? lakeCenter : randomPointInLand(landPolys, rng, primaryCentroid[0], primaryCentroid[1] - 40, 160, 120, primaryCentroid));
      const dirAngle = parsed.archetype === 'fjord'
        ? Math.PI * 0.5 + (rng() - 0.5) * 0.5
        : (rv % 2 === 0 ? Math.PI * 0.58 : Math.PI * 0.92) + (rng() - 0.5) * 0.45;
      const pts = [start];
      let x = start[0];
      let y = start[1];
      for (let s = 1; s <= 12; s++) {
        const meander = Math.sin(s * 0.95 + rv * 2.1) * 22;
        x += Math.cos(dirAngle) * 34 + Math.cos(dirAngle + Math.PI * 0.5) * meander * 0.5;
        y += Math.sin(dirAngle) * 34 + Math.sin(dirAngle + Math.PI * 0.5) * meander * 0.5;
        x = clamp(x, 60, 1140);
        y = clamp(y, 55, 665);
        pts.push([x, y]);
        if (!landPolys.some((lp) => pointInPolygon([x, y], lp.points)) && s >= 3) break;
      }
      if (pts.length >= 3) {
        doc.polylines.push({
          id: `gen-river-${rv}`,
          kind: 'river',
          name: `Strom ${rv + 1}`,
          seed: seed + 320 + rv * 23,
          points: smoothPolyline(pts, 1),
          props: { width: 1.3, mouthWidth: 4.8, taper: true },
        });
        settlementPts.push(pts[Math.floor(pts.length * 0.55)]);
      }
    }
  }

  // 8. Settlements, castles, ruins & roads
  const totalSettlements = 5 + Math.round(detail * 5);
  const placed = [];
  for (let i = 0; i < totalSettlements; i++) {
    const pos = settlementPts[i]
      ? [settlementPts[i][0] + (rng() - 0.5) * 18, settlementPts[i][1] + (rng() - 0.5) * 18]
      : randomPointInLand(landPolys, rng, primaryCentroid[0], primaryCentroid[1], 320, 210, primaryCentroid);
    // avoid crowding
    if (placed.some((p) => Math.hypot(p.x - pos[0], p.y - pos[1]) < 48)) continue;
    let kind = 'town';
    if (i === 0) kind = 'capital';
    else if (i === 1 && parsed.hasPorts) kind = 'port';
    else if (i === 2 && parsed.hasCastles) kind = 'castle';
    else if (i === 3 && parsed.hasRuins) kind = 'ruins';
    else if (i % 4 === 0) kind = 'city';
    else if (i % 3 === 0) kind = parsed.hasCastles ? 'tower' : 'village';
    else kind = 'village';

    const name = parsed.quotedNames[i + 1] || pickName(NAME_POOL.towns, rng, usedNames);
    const pt = {
      id: `gen-pt-${i}`,
      kind,
      name,
      x: Math.round(pos[0]),
      y: Math.round(pos[1]),
      seed: seed + 400 + i * 7,
      props: { size: kind === 'capital' ? 1.28 : kind === 'city' ? 1.08 : 0.94 },
    };
    placed.push(pt);
    doc.points.push(pt);
  }

  // Connect nearby settlements with dashed roads
  for (let i = 0; i < Math.min(placed.length - 1, 5); i++) {
    const a = placed[i];
    const b = placed[i + 1];
    if (Math.hypot(a.x - b.x, a.y - b.y) < 360) {
      const midX = (a.x + b.x) * 0.5 + (rng() - 0.5) * 32;
      const midY = (a.y + b.y) * 0.5 + (rng() - 0.5) * 28;
      doc.polylines.push({
        id: `gen-road-${i}`,
        kind: 'road',
        name: `Straße ${i + 1}`,
        seed: seed + 500 + i,
        points: smoothPolyline([[a.x, a.y], [midX, midY], [b.x, b.y]], 1),
        props: { width: 1.25, style: 'dashed' },
      });
    }
  }

  // 9. Ships & sea monster in open water
  const waterCandidates = [
    [160, 290], [260, 460], [180, 610], [450, 615], [960, 580], [240, 120],
  ];
  let shipsAdded = 0;
  for (const [wx, wy] of waterCandidates) {
    if (!landPolys.some((lp) => pointInPolygon([wx, wy], lp.points))) {
      doc.points.push({
        id: `gen-orn-${shipsAdded}`,
        kind: shipsAdded === 2 ? 'sea_monster' : 'ship',
        name: '',
        x: wx,
        y: wy,
        seed: seed + 600 + shipsAdded,
        props: { size: shipsAdded === 2 ? 1.15 : 1.05 },
      });
      shipsAdded++;
      if (shipsAdded >= 3) break;
    }
  }

  // 10. Curved sea & region labels
  doc.labels.push({
    id: 'gen-lbl-region',
    text: pickName(NAME_POOL.regions, rng, usedNames),
    role: 'region',
    x: primaryCentroid[0],
    y: primaryCentroid[1] - 12,
    fontSize: 17,
    tracking: 7,
    path: [
      [clamp(primaryCentroid[0] - 110, 120, 960), primaryCentroid[1]],
      [primaryCentroid[0], clamp(primaryCentroid[1] - 20, 80, 620)],
      [clamp(primaryCentroid[0] + 110, 240, 1080), primaryCentroid[1] + 8],
    ],
  });

  if (parsed.archetype !== 'valley') {
    const seaX = parsed.archetype === 'fjord' ? 600 : 185;
    const seaY = parsed.archetype === 'fjord' ? 608 : 365;
    doc.labels.push({
      id: 'gen-lbl-sea',
      text: pickName(NAME_POOL.seas, rng, usedNames),
      role: 'sea',
      x: seaX,
      y: seaY,
      fontSize: 20,
      tracking: 4,
      italic: true,
      path: [
        [clamp(seaX - 110, 56, 860), seaY + 12],
        [seaX, seaY - 12],
        [clamp(seaX + 110, 240, 1100), seaY + 14],
      ],
    });
  }

  doc.ornaments.cartouche = {
    visible: true,
    x: 186,
    y: parsed.archetype === 'fjord' ? 580 : 522,
    width: 222,
    height: 118,
    title,
    subtitle: parsed.archetype === 'archipelago' ? 'Archipel' : parsed.archetype === 'fjord' ? 'Nordküste' : 'Chronik',
  };
  doc.ornaments.compass = { visible: true, x: 1106, y: 94, radius: 42 };
  doc.ornaments.scaleBar = { visible: true, x: 1002, y: 662, unit: 'Meilen', maxValue: 200 };

  return normalizeMapDocument(doc);
}

function deriveTitle(parsed, rng) {
  const prefixes = ['Reich von', 'Lande von', 'Chronik von'];
  const bases = ['Eldora', 'Valenmark', 'Aurelia', 'Nordheim', 'Drachenfels', 'Silberküste', 'Thaloria', 'Sturmmark'];
  if (parsed.archetype === 'archipelago') return `${bases[Math.floor(rng() * bases.length)]}-Inseln`;
  if (parsed.archetype === 'fjord') return `Fjorde von ${bases[Math.floor(rng() * bases.length)]}`;
  if (parsed.hasSnow) return `Eisreich ${bases[Math.floor(rng() * bases.length)]}`;
  if (parsed.hasDesert) return `Sonnenmark ${bases[Math.floor(rng() * bases.length)]}`;
  return bases[Math.floor(rng() * bases.length)] || prefixes[0];
}
