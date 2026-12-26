import { useSyncExternalStore } from 'react';

export interface RunningSessionEntry {
  tabName: string;
}

export type RunningSessionsMap = Record<string, RunningSessionEntry>;

let snapshot: RunningSessionsMap = {};
const listeners = new Set<() => void>();

function sameSnapshot(a: RunningSessionsMap, b: RunningSessionsMap): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (a[key].tabName !== b[key].tabName) return false;
  }
  return true;
}

export function parseRunningSessions(payload: string | unknown): RunningSessionsMap {
  let raw: unknown = payload;
  if (typeof payload === 'string') {
    try {
      raw = JSON.parse(payload);
    } catch {
      return {};
    }
  }
  if (!Array.isArray(raw)) return {};

  const next: RunningSessionsMap = {};
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const sessionId = typeof record.sessionId === 'string' ? record.sessionId.trim() : '';
    if (!sessionId) continue;
    const tabName = typeof record.tabName === 'string' ? record.tabName.trim() : '';
    next[sessionId] = { tabName };
  }
  return next;
}

export function applyRunningSessionsFromBridge(payload: string | unknown): void {
  const next = parseRunningSessions(payload);
  if (sameSnapshot(snapshot, next)) return;
  snapshot = next;
  for (const listener of listeners) {
    listener();
  }
}

export function getRunningSessionsSnapshot(): RunningSessionsMap {
  return snapshot;
}

export function getRunningSessionEntry(sessionId: string): RunningSessionEntry | undefined {
  return snapshot[sessionId];
}

export function subscribeRunningSessions(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useRunningSessions(): RunningSessionsMap {
  return useSyncExternalStore(
    subscribeRunningSessions,
    getRunningSessionsSnapshot,
    getRunningSessionsSnapshot,
  );
}

export function resetRunningSessionsForTests(): void {
  snapshot = {};
  for (const listener of listeners) {
    listener();
  }
}
