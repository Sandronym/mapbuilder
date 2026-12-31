import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { createServer } from '../server/index.js';
import { exportMapToGeoJson } from '../shared/exporters/geojsonExporter.js';
import { exportMapToSvg } from '../shared/exporters/svgExporter.js';
import {
  HAUSMEISTER_GENERIC_REPLIES,
  buildHausmeisterZipBundle,
  formatHausmeisterNotesText,
  formatTroublesLogText,
  hausmeisterReplyFor,
} from '../shared/hausmeister/hausmeister.js';
import { generateMapFromPrompt, parseMapPrompt } from '../shared/generators/textToMap.js';
import { importGeoJsonToMapDocument, importOverpassToMapDocument } from '../shared/importers/geojsonImporter.js';
import { vectorizeImageData } from '../shared/importers/imageVectorizer.js';
import { analyzeStyleFromImageData } from '../shared/importers/styleAnalyzer.js';
import { importSvgToMapDocument } from '../shared/importers/svgImporter.js';
import { DEMO_PRESETS, getDemoMap } from '../shared/presets/demoMaps.js';
import { validateMapDocument } from '../shared/schema/mapDocument.js';
import { BUILTIN_STYLES, validateStyleSpec } from '../shared/schema/styleSpec.js';
import { APP_VERSION, APP_VERSION_CODE } from '../shared/version.js';
import { icon } from '../public/js/icons.js';

describe('Schema & Presets', () => {
  it('validates all 4 built-in demo maps', () => {
    assert.equal(DEMO_PRESETS.length, 4);
    for (const preset of DEMO_PRESETS) {
      const doc = preset.build();
      const res = validateMapDocument(doc);
      assert.equal(res.valid, true, `Preset ${preset.id} invalid: ${res.errors.join(', ')}`);
      assert.equal(doc.width, 1200);
      assert.equal(doc.height, 720);
    }
    const mid = getDemoMap('mittelland');
    assert.ok(mid.polygons.some((p) => p.kind === 'landmass'));
    assert.ok(mid.polygons.some((p) => p.kind === 'forest'));
    assert.ok(mid.polylines.some((l) => l.kind === 'mountain_ridge'));
    assert.ok(mid.polylines.some((l) => l.kind === 'river'));
    assert.ok(mid.points.length >= 15);
    assert.ok(mid.labels.length >= 6);
  });

  it('validates all 3 built-in StyleSpecs', () => {
    assert.equal(BUILTIN_STYLES.length, 3);
    for (const style of BUILTIN_STYLES) {
      const res = validateStyleSpec(style);
      assert.equal(res.valid, true, `Style ${style.id} invalid: ${res.errors.join(', ')}`);
      assert.ok(style.analysis && style.analysis.berge && style.analysis.waelder);
    }
  });
});

describe('Procedural Text-to-Map Generator', () => {
  it('parses German & English prompts semantically', () => {
    const pDe = parseMapPrompt('Ein vulkanisches Archipel mit Schnee im Norden, Wäldern und Burgen');
    assert.equal(pDe.archetype, 'archipelago');
    assert.equal(pDe.hasVolcano, true);
    assert.equal(pDe.hasSnow, true);
    assert.equal(pDe.snowDir, 'n');
    assert.equal(pDe.hasCastles, true);

    const pEn = parseMapPrompt('A northern fjord coast with forests, rivers, lakes and "Valheim"');
    assert.equal(pEn.archetype, 'fjord');
    assert.equal(pEn.hasForest, true);
    assert.equal(pEn.hasRiver, true);
    assert.equal(pEn.hasLake, true);
    assert.deepEqual(pEn.quotedNames, ['Valheim']);
  });

  it('generates deterministic valid MapDocuments', () => {
    const prompt = 'Ein Kontinent mit Gebirge im Norden, Wald im Osten, Fluss und Städten';
    const a = generateMapFromPrompt(prompt, { seed: 777, detail: 0.8 });
    const b = generateMapFromPrompt(prompt, { seed: 777, detail: 0.8 });
    assert.equal(validateMapDocument(a).valid, true);
    assert.equal(a.polygons.length, b.polygons.length);
    assert.equal(a.polylines.length, b.polylines.length);
    assert.equal(a.points.length, b.points.length);
    assert.ok(a.polylines.some((l) => l.kind === 'mountain_ridge'));
    assert.ok(a.polylines.some((l) => l.kind === 'river'));
    assert.ok(a.polygons.some((p) => p.kind === 'forest'));
  });
});

describe('Importers (SVG, GeoJSON, Overpass, Image Vectorizer, Style Analyzer)', () => {
  it('imports SVG shapes and text into MapDocument', () => {
    const svg = `<svg viewBox="0 0 600 400">
      <path id="island" fill="#c9a66b" d="M 100 100 L 400 100 L 420 300 L 120 320 Z"/>
      <polygon id="forest_north" fill="#2e7d32" points="160,140 240,140 240,220 160,220"/>
      <path id="river_main" stroke="#1e88e5" fill="none" d="M 200 110 C 220 160, 260 220, 290 290"/>
      <circle cx="300" cy="200" r="3" fill="#000"/>
      <text x="260" y="180">Nordmark</text>
    </svg>`;
    const doc = importSvgToMapDocument(svg, { title: 'Test SVG' });
    assert.equal(validateMapDocument(doc).valid, true);
    assert.ok(doc.polygons.some((p) => p.kind === 'landmass'));
    assert.ok(doc.polygons.some((p) => p.kind === 'forest'));
    assert.ok(doc.polylines.some((l) => l.kind === 'river'));
    assert.equal(doc.points.length, 1);
    assert.equal(doc.labels[0].text, 'Nordmark');
  });

  it('applies SVG group/child transforms, decodes entities, and skips defs', () => {
    const svg = `<svg viewBox="0 0 100 100">
      <defs>
        <rect id="ocean" x="0" y="0" width="100" height="100" fill="#1e88e5"/>
        <text x="10" y="10">Versteckt</text>
      </defs>
      <g transform="translate(10, 20) scale(2)">
        <rect id="forest_zone" x="5" y="5" width="10" height="10" fill="#2e7d32"/>
        <text x="10" y="15">A &amp; B &#x2192; C</text>
      </g>
    </svg>`;
    const doc = importSvgToMapDocument(svg);
    assert.equal(validateMapDocument(doc).valid, true);
    // scale = min((1200 - 84) / 100, (720 - 84) / 100) = 6.36
    const scale = 6.36;
    const offX = (1200 - 100 * scale) / 2;
    const offY = (720 - 100 * scale) / 2;
    const expected = (lx, ly) => [offX + lx * scale, offY + ly * scale];
    assert.equal(doc.polygons.length, 1, 'rect inside defs must be skipped');
    const poly = doc.polygons[0];
    assert.equal(poly.id, 'forest_zone');
    assert.equal(poly.kind, 'forest');
    const [ex, ey] = expected(20, 30);
    assert.ok(Math.abs(poly.points[0][0] - ex) < 0.05);
    assert.ok(Math.abs(poly.points[0][1] - ey) < 0.05);
    assert.equal(doc.labels.length, 1);
    assert.equal(doc.labels[0].text, 'A & B → C');
    const [tx, ty] = expected(30, 50);
    assert.ok(Math.abs(doc.labels[0].x - tx) < 0.05);
    assert.ok(Math.abs(doc.labels[0].y - ty) < 0.05);
  });

  it('supports matrix transforms and nested groups in SVG import', () => {
    const svg = `<svg viewBox="0 0 200 100">
      <g transform="matrix(1 0 0 1 20 10)">
        <g transform="rotate(0) translate(10, 5)">
          <polygon id="landmass_main" points="0,0 20,0 20,10 0,10" fill="#c9a66b"/>
        </g>
      </g>
    </svg>`;
    const doc = importSvgToMapDocument(svg);
    assert.equal(doc.polygons.length, 1);
    const scale = Math.min((1200 - 84) / 200, (720 - 84) / 100);
    const offX = (1200 - 200 * scale) / 2;
    const offY = (720 - 100 * scale) / 2;
    const [ex, ey] = [offX + 30 * scale, offY + 15 * scale];
    assert.ok(Math.abs(doc.polygons[0].points[0][0] - ex) < 0.05);
    assert.ok(Math.abs(doc.polygons[0].points[0][1] - ey) < 0.05);
  });

  it('imports GeoJSON FeatureCollection & Overpass JSON', () => {
    const gj = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { kind: 'landmass', name: 'Eiland' }, geometry: { type: 'Polygon', coordinates: [[[10, 46], [11, 46], [11, 47], [10, 47], [10, 46]]] } },
        { type: 'Feature', properties: { waterway: 'river', name: 'Inn' }, geometry: { type: 'LineString', coordinates: [[10.2, 46.2], [10.6, 46.5], [10.9, 46.8]] } },
        { type: 'Feature', properties: { place: 'city', name: 'Innsbruck' }, geometry: { type: 'Point', coordinates: [10.5, 46.6] } },
      ],
    };
    const doc = importGeoJsonToMapDocument(gj);
    assert.equal(validateMapDocument(doc).valid, true);
    assert.equal(doc.polygons.length, 1);
    assert.equal(doc.polylines[0].kind, 'river');
    assert.equal(doc.points[0].kind, 'city');

    const overpass = {
      elements: [
        { type: 'node', id: 1, lat: 46.5, lon: 10.5, tags: { natural: 'peak', name: 'Gipfel' } },
        { type: 'way', id: 2, geometry: [{ lat: 46.4, lon: 10.3 }, { lat: 46.6, lon: 10.7 }], tags: { waterway: 'river', name: 'Bach' } },
      ],
    };
    const opDoc = importOverpassToMapDocument(overpass);
    assert.equal(validateMapDocument(opDoc).valid, true);
    assert.ok(opDoc.points.some((p) => p.kind === 'peak'));
    assert.ok(opDoc.polylines.some((l) => l.kind === 'river'));
  });

  it('vectorizes synthetic RGBA map image and analyzes style palette', () => {
    const w = 120;
    const h = 80;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        // Ocean blue border
        let r = 60, g = 120, b = 190;
        // Tan island center
        if (x > 22 && x < 98 && y > 14 && y < 66) {
          r = 215; g = 192; b = 140;
        }
        // Green forest block
        if (x > 55 && x < 84 && y > 24 && y < 52) {
          r = 65; g = 128; b = 60;
        }
        // Dark mountain ridge strip
        if (x > 30 && x < 48 && y > 20 && y < 56) {
          r = 45; g = 34; b = 26;
        }
        rgba[i] = r;
        rgba[i + 1] = g;
        rgba[i + 2] = b;
        rgba[i + 3] = 255;
      }
    }
    const vec = vectorizeImageData(rgba, w, h, { mode: 'color_key', title: 'SynthMap' });
    assert.equal(validateMapDocument(vec.document).valid, true);
    assert.ok(vec.document.polygons.some((p) => p.kind === 'landmass'));
    assert.ok(vec.document.polygons.some((p) => p.kind === 'forest'));
    assert.ok(vec.stats.landRatio > 30 && vec.stats.landRatio < 85);

    const styleRes = analyzeStyleFromImageData(rgba, w, h, { name: 'synth-ref.jpg' });
    assert.equal(validateStyleSpec(styleRes.style).valid, true);
    assert.ok(styleRes.style.analysis.berge);
    assert.ok(styleRes.metrics.blueRatio > 0.2);
  });
});

describe('Exporters (SVG & GeoJSON)', () => {
  it('exports standalone layered SVG and valid GeoJSON', () => {
    const doc = getDemoMap('mittelland');
    const svg = exportMapToSvg(doc, BUILTIN_STYLES[0]);
    assert.ok(svg.startsWith('<?xml'));
    assert.ok(svg.includes('<svg xmlns="http://www.w3.org/2000/svg"'));
    for (const layer of ['layer-ocean', 'layer-ripples', 'layer-landmasses', 'layer-biomes', 'layer-lakes', 'layer-rivers', 'layer-roads', 'layer-hills', 'layer-forests', 'layer-mountains', 'layer-settlements', 'layer-labels', 'layer-ornaments']) {
      assert.ok(svg.includes(`id="${layer}"`), `SVG missing ${layer}`);
    }
    assert.ok(svg.includes('transform="translate(') && svg.includes('rotate('));
    assert.ok(svg.includes('id="frameClip"'));
    assert.ok(svg.includes('id="softBiome"'));

    const gj = exportMapToGeoJson(doc);
    assert.equal(gj.type, 'FeatureCollection');
    assert.ok(gj.features.length >= doc.polygons.length + doc.polylines.length + doc.points.length);
    assert.equal(gj.properties.coordinateSpace, 'pixel');
    assert.equal(gj.properties.yAxis, 'up');
  });

  it('round-trips pixel-space GeoJSON exports 1:1', () => {
    const doc = getDemoMap('mittelland');
    doc.title = 'Pixel Roundtrip';
    const gj = exportMapToGeoJson(doc);
    const back = importGeoJsonToMapDocument(gj);
    assert.equal(validateMapDocument(back).valid, true);
    assert.equal(back.title, 'Pixel Roundtrip');
    assert.equal(back.width, doc.width);
    assert.equal(back.height, doc.height);
    assert.equal(back.polygons.length, doc.polygons.length);
    assert.equal(back.polylines.length, doc.polylines.length);
    assert.equal(back.points.length, doc.points.length);
    for (let i = 0; i < doc.points.length; i++) {
      assert.equal(back.points[i].kind, doc.points[i].kind);
      assert.equal(back.points[i].name, doc.points[i].name);
      assert.ok(Math.abs(back.points[i].x - doc.points[i].x) < 0.01);
      assert.ok(Math.abs(back.points[i].y - doc.points[i].y) < 0.01);
    }
    // Every returned polygon vertex must match an original pixel-space vertex
    // (simplification may drop intermediate points, but no lon/lat collapse).
    for (let i = 0; i < doc.polygons.length; i++) {
      const orig = doc.polygons[i].points;
      const backPts = back.polygons[i].points;
      assert.ok(backPts.length >= 3);
      for (const [bx, by] of backPts) {
        const matched = orig.some(([ox, oy]) => Math.abs(ox - bx) < 0.01 && Math.abs(oy - by) < 0.01);
        assert.ok(matched, `Round-tripped polygon ${i} vertex (${bx}, ${by}) does not match any source vertex`);
      }
    }
  });

  it('normalizes GeoJSON with explicit pixel metadata and missing feature name', () => {
    const gj = {
      type: 'FeatureCollection',
      properties: { width: 600, height: 360, coordinateSpace: 'pixel', yAxis: 'down' },
      features: [
        { type: 'Feature', properties: { kind: 'city' }, geometry: { type: 'Point', coordinates: [300, 180] } },
      ],
    };
    const doc = importGeoJsonToMapDocument(gj);
    assert.equal(doc.points.length, 1);
    assert.ok(Math.abs(doc.points[0].x - 600) < 0.01);
    assert.ok(Math.abs(doc.points[0].y - 360) < 0.01);
    assert.equal(validateMapDocument(doc).valid, true);
  });
});

describe('HTTP Server & REST API', () => {
  let server;
  let baseUrl;
  let createdProjectId = null;
  let createdStyleId = null;

  before(async () => {
    server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (createdProjectId) await fetch(`${baseUrl}/api/projects/${createdProjectId}`, { method: 'DELETE' });
    if (createdStyleId) await fetch(`${baseUrl}/api/styles/${createdStyleId}`, { method: 'DELETE' });
    await new Promise((resolve) => server.close(resolve));
  });

  it('serves health, index.html, shared modules, and blocks traversal', async () => {
    const h = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(h.ok, true);
    assert.equal(h.version, APP_VERSION);

    const html = await fetch(`${baseUrl}/`).then((r) => r.text());
    assert.ok(html.includes('MapBuilder'));

    const mod = await fetch(`${baseUrl}/shared/schema/mapDocument.js`);
    assert.equal(mod.status, 200);

    const trav = await fetch(`${baseUrl}/shared/..%2fserver/storage.js`);
    assert.ok(trav.status === 403 || trav.status === 404);
  });

  it('supports projects CRUD and custom styles CRUD', async () => {
    const doc = getDemoMap('archipelago');
    doc.id = 'test-integration-proj';
    const saveRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ document: doc }),
    });
    assert.equal(saveRes.status, 201);
    const saved = await saveRes.json();
    createdProjectId = saved.project.id;

    const loaded = await fetch(`${baseUrl}/api/projects/${createdProjectId}`).then((r) => r.json());
    assert.equal(loaded.project.title, doc.title);

    const stRes = await fetch(`${baseUrl}/api/styles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ style: { ...BUILTIN_STYLES[0], id: 'test-custom-style', name: 'Test Stil', builtin: false } }),
    });
    assert.equal(stRes.status, 201);
    createdStyleId = 'test-custom-style';
    const listRes = await fetch(`${baseUrl}/api/styles`).then((r) => r.json());
    assert.ok(listRes.styles.some((s) => s.id === 'test-custom-style'));
  });

  it('masks API keys in GET /api/config and validates bad JSON', async () => {
    const cfg = await fetch(`${baseUrl}/api/config`).then((r) => r.json());
    assert.equal('apiKey' in cfg, false, 'GET /api/config must NEVER expose raw apiKey');
    assert.equal(typeof cfg.configured, 'boolean');

    const bad = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(bad.status, 400);
  });

  it('extracts OSM bbox (live or graceful deterministic fallback)', async () => {
    const res = await fetch(`${baseUrl}/api/osm/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ south: 46.5, west: 11.0, north: 47.0, east: 11.8, title: 'Test Alpen' }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(validateMapDocument(data.document).valid, true);
    assert.ok(['overpass', 'fallback'].includes(data.source));
    assert.ok(data.notice && data.notice.length > 5);
  });

  it('supports Hausmeister notes, troubles, replies, and valid ZIP bundle generation', async () => {
    assert.equal(HAUSMEISTER_GENERIC_REPLIES.length, 12);
    assert.notEqual(hausmeisterReplyFor(1), hausmeisterReplyFor(2));

    const addRes = await fetch(`${baseUrl}/api/hausmeister/entries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        screen: 'Stile & Labor · Tolkien Pergament',
        text: 'Gebirgsschatten sieht super aus, bitte noch etwas dichter',
        attachments: [{ name: 'test.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }],
      }),
    });
    assert.equal(addRes.status, 201);
    const added = await addRes.json();
    const entryId = added.entry.id;

    const editRes = await fetch(`${baseUrl}/api/hausmeister/entries/${entryId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Bearbeitete Hausmeister-Notiz' }),
    });
    assert.equal(editRes.status, 200);

    const troubleRes = await fetch(`${baseUrl}/api/hausmeister/troubles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'Eingabe · Bild', category: 'IMPORT_ERROR', userMessage: 'test.jpg', reason: 'Test-Trouble' }),
    });
    assert.equal(troubleRes.status, 201);

    const stateRes = await fetch(`${baseUrl}/api/hausmeister`).then((r) => r.json());
    assert.ok(stateRes.entries.some((e) => e.id === entryId));
    assert.ok(stateRes.troubles.length >= 1);

    const notesTxt = formatHausmeisterNotesText(stateRes.entries);
    assert.ok(notesTxt.includes('MapBuilder – Hausmeister-Notizen'));
    assert.ok(notesTxt.includes('screenshots/notiz_'));
    const troublesTxt = formatTroublesLogText(stateRes.troubles);
    assert.ok(troublesTxt.includes('IMPORT_ERROR'));

    const zipBytes = buildHausmeisterZipBundle(stateRes.entries, stateRes.troubles);
    assert.equal(zipBytes[0], 0x50); // 'P'
    assert.equal(zipBytes[1], 0x4b); // 'K'
    assert.ok(zipBytes.length > 120);

    // Cleanup test entries cleanly
    await fetch(`${baseUrl}/api/hausmeister/clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clearNotes: true, clearScreenshots: true, clearTroubles: true }),
    });
  });
});

describe('Frontend Syntax & Static DOM Integrity', () => {
  const walkJs = (dir) => {
    const out = [];
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...walkJs(full));
      else if (ent.name.endsWith('.js')) out.push(full);
    }
    return out;
  };

  it('passes node --check syntax check on all JS modules', () => {
    const files = [...walkJs('shared'), ...walkJs('server'), ...walkJs('public/js')];
    assert.ok(files.length >= 18);
    for (const file of files) {
      execFileSync(process.execPath, ['--check', file]);
    }
  });

  it('matches every getElementById / querySelector #id reference against HTML/JS templates', () => {
    const sources = [
      fs.readFileSync('public/index.html', 'utf8'),
      fs.readFileSync('public/js/components/panels.js', 'utf8'),
      fs.readFileSync('public/js/modals/settingsModal.js', 'utf8'),
      fs.readFileSync('public/js/modals/hausmeisterModal.js', 'utf8'),
      fs.readFileSync('public/js/components/worldMapPicker.js', 'utf8'),
    ].join('\n');
    const declaredIds = new Set([...sources.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    const jsFiles = ['public/js/app.js', 'public/js/canvas/mapStage.js', 'public/js/modals/settingsModal.js', 'public/js/modals/hausmeisterModal.js'];
    const missing = [];
    for (const f of jsFiles) {
      const text = fs.readFileSync(f, 'utf8');
      for (const m of text.matchAll(/(?:getElementById\(['"]([^'"]+)['"]\)|querySelector\(['"]#([^'"]+)['"]\))/g)) {
        const id = m[1] || m[2];
        if (!declaredIds.has(id)) missing.push(`${f}: #${id}`);
      }
    }
    assert.deepEqual(missing, [], `Unmatched DOM IDs: ${missing.join(', ')}`);
  });

  it('keeps version in sync across package.json, shared/version.js and AndroidManifest.xml', () => {
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    assert.equal(pkg.version, APP_VERSION);
    const manifest = fs.readFileSync('android/AndroidManifest.xml', 'utf8');
    assert.ok(manifest.includes(`android:versionName="${APP_VERSION}"`));
    assert.ok(manifest.includes(`android:versionCode="${APP_VERSION_CODE}"`));
    assert.ok(manifest.includes('android:allowBackup="false"'));
    assert.ok(manifest.includes('android:enableOnBackInvokedCallback="true"'));
    const indexHtml = fs.readFileSync('public/index.html', 'utf8');
    assert.ok(indexHtml.includes('/css/fonts.css'));
  });

  it('ships all declared offline fonts and icon assets', () => {
    const css = fs.readFileSync('public/css/fonts.css', 'utf8');
    const urls = [...css.matchAll(/url\(['"]?([^'")]+)['"]?\)/g)].map((m) => m[1]);
    assert.ok(urls.length >= 7, `Expected >= 7 @font-face files, got ${urls.length}`);
    for (const rel of urls) {
      const file = path.resolve('public/css', rel);
      assert.ok(fs.existsSync(file), `Missing font: ${rel}`);
      const bytes = fs.readFileSync(file);
      assert.ok(bytes.length > 1000, `Font too small: ${rel}`);
      assert.equal(bytes.subarray(0, 4).toString('latin1'), 'wOF2', `Not a WOFF2 file: ${rel}`);
    }
    for (const svgFile of ['assets/icon.svg', 'public/assets/icon.svg']) {
      const svg = fs.readFileSync(svgFile, 'utf8');
      assert.ok(svg.includes('<svg') && svg.includes('viewBox="0 0 64 64"'));
    }
    // Every icon name referenced in the UI must exist in the icon set.
    const iconsSrc = fs.readFileSync('public/js/icons.js', 'utf8');
    const defined = new Set([...iconsSrc.matchAll(/^\s{2}(?:'([a-z-]+)'|([a-z]+)):\s*'/gm)].map((m) => m[1] || m[2]));
    const used = new Set();
    for (const file of [...walkJs('public/js')]) {
      const text = fs.readFileSync(file, 'utf8');
      for (const m of text.matchAll(/\bicon\('([a-z-]+)'/g)) used.add(m[1]);
    }
    assert.ok(used.size >= 10);
    for (const name of used) {
      assert.ok(defined.has(name), `Icon "${name}" is used but not defined in icons.js`);
      assert.ok(icon(name).includes('<svg'), `icon('${name}') did not render svg`);
    }
  });
});
