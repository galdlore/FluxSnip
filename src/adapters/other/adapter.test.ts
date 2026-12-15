import { afterEach, describe, expect, it } from 'vitest';
import { otherAdapter } from './adapter';

describe('otherAdapter', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('detects textarea and supported input types', () => {
    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);
    expect(otherAdapter.findEditor(textarea)).toBe(textarea);

    for (const type of ['text', 'search', 'url', 'tel', '']) {
      const input = document.createElement('input');
      if (type) input.type = type;
      document.body.appendChild(input);
      expect(otherAdapter.findEditor(input), `type=${type}`).toBe(input);
    }
  });

  it('ignores password, email, number, readOnly, and disabled inputs', () => {
    for (const type of ['password', 'email', 'number', 'checkbox', 'submit']) {
      const input = document.createElement('input');
      input.type = type;
      document.body.appendChild(input);
      expect(otherAdapter.findEditor(input), `type=${type}`).toBeNull();
    }

    const roInput = document.createElement('input');
    roInput.type = 'text';
    roInput.readOnly = true;
    document.body.appendChild(roInput);
    expect(otherAdapter.findEditor(roInput)).toBeNull();

    const disTa = document.createElement('textarea');
    disTa.disabled = true;
    document.body.appendChild(disTa);
    expect(otherAdapter.findEditor(disTa)).toBeNull();
  });

  it('returns the outermost editing host for nested contenteditable elements and respects contenteditable="false"', () => {
    const outer = document.createElement('div');
    outer.setAttribute('contenteditable', 'true');
    const inner = document.createElement('span');
    const text = document.createTextNode('hello');
    inner.appendChild(text);
    outer.appendChild(inner);
    document.body.appendChild(outer);

    expect(otherAdapter.findEditor(text)).toBe(outer);

    const blockedOuter = document.createElement('div');
    blockedOuter.setAttribute('contenteditable', 'true');
    const nonEditable = document.createElement('div');
    nonEditable.setAttribute('contenteditable', 'false');
    const innerEditable = document.createElement('div');
    innerEditable.setAttribute('contenteditable', 'true');
    nonEditable.appendChild(innerEditable);
    blockedOuter.appendChild(nonEditable);
    document.body.appendChild(blockedOuter);

    expect(otherAdapter.findEditor(innerEditable)).toBe(innerEditable);
    expect(otherAdapter.findEditor(nonEditable)).toBeNull();
  });

  it('ignores elements inside the FluxSnip picker host', () => {
    const host = document.createElement('div');
    host.id = 'fluxsnip-picker-host';
    const input = document.createElement('input');
    input.type = 'text';
    host.appendChild(input);
    document.body.appendChild(host);

    expect(otherAdapter.findEditor(input)).toBeNull();
  });

  it('returns insertText-first for text controls and paste-first for contenteditable', () => {
    const textarea = document.createElement('textarea');
    const ce = document.createElement('div');
    ce.setAttribute('contenteditable', 'true');

    expect(otherAdapter.getInsertOrder?.(textarea)).toEqual(['insertText', 'clipboard']);
    expect(otherAdapter.getInsertOrder?.(ce)).toEqual(['paste', 'insertText', 'clipboard']);
    expect(otherAdapter.isPlainEditor?.(textarea)).toBe(true);
    expect(otherAdapter.isPlainEditor?.(ce)).toBe(true);
  });
});
