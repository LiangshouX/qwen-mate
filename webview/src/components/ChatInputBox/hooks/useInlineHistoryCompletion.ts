import { useCallback, useRef, useState, useEffect, useMemo } from 'react';
import {
  INPUT_HISTORY_CLEARED_EVENT,
  loadHistory,
} from './inputHistoryStorage.js';
import { useFollowupSuggestionEnabled } from './useFollowupSuggestion.js';

export interface UseInlineHistoryCompletionOptions {
  /** Debounce delay in milliseconds */
  debounceMs?: number;
  /** Minimum query length to trigger completion */
  minQueryLength?: number;
}

export interface UseInlineHistoryCompletionReturn {
  /** The suffix text to display as completion hint */
  suffix: string;
  /** Whether there is a suggestion available */
  hasSuggestion: boolean;
  /** Update the query text to find matching history */
  updateQuery: (text: string) => void;
  /** Clear the current suggestion */
  clear: () => void;
  /** Apply the current suggestion and return the full text */
  applySuggestion: () => string | null;
}

/**
 * Provides lightweight whole-sentence inline history completion for the chat
 * input box.
 *
 * When the user has typed at least `minQueryLength` (2) characters, the most
 * recent recorded complete prompt that starts with the current input is shown
 * as a ghost suffix. Tab accepts it through the existing inline completion
 * path. The feature shares the unified `followupSuggestionEnabled` switch with
 * the ghost follow-up suggestions.
 */
export function useInlineHistoryCompletion({
  debounceMs = 100,
  minQueryLength = 2,
}: UseInlineHistoryCompletionOptions = {}): UseInlineHistoryCompletionReturn {
  const [suffix, setSuffix] = useState('');
  const [fullSuggestion, setFullSuggestion] = useState<string | null>(null);
  const enabled = useFollowupSuggestionEnabled();
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastQueryRef = useRef('');

  const clear = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setSuffix('');
    setFullSuggestion(null);
    lastQueryRef.current = '';
  }, []);

  // Disabling the unified follow-up switch clears any live completion hint.
  useEffect(() => {
    if (!enabled) {
      clear();
    }
  }, [enabled, clear]);

  // Clearing all local history from settings empties the in-memory suggestion.
  useEffect(() => {
    const handleHistoryCleared = () => {
      clear();
    };
    window.addEventListener(INPUT_HISTORY_CLEARED_EVENT, handleHistoryCleared);
    return () => {
      window.removeEventListener(INPUT_HISTORY_CLEARED_EVENT, handleHistoryCleared);
    };
  }, [clear]);

  const findBestMatch = useCallback((query: string): string | null => {
    if (!enabled || query.length < minQueryLength) return null;

    const history = loadHistory();
    const queryLower = query.toLowerCase();

    // History is stored oldest -> newest; walk backwards to prefer the most
    // recent complete prompt that extends the current prefix.
    for (let i = history.length - 1; i >= 0; i -= 1) {
      const item = history[i];
      if (item.length <= query.length) continue;
      if (item.toLowerCase().startsWith(queryLower)) {
        return item;
      }
    }
    return null;
  }, [enabled, minQueryLength]);

  const updateQuery = useCallback((text: string) => {
    // Clear any pending debounce
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    // Quick check: if empty, too short, or the switch is off, clear immediately
    const cleanText = text.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    if (!enabled || !cleanText || cleanText.length < minQueryLength) {
      setSuffix('');
      setFullSuggestion(null);
      lastQueryRef.current = '';
      return;
    }

    // Debounce the actual search
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      lastQueryRef.current = cleanText;

      const match = findBestMatch(cleanText);
      if (match) {
        // Extract the suffix (part after the current input)
        const matchSuffix = match.slice(cleanText.length);
        setSuffix(matchSuffix);
        setFullSuggestion(match);
      } else {
        setSuffix('');
        setFullSuggestion(null);
      }
    }, debounceMs);
  }, [debounceMs, minQueryLength, findBestMatch, enabled]);

  const applySuggestion = useCallback((): string | null => {
    if (!fullSuggestion || !enabled) return null;

    const result = fullSuggestion;

    // Clear the suggestion after applying
    setSuffix('');
    setFullSuggestion(null);
    lastQueryRef.current = '';

    return result;
  }, [fullSuggestion, enabled]);

  const hasSuggestion = useMemo(() => !!suffix && !!fullSuggestion, [suffix, fullSuggestion]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, []);

  return {
    suffix,
    hasSuggestion,
    updateQuery,
    clear,
    applySuggestion,
  };
}
