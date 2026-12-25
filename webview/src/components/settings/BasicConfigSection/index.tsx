import styles from './style.module.less';
import { useTranslation } from 'react-i18next';
import type { DiffThemeMode } from '../../../utils/diffTheme';
import type { AppearanceColorsV2, ThemeSlotColors } from '../../../utils/appearanceColors';
import type { UiFontConfig, CodeFontConfig } from '../hooks/useSettingsBasicActions';
import type { SettingsRouteFocus } from '../hooks/useSettingsPageState';
import AppearanceTab from './AppearanceTab';
import BehaviorTab from './BehaviorTab';
import { AppIcon } from '../../common/AppIcon';

interface BasicConfigSectionProps {
  theme: 'light' | 'dark' | 'system';
  onThemeChange: (theme: 'light' | 'dark' | 'system') => void;
  fontSizeLevel: number;
  onFontSizeLevelChange: (level: number) => void;
  nodePath: string;
  onNodePathChange: (path: string) => void;
  onSaveNodePath: () => void;
  savingNodePath: boolean;
  nodeVersion?: string | null;
  minNodeVersion?: number;
  workingDirectory?: string;
  onWorkingDirectoryChange?: (dir: string) => void;
  onSaveWorkingDirectory?: () => void;
  savingWorkingDirectory?: boolean;
  editorFontConfig?: {
    fontFamily: string;
    fontSize: number;
    lineSpacing: number;
  };
  uiFontConfig?: UiFontConfig;
  codeFontConfig?: CodeFontConfig;
  onUiFontSelectionChange?: (selection: string) => void;
  onSaveUiFontCustomPath?: (path: string) => void;
  onBrowseUiFontFile?: () => void;
  onCodeFontSelectionChange?: (selection: string) => void;
  onSaveCodeFontCustomPath?: (path: string) => void;
  onBrowseCodeFontFile?: () => void;
  // Streaming configuration
  streamingEnabled?: boolean;
  onStreamingEnabledChange?: (enabled: boolean) => void;
  // Auto open file configuration
  autoOpenFileEnabled?: boolean;
  onAutoOpenFileEnabledChange?: (enabled: boolean) => void;
  // Send shortcut configuration
  sendShortcut?: 'enter' | 'cmdEnter';
  onSendShortcutChange?: (shortcut: 'enter' | 'cmdEnter') => void;
  // R2-D5=A dual-slot appearance colors (preferred, owned by useSettingsThemeSync)
  resolvedTheme?: 'light' | 'dark';
  appearanceColors?: AppearanceColorsV2;
  onAppearanceColorChange?: (
    key: keyof ThemeSlotColors,
    color: string,
    theme: 'light' | 'dark',
  ) => void;
  onResetCurrentThemeColors?: (theme: 'light' | 'dark') => void;
  // Legacy single-slot color props kept for BasicTab compatibility
  chatBgColor?: string;
  onChatBgColorChange?: (color: string) => void;
  userMsgColor?: string;
  onUserMsgColorChange?: (color: string) => void;
  chatBarColor?: string;
  onChatBarColorChange?: (color: string) => void;
  // Diff theme configuration
  diffTheme?: DiffThemeMode;
  onDiffThemeChange?: (theme: DiffThemeMode) => void;
  // Diff expanded by default configuration
  diffExpandedByDefault?: boolean;
  onDiffExpandedByDefaultChange?: (enabled: boolean) => void;
  // AI commit generation configuration (kept for legacy BasicTab prop compatibility)
  commitGenerationEnabled?: boolean;
  onCommitGenerationEnabledChange?: (enabled: boolean) => void;
  // Status bar widget configuration
  statusBarWidgetEnabled?: boolean;
  onStatusBarWidgetEnabledChange?: (enabled: boolean) => void;
  // AI title generation configuration
  aiTitleGenerationEnabled?: boolean;
  onAiTitleGenerationEnabledChange?: (enabled: boolean) => void;
  // Managed auto-memory switch (方案 G)
  managedMemoryEnabled?: boolean;
  onManagedMemoryEnabledChange?: (enabled: boolean) => void;
  managedMemoryOverridden?: boolean;
  // New-session confirm dialog (positive semantics: true = shown)
  newSessionConfirmEnabled?: boolean;
  onNewSessionConfirmEnabledChange?: (enabled: boolean) => void;
  // Sound notification configuration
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
  // Task completion notification configuration
  taskCompletionNotificationEnabled?: boolean;
  onTaskCompletionNotificationEnabledChange?: (enabled: boolean) => void;
  // AskUserQuestion reminder notification configuration
  askUserQuestionNotificationEnabled?: boolean;
  onAskUserQuestionNotificationEnabledChange?: (enabled: boolean) => void;
  // Detailed output information configuration
  detailedOutputEnabled?: boolean;
  onDetailedOutputEnabledChange?: (enabled: boolean) => void;
  systemNotificationOnlyWhenUnfocused?: boolean;
  onSystemNotificationOnlyWhenUnfocusedChange?: (enabled: boolean) => void;
  askUserQuestionSoundNotificationEnabled?: boolean;
  onAskUserQuestionSoundNotificationEnabledChange?: (enabled: boolean) => void;
  // Permission dialog timeout configuration
  permissionDialogTimeoutSeconds?: number;
  onPermissionDialogTimeoutChange?: (seconds: number) => void;
  // Auto-collapse intermediate process steps
  autoCollapseProcessEnabled?: boolean;
  onAutoCollapseProcessEnabledChange?: (enabled: boolean) => void;
  // Deep-link focus highlight
  focusedCard?: SettingsRouteFocus;
}

const BasicConfigSection = (props: BasicConfigSectionProps) => {
  const { t } = useTranslation();

  return (
    <div className={styles.configSection}>
      <header className={styles.generalHeader}>
        <h2 className={styles.sectionTitle}>{t('settings.nav.general')}</h2>
        <p className={styles.sectionDesc}>{t('settings.basic.description')}</p>
      </header>

      <div className={styles.generalCards} data-focused-card={props.focusedCard ?? ''}>
        <section
          className={styles.settingsCard}
          data-card="appearance"
          data-focused={props.focusedCard === 'appearance' ? 'true' : 'false'}
          data-testid="settings-appearance-card"
        >
          <header className={styles.cardHeader}>
            <span className={styles.cardIcon} aria-hidden="true">
              <AppIcon name="Palette" size={18} />
            </span>
            <h3 className={styles.cardTitle}>{t('settings.general.appearanceCardTitle')}</h3>
          </header>
          <AppearanceTab
            theme={props.theme}
            onThemeChange={props.onThemeChange}
            fontSizeLevel={props.fontSizeLevel}
            onFontSizeLevelChange={props.onFontSizeLevelChange}
            editorFontConfig={props.editorFontConfig}
            uiFontConfig={props.uiFontConfig}
            codeFontConfig={props.codeFontConfig}
            onUiFontSelectionChange={props.onUiFontSelectionChange}
            onSaveUiFontCustomPath={props.onSaveUiFontCustomPath}
            onBrowseUiFontFile={props.onBrowseUiFontFile}
            onCodeFontSelectionChange={props.onCodeFontSelectionChange}
            onSaveCodeFontCustomPath={props.onSaveCodeFontCustomPath}
            onBrowseCodeFontFile={props.onBrowseCodeFontFile}
            resolvedTheme={props.resolvedTheme}
            appearanceColors={props.appearanceColors}
            onAppearanceColorChange={props.onAppearanceColorChange}
            onResetCurrentThemeColors={props.onResetCurrentThemeColors}
            chatBgColor={props.chatBgColor}
            onChatBgColorChange={props.onChatBgColorChange}
            userMsgColor={props.userMsgColor}
            onUserMsgColorChange={props.onUserMsgColorChange}
            chatBarColor={props.chatBarColor}
            onChatBarColorChange={props.onChatBarColorChange}
            diffTheme={props.diffTheme}
            onDiffThemeChange={props.onDiffThemeChange}
          />
        </section>

        <section
          className={styles.settingsCard}
          data-card="interaction"
          data-focused={props.focusedCard === 'interaction' ? 'true' : 'false'}
          data-testid="settings-interaction-card"
        >
          <header className={styles.cardHeader}>
            <span className={styles.cardIcon} aria-hidden="true">
              <AppIcon name="MessageSquare" size={18} />
            </span>
            <h3 className={styles.cardTitle}>{t('settings.general.interactionCardTitle')}</h3>
          </header>
          <BehaviorTab
            sendShortcut={props.sendShortcut}
            onSendShortcutChange={props.onSendShortcutChange}
            streamingEnabled={props.streamingEnabled}
            onStreamingEnabledChange={props.onStreamingEnabledChange}
            autoOpenFileEnabled={props.autoOpenFileEnabled}
            onAutoOpenFileEnabledChange={props.onAutoOpenFileEnabledChange}
            diffExpandedByDefault={props.diffExpandedByDefault}
            onDiffExpandedByDefaultChange={props.onDiffExpandedByDefaultChange}
            statusBarWidgetEnabled={props.statusBarWidgetEnabled}
            onStatusBarWidgetEnabledChange={props.onStatusBarWidgetEnabledChange}
            aiTitleGenerationEnabled={props.aiTitleGenerationEnabled}
            onAiTitleGenerationEnabledChange={props.onAiTitleGenerationEnabledChange}
            managedMemoryEnabled={props.managedMemoryEnabled}
            onManagedMemoryEnabledChange={props.onManagedMemoryEnabledChange}
            managedMemoryOverridden={props.managedMemoryOverridden}
            newSessionConfirmEnabled={props.newSessionConfirmEnabled}
            onNewSessionConfirmEnabledChange={props.onNewSessionConfirmEnabledChange}
            soundNotificationEnabled={props.soundNotificationEnabled}
            onSoundNotificationEnabledChange={props.onSoundNotificationEnabledChange}
            soundOnlyWhenUnfocused={props.soundOnlyWhenUnfocused}
            onSoundOnlyWhenUnfocusedChange={props.onSoundOnlyWhenUnfocusedChange}
            selectedSound={props.selectedSound}
            onSelectedSoundChange={props.onSelectedSoundChange}
            customSoundPath={props.customSoundPath}
            onCustomSoundPathChange={props.onCustomSoundPathChange}
            onSaveCustomSoundPath={props.onSaveCustomSoundPath}
            onTestSound={props.onTestSound}
            onBrowseSound={props.onBrowseSound}
            taskCompletionNotificationEnabled={props.taskCompletionNotificationEnabled}
            onTaskCompletionNotificationEnabledChange={props.onTaskCompletionNotificationEnabledChange}
            askUserQuestionNotificationEnabled={props.askUserQuestionNotificationEnabled}
            onAskUserQuestionNotificationEnabledChange={props.onAskUserQuestionNotificationEnabledChange}
            detailedOutputEnabled={props.detailedOutputEnabled}
            onDetailedOutputEnabledChange={props.onDetailedOutputEnabledChange}
            systemNotificationOnlyWhenUnfocused={props.systemNotificationOnlyWhenUnfocused}
            onSystemNotificationOnlyWhenUnfocusedChange={props.onSystemNotificationOnlyWhenUnfocusedChange}
            askUserQuestionSoundNotificationEnabled={props.askUserQuestionSoundNotificationEnabled}
            onAskUserQuestionSoundNotificationEnabledChange={props.onAskUserQuestionSoundNotificationEnabledChange}
            permissionDialogTimeoutSeconds={props.permissionDialogTimeoutSeconds}
            onPermissionDialogTimeoutChange={props.onPermissionDialogTimeoutChange}
            autoCollapseProcessEnabled={props.autoCollapseProcessEnabled}
            onAutoCollapseProcessEnabledChange={props.onAutoCollapseProcessEnabledChange}
          />
        </section>
      </div>
    </div>
  );
};

export default BasicConfigSection;
