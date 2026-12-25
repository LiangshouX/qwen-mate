import { useEffect, useState } from 'react';
import {
  applyAppearanceColorsToDom,
  loadAppearanceColorsV2,
} from '../utils/appearanceColors';
import { applyDocumentTheme, clearInjectedPageBackground, type UiTheme } from '../utils/documentTheme';
import { ensureModernPresetFontConfig } from '../utils/fontConfigCss';
import { FONT_SIZE_LEVEL_STORAGE_KEY, fontSizeLevelToScale, parseFontSizeLevel } from '../utils/fontScale';

/** Resolve the theme currently in force on <html> (R2-D5=A dual-slot bootstrap). */
function resolveResolvedTheme(): UiTheme {
  const attr = typeof document !== 'undefined' ? document.documentElement.getAttribute('data-theme') : null;
  if (attr === 'light' || attr === 'dark') return attr;
  const injectedTheme = typeof window !== 'undefined' ? window.__INITIAL_IDE_THEME__ : undefined;
  if (injectedTheme === 'light' || injectedTheme === 'dark') return injectedTheme;
  try {
    const savedTheme = localStorage.getItem('theme');
    if (savedTheme === 'light') return 'light';
    if (savedTheme === 'dark') return 'dark';
  } catch {
    // localStorage unavailable — fall back to dark
  }
  return 'dark';
}

/** Re-apply the active theme slot from `appearanceColors.v2` to the DOM. */
export function syncAppearanceColorsForCurrentTheme(theme: UiTheme = resolveResolvedTheme()): void {
  if (typeof document === 'undefined') return;
  applyAppearanceColorsToDom(loadAppearanceColorsV2(), theme);
}

/**
 * Manages IDE theme initialization and synchronization.
 * Handles font scaling, background color, and theme mode detection.
 */
export function useThemeInit() {
  // IDE theme state - prefer initial theme injected by Java
  const [ideTheme, setIdeTheme] = useState<'light' | 'dark' | null>(() => {
    const injectedTheme = window.__INITIAL_IDE_THEME__;
    if (injectedTheme === 'light' || injectedTheme === 'dark') {
      return injectedTheme;
    }
    return null;
  });

  // Initialize theme and font scaling
  useEffect(() => {
    // The page-load background injected by Java is frozen at build-time theme
    // detection; drop it now that CSS is loaded and data-theme is authoritative.
    clearInjectedPageBackground();

    // Register IDE theme received callback
    window.onIdeThemeReceived = (jsonStr: string) => {
      try {
        const themeData = JSON.parse(jsonStr);
        const theme = themeData.isDark ? 'dark' : 'light';
        setIdeTheme(theme);
      } catch {
        // Failed to parse IDE theme response
      }
    };

    // Listen for IDE theme changes (when user switches theme in the IDE)
    window.onIdeThemeChanged = (jsonStr: string) => {
      try {
        const themeData = JSON.parse(jsonStr);
        const theme = themeData.isDark ? 'dark' : 'light';
        setIdeTheme(theme);
      } catch {
        // Failed to parse IDE theme change
      }
    };

    // Initialize font scaling (default and level->scale mapping live in utils/fontScale.ts)
    const fontSizeLevel = parseFontSizeLevel(localStorage.getItem(FONT_SIZE_LEVEL_STORAGE_KEY));
    document.documentElement.style.setProperty('--font-scale', fontSizeLevelToScale(fontSizeLevel).toString());

    // First-paint font foundation: inject bundled Geist @font-face + CJK
    // fallback stacks unless an explicit config was already applied by Java.
    ensureModernPresetFontConfig();

    // Apply the user's explicit theme choice (light/dark) first
    const savedTheme = localStorage.getItem('theme');

    // First-paint dual-slot appearance colors (R2-D5=A): migrates legacy
    // single-slot keys once, removes inline overrides for empty slots and
    // derives WCAG-compliant bubble text/code tokens for the active theme.
    syncAppearanceColorsForCurrentTheme();

    // Watch data-theme mutations so explicit theme switches (settings page)
    // always re-run the slot application + brightness guard.
    const themeObserver = new MutationObserver(() => {
      syncAppearanceColorsForCurrentTheme();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    // Check if there's an initial theme injected by Java
    const injectedTheme = window.__INITIAL_IDE_THEME__;

    // Request IDE theme (with retry mechanism)
    let retryCount = 0;
    const MAX_RETRIES = 20; // Max 20 retries (2 seconds)

    let retryTimer: number | undefined;
    const requestIdeTheme = () => {
      if (window.sendToJava) {
        window.sendToJava('get_ide_theme:');
      } else {
        retryCount++;
        if (retryCount < MAX_RETRIES) {
          retryTimer = window.setTimeout(requestIdeTheme, 100);
        } else {
          // If in Follow IDE mode and unable to get IDE theme, use injected theme or dark as fallback
          if (savedTheme === null || savedTheme === 'system') {
            const fallback = injectedTheme || 'dark';
            setIdeTheme(fallback as 'light' | 'dark');
          }
        }
      }
    };

    // Delay 100ms before requesting, giving the bridge time to initialize
    retryTimer = window.setTimeout(requestIdeTheme, 100);

    return () => {
      clearTimeout(retryTimer);
      themeObserver.disconnect();
      window.onIdeThemeReceived = undefined;
      window.onIdeThemeChanged = undefined;
    };
  }, []);

  // Re-apply theme when IDE theme changes (if user chose "Follow IDE")
  useEffect(() => {
    const savedTheme = localStorage.getItem('theme');

    // Only process after ideTheme has been loaded
    if (ideTheme === null) {
      return;
    }

    // If user selected "Follow IDE" mode
    if (savedTheme === null || savedTheme === 'system') {
      applyDocumentTheme(ideTheme);
      syncAppearanceColorsForCurrentTheme(ideTheme);
    }
  }, [ideTheme]);

  return { ideTheme };
}
