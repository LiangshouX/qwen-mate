import { useTranslation } from 'react-i18next';
import styles from './style.module.less';
import type { DiffThemeMode } from '../../../utils/diffTheme';
import type { UiFontConfig, CodeFontConfig } from '../hooks/useSettingsBasicActions';
import {
  PRECISION_STUDIO_BG_PRESETS,
  PRECISION_STUDIO_BUBBLE_PRESETS,
  type AppearanceColorsV2,
  type ThemeSlotColors,
} from '../../../utils/appearanceColors';
import { AppIcon } from '../../common/AppIcon';
import ThemeSection from './ThemeSection';
import LanguageSection from './LanguageSection';
import FontSizeSection from './FontSizeSection';
import UiFontSection from './UiFontSection';
import CodeFontSection from './CodeFontSection';
import DiffThemeSection from './DiffThemeSection';
import ColorSettingSection from './ColorSettingSection';

interface ColorPreset {
  color: string;
  label: string;
}

// Shared chat header and status bar color presets (active-theme palette).
// The first entry `''` is the native Precision Studio default (no inline override).
const CHAT_BAR_DARK_PRESETS: ColorPreset[] = [
  { color: '', label: '' },
  { color: '#1e3a5f', label: 'Midnight Blue' },
  { color: '#263f36', label: 'Forest' },
  { color: '#3b3151', label: 'Purple' },
  { color: '#4a3428', label: 'Coffee' },
  { color: '#3f2b36', label: 'Rose' },
  { color: '#243b4a', label: 'Teal' },
  { color: '#3b3b3b', label: 'Graphite' },
];

const CHAT_BAR_LIGHT_PRESETS: ColorPreset[] = [
  { color: '', label: '' },
  { color: '#e5f0fb', label: 'Sky' },
  { color: '#e5f2e9', label: 'Mint' },
  { color: '#eee8f7', label: 'Lavender' },
  { color: '#f6ebe3', label: 'Warm' },
  { color: '#f7e8ee', label: 'Rose' },
  { color: '#e4f1f3', label: 'Teal' },
  { color: '#e8e8e8', label: 'Graphite' },
];

// Preview-only fallbacks for the color inputs when a slot is '' (native tokens win).
const DEFAULT_DARK_BG = '#1e1e1e';
const DEFAULT_LIGHT_BG = '#ffffff';
const DEFAULT_DARK_CHAT_BAR = '#252526';
const DEFAULT_LIGHT_CHAT_BAR = '#f3f3f3';
const DEFAULT_DARK_USER_MSG = '#2b3445';
const DEFAULT_LIGHT_USER_MSG = '#dce8fb';

export interface AppearanceTabProps {
  theme: 'light' | 'dark' | 'system';
  onThemeChange: (theme: 'light' | 'dark' | 'system') => void;
  fontSizeLevel: number;
  onFontSizeLevelChange: (level: number) => void;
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
  /** R2-D5=A dual-slot theme state (preferred; owned by useSettingsThemeSync). */
  resolvedTheme?: 'light' | 'dark';
  appearanceColors?: AppearanceColorsV2;
  onAppearanceColorChange?: (
    key: keyof ThemeSlotColors,
    color: string,
    theme: 'light' | 'dark',
  ) => void;
  onResetCurrentThemeColors?: (theme: 'light' | 'dark') => void;
  /** Legacy single-slot props kept for BasicTab compatibility. */
  chatBgColor?: string;
  onChatBgColorChange?: (color: string) => void;
  userMsgColor?: string;
  onUserMsgColorChange?: (color: string) => void;
  chatBarColor?: string;
  onChatBarColorChange?: (color: string) => void;
  diffTheme?: DiffThemeMode;
  onDiffThemeChange?: (theme: DiffThemeMode) => void;
}

const AppearanceTab = ({
  theme,
  onThemeChange,
  fontSizeLevel,
  onFontSizeLevelChange,
  editorFontConfig,
  uiFontConfig,
  codeFontConfig,
  onUiFontSelectionChange = () => {},
  onSaveUiFontCustomPath = () => {},
  onBrowseUiFontFile = () => {},
  onCodeFontSelectionChange = () => {},
  onSaveCodeFontCustomPath = () => {},
  onBrowseCodeFontFile = () => {},
  resolvedTheme: resolvedThemeProp,
  appearanceColors,
  onAppearanceColorChange,
  onResetCurrentThemeColors,
  chatBgColor = '',
  onChatBgColorChange = () => {},
  userMsgColor = '',
  onUserMsgColorChange = () => {},
  chatBarColor = '',
  onChatBarColorChange = () => {},
  diffTheme = 'follow',
  onDiffThemeChange = () => {},
}: AppearanceTabProps) => {
  const { t } = useTranslation();

  const resolvedTheme: 'light' | 'dark' =
    resolvedThemeProp ??
    (theme !== 'system'
      ? theme
      : ((typeof document !== 'undefined'
          ? (document.documentElement.getAttribute('data-theme') as 'light' | 'dark' | null)
          : null) || 'dark'));

  const defaultPresetLabel = t('settings.appearance.presetDefault');
  const buildPresets = (colors: string[], labels?: Record<string, string>): ColorPreset[] =>
    colors.map((color) => ({
      color,
      label:
        color === ''
          ? defaultPresetLabel
          : labels?.[color] ?? color,
    }));

  const chatBarPresets = (CHAT_BAR_DARK_PRESETS.map((preset) => ({
    color: preset.color,
    label: preset.color === '' ? defaultPresetLabel : preset.label,
  })));
  const chatBarPresetsLight = (CHAT_BAR_LIGHT_PRESETS.map((preset) => ({
    color: preset.color,
    label: preset.color === '' ? defaultPresetLabel : preset.label,
  })));

  // Dark themes edit colors.dark and light themes edit colors.light — each
  // slot is fully independent so a dark bubble can never leak into Light.
  const activeSlot: ThemeSlotColors = appearanceColors
    ? appearanceColors[resolvedTheme]
    : {
        chatBg: chatBgColor,
        chatBar: chatBarColor,
        userBubble: userMsgColor,
      };

  const handleSlotColorChange = (key: keyof ThemeSlotColors, color: string) => {
    if (onAppearanceColorChange) {
      onAppearanceColorChange(key, color, resolvedTheme);
      return;
    }
    if (key === 'chatBg') onChatBgColorChange(color);
    else if (key === 'chatBar') onChatBarColorChange(color);
    else onUserMsgColorChange(color);
  };

  const handleResetCurrentTheme = () => {
    if (onResetCurrentThemeColors) {
      onResetCurrentThemeColors(resolvedTheme);
      return;
    }
    onChatBgColorChange('');
    onChatBarColorChange('');
    onUserMsgColorChange('');
  };

  return (
    <div className={styles.tabContent}>
      {/* Theme switcher */}
      <ThemeSection theme={theme} onThemeChange={onThemeChange} />

      {/* Language switcher */}
      <LanguageSection />

      {/* Font size selector */}
      <FontSizeSection fontSizeLevel={fontSizeLevel} onFontSizeLevelChange={onFontSizeLevelChange} />

      {/* UI font selector */}
      <UiFontSection
        uiFontConfig={uiFontConfig}
        editorFontConfig={editorFontConfig}
        onUiFontSelectionChange={onUiFontSelectionChange}
        onSaveUiFontCustomPath={onSaveUiFontCustomPath}
        onBrowseUiFontFile={onBrowseUiFontFile}
      />

      {/* Code font selector */}
      <CodeFontSection
        codeFontConfig={codeFontConfig}
        editorFontConfig={editorFontConfig}
        onCodeFontSelectionChange={onCodeFontSelectionChange}
        onSaveCodeFontCustomPath={onSaveCodeFontCustomPath}
        onBrowseCodeFontFile={onBrowseCodeFontFile}
      />

      {/* Diff theme */}
      <DiffThemeSection diffTheme={diffTheme} onDiffThemeChange={onDiffThemeChange} />

      {/* R2-D5=A active theme slot banner: dark edits colors.dark, light edits colors.light */}
      <div className="appearance-slot-hint" data-testid="appearance-theme-slot-hint">
        <AppIcon name="Palette" size={14} />
        <span>
          {t('settings.appearance.currentThemeSlotHint', {
            theme: t(`settings.basic.theme.${resolvedTheme}`),
          })}
        </span>
      </div>

      {/* Chat background color (active theme slot) */}
      <ColorSettingSection
        icon="Palette"
        i18nPrefix="settings.basic.chatBgColor"
        resolvedTheme={resolvedTheme}
        darkPresets={buildPresets(PRECISION_STUDIO_BG_PRESETS.dark)}
        lightPresets={buildPresets(PRECISION_STUDIO_BG_PRESETS.light)}
        darkDefault={DEFAULT_DARK_BG}
        lightDefault={DEFAULT_LIGHT_BG}
        color={activeSlot.chatBg}
        onColorChange={(color) => handleSlotColorChange('chatBg', color)}
      />

      {/* Shared chat header and status bar color (active theme slot) */}
      <ColorSettingSection
        icon="Monitor"
        i18nPrefix="settings.basic.chatBarColor"
        resolvedTheme={resolvedTheme}
        darkPresets={chatBarPresets}
        lightPresets={chatBarPresetsLight}
        darkDefault={DEFAULT_DARK_CHAT_BAR}
        lightDefault={DEFAULT_LIGHT_CHAT_BAR}
        color={activeSlot.chatBar}
        onColorChange={(color) => handleSlotColorChange('chatBar', color)}
      />

      {/* User message bubble color (active theme slot + WCAG adaptive contrast) */}
      <ColorSettingSection
        icon="MessageSquare"
        i18nPrefix="settings.basic.userMsgColor"
        resolvedTheme={resolvedTheme}
        darkPresets={buildPresets(PRECISION_STUDIO_BUBBLE_PRESETS.dark)}
        lightPresets={buildPresets(PRECISION_STUDIO_BUBBLE_PRESETS.light)}
        darkDefault={DEFAULT_DARK_USER_MSG}
        lightDefault={DEFAULT_LIGHT_USER_MSG}
        color={activeSlot.userBubble}
        onColorChange={(color) => handleSlotColorChange('userBubble', color)}
      />

      {/* One-click reset for the current theme slot only */}
      <div className="appearance-reset-row">
        <button
          type="button"
          className="appearance-reset-btn"
          data-testid="appearance-reset-current-theme"
          onClick={handleResetCurrentTheme}
        >
          <AppIcon name="RotateCcw" size={14} />
          <span>{t('settings.appearance.resetCurrentThemeColors')}</span>
        </button>
      </div>
    </div>
  );
};

export default AppearanceTab;
