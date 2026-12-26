import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AppearanceTab from './AppearanceTab';
import { useSettingsThemeSync } from '../hooks/useSettingsThemeSync';

const changeLanguageMock = vi.fn();

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: {
      language: 'zh',
      changeLanguage: changeLanguageMock,
    },
  }),
}));

/** Minimal host wiring the real dual-slot hook to AppearanceTab. */
function DualSlotAppearanceHarness() {
  const themeSync = useSettingsThemeSync();
  return (
    <AppearanceTab
      theme={themeSync.themePreference}
      onThemeChange={themeSync.setThemePreference}
      fontSizeLevel={3}
      onFontSizeLevelChange={() => {}}
      resolvedTheme={themeSync.resolvedTheme}
      appearanceColors={themeSync.appearanceColors}
      onAppearanceColorChange={themeSync.setAppearanceColor}
      onResetCurrentThemeColors={themeSync.resetCurrentThemeColors}
    />
  );
}

describe('AppearanceTab ui font selector', () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('style');
  });

  const renderAppearanceTab = (overrides: Record<string, unknown> = {}) => render(
    <AppearanceTab
      {...({
        theme: 'dark',
        onThemeChange: vi.fn(),
        fontSizeLevel: 3,
        onFontSizeLevelChange: vi.fn(),
        editorFontConfig: {
          fontFamily: 'Monaco',
          fontSize: 14,
          lineSpacing: 1.35,
        },
        uiFontConfig: {
          mode: 'followEditor',
          effectiveMode: 'followEditor',
          fontFamily: 'Monaco',
          fontSize: 14,
          lineSpacing: 1.35,
        },
        codeFontConfig: {
          mode: 'followEditor',
          effectiveMode: 'followEditor',
          fontFamily: 'Monaco',
          fontSize: 14,
          lineSpacing: 1.35,
        },
        onUiFontSelectionChange: vi.fn(),
        onUiFontCustomPathChange: vi.fn(),
        onSaveUiFontCustomPath: vi.fn(),
        onBrowseUiFontFile: vi.fn(),
        onCodeFontSelectionChange: vi.fn(),
        onSaveCodeFontCustomPath: vi.fn(),
        onBrowseCodeFontFile: vi.fn(),
        ...overrides,
      } as any)}
    />
  );

  it('delegates follow-IDE selection to Java without touching localStorage', () => {
    const sendToJava = vi.fn();
    window.sendToJava = sendToJava;
    localStorage.setItem('languageSelectionMode', 'manual');

    renderAppearanceTab();

    fireEvent.change(screen.getAllByRole('combobox')[0], {
      target: { value: '__follow_idea__' },
    });

    expect(sendToJava).toHaveBeenCalledWith('clear_user_language:');
    expect(changeLanguageMock).not.toHaveBeenCalled();
    // Java + main.tsx own the persisted state; component must not write here.
    expect(localStorage.getItem('languageSelectionMode')).toBe('manual');
  });

  it('delegates manual language selection to Java without touching localStorage', () => {
    const sendToJava = vi.fn();
    window.sendToJava = sendToJava;
    changeLanguageMock.mockClear();
    localStorage.setItem('languageSelectionMode', 'followIdea');

    renderAppearanceTab();

    fireEvent.change(screen.getAllByRole('combobox')[0], {
      target: { value: 'en' },
    });

    expect(sendToJava).toHaveBeenCalledWith(
      'set_user_language:' + JSON.stringify({ language: 'en' })
    );
    expect(changeLanguageMock).toHaveBeenCalledWith('en');
    expect(localStorage.getItem('languageSelectionMode')).toBe('followIdea');
    expect(localStorage.getItem('language')).toBeNull();
  });

  it('resyncs the selection when main.tsx dispatches language-config-applied', () => {
    window.sendToJava = vi.fn();
    localStorage.setItem('languageSelectionMode', 'manual');

    renderAppearanceTab();
    const select = screen.getAllByRole('combobox')[0] as HTMLSelectElement;
    expect(select.value).toBe('zh');

    // Simulate Java pushing the authoritative followIdea state after a failure
    // or external config edit.
    act(() => {
      localStorage.setItem('languageSelectionMode', 'followIdea');
      window.dispatchEvent(new CustomEvent('language-config-applied', {
        detail: { language: 'zh', selectionMode: 'followIdea' },
      }));
    });

    expect(select.value).toBe('__follow_idea__');
  });

  it('renders modern preset, follow-editor and custom options, plus custom path controls for custom mode', () => {
    const props = {
      theme: 'dark',
      onThemeChange: vi.fn(),
      fontSizeLevel: 3,
      onFontSizeLevelChange: vi.fn(),
      editorFontConfig: {
        fontFamily: 'Monaco',
        fontSize: 14,
        lineSpacing: 1.35,
      },
      uiFontConfig: {
        mode: 'customFile',
        effectiveMode: 'followEditor',
        customFontPath: '/tmp/MapleMono.ttf',
        fontFamily: 'Monaco',
        fontSize: 14,
        lineSpacing: 1.35,
        warning: 'font unavailable, currently using editor font',
      },
      codeFontConfig: {
        mode: 'followEditor',
        effectiveMode: 'followEditor',
        fontFamily: 'Monaco',
        fontSize: 14,
        lineSpacing: 1.35,
      },
      onUiFontSelectionChange: vi.fn(),
      onUiFontCustomPathChange: vi.fn(),
      onSaveUiFontCustomPath: vi.fn(),
      onBrowseUiFontFile: vi.fn(),
      onCodeFontSelectionChange: vi.fn(),
      onSaveCodeFontCustomPath: vi.fn(),
      onBrowseCodeFontFile: vi.fn(),
    } as any;

    render(<AppearanceTab {...props} />);

    const select = screen.getByRole('combobox', { name: /settings.basic.editorFont.label/i });
    const options = within(select).getAllByRole('option');

    expect(select).toBeTruthy();
    expect(options).toHaveLength(3);
    expect(within(select).getByRole('option', { name: 'settings.font.modeModernPreset' })).toBeTruthy();
    expect(within(select).getByRole('option', { name: /settings.basic.editorFont.followOption/i })).toBeTruthy();
    expect(within(select).getByRole('option', { name: /settings.basic.editorFont.customOption/i })).toBeTruthy();
    expect(screen.getByText('settings.font.woff2SupportedHint')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: /settings.basic.codeFont.label/i })).toBeTruthy();
    expect(screen.getByDisplayValue('/tmp/MapleMono.ttf')).toBeTruthy();
    expect(screen.getByText(/font unavailable/i)).toBeTruthy();
  });

  it('defaults both font selectors to modernPreset and notifies the backend on switch', () => {
    const onUiFontSelectionChange = vi.fn();
    const onCodeFontSelectionChange = vi.fn();
    renderAppearanceTab({
      uiFontConfig: {
        mode: 'followEditor',
        effectiveMode: 'followEditor',
        fontFamily: 'Monaco',
        fontSize: 14,
        lineSpacing: 1.35,
      },
      codeFontConfig: {
        mode: 'followEditor',
        effectiveMode: 'followEditor',
        fontFamily: 'Monaco',
        fontSize: 14,
        lineSpacing: 1.35,
      },
      onUiFontSelectionChange,
      onCodeFontSelectionChange,
    });

    fireEvent.change(screen.getByRole('combobox', { name: /settings.basic.editorFont.label/i }), {
      target: { value: 'modernPreset' },
    });
    expect(onUiFontSelectionChange).toHaveBeenCalledWith('modernPreset');

    fireEvent.change(screen.getByRole('combobox', { name: /settings.basic.codeFont.label/i }), {
      target: { value: 'modernPreset' },
    });
    expect(onCodeFontSelectionChange).toHaveBeenCalledWith('modernPreset');
  });

  it('shows the bundled modernPreset defaults when no font config has arrived yet', () => {
    renderAppearanceTab({
      uiFontConfig: undefined,
      codeFontConfig: undefined,
    });

    const uiSelect = screen.getByRole('combobox', { name: /settings.basic.editorFont.label/i }) as HTMLSelectElement;
    const codeSelect = screen.getByRole('combobox', { name: /settings.basic.codeFont.label/i }) as HTMLSelectElement;
    expect(uiSelect.value).toBe('modernPreset');
    expect(codeSelect.value).toBe('modernPreset');
    expect(screen.getAllByText('settings.font.modeModernPresetHint').length).toBeGreaterThanOrEqual(2);
  });

  it('renders the modern preset hint once per font section when the backend confirms the preset', () => {
    renderAppearanceTab({
      uiFontConfig: {
        mode: 'modernPreset',
        effectiveMode: 'modernPreset',
        fontFamily: 'Geist',
        fontSize: 14,
        lineSpacing: 1.35,
      },
      codeFontConfig: {
        mode: 'modernPreset',
        effectiveMode: 'modernPreset',
        fontFamily: 'Geist Mono',
        fontSize: 14,
        lineSpacing: 1.35,
      },
    });

    expect(screen.getAllByText('settings.font.modeModernPresetHint')).toHaveLength(2);
  });

  it('notifies selection changes immediately for custom font mode', () => {
    const onUiFontSelectionChange = vi.fn();

    render(
      <AppearanceTab
        {...({
          theme: 'dark',
          onThemeChange: vi.fn(),
          fontSizeLevel: 3,
          onFontSizeLevelChange: vi.fn(),
          editorFontConfig: {
            fontFamily: 'Monaco',
            fontSize: 14,
            lineSpacing: 1.35,
          },
          uiFontConfig: {
            mode: 'followEditor',
            effectiveMode: 'followEditor',
            customFontPath: '/tmp/MapleMono.ttf',
            fontFamily: 'Monaco',
            fontSize: 14,
            lineSpacing: 1.35,
          },
          codeFontConfig: {
            mode: 'followEditor',
            effectiveMode: 'followEditor',
            fontFamily: 'Monaco',
            fontSize: 14,
            lineSpacing: 1.35,
          },
          onUiFontSelectionChange,
          onUiFontCustomPathChange: vi.fn(),
          onSaveUiFontCustomPath: vi.fn(),
          onBrowseUiFontFile: vi.fn(),
          onCodeFontSelectionChange: vi.fn(),
          onSaveCodeFontCustomPath: vi.fn(),
          onBrowseCodeFontFile: vi.fn(),
        } as any)}
      />
    );

    fireEvent.change(screen.getByRole('combobox', { name: /settings.basic.editorFont.label/i }), {
      target: { value: 'customFile' },
    });

    expect(onUiFontSelectionChange).toHaveBeenCalledTimes(1);
    expect(onUiFontSelectionChange).toHaveBeenCalledWith('customFile');
  });

  it('applies a shared chat bar preset immediately', () => {
    const onChatBarColorChange = vi.fn();
    renderAppearanceTab({ onChatBarColorChange });

    fireEvent.click(screen.getByRole('button', { name: 'Midnight Blue' }));

    expect(onChatBarColorChange).toHaveBeenCalledWith('#1e3a5f');
  });

  it('accepts only complete hex values for the shared chat bar color', () => {
    const onChatBarColorChange = vi.fn();
    renderAppearanceTab({ onChatBarColorChange });
    const label = screen.getByText('settings.basic.chatBarColor.label');
    const section = label.closest('div[class]')?.parentElement;
    expect(section).toBeTruthy();
    const input = within(section as HTMLElement).getByPlaceholderText('#000000');

    fireEvent.change(input, { target: { value: '#123' } });
    expect(onChatBarColorChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '#123456' } });
    expect(onChatBarColorChange).toHaveBeenCalledWith('#123456');
  });

  it('resets the shared chat bar color to theme defaults', () => {
    const onChatBarColorChange = vi.fn();
    renderAppearanceTab({ chatBarColor: '#1e3a5f', onChatBarColorChange });
    const label = screen.getByText('settings.basic.chatBarColor.label');
    const section = label.closest('div[class]')?.parentElement;
    expect(section).toBeTruthy();

    fireEvent.click(within(section as HTMLElement).getByRole('button', {
      name: 'settings.basic.chatBarColor.reset',
    }));

    expect(onChatBarColorChange).toHaveBeenCalledWith('');
  });
});

describe('AppearanceTab dual-slot theme colors (R2-D5=A)', () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('style');
  });

  it('isolates dark/light slots, keeps WCAG adaptive text tokens live, and resets only the current theme', () => {
    localStorage.setItem('theme', 'dark');
    document.documentElement.setAttribute('data-theme', 'dark');

    render(<DualSlotAppearanceHarness />);

    // Active slot banner points at the dark slot.
    expect(screen.getByTestId('appearance-theme-slot-hint')).toBeTruthy();
    const root = document.documentElement;

    // Pick dark green user bubble in Dark theme.
    fireEvent.click(screen.getByRole('button', { name: '#1A7F37' }));

    expect(root.style.getPropertyValue('--color-message-user-bg')).toBe('#1a7f37');
    // Dark-ish bubble (L < 0.24) gets the bright WCAG foreground token.
    expect(root.style.getPropertyValue('--color-message-user-text')).toBe('#F8FAFC');
    expect(root.style.getPropertyValue('--color-message-user-border')).not.toBe('');

    const afterDarkPick = JSON.parse(localStorage.getItem('appearanceColors.v2') || '{}');
    expect(afterDarkPick.dark.userBubble).toBe('#1a7f37');
    expect(afterDarkPick.light.userBubble).toBe('');

    // Switch to Light: the light slot is independent → the dark green must not leak.
    fireEvent.click(screen.getByText('settings.basic.theme.light'));
    expect(root.style.getPropertyValue('--color-message-user-bg')).toBe('');
    expect(root.style.getPropertyValue('--color-message-user-text')).toBe('');
    expect(root.style.getPropertyValue('--color-message-user-border')).toBe('');

    const afterLightSwitch = JSON.parse(localStorage.getItem('appearanceColors.v2') || '{}');
    expect(afterLightSwitch.dark.userBubble).toBe('#1a7f37');
    expect(afterLightSwitch.light.userBubble).toBe('');

    // Back to Dark: the dark slot survived the round-trip untouched.
    fireEvent.click(screen.getByText('settings.basic.theme.dark'));
    expect(root.style.getPropertyValue('--color-message-user-bg')).toBe('#1a7f37');
    expect(root.style.getPropertyValue('--color-message-user-text')).toBe('#F8FAFC');

    // One-click reset removes every inline --color-message-user-* override.
    fireEvent.click(screen.getByTestId('appearance-reset-current-theme'));
    expect(root.style.getPropertyValue('--color-message-user-bg')).toBe('');
    expect(root.style.getPropertyValue('--color-message-user-text')).toBe('');
    expect(root.style.getPropertyValue('--color-message-user-border')).toBe('');
    expect(root.style.getPropertyValue('--color-message-user-code-bg')).toBe('');
    expect(root.style.getPropertyValue('--color-message-user-code-text')).toBe('');
    expect(root.style.getPropertyValue('--color-message-user-code-border')).toBe('');

    const afterReset = JSON.parse(localStorage.getItem('appearanceColors.v2') || '{}');
    expect(afterReset.dark).toEqual({ chatBg: '', chatBar: '', userBubble: '' });
  });
});
