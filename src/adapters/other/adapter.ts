import type { PlatformAdapter } from '@/core/adapter';
import { isEditable, isTextInputControl } from '@/core/dom';
import type { InsertMethod, TemplateVars } from '@/core/types';

/**
 * Platform adapter for general websites (plain text expansion in inputs, textareas, and contenteditable editors).
 */
export const otherAdapter: PlatformAdapter = {
  platform: 'other',

  insertOrder: ['insertText', 'clipboard'] as InsertMethod[],

  getInsertOrder(editor: HTMLElement): InsertMethod[] {
    if (isTextInputControl(editor)) {
      return ['insertText', 'clipboard'];
    }
    return ['paste', 'insertText', 'clipboard'];
  },

  isPlainEditor(): boolean {
    return true;
  },

  findEditor(node: Node | null): HTMLElement | null {
    if (!node) return null;

    const el: Element | null = node instanceof Element ? node : node.parentElement;
    if (!el || el.closest('#fluxsnip-picker-host')) {
      return null;
    }

    if (isTextInputControl(el)) {
      return el;
    }

    let host: HTMLElement | null = null;
    let curr: Element | null = el;
    while (curr && curr !== document.documentElement) {
      if (curr.getAttribute('contenteditable') === 'false') {
        return host;
      }
      if (isEditable(curr)) {
        host = curr;
      } else if (host) {
        break;
      }
      curr = curr.parentElement;
    }

    return host;
  },

  async collectVars(_editor: HTMLElement): Promise<Partial<TemplateVars>> {
    return {};
  },
};
