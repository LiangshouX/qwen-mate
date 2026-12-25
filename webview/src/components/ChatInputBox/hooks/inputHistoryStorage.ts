/**
 * Pure storage functions for chat input history (localStorage I/O).
 *
 * R2-D6=A: history is a zero-overhead, purely local list of complete prompts.
 * Recording never splits sentences on punctuation and never wakes the Java /
 * Node backend. Each item must be 2..500 characters after trimming; the list
 * keeps the newest 100 unique entries.
 *
 * No React dependency — safe to import from any context.
 */

/** localStorage key for chat input history */
export const HISTORY_STORAGE_KEY = 'chat-input-history';
/** localStorage key for history usage counts (legacy importance metadata) */
export const HISTORY_COUNTS_KEY = 'chat-input-history-counts';
/** localStorage key for history timestamps (legacy metadata) */
export const HISTORY_TIMESTAMPS_KEY = 'chat-input-history-timestamps';
/** localStorage key for legacy history completion enabled setting */
export const HISTORY_ENABLED_KEY = 'historyCompletionEnabled';
/** Window event dispatched after all local history is cleared (settings linkage). */
export const INPUT_HISTORY_CLEARED_EVENT = 'inputHistoryCleared';

/** Minimum trimmed length of a recordable complete prompt. */
export const MIN_HISTORY_ITEM_LENGTH = 2;
/** Maximum trimmed length of a recordable complete prompt. */
export const MAX_HISTORY_ITEM_LENGTH = 500;
/** Keep the stored history bounded to avoid unbounded localStorage growth. */
export const MAX_HISTORY_ITEMS = 100;
export const INVISIBLE_CHARS_RE = /[\u200B-\u200D\uFEFF]/g;

/**
 * History item with legacy importance (usage count) and timestamp metadata.
 */
export interface HistoryItem {
  /** Content text */
  text: string;
  /** Importance level (usage count, higher = more important) */
  importance: number;
  /** Timestamp when the item was last used (ISO string) */
  timestamp?: string;
}

/**
 * Maximum number of legacy count records to keep in localStorage.
 * Prevents unbounded growth while old settings metadata is being drained.
 */
const MAX_COUNT_RECORDS = 200;

export function sanitizeHistoryText(text: string): string {
  return String(text ?? '').replace(INVISIBLE_CHARS_RE, '').trim();
}

export function isRecordableHistoryText(text: string): boolean {
  const sanitized = sanitizeHistoryText(text);
  return sanitized.length >= MIN_HISTORY_ITEM_LENGTH
    && sanitized.length <= MAX_HISTORY_ITEM_LENGTH;
}

export function canUseLocalStorage(): boolean {
  try {
    return typeof window !== 'undefined' && !!window.localStorage;
  } catch {
    return false;
  }
}

function isQuotaExceededError(err: unknown): boolean {
  const domError = err as { name?: unknown; code?: unknown } | null;
  const name = typeof domError?.name === 'string' ? domError.name : '';
  const code = typeof domError?.code === 'number' ? domError.code : undefined;

  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014
  );
}

/**
 * Load history items from localStorage
 */
export function loadHistory(): string[] {
  if (!canUseLocalStorage()) return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string' && v.length > 0);
  } catch {
    return [];
  }
}

/**
 * Load usage counts from localStorage (legacy metadata kept for settings compat)
 */
export function loadCounts(): Record<string, number> {
  if (!canUseLocalStorage()) return {};
  try {
    const raw = window.localStorage.getItem(HISTORY_COUNTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};

    const result: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

/**
 * Load timestamps from localStorage (legacy metadata kept for settings compat)
 */
export function loadTimestamps(): Record<string, string> {
  if (!canUseLocalStorage()) return {};
  try {
    const raw = window.localStorage.getItem(HISTORY_TIMESTAMPS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};

    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string') {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function saveHistory(items: string[]): string[] {
  if (!canUseLocalStorage()) return items;

  try {
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items));
    return items;
  } catch (err) {
    // If quota exceeded, drop older entries and retry, keeping the most recent.
    if (isQuotaExceededError(err)) {
      for (let startIndex = 1; startIndex < items.length; startIndex++) {
        try {
          const subset = items.slice(startIndex);
          window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(subset));
          return subset;
        } catch (retryErr) {
          if (!isQuotaExceededError(retryErr)) {
            return items;
          }
        }
      }

      // If even a single item cannot be stored, keep in-memory history only.
      return items;
    }

    return items;
  }
}

/**
 * Record one complete, trimmed prompt (2..500 chars) into local history.
 * Deduplicates by moving the newest identical sentence to the end and caps
 * the list at MAX_HISTORY_ITEMS. Returns the persisted list, or null when the
 * text is out of range and nothing should be recorded.
 */
export function recordHistorySentence(text: string): string[] | null {
  const sanitized = sanitizeHistoryText(text);
  if (
    sanitized.length < MIN_HISTORY_ITEM_LENGTH
    || sanitized.length > MAX_HISTORY_ITEM_LENGTH
  ) {
    return null;
  }

  const items = loadHistory();
  const filtered = items.filter((item) => item !== sanitized);
  const nextItems = [...filtered, sanitized].slice(-MAX_HISTORY_ITEMS);
  return saveHistory(nextItems);
}

/**
 * Save timestamps for history items (batch operation, legacy metadata)
 */
export function saveTimestamps(texts: string[]): void {
  if (!canUseLocalStorage() || texts.length === 0) return;
  try {
    const timestamps = loadTimestamps();
    const now = new Date().toISOString();
    for (const text of texts) {
      timestamps[text] = now;
    }
    const entries = Object.entries(timestamps);
    if (entries.length > MAX_COUNT_RECORDS) {
      entries.sort((a, b) => b[1].localeCompare(a[1]));
      const kept = entries.slice(0, MAX_COUNT_RECORDS);
      window.localStorage.setItem(HISTORY_TIMESTAMPS_KEY, JSON.stringify(Object.fromEntries(kept)));
    } else {
      window.localStorage.setItem(HISTORY_TIMESTAMPS_KEY, JSON.stringify(timestamps));
    }
  } catch {
    // Ignore errors
  }
}

/**
 * Check if legacy history completion flag is enabled (backward compatibility).
 * Runtime gating now follows UIStateContext.followupSuggestionEnabled.
 */
export function isHistoryCompletionEnabled(): boolean {
  if (!canUseLocalStorage()) return true;
  try {
    const value = window.localStorage.getItem(HISTORY_ENABLED_KEY);
    return value !== 'false';
  } catch {
    return true;
  }
}

/**
 * Clean up counts to keep only the most frequently used records.
 */
export function cleanupCounts(
  counts: Record<string, number>,
  timestamps?: Record<string, string>
): Record<string, number> {
  const entries = Object.entries(counts);
  if (entries.length <= MAX_COUNT_RECORDS) return counts;

  entries.sort((a, b) => b[1] - a[1]);
  const kept = entries.slice(0, MAX_COUNT_RECORDS);
  const keptKeys = new Set(kept.map(([key]) => key));

  if (timestamps) {
    for (const key of Object.keys(timestamps)) {
      if (!keptKeys.has(key)) {
        delete timestamps[key];
      }
    }
  }

  return Object.fromEntries(kept);
}

// ============================================================================
// History Management APIs (local-only; used by legacy settings view)
// ============================================================================

/**
 * Delete a specific history item from localStorage.
 */
export function deleteHistoryItem(item: string): void {
  if (!canUseLocalStorage()) return;
  try {
    const items = loadHistory();
    const filtered = items.filter((i) => i !== item);
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(filtered));

    const counts = loadCounts();
    delete counts[item];
    window.localStorage.setItem(HISTORY_COUNTS_KEY, JSON.stringify(counts));

    const timestamps = loadTimestamps();
    delete timestamps[item];
    window.localStorage.setItem(HISTORY_TIMESTAMPS_KEY, JSON.stringify(timestamps));
  } catch {
    // Ignore errors
  }
}

/**
 * Clear all local history items and notify mounted input hooks via the
 * `inputHistoryCleared` window event (no backend bridge call).
 */
export function clearAllHistory(): void {
  if (canUseLocalStorage()) {
    try {
      window.localStorage.removeItem(HISTORY_STORAGE_KEY);
      window.localStorage.removeItem(HISTORY_COUNTS_KEY);
      window.localStorage.removeItem(HISTORY_TIMESTAMPS_KEY);
    } catch {
      // Ignore errors
    }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(INPUT_HISTORY_CLEARED_EVENT));
  }
}

/**
 * Load history items with their legacy importance and timestamp metadata.
 * Returns items sorted by importance (descending).
 */
export function loadHistoryWithImportance(): HistoryItem[] {
  const items = loadHistory();
  const counts = loadCounts();
  const timestamps = loadTimestamps();

  const result: HistoryItem[] = items.map((text) => ({
    text,
    importance: counts[text] || 1,
    timestamp: timestamps[text],
  }));

  result.sort((a, b) => b.importance - a.importance);

  return result;
}

/**
 * Add a complete history item manually (local-only).
 */
export function addHistoryItem(text: string, importance: number = 1): void {
  const sanitized = sanitizeHistoryText(text);
  if (
    sanitized.length < MIN_HISTORY_ITEM_LENGTH
    || sanitized.length > MAX_HISTORY_ITEM_LENGTH
  ) {
    return;
  }

  if (!canUseLocalStorage()) return;

  try {
    const items = loadHistory();
    const filtered = items.filter((i) => i !== sanitized);
    const newItems = [...filtered, sanitized].slice(-MAX_HISTORY_ITEMS);
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(newItems));

    const counts = loadCounts();
    const timestamps = loadTimestamps();
    counts[sanitized] = Math.max(1, Math.floor(importance));
    const cleaned = cleanupCounts(counts, timestamps);
    window.localStorage.setItem(HISTORY_COUNTS_KEY, JSON.stringify(cleaned));
    window.localStorage.setItem(HISTORY_TIMESTAMPS_KEY, JSON.stringify(timestamps));

    saveTimestamps([sanitized]);
  } catch {
    // Ignore errors
  }
}

/**
 * Update an existing history item's content and/or importance (local-only).
 */
export function updateHistoryItem(
  oldText: string,
  newText: string,
  importance: number
): void {
  if (!canUseLocalStorage()) return;

  const sanitizedNew = sanitizeHistoryText(newText);
  if (
    sanitizedNew.length < MIN_HISTORY_ITEM_LENGTH
    || sanitizedNew.length > MAX_HISTORY_ITEM_LENGTH
  ) {
    return;
  }

  try {
    const items = loadHistory();
    const counts = loadCounts();
    const timestamps = loadTimestamps();

    const index = items.indexOf(oldText);
    if (index === -1) {
      addHistoryItem(sanitizedNew, importance);
      return;
    }

    if (oldText !== sanitizedNew) {
      const existingIndex = items.indexOf(sanitizedNew);
      if (existingIndex !== -1 && existingIndex !== index) {
        items.splice(index, 1);
        delete counts[oldText];
        delete timestamps[oldText];
        counts[sanitizedNew] = Math.max(
          counts[sanitizedNew] || 1,
          Math.max(1, Math.floor(importance))
        );
      } else {
        items[index] = sanitizedNew;
        delete counts[oldText];
        if (timestamps[oldText]) {
          timestamps[sanitizedNew] = timestamps[oldText];
          delete timestamps[oldText];
        }
        counts[sanitizedNew] = Math.max(1, Math.floor(importance));
      }
    } else {
      counts[oldText] = Math.max(1, Math.floor(importance));
    }

    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items));
    const cleaned = cleanupCounts(counts, timestamps);
    window.localStorage.setItem(HISTORY_COUNTS_KEY, JSON.stringify(cleaned));
    window.localStorage.setItem(HISTORY_TIMESTAMPS_KEY, JSON.stringify(timestamps));
  } catch {
    // Ignore errors
  }
}

/**
 * Clear history items with low importance (importance <= threshold).
 * @returns Number of items deleted
 */
export function clearLowImportanceHistory(threshold: number = 1): number {
  if (!canUseLocalStorage()) return 0;

  try {
    const items = loadHistory();
    const counts = loadCounts();
    const timestamps = loadTimestamps();

    let deletedCount = 0;
    const itemsToKeep: string[] = [];

    for (const item of items) {
      const importance = counts[item] || 1;
      if (importance <= threshold) {
        delete counts[item];
        delete timestamps[item];
        deletedCount++;
      } else {
        itemsToKeep.push(item);
      }
    }

    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(itemsToKeep));
    window.localStorage.setItem(HISTORY_COUNTS_KEY, JSON.stringify(counts));
    window.localStorage.setItem(HISTORY_TIMESTAMPS_KEY, JSON.stringify(timestamps));

    return deletedCount;
  } catch {
    return 0;
  }
}
