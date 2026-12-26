import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { MessagesProvider } from './contexts/MessagesContext';
import { SessionProvider } from './contexts/SessionContext';
import { UIStateProvider } from './contexts/UIStateContext';
import { DialogProvider } from './contexts/DialogContext';
import { TaskEventProvider } from './contexts/SubagentContext';
import './codicon.css';
import './styles/app.less';
import './i18n/config';
import i18n from './i18n/config';
import { setupSlashCommandsCallback } from './components/ChatInputBox/providers/slashCommandProvider';
import { setupDollarCommandsCallback } from './components/ChatInputBox/providers/dollarCommandProvider';
import { applyLinkifyCapabilitiesPayload } from './utils/linkifyCapabilities';
import { sendBridgeEvent } from './utils/bridge';
import { debugLog } from './utils/debug';
import { forceWebviewRepaint } from './utils/forceWebviewRepaint';
import {
  FONT_SIZE_LEVEL_STORAGE_KEY,
  fontSizeLevelToScale,
  parseFontSizeLevel,
  scaleToRootFontSizePx,
} from './utils/fontScale';
import { applyResolvedFontConfig, type ResolvedFontConfigPayload } from './utils/fontConfigCss';
import {
  advanceSurfaceDamagePulse,
  beginSurfaceDamagePulse,
  cancelSurfaceDamagePulse,
  finishSurfaceDamagePulse,
  replaceSurfaceDamagePulse,
  runAfterSurfaceDamagePulse,
} from './utils/surfaceDamagePulse';
import { requestDependencyStatusUntilSettled, waitForBridge } from './utils/bridgeStartup';
import type { UiFontConfig, CodeFontConfig } from './types/uiFontConfig';

// Silence noisy console output in production (including third-party libs).
// console.error is preserved so ErrorBoundary and unhandled exceptions still
// surface in the IDE's webview devtools — silencing it would hide regressions.
if (!import.meta.env.DEV) {
  const noop = () => {};
  console.log = noop;
  console.debug = noop;
  console.info = noop;
  console.warn = noop;
}

function createBridgeHeartbeatStarter() {
  let started = false;

  return () => {
    if (started) return;
    started = true;

    let lastRafAt = Date.now();
    let rafId: number | null = null;
    const rafLoop = () => {
      lastRafAt = Date.now();
      rafId = requestAnimationFrame(rafLoop);
    };
    rafId = requestAnimationFrame(rafLoop);

    let sequence = 0;
    const intervalMs = 5000;

    let intervalId: number | null = null;
    intervalId = window.setInterval(() => {
      sequence += 1;
      const payload = JSON.stringify({
        ts: Date.now(),
        raf: lastRafAt,
        visibility: document.visibilityState,
        focus: document.hasFocus(),
        seq: sequence,
      });
      sendBridgeEvent('heartbeat', payload);
    }, intervalMs);

    const cleanup = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };

    // Explicitly cleanup timers on navigation/unload (best effort; helpful for long-running JCEF contexts).
    window.addEventListener('beforeunload', cleanup, { once: true });
    window.addEventListener('pagehide', cleanup, { once: true });

    // Cleanup on Vite HMR (dev only).
    if (import.meta.hot) {
      import.meta.hot.dispose(() => cleanup());
    }

    debugLog('[Main] Bridge heartbeat enabled');
  };
}

const startBridgeHeartbeat = createBridgeHeartbeatStarter();
// vConsole debugging tool
const enableVConsole =
  import.meta.env.DEV || import.meta.env.VITE_ENABLE_VCONSOLE === 'true';

if (enableVConsole) {
  void import('vconsole').then(({ default: VConsole }) => {
    new VConsole();
    // Move vConsole button to top-left corner to avoid blocking the send button in the bottom-right
    setTimeout(() => {
      const vcSwitch = document.getElementById('__vconsole') as HTMLElement;
      if (vcSwitch) {
        vcSwitch.style.left = '10px';
        vcSwitch.style.right = 'auto';
        vcSwitch.style.top = '10px';
        vcSwitch.style.bottom = 'auto';
      }
    }, 100);
  });
}

/**
 * Apply IDEA editor font configuration to CSS variables
 */
/**
 * JCEF (macOS) may occasionally render with an incorrect scale/layout after the IDE
 * stays in background / screen-off for a while. Font scaling is driven by the
 * root `html` font-size (`calc(13px * var(--font-scale))`) rather than a CSS
 * `zoom` on `#app`. If the computed root font-size drifts after resume, this
 * recovery re-applies the expected `--font-scale` and triggers a repaint/resize.
 */
function setupScaleRecovery() {
  const getExpectedScale = (): string => {
    const fromCss = getComputedStyle(document.documentElement).getPropertyValue('--font-scale').trim();
    if (fromCss) return fromCss;

    return String(fontSizeLevelToScale(parseFontSizeLevel(localStorage.getItem(FONT_SIZE_LEVEL_STORAGE_KEY))));
  };

  let hiddenAt: number | null = null;
  let lastRecoveryAt = 0;
  let scheduled = false;
  const RECOVERY_COOLDOWN_MS = 1500;

  const forceReapply = (reason: string) => {
    const expected = getExpectedScale();
    const root = document.documentElement;
    const expectedNumber = Number.parseFloat(expected);
    const expectedFontSize = scaleToRootFontSizePx(Number.isFinite(expectedNumber) ? expectedNumber : 1);

    // Re-set the CSS variable to ensure the root font-size calc refreshes.
    root.style.setProperty('--font-scale', expected);
    const computedFontSize = Number.parseFloat(getComputedStyle(root).fontSize || '');
    const needsFontScaleNudge = Number.isFinite(expectedFontSize)
      && (!Number.isFinite(computedFontSize) || Math.abs(computedFontSize - expectedFontSize) > 0.5);

    const completeRecovery = () => {
      debugLog('[ScaleRecovery] Applied scale recovery:', {
        reason,
        expected,
        expectedFontSize,
        computedFontSize,
        needsFontScaleNudge,
      });
      lastRecoveryAt = Date.now();
    };
    if (needsFontScaleNudge) {
      // The shared coordinator is the sole inline repaint writer. If an OSR pulse
      // is active this request remains coalesced until that exact token settles.
      forceWebviewRepaint(`scale-recovery:${reason}`, completeRecovery);
      return;
    }
    const resizeOnly = () => {
      if (runAfterSurfaceDamagePulse(resizeOnly)) return;
      window.dispatchEvent(new Event('resize'));
      completeRecovery();
    };
    requestAnimationFrame(resizeOnly);
  };

  const schedule = (reason: string) => {
    if (scheduled || Date.now() - lastRecoveryAt < RECOVERY_COOLDOWN_MS) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      forceReapply(reason);
    });
  };

  const onVisibilityChange = () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      return;
    }

    const elapsed = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = null;
    // Only nudge after a meaningful pause to avoid unnecessary work during normal tab switches.
    if (elapsed > 1500) {
      schedule('visibilitychange-resume');
    }
  };

  const onWindowFocus = () => {
    // Focus can return without a visibilitychange in some IDE/window states.
    schedule('window-focus');
  };

  const onPageShow = () => {
    // Helps if the page is restored from bfcache-like behavior.
    schedule('pageshow');
  };

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('focus', onWindowFocus);
  window.addEventListener('pageshow', onPageShow);

  const cleanup = () => {
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('focus', onWindowFocus);
    window.removeEventListener('pageshow', onPageShow);
  };

  // Best-effort teardown to release listeners on navigation/unload, mirroring
  // the heartbeat cleanup pattern above.
  window.addEventListener('beforeunload', cleanup, { once: true });
  window.addEventListener('pagehide', cleanup, { once: true });

  if (import.meta.hot) {
    import.meta.hot.dispose(() => cleanup());
  }
}

let latestEditorFontConfig: {
  fontFamily: string;
  fontSize: number;
  lineSpacing: number;
  fallbackFonts?: string[];
} | null = null;

let latestCodeFontConfig: CodeFontConfig | null = null;

function escapeCssFontName(name: string): string {
  return name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function buildFontFamilyValue(
  config: { fontFamily: string; fallbackFonts?: string[] },
  options: { appendMonospaceFallback?: boolean; appendSansSerifFallback?: boolean } = {
    appendMonospaceFallback: true,
  },
) {
  const fontParts: string[] = [`'${escapeCssFontName(config.fontFamily)}'`];

  if (config.fallbackFonts && config.fallbackFonts.length > 0) {
    for (const fallback of config.fallbackFonts) {
      fontParts.push(`'${escapeCssFontName(fallback)}'`);
    }
  }

  if (options.appendSansSerifFallback) {
    // UI fonts fall back to a sans-serif stack so a failed custom-font load lands on a
    // sensible UI font instead of the browser default serif.
    fontParts.push("'Inter'", 'system-ui', 'sans-serif');
  } else if (options.appendMonospaceFallback !== false) {
    fontParts.push("'Consolas'", 'monospace');
  }
  return fontParts.join(', ');
}

function syncEditorFontFamilyAlias() {
  const root = document.documentElement;
  const codeSourceConfig = latestCodeFontConfig || latestEditorFontConfig;
  if (codeSourceConfig) {
    const codeFontFamilyValue = buildFontFamilyValue({
      fontFamily: codeSourceConfig.fontFamily,
      fallbackFonts: codeSourceConfig.fallbackFonts ?? latestEditorFontConfig?.fallbackFonts,
    });
    // Keep legacy variable in sync so existing components continue to pick up the effective code font.
    root.style.setProperty('--idea-editor-font-family', codeFontFamilyValue);
  }
}

function applyEditorTypographyConfig(config: {
  fontFamily: string;
  fontSize: number;
  lineSpacing: number;
  fallbackFonts?: string[];
}) {
  const root = document.documentElement;
  latestEditorFontConfig = config;
  root.style.setProperty('--qwen-mate-editor-font-family', buildFontFamilyValue(config));
  root.style.setProperty('--idea-editor-font-size', `${config.fontSize}px`);
  root.style.setProperty('--idea-editor-line-spacing', String(config.lineSpacing));
  if (!latestCodeFontConfig) {
    applyResolvedFontConfig('code', {
      mode: 'followEditor',
      effectiveMode: 'followEditor',
      fontFamily: config.fontFamily,
      fallbackFonts: config.fallbackFonts,
      fontSize: config.fontSize,
      lineSpacing: config.lineSpacing,
    } satisfies ResolvedFontConfigPayload);
  }
  syncEditorFontFamilyAlias();
}

function applyUiFontConfig(config: UiFontConfig | string) {
  const normalizedConfig: UiFontConfig =
    typeof config === 'string' ? JSON.parse(config) as UiFontConfig : config;

  applyResolvedFontConfig('ui', normalizedConfig as unknown as ResolvedFontConfigPayload);
}

function applyCodeFontConfig(config: CodeFontConfig | string) {
  const normalizedConfig: CodeFontConfig =
    typeof config === 'string' ? JSON.parse(config) as CodeFontConfig : config;

  latestCodeFontConfig = normalizedConfig;
  applyResolvedFontConfig('code', normalizedConfig as unknown as ResolvedFontConfigPayload);
  syncEditorFontFamilyAlias();
}

// Register the applyIdeaFontConfig function
window.applyIdeaFontConfig = applyEditorTypographyConfig;
window.applyUiFontConfig = applyUiFontConfig;
window.applyCodeFontConfig = applyCodeFontConfig;

// Check for pending font config (Java side may execute before JS)
if (window.__pendingFontConfig) {
  debugLog('[Main] Found pending font config, applying...');
  applyEditorTypographyConfig(window.__pendingFontConfig);
  delete window.__pendingFontConfig;
}

if (window.__pendingUiFontConfig) {
  debugLog('[Main] Found pending UI font config, applying...');
  applyUiFontConfig(window.__pendingUiFontConfig);
  delete window.__pendingUiFontConfig;
}

if (window.__pendingCodeFontConfig) {
  debugLog('[Main] Found pending code font config, applying...');
  applyCodeFontConfig(window.__pendingCodeFontConfig);
  delete window.__pendingCodeFontConfig;
}

/**
 * Apply language configuration to i18n
 * Supports both direct objects (startup injection) and JSON strings (bridge callbacks).
 */
function applyLanguageConfig(rawConfig: { language: string; source?: string; ideaLocale?: string } | string) {
  let config: { language: string; source?: string; ideaLocale?: string };

  if (typeof rawConfig === 'string') {
    try {
      config = JSON.parse(rawConfig) as { language: string; source?: string; ideaLocale?: string };
    } catch (error) {
      console.error('[Main] Failed to parse language config:', error, rawConfig);
      return;
    }
  } else {
    config = rawConfig;
  }

  const { language, source } = config;

  // Validate that the language code is supported
  const supportedLanguages = ['zh', 'en', 'zh-TW', 'hi', 'es', 'fr', 'ja', 'ru', 'ko', 'pt-BR'];
  const targetLanguage = supportedLanguages.includes(language) ? language : 'zh';

  debugLog('[Main] Applying language config:', config, 'target language:', targetLanguage, 'source:', source);

  // Only an explicit follow-IDE choice renders the "follow IDEA" dropdown state;
  // the default and manual sources both show a concrete language.
  const selectionMode = source === 'idea' ? 'followIdea' : 'manual';

  i18n.changeLanguage(targetLanguage)
    .then(() => {
      localStorage.setItem('language', targetLanguage);
      localStorage.setItem('languageSelectionMode', selectionMode);
      // Migrate from legacy 'languageManuallySet' key to 'languageSelectionMode'
      localStorage.removeItem('languageManuallySet');
      // Notify subscribers (e.g. AppearanceTab) of the authoritative config so
      // they can resync even when i18n.language did not change.
      window.dispatchEvent(new CustomEvent('language-config-applied', {
        detail: { language: targetLanguage, selectionMode },
      }));
      debugLog('[Main] Applied language:', targetLanguage, 'source:', source ?? 'idea');
    })
    .catch((error) => {
      console.error('[Main] Failed to change language:', error);
    });
}

// Register the applyIdeaLanguageConfig function
window.applyIdeaLanguageConfig = applyLanguageConfig;

// Check for pending language config (Java side may execute before JS)
if (window.__pendingLanguageConfig) {
  debugLog('[Main] Found pending language config, applying...');
  applyLanguageConfig(window.__pendingLanguageConfig);
  delete window.__pendingLanguageConfig;
}

// Pre-register updateMessages to handle backend message snapshots that arrive before React initializes
if (typeof window !== 'undefined' && !window.updateMessages) {
  debugLog('[Main] Pre-registering updateMessages placeholder');
  window.updateMessages = (json: string, sequence?: string | number) => {
    const parsedSequence =
      typeof sequence === 'number'
        ? sequence
        : typeof sequence === 'string' && sequence.trim().length > 0
          ? Number.parseInt(sequence, 10)
          : null;
    window.__pendingUpdateMessages = {
      json,
      sequence: Number.isFinite(parsedSequence) ? parsedSequence : null,
    };
  };
}

// Pre-register historyLoadComplete for fast history restores that finish before
// React installs the real callback. Keep an object wrapper so an explicit zero
// message count is distinguishable from no pending callback.
if (typeof window !== 'undefined' && !window.historyLoadComplete) {
  debugLog('[Main] Pre-registering historyLoadComplete placeholder');
  window.historyLoadComplete = (expectedMessageCount?: string | number) => {
    window.__pendingHistoryLoadComplete = { expectedMessageCount };
  };
}

// Pre-register the disk-history pagination callbacks so page metadata that
// races React startup (Java auto-restore seeds it right after the transcript
// snapshot) is buffered instead of dropped.
if (typeof window !== 'undefined' && !window.qwenMateHistoryPageInfo) {
  debugLog('[Main] Pre-registering qwenMateHistoryPageInfo placeholder');
  window.qwenMateHistoryPageInfo = (json: string) => {
    window.__pendingQwenMateHistoryPageInfo = { json };
  };
}

if (typeof window !== 'undefined' && !window.qwenMateHistoryPageError) {
  debugLog('[Main] Pre-registering qwenMateHistoryPageError placeholder');
  window.qwenMateHistoryPageError = (json: string) => {
    window.__pendingQwenMateHistoryPageError = { json };
  };
}

// Pre-register updateStatus to handle backend status text that arrives before React initializes
if (typeof window !== 'undefined' && !window.updateStatus) {
  debugLog('[Main] Pre-registering updateStatus placeholder');
  window.updateStatus = (text: string) => {
    window.__pendingStatusText = text;
  };
}

// Pre-register showLoading to handle backend loading state that arrives before React initializes
if (typeof window !== 'undefined' && !window.showLoading) {
  debugLog('[Main] Pre-registering showLoading placeholder');
  window.showLoading = (value: string | boolean) => {
    window.__pendingLoadingState = value === true || value === 'true';
  };
}

// Pre-register addUserMessage to handle backend-inserted user messages before React initializes
if (typeof window !== 'undefined' && !window.addUserMessage) {
  debugLog('[Main] Pre-registering addUserMessage placeholder');
  window.addUserMessage = (content: string) => {
    window.__pendingUserMessage = content;
  };
}

// Pre-register showSummary to handle backend summary text that arrives before React initializes
if (typeof window !== 'undefined' && !window.showSummary) {
  debugLog('[Main] Pre-registering showSummary placeholder');
  window.showSummary = (summary: string) => {
    window.__pendingSummaryText = summary;
  };
}

// Pre-register updateSlashCommands to handle backend calls that arrive before React initializes
if (typeof window !== 'undefined' && !window.updateSlashCommands) {
  debugLog('[Main] Pre-registering updateSlashCommands placeholder');
  window.updateSlashCommands = (json: string) => {
    debugLog('[Main] Storing pending slash commands, length=' + json.length);
    window.__pendingSlashCommands = json;
  };
}

// Pre-register updateRuntimeSlashCommands (CLI runtime command list) before React initializes
if (typeof window !== 'undefined' && !window.updateRuntimeSlashCommands) {
  window.updateRuntimeSlashCommands = (json: string) => {
    window.__pendingRuntimeSlashCommands = json;
  };
}

// Pre-register updateDollarCommands to handle backend calls that arrive before React initializes
if (typeof window !== 'undefined' && !window.updateDollarCommands) {
  window.updateDollarCommands = (json: string) => {
    window.__pendingDollarCommands = json;
  };
}

// Pre-register setSessionId to handle backend calls that arrive before React initializes.
// This stores the session ID for session transitions and history restore.
if (typeof window !== 'undefined' && !window.setSessionId) {
  debugLog('[Main] Pre-registering setSessionId placeholder');
  window.setSessionId = (sessionId: string) => {
    debugLog('[Main] Storing pending session ID:', sessionId);
    window.__pendingSessionId = sessionId;
  };
}

// Pre-register updateDependencyStatus to handle backend status responses that arrive before React initializes
if (typeof window !== 'undefined' && !window.updateDependencyStatus) {
  window.__dependencyStatusState = 'pending';
  debugLog('[Main] Pre-registering updateDependencyStatus placeholder');
  window.updateDependencyStatus = (json: string) => {
    debugLog('[Main] Storing pending dependency status, length=' + (json ? json.length : 0));
    window.__pendingDependencyStatus = json;
  };
}

// Pre-register dependencyUpdateAvailable to handle backend update checks that arrive before Settings/React initializes
if (typeof window !== 'undefined' && !window.dependencyUpdateAvailable) {
  debugLog('[Main] Pre-registering dependencyUpdateAvailable placeholder');
  window.dependencyUpdateAvailable = (json: string) => {
    debugLog('[Main] Storing pending dependency updates, length=' + (json ? json.length : 0));
    window.__pendingDependencyUpdates = json;
  };
}

// Pre-register updateStreamingEnabled to handle backend status responses that arrive before React initializes
if (typeof window !== 'undefined' && !window.updateStreamingEnabled) {
  debugLog('[Main] Pre-registering updateStreamingEnabled placeholder');
  window.updateStreamingEnabled = (json: string) => {
    debugLog('[Main] Storing pending streaming enabled status, length=' + (json ? json.length : 0));
    window.__pendingStreamingEnabled = json;
  };
}

// Pre-register updateManagedMemoryEnabled for early backend responses (same pending pattern as streaming)
if (typeof window !== 'undefined' && !window.updateManagedMemoryEnabled) {
  debugLog('[Main] Pre-registering updateManagedMemoryEnabled placeholder');
  window.updateManagedMemoryEnabled = (json: string) => {
    debugLog('[Main] Storing pending managed memory status, length=' + (json ? json.length : 0));
    window.__pendingManagedMemoryEnabled = json;
  };
}

// Pre-register updateSendShortcut to handle backend status responses that arrive before React initializes
if (typeof window !== 'undefined' && !window.updateSendShortcut) {
  debugLog('[Main] Pre-registering updateSendShortcut placeholder');
  window.updateSendShortcut = (json: string) => {
    debugLog('[Main] Storing pending send shortcut status, length=' + (json ? json.length : 0));
    window.__pendingSendShortcut = json;
  };
}

// Pre-register updatePermissionDialogTimeout to handle backend responses that arrive before React initializes
if (typeof window !== 'undefined' && !window.updatePermissionDialogTimeout) {
  debugLog('[Main] Pre-registering updatePermissionDialogTimeout placeholder');
  window.updatePermissionDialogTimeout = (json: string) => {
    debugLog('[Main] Storing pending permission dialog timeout, length=' + (json ? json.length : 0));
    window.__pendingPermissionDialogTimeout = json;
  };
}

// Pre-register updateAutoCollapseProcessEnabled for early backend responses
if (typeof window !== 'undefined' && !(window as Window & { updateAutoCollapseProcessEnabled?: unknown }).updateAutoCollapseProcessEnabled) {
  debugLog('[Main] Pre-registering updateAutoCollapseProcessEnabled placeholder');
  const w = window as Window & {
    updateAutoCollapseProcessEnabled?: (json: string) => void;
    __pendingAutoCollapseProcessEnabled?: string;
  };
  w.updateAutoCollapseProcessEnabled = (json: string) => {
    debugLog('[Main] Storing pending auto collapse process enabled, length=' + (json ? json.length : 0));
    w.__pendingAutoCollapseProcessEnabled = json;
  };
}

// Pre-register onModeReceived to avoid losing early backend push before React callbacks are ready.
if (typeof window !== 'undefined' && !window.onModeReceived) {
  debugLog('[Main] Pre-registering onModeReceived placeholder');
  window.onModeReceived = (mode: string) => {
    debugLog('[Main] Storing pending mode:', mode);
    window.__pendingModeReceived = mode;
  };
}

// Java may refresh recovery usage immediately after frontend_ready, before
// React's callback effect mounts. Retain the latest snapshot until registration.
if (typeof window !== 'undefined' && !window.onUsageUpdate) {
  window.onUsageUpdate = (json: string) => {
    window.__pendingUsageUpdate = json;
  };
}

// Java can answer frontend_ready before React's callback effect mounts. Keep
// the authoritative recovery snapshot until the real callback is registered.
if (typeof window !== 'undefined' && !window.applyBackendTabState) {
  window.applyBackendTabState = (json: string) => {
    window.__pendingBackendTabState = json;
  };
}

// Show and close share a FIFO so bootstrap replay preserves the original request order.
if (typeof window !== 'undefined' && !window.showPermissionDialog) {
  window.showPermissionDialog = (payload) => {
    (window.__pendingDialogEvents ??= []).push({ kind: 'permission', type: 'show', payload });
  };
}
if (typeof window !== 'undefined' && !window.forceClosePermissionDialog) {
  window.forceClosePermissionDialog = (targetId, dialogToken) => {
    (window.__pendingDialogEvents ??= []).push({ kind: 'permission', type: 'close', targetId: targetId ?? null, dialogToken });
  };
}

if (typeof window !== 'undefined' && !window.showAskUserQuestionDialog) {
  window.showAskUserQuestionDialog = (payload) => {
    (window.__pendingDialogEvents ??= []).push({ kind: 'askUserQuestion', type: 'show', payload });
  };
}
if (typeof window !== 'undefined' && !window.forceCloseAskUserQuestionDialog) {
  window.forceCloseAskUserQuestionDialog = (targetId, dialogToken) => {
    (window.__pendingDialogEvents ??= []).push({ kind: 'askUserQuestion', type: 'close', targetId: targetId ?? null, dialogToken });
  };
}

if (typeof window !== 'undefined' && !window.showPlanApprovalDialog) {
  window.showPlanApprovalDialog = (payload) => {
    (window.__pendingDialogEvents ??= []).push({ kind: 'planApproval', type: 'show', payload });
  };
}
if (typeof window !== 'undefined' && !window.forceClosePlanApprovalDialog) {
  window.forceClosePlanApprovalDialog = (targetId, dialogToken) => {
    (window.__pendingDialogEvents ??= []).push({ kind: 'planApproval', type: 'close', targetId: targetId ?? null, dialogToken });
  };
}

if (typeof window !== 'undefined') {
  window.__ccguiSurfaceDamagePhaseA = beginSurfaceDamagePulse;
  window.__ccguiSurfaceDamagePhaseB = advanceSurfaceDamagePulse;
  window.__ccguiSurfaceDamageReplace = replaceSurfaceDamagePulse;
  window.__ccguiSurfaceDamageFinish = finishSurfaceDamagePulse;
  window.__ccguiSurfaceDamageCancel = cancelSurfaceDamagePulse;
  window.updateLinkifyCapabilities = (json: string) => {
    applyLinkifyCapabilitiesPayload(json);
  };
  window.onTabActivated = () => {
    forceWebviewRepaint('tab-activated');
  };
}

// Render the React application
const appRoot = document.getElementById('app') as HTMLElement;
appRoot.style.removeProperty('zoom');
ReactDOM.createRoot(appRoot).render(
  <ErrorBoundary>
    <UIStateProvider>
      <SessionProvider>
        <MessagesProvider>
          <TaskEventProvider>
            <DialogProvider>
              <App />
            </DialogProvider>
          </TaskEventProvider>
        </MessagesProvider>
      </SessionProvider>
    </UIStateProvider>
  </ErrorBoundary>,
);

/**
 * Wait for the sendToJava bridge function to become available
 */
setupScaleRecovery();

// R2-IV-1 readiness gate: frontend_ready is only dispatched once BOTH the
// bridge is available AND React has committed its first screen and the browser
// has painted it twice (double requestAnimationFrame). This keeps Java from
// streaming history/events into a webview that has not mounted yet.
let bridgeReady = false;
let firstPaintSettled = false;
let frontendReadyDispatched = false;

const dispatchFrontendReadyOnce = () => {
  if (frontendReadyDispatched || !bridgeReady || !firstPaintSettled) return;
  frontendReadyDispatched = true;

  debugLog('[Main] Sending frontend_ready signal (post double-rAF)');
  sendBridgeEvent('frontend_ready');

  debugLog('[Main] Sending refresh_slash_commands request');
  sendBridgeEvent('refresh_slash_commands');

  // Ensure SDK dependency status is fetched on initial load (not only after opening Settings).
  debugLog('[Main] Requesting dependency status');
  requestDependencyStatusUntilSettled();

  sendBridgeEvent('get_linkify_capabilities');
};

requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    firstPaintSettled = true;
    dispatchFrontendReadyOnce();
  });
});

// Once the bridge is available, initialize slash commands
waitForBridge(() => {
  debugLog('[Main] Bridge ready, setting up slash commands');
  setupSlashCommandsCallback();
  setupDollarCommandsCallback();
  startBridgeHeartbeat();
  bridgeReady = true;
  dispatchFrontendReadyOnce();
});
