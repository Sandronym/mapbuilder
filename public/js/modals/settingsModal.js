/**
 * API & KI Einstellungen Modal.
 * Supports Gemini, OpenAI, Anthropic, and Custom OpenAI-Compatible endpoints.
 */

import { api } from '../api.js';

const MODEL_DEFAULTS = {
  gemini: { text: 'gemini-2.5-flash', vision: 'gemini-2.5-flash' },
  openai: { text: 'gpt-4o-mini', vision: 'gpt-4o' },
  anthropic: { text: 'claude-3-5-sonnet-latest', vision: 'claude-3-5-sonnet-latest' },
  custom: { text: 'gpt-4o-mini', vision: 'gpt-4o-mini' },
};

export function openSettingsModal(modalEl, state, { onSaved, onToast }) {
  const cfg = state.config || {};
  modalEl.classList.remove('hidden');

  const render = () => {
    modalEl.innerHTML = `
      <div class="modal-card">
        <div class="modal-header">
          <h2 id="settings-title">API &amp; KI-Einstellungen</h2>
          <button id="modal-close-btn" class="icon-btn" type="button" aria-label="Schließen">×</button>
        </div>
        <div class="modal-body">
          <p class="helper-text">
            Optionaler API-Schlüssel für <strong>KI-Text-to-Map</strong>, <strong>Vision-Vektorisierung</strong> und <strong>KI-Stil-Lernen</strong>.
            Alle Grundfunktionen laufen komplett lokal ohne API-Key. Schlüssel werden nur serverseitig in <code>data/config.local.json</code> (git-ignored) gespeichert.
          </p>
          <div class="field-row">
            <span>Status</span>
            <span class="badge ${cfg.configured ? 'ok' : ''}">${cfg.configured ? `Verbunden (${cfg.maskedKey || 'Key aktiv'})` : 'Nicht konfiguriert'}</span>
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
            <input id="cfg-apikey" type="password" placeholder="${cfg.configured ? cfg.maskedKey : 'sk-... oder AIza...'}" autocomplete="off">
          </label>
          <div class="row-2">
            <label class="field">Text-Modell
              <input id="cfg-text-model" type="text" value="${cfg.textModel || 'gemini-2.5-flash'}">
            </label>
            <label class="field">Vision-Modell
              <input id="cfg-vision-model" type="text" value="${cfg.visionModel || 'gemini-2.5-flash'}">
            </label>
          </div>
          <label class="field ${cfg.provider === 'custom' ? '' : 'hidden'}" id="cfg-baseurl-wrap">Basis-URL (nur Custom)
            <input id="cfg-baseurl" type="url" placeholder="https://api.example.com/v1" value="${cfg.customBaseUrl || ''}">
          </label>
          <div id="cfg-test-result" class="helper-text"></div>
        </div>
        <div class="modal-footer">
          <div style="display:flex;gap:6px;">
            <button id="cfg-test-btn" type="button" class="secondary-btn">Verbindung testen</button>
            ${cfg.configured ? `<button id="cfg-clear-btn" type="button" class="danger-btn">Key löschen</button>` : ''}
          </div>
          <div style="display:flex;gap:6px;">
            <button id="cfg-cancel-btn" type="button" class="secondary-btn">Abbrechen</button>
            <button id="cfg-save-btn" type="button" class="primary-btn">Speichern</button>
          </div>
        </div>
      </div>`;

    const close = () => modalEl.classList.add('hidden');
    modalEl.querySelector('#modal-close-btn').onclick = close;
    modalEl.querySelector('#cfg-cancel-btn').onclick = close;
    modalEl.onclick = (e) => { if (e.target === modalEl) close(); };

    const providerEl = modalEl.querySelector('#cfg-provider');
    const textModelEl = modalEl.querySelector('#cfg-text-model');
    const visionModelEl = modalEl.querySelector('#cfg-vision-model');
    const baseUrlWrap = modalEl.querySelector('#cfg-baseurl-wrap');

    providerEl.onchange = () => {
      const p = providerEl.value;
      textModelEl.value = MODEL_DEFAULTS[p].text;
      visionModelEl.value = MODEL_DEFAULTS[p].vision;
      baseUrlWrap.classList.toggle('hidden', p !== 'custom');
    };

    modalEl.querySelector('#cfg-test-btn').onclick = async () => {
      const out = modalEl.querySelector('#cfg-test-result');
      out.textContent = 'Prüfe Verbindung...';
      try {
        const res = await api.testAI({
          provider: providerEl.value,
          apiKey: modalEl.querySelector('#cfg-apikey').value.trim(),
          textModel: textModelEl.value.trim(),
          visionModel: visionModelEl.value.trim(),
          customBaseUrl: modalEl.querySelector('#cfg-baseurl').value.trim(),
        });
        out.style.color = 'var(--success)';
        out.textContent = `Verbindung erfolgreich (${res.provider} / ${res.model}).`;
      } catch (err) {
        out.style.color = 'var(--danger)';
        out.textContent = `Fehler: ${err.message}`;
      }
    };

    const clearBtn = modalEl.querySelector('#cfg-clear-btn');
    if (clearBtn) {
      clearBtn.onclick = async () => {
        try {
          const next = await api.saveConfig({ provider: providerEl.value, clearKey: true });
          state.config = next;
          onSaved?.(next);
          onToast?.('API-Schlüssel entfernt.', 'info');
          close();
        } catch (err) {
          onToast?.(err.message, 'error');
        }
      };
    }

    modalEl.querySelector('#cfg-save-btn').onclick = async () => {
      try {
        const next = await api.saveConfig({
          provider: providerEl.value,
          apiKey: modalEl.querySelector('#cfg-apikey').value.trim(),
          textModel: textModelEl.value.trim(),
          visionModel: visionModelEl.value.trim(),
          customBaseUrl: modalEl.querySelector('#cfg-baseurl').value.trim(),
        });
        state.config = next;
        onSaved?.(next);
        onToast?.('API-Einstellungen gespeichert.', 'success');
        close();
      } catch (err) {
        onToast?.(err.message, 'error');
      }
    };
  };

  render();
}
