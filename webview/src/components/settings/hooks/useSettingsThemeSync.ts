// hooks/useSettingsThemeSync.ts
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { applyDiffTheme, getStoredDiffTheme, type DiffThemeMode } from '../../../utils/diffTheme';
import { applyDocumentTheme } from '../../../utils/documentTheme';
import {
  applyAppearanceColorsToDom,
  loadAppearanceColorsV2,
  saveAppearanceColorsV2,
  type AppearanceColorsV2,
  type ThemeSlotColors,
} from '../../../utils/appearanceColors';
import { forceWebviewRepaint } from '../../../utils/forceWebviewRepaint';
import {
  FONT_SIZE_LEVEL_STORAGE_KEY,
  fontSizeLevelToScale,
  isValidFontSizeLevel,
  parseFontSizeLevel,
} from '../../../utils/fontScale';
import {
  applyResolvedFontConfig,
  type ResolvedFontConfigPayload,
} from '../../../utils/fontConfigCss';
import type { UiFontConfig, CodeFontConfig } from '../../../types/uiFontConfig';

// Extend window type for IDE theme injection
declare global {
  interface Window {
    __INITIAL_IDE_THEME__?: 'light' | 'dark';
  }
}

export type AppearanceColorKey = keyof ThemeSlotColors;
export type ResolvedThemeMode = 'light' | 'dark';

export interface UseSettingsThemeSyncReturn {
  themePreference: 'light' | 'dark' | 'system';
  setThemePreference: (theme: 'light' | 'dark' | 'system') => void;
  ideTheme: 'light' | 'dark' | null;
  setIdeTheme: (theme: 'light' | 'dark' | null) => void;
  /** Theme actually in force on <html> (explicit choice, follow-IDE, or fallback). */
  resolvedTheme: ResolvedThemeMode;
  fontSizeLevel: number;
  setFontSizeLevel: (level: number) => void;
  /** R2-D5=A dual-slot appearance colors: dark and light themes own independent slots. */
  appearanceColors: AppearanceColorsV2;
  setAppearanceColor: (
    key: AppearanceColorKey,
    color: string,
    theme?: ResolvedThemeMode,
  ) => void;
  resetCurrentThemeColors: (theme?: ResolvedThemeMode) => void;
  /** Legacy single-slot aliases derived from the active slot (BasicTab compatibility). */
  chatBgColor: string;
  setChatBgColor: (color: string) => void;
  userMsgColor: string;
  setUserMsgColor: (color: string) => void;
  chatBarColor: string;
  setChatBarColor: (color: string) => void;
  diffTheme: DiffThemeMode;
  setDiffTheme: (theme: DiffThemeMode) => void;
}

export interface UseSettingsThemeSyncOptions {
  uiFontConfig?: UiFontConfig;
  codeFontConfig?: CodeFontConfig;
}

const EMPTY_SLOT: ThemeSlotColors = { chatBg: '', chatBar: '', userBubble: '' };

export function useSettingsThemeSync(options: UseSettingsThemeSyncOptions = {}): UseSettingsThemeSyncReturn {
  const { uiFontConfig, codeFontConfig } = options;
  const [themePreference, setThemePreference] = useState<'light' | 'dark' | 'system'>(() => {
    // Read theme preference from localStorage
    const savedTheme = localStorage.getItem('theme');
    if (savedTheme === 'light' || savedTheme === 'dark' || savedTheme === 'system') {
      return savedTheme;
    }
    return 'system'; // Default: follow IDE
  });

  // IDE theme state (prefer Java-injected initial theme, used to handle dynamic changes)
  const [ideTheme, setIdeTheme] = useState<'light' | 'dark' | null>(() => {
    // Check if Java has injected the initial theme
    const injectedTheme = window.__INITIAL_IDE_THEME__;
    if (injectedTheme === 'light' || injectedTheme === 'dark') {
      return injectedTheme;
    }
    return null;
  });

  // Font size level state (1-6); default and level->scale mapping live in utils/fontScale.ts
  const [fontSizeLevel, setFontSizeLevelState] = useState<number>(
    () => parseFontSizeLevel(localStorage.getItem(FONT_SIZE_LEVEL_STORAGE_KEY))
  );

  // SettingsView is conditionally mounted, so the font-size effect runs once on
  // mount with an unchanged scale; only a real level change needs the OSR nudge.
  const isFirstFontSizeSyncEffect = useRef(true);

  const setFontSizeLevel = useCallback((level: number) => {
    if (!isValidFontSizeLevel(level)) {
      return;
    }
    // Persist on the explicit change instead of in the effect: writing on
    // mount would make a stored default indistinguishable from a deliberate
    // pick and pin users to the default of the version they opened Settings in.
    localStorage.setItem(FONT_SIZE_LEVEL_STORAGE_KEY, level.toString());
    setFontSizeLevelState(level);
  }, []);

  // R2-D5=A dual-slot appearance colors (appearanceColors.v2). The legacy
  // single-slot keys are migrated once by loadAppearanceColorsV2().
  const [appearanceColors, setAppearanceColors] = useState<AppearanceColorsV2>(
    () => loadAppearanceColorsV2(),
  );
  const appearanceColorsRef = useRef(appearanceColors);
  appearanceColorsRef.current = appearanceColors;

  // Theme actually in force: explicit light/dark choice wins, otherwise the
  // IDE theme (follow-IDE) or the data-theme already painted by the bootstrap.
  const resolvedTheme = useMemo<ResolvedThemeMode>(() => {
    if (themePreference === 'light' || themePreference === 'dark') {
      return themePreference;
    }
    if (ideTheme === 'light' || ideTheme === 'dark') {
      return ideTheme;
    }
    if (typeof document !== 'undefined') {
      const attr = document.documentElement.getAttribute('data-theme');
      if (attr === 'light' || attr === 'dark') {
        return attr;
      }
    }
    return 'dark';
  }, [themePreference, ideTheme]);

  const commitAppearanceColors = useCallback((next: AppearanceColorsV2) => {
    appearanceColorsRef.current = next;
    saveAppearanceColorsV2(next);
    setAppearanceColors(next);
  }, []);

  const setAppearanceColor = useCallback(
    (key: AppearanceColorKey, color: string, theme?: ResolvedThemeMode) => {
      const targetTheme = theme ?? resolvedTheme;
      const current = appearanceColorsRef.current;
      const nextSlot: ThemeSlotColors = { ...current[targetTheme], [key]: color };
      const next: AppearanceColorsV2 =
        targetTheme === 'dark'
          ? { ...current, dark: nextSlot }
          : { ...current, light: nextSlot };
      commitAppearanceColors(next);
    },
    [commitAppearanceColors, resolvedTheme],
  );

  const resetCurrentThemeColors = useCallback(
    (theme?: ResolvedThemeMode) => {
      const targetTheme = theme ?? resolvedTheme;
      const current = appearanceColorsRef.current;
      const next: AppearanceColorsV2 =
        targetTheme === 'dark'
          ? { ...current, dark: { ...EMPTY_SLOT } }
          : { ...current, light: { ...EMPTY_SLOT } };
      commitAppearanceColors(next);
    },
    [commitAppearanceColors, resolvedTheme],
  );

  // Diff theme configuration
  const [diffTheme, setDiffTheme] = useState<DiffThemeMode>(() => getStoredDiffTheme());

  // Theme switching handler (supports following IDE theme)
  useEffect(() => {
    const applyTheme = (preference: 'light' | 'dark' | 'system') => {
      if (preference === 'system') {
        // If following IDE, need to wait for IDE theme to load
        if (ideTheme === null) {
          return; // Wait for ideTheme to load
        }
        applyDocumentTheme(ideTheme);
      } else {
        // Explicit light/dark selection, apply immediately
        applyDocumentTheme(preference);
      }
    };

    applyTheme(themePreference);
    // Save to localStorage
    localStorage.setItem('theme', themePreference);
  }, [themePreference, ideTheme]);

  // Entering "Follow IDE" must resolve against the live IDE theme: the cached
  // page-load value can be stale after an IDE theme switch, and applying it
  // would jump the UI to the wrong scheme. The response lands in ideTheme and
  // the effect above re-applies it.
  useEffect(() => {
    if (themePreference !== 'system') return;
    if (typeof window.sendToJava === 'function') {
      window.sendToJava('get_ide_theme:');
    }
  }, [themePreference]);

  // R2-D5=A: paint the active theme slot (dark/light) onto the DOM whenever
  // the colors or the resolved theme change. applyAppearanceColorsToDom also
  // derives the WCAG adaptive user-bubble text/border/code tokens in real time.
  useEffect(() => {
    applyAppearanceColorsToDom(appearanceColors, resolvedTheme);
  }, [appearanceColors, resolvedTheme]);

  // Font size scaling handler
  useEffect(() => {
    // Apply to root element
    document.documentElement.style.setProperty('--font-scale', fontSizeLevelToScale(fontSizeLevel).toString());

    if (isFirstFontSizeSyncEffect.current) {
      isFirstFontSizeSyncEffect.current = false;
      return;
    }

    // A pure CSS variable change does not invalidate the OSR compositor surface
    // (Linux), leaving the rendered viewport stale until a real window resize.
    // Nudge it like every other --font-scale write path does.
    forceWebviewRepaint('font-scale-change');
  }, [fontSizeLevel]);

  // Diff theme handler
  useEffect(() => {
    applyDiffTheme(diffTheme, ideTheme);
  }, [diffTheme, ideTheme, themePreference]);

  // Live UI font config sync: modernPreset / followEditor / customFile updates
  // are injected into @font-face + --font-ui immediately when the backend resolves them.
  useEffect(() => {
    if (!uiFontConfig) return;
    applyResolvedFontConfig('ui', uiFontConfig as unknown as ResolvedFontConfigPayload);
  }, [uiFontConfig]);

  // Live code font config sync: modernPreset / followEditor / customFile updates
  // are injected into @font-face + --font-code immediately when the backend resolves them.
  useEffect(() => {
    if (!codeFontConfig) return;
    applyResolvedFontConfig('code', codeFontConfig as unknown as ResolvedFontConfigPayload);
  }, [codeFontConfig]);

  // Legacy single-slot aliases: read/write the slot of the active theme only,
  // so the dual-slot storage contract stays the single source of truth.
  const activeSlot = appearanceColors[resolvedTheme] ?? EMPTY_SLOT;
  const setChatBgColor = useCallback(
    (color: string) => setAppearanceColor('chatBg', color),
    [setAppearanceColor],
  );
  const setUserMsgColor = useCallback(
    (color: string) => setAppearanceColor('userBubble', color),
    [setAppearanceColor],
  );
  const setChatBarColor = useCallback(
    (color: string) => setAppearanceColor('chatBar', color),
    [setAppearanceColor],
  );

  return {
    themePreference,
    setThemePreference,
    ideTheme,
    setIdeTheme,
    resolvedTheme,
    fontSizeLevel,
    setFontSizeLevel,
    appearanceColors,
    setAppearanceColor,
    resetCurrentThemeColors,
    chatBgColor: activeSlot.chatBg,
    setChatBgColor,
    userMsgColor: activeSlot.userBubble,
    setUserMsgColor,
    chatBarColor: activeSlot.chatBar,
    setChatBarColor,
    diffTheme,
    setDiffTheme,
  };
}
