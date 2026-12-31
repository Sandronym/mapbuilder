/**
 * Provider-agnostic AI Gateway (Gemini, OpenAI, Anthropic, Custom OpenAI-Compatible).
 * Supports Text-to-Map, Vision Image-to-Vector, and Reference Style Analysis.
 */

import { normalizeMapDocument } from '../shared/schema/mapDocument.js';
import { normalizeStyleSpec } from '../shared/schema/styleSpec.js';

function parseDataUrl(dataUrl) {
  const m = String(dataUrl || '').match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  return { mimeType: m[1], base64: m[2] };
}

function extractJsonObject(text) {
  const raw = String(text || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('KI-Antwort enthielt kein gültiges JSON.');
  }
}

async function callLLM({ cfg, systemPrompt, userPrompt, imageDataUrl = null, useVision = false }) {
  if (!cfg?.apiKey) {
    throw new Error('Kein API-Schlüssel konfiguriert. Bitte unter "API & KI" hinterlegen.');
  }
  const model = useVision ? cfg.visionModel : cfg.textModel;
  const img = imageDataUrl ? parseDataUrl(imageDataUrl) : null;
  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort(), 35000);

  try {
    if (cfg.provider === 'gemini') {
      const parts = [{ text: `${systemPrompt}\n\n${userPrompt}` }];
      if (img) {
        parts.push({ inline_data: { mime_type: img.mimeType, data: img.base64 } });
      }
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
        }),
        signal: timeoutCtrl.signal,
      });
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Gemini Fehler (${res.status}): ${errText.slice(0, 180)}`);
      }
      const data = await res.json();
      return data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    }

    if (cfg.provider === 'anthropic') {
      const content = [];
      if (img) {
        content.push({
          type: 'image',
          source: { type: 'base64', media_type: img.mimeType, data: img.base64 },
        });
      }
      content.push({ type: 'text', text: userPrompt });
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': cfg.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 4096,
          system: systemPrompt,
          messages: [{ role: 'user', content }],
        }),
        signal: timeoutCtrl.signal,
      });
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Anthropic Fehler (${res.status}): ${errText.slice(0, 180)}`);
      }
      const data = await res.json();
      return data?.content?.[0]?.text || '';
    }

    // OpenAI or Custom OpenAI-compatible endpoint
    const baseUrl = (cfg.provider === 'custom' && cfg.customBaseUrl
      ? cfg.customBaseUrl
      : 'https://api.openai.com/v1').replace(/\/$/, '');
    const userContent = [];
    userContent.push({ type: 'text', text: userPrompt });
    if (img) {
      userContent.push({ type: 'image_url', image_url: { url: imageDataUrl } });
    }
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.4,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
      }),
      signal: timeoutCtrl.signal,
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`API Fehler (${res.status}): ${errText.slice(0, 180)}`);
    }
    const data = await res.json();
    return data?.choices?.[0]?.message?.content || '';
  } finally {
    clearTimeout(timer);
  }
}

export async function testAIConnection(cfg) {
  const raw = await callLLM({
    cfg,
    systemPrompt: 'Antworte ausschließlich mit {"ok":true}.',
    userPrompt: 'Ping',
    useVision: false,
  });
  const parsed = extractJsonObject(raw);
  return { ok: Boolean(parsed?.ok ?? true), provider: cfg.provider, model: cfg.textModel };
}

export async function generateMapWithAI(prompt, cfg) {
  const systemPrompt = `Du bist ein Meister-Kartograph. Erstelle ein valides JSON-Objekt im Format MapDocument v1 mit width: 1200, height: 720.
Nutze folgende Geometrie-Arrays:
- polygons: [{ id, kind: "landmass"|"lake"|"forest"|"mountain_range"|"hills"|"marsh"|"snow"|"desert"|"wasteland", name, points: [[x,y],...] }]
- polylines: [{ id, kind: "river"|"mountain_ridge"|"road"|"sea_route"|"border", name, points: [[x,y],...] }]
- points: [{ id, kind: "capital"|"city"|"town"|"village"|"castle"|"fortress"|"tower"|"ruins"|"port"|"peak"|"volcano"|"ship"|"sea_monster", name, x, y }]
- labels: [{ id, text, role: "sea"|"region", x, y, fontSize, tracking, italic, path: [[x,y],...] }]
- ornaments: { border: true, cartouche: { visible: true, x: 186, y: 520, width: 224, height: 120, title, subtitle }, compass: { visible: true, x: 1108, y: 94, radius: 42 } }
Alle Koordinaten innerhalb [40..1160] x [40..680]. Gib ausschließlich JSON zurück.`;

  const text = await callLLM({ cfg, systemPrompt, userPrompt: `Karte erstellen: ${prompt}` });
  const parsed = extractJsonObject(text);
  return normalizeMapDocument({ ...parsed, source: 'text_ai' });
}

export async function extractMapFromImageWithAI(imageDataUrl, mode, cfg) {
  const systemPrompt = `Analysiere dieses Kartenbild (Modus: ${mode}) und extrahiere die kartografischen Elemente als sauberes MapDocument v1 JSON (width: 1200, height: 720).
Erkenne Landmassen, Seen, Wälder, Gebirgskämme, Flüsse, Straßen, Städte, Burgen, Gipfel, Schiffe und Hauptbeschriftungen.
Gib ausschließlich valides JSON zurück mit keys: title, subtitle, polygons, polylines, points, labels.`;

  const text = await callLLM({
    cfg,
    systemPrompt,
    userPrompt: 'Extrahiere alle geographischen Vektorelemente möglichst detailgetreu.',
    imageDataUrl,
    useVision: true,
  });
  const parsed = extractJsonObject(text);
  return normalizeMapDocument({ ...parsed, source: 'image_ai' });
}

export async function analyzeStyleWithAI(imageDataUrl, cfg) {
  const systemPrompt = `Du bist ein Kartographie-Stilanalyst. Analysiere das hochgeladene Referenzkarten-Design sehr genau und beschreibe auf Deutsch, wie jedes Element prozedural per Code nachgebaut werden kann.
Gib ausschließlich ein JSON-Objekt im StyleSpec v1 Format zurück:
{
  "name": "Stilname",
  "description": "Kurzbeschreibung",
  "palette": { "oceanBase":"#...", "oceanDeep":"#...", "oceanVignette":"#...", "landBase":"#...", "landInnerShade":"#...", "ink":"#...", "inkSoft":"#...", "river":"#...", "riverFill":"#...", "lakeFill":"#...", "forestWash":"#...", "forestDarkWash":"#...", "forestCanopy":"#...", "forestShadow":"#...", "mountainLight":"#...", "mountainShadow":"#...", "snow":"#...", "desert":"#...", "wasteland":"#...", "road":"#...", "border":"#...", "cartoucheFill":"#..." },
  "texture": { "type": "parchment"|"watercolor"|"blueprint", "grain": 0..1, "mottling": 0..1, "foxing": 0..1, "vignette": 0..1, "creases": 0..1 },
  "coastline": { "width": 1..3, "rippleCount": 0..6, "rippleSpacing": 4..10, "rippleOpacity": 0.2..0.8 },
  "mountains": { "style": "chiaroscuro"|"watercolor"|"blueprint", "scale": 0.8..1.3, "shadowIntensity": 0.4..1, "hatchDensity": 0.4..1.3 },
  "forests": { "style": "clumped_ink"|"watercolor_cloud"|"blueprint_symbol", "density": 0.6..1.2, "showTrunks": true|false },
  "ornaments": { "borderStyle": "ornate_double"|"classic_atlas"|"blueprint_grid"|"minimal", "cornerFlourishes": true|false, "cartoucheStyle": "shield_ribbon"|"rect_atlas"|"tech_box" },
  "analysis": {
    "berge": "...", "fluesse": "...", "waelder": "...", "meere": "...", "seen": "...",
    "staedte": "...", "burgen": "...", "vegetation": "...", "schnee": "...", "typografie": "...", "rahmen": "..."
  }
}`;

  const text = await callLLM({
    cfg,
    systemPrompt,
    userPrompt: 'Analysiere den Stil dieser Referenzkarte und liefere StyleSpec JSON inklusive deutscher Element-Analyse.',
    imageDataUrl,
    useVision: true,
  });
  const parsed = extractJsonObject(text);
  const style = normalizeStyleSpec({
    ...parsed,
    id: `ai-style-${Date.now().toString(36).slice(-6)}`,
    builtin: false,
    referenceNote: `Analysiert via KI-Vision (${cfg.provider} / ${cfg.visionModel}).`,
  });
  return { style };
}
