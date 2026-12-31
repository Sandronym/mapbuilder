/**
 * Hausmeister — Offline Feedback & Bug-Note Chat + Automatic Troubles Log + .zip Bundle Export/Share.
 * Modeled faithfully on LeafLover's Hausmeister workflow.
 */

import {
  HAUSMEISTER_ZIP_NAME,
  buildHausmeisterZipBundle,
  formatGermanTimestamp,
  formatHausmeisterNotesText,
  formatTroublesLogText,
  hausmeisterReplyFor,
  hausmeisterZipAttachmentRef,
} from '/shared/hausmeister/hausmeister.js';
import { APP_VERSION, APP_VERSION_CODE } from '/shared/version.js';
import { api } from '../api.js';
import { icon } from '../icons.js';
import { confirmDialog } from './confirm.js';
import { activateModal, deactivateModal } from './modalA11y.js';

const MAX_ATTACHMENTS = 6;
const MAX_ATTACHMENT_EDGE = 960;
const MAX_TOTAL_ATTACHMENT_BYTES = 14 * 1024 * 1024;
const MAX_NOTE_LENGTH = 4000;

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function uint8ToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function attachBytes(att) {
  const dataUrl = String(att?.dataUrl || '');
  const comma = dataUrl.indexOf(',');
  const b64 = comma >= 0 ? dataUrl.length - comma - 1 : dataUrl.length;
  return Math.floor(b64 * 0.75);
}

function totalAttachmentsBytes(atts) {
  return atts.reduce((sum, att) => sum + attachBytes(att), 0);
}

function compressDataUrl(dataUrl, name = 'bild.jpg') {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, MAX_ATTACHMENT_EDGE / Math.max(1, img.width));
        const w = Math.max(16, Math.round(img.width * scale));
        const h = Math.max(16, Math.round(img.height * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#171614';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const out = c.toDataURL('image/jpeg', 0.75);
        const base = String(name || 'bild').replace(/\.[^.]+$/, '') || 'bild';
        resolve({ name: `${base}.jpg`, mimeType: 'image/jpeg', dataUrl: out });
      } catch {
        reject(new Error('Bild konnte nicht komprimiert werden.'));
      }
    };
    img.onerror = () => reject(new Error('Bild konnte nicht gelesen werden.'));
    img.src = dataUrl;
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
    reader.readAsDataURL(file);
  });
}

async function resizeImageFile(file) {
  const dataUrl = await readFileAsDataUrl(file);
  return compressDataUrl(dataUrl, file.name || 'bild.jpg');
}

const LOCAL_FALLBACK_KEY = 'mapbuilder_hausmeister_fallback';

function readLocalFallback() {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_FALLBACK_KEY) || '{}');
    return {
      entries: Array.isArray(raw.entries) ? raw.entries : [],
      troubles: Array.isArray(raw.troubles) ? raw.troubles : [],
      showReplies: raw.showReplies !== false,
    };
  } catch {
    return { entries: [], troubles: [], showReplies: true };
  }
}

function writeLocalFallback(store) {
  try {
    localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

export async function recordTrouble({ source = 'App', category = 'APP_ERROR', userMessage = '', assistantReply = '', reason = '' }) {
  try {
    await api.logTrouble({ source, category, userMessage, assistantReply, reason });
  } catch {
    const store = readLocalFallback();
    const nextId = store.troubles.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0) + 1;
    store.troubles.push({
      id: nextId,
      created_at: Date.now(),
      source,
      category,
      user_message: String(userMessage || '').slice(0, 500),
      assistant_reply: String(assistantReply || '').slice(0, 500),
      reason: String(reason || '').slice(0, 260),
    });
    if (store.troubles.length > 200) store.troubles = store.troubles.slice(-200);
    writeLocalFallback(store);
  }
}

export async function openHausmeisterModal(modalEl, { originScreen, captureMapScreenshot, onToast }) {
  if (!modalEl) return;

  let store = { entries: [], troubles: [], showReplies: true };
  let loading = true;
  let closed = false;
  let busyAction = false;

  let draftText = '';
  let pendingAttachments = [];
  let subView = 'chat'; // 'chat' | 'preview' | 'clear' | 'edit'
  let editingEntry = null;
  let editDraft = '';
  let menuOpen = false;

  modalEl.classList.remove('hidden');

  const finishClose = () => {
    if (closed) return;
    closed = true;
    deactivateModal(modalEl);
  };

  const close = () => {
    finishClose();
  };

  const buildZip = () => buildHausmeisterZipBundle(store.entries, store.troubles, {
    appVersion: APP_VERSION,
    versionCode: APP_VERSION_CODE,
  });

  const saveZip = () => {
    if (busyAction) return;
    busyAction = true;
    try {
      const bytes = buildZip();
      if (window.AndroidBridge?.saveExport) {
        const b64 = uint8ToBase64(bytes);
        const saved = window.AndroidBridge.saveExport(HAUSMEISTER_ZIP_NAME, 'application/zip', b64);
        if (saved && String(saved).startsWith('Geteilt')) {
          onToast?.(String(saved), 'success');
        } else {
          onToast?.(`Hausmeister-Paket gespeichert: ${saved || HAUSMEISTER_ZIP_NAME}`, 'success');
        }
        return;
      }
      const blob = new Blob([bytes], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = HAUSMEISTER_ZIP_NAME;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      onToast?.('Hausmeister-Paket (.zip) heruntergeladen.', 'success');
    } catch (err) {
      onToast?.(`ZIP-Fehler: ${err.message}`, 'error');
    } finally {
      busyAction = false;
    }
  };

  const shareZip = async () => {
    if (busyAction) return;
    busyAction = true;
    try {
      const bytes = buildZip();
      const summary = `MapBuilder Hausmeister-Notizen (${store.entries.length}), Troubles-Log (${store.troubles.length}) & Screenshots im ZIP.`;
      if (window.AndroidBridge?.shareExport) {
        const b64 = uint8ToBase64(bytes);
        window.AndroidBridge.shareExport(HAUSMEISTER_ZIP_NAME, 'application/zip', b64, 'MapBuilder Hausmeister-Paket (.zip)', summary);
        return;
      }
      if (navigator.share && navigator.canShare) {
        const file = new File([bytes], HAUSMEISTER_ZIP_NAME, { type: 'application/zip' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ title: 'MapBuilder Hausmeister-Paket (.zip)', text: summary, files: [file] });
          return;
        }
      }
      busyAction = false;
      saveZip();
    } catch (err) {
      if (err?.name !== 'AbortError') {
        onToast?.('Teilen nicht verfügbar — ZIP wird stattdessen gespeichert.', 'info');
        busyAction = false;
        saveZip();
      }
    } finally {
      busyAction = false;
    }
  };

  const persistFallbackOrToast = (nextStore, fallbackMessage) => {
    const ok = writeLocalFallback(nextStore);
    if (!ok) {
      onToast?.('Lokaler Speicher ist voll — bitte Anhänge entfernen oder ZIP sichern.', 'error');
      return false;
    }
    if (fallbackMessage) onToast?.(fallbackMessage, 'info');
    return true;
  };

  const render = () => {
    const hadFocus = modalEl.contains(document.activeElement) && document.activeElement !== modalEl;
    const screenshotTotal = store.entries.reduce((sum, e) => sum + (e.attachments?.length || 0), 0);
    const troublesCount = store.troubles.length;

    let bodyHtml = '';

    if (loading) {
      bodyHtml = `
        <div class="hm-loading" role="status" aria-live="polite">
          <span class="hm-spinner" aria-hidden="true"></span>
          <span>Hausmeister wird geladen…</span>
        </div>`;
    } else if (subView === 'preview') {
      const notesTxt = formatHausmeisterNotesText(store.entries, { appVersion: APP_VERSION, versionCode: APP_VERSION_CODE });
      const troublesTxt = formatTroublesLogText(store.troubles, { appVersion: APP_VERSION, versionCode: APP_VERSION_CODE });
      bodyHtml = `
        <div class="hm-subview">
          <div class="hm-subview-bar">
            <strong>Bericht-Voransicht (.zip Inhalt)</strong>
            <button type="button" class="chip" id="hm-back-chat">${icon('arrow-left', { size: 14 })} Zurück zum Chat</button>
          </div>
          <p class="section-subtitle">hausmeister-notizen.txt</p>
          <pre class="hm-code-preview">${esc(notesTxt)}</pre>
          <p class="section-subtitle">troubles-log.txt (${troublesCount})</p>
          <pre class="hm-code-preview">${esc(troublesTxt)}</pre>
          <div class="row-2">
            <button type="button" class="secondary-btn" id="hm-prev-save">${icon('download', { size: 15 })} Als ZIP speichern</button>
            <button type="button" class="primary-btn" id="hm-prev-share">${icon('share', { size: 15 })} ZIP teilen</button>
          </div>
        </div>`;
    } else if (subView === 'clear') {
      bodyHtml = `
        <div class="hm-subview">
          <div class="hm-subview-bar">
            <strong>Hausmeister leeren?</strong>
            <button type="button" class="chip" id="hm-back-chat">Abbrechen</button>
          </div>
          <p class="helper-text">Wähle aus, was gelöscht werden soll:</p>
          <div class="layer-row"><label><input id="hm-clr-notes" type="checkbox" checked><span>Notizen</span></label><span class="layer-count">${store.entries.length}</span></div>
          <div class="layer-row"><label><input id="hm-clr-shots" type="checkbox" checked><span>Bilder &amp; Screenshots</span></label><span class="layer-count">${screenshotTotal}</span></div>
          <div class="layer-row"><label><input id="hm-clr-troubles" type="checkbox" checked><span>Troubles-Log</span></label><span class="layer-count">${troublesCount}</span></div>
          <div class="row-2 section-gap">
            <button type="button" class="secondary-btn" id="hm-clr-cancel">Behalten</button>
            <button type="button" class="danger-btn" id="hm-clr-confirm">Leeren</button>
          </div>
        </div>`;
    } else if (subView === 'edit' && editingEntry) {
      bodyHtml = `
        <div class="hm-subview">
          <div class="hm-subview-bar">
            <strong>Notiz bearbeiten</strong>
            <span class="badge">${esc(editingEntry.screen)}</span>
          </div>
          <textarea id="hm-edit-text" rows="5" maxlength="${MAX_NOTE_LENGTH}">${esc(editDraft)}</textarea>
          <div class="row-2">
            <button type="button" class="secondary-btn" id="hm-edit-cancel">Abbrechen</button>
            <button type="button" class="primary-btn" id="hm-edit-save">Speichern</button>
          </div>
        </div>`;
    } else {
      const chatListHtml = store.entries.length === 0
        ? `<div class="hm-empty">
            <strong>Hausmeister-Notizbuch</strong>
            <p>Halte Bugs, Stil-Wünsche oder Layout-Auffälligkeiten direkt hier fest. Du kannst die aktuelle Karte mit einem Klick als Screenshot anhängen oder Fotos hochladen.</p>
            <p class="helper-text">Aktueller Bereich: <strong>${esc(originScreen)}</strong> · Troubles im Log: <strong>${troublesCount}</strong></p>
          </div>`
        : store.entries.map((entry) => {
            const atts = Array.isArray(entry.attachments) ? entry.attachments : [];
            const attHtml = atts.length > 0
              ? `<div class="hm-att-row">${atts.map((att, idx) => {
                  const ref = hausmeisterZipAttachmentRef(entry.id, idx, att);
                  return `
                  <div class="hm-att-thumb">
                    <img src="${esc(att.dataUrl)}" alt="${esc(ref)}">
                    <span>${esc(ref.split('/').pop())}</span>
                  </div>`;
                }).join('')}</div>`
              : '';
            const replyHtml = store.showReplies
              ? `<div class="hm-reply-bubble">
                  <div class="hm-reply-head">Hausmeister</div>
                  <div>${esc(hausmeisterReplyFor(entry.id))}</div>
                </div>`
              : '';
            return `
              <div class="hm-thread-item">
                <div class="hm-user-bubble">
                  <div class="hm-bubble-meta">
                    <span class="badge">${esc(entry.screen)}</span>
                    <span class="mono">${formatGermanTimestamp(entry.created_at)}</span>
                    <div class="hm-bubble-actions">
                      <button type="button" class="hm-mini-btn" data-hm-edit="${esc(entry.id)}" title="Bearbeiten" aria-label="Notiz bearbeiten">${icon('pencil', { size: 14 })}</button>
                      <button type="button" class="hm-mini-btn danger" data-hm-del="${esc(entry.id)}" title="Löschen" aria-label="Notiz löschen">${icon('trash', { size: 14 })}</button>
                    </div>
                  </div>
                  <div class="hm-bubble-text">${esc(entry.text)}</div>
                  ${attHtml}
                </div>
                ${replyHtml}
              </div>`;
          }).join('');

      const pendingHtml = pendingAttachments.length > 0
        ? `<div class="hm-pending-row">${pendingAttachments.map((att, idx) => `
            <div class="hm-pending-chip">
              <img src="${esc(att.dataUrl)}" alt="${esc(att.name || 'Anhang')}">
              <button type="button" data-hm-rm-pending="${idx}" title="Entfernen" aria-label="Anhang entfernen">${icon('x', { size: 11 })}</button>
            </div>`).join('')}</div>`
        : '';

      const menuHtml = menuOpen
        ? `<div class="hm-popover" role="menu">
            <button type="button" role="menuitem" id="hm-menu-preview">Bericht-Voransicht</button>
            <button type="button" role="menuitem" id="hm-menu-replies">Hausmeister-Antworten: ${store.showReplies ? 'An' : 'Aus'}</button>
            <button type="button" role="menuitem" id="hm-menu-share">ZIP-Paket teilen</button>
          </div>`
        : '';

      bodyHtml = `
        <div class="hm-context-bar">
          <span class="hm-context-text">Loggt mit: <strong>${esc(originScreen)}</strong></span>
          ${(store.entries.length > 0 || troublesCount > 0) ? `<button type="button" class="chip" id="hm-open-clear">Leeren</button>` : ''}
        </div>
        <div class="hm-chat-scroll" id="hm-chat-scroll">${chatListHtml}</div>
        <div class="hm-composer-wrap">
          <div class="hm-zip-summary">ZIP: ${store.entries.length} Notizen · ${screenshotTotal} Screenshots · ${troublesCount} Troubles</div>
          ${pendingHtml}
          <div class="hm-composer-row">
            <div class="hm-menu-anchor">
              <button type="button" class="icon-btn" id="hm-menu-btn" title="Hausmeister-Menü" aria-label="Hausmeister-Menü" aria-expanded="${menuOpen ? 'true' : 'false'}">${icon('more', { size: 17 })}</button>
              ${menuHtml}
            </div>
            <input id="hm-input" type="text" maxlength="${MAX_NOTE_LENGTH}" placeholder="Was ist dir aufgefallen? …" value="${esc(draftText)}" aria-label="Hausmeister-Notiz">
            <button type="button" class="icon-btn" id="hm-snap-map" title="Aktuelle Karte als Screenshot anhängen" aria-label="Aktuelle Karte als Screenshot anhängen">${icon('camera', { size: 17 })}</button>
            <label class="icon-btn" title="Foto oder Screenshot aus Dateien anhängen" aria-label="Foto oder Screenshot anhängen">
              <input id="hm-file-input" type="file" accept="image/*" class="hidden">
              ${icon('paperclip', { size: 17 })}
            </label>
            <button type="button" class="primary-btn compact" id="hm-send-btn" title="Senden" aria-label="Notiz senden">${icon('send', { size: 15 })}</button>
          </div>
        </div>`;
    }

    modalEl.innerHTML = `
      <div class="modal-card hm-modal-card">
        <div class="modal-header">
          <h2 id="hausmeister-title">${icon('compass', { size: 18 })} Hausmeister</h2>
          <div class="modal-header-actions">
            <button type="button" class="icon-btn" id="hm-hdr-share" title="ZIP-Paket teilen" aria-label="ZIP-Paket teilen">${icon('share', { size: 16 })}</button>
            <button type="button" class="icon-btn" id="hm-hdr-save" title="Als ZIP speichern" aria-label="Als ZIP speichern">${icon('download', { size: 16 })}</button>
            <button type="button" class="icon-btn" id="hm-close-btn" aria-label="Schließen">${icon('x', { size: 18 })}</button>
          </div>
        </div>
        ${bodyHtml}
      </div>`;

    // Wire common header actions
    modalEl.querySelector('#hm-close-btn').onclick = close;
    modalEl.querySelector('#hm-hdr-share').onclick = shareZip;
    modalEl.querySelector('#hm-hdr-save').onclick = saveZip;
    modalEl.onclick = (e) => { if (e.target === modalEl) close(); };

    // Scroll chat to bottom
    const scroller = modalEl.querySelector('#hm-chat-scroll');
    if (scroller) scroller.scrollTop = scroller.scrollHeight;

    // Subview handlers
    const backBtn = modalEl.querySelector('#hm-back-chat');
    if (backBtn) backBtn.onclick = () => { menuOpen = false; subView = 'chat'; editingEntry = null; render(); };
    const prevSave = modalEl.querySelector('#hm-prev-save');
    if (prevSave) prevSave.onclick = saveZip;
    const prevShare = modalEl.querySelector('#hm-prev-share');
    if (prevShare) prevShare.onclick = shareZip;

    const clrCancel = modalEl.querySelector('#hm-clr-cancel');
    if (clrCancel) clrCancel.onclick = () => { subView = 'chat'; render(); };
    const clrConfirm = modalEl.querySelector('#hm-clr-confirm');
    if (clrConfirm) {
      clrConfirm.onclick = async () => {
        if (busyAction) return;
        busyAction = true;
        clrConfirm.disabled = true;
        const opts = {
          clearNotes: modalEl.querySelector('#hm-clr-notes').checked,
          clearScreenshots: modalEl.querySelector('#hm-clr-shots').checked,
          clearTroubles: modalEl.querySelector('#hm-clr-troubles').checked,
        };
        try {
          store = await api.clearHausmeister(opts);
        } catch {
          const next = structuredClone(store);
          if (opts.clearNotes) next.entries = [];
          else if (opts.clearScreenshots) next.entries = next.entries.map((e) => ({ ...e, attachments: [] }));
          if (opts.clearTroubles) next.troubles = [];
          if (!persistFallbackOrToast(next, null)) {
            busyAction = false;
            if (!closed) render();
            return;
          }
          store = next;
        }
        busyAction = false;
        subView = 'chat';
        onToast?.('Hausmeister bereinigt.', 'info');
        if (!closed) render();
      };
    }

    const editCancel = modalEl.querySelector('#hm-edit-cancel');
    if (editCancel) editCancel.onclick = () => { subView = 'chat'; editingEntry = null; render(); };
    const editText = modalEl.querySelector('#hm-edit-text');
    if (editText) editText.oninput = () => { editDraft = editText.value; };
    const editSave = modalEl.querySelector('#hm-edit-save');
    if (editSave && editingEntry) {
      editSave.onclick = async () => {
        if (busyAction) return;
        const nextText = (editingEntry.id === null || editingEntry.id === undefined ? editDraft : (editText?.value ?? editDraft)).trim();
        if (!nextText) return;
        busyAction = true;
        editSave.disabled = true;
        const entryId = editingEntry.id;
        try {
          const res = await api.updateHausmeisterNote(entryId, nextText.slice(0, MAX_NOTE_LENGTH));
          store = res.state;
        } catch {
          const next = structuredClone(store);
          next.entries = next.entries.map((e) => (e.id === entryId ? { ...e, text: nextText.slice(0, MAX_NOTE_LENGTH) } : e));
          if (!persistFallbackOrToast(next, null)) {
            busyAction = false;
            if (!closed) render();
            return;
          }
          store = next;
        }
        busyAction = false;
        subView = 'chat';
        editingEntry = null;
        if (!closed) render();
      };
    }

    // Main chat view handlers
    const openClear = modalEl.querySelector('#hm-open-clear');
    if (openClear) openClear.onclick = () => { subView = 'clear'; render(); };

    modalEl.querySelectorAll('[data-hm-edit]').forEach((btn) => {
      btn.onclick = () => {
        const id = Number(btn.dataset.hmEdit);
        editingEntry = store.entries.find((e) => Number(e.id) === id);
        if (editingEntry) {
          editDraft = editingEntry.text;
          subView = 'edit';
          render();
        }
      };
    });

    modalEl.querySelectorAll('[data-hm-del]').forEach((btn) => {
      btn.onclick = async () => {
        if (busyAction) return;
        const id = Number(btn.dataset.hmDel);
        const entry = store.entries.find((e) => Number(e.id) === id);
        const ok = await confirmDialog({
          title: 'Notiz löschen?',
          message: entry?.text ? `„${entry.text.slice(0, 120)}${entry.text.length > 120 ? '…' : ''}“ wird dauerhaft entfernt.` : 'Die Notiz wird dauerhaft entfernt.',
          confirmLabel: 'Löschen',
          cancelLabel: 'Behalten',
          danger: true,
        });
        if (!ok || closed) return;
        busyAction = true;
        try {
          const res = await api.deleteHausmeisterNote(id);
          store = res.state;
        } catch {
          const next = structuredClone(store);
          next.entries = next.entries.filter((e) => Number(e.id) !== id);
          if (!persistFallbackOrToast(next, null)) {
            busyAction = false;
            return;
          }
          store = next;
        }
        busyAction = false;
        if (!closed) render();
      };
    });

    modalEl.querySelectorAll('[data-hm-rm-pending]').forEach((btn) => {
      btn.onclick = () => {
        pendingAttachments.splice(Number(btn.dataset.hmRmPending), 1);
        render();
      };
    });

    const menuBtn = modalEl.querySelector('#hm-menu-btn');
    if (menuBtn) menuBtn.onclick = () => { menuOpen = !menuOpen; render(); };

    const mPrev = modalEl.querySelector('#hm-menu-preview');
    if (mPrev) mPrev.onclick = () => { menuOpen = false; subView = 'preview'; render(); };

    const mRep = modalEl.querySelector('#hm-menu-replies');
    if (mRep) {
      mRep.onclick = async () => {
        if (busyAction) return;
        menuOpen = false;
        busyAction = true;
        const nextVal = !store.showReplies;
        try {
          store = await api.setHausmeisterPrefs({ showReplies: nextVal });
        } catch {
          const next = structuredClone(store);
          next.showReplies = nextVal;
          if (!persistFallbackOrToast(next, null)) {
            busyAction = false;
            return;
          }
          store = next;
        }
        busyAction = false;
        if (!closed) render();
      };
    }

    const mShare = modalEl.querySelector('#hm-menu-share');
    if (mShare) mShare.onclick = () => { menuOpen = false; render(); shareZip(); };

    const inputEl = modalEl.querySelector('#hm-input');
    if (inputEl) {
      inputEl.oninput = () => { draftText = inputEl.value; };
      inputEl.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          submitNote();
        }
      };
    }

    const addAttachment = (att) => {
      if (pendingAttachments.length >= MAX_ATTACHMENTS) {
        onToast?.(`Maximal ${MAX_ATTACHMENTS} Anhänge pro Notiz.`, 'info');
        return false;
      }
      if (totalAttachmentsBytes([...pendingAttachments, att]) > MAX_TOTAL_ATTACHMENT_BYTES) {
        onToast?.('Anhänge sind zu groß (max. 14 MB). Bitte kleinere Bilder wählen.', 'error');
        return false;
      }
      pendingAttachments.push(att);
      return true;
    };

    const snapBtn = modalEl.querySelector('#hm-snap-map');
    if (snapBtn) {
      snapBtn.onclick = async () => {
        if (pendingAttachments.length >= MAX_ATTACHMENTS) {
          onToast?.(`Maximal ${MAX_ATTACHMENTS} Anhänge pro Notiz.`, 'info');
          return;
        }
        snapBtn.disabled = true;
        try {
          const dataUrl = captureMapScreenshot?.();
          if (!dataUrl) throw new Error('Kein Karten-Canvas verfügbar.');
          const att = await compressDataUrl(dataUrl, `karte-${Date.now()}.jpg`);
          if (addAttachment(att)) {
            onToast?.('Aktuelle Karte als Screenshot angehängt.', 'info');
            if (!closed) render();
          } else {
            snapBtn.disabled = false;
          }
        } catch (err) {
          snapBtn.disabled = false;
          onToast?.(err.message, 'error');
        }
      };
    }

    const fileInput = modalEl.querySelector('#hm-file-input');
    if (fileInput) {
      fileInput.onchange = async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        if (pendingAttachments.length >= MAX_ATTACHMENTS) {
          onToast?.(`Maximal ${MAX_ATTACHMENTS} Anhänge pro Notiz.`, 'info');
          fileInput.value = '';
          return;
        }
        try {
          const att = await resizeImageFile(file);
          if (addAttachment(att)) {
            if (!closed) render();
          } else {
            fileInput.value = '';
          }
        } catch (err) {
          fileInput.value = '';
          onToast?.(err.message, 'error');
        }
      };
    }

    const submitNote = async () => {
      if (busyAction) return;
      const text = (draftText || '').trim().slice(0, MAX_NOTE_LENGTH);
      if (!text && pendingAttachments.length === 0) return;
      if (pendingAttachments.length > MAX_ATTACHMENTS) {
        onToast?.(`Maximal ${MAX_ATTACHMENTS} Anhänge pro Notiz.`, 'info');
        return;
      }
      if (totalAttachmentsBytes(pendingAttachments) > MAX_TOTAL_ATTACHMENT_BYTES) {
        onToast?.('Anhänge sind zu groß (max. 14 MB). Bitte kleinere Bilder wählen.', 'error');
        return;
      }
      const payload = { screen: originScreen, text, attachments: pendingAttachments.slice() };
      busyAction = true;
      const currentSend = modalEl.querySelector('#hm-send-btn');
      const currentInput = modalEl.querySelector('#hm-input');
      if (currentSend) currentSend.disabled = true;
      if (currentInput) currentInput.disabled = true;
      let nextStore = null;
      try {
        const res = await api.addHausmeisterNote(payload);
        nextStore = res.state;
      } catch {
        const next = structuredClone(store);
        const nextId = next.entries.reduce((m, e) => Math.max(m, Number(e.id) || 0), 0) + 1;
        next.entries.push({
          id: nextId,
          created_at: Date.now(),
          screen: originScreen,
          text: text || '(Screenshot angehängt)',
          attachments: payload.attachments,
        });
        if (!writeLocalFallback(next)) {
          busyAction = false;
          if (currentSend) currentSend.disabled = false;
          if (currentInput) currentInput.disabled = false;
          onToast?.('Lokaler Speicher ist voll — bitte Anhänge entfernen oder ZIP sichern.', 'error');
          return;
        }
        nextStore = next;
      }
      store = nextStore;
      draftText = '';
      pendingAttachments = [];
      busyAction = false;
      if (!closed) render();
    };

    const sendBtn = modalEl.querySelector('#hm-send-btn');
    if (sendBtn) sendBtn.onclick = submitNote;

    if (hadFocus && subView === 'chat' && !loading) {
      const nextInput = modalEl.querySelector('#hm-input');
      if (nextInput) {
        requestAnimationFrame(() => {
          if (!closed && document.activeElement === document.body) {
            try { nextInput.focus({ preventScroll: true }); } catch { /* ignore */ }
          }
        });
      }
    }
  };

  const handleBack = () => {
    if (loading) { close(); return; }
    if (menuOpen) { menuOpen = false; render(); return; }
    if (subView !== 'chat') { subView = 'chat'; editingEntry = null; render(); return; }
    close();
  };

  render();
  activateModal(modalEl, handleBack);

  try {
    store = await api.getHausmeister();
    if (!store || typeof store !== 'object') throw new Error('invalid');
  } catch {
    store = readLocalFallback();
  }
  loading = false;
  if (!closed) {
    render();
    const nextInput = modalEl.querySelector('#hm-input');
    if (nextInput) {
      try { nextInput.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
  }
}
