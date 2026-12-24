import { useTranslation } from 'react-i18next';
import type { ToastMessage } from '../Toast';
import type { ProviderManageTab } from './ProviderTabSection';
import BasicConfigSection from './BasicConfigSection';
import ProviderTabSection from './ProviderTabSection';
import PlaceholderSection from './PlaceholderSection';
import UsageSection from './UsageSection';
import AiFeaturesSection from './AiFeaturesSection';
import LibrarySection, { type LibraryTab } from './LibrarySection';
import type {
  UseSettingsThemeSyncReturn,
  UseSettingsBasicActionsReturn,
  UseAgentManagementReturn,
} from './hooks';
import type { SettingsRouteFocus } from './hooks/useSettingsPageState';
import { useUIState } from '../../contexts/UIStateContext';
import { setNewSessionConfirmEnabled as persistNewSessionConfirmEnabled } from '../../utils/skipNewSessionConfirm';

export interface SettingsTabPanelProps {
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

/** 1. General: appearance card + interaction card, flat on one page. */
export const BasicPanel = ({
  themeSync,
  basicActions,
  addToast,
  focusedCard,
}: SettingsTabPanelProps) => {
  const { t } = useTranslation();
  const { autoCollapseProcessEnabled, setAutoCollapseProcessEnabled } = useUIState();

  return (
    <BasicConfigSection
      theme={themeSync.themePreference}
      onThemeChange={themeSync.setThemePreference}
      fontSizeLevel={themeSync.fontSizeLevel}
      onFontSizeLevelChange={themeSync.setFontSizeLevel}
      nodePath={basicActions.nodePath}
      onNodePathChange={basicActions.setNodePath}
      onSaveNodePath={basicActions.handleSaveNodePath}
      savingNodePath={basicActions.savingNodePath}
      nodeVersion={basicActions.nodeVersion}
      minNodeVersion={basicActions.minNodeVersion}
      workingDirectory={basicActions.workingDirectory}
      onWorkingDirectoryChange={basicActions.setWorkingDirectory}
      onSaveWorkingDirectory={basicActions.handleSaveWorkingDirectory}
      savingWorkingDirectory={basicActions.savingWorkingDirectory}
      editorFontConfig={basicActions.editorFontConfig}
      uiFontConfig={basicActions.uiFontConfig}
      codeFontConfig={basicActions.codeFontConfig}
      onUiFontSelectionChange={basicActions.handleUiFontSelectionChange}
      onSaveUiFontCustomPath={basicActions.handleSaveUiFontCustomPath}
      onBrowseUiFontFile={basicActions.handleBrowseUiFontFile}
      onCodeFontSelectionChange={basicActions.handleCodeFontSelectionChange}
      onSaveCodeFontCustomPath={basicActions.handleSaveCodeFontCustomPath}
      onBrowseCodeFontFile={basicActions.handleBrowseCodeFontFile}
      streamingEnabled={basicActions.streamingEnabled}
      onStreamingEnabledChange={basicActions.handleStreamingEnabledChange}
      sendShortcut={basicActions.sendShortcut}
      onSendShortcutChange={basicActions.handleSendShortcutChange}
      autoOpenFileEnabled={basicActions.autoOpenFileEnabled}
      onAutoOpenFileEnabledChange={basicActions.handleAutoOpenFileEnabledChange}
      chatBgColor={themeSync.chatBgColor}
      onChatBgColorChange={themeSync.setChatBgColor}
      userMsgColor={themeSync.userMsgColor}
      onUserMsgColorChange={themeSync.setUserMsgColor}
      chatBarColor={themeSync.chatBarColor}
      onChatBarColorChange={themeSync.setChatBarColor}
      diffTheme={themeSync.diffTheme}
      onDiffThemeChange={themeSync.setDiffTheme}
      diffExpandedByDefault={basicActions.diffExpandedByDefault}
      onDiffExpandedByDefaultChange={basicActions.setDiffExpandedByDefault}
      statusBarWidgetEnabled={basicActions.statusBarWidgetEnabled}
      onStatusBarWidgetEnabledChange={(enabled) => {
        basicActions.handleStatusBarWidgetEnabledChange(enabled);
        addToast(t('toast.restartRequired'), 'warning');
      }}
      aiTitleGenerationEnabled={basicActions.aiTitleGenerationEnabled}
      onAiTitleGenerationEnabledChange={basicActions.handleAiTitleGenerationEnabledChange}
      managedMemoryEnabled={basicActions.managedMemoryEnabled}
      onManagedMemoryEnabledChange={basicActions.handleManagedMemoryEnabledChange}
      managedMemoryOverridden={basicActions.managedMemoryOverridden}
      newSessionConfirmEnabled={!basicActions.skipNewSessionConfirm}
      onNewSessionConfirmEnabledChange={(enabled) => {
        basicActions.setSkipNewSessionConfirm(!enabled);
        persistNewSessionConfirmEnabled(enabled);
      }}
      soundNotificationEnabled={basicActions.soundNotificationEnabled}
      onSoundNotificationEnabledChange={basicActions.handleSoundNotificationEnabledChange}
      soundOnlyWhenUnfocused={basicActions.soundOnlyWhenUnfocused}
      onSoundOnlyWhenUnfocusedChange={basicActions.handleSoundOnlyWhenUnfocusedChange}
      selectedSound={basicActions.selectedSound}
      onSelectedSoundChange={basicActions.handleSelectedSoundChange}
      customSoundPath={basicActions.customSoundPath}
      onCustomSoundPathChange={basicActions.handleCustomSoundPathChange}
      onSaveCustomSoundPath={basicActions.handleSaveCustomSoundPath}
      onTestSound={basicActions.handleTestSound}
      onBrowseSound={basicActions.handleBrowseSound}
      taskCompletionNotificationEnabled={basicActions.taskCompletionNotificationEnabled}
      onTaskCompletionNotificationEnabledChange={basicActions.handleTaskCompletionNotificationEnabledChange}
      askUserQuestionNotificationEnabled={basicActions.askUserQuestionNotificationEnabled}
      onAskUserQuestionNotificationEnabledChange={basicActions.handleAskUserQuestionNotificationEnabledChange}
      detailedOutputEnabled={basicActions.detailedOutputEnabled}
      onDetailedOutputEnabledChange={basicActions.handleDetailedOutputEnabledChange}
      systemNotificationOnlyWhenUnfocused={basicActions.systemNotificationOnlyWhenUnfocused}
      onSystemNotificationOnlyWhenUnfocusedChange={basicActions.handleSystemNotificationOnlyWhenUnfocusedChange}
      askUserQuestionSoundNotificationEnabled={basicActions.askUserQuestionSoundNotificationEnabled}
      onAskUserQuestionSoundNotificationEnabledChange={basicActions.handleAskUserQuestionSoundNotificationEnabledChange}
      permissionDialogTimeoutSeconds={basicActions.permissionDialogTimeoutSeconds}
      onPermissionDialogTimeoutChange={basicActions.handlePermissionDialogTimeoutChange}
      autoCollapseProcessEnabled={autoCollapseProcessEnabled}
      onAutoCollapseProcessEnabledChange={setAutoCollapseProcessEnabled}
      historyCompletionEnabled={basicActions.historyCompletionEnabled}
      onHistoryCompletionEnabledChange={(enabled) => {
        basicActions.setHistoryCompletionEnabled(enabled);
        localStorage.setItem('historyCompletionEnabled', enabled.toString());
        // Dispatch custom event for same-tab sync (localStorage 'storage' event only fires for cross-tab)
        window.dispatchEvent(new CustomEvent('historyCompletionChanged', { detail: { enabled } }));
      }}
      focusedCard={focusedCard}
    />
  );
};

/** 2. Models & Runtime: health bar + runtime/SDK panel + provider management. */
export const ModelsRuntimePanel = ({
  currentProvider,
  initialProviderSubTab,
  addToast,
  basicActions,
  runtimeEnvExpanded,
  onRuntimeEnvExpandedChange,
}: SettingsTabPanelProps) => (
  <ProviderTabSection
    currentProvider={currentProvider}
    initialSubTab={initialProviderSubTab}
    addToast={(message, type) => addToast(message, type)}
    nodePath={basicActions.nodePath}
    onNodePathChange={basicActions.setNodePath}
    onSaveNodePath={basicActions.handleSaveNodePath}
    savingNodePath={basicActions.savingNodePath}
    nodeVersion={basicActions.nodeVersion}
    minNodeVersion={basicActions.minNodeVersion}
    workingDirectory={basicActions.workingDirectory}
    onWorkingDirectoryChange={basicActions.setWorkingDirectory}
    onSaveWorkingDirectory={basicActions.handleSaveWorkingDirectory}
    savingWorkingDirectory={basicActions.savingWorkingDirectory}
    runtimeEnvExpanded={runtimeEnvExpanded}
    onRuntimeEnvExpandedChange={onRuntimeEnvExpandedChange}
  />
);

/** 3. AI Features: unified AI commit card + prompt enhancer card. */
export const AiFeaturesPanel = ({
  basicActions,
  addToast,
  focusedCard,
}: SettingsTabPanelProps) => {
  const { t } = useTranslation();

  return (
    <AiFeaturesSection
      commitAiConfig={basicActions.commitAiConfig}
      onCommitAiProviderChange={basicActions.handleCommitAiProviderChange}
      onCommitAiModelChange={basicActions.handleCommitAiModelChange}
      onCommitAiResetToDefault={basicActions.handleCommitAiResetToDefault}
      commitPrompt={basicActions.commitPrompt}
      projectCommitPrompt={basicActions.projectCommitPrompt}
      onCommitPromptChange={basicActions.setCommitPrompt}
      onProjectCommitPromptChange={basicActions.setProjectCommitPrompt}
      onSaveCommitPrompt={basicActions.handleSaveCommitPrompt}
      onSaveProjectCommitPrompt={basicActions.handleSaveProjectCommitPrompt}
      savingCommitPrompt={basicActions.savingCommitPrompt}
      savingProjectCommitPrompt={basicActions.savingProjectCommitPrompt}
      commitGenerationEnabled={basicActions.commitGenerationEnabled}
      onCommitGenerationEnabledChange={(enabled) => {
        basicActions.handleCommitGenerationEnabledChange(enabled);
        addToast(t('toast.restartRequired'), 'warning');
      }}
      promptEnhancerConfig={basicActions.promptEnhancerConfig}
      onPromptEnhancerProviderChange={basicActions.handlePromptEnhancerProviderChange}
      onPromptEnhancerModelChange={basicActions.handlePromptEnhancerModelChange}
      onPromptEnhancerResetToDefault={basicActions.handlePromptEnhancerResetToDefault}
      focusedCard={
        focusedCard === 'commit' || focusedCard === 'promptEnhancer'
          ? focusedCard
          : undefined
      }
    />
  );
};

/** 4. MCP: dedicated MCP settings surface. */
export const McpPanel = ({ currentProvider }: SettingsTabPanelProps) => (
  <PlaceholderSection type="mcp" currentProvider={currentProvider} />
);

/** 5. Library: unified Agents / Skills / Prompts segmented surface. */
export const LibraryPanel = ({
  activeLibraryTab,
  onLibraryTabChange,
  currentProvider,
  addToast,
  agentManagement,
}: SettingsTabPanelProps) => (
  <LibrarySection
    activeTab={activeLibraryTab}
    onTabChange={onLibraryTabChange}
    currentProvider={currentProvider}
    addToast={(message, type) => addToast(message, type)}
    agents={agentManagement.agents}
    agentsLoading={agentManagement.agentsLoading}
    onAddAgent={agentManagement.handleAddAgent}
    onEditAgent={agentManagement.handleEditAgent}
    onDeleteAgent={agentManagement.handleDeleteAgent}
    onExportAgents={agentManagement.handleExportAgents}
    onImportAgents={agentManagement.handleImportAgentsFile}
  />
);

/** 6. Usage dashboard. */
export const UsagePanel = () => <UsageSection />;
