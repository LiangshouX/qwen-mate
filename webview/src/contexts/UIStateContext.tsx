import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import type { ToastAction, ToastMessage } from '../components/Toast';
import type { SettingsTab } from '../components/settings/SettingsSidebar';
import type { ProviderManageTab } from '../components/settings/ProviderTabSection';
import type { ContextInfo, ViewMode } from '../hooks';
import { sendToJava } from '../utils/bridge';
import { DEFAULT_STATUS } from './MessagesContext';

export interface UIStateContextValue {
  // Navigation
  currentView: ViewMode;
  setCurrentView: React.Dispatch<React.SetStateAction<ViewMode>>;
  settingsInitialTab: SettingsTab | undefined;
  setSettingsInitialTab: React.Dispatch<React.SetStateAction<SettingsTab | undefined>>;
  /** Deep link into Settings → Providers sub-tab */
  settingsProviderSubTab: ProviderManageTab | undefined;
  setSettingsProviderSubTab: React.Dispatch<React.SetStateAction<ProviderManageTab | undefined>>;

  // Chat process auto-collapse (persisted by Java backend, default true)
  autoCollapseProcessEnabled: boolean;
  setAutoCollapseProcessEnabled: (enabled: boolean) => void;

  // R2 ghost follow-up suggestion toggle (persisted by Java backend, default true).
  // Preset here in W1-T3 so Wave 2 W2-T1/W2-T2 consume it with zero conflicts.
  followupSuggestionEnabled: boolean;
  setFollowupSuggestionEnabled: (enabled: boolean) => void;

  // Toasts
  toasts: ToastMessage[];
  addToast: (message: string, type?: ToastMessage['type'], action?: ToastAction) => void;
  dismissToast: (id: string) => void;
  clearToasts: () => void;

  // Active editor context (file + selection)
  contextInfo: ContextInfo | null;
  setContextInfo: React.Dispatch<React.SetStateAction<ContextInfo | null>>;

  // Chat input draft (kept here for cross-view persistence)
  draftInput: string;
  setDraftInput: React.Dispatch<React.SetStateAction<string>>;

  // In-conversation search panel (Cmd/Ctrl+F)
  searchOpen: boolean;
  setSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

const UIStateContext = createContext<UIStateContextValue | null>(null);

type AutoCollapseBridgeListener = (enabled: boolean) => void;

let autoCollapseBridgeListener: AutoCollapseBridgeListener | null = null;

/**
 * Applies a backend-originated `window.updateAutoCollapseProcessEnabled`
 * payload to the mounted UIStateProvider without echoing a write back to Java.
 */
export function applyAutoCollapseProcessEnabledFromBridge(enabled: boolean): void {
  autoCollapseBridgeListener?.(enabled);
}

type FollowupSuggestionBridgeListener = (enabled: boolean) => void;

let followupSuggestionBridgeListener: FollowupSuggestionBridgeListener | null = null;

/**
 * Applies a backend-originated `window.updateFollowupSuggestionEnabled`
 * payload (`{"followupSuggestionEnabled": true}`) to the mounted
 * UIStateProvider without echoing a write back to Java.
 */
export function applyFollowupSuggestionEnabledFromBridge(enabled: boolean): void {
  followupSuggestionBridgeListener?.(enabled);
}

export const FOLLOWUP_SUGGESTION_STORAGE_KEY = 'followupSuggestionEnabled';

/**
 * Provides view-level UI state: navigation (currentView), toast queue,
 * miscellaneous dialogs, active editor context info, and the chat input draft.
 *
 * Stage 3 of TASK-P1-01.
 */
export function UIStateProvider({ children }: { children: ReactNode }) {
  const [currentView, setCurrentView] = useState<ViewMode>('chat');
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab | undefined>(undefined);
  const [settingsProviderSubTab, setSettingsProviderSubTab] = useState<ProviderManageTab | undefined>(undefined);
  const [autoCollapseProcessEnabled, setAutoCollapseProcessEnabledState] = useState<boolean>(true);
  const [followupSuggestionEnabled, setFollowupSuggestionEnabledState] = useState<boolean>(true);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [contextInfo, setContextInfo] = useState<ContextInfo | null>(null);
  const [draftInput, setDraftInput] = useState<string>('');
  const [searchOpen, setSearchOpen] = useState<boolean>(false);

  const setAutoCollapseProcessEnabled = useCallback((enabled: boolean) => {
    setAutoCollapseProcessEnabledState(enabled);
    sendToJava('set_auto_collapse_process_enabled', JSON.stringify({ autoCollapseProcessEnabled: enabled }));
  }, []);

  const setFollowupSuggestionEnabled = useCallback((enabled: boolean) => {
    setFollowupSuggestionEnabledState(enabled);
    try {
      localStorage.setItem(FOLLOWUP_SUGGESTION_STORAGE_KEY, JSON.stringify(enabled));
    } catch {
      // Ignore storage failures — Java remains the source of truth.
    }
    sendToJava('set_followup_suggestion_enabled', JSON.stringify({ followupSuggestionEnabled: enabled }));
  }, []);

  // Register synchronously during commit (layout phase) so window bridge
  // callbacks drained from child effects can already reach this provider.
  useLayoutEffect(() => {
    const listener: AutoCollapseBridgeListener = (enabled) => {
      setAutoCollapseProcessEnabledState(enabled);
    };
    autoCollapseBridgeListener = listener;
    const followupListener: FollowupSuggestionBridgeListener = (enabled) => {
      setFollowupSuggestionEnabledState(enabled);
    };
    followupSuggestionBridgeListener = followupListener;
    return () => {
      if (autoCollapseBridgeListener === listener) {
        autoCollapseBridgeListener = null;
      }
      if (followupSuggestionBridgeListener === followupListener) {
        followupSuggestionBridgeListener = null;
      }
    };
  }, []);

  const addToast = useCallback((message: string, type: ToastMessage['type'] = 'info', action?: ToastAction) => {
    if (message === DEFAULT_STATUS || !message) return;
    const id = `toast-${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev, { id, message, type, action }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  const clearToasts = useCallback(() => { setToasts([]); }, []);

  const value = useMemo<UIStateContextValue>(
    () => ({
      currentView, setCurrentView,
      settingsInitialTab, setSettingsInitialTab,
      settingsProviderSubTab, setSettingsProviderSubTab,
      autoCollapseProcessEnabled, setAutoCollapseProcessEnabled,
      followupSuggestionEnabled, setFollowupSuggestionEnabled,
      toasts, addToast, dismissToast, clearToasts,
      contextInfo, setContextInfo,
      draftInput, setDraftInput,
      searchOpen, setSearchOpen,
    }),
    [
      currentView, settingsInitialTab,
      settingsProviderSubTab,
      autoCollapseProcessEnabled, setAutoCollapseProcessEnabled,
      followupSuggestionEnabled, setFollowupSuggestionEnabled,
      toasts, addToast, dismissToast, clearToasts,
      contextInfo, draftInput,
      searchOpen,
    ],
  );

  return <UIStateContext.Provider value={value}>{children}</UIStateContext.Provider>;
}

export function useUIState(): UIStateContextValue {
  const ctx = useContext(UIStateContext);
  if (ctx === null) {
    throw new Error('useUIState must be used within a UIStateProvider');
  }
  return ctx;
}

export { UIStateContext };
