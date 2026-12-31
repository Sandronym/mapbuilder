/**
 * Promise-based confirmation dialog. Replaces window.confirm(), which can be
 * unreliable or hidden inside Android WebView.
 */

import { icon } from '../icons.js';
import { activateModal, deactivateModal } from './modalA11y.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function confirmDialog({
  title = 'Bestätigen',
  message = '',
  confirmLabel = 'Bestätigen',
  cancelLabel = 'Abbrechen',
  danger = false,
} = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-backdrop confirm-backdrop';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'confirm-title');
    overlay.innerHTML = `
      <div class="modal-card confirm-card" role="document">
        <div class="modal-header">
          <h2 id="confirm-title">${esc(title)}</h2>
          <button type="button" class="icon-btn" data-confirm-cancel aria-label="Schließen">${icon('x', { size: 18 })}</button>
        </div>
        <div class="modal-body">
          <p class="confirm-message">${esc(message)}</p>
        </div>
        <div class="modal-footer">
          <div class="modal-footer-group modal-footer-end">
            <button type="button" class="secondary-btn" data-confirm-cancel>${esc(cancelLabel)}</button>
            <button type="button" class="${danger ? 'danger-btn' : 'primary-btn'}" data-confirm-ok data-autofocus>${esc(confirmLabel)}</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      deactivateModal(overlay);
      overlay.remove();
      resolve(value);
    };

    activeModalBinding(overlay, () => finish(false));
    overlay.querySelectorAll('[data-confirm-cancel]').forEach((btn) => {
      btn.onclick = () => finish(false);
    });
    overlay.querySelector('[data-confirm-ok]').onclick = () => finish(true);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) finish(false);
    });
  });
}

function activeModalBinding(overlay, onCancel) {
  activateModal(overlay, onCancel);
}
