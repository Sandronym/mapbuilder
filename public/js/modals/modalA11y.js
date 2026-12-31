/**
 * Accessible modal stack: initial focus, Tab trap, Escape-to-close, focus
 * restore and a shared back handler for Android predictive back / hardware back.
 */

const openModals = [];
let lastFocused = null;
let keyHandlerInstalled = false;

function focusableElements(root) {
  const selector = [
    'button:not([disabled])',
    '[href]',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');
  return Array.from(root.querySelectorAll(selector)).filter((el) => {
    if (el.closest('.hidden')) return false;
    return el.getClientRects().length > 0;
  });
}

function onDocumentKeydown(e) {
  const modalEl = openModals[openModals.length - 1];
  if (!modalEl) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    if (typeof modalEl._close === 'function') modalEl._close();
    else modalEl.classList.add('hidden');
    return;
  }
  if (e.key === 'Tab') {
    const list = focusableElements(modalEl);
    if (list.length === 0) {
      e.preventDefault();
      return;
    }
    const first = list[0];
    const last = list[list.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !modalEl.contains(active))) {
      e.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!e.shiftKey && (active === last || !modalEl.contains(active))) {
      e.preventDefault();
      first.focus({ preventScroll: true });
    }
  }
}

/**
 * Register (or update the close callback of) an already visible modal element.
 * Focus moves into the dialog only on first activation so re-renders don't
 * steal focus from inputs.
 */
export function activateModal(modalEl, onClose) {
  if (!modalEl) return;
  const isNew = !openModals.includes(modalEl);
  if (isNew) {
    if (openModals.length === 0) {
      lastFocused = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    }
    openModals.push(modalEl);
    if (!keyHandlerInstalled) {
      document.addEventListener('keydown', onDocumentKeydown, true);
      keyHandlerInstalled = true;
    }
  }
  modalEl._close = onClose;
  modalEl.setAttribute('role', 'dialog');
  modalEl.setAttribute('aria-modal', 'true');
  if (!modalEl.hasAttribute('tabindex')) modalEl.setAttribute('tabindex', '-1');
  if (isNew) {
    requestAnimationFrame(() => {
      if (!openModals.includes(modalEl)) return;
      const target = modalEl.querySelector('[data-autofocus]') || focusableElements(modalEl)[0] || modalEl;
      try {
        target.focus({ preventScroll: true });
      } catch {
        // ignore focus errors on detached nodes
      }
    });
  }
}

export function deactivateModal(modalEl) {
  if (!modalEl) return;
  const idx = openModals.indexOf(modalEl);
  if (idx >= 0) openModals.splice(idx, 1);
  modalEl.classList.add('hidden');
  delete modalEl._close;
  if (openModals.length === 0) {
    if (keyHandlerInstalled) {
      document.removeEventListener('keydown', onDocumentKeydown, true);
      keyHandlerInstalled = false;
    }
    if (lastFocused && document.contains(lastFocused)) {
      try {
        lastFocused.focus({ preventScroll: true });
      } catch {
        // ignore
      }
    }
    lastFocused = null;
  }
}

export function isModalOpen(modalEl) {
  return openModals.includes(modalEl);
}

/**
 * Handle Android hardware/predictive back for any open modal (including the
 * dynamically created confirm dialog). Returns true when a modal consumed it.
 */
export function handleBackModal() {
  const modalEl = openModals[openModals.length - 1];
  if (!modalEl) return false;
  if (typeof modalEl._close === 'function') modalEl._close();
  else modalEl.classList.add('hidden');
  return true;
}

export function hasOpenModal() {
  return openModals.length > 0;
}
