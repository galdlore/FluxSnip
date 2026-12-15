import type { InsertionTarget, TextControlSelection } from './types';

export type TextInputControl = HTMLInputElement | HTMLTextAreaElement;

const SUPPORTED_TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'tel']);

/**
 * Determines whether an element is an editable text input or textarea supported by FluxSnip.
 */
export function isTextInputControl(el: Element | null): el is TextInputControl {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) {
    return !el.readOnly && !el.disabled;
  }
  if (el instanceof HTMLInputElement) {
    if (el.readOnly || el.disabled) return false;
    const type = (el.getAttribute('type') ?? el.type ?? '').toLowerCase();
    return SUPPORTED_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

export function isTextControlSelection(target?: InsertionTarget | null): target is TextControlSelection {
  return !!target && typeof target === 'object' && 'kind' in target && target.kind === 'textControl';
}

/**
 * DOM utility functions for content scripts and UI components.
 * Content scripts build nodes with DOM methods only and never assign innerHTML.
 */

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitFor<T>(
  fn: () => T | null | undefined | false,
  opts?: { timeout?: number; interval?: number }
): Promise<T | null> {
  const timeout = opts?.timeout ?? 2000;
  const interval = opts?.interval ?? 50;
  const startTime = Date.now();

  while (Date.now() - startTime <= timeout) {
    try {
      const result = fn();
      if (result !== null && result !== undefined && result !== false) {
        return result;
      }
    } catch {
      // Ignore evaluation errors during waiting
    }
    await sleep(interval);
  }

  return null;
}

/**
 * Traverses recursively through shadow roots to find the actual active element.
 */
export function deepActiveElement(root: Document | ShadowRoot = document): Element | null {
  const active = root.activeElement;
  if (!active) return null;
  if (active.shadowRoot) {
    return deepActiveElement(active.shadowRoot);
  }
  return active;
}

/**
 * Determines whether an element is contenteditable.
 */
export function isEditable(el: Element | null): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false;
  const attr = el.getAttribute('contenteditable');
  if (attr === 'true' || attr === '' || attr === 'plaintext-only') {
    return true;
  }
  return el.isContentEditable === true;
}

/**
 * Dispatches an InputEvent to notify frameworks/editors of changes.
 */
export function dispatchInput(el: HTMLElement, inputType: string = 'insertText'): void {
  try {
    const ev = new InputEvent('input', {
      bubbles: true,
      cancelable: false,
      inputType,
    });
    el.dispatchEvent(ev);
  } catch {
    // Fallback for older environments
    const ev = new Event('input', { bubbles: true, cancelable: false });
    el.dispatchEvent(ev);
  }
}

/**
 * Gets a clone of the current caret Range, if any.
 */
export function getCaretRange(target?: Node | null): Range | null {
  try {
    const doc = (target && 'ownerDocument' in target && target.ownerDocument) ? target.ownerDocument : document;
    const win = doc.defaultView || window;
    const sel = win.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    return sel.getRangeAt(0).cloneRange();
  } catch {
    return null;
  }
}

/**
 * Whether the range is connected and lies entirely inside the editor.
 */
export function isRangeInside(editor: HTMLElement, range?: Range | null): range is Range {
  if (!editor || !editor.isConnected || !range) return false;
  const doc = editor.ownerDocument || document;
  const inside = (n: Node | null) =>
    !!n && n.ownerDocument === doc && n.isConnected && (n === editor || editor.contains(n));
  return inside(range.startContainer) && inside(range.endContainer);
}

/**
 * Restores selection to the given Range in the editor.
 * Returns false, without moving the caret elsewhere, if the range is no longer inside the editor:
 * inserting at another position would leave the keyword behind and put content in the wrong place.
 * Never throws, even if Selection.addRange raises a DOMException.
 */
export function restoreRange(editor: HTMLElement, range?: Range | null): boolean {
  try {
    if (!isRangeInside(editor, range)) return false;

    editor.focus();
    const doc = editor.ownerDocument || document;
    const win = doc.defaultView || window;
    const sel = win.getSelection();
    if (!sel) return false;

    try {
      sel.removeAllRanges();
    } catch {
      // Ignore errors when clearing selection
    }
    sel.addRange(range);
    return sel.rangeCount > 0 && isRangeInside(editor, sel.getRangeAt(0));
  } catch (err) {
    console.warn('[FluxSnip] Safe guard in restoreRange:', err);
    return false;
  }
}

/**
 * Whether the insertion target is connected and valid inside the editor.
 */
export function isTargetInside(editor: HTMLElement, target?: InsertionTarget | null): boolean {
  if (!target) return false;
  if (isTextControlSelection(target)) {
    if (!editor.isConnected || !isTextInputControl(editor)) return false;
    const len = editor.value.length;
    return target.start >= 0 && target.start <= target.end && target.end <= len;
  }
  return isRangeInside(editor, target);
}

/**
 * Restores selection to the given InsertionTarget (Range or TextControlSelection) in the editor.
 */
export function restoreTarget(editor: HTMLElement, target?: InsertionTarget | null): boolean {
  if (!target) return false;
  if (isTextControlSelection(target)) {
    if (!isTargetInside(editor, target) || !isTextInputControl(editor)) return false;
    try {
      editor.focus();
      editor.setSelectionRange(target.start, target.end);
      return editor.selectionStart === target.start && editor.selectionEnd === target.end;
    } catch (err) {
      console.warn('[FluxSnip] Safe guard in restoreTarget:', err);
      return false;
    }
  }
  return restoreRange(editor, target);
}
