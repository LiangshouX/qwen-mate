import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useInputHistory } from './useInputHistory.js';

const STORAGE_KEY = 'chat-input-history';
const SIMULATED_QUOTA_LIMIT = 180;

function createEditable() {
  const el = document.createElement('div');
  document.body.appendChild(el);

  // JSDOM doesn't fully implement `innerText`; map it to `textContent` for our tests.
  if (typeof (el as unknown as { innerText?: unknown }).innerText === 'undefined') {
    Object.defineProperty(el, 'innerText', {
      get() {
        return this.textContent ?? '';
      },
      set(value: string) {
        this.textContent = value;
      },
      configurable: true,
    });
  }

  return el;
}

function keyEvent(key: string) {
  return {
    key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  };
}

function readStored(): string[] {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  return JSON.parse(raw) as string[];
}

describe('useInputHistory', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.body.innerHTML = '';
  });

  it('loads history from localStorage and navigates with ArrowUp/ArrowDown', () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(['a', 'b', 'c']));
    const editable = createEditable();

    const { result } = renderHook(() =>
      useInputHistory({
        editableRef: { current: editable },
        getTextContent: () => editable.innerText,
        handleInput: vi.fn(),
      })
    );

    expect(result.current.handleKeyDown(keyEvent('ArrowUp'))).toBe(true);
    expect(editable.innerText).toBe('c');

    expect(result.current.handleKeyDown(keyEvent('ArrowUp'))).toBe(true);
    expect(editable.innerText).toBe('b');

    expect(result.current.handleKeyDown(keyEvent('ArrowDown'))).toBe(true);
    expect(editable.innerText).toBe('c');

    expect(result.current.handleKeyDown(keyEvent('ArrowDown'))).toBe(true);
    expect(editable.innerText).toBe('');
  });

  it('does not start navigation when input is not empty', () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(['a']));
    const editable = createEditable();
    editable.innerText = 'hello';

    const { result } = renderHook(() =>
      useInputHistory({
        editableRef: { current: editable },
        getTextContent: () => editable.innerText,
        handleInput: vi.fn(),
      })
    );

    expect(result.current.handleKeyDown(keyEvent('ArrowUp'))).toBe(false);
    expect(editable.innerText).toBe('hello');
  });

  it('deduplicates consecutive identical records', () => {
    const editable = createEditable();
    const { result } = renderHook(() =>
      useInputHistory({
        editableRef: { current: editable },
        getTextContent: () => editable.innerText,
        handleInput: vi.fn(),
      })
    );

    result.current.record('same');
    result.current.record('same');

    expect(readStored()).toEqual(['same']);
  });

  it('caps history length to 100 items (keeps newest)', () => {
    const editable = createEditable();
    const { result } = renderHook(() =>
      useInputHistory({
        editableRef: { current: editable },
        getTextContent: () => editable.innerText,
        handleInput: vi.fn(),
      })
    );

    for (let i = 0; i < 120; i++) {
      result.current.record(`m${i}`);
    }

    const stored = readStored();
    expect(stored).toHaveLength(100);
    expect(stored[0]).toBe('m20');
    expect(stored[99]).toBe('m119');
  });

  it('records a complete prompt without punctuation splitting or record_input_history bridge calls', () => {
    const sendToJava = vi.fn();
    const previousSendToJava = window.sendToJava;
    window.sendToJava = sendToJava as never;
    try {
      const editable = createEditable();
      const { result } = renderHook(() =>
        useInputHistory({
          editableRef: { current: editable },
          getTextContent: () => editable.innerText,
          handleInput: vi.fn(),
        })
      );

      result.current.record('帮我检查一下配置文件，顺便跑个单测');

      expect(readStored()).toEqual(['帮我检查一下配置文件，顺便跑个单测']);
      expect(sendToJava).not.toHaveBeenCalled();
    } finally {
      if (previousSendToJava) {
        window.sendToJava = previousSendToJava;
      } else {
        delete (window as unknown as Record<string, unknown>).sendToJava;
      }
    }
  });

  it('only records whole prompts between 2 and 500 characters', () => {
    const editable = createEditable();
    const { result } = renderHook(() =>
      useInputHistory({
        editableRef: { current: editable },
        getTextContent: () => editable.innerText,
        handleInput: vi.fn(),
      })
    );

    result.current.record('a');
    expect(readStored()).toEqual([]);

    result.current.record('x'.repeat(501));
    expect(readStored()).toEqual([]);

    result.current.record('ok');
    expect(readStored()).toEqual(['ok']);

    const longPrompt = 'y'.repeat(500);
    result.current.record(longPrompt);
    expect(readStored()).toEqual(['ok', longPrompt]);
  });

  it('deduplicates repeated prompts by moving the latest occurrence to the end', () => {
    const editable = createEditable();
    const { result } = renderHook(() =>
      useInputHistory({
        editableRef: { current: editable },
        getTextContent: () => editable.innerText,
        handleInput: vi.fn(),
      })
    );

    result.current.record('first prompt');
    result.current.record('second prompt');
    result.current.record('first prompt');

    expect(readStored()).toEqual(['second prompt', 'first prompt']);
  });

  it('clears in-memory history when the settings page dispatches inputHistoryCleared', () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(['previous prompt']));
    const editable = createEditable();
    const { result } = renderHook(() =>
      useInputHistory({
        editableRef: { current: editable },
        getTextContent: () => editable.innerText,
        handleInput: vi.fn(),
      })
    );

    expect(result.current.handleKeyDown(keyEvent('ArrowUp'))).toBe(true);
    expect(editable.innerText).toBe('previous prompt');
    editable.innerText = '';

    window.dispatchEvent(new CustomEvent('inputHistoryCleared'));
    expect(result.current.handleKeyDown(keyEvent('ArrowUp'))).toBe(false);
    expect(editable.innerText).toBe('');
  });

  it('saves and restores draft when navigating history', () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(['x']));
    const editable = createEditable();
    editable.innerText = '   ';

    const { result } = renderHook(() =>
      useInputHistory({
        editableRef: { current: editable },
        getTextContent: () => editable.innerText,
        handleInput: vi.fn(),
      })
    );

    expect(result.current.handleKeyDown(keyEvent('ArrowUp'))).toBe(true);
    expect(editable.innerText).toBe('x');

    expect(result.current.handleKeyDown(keyEvent('ArrowDown'))).toBe(true);
    expect(editable.innerText).toBe('   ');
  });

  it('handles localStorage quota by dropping older entries and retrying', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
    const backingStore: Record<string, string> = {};
    const storage = {
      getItem(key: string) {
        return Object.prototype.hasOwnProperty.call(backingStore, key) ? backingStore[key] : null;
      },
      setItem(key: string, value: string) {
        const str = String(value);
        if (key === STORAGE_KEY && str.length > SIMULATED_QUOTA_LIMIT) {
          throw new DOMException('quota', 'QuotaExceededError');
        }
        backingStore[key] = str;
      },
      removeItem(key: string) {
        delete backingStore[key];
      },
      clear() {
        Object.keys(backingStore).forEach((key) => delete backingStore[key]);
      },
      key(index: number) {
        return Object.keys(backingStore)[index] ?? null;
      },
      get length() {
        return Object.keys(backingStore).length;
      },
    } satisfies Storage;

    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: storage,
    });

    try {
      const editable = createEditable();
      const { result } = renderHook(() =>
        useInputHistory({
          editableRef: { current: editable },
          getTextContent: () => editable.innerText,
          handleInput: vi.fn(),
        })
      );

      result.current.record('a'.repeat(100));
      result.current.record('b'.repeat(100));
      result.current.record('c'.repeat(100));

      const stored = readStored();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toBe('c'.repeat(100));
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(window, 'localStorage', originalDescriptor);
      }
    }
  });

  it('ignores invalid JSON in localStorage', () => {
    window.localStorage.setItem(STORAGE_KEY, '{invalid_json');
    const editable = createEditable();

    const { result } = renderHook(() =>
      useInputHistory({
        editableRef: { current: editable },
        getTextContent: () => editable.innerText,
        handleInput: vi.fn(),
      })
    );

    expect(result.current.handleKeyDown(keyEvent('ArrowUp'))).toBe(false);
    expect(editable.innerText).toBe('');
  });

  it('ignores non-array JSON in localStorage', () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ a: 1 }));
    const editable = createEditable();

    const { result } = renderHook(() =>
      useInputHistory({
        editableRef: { current: editable },
        getTextContent: () => editable.innerText,
        handleInput: vi.fn(),
      })
    );

    expect(result.current.handleKeyDown(keyEvent('ArrowUp'))).toBe(false);
    expect(editable.innerText).toBe('');
  });

  it('handles localStorage being unavailable without crashing', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('localStorage unavailable');
      },
    });

    try {
      const editable = createEditable();
      const { result } = renderHook(() =>
        useInputHistory({
          editableRef: { current: editable },
          getTextContent: () => editable.innerText,
          handleInput: vi.fn(),
        })
      );

      expect(() => result.current.record('hello')).not.toThrow();
      expect(() => result.current.handleKeyDown(keyEvent('ArrowUp'))).not.toThrow();
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(window, 'localStorage', originalDescriptor);
      }
    }
  });

  it('resets navigation when other keys are pressed', () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(['a', 'b']));
    const editable = createEditable();

    const { result } = renderHook(() =>
      useInputHistory({
        editableRef: { current: editable },
        getTextContent: () => editable.innerText,
        handleInput: vi.fn(),
      })
    );

    expect(result.current.handleKeyDown(keyEvent('ArrowUp'))).toBe(true);
    expect(editable.innerText).toBe('b');

    expect(result.current.handleKeyDown(keyEvent('x'))).toBe(false);
    expect(result.current.handleKeyDown(keyEvent('ArrowDown'))).toBe(false);
  });
});
