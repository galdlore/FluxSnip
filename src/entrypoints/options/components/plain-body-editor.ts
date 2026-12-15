import { astToRawPlainText, plainTextToHtml } from '@/core/html/ast';
import { sanitizeHtmlToAst } from '@/core/html/sanitize';
import { t } from '@/core/i18n';
import { MAX_BODY_HTML_BYTES, type Platform } from '@/core/types';
import type { BodyEditor } from './body-editor';

/**
 * Plain-text-only body editor for the "Other" platform tab.
 */
export function createPlainBodyEditor(): BodyEditor {
  const container = document.createElement('div');
  container.className = 'rich-body-editor';

  const changeListeners: Array<() => void> = [];

  const header = document.createElement('div');
  header.className = 'editor-header';

  const varSelect = document.createElement('select');
  varSelect.id = 'plain-var-insert-select';
  varSelect.className = 'toolbar-var-select';
  varSelect.setAttribute('aria-label', t('editor_insert_variable'));

  const defaultOpt = document.createElement('option');
  defaultOpt.value = '';
  defaultOpt.textContent = `+ ${t('editor_insert_variable')}`;
  varSelect.appendChild(defaultOpt);

  const vars = [
    { key: '{{date}}', label: t('options_var_date') },
    { key: '{{date:YYYY/MM/DD}}', label: t('options_var_date_custom') },
    { key: '{{time}}', label: t('options_var_time') },
    { key: '{{weekday}}', label: t('options_var_weekday') },
    { key: '{{cursor}}', label: t('options_var_cursor') },
  ];
  for (const v of vars) {
    const opt = document.createElement('option');
    opt.value = v.key;
    opt.textContent = `${v.key} (${v.label})`;
    varSelect.appendChild(opt);
  }

  const byteCounter = document.createElement('span');
  byteCounter.className = 'byte-counter';

  header.appendChild(varSelect);
  header.appendChild(byteCounter);

  const textarea = document.createElement('textarea');
  textarea.id = 'body-plain-textarea';
  textarea.className = 'plain-body-textarea';
  textarea.rows = 12;
  textarea.placeholder = t('editor_plain_placeholder');
  textarea.setAttribute('aria-label', t('options_template_body'));

  container.appendChild(header);
  container.appendChild(textarea);

  function updateByteCount() {
    const html = plainTextToHtml(textarea.value);
    const bytes = new TextEncoder().encode(html).length;
    const max = MAX_BODY_HTML_BYTES;
    byteCounter.textContent = `${(bytes / 1024).toFixed(1)} KB / ${(max / 1024).toFixed(0)} KB`;
    byteCounter.classList.toggle('error', bytes > max);
  }

  function notifyChange() {
    updateByteCount();
    for (const cb of changeListeners) cb();
  }

  varSelect.onchange = () => {
    const val = varSelect.value;
    if (!val) return;

    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? start;
    const before = textarea.value.slice(0, start);
    const after = textarea.value.slice(end);
    textarea.value = before + val + after;

    const nextPos = start + val.length;
    textarea.focus();
    try {
      textarea.setSelectionRange(nextPos, nextPos);
    } catch {
      // Ignore selection error
    }

    varSelect.value = '';
    notifyChange();
  };

  textarea.addEventListener('input', notifyChange);
  updateByteCount();

  return {
    element: container,
    getHtml() {
      return plainTextToHtml(textarea.value);
    },
    setHtml(html: string) {
      const ast = sanitizeHtmlToAst(html);
      textarea.value = astToRawPlainText(ast);
      updateByteCount();
    },
    onChange(cb: () => void) {
      changeListeners.push(cb);
    },
    setPlatform(_p: Platform) {
      // Always plain text for 'other'
    },
  };
}
