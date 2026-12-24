// hooks/useSettingsPageState.ts
import { useState, useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import type { PrimarySettingsTab, SettingsTab } from '../SettingsSidebar';
import type { LibraryTab } from '../LibrarySection';
import type { ProviderManageTab } from '../ProviderTabSection';
import type { AlertType } from '../../AlertDialog';
import type { ToastMessage } from '../../Toast';

// Auto-collapse threshold (window width), aligned with the 760px sidebar media query
export const AUTO_COLLAPSE_THRESHOLD = 760;

export type SettingsRouteFocus = 'appearance' | 'interaction' | 'commit' | 'promptEnhancer';

export interface ResolvedSettingsRoute {
  primaryTab: PrimarySettingsTab;
  libraryTab: LibraryTab;
  runtimeEnvExpanded: boolean;
  focusedCard?: SettingsRouteFocus;
}

const DEFAULT_ROUTE: ResolvedSettingsRoute = {
  primaryTab: 'general',
  libraryTab: 'agents',
  runtimeEnvExpanded: false,
};

/**
 * Lossless deep-link resolver: every primary tab and every legacy tab literal
 * maps onto the 6-column architecture plus its sub-segment / expanded state.
 */
export function resolveSettingsRoute(tab?: SettingsTab | null): ResolvedSettingsRoute {
  switch (tab) {
    case 'basic':
      return { primaryTab: 'general', libraryTab: 'agents', runtimeEnvExpanded: false, focusedCard: 'appearance' };
    case 'other':
      return { primaryTab: 'general', libraryTab: 'agents', runtimeEnvExpanded: false, focusedCard: 'interaction' };
    case 'general':
      return { primaryTab: 'general', libraryTab: 'agents', runtimeEnvExpanded: false, focusedCard: 'appearance' };
    case 'providers':
      return { primaryTab: 'modelsRuntime', libraryTab: 'agents', runtimeEnvExpanded: false };
    case 'dependencies':
      return { primaryTab: 'modelsRuntime', libraryTab: 'agents', runtimeEnvExpanded: true };
    case 'modelsRuntime':
      return { primaryTab: 'modelsRuntime', libraryTab: 'agents', runtimeEnvExpanded: false };
    case 'commit':
      return { primaryTab: 'aiFeatures', libraryTab: 'agents', runtimeEnvExpanded: false, focusedCard: 'commit' };
    case 'promptEnhancer':
      return { primaryTab: 'aiFeatures', libraryTab: 'agents', runtimeEnvExpanded: false, focusedCard: 'promptEnhancer' };
    case 'aiFeatures':
      return { primaryTab: 'aiFeatures', libraryTab: 'agents', runtimeEnvExpanded: false };
    case 'mcp':
      return { primaryTab: 'mcp', libraryTab: 'agents', runtimeEnvExpanded: false };
    case 'skills':
      return { primaryTab: 'library', libraryTab: 'skills', runtimeEnvExpanded: false };
    case 'agents':
      return { primaryTab: 'library', libraryTab: 'agents', runtimeEnvExpanded: false };
    case 'prompts':
      return { primaryTab: 'library', libraryTab: 'prompts', runtimeEnvExpanded: false };
    case 'library':
      return { primaryTab: 'library', libraryTab: 'agents', runtimeEnvExpanded: false };
    case 'usage':
      return { primaryTab: 'usage', libraryTab: 'agents', runtimeEnvExpanded: false };
    default:
      return { ...DEFAULT_ROUTE };
  }
}

export interface UseSettingsPageStateReturn {
  currentTab: PrimarySettingsTab;
  activeLibraryTab: LibraryTab;
  runtimeEnvExpanded: boolean;
  focusedCard?: SettingsRouteFocus;
  toasts: ToastMessage[];
  windowWidth: number;
  manualCollapsed: boolean | null;
  alertDialog: {
    isOpen: boolean;
    type: AlertType;
    title: string;
    message: string;
  };
  isCollapsed: boolean;
  handleTabChange: (tab: SettingsTab) => void;
  handleLibraryTabChange: (tab: LibraryTab) => void;
  setRuntimeEnvExpanded: (expanded: boolean) => void;
  toggleRuntimeEnvExpanded: () => void;
  toggleManualCollapse: () => void;
  showAlert: (type: AlertType, title: string, message: string) => void;
  closeAlert: () => void;
  addToast: (message: string, type?: ToastMessage['type']) => void;
  dismissToast: (id: string) => void;
}

interface UseSettingsPageStateProps {
  initialTab?: SettingsTab;
  initialProviderSubTab?: ProviderManageTab;
  isCodexMode: boolean;
  disabledTabs: SettingsTab[];
}

export function useSettingsPageState({
  initialTab,
  initialProviderSubTab,
  isCodexMode,
  disabledTabs,
}: UseSettingsPageStateProps): UseSettingsPageStateReturn {
  const { t } = useTranslation();

  const resolveInitialRoute = useCallback((): ResolvedSettingsRoute => {
    const resolved = resolveSettingsRoute(initialTab);
    if (isCodexMode && disabledTabs.includes(resolved.primaryTab)) {
      return resolveSettingsRoute('general');
    }
    if (resolved.primaryTab === 'modelsRuntime' && initialProviderSubTab === 'cli') {
      return { ...resolved, runtimeEnvExpanded: true };
    }
    return resolved;
  }, [initialTab, initialProviderSubTab, isCodexMode, disabledTabs]);

  const [route, setRoute] = useState<ResolvedSettingsRoute>(resolveInitialRoute);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const [manualCollapsed, setManualCollapsed] = useState<boolean | null>(null);

  const [alertDialog, setAlertDialog] = useState<{
    isOpen: boolean;
    type: AlertType;
    title: string;
    message: string;
  }>({ isOpen: false, type: 'info', title: '', message: '' });

  const currentTab = route.primaryTab;

  // Determine whether to collapse: prefer manual setting, otherwise auto-detect based on window width
  const isCollapsed = manualCollapsed !== null ? manualCollapsed : windowWidth < AUTO_COLLAPSE_THRESHOLD;

  // Listen for window resize events
  useEffect(() => {
    const handleResize = () => {
      setWindowWidth(window.innerWidth);

      // If window resize should trigger auto-collapse state change, reset manual setting
      const shouldAutoCollapse = window.innerWidth < AUTO_COLLAPSE_THRESHOLD;
      if (manualCollapsed !== null && manualCollapsed === shouldAutoCollapse) {
        setManualCollapsed(null);
      }
    };

    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, [manualCollapsed]);

  // Sync route when codex mode changes
  useEffect(() => {
    if (!isCodexMode) return;
    setRoute((prev) => {
      if (disabledTabs.includes(prev.primaryTab)) {
        return resolveSettingsRoute('general');
      }
      return prev;
    });
  }, [isCodexMode, disabledTabs]);

  const handleTabChange = useCallback(
    (tab: SettingsTab) => {
      const next = resolveSettingsRoute(tab);
      if (isCodexMode && disabledTabs.includes(next.primaryTab)) {
        setToasts((prev) => [
          ...prev,
          {
            id: `toast-${Date.now()}-${Math.random()}`,
            message: t('settings.codexFeatureUnavailable'),
            type: 'warning' as ToastMessage['type'],
          },
        ]);
        return;
      }
      setRoute((prev) => {
        // Re-clicking the active library tab keeps the current sub-segment.
        if (tab === 'library' && prev.primaryTab === 'library') {
          return { ...next, libraryTab: prev.libraryTab };
        }
        return next;
      });
    },
    [isCodexMode, disabledTabs, t]
  );

  const handleLibraryTabChange = useCallback((tab: LibraryTab) => {
    setRoute((prev) => ({
      ...prev,
      primaryTab: 'library',
      libraryTab: tab,
      focusedCard: undefined,
    }));
  }, []);

  const setRuntimeEnvExpanded = useCallback((expanded: boolean) => {
    setRoute((prev) => ({ ...prev, runtimeEnvExpanded: expanded }));
  }, []);

  const toggleRuntimeEnvExpanded = useCallback(() => {
    setRoute((prev) => ({ ...prev, runtimeEnvExpanded: !prev.runtimeEnvExpanded }));
  }, []);

  const toggleManualCollapse = useCallback(() => {
    if (manualCollapsed === null) {
      // If currently in auto mode, switch to manual mode
      // isCollapsed reflects the current auto-state, so negate it
      const currentIsCollapsed = window.innerWidth < AUTO_COLLAPSE_THRESHOLD;
      setManualCollapsed(!currentIsCollapsed);
    } else {
      // If already in manual mode, toggle the state
      setManualCollapsed(!manualCollapsed);
    }
  }, [manualCollapsed]);

  const showAlert = useCallback((type: AlertType, title: string, message: string) => {
    setAlertDialog({ isOpen: true, type, title, message });
  }, []);

  const closeAlert = useCallback(() => {
    setAlertDialog((prev) => ({ ...prev, isOpen: false }));
  }, []);

  const addToast = useCallback((message: string, type: ToastMessage['type'] = 'info') => {
    const id = `toast-${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev, { id, message, type }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  return {
    currentTab,
    activeLibraryTab: route.libraryTab,
    runtimeEnvExpanded: route.runtimeEnvExpanded,
    focusedCard: route.focusedCard,
    toasts,
    windowWidth,
    manualCollapsed,
    alertDialog,
    isCollapsed,
    handleTabChange,
    handleLibraryTabChange,
    setRuntimeEnvExpanded,
    toggleRuntimeEnvExpanded,
    toggleManualCollapse,
    showAlert,
    closeAlert,
    addToast,
    dismissToast,
  };
}
