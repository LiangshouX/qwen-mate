import type { ComponentType } from 'react';
import type { ToastMessage } from '../Toast';
import type { PrimarySettingsTab } from './SettingsSidebar';
import type { ProviderManageTab } from './ProviderTabSection';
import type { LibraryTab } from './LibrarySection';
import {
  BasicPanel,
  ModelsRuntimePanel,
  AiFeaturesPanel,
  McpPanel,
  LibraryPanel,
  UsagePanel,
  type SettingsTabPanelProps,
} from './SettingsTabPanels';
import type {
  UseSettingsThemeSyncReturn,
  UseSettingsBasicActionsReturn,
  UseAgentManagementReturn,
} from './hooks';
import type { SettingsRouteFocus } from './hooks/useSettingsPageState';
import styles from './style.module.less';

const TAB_PANELS: Record<PrimarySettingsTab, ComponentType<SettingsTabPanelProps>> = {
  general: BasicPanel,
  modelsRuntime: ModelsRuntimePanel,
  aiFeatures: AiFeaturesPanel,
  mcp: McpPanel,
  library: LibraryPanel,
  usage: UsagePanel,
};

interface SettingsContentProps {
  currentTab: PrimarySettingsTab;
  currentProvider: string;
  initialProviderSubTab?: ProviderManageTab;
  addToast: (message: string, type?: ToastMessage['type']) => void;
  themeSync: UseSettingsThemeSyncReturn;
  basicActions: UseSettingsBasicActionsReturn;
  agentManagement: UseAgentManagementReturn;
  activeLibraryTab: LibraryTab;
  onLibraryTabChange: (tab: LibraryTab) => void;
  runtimeEnvExpanded: boolean;
  onRuntimeEnvExpandedChange: (expanded: boolean) => void;
  focusedCard?: SettingsRouteFocus;
}

// Content area — mount only the active primary panel.
// Previously every tab stayed mounted under display:none, which made
// Settings open cost ~all sections (MCP/Skills/TokenTracker/…) at once.
const SettingsContent = ({
  currentTab,
  currentProvider,
  initialProviderSubTab,
  addToast,
  themeSync,
  basicActions,
  agentManagement,
  activeLibraryTab,
  onLibraryTabChange,
  runtimeEnvExpanded,
  onRuntimeEnvExpandedChange,
  focusedCard,
}: SettingsContentProps) => {
  const ActivePanel = TAB_PANELS[currentTab] ?? BasicPanel;
  return (
    <div className={styles.settingsContent} data-settings-tab={currentTab}>
      <ActivePanel
        currentProvider={currentProvider}
        initialProviderSubTab={initialProviderSubTab}
        addToast={addToast}
        themeSync={themeSync}
        basicActions={basicActions}
        agentManagement={agentManagement}
        activeLibraryTab={activeLibraryTab}
        onLibraryTabChange={onLibraryTabChange}
        runtimeEnvExpanded={runtimeEnvExpanded}
        onRuntimeEnvExpandedChange={onRuntimeEnvExpandedChange}
        focusedCard={focusedCard}
      />
    </div>
  );
};

export default SettingsContent;
