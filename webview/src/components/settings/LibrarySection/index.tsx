import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentConfig } from '../../../types/agent';
import type { ToastMessage } from '../../Toast';
import AgentSection from '../AgentSection';
import PromptSection from '../PromptSection';
import { SkillsSettingsSection } from '../../skills/SkillsSettingsSection';
import { AppIcon, type AppIconName } from '../../common/AppIcon';
import styles from './style.module.less';

export type LibraryTab = 'agents' | 'skills' | 'prompts';

const LIBRARY_TABS: { key: LibraryTab; icon: AppIconName; labelKey: string }[] = [
  { key: 'agents', icon: 'Bot', labelKey: 'settings.library.tabAgents' },
  { key: 'skills', icon: 'BookOpen', labelKey: 'settings.library.tabSkills' },
  { key: 'prompts', icon: 'FileText', labelKey: 'settings.library.tabPrompts' },
];

export interface LibrarySectionProps {
  /** Controlled active sub-segment (used by the settings page route state). */
  activeTab?: LibraryTab;
  /** Uncontrolled initial sub-segment. */
  initialTab?: LibraryTab;
  onTabChange?: (tab: LibraryTab) => void;
  currentProvider?: string;
  addToast?: (message: string, type?: ToastMessage['type']) => void;
  agents?: AgentConfig[];
  agentsLoading?: boolean;
  onAddAgent?: () => void;
  onEditAgent?: (agent: AgentConfig) => void;
  onDeleteAgent?: (agent: AgentConfig) => void;
  onExportAgents?: () => void;
  onImportAgents?: () => void;
}

const LibrarySection = ({
  activeTab,
  initialTab = 'agents',
  onTabChange,
  currentProvider = 'qwen',
  addToast,
  agents = [],
  agentsLoading = false,
  onAddAgent = () => {},
  onEditAgent = () => {},
  onDeleteAgent = () => {},
  onExportAgents = () => {},
  onImportAgents = () => {},
}: LibrarySectionProps) => {
  const { t } = useTranslation();
  const [internalTab, setInternalTab] = useState<LibraryTab>(initialTab);
  const currentTab = activeTab ?? internalTab;

  const handleSelect = (tab: LibraryTab) => {
    if (activeTab === undefined) {
      setInternalTab(tab);
    }
    onTabChange?.(tab);
  };

  return (
    <div className={styles.librarySection}>
      <div className={styles.libraryHeader}>
        <h2 className={styles.libraryTitle}>{t('settings.nav.library')}</h2>
        <div
          className={styles.segmentedControl}
          role="tablist"
          aria-label={t('settings.nav.library')}
        >
          {LIBRARY_TABS.map((tab) => {
            const isActive = currentTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                id={`library-tab-${tab.key}`}
                aria-selected={isActive}
                aria-controls={`library-panel-${tab.key}`}
                className={`${styles.segmentBtn} ${isActive ? styles.active : ''}`}
                data-library-tab={tab.key}
                onClick={() => handleSelect(tab.key)}
              >
                <AppIcon name={tab.icon} size={15} />
                <span>{t(tab.labelKey)}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div
        className={styles.panelHost}
        role="tabpanel"
        id={`library-panel-${currentTab}`}
        aria-labelledby={`library-tab-${currentTab}`}
        data-library-panel={currentTab}
      >
        {currentTab === 'agents' && (
          <AgentSection
            agents={agents}
            loading={agentsLoading}
            onAdd={onAddAgent}
            onEdit={onEditAgent}
            onDelete={onDeleteAgent}
            onExport={onExportAgents}
            onImport={onImportAgents}
          />
        )}
        {currentTab === 'skills' && (
          <SkillsSettingsSection currentProvider={currentProvider} />
        )}
        {currentTab === 'prompts' && (
          <PromptSection
            currentProvider={currentProvider}
            onSuccess={(msg) => addToast?.(msg, 'success')}
          />
        )}
      </div>
    </div>
  );
};

export default LibrarySection;
