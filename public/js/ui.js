// Shared UI helpers: element builder, toasts, form dialogs and confirm dialogs.
// Dialogs use the native <dialog> element, which gives focus trapping, Escape-to-close
// and focus return for free. User data is always inserted with textContent, never innerHTML.

import { ApiError, api, isAbort } from './api.js';

/** createElement shorthand: el('button', { class: 'btn', type: 'button' }, 'Save') */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

// ---------- toasts ----------

let toastRegion;
export function toast(message, kind = 'info') {
  if (!toastRegion) {
    toastRegion = el('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastRegion);
  }
  const item = el('div', { class: `toast toast-${kind}` }, message);
  toastRegion.append(item);
  setTimeout(() => item.remove(), kind === 'error' ? 6000 : 3500);
}

export function showError(err) {
  if (isAbort(err)) return;
  toast(err instanceof ApiError ? err.message : 'Something went wrong', 'error');
  if (!(err instanceof ApiError)) console.error(err);
}

// ---------- dialogs ----------

function openDialog(content, { labelledBy, onClose } = {}) {
  const dialog = el('dialog', { class: 'dialog', 'aria-labelledby': labelledBy }, content);
  dialog.addEventListener('close', () => {
    onClose?.();
    dialog.remove();
  });
  // Click on the backdrop (outside the dialog box) closes it.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close('cancel');
  });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

let dialogCount = 0;

/**
 * A form in a modal dialog.
 * fields: [{ name, label, type: 'text'|'textarea'|'select', value, required, options: [[value,label]], hint, rows, maxlength }]
 * onSubmit(values) may return a promise; an ApiError with `fields` shows inline errors and keeps the dialog open.
 */
export function formDialog({ title, fields, submitLabel = 'Save', onSubmit, description }) {
  const id = `dlg-${++dialogCount}`;
  const errorBox = el('p', { class: 'form-error', role: 'alert', hidden: true });

  const inputs = fields.map((f) => {
    const inputId = `${id}-${f.name}`;
    let input;
    if (f.type === 'textarea') {
      input = el('textarea', { id: inputId, name: f.name, rows: f.rows ?? 3, maxlength: f.maxlength, required: f.required, spellcheck: f.spellcheck ?? true });
      input.value = f.value ?? '';
    } else if (f.type === 'select') {
      input = el('select', { id: inputId, name: f.name }, f.options.map(([v, l]) => el('option', { value: v }, l)));
      input.value = f.value ?? f.options[0][0];
    } else {
      input = el('input', { id: inputId, name: f.name, type: 'text', maxlength: f.maxlength, required: f.required, autocomplete: 'off', placeholder: f.placeholder });
      input.value = f.value ?? '';
    }
    const errorEl = el('p', { class: 'field-error', id: `${inputId}-err`, hidden: true });
    input.setAttribute('aria-describedby', `${inputId}-err`);
    const wrapper = el('div', { class: 'field' },
      el('label', { for: inputId }, f.label, f.required ? el('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null),
      f.hint ? el('p', { class: 'hint' }, f.hint) : null,
      input,
      errorEl,
    );
    return { field: f, input, errorEl, wrapper };
  });

  const submitBtn = el('button', { class: 'btn btn-primary', type: 'submit' }, submitLabel);
  const cancelBtn = el('button', { class: 'btn', type: 'button', onclick: () => dialog.close('cancel') }, 'Cancel');

  const form = el('form', { class: 'dialog-form', novalidate: true },
    el('h2', { id: `${id}-title` }, title),
    description ? el('p', { class: 'muted' }, description) : null,
    errorBox,
    inputs.map((i) => i.wrapper),
    el('div', { class: 'dialog-actions' }, cancelBtn, submitBtn),
  );

  function clearErrors() {
    errorBox.hidden = true;
    for (const i of inputs) {
      i.errorEl.hidden = true;
      i.input.removeAttribute('aria-invalid');
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearErrors();
    const values = Object.fromEntries(inputs.map((i) => [i.field.name, i.input.value]));
    submitBtn.disabled = true;
    try {
      await onSubmit(values);
      dialog.close('ok');
    } catch (err) {
      if (err instanceof ApiError && err.fields) {
        let firstBad;
        for (const [key, message] of Object.entries(err.fields)) {
          const match = inputs.find((i) => i.field.name === key);
          if (match) {
            match.errorEl.textContent = typeof message === 'string' ? message : String(message);
            match.errorEl.hidden = false;
            match.input.setAttribute('aria-invalid', 'true');
            firstBad ??= match.input;
          }
        }
        errorBox.textContent = err.message;
        errorBox.hidden = false;
        (firstBad ?? inputs[0]?.input)?.focus();
      } else if (err instanceof ApiError) {
        errorBox.textContent = err.message;
        errorBox.hidden = false;
      } else {
        showError(err);
      }
    } finally {
      submitBtn.disabled = false;
    }
  });

  const dialog = openDialog(form, { labelledBy: `${id}-title` });
  inputs[0]?.input.focus();
  return dialog;
}

/** Resolves true if the user confirms, false otherwise. */
export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const id = `dlg-${++dialogCount}`;
    let result = false;
    const ok = el('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'button' }, confirmLabel);
    const cancel = el('button', { class: 'btn', type: 'button' }, 'Cancel');
    const box = el('div', { class: 'dialog-form' },
      el('h2', { id: `${id}-title` }, title),
      el('p', {}, message),
      el('div', { class: 'dialog-actions' }, cancel, ok),
    );
    const dialog = openDialog(box, { labelledBy: `${id}-title`, onClose: () => resolve(result) });
    ok.addEventListener('click', () => { result = true; dialog.close('ok'); });
    cancel.addEventListener('click', () => dialog.close('cancel'));
    cancel.focus();
  });
}

/** A read-only dialog with a Close button. `content` is a Node (or array of Nodes). */
export function infoDialog({ title, content }) {
  const id = `dlg-${++dialogCount}`;
  const closeBtn = el('button', { class: 'btn btn-primary', type: 'button' }, 'Close');
  const box = el('div', { class: 'dialog-form' },
    el('h2', { id: `${id}-title` }, title),
    content,
    el('div', { class: 'dialog-actions' }, closeBtn),
  );
  const dialog = openDialog(box, { labelledBy: `${id}-title` });
  closeBtn.addEventListener('click', () => dialog.close());
  closeBtn.focus();
}

export function formatDate(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

// ---------- topbar session status ----------

async function syncNavAuth() {
  const nav = document.querySelector('.topbar nav');
  if (!nav || window.location.pathname === '/' || window.location.pathname === '/index.html') return;

  try {
    const { data } = await api('/api/auth/me');
    const user = data?.user;
    if (!user) {
      window.location.assign(`/?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
      return;
    }

    const logoutBtn = el('button', { class: 'btn btn-sm', type: 'button' }, 'Sign out');
    logoutBtn.addEventListener('click', async () => {
      logoutBtn.disabled = true;
      try {
        await api('/api/auth/logout', { method: 'POST' });
        window.location.assign('/');
      } catch (err) {
        showError(err);
        logoutBtn.disabled = false;
      }
    });

    const badge = el('span', { class: 'nav-user' },
      el('span', { class: 'muted small' }, user.name),
      user.role === 'admin' ? el('span', { class: 'badge badge-prod' }, 'admin') : null,
      logoutBtn,
    );
    nav.append(badge);
  } catch {
    /* keep nav as-is on transient network failure */
  }
}

syncNavAuth();
