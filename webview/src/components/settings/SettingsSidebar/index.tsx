import { useTranslation } from 'react-i18next';
import { AppIcon, type AppIconName } from '../../common/AppIcon';
import styles from './style.module.less';

export type PrimarySettingsTab =
  | 'general'
  | 'modelsRuntime'
  | 'aiFeatures'
  | 'mcp'
  | 'library'
  | 'usage';

/**
 * Legacy tab literals kept for 100% external deep-link / type compatibility.
 * `mcp` and `usage` already exist on PrimarySettingsTab; the resolver maps the
 * rest onto the 6-column architecture + sub-segment / expanded state.
 */
export type LegacySettingsTab =
  | 'basic'
  | 'providers'
  | 'dependencies'
  | 'promptEnhancer'
  | 'commit'
  | 'skills'
  | 'agents'
  | 'prompts'
  | 'other';

export type SettingsTab = PrimarySettingsTab | LegacySettingsTab;

interface SidebarItem {
  key: PrimarySettingsTab;
  icon: AppIconName;
  labelKey: string;
}

const sidebarItems: SidebarItem[] = [
  { key: 'general', icon: 'SlidersHorizontal', labelKey: 'settings.nav.general' },
  { key: 'modelsRuntime', icon: 'Cpu', labelKey: 'settings.nav.modelsRuntime' },
  { key: 'aiFeatures', icon: 'Sparkles', labelKey: 'settings.nav.aiFeatures' },
  { key: 'mcp', icon: 'Plug', labelKey: 'settings.nav.mcp' },
  { key: 'library', icon: 'Blocks', labelKey: 'settings.nav.library' },
  { key: 'usage', icon: 'BarChart3', labelKey: 'settings.nav.usage' },
];

interface SettingsSidebarProps {
  currentTab: PrimarySettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  isCollapsed: boolean;
  disabledTabs?: SettingsTab[];
  onDisabledTabClick?: (tab: SettingsTab) => void;
}

const SettingsSidebar = ({
  currentTab,
  onTabChange,
  isCollapsed,
  disabledTabs = [],
  onDisabledTabClick,
}: SettingsSidebarProps) => {
  const { t } = useTranslation();

  return (
    <aside
      className={`${styles.sidebar} ${isCollapsed ? styles.collapsed : ''}`}
      data-collapsed={isCollapsed ? 'true' : 'false'}
    >
      <nav className={styles.sidebarItems} aria-label={t('settings.title')}>
        {sidebarItems.map((item) => {
          const label = t(item.labelKey);
          const isDisabled = disabledTabs.includes(item.key);
          const isActive = currentTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              className={`${styles.sidebarItem} ${isActive ? styles.active : ''} ${isDisabled ? styles.disabled : ''}`}
              onClick={() => {
                if (isDisabled) {
                  onDisabledTabClick?.(item.key);
                  return;
                }
                onTabChange(item.key);
              }}
              title={label}
              aria-label={label}
              aria-current={isActive ? 'page' : undefined}
              aria-disabled={isDisabled || undefined}
              data-tab={item.key}
            >
              <span className={styles.sidebarItemIcon} aria-hidden="true">
                <AppIcon name={item.icon} size={18} />
              </span>
              <span className={styles.sidebarItemText}>{label}</span>
            </button>
          );
        })}
      </nav>
    </aside>
  );
};

export default SettingsSidebar;
