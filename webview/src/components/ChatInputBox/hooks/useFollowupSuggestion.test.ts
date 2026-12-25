import { createElement, useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearFollowupSuggestion,
  useFollowupSuggestion,
  type UseFollowupSuggestionOptions,
} from './useFollowupSuggestion.js';

interface FollowupWindow extends Window {
  onFollowupSuggestion?: (json: string) => void;
  __pendingFollowupSuggestion?: string;
}

interface HarnessProps {
  sessionId?: string | null;
  enabled?: boolean;
  isStreaming?: boolean;
  menuOpen?: boolean;
  onSubmit?: (text: string) => void;
}

function Harness({
  sessionId = 's1',
  enabled = true,
  isStreaming = false,
  menuOpen = false,
  onSubmit = vi.fn(),
}: HarnessProps) {
  const editableRef = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState('');

  useEffect(() => {
    const el = editableRef.current;
    if (el && typeof (el as unknown as { innerText?: unknown }).innerText === 'undefined') {
      Object.defineProperty(el, 'innerText', {
        get() {
          return this.textContent ?? '';
        },
        set(next: string) {
          this.textContent = next;
        },
        configurable: true,
      });
    }
  });

  const getTextContent = useCallback(() => editableRef.current?.innerText ?? '', []);
  const handleInput = useCallback(() => {
    setValue(editableRef.current?.innerText ?? '');
  }, []);

  const options: UseFollowupSuggestionOptions = {
    editableRef,
    getTextContent,
    handleInput,
    enabled,
    sessionId,
    isStreaming,
    hasOpenCompletionMenu: () => menuOpen,
  };
  const followup = useFollowupSuggestion(options);

  return createElement(
    'div',
    null,
    createElement('div', {
      ref: editableRef,
      'data-testid': 'editable',
      contentEditable: true,
      role: 'textbox',
      suppressContentEditableWarning: true,
      onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (event.key === 'Enter') {
          onSubmit(editableRef.current?.innerText ?? '');
        }
      },
    }),
    createElement(
      'span',
      {
        'data-testid': 'ghost',
        'data-completion-suffix': followup.ghostSuggestion,
      },
      followup.ghostSuggestion,
    ),
    createElement('span', { 'data-testid': 'value' }, value),
  );
}

function pushSuggestion(payload: Record<string, unknown>): void {
  const handler = (window as unknown as FollowupWindow).onFollowupSuggestion;
  if (!handler) throw new Error('window.onFollowupSuggestion was not installed');
  act(() => {
    handler(JSON.stringify(payload));
  });
}

describe('useFollowupSuggestion', () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete (window as unknown as FollowupWindow).__pendingFollowupSuggestion;
    delete (window as unknown as FollowupWindow).onFollowupSuggestion;
  });

  afterEach(() => {
    cleanup();
    delete (window as unknown as FollowupWindow).__pendingFollowupSuggestion;
    delete (window as unknown as FollowupWindow).onFollowupSuggestion;
  });

  it.each(['Tab', 'ArrowRight'] as const)(
    'renders the ghost suggestion for the active session and fills it on %s without submitting',
    (key) => {
      const onSubmit = vi.fn();
      render(createElement(Harness, { sessionId: 's1', onSubmit }));

      pushSuggestion({ sessionId: 's1', suggestion: 'npm test', promptId: 'p1' });

      expect(screen.getByTestId('ghost').textContent).toBe('npm test');
      expect(screen.getByTestId('ghost').getAttribute('data-completion-suffix')).toBe('npm test');

      const editable = screen.getByTestId('editable') as HTMLDivElement;
      fireEvent.keyDown(editable, { key });

      expect(editable.innerText).toBe('npm test');
      expect(screen.getByTestId('ghost').textContent).toBe('');
      expect(screen.getByTestId('value').textContent).toBe('npm test');
      expect(onSubmit).not.toHaveBeenCalled();
    },
  );

  it('ignores suggestions pushed for a different session id', () => {
    render(createElement(Harness, { sessionId: 's1' }));

    pushSuggestion({ sessionId: 's2', suggestion: 'npm test', promptId: 'p2' });

    expect(screen.getByTestId('ghost').textContent).toBe('');
  });

  it('clears the ghost immediately when the user types a character or switches session', () => {
    const { rerender } = render(createElement(Harness, { sessionId: 's1' }));

    pushSuggestion({ sessionId: 's1', suggestion: 'npm test', promptId: 'p1' });
    expect(screen.getByTestId('ghost').textContent).toBe('npm test');

    const editable = screen.getByTestId('editable') as HTMLDivElement;
    editable.textContent = 'a';
    fireEvent.input(editable);
    expect(screen.getByTestId('ghost').textContent).toBe('');

    // Fresh suggestion, then switch session -> cleared immediately.
    editable.textContent = '';
    fireEvent.input(editable);
    pushSuggestion({ sessionId: 's1', suggestion: 'npm run build', promptId: 'p2' });
    expect(screen.getByTestId('ghost').textContent).toBe('npm run build');

    rerender(createElement(Harness, { sessionId: 's2' }));
    expect(screen.getByTestId('ghost').textContent).toBe('');
  });

  it('ignores pushes and hides the ghost when followupSuggestionEnabled is false', () => {
    const { rerender } = render(createElement(Harness, { sessionId: 's1', enabled: false }));

    pushSuggestion({ sessionId: 's1', suggestion: 'npm test', promptId: 'p1' });
    expect(screen.getByTestId('ghost').textContent).toBe('');

    rerender(createElement(Harness, { sessionId: 's1', enabled: true }));
    expect(screen.getByTestId('ghost').textContent).toBe('');
  });

  it('ignores pushes while streaming or while another completion menu is open', () => {
    const { rerender } = render(createElement(Harness, { sessionId: 's1', isStreaming: true }));

    pushSuggestion({ sessionId: 's1', suggestion: 'npm test', promptId: 'p1' });
    expect(screen.getByTestId('ghost').textContent).toBe('');

    rerender(createElement(Harness, { sessionId: 's1', isStreaming: false, menuOpen: true }));
    pushSuggestion({ sessionId: 's1', suggestion: 'npm test', promptId: 'p2' });
    expect(screen.getByTestId('ghost').textContent).toBe('');
  });

  it('clears on the external clear signal used by submit and history recall', () => {
    render(createElement(Harness, { sessionId: 's1' }));

    pushSuggestion({ sessionId: 's1', suggestion: 'npm test', promptId: 'p1' });
    expect(screen.getByTestId('ghost').textContent).toBe('npm test');

    act(() => clearFollowupSuggestion());
    expect(screen.getByTestId('ghost').textContent).toBe('');
  });

  it('consumes a payload buffered before the hook mounted (early startup bridge)', () => {
    (window as unknown as FollowupWindow).__pendingFollowupSuggestion = JSON.stringify({
      sessionId: 's1',
      suggestion: 'run the test suite',
      promptId: 'early-1',
    });

    render(createElement(Harness, { sessionId: 's1' }));

    expect(screen.getByTestId('ghost').textContent).toBe('run the test suite');
    expect((window as unknown as FollowupWindow).__pendingFollowupSuggestion).toBeUndefined();
  });
});
