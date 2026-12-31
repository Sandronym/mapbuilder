/**
 * MapBuilder Hausmeister & Troubles shared formatting, replies, and ZIP bundle builder.
 * Mirrors LeafLover's Hausmeister bundle format (`hausmeister-notizen.txt`, `troubles-log.txt`,
 * `screenshots/notiz_<id>_<n>.<ext>`) so reviews and feedback workflows stay 100% consistent.
 */

import { APP_VERSION, APP_VERSION_CODE } from '../version.js';
import { buildZipBytes } from './zipBuilder.js';

export const HAUSMEISTER_ZIP_NAME = 'mapbuilder-hausmeister.zip';
export const HAUSMEISTER_TXT_NAME = 'hausmeister-notizen.txt';
export const TROUBLES_TXT_NAME = 'troubles-log.txt';

export const TROUBLE_CATEGORIES = {
  AI_ERROR: 'AI_ERROR',
  AI_CONFUSION: 'AI_CONFUSION',
  IMPORT_ERROR: 'IMPORT_ERROR',
  RENDER_ERROR: 'RENDER_ERROR',
  API_ERROR: 'API_ERROR',
  APP_ERROR: 'APP_ERROR',
};

/**
 * 12 friendly generic caretaker acknowledgements shown purely in the Hausmeister chat UI.
 * Never persisted to JSON or exported to `.txt` / `.zip`.
 */
export const HAUSMEISTER_GENERIC_REPLIES = [
  'Alles klar, verstehe! Danke für dein Feedback – ich schaue, was sich richten lässt.',
  'Notiert! Vielen Dank fürs Bescheidgeben, ich nehme mir das beim nächsten Rundgang vor.',
  'Super Hinweis, danke dir! Ich hab\'s mir direkt auf meinen Werkbank-Zettel geschrieben.',
  'Verstanden! Danke fürs genaue Hinschauen – ich kümmere mich darum.',
  'Danke für die Rückmeldung! Klingt nachvollziehbar, ich schau mir das in Ruhe an.',
  'Ist angekommen! Danke dir – ich prüfe, wie wir das sauber lösen können.',
  'Sehr hilfreich, danke! Ich packe das direkt mit auf meine To-do-Liste.',
  'Guter Punkt! Danke fürs Melden, ich sehe nach, was sich da verbessern lässt.',
  'Hab ich mir gemerkt – danke für deinen Tipp! Ich schaue bald drüber.',
  'Top, danke für den Hinweis! Ich behalte das im Blick und schaue, was machbar ist.',
  'Verstehe, das ergibt Sinn. Danke dir – ich werfe beim nächsten Update einen Blick drauf.',
  'Danke fürs Feedback! Liegt schon griffbereit im Werkzeugkasten – ich schau\'s mir an.',
];

export function hausmeisterReplyFor(entryId) {
  const n = Math.max(1, Number(entryId) || 1);
  const idx = (((n - 1) * 7) % HAUSMEISTER_GENERIC_REPLIES.length + HAUSMEISTER_GENERIC_REPLIES.length) % HAUSMEISTER_GENERIC_REPLIES.length;
  return HAUSMEISTER_GENERIC_REPLIES[idx];
}

export function formatGermanTimestamp(epochMs) {
  const d = new Date(Number(epochMs) || Date.now());
  const pad = (v) => String(v).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function extFromAttachment(att) {
  const name = String(att?.name || '').toLowerCase();
  const mime = String(att?.mimeType || '').toLowerCase();
  if (name.endsWith('.png') || mime.includes('png')) return 'png';
  if (name.endsWith('.webp') || mime.includes('webp')) return 'webp';
  return 'jpg';
}

export function hausmeisterZipAttachmentRef(entryId, index, att) {
  return `screenshots/notiz_${entryId}_${index + 1}.${extFromAttachment(att)}`;
}

export function formatHausmeisterNotesText(entries = [], { appVersion = APP_VERSION, versionCode = APP_VERSION_CODE } = {}) {
  const lines = [
    'MapBuilder – Hausmeister-Notizen',
    `App-Version: ${appVersion} (Build ${versionCode})`,
    `Einträge: ${entries.length}`,
    '========================================',
  ];
  if (!entries.length) {
    lines.push('', '(Noch keine Notizen vorhanden)');
  } else {
    for (const entry of entries) {
      lines.push('');
      lines.push(`[${formatGermanTimestamp(entry.created_at)}] [${entry.screen || 'App'}]`);
      lines.push(entry.text || '(Screenshot angehängt)');
      const atts = Array.isArray(entry.attachments) ? entry.attachments : [];
      if (atts.length > 0) {
        const refs = atts.map((att, idx) => hausmeisterZipAttachmentRef(entry.id, idx, att));
        lines.push(`Screenshots: ${refs.join(', ')}`);
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

export function formatTroublesLogText(troubles = [], { appVersion = APP_VERSION, versionCode = APP_VERSION_CODE } = {}) {
  const lines = [
    'MapBuilder – Troubles-Log (Fehler, Import & KI-Probleme)',
    `App-Version: ${appVersion} (Build ${versionCode})`,
    `Einträge: ${troubles.length}`,
    '========================================',
  ];
  if (!troubles.length) {
    lines.push('', '(Keine Troubles aufgezeichnet)');
  } else {
    for (const t of troubles) {
      lines.push('');
      lines.push(`[${formatGermanTimestamp(t.created_at)}] [${t.category || 'APP_ERROR'}] [${t.source || 'App'}]`);
      lines.push(`Grund: ${t.reason || ''}`);
      lines.push(`User: ${t.user_message || ''}`);
      lines.push(`Antwort: ${t.assistant_reply || ''}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function base64ToUint8(b64) {
  const clean = String(b64 || '').replace(/^data:[^;]+;base64,/, '');
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(clean, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function buildHausmeisterZipBundle(entries = [], troubles = [], meta = {}) {
  const notesText = formatHausmeisterNotesText(entries, meta);
  const troublesText = formatTroublesLogText(troubles, meta);
  const zipEntries = [
    { name: HAUSMEISTER_TXT_NAME, data: notesText },
    { name: TROUBLES_TXT_NAME, data: troublesText },
  ];

  const added = new Set();
  for (const entry of entries) {
    const atts = Array.isArray(entry.attachments) ? entry.attachments : [];
    atts.forEach((att, idx) => {
      if (!att?.dataUrl) return;
      const ref = hausmeisterZipAttachmentRef(entry.id, idx, att);
      if (added.has(ref)) return;
      added.add(ref);
      zipEntries.push({ name: ref, data: base64ToUint8(att.dataUrl) });
    });
  }

  return buildZipBytes(zipEntries);
}
