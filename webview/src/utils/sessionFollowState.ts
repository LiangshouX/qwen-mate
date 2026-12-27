import { useSyncExternalStore } from 'react';

/**
 * Live-follow marker for a session owned by an external Qwen Code CLI process.
 * Java polls the CLI transcript and pushes `{ sessionId, following, running }`;
 * the chat view uses `running` to keep the trailing turn rendered as live instead
 * of mistaking a loaded snapshot for an interrupted/stopped turn.
 */
export interface SessionFollowSnapshot {
  sessionId: string;
  following: boolean;
  running: boolean;
  source?: string;
}

const IDLE_SNAPSHOT: SessionFollowSnapshot = {
  sessionId: '',
  following: false,
  running: false,
};

let snapshot: SessionFollowSnapshot = IDLE_SNAPSHOT;
const listeners = new Set<() => void>();

function sameSnapshot(a: SessionFollowSnapshot, b: SessionFollowSnapshot): boolean {
  return a.sessionId === b.sessionId
    && a.following === b.following
    && a.running === b.running
    && a.source === b.source;
}

export function parseSessionFollowState(payload: string | unknown): SessionFollowSnapshot {
  let raw: unknown = payload;
  if (typeof payload === 'string') {
    try {
      raw = JSON.parse(payload);
    } catch {
      return IDLE_SNAPSHOT;
    }
  }
  if (!raw || typeof raw !== 'object') {
    return IDLE_SNAPSHOT;
  }
  const record = raw as Record<string, unknown>;
  const sessionId = typeof record.sessionId === 'string' ? record.sessionId.trim() : '';
  const following = record.following === true && sessionId.length > 0;
  if (!following) {
    return IDLE_SNAPSHOT;
  }
  const running = record.running === true;
  const source = typeof record.source === 'string' ? record.source.trim() : '';
  return source
    ? { sessionId, following: true, running, source }
    : { sessionId, following: true, running };
}

export function applySessionFollowStateFromBridge(payload: string | unknown): void {
  const next = parseSessionFollowState(payload);
  if (sameSnapshot(snapshot, next)) {
    return;
  }
  snapshot = next;
  for (const listener of listeners) {
    listener();
  }
}

/** True when the currently displayed session is live-followed and mid-turn. */
export function isLiveFollowRunning(
  state: SessionFollowSnapshot,
  currentSessionId: string | null | undefined,
): boolean {
  return Boolean(
    state.following
    && state.running
    && state.sessionId
    && currentSessionId
    && state.sessionId === currentSessionId,
  );
}

export function getSessionFollowSnapshot(): SessionFollowSnapshot {
  return snapshot;
}

export function subscribeSessionFollowState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSessionFollowState(): SessionFollowSnapshot {
  return useSyncExternalStore(
    subscribeSessionFollowState,
    getSessionFollowSnapshot,
    getSessionFollowSnapshot,
  );
}

export function resetSessionFollowStateForTests(): void {
  snapshot = IDLE_SNAPSHOT;
  for (const listener of listeners) {
    listener();
  }
}
