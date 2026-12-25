import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type Context,
  type RefObject,
} from 'react';
import { MessagesContext } from '../../../contexts/MessagesContext.js';
import { SessionContext } from '../../../contexts/SessionContext.js';
import {
  FOLLOWUP_SUGGESTION_STORAGE_KEY,
  UIStateContext,
} from '../../../contexts/UIStateContext.js';
import { forceWebviewRepaint } from '../../../utils/forceWebviewRepaint.js';

/** DOM CustomEvent used to fan out backend follow-up pushes to mounted inputs. */
export const FOLLOWUP_SUGGESTION_EVENT = 'qwenmate:followup-suggestion';
/** DOM CustomEvent broadcast when an accepted/typed/submitted suggestion is cleared. */
export const FOLLOWUP_SUGGESTION_CLEAR_EVENT = 'qwenmate:followup-suggestion-clear';

const INVISIBLE_CHARS_RE = /[\u200B-\u200D\uFEFF]/g;
const FALLBACK_STORAGE_KEY = 'followupSuggestionEnabled';
/**
 * Grace window after this input box's own stream ends during which a push
 * carrying a session id is still accepted while `activeSessionId` is null
 * (covers the first-turn late `setSessionId` hydration race).
 */
const LOCAL_TURN_END_GRACE_MS = 25_000;

/**
 * Session-id admission rule for both consuming payloads and rendering the
 * visible ghost:
 * - Active session known: accept unnamed pushes or pushes for that session.
 * - Active session unknown (null): accept unnamed pushes, or named pushes
 *   only within 25s of this input box's own turn ending. This fixes the
 *   first-turn hydration race without letting idle tabs accept pushes.
 */
function isSessionIdAcceptable(
  payloadSessionId: string | undefined,
  activeSessionId: string | null,
  lastLocalTurnEndedAt: number,
  now: number,
): boolean {
  if (activeSessionId) {
    return !payloadSessionId || payloadSessionId === activeSessionId;
  }
  if (!payloadSessionId) return true;
  return (
    lastLocalTurnEndedAt > 0
    && now - lastLocalTurnEndedAt < LOCAL_TURN_END_GRACE_MS
  );
}

export interface FollowupSuggestionPayload {
  sessionId?: string;
  suggestion?: string;
  promptId?: string;
}

interface FollowupSuggestionWindow extends Window {
  onFollowupSuggestion?: (json: string) => void;
  __pendingFollowupSuggestion?: string;
}

function readWindow(): FollowupSuggestionWindow | null {
  return typeof window === 'undefined' ? null : (window as unknown as FollowupSuggestionWindow);
}

function isVisuallyEmpty(text: string): boolean {
  return !text.replace(INVISIBLE_CHARS_RE, '').trim();
}

function readStoredFollowupEnabled(): boolean {
  try {
    const w = readWindow();
    if (!w || !w.localStorage) return true;
    const key = FOLLOWUP_SUGGESTION_STORAGE_KEY || FALLBACK_STORAGE_KEY;
    const raw = w.localStorage.getItem(key);
    if (raw === null) return true;
    return raw !== 'false';
  } catch {
    return true;
  }
}

/**
 * Parse a raw `window.onFollowupSuggestion` payload. Returns null for
 * malformed JSON or an empty suggestion so callers can safely ignore it.
 */
export function parseFollowupSuggestionPayload(raw: unknown): FollowupSuggestionPayload | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const data = parsed as Record<string, unknown>;
    const suggestion = typeof data.suggestion === 'string' ? data.suggestion.trim() : '';
    if (!suggestion) return null;
    return {
      sessionId: typeof data.sessionId === 'string' ? data.sessionId : undefined,
      suggestion,
      promptId: typeof data.promptId === 'string' ? data.promptId : undefined,
    };
  } catch {
    return null;
  }
}

function removePendingFollowupSuggestion(): void {
  const w = readWindow();
  if (!w) return;
  delete w.__pendingFollowupSuggestion;
}

/**
 * Bridge sink installed early (before React mounts) so a backend push that
 * races startup is retained and forwarded as a DOM event instead of dropped.
 */
export function dispatchFollowupSuggestion(payload: string): void {
  if (typeof payload !== 'string' || !payload.trim()) return;
  const w = readWindow();
  if (!w) return;
  w.__pendingFollowupSuggestion = payload;
  w.dispatchEvent(new CustomEvent<string>(FOLLOWUP_SUGGESTION_EVENT, { detail: payload }));
}

/** Ensure `window.onFollowupSuggestion` points at the forwarding bridge sink. */
export function installFollowupSuggestionBridge(): void {
  const w = readWindow();
  if (!w) return;
  if (w.onFollowupSuggestion !== dispatchFollowupSuggestion) {
    w.onFollowupSuggestion = dispatchFollowupSuggestion;
  }
}

/**
 * Clear the pending payload and notify any mounted input hook that the ghost
 * suggestion must disappear (typing, paste, submit, ArrowUp history, etc.).
 */
export function clearFollowupSuggestion(): void {
  const w = readWindow();
  if (!w) return;
  removePendingFollowupSuggestion();
  w.dispatchEvent(new CustomEvent(FOLLOWUP_SUGGESTION_CLEAR_EVENT));
}

function useOptionalContext<T>(context: Context<T | null> | undefined): T | null {
  return context ? useContext(context) : null;
}

/** Unified follow-up suggestion switch (UIStateContext, stored fallback for tests). */
export function useFollowupSuggestionEnabled(): boolean {
  const uiState = useOptionalContext(UIStateContext);
  return uiState?.followupSuggestionEnabled ?? readStoredFollowupEnabled();
}

function applySuggestionToEditable(editable: HTMLDivElement, suggestion: string): void {
  try {
    editable.innerText = suggestion;
  } catch {
    editable.textContent = suggestion;
  }
  try {
    const range = document.createRange();
    const selection = window.getSelection();
    if (!selection) return;
    range.selectNodeContents(editable);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {
    // JCEF/IME edge cases can throw on DOM selection APIs; the text is already filled.
  }
}

export interface UseFollowupSuggestionOptions {
  editableRef: RefObject<HTMLDivElement | null>;
  getTextContent: () => string;
  handleInput: (inputType?: string) => void;
  /** Override the UIStateContext follow-up suggestion switch. */
  enabled?: boolean;
  /** Override the active session id from SessionContext. */
  sessionId?: string | null;
  /** Override the streaming state from MessagesContext. */
  isStreaming?: boolean;
  /** Returns true while any dropdown completion menu is open. */
  hasOpenCompletionMenu?: () => boolean;
}

export interface UseFollowupSuggestionReturn {
  /** Visible ghost suggestion text (empty when hidden). */
  ghostSuggestion: string;
  hasGhostSuggestion: boolean;
  /** Consume the visible suggestion and return the text to fill (never submits). */
  accept: () => string | null;
  /** Clear the current ghost suggestion and any pending bridge payload. */
  clear: () => void;
}

/**
 * Renders the Qwen-Code-style ghost follow-up suggestion on an empty chat
 * input. Only accepts suggestions for the active session while the feature is
 * enabled and the model is not streaming.
 *
 * Keyboard contract:
 * - Tab / ArrowRight fills the suggestion into the input and places the caret
 *   at the end without submitting.
 * - Any typing/paste, submit, history recall, session switch or streaming
 *   start clears the ghost suggestion immediately.
 */
export function useFollowupSuggestion({
  editableRef,
  getTextContent,
  handleInput,
  enabled,
  sessionId,
  isStreaming,
  hasOpenCompletionMenu,
}: UseFollowupSuggestionOptions): UseFollowupSuggestionReturn {
  const sessionCtx = useOptionalContext(SessionContext);
  const uiState = useOptionalContext(UIStateContext);
  const messagesCtx = useOptionalContext(MessagesContext);

  const followupEnabled = enabled !== undefined
    ? enabled
    : (uiState?.followupSuggestionEnabled ?? readStoredFollowupEnabled());
  const activeSessionId = sessionId !== undefined
    ? sessionId
    : (sessionCtx?.currentSessionId ?? null);
  const streaming = isStreaming !== undefined
    ? isStreaming
    : Boolean(messagesCtx?.loading || messagesCtx?.streamingActive);

  const [suggestion, setSuggestion] = useState<FollowupSuggestionPayload | null>(null);
  const visibleSuggestionRef = useRef('');
  /** Timestamp (ms) of this input box's own most recent stream end. */
  const lastLocalTurnEndedAtRef = useRef(0);
  const handleInputRef = useRef(handleInput);
  handleInputRef.current = handleInput;

  const latestRef = useRef({
    activeSessionId,
    followupEnabled,
    streaming,
    getTextContent,
    hasOpenCompletionMenu,
  });
  latestRef.current = {
    activeSessionId,
    followupEnabled,
    streaming,
    getTextContent,
    hasOpenCompletionMenu,
  };

  const consumePayload = useCallback((raw: string) => {
    const w = readWindow();
    if (w && w.__pendingFollowupSuggestion === raw) {
      delete w.__pendingFollowupSuggestion;
    }
    const payload = parseFollowupSuggestionPayload(raw);
    if (!payload) return;
    const latest = latestRef.current;
    if (!latest.followupEnabled || latest.streaming) return;
    if (!isSessionIdAcceptable(
      payload.sessionId,
      latest.activeSessionId,
      lastLocalTurnEndedAtRef.current,
      Date.now(),
    )) return;
    if (latest.hasOpenCompletionMenu?.()) return;
    if (!isVisuallyEmpty(latest.getTextContent())) return;
    setSuggestion(payload);
  }, []);

  const clear = useCallback(() => {
    setSuggestion(null);
    clearFollowupSuggestion();
  }, []);

  const accept = useCallback((): string | null => {
    const current = visibleSuggestionRef.current;
    if (!current) return null;
    const latest = latestRef.current;
    if (!latest.followupEnabled || latest.streaming) return null;
    if (latest.hasOpenCompletionMenu?.()) return null;
    if (!isVisuallyEmpty(latest.getTextContent())) return null;
    setSuggestion(null);
    removePendingFollowupSuggestion();
    return current;
  }, []);

  // Bridge subscription: consumes both live DOM events and an early buffered payload.
  useEffect(() => {
    installFollowupSuggestionBridge();
    const handlePayloadEvent = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (typeof detail === 'string') {
        consumePayload(detail);
      }
    };
    const handleClearEvent = () => {
      setSuggestion(null);
    };
    window.addEventListener(FOLLOWUP_SUGGESTION_EVENT, handlePayloadEvent);
    window.addEventListener(FOLLOWUP_SUGGESTION_CLEAR_EVENT, handleClearEvent);
    const w = readWindow();
    if (w && typeof w.__pendingFollowupSuggestion === 'string') {
      consumePayload(w.__pendingFollowupSuggestion);
    }
    return () => {
      window.removeEventListener(FOLLOWUP_SUGGESTION_EVENT, handlePayloadEvent);
      window.removeEventListener(FOLLOWUP_SUGGESTION_CLEAR_EVENT, handleClearEvent);
    };
  }, [consumePayload]);

  // Track this input box's own stream end (for the null-activeSession grace
  // window) and clear state when the active session really changes.
  // A `null -> id` transition right after a turn is the backend's late
  // `setSessionId` hydration, not a session switch: keep the recent turn-end
  // timestamp and any ghost already accepted for that new session.
  const previousSessionIdRef = useRef(activeSessionId);
  const previousStreamingRef = useRef(streaming);
  useEffect(() => {
    const sessionChanged = previousSessionIdRef.current !== activeSessionId;
    const wasStreaming = previousStreamingRef.current;
    previousStreamingRef.current = streaming;

    if (sessionChanged) {
      const isLateHydration = previousSessionIdRef.current === null && activeSessionId !== null;
      previousSessionIdRef.current = activeSessionId;
      if (isLateHydration) return;
      lastLocalTurnEndedAtRef.current = 0;
      clearFollowupSuggestion();
      return;
    }

    if (wasStreaming && !streaming) {
      lastLocalTurnEndedAtRef.current = Date.now();
    }
  }, [activeSessionId, streaming]);

  // Clear when the feature is disabled or a new stream starts.
  useEffect(() => {
    if (!followupEnabled) {
      clearFollowupSuggestion();
    }
  }, [followupEnabled]);

  useEffect(() => {
    if (streaming) {
      clearFollowupSuggestion();
    }
  }, [streaming]);

  // Any typed character or paste clears the ghost immediately (even if a
  // caller bypasses the coordinator's syncInlineCompletion path).
  useEffect(() => {
    const editable = editableRef.current;
    if (!editable) return;
    const handleNativeInput = () => {
      const text = latestRef.current.getTextContent();
      if (!isVisuallyEmpty(text)) {
        clearFollowupSuggestion();
      }
    };
    editable.addEventListener('input', handleNativeInput);
    return () => editable.removeEventListener('input', handleNativeInput);
  }, [editableRef]);

  // Tab / ArrowRight accept the ghost suggestion without submitting.
  useEffect(() => {
    const handleNativeKeyDown = (event: KeyboardEvent) => {
      const current = visibleSuggestionRef.current;
      if (!current) return;
      if (event.key !== 'Tab' && event.key !== 'ArrowRight') return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (event.isComposing || event.keyCode === 229) return;
      const editable = editableRef.current;
      if (!editable) return;
      const target = event.target as Node | null;
      if (target && target !== editable && !editable.contains(target)) return;
      const accepted = accept();
      if (!accepted) return;
      event.preventDefault();
      event.stopPropagation();
      applySuggestionToEditable(editable, accepted);
      handleInputRef.current();
    };
    document.addEventListener('keydown', handleNativeKeyDown, true);
    return () => document.removeEventListener('keydown', handleNativeKeyDown, true);
  }, [accept, editableRef]);

  const inputEmpty = isVisuallyEmpty(getTextContent());
  const menuOpen = hasOpenCompletionMenu ? hasOpenCompletionMenu() : false;
  const ghostSuggestion = (
    suggestion !== null
    && isSessionIdAcceptable(
      suggestion.sessionId,
      activeSessionId,
      lastLocalTurnEndedAtRef.current,
      Date.now(),
    )
    && followupEnabled
    && !streaming
    && inputEmpty
    && !menuOpen
  )
    ? suggestion.suggestion ?? ''
    : '';
  visibleSuggestionRef.current = ghostSuggestion;

  // JCEF OSR can stay idle when keyboard/mouse are still; nudge a repaint
  // whenever the visible ghost flips between empty and non-empty so the
  // suggestion appears/disappears on screen immediately.
  const previousGhostSuggestionRef = useRef('');
  useEffect(() => {
    if (previousGhostSuggestionRef.current === ghostSuggestion) return;
    previousGhostSuggestionRef.current = ghostSuggestion;
    forceWebviewRepaint('followup-ghost-change');
  }, [ghostSuggestion]);

  return {
    ghostSuggestion,
    hasGhostSuggestion: ghostSuggestion.length > 0,
    accept,
    clear,
  };
}
