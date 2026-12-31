/**
 * StyleSpec v1 — declarative cartographic rendering styles.
 * Allows built-in styles, live user tweaking, and AI/local learned styles.
 */

export const BUILTIN_STYLES = [
  {
    id: 'tolkien-parchment',
    name: 'Mittelerde Pergament & Tusche',
    shortName: 'Tolkien Pergament',
    builtin: true,
    description:
      'Handgezeichnetes Fantasy-Pergament mit dunkler Sepia-Tusche, harten Licht-Schatten-Gebirgen, dichten Laub- und Nadelwald-Clustern, konzentrischen Küstenwellen und barockem Doppelrahmen.',
    referenceNote: 'Abgeleitet vom Referenzdesign 1000164897.jpg (Mittelerde-Tuschekarte).',
    palette: {
      oceanBase: '#d8c59d',
      oceanDeep: '#c2a778',
      oceanVignette: '#9e7c4d',
      landBase: '#e4d4ae',
      landInnerShade: '#ceb382',
      ink: '#21160d',
      inkSoft: '#4c3823',
      inkMuted: '#6f5538',
      river: '#322316',
      riverFill: '#cdb88b',
      lakeFill: '#cbb487',
      forestWash: '#b59f6a',
      forestDarkWash: '#9c8653',
      forestCanopy: '#dfd0a9',
      forestShadow: '#3f2e1b',
      mountainLight: '#e9dbb8',
      mountainShadow: '#23160c',
      mountainMid: '#684f32',
      snow: '#f4eee0',
      desert: '#dec48a',
      wasteland: '#9e845d',
      grassland: '#d2c897',
      marsh: '#aba075',
      road: '#5c3c22',
      border: '#7e3622',
      seaRoute: '#5b4b38',
      halo: 'rgba(232, 217, 181, 0.78)',
      cartoucheFill: '#e1cf9f',
      cartoucheAccent: '#8e6d41',
      gridLine: 'rgba(76, 56, 35, 0.14)',
    },
    texture: {
      type: 'parchment',
      grain: 0.42,
      mottling: 0.38,
      foxing: 0.28,
      vignette: 0.46,
      creases: 0.12,
      paperFibers: 0.3,
    },
    coastline: {
      width: 1.85,
      jitter: 1.0,
      rippleCount: 5,
      rippleSpacing: 5.8,
      rippleOpacity: 0.58,
      rippleWidth: 0.85,
      innerShadeWidth: 16,
    },
    mountains: {
      style: 'chiaroscuro', // 'chiaroscuro' | 'watercolor' | 'blueprint'
      scale: 1.08,
      shadowIntensity: 0.92,
      hatchDensity: 1.0,
      ridgeJitter: 1.15,
      snowCapThreshold: 0.84,
      drawFoothills: true,
    },
    forests: {
      style: 'clumped_ink', // 'clumped_ink' | 'watercolor_cloud' | 'blueprint_symbol'
      density: 1.0,
      canopyScale: 1.0,
      showTrunks: true,
      hatchShadow: true,
    },
    rivers: {
      colorMode: 'ink', // 'ink' | 'water' | 'blueprint'
      doubleBank: true,
      taperStrength: 1.0,
    },
    typography: {
      displayFont: '"Uncial Antiqua", "Cinzel Decorative", "URW Bookman", "P052", Georgia, serif',
      regionFont: '"IM Fell English", "Cinzel", "P052", "DejaVu Serif", Georgia, serif',
      labelFont: '"IM Fell English", "P052", "DejaVu Serif", Georgia, serif',
      seaItalic: true,
      regionTracking: 3.4,
      seaTracking: 4.5,
      haloWidth: 3.6,
    },
    ornaments: {
      borderStyle: 'ornate_double', // 'ornate_double' | 'classic_atlas' | 'blueprint_grid' | 'minimal'
      borderMargin: 16,
      cornerFlourishes: true,
      cartoucheStyle: 'shield_ribbon', // 'shield_ribbon' | 'rect_atlas' | 'tech_box'
      compassStyle: 'star_16',
      showShips: true,
      showMonsters: true,
    },
    analysis: {
      berge: 'Asymmetrische 2.5D-Seitenansicht: helle linke Hangseite mit feinen Geröllstrichen, dunkle rechte Seite mit massiver Tuschekeil-Schattierung und gefächerten Schraffuren, tiefensortiert von Nord nach Süd.',
      fluesse: 'Verjüngende, leicht geschwungene Sepia-Tuschelinien; bei breiten Unterläufen als Doppelufer mit hellem Pergamentkern und deltaförmiger Mündung.',
      waelder: 'Dicht überlappende, gebauschte Baumkronen-Cluster über gedämpfter Oliv-Ocker-Lasur; untere Randreihe mit kurzen senkrechten Stämmen und Halbmond-Schattierung.',
      meere: 'Gealterte Pergament-Fläche mit 4–5 eng gestaffelten, konzentrischen Küstenwellen (destination-out maskiert), dazu stilisierte Segelschiffe und Seeschlangen.',
      seen: 'Leicht abgedunkelte Binnenfläche mit feiner Uferkontur und 2–3 inneren konzentrischen Wellenringen.',
      staedte: 'Kompakte mittelalterliche Silhouetten (Zitadellen, Türme, Mauerkreise) mit feinen Tusche-Punkthalo-Beschriftungen.',
      burgen: 'Zinnenbewehrte Bergfriede und hohe Wachtürme als punktgenaue Landmarken.',
      vegetation: 'Abgerundete Hügelkuppen mit feiner rechtsseitiger Schraffur, Schilfbüschel in Sümpfen und sanfte Grastupfer in Ebenen.',
      schnee: 'Elfenbeinfarbene Gletscherflächen mit dezenten Konturstrichen und hell ausgesparten Bergspitzen.',
      typografie: 'Mittelalterlich anmutende Unzial-/Serifenschriften mit breiter Laufweite, gebogenen Regions- und Meeresnamen und weichem Pergament-Halo.',
      rahmen: 'Doppelter Tuscherahmen mit abgesetzter Innenlinie, vier symmetrischen barocken Eck-Schnörkeln, Wappen-Kartusche und 16-strahliger Kompassrose.',
    },
  },
  {
    id: 'watercolor-atlas',
    name: 'Aquarell-Atlas',
    shortName: 'Aquarell-Atlas',
    builtin: true,
    description:
      'Sanfte, handgemalte Kartographie mit blau-türkisen Wasserzonen, moosgrünen Aquarellwäldern, zarten Alpenkuppen und klassischem Buchatlas-Rahmen.',
    referenceNote: 'Inspiriert von klassischen europäischen Reise- und Naturatlanten.',
    palette: {
      oceanBase: '#c7dce0',
      oceanDeep: '#98bcc4',
      oceanVignette: '#7498a3',
      landBase: '#f1ead7',
      landInnerShade: '#dccca8',
      ink: '#2d3336',
      inkSoft: '#4f585c',
      inkMuted: '#6d7578',
      river: '#498299',
      riverFill: '#7ab0c4',
      lakeFill: '#8bbec9',
      forestWash: '#9bb88c',
      forestDarkWash: '#78966b',
      forestCanopy: '#b4cea3',
      forestShadow: '#496340',
      mountainLight: '#ede7da',
      mountainShadow: '#8d969c',
      mountainMid: '#adb4b8',
      snow: '#fafbfd',
      desert: '#e8d09e',
      wasteland: '#b3a396',
      grassland: '#c9dcb4',
      marsh: '#9eb8a8',
      road: '#a06c45',
      border: '#9e4747',
      seaRoute: '#426e80',
      halo: 'rgba(241, 234, 215, 0.85)',
      cartoucheFill: '#f5efe0',
      cartoucheAccent: '#5f7d87',
      gridLine: 'rgba(73, 130, 153, 0.16)',
    },
    texture: {
      type: 'watercolor',
      grain: 0.24,
      mottling: 0.45,
      foxing: 0.08,
      vignette: 0.24,
      creases: 0.04,
      paperFibers: 0.22,
    },
    coastline: {
      width: 1.45,
      jitter: 0.7,
      rippleCount: 4,
      rippleSpacing: 7.2,
      rippleOpacity: 0.44,
      rippleWidth: 0.9,
      innerShadeWidth: 18,
    },
    mountains: {
      style: 'watercolor',
      scale: 1.0,
      shadowIntensity: 0.65,
      hatchDensity: 0.55,
      ridgeJitter: 0.85,
      snowCapThreshold: 0.72,
      drawFoothills: true,
    },
    forests: {
      style: 'watercolor_cloud',
      density: 0.92,
      canopyScale: 1.08,
      showTrunks: false,
      hatchShadow: false,
    },
    rivers: {
      colorMode: 'water',
      doubleBank: true,
      taperStrength: 1.1,
    },
    typography: {
      displayFont: '"Cinzel", "P052", "URW Bookman", Georgia, serif',
      regionFont: '"Cinzel", "P052", Georgia, serif',
      labelFont: '"IM Fell English", "P052", Georgia, serif',
      seaItalic: true,
      regionTracking: 3.0,
      seaTracking: 4.0,
      haloWidth: 3.8,
    },
    ornaments: {
      borderStyle: 'classic_atlas',
      borderMargin: 16,
      cornerFlourishes: false,
      cartoucheStyle: 'rect_atlas',
      compassStyle: 'star_16',
      showShips: true,
      showMonsters: false,
    },
    analysis: {
      berge: 'Sanfte Aquarell-Hänge mit blaugrauen Schattenflächen und klaren weißen Schneekappen.',
      fluesse: 'Weich auslaufende blau-türkise Gewässerbänder mit dezenter Uferbetonung.',
      waelder: 'Lasierende moosgrüne Aquarell-Wolken mit dezent angedeuteter Kontur.',
      meere: 'Weiche Meeresverläufe von Küsten-Türkis zu tieferem Graublau.',
      seen: 'Klares Wasserblau mit hellem Uferband.',
      staedte: 'Feine klassische Atlas-Ringe und dezente Stadt-Signaturen.',
      burgen: 'Schlanke Türme und Kastellsymbole in Anthrazit-Sepia.',
      vegetation: 'Warme Wiesen-, Sumpf- und Wüstenlasuren.',
      schnee: 'Klares Alpinweiß mit zarten blaugrauen Kanten.',
      typografie: 'Klassische Buchatlas-Antiqua mit kursiven Gewässernamen.',
      rahmen: 'Präziser Doppellinien-Atlasrahmen mit Koordinaten-Markierungen.',
    },
  },
  {
    id: 'cartographic-blueprint',
    name: 'Blaupause & Vermessung',
    shortName: 'Blaupause',
    builtin: true,
    description:
      'Technische Zyanotypie-Vermessungskarte auf tiefem Preußischblau mit präzisen weißen und cyanfarbenen Konturen, Koordinatenraster und geometrischen Höhenzügen.',
    referenceNote: 'Stil für Architektur-, Tabletop-Planungs- und technische Vermessungskarten.',
    palette: {
      oceanBase: '#112238',
      oceanDeep: '#0a1626',
      oceanVignette: '#070f1b',
      landBase: '#1a3352',
      landInnerShade: '#234369',
      ink: '#e7f2ff',
      inkSoft: '#9fd0ff',
      inkMuted: '#6fa4d4',
      river: '#67d4ff',
      riverFill: '#132842',
      lakeFill: '#0e1f36',
      forestWash: '#1f4259',
      forestDarkWash: '#163145',
      forestCanopy: '#234e66',
      forestShadow: '#8ed6ff',
      mountainLight: '#284a70',
      mountainShadow: '#0d1d30',
      mountainMid: '#6baee0',
      snow: '#d6eeff',
      desert: '#2a4254',
      wasteland: '#172638',
      grassland: '#1e3e59',
      marsh: '#183c4c',
      road: '#ffd580',
      border: '#ff8a80',
      seaRoute: '#67d4ff',
      halo: 'rgba(17, 34, 56, 0.88)',
      cartoucheFill: '#102033',
      cartoucheAccent: '#67d4ff',
      gridLine: 'rgba(135, 200, 255, 0.16)',
    },
    texture: {
      type: 'blueprint',
      grain: 0.12,
      mottling: 0.16,
      foxing: 0.0,
      vignette: 0.34,
      creases: 0.08,
      paperFibers: 0.08,
    },
    coastline: {
      width: 1.6,
      jitter: 0.3,
      rippleCount: 4,
      rippleSpacing: 6.5,
      rippleOpacity: 0.38,
      rippleWidth: 0.75,
      innerShadeWidth: 12,
    },
    mountains: {
      style: 'blueprint',
      scale: 0.96,
      shadowIntensity: 0.8,
      hatchDensity: 0.75,
      ridgeJitter: 0.25,
      snowCapThreshold: 0.82,
      drawFoothills: true,
    },
    forests: {
      style: 'blueprint_symbol',
      density: 0.85,
      canopyScale: 0.95,
      showTrunks: false,
      hatchShadow: false,
    },
    rivers: {
      colorMode: 'blueprint',
      doubleBank: false,
      taperStrength: 0.9,
    },
    typography: {
      displayFont: '"JetBrains Mono", "DejaVu Sans Mono", ui-monospace, monospace',
      regionFont: '"JetBrains Mono", "DejaVu Sans Mono", ui-monospace, monospace',
      labelFont: '"Inter", "DejaVu Sans", system-ui, sans-serif',
      seaItalic: true,
      regionTracking: 3.0,
      seaTracking: 4.2,
      haloWidth: 3.2,
    },
    ornaments: {
      borderStyle: 'blueprint_grid',
      borderMargin: 16,
      cornerFlourishes: false,
      cartoucheStyle: 'tech_box',
      compassStyle: 'star_16',
      showShips: false,
      showMonsters: false,
    },
    analysis: {
      berge: 'Geometrische Drahtgitter-Gipfel mit sauberer Kammachse und technischer Schraffur.',
      fluesse: 'Klare cyanfarbene Vektorlinien mit abgestufter Strichstärke.',
      waelder: 'Einheitliche technische Baum-Symbole in gleichmäßigem Raster.',
      meere: 'Tiefes Preußischblau mit Maßraster und gestaffelten Isobathen-Ringen.',
      seen: 'Abgedunkelte Becken mit scharfer cyanfarbener Uferlinie.',
      staedte: 'Präzise Vermessungspunkte, Doppelkreise und Beschriftungslinien.',
      burgen: 'Geometrische Festungs-Grundrisssymbole.',
      vegetation: 'Dezente Flächenmuster mit technischem Raster.',
      schnee: 'Hellblaue Höhenzonen mit feiner Linienbegrenzung.',
      typografie: 'Monospace-Technikschrift in Großbuchstaben mit großzügigem Tracking.',
      rahmen: 'Vermessungsrahmen mit Teilstrichen, Planquadraten und Infobox.',
    },
  },
];

export function deepMerge(base, override) {
  if (!override || typeof override !== 'object') return structuredClone(base);
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(override)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object') {
      out[k] = deepMerge(out[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

export function validateStyleSpec(spec) {
  const errors = [];
  if (!spec || typeof spec !== 'object') {
    return { valid: false, errors: ['StyleSpec muss ein Objekt sein.'] };
  }
  if (!spec.id || typeof spec.id !== 'string') errors.push('StyleSpec benötigt eine gültige id.');
  if (!spec.name || typeof spec.name !== 'string') errors.push('StyleSpec benötigt einen Namen.');
  if (!spec.palette || typeof spec.palette !== 'object') errors.push('StyleSpec benötigt eine palette.');
  const requiredPaletteKeys = ['oceanBase', 'landBase', 'ink', 'river', 'forestWash', 'mountainShadow'];
  for (const key of requiredPaletteKeys) {
    if (!spec.palette?.[key]) errors.push(`palette.${key} fehlt.`);
  }
  return { valid: errors.length === 0, errors };
}

export function normalizeStyleSpec(raw, fallbackId = 'tolkien-parchment') {
  const base = BUILTIN_STYLES.find((s) => s.id === fallbackId) || BUILTIN_STYLES[0];
  const merged = deepMerge(base, raw || {});
  merged.builtin = Boolean(raw?.builtin);
  if (!merged.id) merged.id = `style-${Date.now().toString(36)}`;
  if (!merged.shortName) merged.shortName = (merged.name || 'Eigener Stil').slice(0, 22);
  return merged;
}

export function getBuiltinStyle(id) {
  return BUILTIN_STYLES.find((s) => s.id === id) || BUILTIN_STYLES[0];
}
