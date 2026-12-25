import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ProviderManageSection from '../ProviderManageSection';
import CliSection from '../CliSection';
import DependencySection from '../DependencySection';
import EnvironmentTab from '../BasicConfigSection/EnvironmentTab';
import { CollapsibleRegion } from '../../common/CollapsibleRegion';
import { AppIcon } from '../../common/AppIcon';
import styles from './style.module.less';

export type ProviderManageTab = 'qwen' | 'cli';

interface ProviderTabSectionProps {
  currentProvider: string;
  /** Deep-linked sub-tab (e.g. from the provider dropdown's CLI entry); expands the runtime panel for CLI */
  initialSubTab?: ProviderManageTab;
  // Shared
  addToast: (message: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
  // Runtime environment (node path / working directory)
  nodePath?: string;
  onNodePathChange?: (path: string) => void;
  onSaveNodePath?: () => void;
  savingNodePath?: boolean;
  nodeVersion?: string | null;
  minNodeVersion?: number;
  workingDirectory?: string;
  onWorkingDirectoryChange?: (dir: string) => void;
  onSaveWorkingDirectory?: () => void;
  savingWorkingDirectory?: boolean;
  // Runtime health bar expanded state (owned by the settings route state)
  runtimeEnvExpanded?: boolean;
  onRuntimeEnvExpandedChange?: (expanded: boolean) => void;
}

const parseMajorVersion = (version: string | null | undefined): number => {
  if (!version) return 0;
  const versionStr = version.startsWith('v') ? version.substring(1) : version;
  const dotIndex = versionStr.indexOf('.');
  if (dotIndex > 0) {
    return parseInt(versionStr.substring(0, dotIndex), 10) || 0;
  }
  return parseInt(versionStr, 10) || 0;
};

const ProviderTabSection = ({
  initialSubTab,
  addToast,
  nodePath = '',
  onNodePathChange = () => {},
  onSaveNodePath = () => {},
  savingNodePath = false,
  nodeVersion = null,
  minNodeVersion = 18,
  workingDirectory = '',
  onWorkingDirectoryChange = () => {},
  onSaveWorkingDirectory = () => {},
  savingWorkingDirectory = false,
  runtimeEnvExpanded,
  onRuntimeEnvExpandedChange,
}: ProviderTabSectionProps) => {
  const { t } = useTranslation();
  const [internalExpanded, setInternalExpanded] = useState(initialSubTab === 'cli');
  const isControlled = runtimeEnvExpanded !== undefined;
  const isExpanded = isControlled ? runtimeEnvExpanded : internalExpanded;

  const updateExpanded = (next: boolean) => {
    if (isControlled) {
      onRuntimeEnvExpandedChange?.(next);
    } else {
      setInternalExpanded(next);
    }
  };

  // Legacy deep links with provider sub-tab "cli" always reveal the CLI panel.
  useEffect(() => {
    if (initialSubTab !== 'cli' || isExpanded) return;
    if (isControlled) {
      onRuntimeEnvExpandedChange?.(true);
    } else {
      setInternalExpanded(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSubTab]);

  const majorVersion = parseMajorVersion(nodeVersion);
  const isVersionTooLow = Boolean(nodeVersion && majorVersion > 0 && majorVersion < minNodeVersion);
  const nodeVersionLabel = nodeVersion || '-';
  const workingDirSummary = workingDirectory
    ? workingDirectory.split(/[\\/]/).filter(Boolean).pop() || workingDirectory
    : '';

  return (
    <div className={styles.providerTabSection}>
      {/* Runtime & dependencies health bar */}
      <section
        className={styles.runtimeHealthBar}
        data-testid="runtime-health-bar"
        data-expanded={isExpanded ? 'true' : 'false'}
      >
        <button
          type="button"
          className={styles.healthSummary}
          data-testid="runtime-health-toggle"
          aria-expanded={isExpanded}
          aria-controls="runtime-health-details"
          onClick={() => updateExpanded(!isExpanded)}
        >
          <span className={styles.healthIcon} aria-hidden="true">
            <AppIcon name="Cpu" size={16} />
          </span>
          <span className={styles.healthTitle}>{t('settings.modelsRuntime.healthBarTitle')}</span>
          <span className={styles.healthBadges}>
            <span
              className={`${styles.statusBadge} ${isVersionTooLow ? styles.statusBadgeWarn : styles.statusBadgeOk}`}
              data-testid="runtime-node-status"
            >
              Node {nodeVersionLabel}
            </span>
            <span className={styles.statusBadge} data-testid="runtime-sdk-status">
              {t('settings.dependency.title')}
            </span>
            {workingDirSummary && (
              <span
                className={styles.healthDir}
                title={workingDirectory || undefined}
                data-testid="runtime-working-dir"
              >
                <AppIcon name="Folder" size={11} />
                <span className={styles.healthDirName}>{workingDirSummary}</span>
              </span>
            )}
          </span>
          <span
            className={`${styles.healthTogglePill} ${
              isExpanded ? styles.healthTogglePillActive : ''
            }`}
            data-testid="runtime-health-pill"
          >
            <AppIcon name="SlidersHorizontal" size={13} />
            <span className={styles.healthToggleText}>
              {isExpanded
                ? t('settings.modelsRuntime.collapseEnv')
                : t('settings.modelsRuntime.expandEnv')}
            </span>
            <span className={styles.healthChevron} aria-hidden="true">
              <AppIcon name={isExpanded ? 'ChevronUp' : 'ChevronDown'} size={14} />
            </span>
          </span>
        </button>

        <CollapsibleRegion
          expanded={isExpanded}
          id="runtime-health-details"
          className={styles.runtimeCollapsible}
        >
          <div className={styles.runtimeDetails} data-testid="runtime-health-details-content">
            <section className={styles.runtimeSubsection}>
              <h4 className={styles.runtimeSubsectionTitle}>
                {t('settings.basic.tabs.environment')}
              </h4>
              <EnvironmentTab
                nodePath={nodePath}
                onNodePathChange={onNodePathChange}
                onSaveNodePath={onSaveNodePath}
                savingNodePath={savingNodePath}
                nodeVersion={nodeVersion}
                minNodeVersion={minNodeVersion}
                workingDirectory={workingDirectory}
                onWorkingDirectoryChange={onWorkingDirectoryChange}
                onSaveWorkingDirectory={onSaveWorkingDirectory}
                savingWorkingDirectory={savingWorkingDirectory}
              />
            </section>

            <section className={styles.runtimeSubsection}>
              <h4 className={styles.runtimeSubsectionTitle}>
                {t('settings.providerTab.cli')}
              </h4>
              <CliSection addToast={addToast} />
            </section>

            <section className={styles.runtimeSubsection}>
              <DependencySection addToast={addToast} isActive={isExpanded} />
            </section>
          </div>
        </CollapsibleRegion>
      </section>

      {/* Primary provider management surface (owns its compact merged header) */}
      <section className={styles.providerManageArea}>
        <ProviderManageSection addToast={addToast} />
      </section>
    </div>
  );
};

export default ProviderTabSection;
