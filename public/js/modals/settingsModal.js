/**
 * API & KI Einstellungen Modal.
 * Supports Gemini, OpenAI, Anthropic, and Custom OpenAI-Compatible endpoints.
 */

import { APP_VERSION, APP_VERSION_CODE } from '/shared/version.js';
import { api } from '../api.js';
import { icon } from '../icons.js';
import { confirmDialog } from './confirm.js';
import { activateModal, deactivateModal } from './modalA11y.js';

const MODEL_DEFAULTS = {
  gemini: { text: 'gemini-2.5-flash', vision: 'gemini-2.5-flash' },
  openai: { text: 'gpt-4o-mini', vision: 'gpt-4o' },
  anthropic: { text: 'claude-3-5-sonnet-latest', vision: 'claude-3-5-sonnet-latest' },
  custom: { text: 'gpt-4o-mini', vision: 'gpt-4o-mini' },
};

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function openSettingsModal(modalEl, state, { onSaved, onClosed, onToast } = {}) {
  if (!modalEl) return;

  let cfg = state.config || {};
  let busy = false;
  let closed = false;

  modalEl.classList.remove('hidden');

  const finish = (saved) => {
    if (closed) return;
    closed = true;
    deactivateModal(modalEl);
    onClosed?.(Boolean(saved));
  };

  const close = () => {
    if (busy) return;
    finish(false);
  };

  const render = () => {
    modalEl.innerHTML = `
      <div class="modal-card">
        <div class="modal-header">
          <h2 id="settings-title">${icon('sliders', { size: 18 })} API &amp; KI-Einstellungen</h2>
          <button id="modal-close-btn" class="icon-btn" type="button" aria-label="Schließen">${icon('x', { size: 18 })}</button>
        </div>
        <div class="modal-body">
          <p class="helper-text">
            Optionaler API-Schlüssel für <strong>KI-Text-to-Map</strong>, <strong>Vision-Vektorisierung</strong> und <strong>KI-Stil-Lernen</strong>.
            Alle Grundfunktionen laufen komplett lokal ohne API-Key. Schlüssel werden nur lokal in <code>data/config.local.json</code> (git-ignored) gespeichert.
          </p>
          <div class="field-row">
            <span>Status</span>
            <span class="badge ${cfg.configured ? 'ok' : ''}">${cfg.configured ? `Verbunden (${esc(cfg.maskedKey || 'Key aktiv')})` : 'Nicht konfiguriert'}</span>
          </div>
          <label class="field">Anbieter
            <select id="cfg-provider">
              <option value="gemini" ${cfg.provider === 'gemini' ? 'selected' : ''}>Google Gemini</option>
              <option value="openai" ${cfg.provider === 'openai' ? 'selected' : ''}>OpenAI</option>
              <option value="anthropic" ${cfg.provider === 'anthropic' ? 'selected' : ''}>Anthropic Claude</option>
              <option value="custom" ${cfg.provider === 'custom' ? 'selected' : ''}>OpenAI-kompatibel (Custom)</option>
            </select>
          </label>
          <label class="field">API-Schlüssel (leer lassen, um gespeicherten zu behalten)
            <input id="cfg-apikey" type="password" placeholder="${esc(cfg.configured ? (cfg.maskedKey || 'Key gespeichert') : 'sk-... oder AIza...')}" autocomplete="off" data-autofocus>
          </label>
          <div class="row-2">
            <label class="field">Text-Modell
              <input id="cfg-text-model" type="text" value="${esc(cfg.textModel || 'gemini-2.5-flash')}">
            </label>
            <label class="field">Vision-Modell
              <input id="cfg-vision-model" type="text" value="${esc(cfg.visionModel || 'gemini-2.5-flash')}">
            </label>
          </div>
          <label class="field ${cfg.provider === 'custom' ? '' : 'hidden'}" id="cfg-baseurl-wrap">Basis-URL (nur Custom)
            <input id="cfg-baseurl" type="url" placeholder="https://api.example.com/v1" value="${esc(cfg.customBaseUrl || '')}">
          </label>
          <div id="cfg-test-result" class="helper-text" role="status" aria-live="polite"></div>
          <p class="settings-version">MapBuilder ${esc(APP_VERSION)} · Build ${esc(APP_VERSION_CODE)}</p>
        </div>
        <div class="modal-footer">
          <div class="modal-footer-group">
            <button id="cfg-test-btn" type="button" class="secondary-btn">Verbindung testen</button>
            ${cfg.configured ? `<button id="cfg-clear-btn" type="button" class="danger-btn">Key löschen</button>` : ''}
          </div>
          <div class="modal-footer-group modal-footer-end">
            <button id="cfg-cancel-btn" type="button" class="secondary-btn">Abbrechen</button>
            <button id="cfg-save-btn" type="button" class="primary-btn">Speichern</button>
          </div>
        </div>
      </div>`;

    const providerEl = modalEl.querySelector('#cfg-provider');
    const apiKeyEl = modalEl.querySelector('#cfg-apikey');
    const textModelEl = modalEl.querySelector('#cfg-text-model');
    const visionModelEl = modalEl.querySelector('#cfg-vision-model');
    const baseUrlWrap = modalEl.querySelector('#cfg-baseurl-wrap');
    const baseUrlEl = modalEl.querySelector('#cfg-baseurl');
    const testBtn = modalEl.querySelector('#cfg-test-btn');
    const clearBtn = modalEl.querySelector('#cfg-clear-btn');
    const saveBtn = modalEl.querySelector('#cfg-save-btn');
    const cancelBtn = modalEl.querySelector('#cfg-cancel-btn');
    const closeBtn = modalEl.querySelector('#modal-close-btn');

    const setBusy = (next) => {
      busy = next;
      [testBtn, clearBtn, saveBtn, cancelBtn, closeBtn, providerEl, apiKeyEl, textModelEl, visionModelEl, baseUrlEl]
        .filter(Boolean)
        .forEach((el) => { el.disabled = next; });
      modalEl.classList.toggle('is-busy', next);
    };

    closeBtn.onclick = close;
    cancelBtn.onclick = close;
    modalEl.onclick = (e) => { if (e.target === modalEl) close(); };

    providerEl.onchange = () => {
      const p = providerEl.value;
      const defaults = MODEL_DEFAULTS[p] || MODEL_DEFAULTS.custom;
      textModelEl.value = defaults.text;
      visionModelEl.value = defaults.vision;
      baseUrlWrap.classList.toggle('hidden', p !== 'custom');
    };

    testBtn.onclick = async () => {
      if (busy) return;
      const out = modalEl.querySelector('#cfg-test-result');
      setBusy(true);
      out.classList.remove('is-success', 'is-error');
      out.textContent = 'Prüfe Verbindung...';
      try {
        const res = await api.testAI({
          provider: providerEl.value,
          apiKey: apiKeyEl.value.trim(),
          textModel: textModelEl.value.trim(),
          visionModel: visionModelEl.value.trim(),
          customBaseUrl: baseUrlEl.value.trim(),
        });
        out.classList.add('is-success');
        out.textContent = `Verbindung erfolgreich (${res.provider} / ${res.model}).`;
      } catch (err) {
        out.classList.add('is-error');
        out.textContent = `Fehler: ${err.message}`;
      } finally {
        setBusy(false);
      }
    };

    if (clearBtn) {
      clearBtn.onclick = async () => {
        if (busy) return;
        const ok = await confirmDialog({
          title: 'API-Schlüssel löschen?',
          message: 'Der gespeicherte Schlüssel wird entfernt. KI-Funktionen sind danach erst wieder nach Eingabe eines neuen Schlüssels verfügbar.',
          confirmLabel: 'Schlüssel löschen',
          cancelLabel: 'Behalten',
          danger: true,
        });
        if (!ok || closed) return;
        setBusy(true);
        try {
          const next = await api.saveConfig({ provider: providerEl.value, clearKey: true });
          state.config = next;
          cfg = next;
          onSaved?.(next);
          onToast?.('API-Schlüssel entfernt.', 'info');
          busy = false;
          finish(false);
        } catch (err) {
          setBusy(false);
          onToast?.(err.message, 'error');
        }
      };
    }

    saveBtn.onclick = async () => {
      if (busy) return;
      setBusy(true);
      try {
        const next = await api.saveConfig({
          provider: providerEl.value,
          apiKey: apiKeyEl.value.trim(),
          textModel: textModelEl.value.trim(),
          visionModel: visionModelEl.value.trim(),
          customBaseUrl: baseUrlEl.value.trim(),
        });
        state.config = next;
        cfg = next;
        onSaved?.(next);
        onToast?.('API-Einstellungen gespeichert.', 'success');
        busy = false;
        finish(Boolean(next?.configured));
      } catch (err) {
        setBusy(false);
        onToast?.(err.message, 'error');
      }
    };
  };

  render();
  activateModal(modalEl, close);
}
