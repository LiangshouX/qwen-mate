import styles from './style.module.less';
import { useTranslation } from 'react-i18next';
import { AppIcon } from '../../common/AppIcon';
import { DEFAULT_PERMISSION_DIALOG_TIMEOUT_SECONDS } from '../../../utils/permissionDialogTimeout';
import { PermissionDialogTimeoutSetting } from './PermissionDialogTimeoutSetting';
import { ToggleSettingSection } from './ToggleSettingSection';
import { SendShortcutSection } from './SendShortcutSection';
import { NotificationSettingsGroup } from './NotificationSettingsGroup';
import OtherSettingsSection from '../OtherSettingsSection';

export interface BehaviorTabProps {
  sendShortcut?: 'enter' | 'cmdEnter';
  onSendShortcutChange?: (shortcut: 'enter' | 'cmdEnter') => void;
  streamingEnabled?: boolean;
  onStreamingEnabledChange?: (enabled: boolean) => void;
  autoOpenFileEnabled?: boolean;
  onAutoOpenFileEnabledChange?: (enabled: boolean) => void;
  diffExpandedByDefault?: boolean;
  onDiffExpandedByDefaultChange?: (enabled: boolean) => void;
  statusBarWidgetEnabled?: boolean;
  onStatusBarWidgetEnabledChange?: (enabled: boolean) => void;
  aiTitleGenerationEnabled?: boolean;
  onAiTitleGenerationEnabledChange?: (enabled: boolean) => void;
  /**
   * Managed auto-memory (方案 G): off by default because headless turns block
   * on memory tasks, which leaves the GUI waiting long after output stops.
   */
  managedMemoryEnabled?: boolean;
  onManagedMemoryEnabledChange?: (enabled: boolean) => void;
  /** CLI config (user/workspace/system) pins memory keys → the switch is only a default. */
  managedMemoryOverridden?: boolean;
  /**
   * Whether the "create new session with existing messages" confirm dialog is
   * enabled (i.e. shown). Positive semantics: `true` = dialog shows, `false` =
   * silently create the new session. Default `true` to preserve safer behaviour
   * for upgrading users.
   */
  newSessionConfirmEnabled?: boolean;
  onNewSessionConfirmEnabledChange?: (enabled: boolean) => void;
  soundNotificationEnabled?: boolean;
  onSoundNotificationEnabledChange?: (enabled: boolean) => void;
  soundOnlyWhenUnfocused?: boolean;
  onSoundOnlyWhenUnfocusedChange?: (enabled: boolean) => void;
  selectedSound?: string;
  onSelectedSoundChange?: (soundId: string) => void;
  customSoundPath?: string;
  onCustomSoundPathChange?: (path: string) => void;
  onSaveCustomSoundPath?: () => void;
  onTestSound?: () => void;
  onBrowseSound?: () => void;
  taskCompletionNotificationEnabled?: boolean;
  onTaskCompletionNotificationEnabledChange?: (enabled: boolean) => void;
  askUserQuestionNotificationEnabled?: boolean;
  onAskUserQuestionNotificationEnabledChange?: (enabled: boolean) => void;
  detailedOutputEnabled?: boolean;
  onDetailedOutputEnabledChange?: (enabled: boolean) => void;
  systemNotificationOnlyWhenUnfocused?: boolean;
  onSystemNotificationOnlyWhenUnfocusedChange?: (enabled: boolean) => void;
  askUserQuestionSoundNotificationEnabled?: boolean;
  onAskUserQuestionSoundNotificationEnabledChange?: (enabled: boolean) => void;
  permissionDialogTimeoutSeconds?: number;
  onPermissionDialogTimeoutChange?: (seconds: number) => void;
  /** Auto-collapse intermediate process steps (bound to UIStateContext.autoCollapseProcessEnabled). */
  autoCollapseProcessEnabled?: boolean;
  onAutoCollapseProcessEnabledChange?: (enabled: boolean) => void;
}

const BehaviorTab = ({
  sendShortcut = 'enter',
  onSendShortcutChange = () => {},
  streamingEnabled = true,
  onStreamingEnabledChange = () => {},
  autoOpenFileEnabled = true,
  onAutoOpenFileEnabledChange = () => {},
  diffExpandedByDefault = false,
  onDiffExpandedByDefaultChange = () => {},
  statusBarWidgetEnabled = true,
  onStatusBarWidgetEnabledChange = () => {},
  aiTitleGenerationEnabled = true,
  onAiTitleGenerationEnabledChange = () => {},
  managedMemoryEnabled = false,
  onManagedMemoryEnabledChange = () => {},
  managedMemoryOverridden = false,
  newSessionConfirmEnabled = true,
  onNewSessionConfirmEnabledChange = () => {},
  soundNotificationEnabled = false,
  onSoundNotificationEnabledChange = () => {},
  soundOnlyWhenUnfocused = false,
  onSoundOnlyWhenUnfocusedChange = () => {},
  selectedSound = 'default',
  onSelectedSoundChange = () => {},
  customSoundPath = '',
  onCustomSoundPathChange = () => {},
  onSaveCustomSoundPath = () => {},
  onTestSound = () => {},
  onBrowseSound = () => {},
  taskCompletionNotificationEnabled = false,
  onTaskCompletionNotificationEnabledChange = () => {},
  askUserQuestionNotificationEnabled = false,
  onAskUserQuestionNotificationEnabledChange = () => {},
  detailedOutputEnabled = false,
  onDetailedOutputEnabledChange = () => {},
  systemNotificationOnlyWhenUnfocused = false,
  onSystemNotificationOnlyWhenUnfocusedChange = () => {},
  askUserQuestionSoundNotificationEnabled = false,
  onAskUserQuestionSoundNotificationEnabledChange = () => {},
  permissionDialogTimeoutSeconds = DEFAULT_PERMISSION_DIALOG_TIMEOUT_SECONDS,
  onPermissionDialogTimeoutChange = () => {},
  autoCollapseProcessEnabled = true,
  onAutoCollapseProcessEnabledChange = () => {},
}: BehaviorTabProps) => {
  const { t } = useTranslation();

  return (
    <div className={styles.tabContent}>
      {/* Auto-collapse intermediate process steps (UIStateContext-backed) */}
      <div className={styles.streamingSection} data-testid="auto-collapse-process-setting">
        <div className={styles.fieldHeader}>
          <AppIcon name="FoldVertical" size={16} />
          <span className={styles.fieldLabel}>{t('settings.general.autoCollapseProcessLabel')}</span>
        </div>
        <label className={styles.toggleWrapper}>
          <input
            type="checkbox"
            className={styles.toggleInput}
            checked={autoCollapseProcessEnabled}
            onChange={(e) => onAutoCollapseProcessEnabledChange(e.target.checked)}
            aria-label={t('settings.general.autoCollapseProcessLabel')}
          />
          <span className={styles.toggleSlider} />
          <span className={styles.toggleLabel}>
            {autoCollapseProcessEnabled
              ? t('settings.basic.streaming.enabled')
              : t('settings.basic.streaming.disabled')}
          </span>
        </label>
        <small className={styles.formHint}>
          <AppIcon name="Info" size={13} style={{ marginTop: 2, flexShrink: 0 }} />
          <span>{t('settings.general.autoCollapseProcessDesc')}</span>
        </small>
      </div>

      {/* Send shortcut configuration */}
      <SendShortcutSection
        sendShortcut={sendShortcut}
        onSendShortcutChange={onSendShortcutChange}
      />

      <PermissionDialogTimeoutSetting
        permissionDialogTimeoutSeconds={permissionDialogTimeoutSeconds}
        onPermissionDialogTimeoutChange={onPermissionDialogTimeoutChange}
      />

      {/* Streaming configuration */}
      <ToggleSettingSection
        icon="RefreshCw"
        label={t('settings.basic.streaming.label')}
        checked={streamingEnabled}
        onChange={onStreamingEnabledChange}
        enabledLabel={t('settings.basic.streaming.enabled')}
        disabledLabel={t('settings.basic.streaming.disabled')}
        hint={t('settings.basic.streaming.hint')}
      />

      {/* Managed auto-memory configuration (方案 G) */}
      <ToggleSettingSection
        icon="Database"
        label={t('settings.basic.managedMemory.label')}
        checked={managedMemoryEnabled}
        onChange={onManagedMemoryEnabledChange}
        enabledLabel={t('settings.basic.managedMemory.enabled')}
        disabledLabel={t('settings.basic.managedMemory.disabled')}
        hint={managedMemoryOverridden
          ? t('settings.basic.managedMemory.hintOverridden')
          : t('settings.basic.managedMemory.hint')}
      />

      {/* Auto open file configuration */}
      <ToggleSettingSection
        icon="File"
        label={t('settings.basic.autoOpenFile.label')}
        checked={autoOpenFileEnabled}
        onChange={onAutoOpenFileEnabledChange}
        enabledLabel={t('settings.basic.autoOpenFile.enabled')}
        disabledLabel={t('settings.basic.autoOpenFile.disabled')}
        hint={t('settings.basic.autoOpenFile.hint')}
      />

      {/* Diff expanded by default configuration */}
      <ToggleSettingSection
        icon="FilePenLine"
        label={t('settings.basic.diffExpanded.label')}
        checked={diffExpandedByDefault}
        onChange={onDiffExpandedByDefaultChange}
        enabledLabel={t('settings.basic.diffExpanded.enabled')}
        disabledLabel={t('settings.basic.diffExpanded.disabled')}
        hint={t('settings.basic.diffExpanded.hint')}
      />

      {/* Status bar widget toggle */}
      <ToggleSettingSection
        icon="Monitor"
        label={t('settings.basic.statusBarWidget.label')}
        checked={statusBarWidgetEnabled}
        onChange={onStatusBarWidgetEnabledChange}
        enabledLabel={t('settings.basic.statusBarWidget.enabled')}
        disabledLabel={t('settings.basic.statusBarWidget.disabled')}
        hint={t('settings.basic.statusBarWidget.hint')}
      />

      {/* AI session title generation toggle */}
      <ToggleSettingSection
        icon="Sparkles"
        label={t('settings.other.aiTitleGeneration.label')}
        checked={aiTitleGenerationEnabled}
        onChange={onAiTitleGenerationEnabledChange}
        enabledLabel={t('settings.other.aiTitleGeneration.enabled')}
        disabledLabel={t('settings.other.aiTitleGeneration.disabled')}
        hint={t('settings.other.aiTitleGeneration.hint')}
      />

      {/* New-session confirm dialog toggle.
          Positive semantics throughout (no inversions in JSX) — the storage
          layer in utils/skipNewSessionConfirm.ts owns the negation. */}
      <ToggleSettingSection
        icon="MessageSquare"
        label={t('settings.basic.newSessionConfirm.label')}
        checked={newSessionConfirmEnabled}
        onChange={onNewSessionConfirmEnabledChange}
        enabledLabel={t('settings.basic.newSessionConfirm.enabled')}
        disabledLabel={t('settings.basic.newSessionConfirm.disabled')}
        hint={t('settings.basic.newSessionConfirm.hint')}
      />

      {/* Detailed output information toggle */}
      <ToggleSettingSection
        icon="Terminal"
        label={t('settings.basic.detailedOutput.label')}
        checked={detailedOutputEnabled}
        onChange={onDetailedOutputEnabledChange}
        enabledLabel={t('settings.basic.detailedOutput.enabled')}
        disabledLabel={t('settings.basic.detailedOutput.disabled')}
        hint={t('settings.basic.detailedOutput.hint')}
      />

      {/* ===== Message notification settings (grouped) ===== */}
      <NotificationSettingsGroup
        soundNotificationEnabled={soundNotificationEnabled}
        onSoundNotificationEnabledChange={onSoundNotificationEnabledChange}
        soundOnlyWhenUnfocused={soundOnlyWhenUnfocused}
        onSoundOnlyWhenUnfocusedChange={onSoundOnlyWhenUnfocusedChange}
        selectedSound={selectedSound}
        onSelectedSoundChange={onSelectedSoundChange}
        customSoundPath={customSoundPath}
        onCustomSoundPathChange={onCustomSoundPathChange}
        onSaveCustomSoundPath={onSaveCustomSoundPath}
        onTestSound={onTestSound}
        onBrowseSound={onBrowseSound}
        taskCompletionNotificationEnabled={taskCompletionNotificationEnabled}
        onTaskCompletionNotificationEnabledChange={onTaskCompletionNotificationEnabledChange}
        askUserQuestionNotificationEnabled={askUserQuestionNotificationEnabled}
        onAskUserQuestionNotificationEnabledChange={onAskUserQuestionNotificationEnabledChange}
        systemNotificationOnlyWhenUnfocused={systemNotificationOnlyWhenUnfocused}
        onSystemNotificationOnlyWhenUnfocusedChange={onSystemNotificationOnlyWhenUnfocusedChange}
        askUserQuestionSoundNotificationEnabled={askUserQuestionSoundNotificationEnabled}
        onAskUserQuestionSoundNotificationEnabledChange={onAskUserQuestionSoundNotificationEnabledChange}
      />

      {/* ===== Smart follow-up suggestions (ghost text) + clear local input history (R2-D6=A) ===== */}
      <div className={styles.historyCompletionEmbed} data-testid="followup-suggestion-embed">
        <OtherSettingsSection />
      </div>
    </div>
  );
};

export default BehaviorTab;
