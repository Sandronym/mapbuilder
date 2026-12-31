/**
 * Renders the 5 Left-Panel Phase Views (Eingabe, Bearbeiten, Stile & Labor, Filter, Export)
 * and the Right Contextual Inspector (Ansicht, Ebenen + Objekt-Inspektor).
 */

import { DEMO_PRESETS } from '/shared/presets/demoMaps.js';
import { FILTER_PRESETS } from '/shared/renderer/filterEngine.js';
import { renderMapToCanvas } from '/shared/renderer/mapRenderer.js';
import { ELEMENT_CATALOG, LAYER_GROUPS } from '/shared/schema/mapDocument.js';
import { icon } from '../icons.js';
import { findFeatureById } from '../state.js';
import { WORLD_PRESETS } from './worldMapPicker.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const PROMPT_CHIPS = [
  { label: 'Fantasy-Kontinent', text: 'Ein Kontinent mit schroffem Gebirge im Norden, Düsterwald im Osten, mäandrierendem Strom zur Südbucht, Burgen und einem Vulkan' },
  { label: 'Vulkan-Archipel', text: 'Ein vulkanisches Archipel mit 5 Inseln, Kraterlagune, Palmenhain, Häfen, Ruinen und Seeungeheuer' },
  { label: 'Nordfjord', text: 'Fjordküste mit Schnee, Eisbergen, Nadelwäldern, Gletscherseen, Flüssen und Hafenstädten' },
  { label: 'Wüstenreich', text: 'Halbinsel mit weiter Wüste im Süden, Oasensee, Gebirgskamm im Norden, alten Ruinen und Königsstraße' },
];

function drawerBar(side, title) {
  return `
    <div class="drawer-bar">
      <span class="drawer-title">${esc(title)}</span>
      <button type="button" class="icon-btn drawer-close" data-close-drawer="${side}" aria-label="${esc(title)} schließen">
        ${icon('x', { size: 18 })}
      </button>
    </div>`;
}

export function renderLeftPanel(el, state) {
  const body = state.phase === 'input'
    ? renderInputPhase(state)
    : state.phase === 'edit'
      ? renderEditPhase(state)
      : state.phase === 'style'
        ? renderStylePhase(state)
        : state.phase === 'filter'
          ? renderFilterPhase(state)
          : renderExportPhase(state);
  el.innerHTML = `${drawerBar('left', 'Werkzeuge')}
    <div class="drawer-content drawer-content-left">${body}</div>`;
  if (state.phase === 'style') paintStyleThumbnails(el, state);
}

function renderInputPhase(state) {
  const tabs = [
    { id: 'text', label: 'Text' },
    { id: 'image', label: 'Bild' },
    { id: 'vector', label: 'Vektor' },
    { id: 'world', label: 'Welt' },
    { id: 'presets', label: 'Vorlagen' },
  ];

  const tabBar = `<div class="seg-tabs" role="tablist" aria-label="Eingabeart">${tabs
    .map((t) => `<button type="button" role="tab" aria-selected="${state.inputTab === t.id}" class="seg-tab ${state.inputTab === t.id ? 'active' : ''}" data-input-tab="${t.id}">${t.label}</button>`)
    .join('')}</div>`;

  let body = '';
  if (state.inputTab === 'text') {
    body = `
      <div class="section-card">
        <p class="section-subtitle">Karte aus Beschreibung</p>
        <textarea id="prompt-input" rows="4" placeholder="Beschreibe Kontinent, Gebirge, Wälder, Flüsse, Burgen ...">${esc(state.textPrompt)}</textarea>
        <div class="chip-list">
          ${PROMPT_CHIPS.map((c) => `<button type="button" class="chip" data-prompt-chip="${esc(c.text)}">${c.label}</button>`).join('')}
        </div>
        <div class="row-2">
          <label class="field">Seed
            <input id="text-seed-input" type="number" inputmode="numeric" value="${state.textSeed}">
          </label>
          <label class="field">Detailgrad (<span id="text-detail-val">${Math.round(state.textDetail * 100)}%</span>)
            <input id="text-detail-input" type="range" min="0.3" max="1" step="0.05" value="${state.textDetail}">
          </label>
        </div>
        <button id="btn-gen-local" type="button" class="primary-btn">${icon('map', { size: 16 })}<span>Lokal generieren</span></button>
        <button id="btn-gen-ai" type="button" class="secondary-btn">${icon('compass', { size: 16 })}<span>${state.config.configured ? 'Mit KI generieren' : 'Mit KI generieren · API-Key'}</span></button>
        <p class="helper-text">Der lokale Generator versteht Deutsch und Englisch inklusive Himmelsrichtungen, Biomen, Flüssen, Burgen und Vulkanen.</p>
      </div>`;
  } else if (state.inputTab === 'image') {
    const im = state.imageInput;
    body = `
      <div class="section-card">
        <p class="section-subtitle">Bild, Handzeichnung oder Atlas</p>
        <label class="upload-zone" id="image-upload-zone">
          <input id="image-file-input" type="file" accept="image/*" class="hidden">
          ${im.dataUrl
            ? `<img class="preview-thumb" src="${im.dataUrl}" alt="Hochgeladene Vorlage"><small>${esc(im.name)}</small>`
            : `<strong>Bild auswählen oder ablegen</strong><span class="helper-text">PNG, JPG, WebP</span>`}
        </label>
        <label class="field">Erkennungsprofil
          <select id="image-mode-select">
            <option value="atlas_photo" ${im.mode === 'atlas_photo' ? 'selected' : ''}>Atlas-Foto / Fantasy-Karte</option>
            <option value="maps_screenshot" ${im.mode === 'maps_screenshot' ? 'selected' : ''}>Maps-Screenshot</option>
            <option value="sketch" ${im.mode === 'sketch' ? 'selected' : ''}>Handzeichnung / Skizze</option>
            <option value="color_key" ${im.mode === 'color_key' ? 'selected' : ''}>Map-Painter Farbzonen</option>
          </select>
        </label>
        <div class="slider-row">
          <div class="slider-meta"><span>Empfindlichkeit</span><span class="val">${Math.round(im.sensitivity * 100)}%</span></div>
          <input id="image-sens-input" type="range" min="0.1" max="0.95" step="0.05" value="${im.sensitivity}">
        </div>
        <div class="slider-row">
          <div class="slider-meta"><span>Glättung</span><span class="val">${im.smoothing}</span></div>
          <input id="image-smooth-input" type="range" min="0" max="3" step="1" value="${im.smoothing}">
        </div>
        <button id="btn-vectorize-local" type="button" class="primary-btn" ${im.dataUrl ? '' : 'disabled'}>${icon('vector-square', { size: 16 })}<span>Lokal vektorisieren</span></button>
        <button id="btn-vectorize-ai" type="button" class="secondary-btn" ${im.dataUrl ? '' : 'disabled'}>${icon('scan', { size: 16 })}<span>Mit KI-Vision extrahieren</span></button>
        ${im.stats ? `<p class="helper-text">Letztes Ergebnis: <strong>${im.stats.polygons}</strong> Flächen, <strong>${im.stats.polylines}</strong> Linien, <strong>${im.stats.points}</strong> Punkte (${im.stats.landRatio}% Land).</p>` : ''}
      </div>`;
  } else if (state.inputTab === 'vector') {
    body = `
      <div class="section-card">
        <p class="section-subtitle">SVG oder GeoJSON importieren</p>
        <label class="upload-zone">
          <input id="vector-file-input" type="file" accept=".svg,.json,.geojson,image/svg+xml,application/json,application/geo+json" class="hidden">
          <strong>SVG / GeoJSON-Datei laden</strong>
          <span class="helper-text">Erkennt Pfade, Polygone, Flüsse, Wälder und Orte automatisch.</span>
        </label>
        <label class="field">Oder Quelltext einfügen
          <textarea id="vector-paste-input" rows="5" placeholder="&lt;svg ...&gt; oder { &quot;type&quot;: &quot;FeatureCollection&quot;, ... }"></textarea>
        </label>
        <button id="btn-import-vector" type="button" class="primary-btn">Vektordaten importieren</button>
      </div>`;
  } else if (state.inputTab === 'world') {
    const b = state.worldPicker.bbox;
    body = `
      <div class="section-card">
        <p class="section-subtitle">Bereich auf der Weltkarte wählen</p>
        <div class="world-picker-wrap">
          <canvas id="world-picker-canvas" width="286" height="186" aria-label="Weltkarte zur Bereichsauswahl"></canvas>
        </div>
        <div class="chip-list">
          ${WORLD_PRESETS.map((wp) => `<button type="button" class="chip" data-world-preset="${wp.id}">${wp.name}</button>`).join('')}
        </div>
        <div class="helper-text mono" id="world-bbox-readout">
          ${b.south.toFixed(1)}°..${b.north.toFixed(1)}° N · ${b.west.toFixed(1)}°..${b.east.toFixed(1)}° E
        </div>
        <button id="btn-extract-osm" type="button" class="primary-btn">${icon('globe', { size: 16 })}<span>Ausschnitt laden (OSM)</span></button>
        <p class="helper-text">Ziehe ein Rechteck auf der Karte oder wähle eine Region. Ohne Overpass-Antwort wird eine deterministische Regionalkarte erzeugt.</p>
      </div>`;
  } else {
    body = `
      <div class="preset-list">
        ${DEMO_PRESETS.map(
          (pr) => `
          <button type="button" class="preset-card ${state.doc.id === 'demo-' + pr.id ? 'active' : ''}" data-preset="${pr.id}">
            <strong>${esc(pr.name)}</strong>
            <small>${esc(pr.subtitle)}</small>
          </button>`
        ).join('')}
      </div>`;
  }

  return `
    <div class="panel-header"><h3 class="panel-title">Eingabe</h3><span class="badge">${esc(state.doc.source)}</span></div>
    ${tabBar}
    ${body}`;
}

function renderEditPhase(state) {
  const navTools = [
    { id: 'select', label: 'Auswahl', color: '#d4a259' },
    { id: 'vertices', label: 'Punkte bearbeiten', color: '#7fb0d0' },
    { id: 'eraser', label: 'Radierer', color: '#e07a6c' },
  ];
  const polyKinds = ['landmass', 'lake', 'forest', 'mountain_range', 'hills', 'snow', 'desert', 'marsh', 'wasteland'];
  const lineKinds = ['mountain_ridge', 'river', 'road', 'trail', 'sea_route', 'border', 'curved_label'];
  const pointKinds = ['capital', 'city', 'town', 'village', 'castle', 'fortress', 'tower', 'ruins', 'port', 'peak', 'volcano', 'ship', 'sea_monster', 'label'];

  const renderGroup = (title, items, fromCatalog = true) => `
    <div class="section-card">
      <p class="section-subtitle">${title}</p>
      <div class="tool-grid">
        ${items.map((it) => {
          const id = fromCatalog ? it : it.id;
          const label = fromCatalog ? ELEMENT_CATALOG[it].label : it.label;
          const color = fromCatalog ? ELEMENT_CATALOG[it].color : it.color;
          return `<button type="button" class="tool-btn ${state.activeTool === id ? 'active' : ''}" data-tool="${id}" title="${esc(label)}">
            <span class="swatch" style="background:${color}"></span>
            <span class="lbl">${esc(label)}</span>
          </button>`;
        }).join('')}
      </div>
    </div>`;

  return `
    <div class="panel-header"><h3 class="panel-title">Map-Painter</h3></div>
    ${renderGroup('Navigation', navTools, false)}
    <div class="section-card">
      <p class="section-subtitle">Werkzeug-Optionen</p>
      <div class="slider-row">
        <div class="slider-meta"><span>Pinsel-Radius</span><span class="val">${state.toolOptions.brushSize}px</span></div>
        <input id="opt-brush-size" type="range" min="16" max="90" step="2" value="${state.toolOptions.brushSize}">
      </div>
      <label class="field">Wald-Typ
        <select id="opt-forest-subtype">
          <option value="mixed" ${state.toolOptions.forestSubtype === 'mixed' ? 'selected' : ''}>Mischwald</option>
          <option value="oak" ${state.toolOptions.forestSubtype === 'oak' ? 'selected' : ''}>Laubwald (Eichen)</option>
          <option value="pine" ${state.toolOptions.forestSubtype === 'pine' ? 'selected' : ''}>Nadelwald</option>
          <option value="dark" ${state.toolOptions.forestSubtype === 'dark' ? 'selected' : ''}>Düsterforst</option>
        </select>
      </label>
      <label class="field">Standard-Name / Text
        <input id="opt-label-text" type="text" value="${esc(state.toolOptions.labelText)}">
      </label>
    </div>
    ${renderGroup('Flächen (Polygone)', polyKinds)}
    ${renderGroup('Linien (Polylines)', lineKinds)}
    ${renderGroup('Punkte & Symbole', pointKinds)}`;
}

function renderStylePhase(state) {
  const st = state.activeStyle;
  const p = st.palette;
  const lab = state.styleLab;
  const analysis = lab.analyzedStyle?.analysis || st.analysis || {};
  const analysisLabels = [
    ['berge', 'Berge'], ['fluesse', 'Flüsse'], ['waelder', 'Wälder'], ['meere', 'Meere'],
    ['seen', 'Seen'], ['staedte', 'Städte'], ['burgen', 'Burgen'], ['vegetation', 'Vegetation'],
    ['schnee', 'Schnee'], ['typografie', 'Typografie'], ['rahmen', 'Rahmen'],
  ];

  return `
    <div class="panel-header"><h3 class="panel-title">Stile &amp; Labor</h3><span class="badge">${state.styles.length}</span></div>

    <div class="section-card">
      <p class="section-subtitle">Stil-Bibliothek</p>
      <div class="preset-list">
        ${state.styles.map((s) => `
          <div class="style-card-wrap">
            <button type="button" class="style-card ${state.activeStyle.id === s.id ? 'active' : ''}" data-style-id="${esc(s.id)}">
              <canvas class="style-thumb" width="148" height="92" data-thumb-style="${esc(s.id)}" aria-hidden="true"></canvas>
              <div class="style-info">
                <strong>${esc(s.shortName || s.name)}</strong>
                <small>${s.builtin ? 'Standard-Stil' : 'Gelernter Stil'}</small>
              </div>
            </button>
            ${s.builtin ? '' : `<button type="button" class="style-del-btn" data-delete-style="${esc(s.id)}" title="Benutzerdefinierten Stil löschen" aria-label="${esc(s.name || s.shortName || 'Stil')} löschen">${icon('trash', { size: 14 })}</button>`}
          </div>`).join('')}
      </div>
    </div>

    <div class="section-card">
      <p class="section-subtitle">Aktiven Stil feinjustieren</p>
      <div class="row-3">
        <label class="field">Ozean<input type="color" data-style-color="oceanBase" value="${toHexSafe(p.oceanBase)}"></label>
        <label class="field">Land<input type="color" data-style-color="landBase" value="${toHexSafe(p.landBase)}"></label>
        <label class="field">Tusche<input type="color" data-style-color="ink" value="${toHexSafe(p.ink)}"></label>
      </div>
      <div class="row-3">
        <label class="field">Wald<input type="color" data-style-color="forestWash" value="${toHexSafe(p.forestWash)}"></label>
        <label class="field">Schatten<input type="color" data-style-color="mountainShadow" value="${toHexSafe(p.mountainShadow)}"></label>
        <label class="field">Fluss<input type="color" data-style-color="river" value="${toHexSafe(p.river)}"></label>
      </div>
      <div class="slider-row">
        <div class="slider-meta"><span>Gebirgs-Skalierung</span><span class="val">${Math.round((st.mountains?.scale ?? 1) * 100)}%</span></div>
        <input type="range" min="0.65" max="1.45" step="0.05" data-style-num="mountains.scale" value="${st.mountains?.scale ?? 1}">
      </div>
      <div class="slider-row">
        <div class="slider-meta"><span>Küstenwellen</span><span class="val">${st.coastline?.rippleCount ?? 4}</span></div>
        <input type="range" min="0" max="6" step="1" data-style-num="coastline.rippleCount" value="${st.coastline?.rippleCount ?? 4}">
      </div>
      <div class="slider-row">
        <div class="slider-meta"><span>Wald-Dichte</span><span class="val">${Math.round((st.forests?.density ?? 1) * 100)}%</span></div>
        <input type="range" min="0.4" max="1.3" step="0.05" data-style-num="forests.density" value="${st.forests?.density ?? 1}">
      </div>
      <label class="field">Kartuschen-Titel
        <input id="cartouche-title-input" type="text" value="${esc(state.doc.ornaments?.cartouche?.title || state.doc.title)}">
      </label>
      <label class="field">Untertitel
        <input id="cartouche-subtitle-input" type="text" value="${esc(state.doc.ornaments?.cartouche?.subtitle || '')}">
      </label>
      <div class="row-2">
        <label class="field-row"><span>Rahmen</span><input id="orn-border-toggle" type="checkbox" ${state.doc.ornaments?.border !== false ? 'checked' : ''}></label>
        <label class="field-row"><span>Kompass</span><input id="orn-compass-toggle" type="checkbox" ${state.doc.ornaments?.compass?.visible !== false ? 'checked' : ''}></label>
      </div>
    </div>

    <div class="section-card">
      <p class="section-subtitle">Stil-Labor</p>
      <label class="upload-zone" id="style-upload-zone">
        <input id="style-ref-input" type="file" accept="image/*" class="hidden">
        ${lab.dataUrl
          ? `<img class="preview-thumb" src="${lab.dataUrl}" alt="Referenzkarte"><small>${esc(lab.name)}</small>`
          : `<strong>Referenz-Karte hochladen</strong><span class="helper-text">Lernt Farben, Berge, Wälder, Flüsse und Rahmen</span>`}
      </label>
      <button id="btn-analyze-local" type="button" class="primary-btn" ${lab.dataUrl ? '' : 'disabled'}>Lokal analysieren</button>
      <button id="btn-analyze-ai" type="button" class="secondary-btn" ${lab.dataUrl ? '' : 'disabled'}>Mit KI-Vision analysieren</button>
      ${lab.analyzedStyle ? `
        <div class="row-2">
          <button id="btn-apply-learned" type="button" class="primary-btn">Live anwenden</button>
          <button id="btn-save-learned" type="button" class="secondary-btn">Speichern</button>
        </div>
        <p class="helper-text">${esc(lab.analyzedStyle.referenceNote || '')}</p>` : ''}
      <div class="analysis-list">
        ${analysisLabels.filter(([k]) => analysis[k]).map(([k, lbl], i) => `
          <details class="analysis-item" ${i < 2 ? 'open' : ''}>
            <summary>${lbl}</summary>
            <p>${esc(analysis[k])}</p>
          </details>`).join('')}
      </div>
    </div>`;
}

function renderFilterPhase(state) {
  const f = state.filters;
  const sliders = [
    ['sepia', 'Sepia', 0, 1, 0.02],
    ['warmth', 'Pergament-Wärme', -0.5, 0.5, 0.02],
    ['contrast', 'Kontrast', 0.7, 1.5, 0.02],
    ['brightness', 'Helligkeit', 0.6, 1.35, 0.02],
    ['saturation', 'Sättigung', 0, 1.6, 0.05],
    ['vignette', 'Vignette', 0, 1, 0.02],
    ['grain', 'Papierkorn', 0, 1, 0.02],
    ['agedStains', 'Altersflecken', 0, 1, 0.02],
    ['foldCreases', 'Falzlinien', 0, 1, 0.02],
    ['inkCrispness', 'Tusche-Schärfe', 0, 0.8, 0.02],
  ];

  return `
    <div class="panel-header"><h3 class="panel-title">Filter &amp; Finish</h3></div>
    <div class="section-card">
      <p class="section-subtitle">Vorlagen</p>
      <div class="filter-grid">
        ${FILTER_PRESETS.map((fp) => `
          <button type="button" class="filter-chip-card ${state.filterPresetId === fp.id ? 'active' : ''}" data-filter-preset="${fp.id}">
            <strong>${esc(fp.name)}</strong>
            <small>${esc(fp.subtitle)}</small>
          </button>`).join('')}
      </div>
    </div>
    <div class="section-card">
      <div class="panel-header">
        <p class="section-subtitle">Feinabstimmung</p>
        <button id="btn-reset-filters" type="button" class="chip">Zurücksetzen</button>
      </div>
      ${sliders.map(([key, label, min, max, step]) => `
        <div class="slider-row">
          <div class="slider-meta"><span>${label}</span><span class="val">${Number(f[key] ?? 0).toFixed(2)}</span></div>
          <input type="range" data-filter-key="${key}" min="${min}" max="${max}" step="${step}" value="${f[key] ?? 0}">
        </div>`).join('')}
    </div>
    <div class="section-card">
      <label class="field-row">
        <span>Vorher / Nachher Vergleich</span>
        <input id="filter-compare-checkbox" type="checkbox" ${state.compareActive ? 'checked' : ''}>
      </label>
      <p class="helper-text">Im Vergleichsmodus lässt sich die Trennlinie direkt auf der Karte verschieben.</p>
    </div>`;
}

function renderExportPhase(state) {
  const aspects = [
    ['1200x720', '16:9 Breitbild'],
    ['1120x840', '4:3 Klassisch'],
    ['900x900', '1:1 Quadrat'],
    ['780x1080', 'Hochformat'],
  ];
  const scales = [
    [1, 'HD 1×'],
    [2, 'Retina 2×'],
    [3, 'Print 3×'],
  ];

  return `
    <div class="panel-header"><h3 class="panel-title">Export &amp; Projekte</h3></div>
    <div class="section-card">
      <p class="section-subtitle">Seitenverhältnis</p>
      <div class="row-2">
        ${aspects.map(([dim, label]) => {
          const active = `${state.doc.width}x${state.doc.height}` === dim;
          return `<button type="button" class="secondary-btn ${active ? 'active' : ''}" aria-pressed="${active}" data-aspect="${dim}">${label}</button>`;
        }).join('')}
      </div>
    </div>
    <div class="section-card">
      <p class="section-subtitle">Auflösung (PNG)</p>
      <div class="row-3">
        ${scales.map(([sc, label]) => `
          <button type="button" class="secondary-btn ${state.exportScale === sc ? 'active' : ''}" aria-pressed="${state.exportScale === sc}" data-export-scale="${sc}">
            ${label}
          </button>`).join('')}
      </div>
      <p class="helper-text mono">${state.doc.width * state.exportScale} × ${state.doc.height * state.exportScale} px</p>
      <button id="btn-export-png" type="button" class="primary-btn">${icon('download', { size: 16 })}<span>PNG herunterladen</span></button>
      <button id="btn-export-svg" type="button" class="secondary-btn">${icon('layers', { size: 16 })}<span>Ebenen-SVG herunterladen</span></button>
      <div class="row-2">
        <button id="btn-export-json" type="button" class="secondary-btn">JSON</button>
        <button id="btn-export-geojson" type="button" class="secondary-btn">GeoJSON</button>
      </div>
    </div>

    <div class="section-card">
      <div class="panel-header">
        <p class="section-subtitle">Gespeicherte Projekte</p>
        <button id="btn-refresh-projects" type="button" class="chip">${icon('refresh', { size: 13 })}<span>Aktualisieren</span></button>
      </div>
      <button id="btn-save-as-project" type="button" class="secondary-btn">${icon('save', { size: 16 })}<span>Aktuelle Karte speichern</span></button>
      <div class="preset-list">
        ${state.projects.length === 0
          ? `<p class="helper-text">Noch keine gespeicherten Projekte.</p>`
          : state.projects.map((pr) => `
            <div class="project-row">
              <div class="project-row-info">
                <strong>${esc(pr.title)}</strong>
                <small>${pr.counts?.polygons || 0}P · ${pr.counts?.polylines || 0}L · ${pr.counts?.points || 0}Pt</small>
              </div>
              <div class="project-row-actions">
                <button type="button" class="chip" data-load-project="${esc(pr.id)}">Laden</button>
                <button type="button" class="icon-btn danger-icon" data-del-project="${esc(pr.id)}" title="Projekt löschen" aria-label="Projekt ${esc(pr.title)} löschen">${icon('trash', { size: 14 })}</button>
              </div>
            </div>`).join('')}
      </div>
    </div>`;
}

export function renderRightPanel(el, state) {
  const counts = {};
  for (const g of LAYER_GROUPS) counts[g.id] = 0;
  for (const poly of state.doc.polygons) {
    const l = ELEMENT_CATALOG[poly.kind]?.layer || 'biomes';
    counts[l] = (counts[l] || 0) + 1;
    if (poly.kind === 'landmass') counts.ripples++;
  }
  for (const line of state.doc.polylines) {
    const l = ELEMENT_CATALOG[line.kind]?.layer || 'roads';
    counts[l] = (counts[l] || 0) + 1;
  }
  for (const pt of state.doc.points) {
    const l = ELEMENT_CATALOG[pt.kind]?.layer || 'settlements';
    counts[l] = (counts[l] || 0) + 1;
  }
  counts.labels = state.doc.labels.length;
  counts.ornaments = (state.doc.ornaments?.border !== false ? 1 : 0) + (state.doc.ornaments?.cartouche?.visible !== false ? 1 : 0) + (state.doc.ornaments?.compass?.visible !== false ? 1 : 0);

  const selected = findFeatureById(state.selectedId);

  let inspectorHtml = '';
  if (selected) {
    const { collection, item } = selected;
    const cat = ELEMENT_CATALOG[item.kind] || { label: collection };
    const isLabel = collection === 'labels';
    inspectorHtml = `
      <div class="section-card">
        <div class="panel-header">
          <p class="section-subtitle">Auswahl: ${esc(cat.label)}</p>
          <span class="badge ok">${collection === 'polygons' ? 'Fläche' : collection === 'polylines' ? 'Linie' : collection === 'points' ? 'Punkt' : 'Text'}</span>
        </div>
        <label class="field">${isLabel ? 'Text' : 'Name'}
          <input id="insp-name" type="text" value="${esc(isLabel ? item.text : item.name || '')}">
        </label>
        ${!isLabel && collection === 'polygons' && item.kind === 'forest' ? `
          <label class="field">Wald-Typ
            <select id="insp-subtype">
              <option value="mixed" ${item.props?.subtype === 'mixed' ? 'selected' : ''}>Mischwald</option>
              <option value="oak" ${item.props?.subtype === 'oak' ? 'selected' : ''}>Laubwald</option>
              <option value="pine" ${item.props?.subtype === 'pine' ? 'selected' : ''}>Nadelwald</option>
              <option value="dark" ${item.props?.subtype === 'dark' ? 'selected' : ''}>Düsterforst</option>
            </select>
          </label>` : ''}
        ${!isLabel && collection === 'points' ? `
          <div class="slider-row">
            <div class="slider-meta"><span>Größe</span><span class="val">${Number(item.props?.size || 1).toFixed(2)}×</span></div>
            <input id="insp-size" type="range" min="0.5" max="2.2" step="0.05" value="${item.props?.size || 1}">
          </div>` : ''}
        ${!isLabel && collection === 'polylines' && item.kind === 'river' ? `
          <div class="slider-row">
            <div class="slider-meta"><span>Mündungsbreite</span><span class="val">${Number(item.props?.mouthWidth || 4).toFixed(1)}px</span></div>
            <input id="insp-mouth" type="range" min="1.5" max="11" step="0.5" value="${item.props?.mouthWidth || 4}">
          </div>` : ''}
        ${!isLabel && collection === 'polylines' && item.kind === 'mountain_ridge' ? `
          <div class="slider-row">
            <div class="slider-meta"><span>Gipfelhöhe</span><span class="val">${Number(item.props?.height || 1).toFixed(2)}×</span></div>
            <input id="insp-height" type="range" min="0.5" max="1.8" step="0.05" value="${item.props?.height || 1}">
          </div>
          <label class="field-row"><span>Schneegipfel</span><input id="insp-snow" type="checkbox" ${item.props?.snow ? 'checked' : ''}></label>` : ''}
        ${isLabel ? `
          <div class="slider-row">
            <div class="slider-meta"><span>Schriftgröße</span><span class="val">${item.fontSize || 16}px</span></div>
            <input id="insp-fontsize" type="range" min="10" max="34" step="1" value="${item.fontSize || 16}">
          </div>` : ''}
        <div class="row-2">
          <button id="insp-duplicate" type="button" class="secondary-btn">${icon('copy', { size: 15 })}<span>Duplizieren</span></button>
          <button id="insp-delete" type="button" class="danger-btn">${icon('trash', { size: 15 })}<span>Löschen</span></button>
        </div>
      </div>`;
  } else {
    inspectorHtml = `
      <div class="section-card">
        <p class="section-subtitle">Karten-Statistik</p>
        <div class="row-3 stat-grid">
          <div class="stat-cell"><span class="stat-value">${state.doc.polygons.length}</span><small class="helper-text">Flächen</small></div>
          <div class="stat-cell"><span class="stat-value">${state.doc.polylines.length}</span><small class="helper-text">Linien</small></div>
          <div class="stat-cell"><span class="stat-value">${state.doc.points.length}</span><small class="helper-text">Punkte</small></div>
        </div>
        <div class="row-2">
          <button id="btn-reroll-seed" type="button" class="secondary-btn">${icon('refresh', { size: 15 })}<span>Seed neu</span></button>
          <button id="btn-deselect-hint" type="button" class="secondary-btn" data-jump-edit="true">${icon('pencil', { size: 15 })}<span>Bearbeiten</span></button>
        </div>
        <p class="helper-text">Klicke ein Element auf der Karte an, um Name, Größe oder Stileigenschaften anzupassen.</p>
      </div>`;
  }

  const body = `
    <div class="panel-header"><h3 class="panel-title">Ebenen</h3><span class="badge">${state.doc.width}×${state.doc.height}</span></div>
    <div class="section-card view-card">
      <p class="section-subtitle">Ansicht &amp; KI</p>
      <div class="view-actions">
        <button id="btn-xray" class="panel-toggle ${state.showVectorOverlay ? 'active' : ''}" type="button" aria-pressed="${state.showVectorOverlay}" title="Vektor-Röntgen umschalten (V)">
          <span class="panel-toggle-main">${icon('vector-square', { size: 16 })}<span>Vektoren anzeigen</span></span>
          <span class="badge">V</span>
        </button>
        <button id="btn-settings" class="panel-toggle" type="button" title="API-Key &amp; KI-Einstellungen">
          <span class="panel-toggle-main"><span id="ai-status-dot" class="status-dot offline"></span><span id="ai-status-label">API &amp; KI</span></span>
          ${icon('sliders', { size: 16 })}
        </button>
      </div>
    </div>
    <div class="layer-list">
      ${LAYER_GROUPS.map((g) => `
        <div class="layer-row">
          <label>
            <input type="checkbox" data-layer-toggle="${g.id}" ${state.doc.layersVisible?.[g.id] !== false ? 'checked' : ''}>
            <span class="l-name">${esc(g.label)}</span>
          </label>
          <span class="layer-count">${counts[g.id] || 0}</span>
        </div>`).join('')}
    </div>
    <div class="panel-header section-gap"><h3 class="panel-title">Inspektor</h3></div>
    ${inspectorHtml}`;

  el.innerHTML = `${drawerBar('right', 'Ebenen & Inspektor')}
    <div class="drawer-content drawer-content-right">${body}</div>`;
}

function toHexSafe(color) {
  if (!color || !/^#[0-9a-fA-F]{6}$/.test(color)) return '#887755';
  return color;
}

function paintStyleThumbnails(container, state) {
  const thumbs = container.querySelectorAll('canvas[data-thumb-style]');
  for (const canvas of thumbs) {
    const id = canvas.dataset.thumbStyle;
    const spec = state.styles.find((s) => s.id === id);
    if (!spec) continue;
    const ctx = canvas.getContext('2d');
    const sx = canvas.width / state.doc.width;
    const sy = canvas.height / state.doc.height;
    ctx.save();
    ctx.scale(sx, sy);
    renderMapToCanvas(ctx, state.doc, spec, { showVectorOverlay: false });
    ctx.restore();
  }
}
