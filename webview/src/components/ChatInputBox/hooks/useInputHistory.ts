/**
 * React hook for input history navigation in the chat input box.
 *
 * Storage functions are in `./inputHistoryStorage.ts`.
 * History is a purely local list of complete prompts (2..500 chars, newest
 * 100 unique entries) recorded in localStorage — no punctuation splitting and
 * no backend history bridge call.
 */
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { clearFollowupSuggestion } from './useFollowupSuggestion.js';
import {
  INVISIBLE_CHARS_RE,
  INPUT_HISTORY_CLEARED_EVENT,
  loadHistory,
  recordHistorySentence,
} from './inputHistoryStorage.js';

// Re-export everything from storage for backward compatibility
export {
  HISTORY_STORAGE_KEY,
  HISTORY_COUNTS_KEY,
  HISTORY_TIMESTAMPS_KEY,
  HISTORY_ENABLED_KEY,
  type HistoryItem,
  loadHistory,
  loadCounts,
  loadTimestamps,
  isHistoryCompletionEnabled,
  deleteHistoryItem,
  clearAllHistory,
  loadHistoryWithImportance,
  addHistoryItem,
  updateHistoryItem,
  clearLowImportanceHistory,
} from './inputHistoryStorage.js';

type EditableRef = RefObject<HTMLDivElement | null>;

type KeyEventLike = {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
};

export interface UseInputHistoryOptions {
  editableRef: EditableRef;
  getTextContent: () => string;
  handleInput: (inputType?: string) => void;
}

export interface UseInputHistoryReturn {
  record: (text: string) => void;
  handleKeyDown: (e: KeyEventLike) => boolean;
}

/**
 * Provides whole-sentence input history navigation for the chat input box.
 *
 * Behavior:
 * - When the input is empty, `ArrowUp` cycles through previous complete prompts.
 * - While navigating history, `ArrowDown` moves forward; reaching the end restores the draft.
 * - Recorded history is persisted in `localStorage` and capped at `MAX_HISTORY_ITEMS` (100).
 * - A `window` `inputHistoryCleared` event clears the in-memory history list so
 *   settings-page clears take effect without coupling the two modules.
 */
export function useInputHistory({
  editableRef,
  getTextContent,
  handleInput,
}: UseInputHistoryOptions): UseInputHistoryReturn {
  const historyRef = useRef<string[]>([]);
  const historyIndexRef = useRef<number>(-1);
  const draftRef = useRef<string>('');

  useEffect(() => {
    historyRef.current = loadHistory();
    const handleHistoryCleared = () => {
      historyRef.current = [];
      historyIndexRef.current = -1;
      draftRef.current = '';
    };
    window.addEventListener(INPUT_HISTORY_CLEARED_EVENT, handleHistoryCleared);
    return () => {
      window.removeEventListener(INPUT_HISTORY_CLEARED_EVENT, handleHistoryCleared);
    };
  }, []);

  const setText = useCallback(
    (nextText: string) => {
      const el = editableRef.current;
      if (!el) return;

      try {
        el.innerText = nextText;

        // Move cursor to end
        const range = document.createRange();
        const selection = window.getSelection();
        if (selection) {
          range.selectNodeContents(el);
          range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);
        }
      } catch {
        // Defensive: JCEF/IME edge cases can throw on DOM selection APIs.
      } finally {
        handleInput();
      }
    },
    [editableRef, handleInput]
  );

  const record = useCallback((text: string) => {
    // Submitting any message dismisses a visible ghost suggestion.
    clearFollowupSuggestion();

    const persisted = recordHistorySentence(text.replace(INVISIBLE_CHARS_RE, ''));
    if (!persisted) return;

    historyRef.current = persisted;
    historyIndexRef.current = -1;
    draftRef.current = '';
  }, []);

  const handleKeyDown = useCallback(
    (e: KeyEventLike): boolean => {
      const key = e.key;
      const hasModifier = Boolean(e.metaKey || e.ctrlKey || e.altKey || e.shiftKey);

      // Recalling history dismisses any ghost follow-up suggestion immediately.
      if (key === 'ArrowUp' && !hasModifier) {
        clearFollowupSuggestion();
      }

      if (historyIndexRef.current !== -1 && key !== 'ArrowUp' && key !== 'ArrowDown') {
        historyIndexRef.current = -1;
        draftRef.current = '';
        return false;
      }

      if (key !== 'ArrowUp' && key !== 'ArrowDown') return false;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;

      const items = historyRef.current;
      if (items.length === 0) return false;

      const currentText = getTextContent();
      const cleanCurrent = currentText.replace(INVISIBLE_CHARS_RE, '').trim();
      const isNavigating = historyIndexRef.current !== -1;

      // Only start history navigation when input is empty
      if (!isNavigating && cleanCurrent) return false;
      // ArrowDown only works when already navigating
      if (!isNavigating && key === 'ArrowDown') return false;

      e.preventDefault();
      e.stopPropagation();

      if (!isNavigating) {
        draftRef.current = currentText;
      }

      if (key === 'ArrowUp') {
        const nextIndex = isNavigating
          ? Math.max(0, historyIndexRef.current - 1)
          : items.length - 1;
        historyIndexRef.current = nextIndex;
        setText(items[nextIndex]);
        return true;
      }

      // ArrowDown
      if (!isNavigating) return true;
      if (historyIndexRef.current < items.length - 1) {
        historyIndexRef.current += 1;
        setText(items[historyIndexRef.current]);
        return true;
      }

      historyIndexRef.current = -1;
      setText(draftRef.current);
      draftRef.current = '';
      return true;
    },
    [getTextContent, setText]
  );

  return { record, handleKeyDown };
}
