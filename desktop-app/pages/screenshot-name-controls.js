const cleanName = value => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
export function normalizeScreenshotName(value) { return [...cleanName(value)].slice(0, 120).join(''); }
export function screenshotDisplayLabel(number, name) { return `Screenshot ${number}${normalizeScreenshotName(name) ? ' — ' + normalizeScreenshotName(name) : ''}`; }

export function createScreenshotNameDialog({ onCommit, parent = document.body }) {
  const dialog = document.createElement('dialog'); dialog.className = 'workflow-dialog screenshot-name-dialog';
  const form = document.createElement('form'); form.method = 'dialog';
  const title = document.createElement('h2'); title.id = `screenshot-name-title-${crypto.randomUUID()}`; title.textContent = 'Rename screenshot';
  dialog.setAttribute('aria-labelledby', title.id);
  const context = document.createElement('p'); context.className = 'screenshot-name-context';
  const field = document.createElement('label'); field.className = 'field'; field.textContent = 'Name';
  const input = document.createElement('input'); input.type = 'text'; input.maxLength = 240; input.autocomplete = 'off'; input.setAttribute('aria-label', 'Screenshot name');
  field.append(input);
  const hint = document.createElement('p'); hint.className = 'screenshot-name-hint'; hint.textContent = 'Leave blank to use the screenshot number. The original page title and URL are kept.';
  const preview = document.createElement('output'); preview.className = 'screenshot-name-preview'; preview.setAttribute('aria-live', 'polite');
  const error = document.createElement('p'); error.className = 'field-error'; error.setAttribute('role', 'alert'); error.hidden = true;
  const actions = document.createElement('div'); actions.className = 'dialog-actions';
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'button ghost'; cancel.textContent = 'Cancel';
  const save = document.createElement('button'); save.type = 'submit'; save.className = 'button primary'; save.textContent = 'Save name'; actions.append(cancel, save);
  form.append(title, context, field, hint, preview, error, actions); dialog.append(form); parent.append(dialog);
  let target = null, saving = false;
  // Keep modal text editing, Escape and paste local to this dialog; the editor's
  // annotation/Measure shortcuts and image-paste handler must not run beneath it.
  dialog.addEventListener('keydown', event => event.stopPropagation());
  dialog.addEventListener('paste', event => event.stopPropagation());
  function validate() {
    const tooLong = [...cleanName(input.value)].length > 120;
    input.setAttribute('aria-invalid', String(tooLong)); save.disabled = saving || tooLong;
    error.textContent = tooLong ? 'Use 120 characters or fewer.' : ''; error.hidden = !tooLong;
    preview.textContent = target ? screenshotDisplayLabel(target.number, input.value) : '';
    return !tooLong;
  }
  function close() { if (saving) return false; if (dialog.open) dialog.close('cancel'); target = null; return true; }
  input.addEventListener('input', validate); cancel.addEventListener('click', close);
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); else target = null; });
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (!target || saving || !validate()) return;
    const selected = target, name = normalizeScreenshotName(input.value);
    saving = true; save.disabled = cancel.disabled = input.disabled = true;
    try { const result = await onCommit(selected.id, name); if (result === false) throw new Error('Could not rename this screenshot. Try again.'); dialog.close('saved'); target = null; }
    catch (reason) { error.textContent = reason?.message || 'Could not rename this screenshot. Try again.'; error.hidden = false; }
    finally { saving = false; save.disabled = cancel.disabled = input.disabled = false; }
  });
  function open({ id, number, name = '', pageTitle = '' }) {
    if (saving || !id) return false;
    target = { id, number };
    input.value = normalizeScreenshotName(name); input.placeholder = `e.g. Calendar — desktop`;
    context.textContent = `Screenshot ${number}${pageTitle ? ' · Original: ' + [...String(pageTitle)].slice(0, 200).join('') : ''}`;
    validate(); if (!dialog.open) dialog.showModal(); input.focus(); input.select(); return true;
  }
  return { element: dialog, open, close };
}
