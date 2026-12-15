import type { PlatformAdapter } from './adapter';
import { deepActiveElement, getCaretRange, isTextInputControl } from './dom';
import { tryExpand } from './expander';
import { openPicker } from './ui/picker';
import { runTemplate } from './runner';
import { matchesCombo } from './shortcut';
import {
  getSettings,
  getTemplates,
  onSettingsChanged,
  onTemplatesChanged,
  saveSettings,
} from './storage';
import { onFieldWaitRaised, setFieldWaitMs } from './timing';
import { applyUiLanguage } from './ui-language';
import { DEFAULT_SETTINGS, type InsertionTarget, type Platform, type Settings, type Template, type TextControlSelection } from './types';

/**
 * Initializes content script runtime with given platform adapters.
 * Returns an unmount function for cleaning up event listeners.
 */
export function startContent(adapters: PlatformAdapter[]): () => void {
  let settings: Settings = { ...DEFAULT_SETTINGS };
  const templatesCache: Record<Platform, Template[]> = {
    gmail: [],
    teams: [],
    chat: [],
    other: [],
  };

  let isExecuting = false;

  // Load initial settings and templates
  getSettings()
    .then((s) => {
      settings = s;
      applyUiLanguage(s.uiLanguage);
      setFieldWaitMs(s.fieldWaitMs);
    })
    .catch((err) => {
      console.warn('[FluxSnip] Failed loading settings:', err);
    });

  onFieldWaitRaised((ms) => {
    console.info(`[FluxSnip] Gmail field wait raised to ${ms}ms`);
    saveSettings({ fieldWaitMs: ms }).catch((err) => {
      console.warn('[FluxSnip] Failed saving raised field wait:', err);
    });
  });

  const loadTemplates = async (platform: Platform) => {
    try {
      const list = await getTemplates(platform);
      templatesCache[platform] = list;
    } catch (err) {
      console.warn(`[FluxSnip] Failed loading templates for ${platform}:`, err);
    }
  };

  adapters.forEach((a) => {
    loadTemplates(a.platform);
  });

  const unsubTemplates = onTemplatesChanged((platform) => {
    loadTemplates(platform);
  });

  const unsubSettings = onSettingsChanged((newSettings) => {
    settings = newSettings;
    applyUiLanguage(newSettings.uiLanguage);
    setFieldWaitMs(newSettings.fieldWaitMs);
  });

  function findActiveAdapterAndEditor(): { adapter: PlatformAdapter; editor: HTMLElement } | null {
    const active = deepActiveElement();
    if (!active) return null;

    for (const adapter of adapters) {
      if (!settings.enabled[adapter.platform]) continue;
      const editor = adapter.findEditor(active);
      if (editor) {
        return { adapter, editor };
      }
    }

    return null;
  }

  const handleKeyDown = async (e: KeyboardEvent) => {
    // Ignore events during IME composition or while another template is executing
    if (e.isComposing || e.keyCode === 229) {
      return;
    }

    const plainTab = e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    const pickerKey = matchesCombo(e, settings.pickerShortcut);
    // Leave every other key to the page immediately.
    if (!plainTab && !pickerKey) return;

    // 1. Check for Tab expansion
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
      if (isExecuting) {
        // Focus may sit in a header field we are driving (e.g. To): a Tab there would move
        // focus or commit a chip in the middle of the operation
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }

      const active = findActiveAdapterAndEditor();
      if (!active) return;

      const { adapter, editor } = active;

      // Tab expansion strictly applies when typing directly inside the body editor (not header fields)
      const currentActive = deepActiveElement();
      if (!currentActive || !editor.contains(currentActive)) {
        return;
      }

      const templates = templatesCache[adapter.platform] ?? [];
      const match = tryExpand(e, adapter, editor, templates);

      if (match) {
        e.preventDefault();
        e.stopImmediatePropagation();

        isExecuting = true;
        try {
          await runTemplate(adapter, editor, match.template, match.target);
        } finally {
          isExecuting = false;
        }
      }
      return;
    }

    // 2. Check for Picker shortcut
    if (matchesCombo(e, settings.pickerShortcut)) {
      if (isExecuting) return;

      const active = findActiveAdapterAndEditor();
      if (!active) return;

      const { adapter, editor } = active;
      e.preventDefault();
      e.stopImmediatePropagation();

      const rawActive = deepActiveElement();
      let anchorRect: DOMRect;
      let target: InsertionTarget;
      let savedTextSelection: TextControlSelection | null = null;

      if (isTextInputControl(editor)) {
        const start = editor.selectionStart ?? editor.value.length;
        const end = editor.selectionEnd ?? start;
        savedTextSelection = { kind: 'textControl', start, end };
        target = savedTextSelection;
        const editorRect = editor.getBoundingClientRect();
        anchorRect = new DOMRect(
          editorRect.left,
          editorRect.top,
          Math.min(editorRect.width, 440),
          Math.min(editorRect.height, 40)
        );
      } else {
        const savedRange = getCaretRange();

        if (rawActive && rawActive instanceof HTMLElement && !editor.contains(rawActive)) {
          // Focused on header field (e.g. To, Cc, Subject): anchor popup near the active field
          anchorRect = rawActive.getBoundingClientRect();
        } else if (savedRange) {
          const rect = savedRange.getBoundingClientRect();
          if (rect.width > 0 || rect.height > 0) {
            anchorRect = rect;
          } else {
            // Check getClientRects() for collapsed ranges in empty blocks
            const clientRects = savedRange.getClientRects();
            const firstRect = clientRects.length > 0 ? clientRects[0] : null;
            if (firstRect && (firstRect.width > 0 || firstRect.height > 0)) {
              anchorRect = firstRect;
            } else {
              // Anchor near the top of the editor instead of its bottom edge
              const editorRect = editor.getBoundingClientRect();
              anchorRect = new DOMRect(editorRect.left, editorRect.top, Math.min(editorRect.width, 440), 24);
            }
          }
        } else {
          const editorRect = editor.getBoundingClientRect();
          anchorRect = new DOMRect(editorRect.left, editorRect.top, Math.min(editorRect.width, 440), 24);
        }

        // Target range for template insertion (must be valid inside editor)
        target =
          savedRange && editor.contains(savedRange.commonAncestorContainer)
            ? savedRange
            : (() => {
                const r = document.createRange();
                r.selectNodeContents(editor);
                r.collapse(false);
                return r;
              })();
      }

      const templates = templatesCache[adapter.platform] ?? [];

      openPicker({
        templates,
        anchorRect,
        onSelect: async (selected) => {
          isExecuting = true;
          try {
            await runTemplate(adapter, editor, selected, target);
          } finally {
            isExecuting = false;
          }
        },
        onClose: () => {
          if (savedTextSelection && isTextInputControl(editor) && editor.isConnected) {
            editor.focus();
            try {
              editor.setSelectionRange(savedTextSelection.start, savedTextSelection.end);
            } catch {
              // Ignore selection restore error
            }
          } else if (rawActive && rawActive instanceof HTMLElement && rawActive.isConnected) {
            rawActive.focus();
          } else {
            editor.focus();
          }
        },
      });
    }
  };

  window.addEventListener('keydown', handleKeyDown, true);

  return () => {
    window.removeEventListener('keydown', handleKeyDown, true);
    unsubTemplates();
    unsubSettings();
    onFieldWaitRaised(null);
  };
}
