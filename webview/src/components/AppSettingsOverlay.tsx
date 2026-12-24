import SettingsView from './settings';
import { useUIState } from '../contexts/UIStateContext';

/**
 * Settings pass-through props — identical to the SettingsView props App.tsx
 * wires today (SettingsViewProps is not exported, so the types are mirrored
 * here).
 */
interface AppSettingsOverlayProps {
  currentProvider: string;
  streamingEnabled?: boolean;
  onStreamingEnabledChange?: (enabled: boolean) => void;
  sendShortcut?: 'enter' | 'cmdEnter';
  onSendShortcutChange?: (shortcut: 'enter' | 'cmdEnter') => void;
  autoOpenFileEnabled?: boolean;
  onAutoOpenFileEnabledChange?: (enabled: boolean) => void;
  permissionDialogTimeoutSeconds?: number;
  onPermissionDialogTimeoutChange?: (seconds: number) => void;
}

const SETTINGS_OVERLAY_STYLE: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 100,
  isolation: 'isolate',
  background: 'var(--bg-canvas)',
  display: 'flex',
  flexDirection: 'column',
  width: '100%',
  height: '100%',
  opacity: 1,
  transition: 'opacity 150ms ease',
  animation: 'qm-view-overlay-fade-in 150ms ease-out',
};

/**
 * Settings overlay region extracted from App.tsx — mounts SettingsView in an
 * opaque fixed compositing layer so switching views never leaks stale OSR
 * pixels from the chat layer underneath.
 */
export const AppSettingsOverlay = (props: AppSettingsOverlayProps) => {
  const { setCurrentView, settingsInitialTab, settingsProviderSubTab } = useUIState();

  return (
    <div
      style={SETTINGS_OVERLAY_STYLE}
      className="qm-view-overlay"
      data-view-overlay="settings"
    >
      <SettingsView
        onClose={() => setCurrentView('chat')}
        initialTab={settingsInitialTab}
        initialProviderSubTab={settingsProviderSubTab}
        {...props}
      />
    </div>
  );
};
