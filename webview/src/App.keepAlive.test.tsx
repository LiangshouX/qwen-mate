import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { UIStateProvider, useUIState } from './contexts/UIStateContext';

const mocks = vi.hoisted(() => {
  const noop = vi.fn();
  return {
    repaint: vi.fn(),
    chatMountCount: { current: 0 },
    modelState: {
      currentProvider: 'qwen',
      selectedModel: 'qwen3-coder-plus',
      permissionMode: 'default',
      selectedAgent: undefined,
      sdkStatusLoading: false,
      sdkStatusError: null,
      retrySdkStatus: noop,
      currentSdkInstalled: true,
      alwaysThinkingEnabled: false,
      reasoningEffort: 'medium',
      streamingEnabledSetting: true,
      managedMemoryEnabledSetting: false,
      sendShortcut: 'enter',
      autoOpenFileEnabled: false,
      usagePercentage: 0,
      usageUsedTokens: undefined,
      usageMaxTokens: undefined,
      handleModeSelect: noop,
      handleModelSelect: noop,
      handleAgentSelect: noop,
      handleReasoningChange: noop,
      handleToggleThinking: noop,
      handleStreamingEnabledChange: noop,
      handleManagedMemoryEnabledChange: noop,
      handleAutoOpenFileEnabledChange: noop,
      handleSendShortcutChange: noop,
    },
    chatController: {
      sessionTitle: 'Test session',
      mergedMessages: [],
      getMessageText: () => '',
      getContentBlocks: () => [],
      findToolResult: () => undefined,
      getToolResultRaw: () => undefined,
      subagents: [],
      globalTodos: [],
      filteredFileChanges: [],
      subagentHistoryCtxValue: {},
      sessionIdCtxValue: {},
      chatInputRef: { current: null },
      messagesContainerRef: { current: null },
      messagesEndRef: { current: null },
      inputAreaRef: { current: null },
      isAutoScrollingRef: { current: false },
      handleUndoFile: noop,
      onDiscardAll: noop,
      handleKeepAll: noop,
      handleSubmit: noop,
      interruptSession: noop,
      messageQueue: [],
      dequeueMessage: noop,
      reorderMessageQueue: noop,
      handleEditQueuedMessage: noop,
      handleRestoreQueuedMessages: noop,
      handleNavigateToProviderSettings: noop,
      wrappedHandleProviderSelect: noop,
      createNewSession: noop,
      loadHistorySession: noop,
      deleteHistorySession: noop,
      deleteHistorySessions: noop,
      exportHistorySession: noop,
      toggleFavoriteSession: noop,
      updateHistoryTitle: noop,
      showNewSessionConfirm: false,
      handleConfirmNewSession: noop,
      handleCancelNewSession: noop,
      showInterruptConfirm: false,
      handleConfirmInterrupt: noop,
      handleCancelInterrupt: noop,
    },
  };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));

vi.mock('./hooks', () => ({
  useThemeInit: () => {},
  useContextActions: () => {},
  useModelProviderState: () => mocks.modelState,
}));

vi.mock('./utils/forceWebviewRepaint', () => ({
  forceWebviewRepaint: mocks.repaint,
}));

vi.mock('./applyHistoryModel', () => ({
  createApplyHistoryModel: () => () => {},
}));

vi.mock('./useAppGlobalEffects', () => ({
  useAppGlobalEffects: () => {},
}));

vi.mock('./useAppChatController', () => ({
  useAppChatController: () => mocks.chatController,
}));

vi.mock('./contexts/SessionContext', () => ({
  useSession: () => ({ historyData: { sessions: [], favorites: [] } }),
}));

vi.mock('./components/Toast', () => ({
  ToastContainer: () => null,
}));

vi.mock('./components/AppHeader', () => ({
  AppHeader: () => <div data-testid="app-header" />,
}));

vi.mock('./components/AppDialogMounts', () => ({
  AppDialogMounts: () => null,
}));

vi.mock('./components/AppSettingsOverlay', () => ({
  AppSettingsOverlay: () => <div data-testid="settings-overlay">settings</div>,
}));

vi.mock('./components/history/HistoryView', () => ({
  default: () => <div data-testid="history-view">history</div>,
}));

vi.mock('./components/AppChatArea', async () => {
  const React = await import('react');
  return {
    AppChatArea: () => {
      React.useEffect(() => {
        mocks.chatMountCount.current += 1;
        return () => {
          mocks.chatMountCount.current -= 1;
        };
      }, []);
      return React.createElement('div', { 'data-testid': 'chat-area' }, 'chat');
    },
  };
});

function ViewSwitcher() {
  const { setCurrentView } = useUIState();
  return (
    <div>
      <button data-testid="go-settings" onClick={() => setCurrentView('settings')}>settings</button>
      <button data-testid="go-history" onClick={() => setCurrentView('history')}>history</button>
      <button data-testid="go-chat" onClick={() => setCurrentView('chat')}>chat</button>
    </div>
  );
}

describe('App Keep-Alive view shell', () => {
  const originalRequestAnimationFrame = window.requestAnimationFrame;
  const originalCancelAnimationFrame = window.cancelAnimationFrame;

  beforeEach(() => {
    mocks.repaint.mockClear();
    mocks.chatMountCount.current = 0;
    window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = (() => {}) as typeof window.cancelAnimationFrame;
  });

  afterEach(() => {
    cleanup();
    window.requestAnimationFrame = originalRequestAnimationFrame;
    window.cancelAnimationFrame = originalCancelAnimationFrame;
  });

  it('keeps AppChatArea mounted across chat -> settings -> history -> chat and repaints after view switches', () => {
    const { container } = render(
      <UIStateProvider>
        <App />
        <ViewSwitcher />
      </UIStateProvider>,
    );

    const chatArea = screen.getByTestId('chat-area');
    const chatShell = container.querySelector('[data-app-chat-shell]') as HTMLElement;
    expect(chatShell).toBeTruthy();
    expect(mocks.chatMountCount.current).toBe(1);
    expect(mocks.repaint).not.toHaveBeenCalled();
    expect(chatShell.style.visibility).toBe('');
    expect(chatShell.getAttribute('aria-hidden')).toBeNull();

    fireEvent.click(screen.getByTestId('go-settings'));

    expect(screen.getByTestId('settings-overlay')).toBeTruthy();
    expect(chatShell.style.visibility).toBe('hidden');
    expect(chatShell.style.pointerEvents).toBe('none');
    expect(chatShell.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByTestId('chat-area')).toBe(chatArea);
    expect(mocks.chatMountCount.current).toBe(1);
    expect(mocks.repaint).toHaveBeenCalledWith('view-change:settings');

    fireEvent.click(screen.getByTestId('go-history'));

    const historyOverlay = container.querySelector('[data-view-overlay="history"]') as HTMLElement;
    expect(historyOverlay).toBeTruthy();
    expect(screen.getByTestId('history-view')).toBeTruthy();
    expect(historyOverlay.style.position).toBe('fixed');
    expect(historyOverlay.style.inset).toMatch(/^0(px)?$/);
    expect(historyOverlay.style.zIndex).toBe('100');
    expect(historyOverlay.style.isolation).toBe('isolate');
    expect(historyOverlay.style.background).toContain('var(--bg-canvas)');
    expect(screen.getByTestId('chat-area')).toBe(chatArea);
    expect(mocks.chatMountCount.current).toBe(1);
    expect(mocks.repaint).toHaveBeenLastCalledWith('view-change:history');

    fireEvent.click(screen.getByTestId('go-chat'));

    expect(screen.queryByTestId('settings-overlay')).toBeNull();
    expect(screen.queryByTestId('history-view')).toBeNull();
    expect(screen.getByTestId('chat-area')).toBe(chatArea);
    expect(mocks.chatMountCount.current).toBe(1);
    expect(chatShell.style.visibility).toBe('');
    expect(chatShell.style.pointerEvents).toBe('');
    expect(chatShell.getAttribute('aria-hidden')).toBeNull();
    expect(mocks.repaint).toHaveBeenLastCalledWith('view-change:chat');
  });
});
