import { describe, it, expect, beforeEach } from 'vitest';
import {
  applySessionFollowStateFromBridge,
  getSessionFollowSnapshot,
  isLiveFollowRunning,
  parseSessionFollowState,
  resetSessionFollowStateForTests,
  subscribeSessionFollowState,
} from './sessionFollowState';

describe('sessionFollowState store', () => {
  beforeEach(() => {
    resetSessionFollowStateForTests();
  });

  it('parses follow payloads and ignores malformed or empty states', () => {
    expect(parseSessionFollowState('{bad json')).toEqual({
      sessionId: '',
      following: false,
      running: false,
    });
    expect(parseSessionFollowState({ sessionId: '', following: true, running: true })).toEqual({
      sessionId: '',
      following: false,
      running: false,
    });
    expect(parseSessionFollowState({
      sessionId: 'sess-1',
      following: true,
      running: true,
      source: 'cli',
    })).toEqual({
      sessionId: 'sess-1',
      following: true,
      running: true,
      source: 'cli',
    });
    expect(parseSessionFollowState({ sessionId: 'sess-1', following: true, running: false })).toEqual({
      sessionId: 'sess-1',
      following: true,
      running: false,
    });
  });

  it('notifies subscribers only when the snapshot changes', () => {
    let calls = 0;
    const unsubscribe = subscribeSessionFollowState(() => {
      calls += 1;
    });
    applySessionFollowStateFromBridge(JSON.stringify({
      sessionId: 'sess-1',
      following: true,
      running: true,
      source: 'cli',
    }));
    expect(calls).toBe(1);
    expect(getSessionFollowSnapshot()).toMatchObject({
      sessionId: 'sess-1',
      following: true,
      running: true,
    });

    applySessionFollowStateFromBridge(JSON.stringify({
      sessionId: 'sess-1',
      following: true,
      running: true,
      source: 'cli',
    }));
    expect(calls).toBe(1);

    applySessionFollowStateFromBridge(JSON.stringify({
      sessionId: '',
      following: false,
      running: false,
    }));
    expect(calls).toBe(2);
    expect(getSessionFollowSnapshot().following).toBe(false);
    unsubscribe();
  });

  it('matches the running live-follow marker only for the displayed session', () => {
    const state = parseSessionFollowState({
      sessionId: 'sess-1',
      following: true,
      running: true,
    });
    expect(isLiveFollowRunning(state, 'sess-1')).toBe(true);
    expect(isLiveFollowRunning(state, 'sess-2')).toBe(false);
    expect(isLiveFollowRunning(state, null)).toBe(false);

    const idleState = parseSessionFollowState({
      sessionId: 'sess-1',
      following: true,
      running: false,
    });
    expect(isLiveFollowRunning(idleState, 'sess-1')).toBe(false);
  });
});
