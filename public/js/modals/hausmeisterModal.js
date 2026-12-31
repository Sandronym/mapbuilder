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
import { api } from '../api.js';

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

function resizeImageFile(file, maxW = 1280) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxW / Math.max(1, img.width));
        const w = Math.max(16, Math.round(img.width * scale));
        const h = Math.max(16, Math.round(img.height * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        const isPng = file.type === 'image/png';
        const mimeType = isPng ? 'image/png' : 'image/jpeg';
        const dataUrl = c.toDataURL(mimeType, isPng ? undefined : 0.86);
        resolve({ name: file.name || (isPng ? 'screenshot.png' : 'foto.jpg'), mimeType, dataUrl });
      };
      img.onerror = () => reject(new Error('Bild konnte nicht gelesen werden.'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
    reader.readAsDataURL(file);
  });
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
  } catch {
    // ignore storage quota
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
  modalEl.classList.remove('hidden');

  let store = { entries: [], troubles: [], showReplies: true };
  try {
    store = await api.getHausmeister();
  } catch {
    store = readLocalFallback();
  }

  let draftText = '';
  let pendingAttachments = [];
  let subView = 'chat'; // 'chat' | 'preview' | 'clear' | 'edit'
  let editingEntry = null;
  let editDraft = '';
  let menuOpen = false;

  const close = () => modalEl.classList.add('hidden');

  const buildZip = () => buildHausmeisterZipBundle(store.entries, store.troubles, { appVersion: '1.1.0', versionCode: 2 });

  const saveZip = () => {
    try {
      const bytes = buildZip();
      if (window.AndroidBridge?.saveExport) {
        const b64 = uint8ToBase64(bytes);
        const saved = window.AndroidBridge.saveExport(HAUSMEISTER_ZIP_NAME, 'application/zip', b64);
        onToast?.(`Hausmeister-Paket gespeichert: ${saved || HAUSMEISTER_ZIP_NAME}`, 'success');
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
    }
  };

  const shareZip = async () => {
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
      saveZip();
    } catch (err) {
      if (err?.name !== 'AbortError') {
        onToast?.(`Teilen nicht verfügbar — ZIP wird stattdessen gespeichert.`, 'info');
        saveZip();
      }
    }
  };

  const render = () => {
    const screenshotTotal = store.entries.reduce((sum, e) => sum + (e.attachments?.length || 0), 0);
    const troublesCount = store.troubles.length;

    let bodyHtml = '';

    if (subView === 'preview') {
      const notesTxt = formatHausmeisterNotesText(store.entries, { appVersion: '1.1.0', versionCode: 2 });
      const troublesTxt = formatTroublesLogText(store.troubles, { appVersion: '1.1.0', versionCode: 2 });
      bodyHtml = `
        <div class="hm-subview">
          <div class="hm-subview-bar">
            <strong>Bericht-Voransicht (.zip Inhalt)</strong>
            <button type="button" class="chip" id="hm-back-chat">Zurück zum Chat</button>
          </div>
          <p class="section-subtitle">hausmeister-notizen.txt</p>
          <pre class="hm-code-preview">${esc(notesTxt)}</pre>
          <p class="section-subtitle">troubles-log.txt (${troublesCount})</p>
          <pre class="hm-code-preview">${esc(troublesTxt)}</pre>
          <div class="row-2">
            <button type="button" class="secondary-btn" id="hm-prev-save">Als ZIP speichern</button>
            <button type="button" class="primary-btn" id="hm-prev-share">ZIP teilen</button>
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
          <label class="layer-row"><label><input id="hm-clr-notes" type="checkbox" checked><span>Notizen</span></label><span class="layer-count">${store.entries.length}</span></label>
          <label class="layer-row"><label><input id="hm-clr-shots" type="checkbox" checked><span>Bilder &amp; Screenshots</span></label><span class="layer-count">${screenshotTotal}</span></label>
          <label class="layer-row"><label><input id="hm-clr-troubles" type="checkbox" checked><span>Troubles-Log</span></label><span class="layer-count">${troublesCount}</span></label>
          <div class="row-2" style="margin-top:6px;">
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
          <textarea id="hm-edit-text" rows="5">${esc(editDraft)}</textarea>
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
              ? `<div class="hm-att-row">${atts.map((att, idx) => `
                  <div class="hm-att-thumb">
                    <img src="${att.dataUrl}" alt="${esc(hausmeisterZipAttachmentRef(entry.id, idx, att))}">
                    <span>${esc(hausmeisterZipAttachmentRef(entry.id, idx, att).split('/').pop())}</span>
                  </div>`).join('')}</div>`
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
                    <span class="mono" style="font-size:10px;color:var(--text-dim)">${formatGermanTimestamp(entry.created_at)}</span>
                    <div class="hm-bubble-actions">
                      <button type="button" class="hm-mini-btn" data-hm-edit="${entry.id}" title="Bearbeiten">✎</button>
                      <button type="button" class="hm-mini-btn danger" data-hm-del="${entry.id}" title="Löschen">×</button>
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
              <img src="${att.dataUrl}" alt="">
              <button type="button" data-hm-rm-pending="${idx}" title="Entfernen">×</button>
            </div>`).join('')}</div>`
        : '';

      const menuHtml = menuOpen
        ? `<div class="hm-popover">
            <button type="button" id="hm-menu-preview">Bericht-Voransicht</button>
            <button type="button" id="hm-menu-replies">Hausmeister-Antworten: ${store.showReplies ? 'An' : 'Aus'}</button>
            <button type="button" id="hm-menu-share">ZIP-Paket teilen</button>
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
              <button type="button" class="icon-btn" id="hm-menu-btn" title="Hausmeister-Menü">⋮</button>
              ${menuHtml}
            </div>
            <input id="hm-input" type="text" placeholder="Was ist dir aufgefallen? …" value="${esc(draftText)}">
            <button type="button" class="icon-btn" id="hm-snap-map" title="Aktuelle Karte als Screenshot anhängen">
              <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2.5" y="4.5" width="15" height="11" rx="2"/><circle cx="10" cy="10" r="2.8"/><path d="M6.5 4.5l1.2-1.8h4.6l1.2 1.8"/></svg>
            </button>
            <label class="icon-btn" title="Foto oder Screenshot aus Dateien anhängen" style="cursor:pointer;">
              <input id="hm-file-input" type="file" accept="image/*" class="hidden">
              <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M13.5 6.5l-5.8 5.8a2 2 0 1 0 2.8 2.8l6.2-6.2a3.5 3.5 0 0 0-5-5L5.2 10.4a5 5 0 0 0 7.1 7.1l5.2-5.2"/></svg>
            </label>
            <button type="button" class="primary-btn compact" id="hm-send-btn">Senden</button>
          </div>
        </div>`;
    }

    modalEl.innerHTML = `
      <div class="modal-card hm-modal-card">
        <div class="modal-header">
          <div style="display:flex;align-items:center;gap:8px;">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="var(--accent)" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
            <h2 id="hausmeister-title">Hausmeister</h2>
          </div>
          <div style="display:flex;align-items:center;gap:5px;">
            <button type="button" class="icon-btn" id="hm-hdr-share" title="ZIP-Paket teilen">
              <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="14.5" cy="4.5" r="2"/><circle cx="5.5" cy="10" r="2"/><circle cx="14.5" cy="15.5" r="2"/><line x1="7.3" y1="9" x2="12.7" y2="5.5"/><line x1="7.3" y1="11" x2="12.7" y2="14.5"/></svg>
            </button>
            <button type="button" class="icon-btn" id="hm-hdr-save" title="Als ZIP speichern">
              <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M10 3v9m0 0l-3.5-3.5M10 12l3.5-3.5M4 15.5h12"/></svg>
            </button>
            <button type="button" class="icon-btn" id="hm-close-btn" aria-label="Schließen">×</button>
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
    if (backBtn) backBtn.onclick = () => { subView = 'chat'; render(); };
    const prevSave = modalEl.querySelector('#hm-prev-save');
    if (prevSave) prevSave.onclick = saveZip;
    const prevShare = modalEl.querySelector('#hm-prev-share');
    if (prevShare) prevShare.onclick = shareZip;

    const clrCancel = modalEl.querySelector('#hm-clr-cancel');
    if (clrCancel) clrCancel.onclick = () => { subView = 'chat'; render(); };
    const clrConfirm = modalEl.querySelector('#hm-clr-confirm');
    if (clrConfirm) {
      clrConfirm.onclick = async () => {
        const opts = {
          clearNotes: modalEl.querySelector('#hm-clr-notes').checked,
          clearScreenshots: modalEl.querySelector('#hm-clr-shots').checked,
          clearTroubles: modalEl.querySelector('#hm-clr-troubles').checked,
        };
        try {
          store = await api.clearHausmeister(opts);
        } catch {
          if (opts.clearNotes) store.entries = [];
          else if (opts.clearScreenshots) store.entries = store.entries.map((e) => ({ ...e, attachments: [] }));
          if (opts.clearTroubles) store.troubles = [];
          writeLocalFallback(store);
        }
        subView = 'chat';
        onToast?.('Hausmeister bereinigt.', 'info');
        render();
      };
    }

    const editCancel = modalEl.querySelector('#hm-edit-cancel');
    if (editCancel) editCancel.onclick = () => { subView = 'chat'; editingEntry = null; render(); };
    const editSave = modalEl.querySelector('#hm-edit-save');
    if (editSave && editingEntry) {
      editSave.onclick = async () => {
        const nextText = modalEl.querySelector('#hm-edit-text').value.trim();
        if (!nextText) return;
        try {
          const res = await api.updateHausmeisterNote(editingEntry.id, nextText);
          store = res.state;
        } catch {
          store.entries = store.entries.map((e) => (e.id === editingEntry.id ? { ...e, text: nextText } : e));
          writeLocalFallback(store);
        }
        subView = 'chat';
        editingEntry = null;
        render();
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
        const id = Number(btn.dataset.hmDel);
        try {
          const res = await api.deleteHausmeisterNote(id);
          store = res.state;
        } catch {
          store.entries = store.entries.filter((e) => Number(e.id) !== id);
          writeLocalFallback(store);
        }
        render();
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
        menuOpen = false;
        const nextVal = !store.showReplies;
        try {
          store = await api.setHausmeisterPrefs({ showReplies: nextVal });
        } catch {
          store.showReplies = nextVal;
          writeLocalFallback(store);
        }
        render();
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

    const snapBtn = modalEl.querySelector('#hm-snap-map');
    if (snapBtn) {
      snapBtn.onclick = () => {
        try {
          const dataUrl = captureMapScreenshot?.();
          if (!dataUrl) throw new Error('Kein Karten-Canvas verfügbar.');
          pendingAttachments.push({ name: `karte-${Date.now()}.png`, mimeType: 'image/png', dataUrl });
          onToast?.('Aktuelle Karte als Screenshot angehängt.', 'info');
          render();
        } catch (err) {
          onToast?.(err.message, 'error');
        }
      };
    }

    const fileInput = modalEl.querySelector('#hm-file-input');
    if (fileInput) {
      fileInput.onchange = async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        try {
          const att = await resizeImageFile(file);
          pendingAttachments.push(att);
          render();
        } catch (err) {
          onToast?.(err.message, 'error');
        }
      };
    }

    const submitNote = async () => {
      const text = (draftText || '').trim();
      if (!text && pendingAttachments.length === 0) return;
      const payload = { screen: originScreen, text, attachments: pendingAttachments.slice() };
      draftText = '';
      pendingAttachments = [];
      try {
        const res = await api.addHausmeisterNote(payload);
        store = res.state;
      } catch {
        const nextId = store.entries.reduce((m, e) => Math.max(m, Number(e.id) || 0), 0) + 1;
        store.entries.push({
          id: nextId,
          created_at: Date.now(),
          screen: originScreen,
          text: text || '(Screenshot angehängt)',
          attachments: payload.attachments,
        });
        writeLocalFallback(store);
      }
      render();
    };

    const sendBtn = modalEl.querySelector('#hm-send-btn');
    if (sendBtn) sendBtn.onclick = submitNote;
  };

  render();
}
