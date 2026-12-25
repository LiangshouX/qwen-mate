import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import BehaviorTab from './BehaviorTab';
import { UIStateProvider, useUIState } from '../../../contexts/UIStateContext';
import {
  MAX_PERMISSION_DIALOG_TIMEOUT_SECONDS,
  MIN_PERMISSION_DIALOG_TIMEOUT_SECONDS,
} from '../../../utils/permissionDialogTimeout';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

function ToastSpy() {
  const { toasts } = useUIState();
  return <div data-testid="toast-spy">{toasts.map((toast) => toast.message).join('|')}</div>;
}

function renderBehaviorTab(overrides: Partial<ComponentProps<typeof BehaviorTab>> = {}) {
  const props = {
    streamingEnabled: true,
    onStreamingEnabledChange: vi.fn(),
    codexSandboxMode: 'workspace-write',
    onCodexSandboxModeChange: vi.fn(),
    sendShortcut: 'enter' as const,
    onSendShortcutChange: vi.fn(),
    autoOpenFileEnabled: false,
    onAutoOpenFileEnabledChange: vi.fn(),
    aiTitleGenerationEnabled: true,
    onAiTitleGenerationEnabledChange: vi.fn(),
    managedMemoryEnabled: false,
    onManagedMemoryEnabledChange: vi.fn(),
    managedMemoryOverridden: false,
    taskCompletionNotificationEnabled: false,
    onTaskCompletionNotificationEnabledChange: vi.fn(),
    askUserQuestionNotificationEnabled: false,
    onAskUserQuestionNotificationEnabledChange: vi.fn(),
    detailedOutputEnabled: false,
    onDetailedOutputEnabledChange: vi.fn(),
    systemNotificationOnlyWhenUnfocused: false,
    onSystemNotificationOnlyWhenUnfocusedChange: vi.fn(),
    askUserQuestionSoundNotificationEnabled: false,
    onAskUserQuestionSoundNotificationEnabledChange: vi.fn(),
    permissionDialogTimeoutSeconds: 300,
    onPermissionDialogTimeoutChange: vi.fn(),
    ...overrides,
  };

  render(
    <UIStateProvider>
      <ToastSpy />
      <BehaviorTab {...props} />
    </UIStateProvider>,
  );
  return props;
}

describe('BehaviorTab auto-collapse process toggle', () => {
  it('renders checked by default and fires the change callback with false on click', () => {
    const onAutoCollapseProcessEnabledChange = vi.fn();
    renderBehaviorTab({
      autoCollapseProcessEnabled: true,
      onAutoCollapseProcessEnabledChange,
    });

    const checkbox = screen.getByRole('checkbox', {
      name: 'settings.general.autoCollapseProcessLabel',
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect(screen.getByText('settings.general.autoCollapseProcessDesc')).toBeTruthy();

    fireEvent.click(checkbox);
    expect(onAutoCollapseProcessEnabledChange).toHaveBeenCalledWith(false);
  });

  it('renders unchecked when disabled and fires the change callback with true on click', () => {
    const onAutoCollapseProcessEnabledChange = vi.fn();
    renderBehaviorTab({
      autoCollapseProcessEnabled: false,
      onAutoCollapseProcessEnabledChange,
    });

    const checkbox = screen.getByRole('checkbox', {
      name: 'settings.general.autoCollapseProcessLabel',
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);

    fireEvent.click(checkbox);
    expect(onAutoCollapseProcessEnabledChange).toHaveBeenCalledWith(true);
  });

  it('embeds the smart follow-up suggestion surface instead of the legacy CRUD history panel', () => {
    renderBehaviorTab();

    expect(screen.getByTestId('followup-suggestion-embed')).toBeTruthy();
    expect(screen.getByText('settings.general.followupSuggestionLabel')).toBeTruthy();
  });
});

describe('BehaviorTab follow-up suggestion switch (R2-D6=A)', () => {
  afterEach(() => {
    localStorage.clear();
    window.sendToJava = undefined;
  });

  it('renders the ghost-text switch and clear-history button without legacy importance CRUD', () => {
    renderBehaviorTab();

    expect(screen.getByText('settings.general.followupSuggestionLabel')).toBeTruthy();
    expect(screen.getByText('settings.general.followupSuggestionDesc')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'settings.general.clearInputHistoryBtn' }),
    ).toBeTruthy();

    // Legacy 350-line CRUD panel controls are physically gone.
    expect(screen.queryByText('settings.other.historyCompletion.clearLow')).toBeNull();
    expect(screen.queryByText('settings.other.historyCompletion.clearLowHint')).toBeNull();
    expect(screen.queryByText('settings.other.historyCompletion.manageHistory')).toBeNull();
    expect(screen.queryByText('settings.other.historyCompletion.importance')).toBeNull();
    expect(screen.queryByText('settings.other.historyCompletion.editor.addTitle')).toBeNull();
    expect(screen.queryByText('settings.other.historyCompletion.editor.editTitle')).toBeNull();
  });

  it('sends set_followup_suggestion_enabled and syncs localStorage when toggled', () => {
    const sendToJava = vi.fn();
    window.sendToJava = sendToJava;
    renderBehaviorTab();

    const checkbox = screen.getByRole('checkbox', {
      name: 'settings.general.followupSuggestionLabel',
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);

    fireEvent.click(checkbox);

    expect(sendToJava).toHaveBeenCalledWith(
      'set_followup_suggestion_enabled:{"followupSuggestionEnabled":false}',
    );
    expect(localStorage.getItem('followupSuggestionEnabled')).toBe('false');
    expect(checkbox.checked).toBe(false);
  });

  it('clears local input history, dispatches inputHistoryCleared, and shows the success toast', () => {
    localStorage.setItem('chat-input-history', JSON.stringify(['/clear', 'hello']));
    const cleared = vi.fn();
    window.addEventListener('inputHistoryCleared', cleared);
    try {
      renderBehaviorTab();

      fireEvent.click(
        screen.getByRole('button', { name: 'settings.general.clearInputHistoryBtn' }),
      );

      expect(localStorage.getItem('chat-input-history')).toBeNull();
      expect(cleared).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('toast-spy').textContent).toContain(
        'settings.general.inputHistoryClearedToast',
      );
    } finally {
      window.removeEventListener('inputHistoryCleared', cleared);
    }
  });
});

describe('BehaviorTab ask user question notification toggle', () => {
  it('renders unchecked by default and fires the change callback with true on click', () => {
    const onAskUserQuestionNotificationEnabledChange = vi.fn();
    renderBehaviorTab({ onAskUserQuestionNotificationEnabledChange });

    const checkbox = screen.getByRole('checkbox', {
      name: /settings.basic.askUserQuestionNotification.disabled/i,
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);

    fireEvent.click(checkbox);
    expect(onAskUserQuestionNotificationEnabledChange).toHaveBeenCalledWith(true);
  });

  it('renders checked when enabled and fires the change callback with false on click', () => {
    const onAskUserQuestionNotificationEnabledChange = vi.fn();
    renderBehaviorTab({
      askUserQuestionNotificationEnabled: true,
      onAskUserQuestionNotificationEnabledChange,
    });

    const checkbox = screen.getByRole('checkbox', {
      name: /settings.basic.askUserQuestionNotification.enabled/i,
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);

    fireEvent.click(checkbox);
    expect(onAskUserQuestionNotificationEnabledChange).toHaveBeenCalledWith(false);
  });
});

describe('BehaviorTab detailed output toggle', () => {
  it('renders unchecked by default and fires the change callback with true on click', () => {
    const onDetailedOutputEnabledChange = vi.fn();
    renderBehaviorTab({ onDetailedOutputEnabledChange });

    const checkbox = screen.getByRole('checkbox', {
      name: /settings.basic.detailedOutput.disabled/i,
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);

    fireEvent.click(checkbox);
    expect(onDetailedOutputEnabledChange).toHaveBeenCalledWith(true);
  });

  it('renders checked when enabled and fires the change callback with false on click', () => {
    const onDetailedOutputEnabledChange = vi.fn();
    renderBehaviorTab({
      detailedOutputEnabled: true,
      onDetailedOutputEnabledChange,
    });

    const checkbox = screen.getByRole('checkbox', {
      name: /settings.basic.detailedOutput.enabled/i,
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);

    fireEvent.click(checkbox);
    expect(onDetailedOutputEnabledChange).toHaveBeenCalledWith(false);
  });
});

describe('BehaviorTab ask user question sound notification toggle', () => {
  it('fires the sound callback independently from the visual notification callback', () => {
    const onAskUserQuestionNotificationEnabledChange = vi.fn();
    const onAskUserQuestionSoundNotificationEnabledChange = vi.fn();
    renderBehaviorTab({
      onAskUserQuestionNotificationEnabledChange,
      onAskUserQuestionSoundNotificationEnabledChange,
    });

    const checkbox = screen.getByRole('checkbox', {
      name: /settings.basic.askUserQuestionSoundNotification.disabled/i,
    }) as HTMLInputElement;

    fireEvent.click(checkbox);

    expect(onAskUserQuestionSoundNotificationEnabledChange).toHaveBeenCalledWith(true);
    expect(onAskUserQuestionNotificationEnabledChange).not.toHaveBeenCalled();
  });

  it('shows shared sound settings when only ask user question sound is enabled', () => {
    renderBehaviorTab({
      soundNotificationEnabled: false,
      askUserQuestionSoundNotificationEnabled: true,
    });

    expect(screen.getByText('settings.basic.soundNotification.onlyWhenUnfocused')).toBeTruthy();
  });
});

describe('BehaviorTab system notification focus gate toggle', () => {
  it('fires the focus gate callback when clicked', () => {
    const onSystemNotificationOnlyWhenUnfocusedChange = vi.fn();
    renderBehaviorTab({
      taskCompletionNotificationEnabled: true,
      onSystemNotificationOnlyWhenUnfocusedChange,
    });

    const checkbox = screen.getByRole('checkbox', {
      name: /settings.basic.systemNotificationOnlyWhenUnfocused.disabled/i,
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);

    fireEvent.click(checkbox);

    expect(onSystemNotificationOnlyWhenUnfocusedChange).toHaveBeenCalledWith(true);
  });

  it('is hidden when all system notifications are disabled', () => {
    renderBehaviorTab({
      taskCompletionNotificationEnabled: false,
      askUserQuestionNotificationEnabled: false,
    });

    expect(screen.queryByText('settings.basic.systemNotificationOnlyWhenUnfocused.label')).toBeNull();
  });

  it('is shown when only ask user question system notification is enabled', () => {
    renderBehaviorTab({
      taskCompletionNotificationEnabled: false,
      askUserQuestionNotificationEnabled: true,
    });

    expect(screen.getByText('settings.basic.systemNotificationOnlyWhenUnfocused.label')).toBeTruthy();
  });
});

describe('BehaviorTab managed memory toggle', () => {
  it('renders unchecked by default and fires the change callback with true on click', () => {
    const onManagedMemoryEnabledChange = vi.fn();
    renderBehaviorTab({ onManagedMemoryEnabledChange });

    const checkbox = screen.getByRole('checkbox', {
      name: /settings.basic.managedMemory.disabled/i,
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);

    fireEvent.click(checkbox);
    expect(onManagedMemoryEnabledChange).toHaveBeenCalledWith(true);
  });

  it('shows the override hint when CLI config pins the memory keys', () => {
    renderBehaviorTab({ managedMemoryOverridden: true });

    expect(screen.getByText('settings.basic.managedMemory.hintOverridden')).toBeTruthy();
    expect(screen.queryByText('settings.basic.managedMemory.hint')).toBeNull();
  });
});

describe('BehaviorTab permission dialog timeout', () => {
  it('exposes the timeout number input with an accessible label', () => {
    renderBehaviorTab();

    expect(
      screen.getByRole('spinbutton', { name: /settings.basic.permissionDialogTimeout.label/i }),
    ).toBeTruthy();
  });

  it('exposes native HTML5 min/max attributes that mirror the clamp constants', () => {
    // The native min/max attributes give browsers a chance to flag out-of-range values
    // before our onBlur/Enter clamp runs. They MUST stay in lockstep with the JS clamp,
    // otherwise the browser hint disagrees with what we accept on submission.
    renderBehaviorTab();

    const input = screen.getByRole('spinbutton', {
      name: /settings.basic.permissionDialogTimeout.label/i,
    });

    expect(input.getAttribute('min')).toBe(String(MIN_PERMISSION_DIALOG_TIMEOUT_SECONDS));
    expect(input.getAttribute('max')).toBe(String(MAX_PERMISSION_DIALOG_TIMEOUT_SECONDS));
  });

  it('clamps low values on blur', () => {
    const onPermissionDialogTimeoutChange = vi.fn();
    renderBehaviorTab({ onPermissionDialogTimeoutChange });

    const input = screen.getByRole('spinbutton', { name: /settings.basic.permissionDialogTimeout.label/i });
    fireEvent.change(input, { target: { value: '1' } });
    fireEvent.blur(input);

    expect(onPermissionDialogTimeoutChange).toHaveBeenCalledWith(30);
  });

  it('clamps high values on Enter', () => {
    const onPermissionDialogTimeoutChange = vi.fn();
    renderBehaviorTab({ onPermissionDialogTimeoutChange });

    const input = screen.getByRole('spinbutton', { name: /settings.basic.permissionDialogTimeout.label/i });
    fireEvent.change(input, { target: { value: '99999' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onPermissionDialogTimeoutChange).toHaveBeenCalledWith(3600);
  });
});
