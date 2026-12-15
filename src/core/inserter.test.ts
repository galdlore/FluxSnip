import { beforeEach, describe, expect, it, vi } from 'vitest';
import { insertContent } from './inserter';
import { CURSOR_MARK, type RenderedContent } from './types';

describe('inserter insertContent', () => {
  let editor: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="editor" contenteditable="true">Initial text</div>
    `;
    editor = document.getElementById('editor') as HTMLElement;
    editor.focus();

    // Setup initial selection in editor
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      const range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false); // caret at end
      sel.addRange(range);
    }
  });

  const mockContent: RenderedContent = {
    html: '<p>Inserted <strong>bold</strong></p>',
    text: 'Inserted bold',
    chatText: 'Inserted *bold*',
    chatHtml: '<div>Inserted <strong>bold</strong></div>',
    ast: [
      {
        t: 'p',
        c: [
          { t: '#text', v: 'Inserted ' },
          { t: 'strong', c: [{ t: '#text', v: 'bold' }] },
        ],
      },
    ],
  };

  it('inserts DOM nodes directly when dom method is specified', async () => {
    const result = await insertContent(editor, mockContent, ['dom'], false);
    expect(result.ok).toBe(true);
    expect(result.method).toBe('dom');

    expect(editor.innerHTML).toContain('<strong>bold</strong>');
    expect(editor.textContent).toContain('Inserted bold');
  });

  it('uses chatText when useChatText is true for plainText insertion', async () => {
    document.execCommand = vi.fn((cmd: string, showUI: boolean, val?: string) => {
      if (cmd === 'insertText' && val) {
        editor.textContent = val;
        return true;
      }
      return false;
    });

    const result = await insertContent(editor, mockContent, ['insertText'], true);
    expect(result.ok).toBe(true);
    expect(result.method).toBe('insertText');
    expect(editor.textContent).toBe('Inserted *bold*');
  });

  it('falls back to clipboard when earlier methods fail', async () => {
    // Clear selection so dom method fails
    const sel = window.getSelection();
    sel?.removeAllRanges();

    const writeMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { write: writeMock },
      configurable: true,
      writable: true,
    });

    // Provide ClipboardItem stub if missing in test environment
    if (typeof globalThis.ClipboardItem === 'undefined') {
      (globalThis as any).ClipboardItem = class ClipboardItem {
        constructor(public data: any) {}
      };
    }

    const result = await insertContent(editor, mockContent, ['dom', 'clipboard'], false);
    expect(result.ok).toBe(true);
    expect(result.method).toBe('clipboard');
    expect(writeMock).toHaveBeenCalled();
  });

  it('waits for an editor that applies a paste asynchronously instead of inserting twice', async () => {
    editor.addEventListener('paste', (e) => {
      e.preventDefault();
      setTimeout(() => {
        editor.textContent += 'Inserted bold';
      }, 150);
    });
    const execMock = vi.fn(() => true);
    document.execCommand = execMock;

    const result = await insertContent(editor, mockContent, ['paste', 'insertText'], false);
    expect(result).toEqual({ ok: true, method: 'paste' });
    expect(execMock).not.toHaveBeenCalled();
    expect(editor.textContent).toBe('Initial textInserted bold');
  });

  it('falls back immediately when nobody handles the synthetic paste', async () => {
    document.execCommand = vi.fn((cmd: string, _showUI: boolean, val?: string) => {
      if (cmd === 'insertText' && val) {
        editor.textContent += val;
        return true;
      }
      return false;
    });

    const started = Date.now();
    const result = await insertContent(editor, mockContent, ['paste', 'insertText'], false);
    expect(result).toEqual({ ok: true, method: 'insertText' });
    expect(Date.now() - started).toBeLessThan(300);
  });

  it('places the caret at the {{cursor}} position and removes the mark', async () => {
    const content: RenderedContent = {
      ...mockContent,
      ast: [{ t: 'p', c: [{ t: '#text', v: `Dear ${CURSOR_MARK}, thanks` }] }],
    };

    const result = await insertContent(editor, content, ['dom'], false);
    expect(result.ok).toBe(true);
    expect(editor.textContent).toBe('Initial textDear , thanks');

    const range = window.getSelection()?.getRangeAt(0);
    expect(range?.collapsed).toBe(true);
    expect(range?.startContainer.textContent).toBe('Dear , thanks');
    expect(range?.startOffset).toBe(5);
  });

  it('places the caret at the very beginning when {{cursor}} is at the start in dom method', async () => {
    const content: RenderedContent = {
      ...mockContent,
      ast: [{ t: 'p', c: [{ t: '#text', v: `${CURSOR_MARK}Long text following cursor` }] }],
    };

    const result = await insertContent(editor, content, ['dom'], false);
    expect(result.ok).toBe(true);
    expect(editor.textContent).toBe('Initial textLong text following cursor');

    const range = window.getSelection()?.getRangeAt(0);
    expect(range?.collapsed).toBe(true);
    expect(range?.startContainer.textContent).toBe('Long text following cursor');
    expect(range?.startOffset).toBe(0);
  });

  it('positions caret at {{cursor}} offset during insertText method', async () => {
    editor.innerHTML = '';
    document.execCommand = vi.fn((cmd: string, _showUI: boolean, val?: string) => {
      if (cmd === 'insertText' && val) {
        editor.textContent = val;
        return true;
      }
      return false;
    });

    const content: RenderedContent = {
      ...mockContent,
      text: 'Long text following cursor',
      ast: [{ t: 'p', c: [{ t: '#text', v: `${CURSOR_MARK}Long text following cursor` }] }],
    };

    const result = await insertContent(editor, content, ['insertText'], false, true);
    expect(result.ok).toBe(true);

    const range = window.getSelection()?.getRangeAt(0);
    expect(range?.collapsed).toBe(true);
    expect(range?.startOffset).toBe(0);
  });

  it('skips dom method and inserts plain text when isPlain is true', async () => {
    document.execCommand = vi.fn((cmd: string, _showUI: boolean, val?: string) => {
      if (cmd === 'insertText' && val) {
        editor.textContent = val;
        return true;
      }
      return false;
    });

    const result = await insertContent(editor, mockContent, ['dom', 'insertText'], false, true);
    expect(result.ok).toBe(true);
    expect(result.method).toBe('insertText');
    expect(editor.textContent).toBe('Inserted bold');
  });

  describe('dom method rollback and one-shot undo', () => {
    const selectKeyword = () => {
      editor.textContent = 'Hello ;kw';
      const r = document.createRange();
      r.setStart(editor.firstChild!, 6);
      r.setEnd(editor.firstChild!, 9);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(r);
    };
    const pressUndo = () => {
      const ev = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true });
      editor.dispatchEvent(ev);
      return ev.defaultPrevented;
    };

    it('puts the keyword back and keeps it selected when the DOM insert throws', async () => {
      selectKeyword();
      const spy = vi.spyOn(Range.prototype, 'insertNode').mockImplementationOnce(() => {
        throw new Error('boom');
      });

      const result = await insertContent(editor, mockContent, ['dom'], false);
      spy.mockRestore();

      expect(result.ok).toBe(false);
      expect(editor.textContent).toBe('Hello ;kw');
      expect(window.getSelection()?.toString()).toBe(';kw');
    });

    it('restores the keyword on the Ctrl+Z right after a DOM insert', async () => {
      selectKeyword();
      await insertContent(editor, mockContent, ['dom'], false);
      expect(editor.textContent).toBe('Hello Inserted bold');

      expect(pressUndo()).toBe(true);
      expect(editor.textContent).toBe('Hello ;kw');
      expect(editor.querySelector('strong')).toBeNull();
    });

    it('leaves Ctrl+Z alone once the editor text has changed', async () => {
      selectKeyword();
      await insertContent(editor, mockContent, ['dom'], false);
      editor.append('typed');

      expect(pressUndo()).toBe(false);
      expect(editor.textContent).toBe('Hello Inserted boldtyped');
    });

    it('is disarmed by any other key before Ctrl+Z', async () => {
      selectKeyword();
      await insertContent(editor, mockContent, ['dom'], false);
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));

      expect(pressUndo()).toBe(false);
      expect(editor.textContent).toBe('Hello Inserted bold');
    });

    it('handles only one Ctrl+Z', async () => {
      selectKeyword();
      await insertContent(editor, mockContent, ['dom'], false);
      expect(pressUndo()).toBe(true);
      expect(pressUndo()).toBe(false);
    });
  });

  it('uses chatHtml when useChatText is true for paste method', async () => {
    let pastedHtml = '';
    let pastedPlain = '';
    editor.addEventListener('paste', (e: Event) => {
      const ce = e as ClipboardEvent;
      pastedHtml = ce.clipboardData?.getData('text/html') || '';
      pastedPlain = ce.clipboardData?.getData('text/plain') || '';
      editor.innerHTML = pastedHtml;
    });

    const result = await insertContent(editor, mockContent, ['paste'], true);
    expect(result.ok).toBe(true);
    expect(result.method).toBe('paste');
    expect(pastedHtml).toBe('<div>Inserted <strong>bold</strong></div>');
    expect(pastedPlain).toBe('Inserted *bold*');
  });

  it('ensures target editor is focused and selection is within editor during insertText', async () => {
    // Create an external element and focus it
    const external = document.createElement('div');
    external.contentEditable = 'true';
    external.id = 'external';
    document.body.appendChild(external);
    external.focus();

    expect(document.activeElement).toBe(external);

    document.execCommand = vi.fn((cmd: string, showUI: boolean, val?: string) => {
      if (cmd === 'insertText' && val) {
        editor.textContent = val;
        return true;
      }
      return false;
    });

    const result = await insertContent(editor, mockContent, ['insertText'], false, true);
    expect(result.ok).toBe(true);
    expect(result.method).toBe('insertText');
    expect(document.activeElement).toBe(editor);
    expect(editor.textContent).toBe('Inserted bold');
  });

  it('falls back to direct DOM insertion and dispatches input event during insertText when execCommand does not modify text', async () => {
    let inputFired = false;
    editor.addEventListener('input', () => {
      inputFired = true;
    });

    // Mock execCommand to do nothing (returning false or leaving text unmodified)
    document.execCommand = vi.fn(() => false);

    const result = await insertContent(editor, mockContent, ['insertText'], false, true);
    expect(result.ok).toBe(true);
    expect(result.method).toBe('insertText');
    expect(editor.textContent).toContain('Inserted bold');
    expect(inputFired).toBe(true);
  });

  it('places cursor correctly relative to inserted content when editor already has existing text', async () => {
    editor.textContent = 'Existing prefix ';
    const textNode = editor.firstChild as Text;
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      const range = document.createRange();
      range.setStart(textNode, textNode.data.length);
      range.collapse(true);
      sel.addRange(range);
    }

    const cursorContent: RenderedContent = {
      html: 'Hello World',
      text: 'Hello World',
      chatText: 'Hello World',
      chatHtml: 'Hello World',
      ast: [
        {
          t: 'p',
          c: [
            { t: '#text', v: 'Hello ' },
            { t: '#text', v: CURSOR_MARK },
            { t: '#text', v: 'World' },
          ],
        },
      ],
    };

    document.execCommand = vi.fn((cmd: string, _showUI: boolean, val?: string) => {
      if (cmd === 'insertText' && val) {
        editor.textContent += val;
        // Mock browser caret landing at the end of inserted content
        const lastNode = editor.lastChild as Text;
        const r = document.createRange();
        r.setStart(lastNode, lastNode.data.length);
        r.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(r);
        return true;
      }
      return false;
    });

    const result = await insertContent(editor, cursorContent, ['insertText'], false, true);
    expect(result.ok).toBe(true);

    const caretRange = sel?.getRangeAt(0);
    // Cursor mark is after 'Hello ' (6 chars). 'World' is 5 chars.
    // In 'Existing prefix Hello World', offset should be at 16 + 6 = 22.
    const head = document.createRange();
    head.selectNodeContents(editor);
    if (caretRange) {
      head.setEnd(caretRange.endContainer, caretRange.endOffset);
    }
    expect(head.toString()).toBe('Existing prefix Hello ');
  });

  it('does not duplicate text when multiline insertText partially succeeds', async () => {
    let callCount = 0;
    document.execCommand = vi.fn((cmd: string, _showUI: boolean, val?: string) => {
      if (cmd === 'insertText' && val) {
        editor.textContent += val;
        callCount++;
        // Simulate partial success (first line succeeds, but function overall returned false or threw)
        return false;
      }
      return false;
    });

    const multilineContent: RenderedContent = {
      html: 'Line1\nLine2',
      text: 'Line1\nLine2',
      chatText: 'Line1\nLine2',
      chatHtml: 'Line1<br>Line2',
      ast: [{ t: '#text', v: 'Line1\nLine2' }],
    };

    const result = await insertContent(editor, multilineContent, ['insertText'], false, true);
    expect(result.ok).toBe(true);
    // Because editor text changed, the plain fallback must NOT insert another full copy
    expect(editor.textContent).not.toBe('Initial textLine1Line1\nLine2');
  });

  it('preserves selection without deleting contents if clipboard write fails', async () => {
    const sel = window.getSelection();
    const originalText = editor.textContent;

    // Mock clipboard.write to fail
    Object.assign(navigator, {
      clipboard: {
        write: vi.fn().mockRejectedValue(new Error('Permission denied')),
      },
    });

    const result = await insertContent(editor, mockContent, ['clipboard'], false);
    expect(result.ok).toBe(false);
    expect(editor.textContent).toBe(originalText);
  });

  it('re-applies targetRange after synthetic focus collapses selection in html method', async () => {
    editor.textContent = 'Hello ;keyword';
    const textNode = editor.firstChild as Text;

    // Create targetRange covering ';keyword'
    const targetRange = document.createRange();
    targetRange.setStart(textNode, 6);
    targetRange.setEnd(textNode, 14);

    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(targetRange);

    // Simulate Gmail focus handler: when blur or focus event fires on editor, collapse selection!
    editor.addEventListener('focusin', () => {
      sel?.collapseToEnd();
    });

    let execHtmlCalledWithSelectedRange = false;
    document.execCommand = vi.fn((cmd: string, showUI: boolean, val?: string) => {
      if (cmd === 'insertHTML') {
        const curSel = window.getSelection();
        // Verify that targetRange was re-applied and selection is NOT collapsed!
        if (curSel && !curSel.isCollapsed && curSel.toString() === ';keyword') {
          execHtmlCalledWithSelectedRange = true;
        }
        editor.textContent = 'Hello Inserted bold';
        return true;
      }
      return false;
    });

    const result = await insertContent(
      editor,
      mockContent,
      ['html'],
      false,
      false,
      targetRange
    );

    expect(result.ok).toBe(true);
    expect(result.method).toBe('html');
    expect(execHtmlCalledWithSelectedRange).toBe(true);
  });

  it('inserts into textarea via execCommand when supported and places cursor at {{cursor}}', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'Before ;kw After';
    document.body.appendChild(textarea);
    textarea.setSelectionRange(7, 10); // selects ';kw'

    document.execCommand = vi.fn((cmd: string, _showUI: boolean, val?: string) => {
      if (cmd === 'insertText' && typeof val === 'string') {
        const s = textarea.selectionStart ?? 0;
        const e = textarea.selectionEnd ?? s;
        textarea.value = textarea.value.slice(0, s) + val + textarea.value.slice(e);
        textarea.setSelectionRange(s + val.length, s + val.length);
        return true;
      }
      return false;
    });

    const content: RenderedContent = {
      html: '<div>Line1<br>Line2</div>',
      text: 'Line1\nLine2',
      chatText: 'Line1\nLine2',
      chatHtml: '<div>Line1<br>Line2</div>',
      ast: [
        {
          t: 'div',
          c: [
            { t: '#text', v: 'Line1' },
            { t: 'br' },
            { t: '#text', v: CURSOR_MARK },
            { t: '#text', v: 'Line2' },
          ],
        },
      ],
    };

    const result = await insertContent(textarea, content, ['insertText'], false, true);
    expect(result).toEqual({ ok: true, method: 'insertText' });
    expect(textarea.value).toBe('Before Line1\nLine2 After');
    // 'Before ' (7) + 'Line1\n' (6) = 13
    expect(textarea.selectionStart).toBe(13);
    expect(textarea.selectionEnd).toBe(13);

    textarea.remove();
  });

  it('falls back to native value setter when execCommand fails on textarea and converts newlines to spaces on input', async () => {
    const textarea = document.createElement('textarea');
    textarea.value = ';kw';
    document.body.appendChild(textarea);
    textarea.setSelectionRange(0, 3);

    let inputCount = 0;
    textarea.addEventListener('input', () => {
      inputCount++;
    });
    document.execCommand = vi.fn(() => false);

    const multiline: RenderedContent = {
      html: '<div>A<br>B</div>',
      text: 'A\nB',
      chatText: 'A\nB',
      chatHtml: '<div>A<br>B</div>',
      ast: [{ t: 'div', c: [{ t: '#text', v: 'A' }, { t: 'br' }, { t: '#text', v: 'B' }] }],
    };

    const taRes = await insertContent(textarea, multiline, ['insertText'], false, true);
    expect(taRes).toEqual({ ok: true, method: 'insertText' });
    expect(textarea.value).toBe('A\nB');
    expect(inputCount).toBe(1);
    textarea.remove();

    const input = document.createElement('input');
    input.type = 'text';
    input.value = 'prefix ;kw';
    document.body.appendChild(input);
    input.setSelectionRange(7, 10);

    const inRes = await insertContent(input, multiline, ['insertText'], false, true);
    expect(inRes).toEqual({ ok: true, method: 'insertText' });
    expect(input.value).toBe('prefix A B');
    input.remove();
  });

  it('places caret at {{cursor}} after plain-text paste succeeds', async () => {
    editor.textContent = '';
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(true);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);

    editor.addEventListener('paste', (e: Event) => {
      const ce = e as ClipboardEvent;
      ce.preventDefault();
      const text = ce.clipboardData?.getData('text/plain') || '';
      editor.textContent = text;
      const tNode = editor.firstChild as Text;
      const endRange = document.createRange();
      endRange.setStart(tNode, tNode.data.length);
      endRange.collapse(true);
      sel?.removeAllRanges();
      sel?.addRange(endRange);
    });

    const cursorContent: RenderedContent = {
      html: '<div>Hi !</div>',
      text: 'Hi !',
      chatText: 'Hi !',
      chatHtml: '<div>Hi !</div>',
      ast: [{ t: 'div', c: [{ t: '#text', v: `Hi ${CURSOR_MARK}!` }] }],
    };

    const result = await insertContent(editor, cursorContent, ['paste'], false, true);
    expect(result).toEqual({ ok: true, method: 'paste' });
    expect(editor.textContent).toBe('Hi !');
    expect(sel?.getRangeAt(0).startOffset).toBe(3);
  });
});
