import styles from './style.module.less';
import { useTranslation } from 'react-i18next';
import type { CommitAiConfig, CommitAiProvider } from '../../../types/aiFeatureConfig';
import { DEFAULT_COMMIT_AI_CONFIG } from '../../../types/aiFeatureConfig';
import AiFeatureProviderModelPanel from '../AiFeatureProviderModelPanel';
import AiFeatureSettingsCard from '../AiFeatureSettingsCard';
import { AppIcon } from '../../common/AppIcon';

interface CommitSectionProps {
  commitAiConfig?: CommitAiConfig;
  onCommitAiProviderChange?: (provider: CommitAiProvider) => void;
  onCommitAiModelChange?: (model: string) => void;
  onCommitAiResetToDefault?: () => void;
  commitGenerationEnabled?: boolean;
  onCommitGenerationEnabledChange?: (enabled: boolean) => void;
  commitPrompt: string;
  projectCommitPrompt: string;
  onCommitPromptChange: (prompt: string) => void;
  onProjectCommitPromptChange: (prompt: string) => void;
  onSaveCommitPrompt: () => void;
  onSaveProjectCommitPrompt: () => void;
  savingCommitPrompt: boolean;
  savingProjectCommitPrompt: boolean;
}

const CommitSection = ({
  commitAiConfig = DEFAULT_COMMIT_AI_CONFIG,
  onCommitAiProviderChange = () => {},
  onCommitAiModelChange = () => {},
  onCommitAiResetToDefault = () => {},
  commitGenerationEnabled = true,
  onCommitGenerationEnabledChange = () => {},
  commitPrompt,
  projectCommitPrompt,
  onCommitPromptChange,
  onProjectCommitPromptChange,
  onSaveCommitPrompt,
  onSaveProjectCommitPrompt,
  savingCommitPrompt,
  savingProjectCommitPrompt,
}: CommitSectionProps) => {
  const { t } = useTranslation();

  return (
    <div className={styles.configSection}>
      <section
        className={styles.commitCard}
        data-testid="commit-ai-card"
        data-enabled={commitGenerationEnabled ? 'true' : 'false'}
      >
        <header className={styles.cardHeader}>
          <span className={styles.cardIcon} aria-hidden="true">
            <AppIcon name="GitCommitHorizontal" size={18} />
          </span>
          <h3 className={styles.cardTitle}>{t('settings.aiFeatures.commitCardTitle')}</h3>
        </header>

        <div className={styles.masterToggleRow}>
          <div className={styles.masterToggleText}>
            <span className={styles.toggleTitle}>{t('settings.basic.commitGeneration.label')}</span>
            <span className={styles.toggleHint}>{t('settings.basic.commitGeneration.hint')}</span>
          </div>
          <label className={styles.toggleWrapper}>
            <input
              type="checkbox"
              className={styles.toggleInput}
              checked={commitGenerationEnabled}
              onChange={(e) => onCommitGenerationEnabledChange(e.target.checked)}
              aria-label={t('settings.basic.commitGeneration.label')}
            />
            <span className={styles.toggleSlider} aria-hidden="true" />
            <span className={styles.toggleLabel}>
              {commitGenerationEnabled
                ? t('settings.basic.commitGeneration.enabled')
                : t('settings.basic.commitGeneration.disabled')}
            </span>
          </label>
        </div>

        <fieldset
          className={styles.commitBody}
          disabled={!commitGenerationEnabled}
          data-testid="commit-ai-fields"
        >
          <AiFeatureSettingsCard
            title={t('settings.commit.title')}
            description={t('settings.commit.description')}
            testId="commit-ai-provider-card"
          >
            <AiFeatureProviderModelPanel
              config={commitAiConfig}
              settingsKeyPrefix="settings.commit.providerModel"
              providerKeyPrefix="settings.basic.promptEnhancer.provider"
              fallbackProvider="qwen"
              onProviderChange={onCommitAiProviderChange}
              onModelChange={onCommitAiModelChange}
              onResetToDefault={onCommitAiResetToDefault}
            />
          </AiFeatureSettingsCard>

          {/* Commit AI prompt configuration */}
          <div className={styles.promptSection}>
            <div className={styles.fieldHeader}>
              <AppIcon name="FilePenLine" size={16} className={styles.fieldIcon} />
              <span className={styles.fieldLabel}>{t('settings.commit.prompt.label')}</span>
            </div>
            <div className={styles.promptInputWrapper}>
              <textarea
                className={styles.promptTextarea}
                placeholder={t('settings.commit.prompt.placeholder')}
                value={commitPrompt}
                onChange={(e) => onCommitPromptChange(e.target.value)}
                rows={6}
              />
              <button
                type="button"
                className={styles.saveBtn}
                onClick={onSaveCommitPrompt}
                disabled={savingCommitPrompt}
              >
                {savingCommitPrompt && (
                  <AppIcon name="LoaderCircle" size={14} className={styles.saveIcon} />
                )}
                {t('common.save')}
              </button>
            </div>
            <small className={styles.formHint}>
              <AppIcon name="Info" size={13} className={styles.hintIcon} />
              <span>{t('settings.commit.prompt.hint')}</span>
            </small>
          </div>

          {/* Project-level commit prompt configuration */}
          <div className={styles.promptSection}>
            <div className={styles.fieldHeader}>
              <AppIcon name="Folder" size={16} className={styles.fieldIcon} />
              <span className={styles.fieldLabel}>{t('settings.commit.projectPrompt.label')}</span>
            </div>
            <div className={styles.promptInputWrapper}>
              <textarea
                className={styles.promptTextarea}
                placeholder={t('settings.commit.projectPrompt.placeholder')}
                value={projectCommitPrompt}
                onChange={(e) => onProjectCommitPromptChange(e.target.value)}
                rows={6}
              />
              <button
                type="button"
                className={styles.saveBtn}
                onClick={onSaveProjectCommitPrompt}
                disabled={savingProjectCommitPrompt}
              >
                {savingProjectCommitPrompt && (
                  <AppIcon name="LoaderCircle" size={14} className={styles.saveIcon} />
                )}
                {t('common.save')}
              </button>
            </div>
            <small className={styles.formHint}>
              <AppIcon name="Info" size={13} className={styles.hintIcon} />
              <span>{t('settings.commit.projectPrompt.hint')}</span>
            </small>
          </div>
        </fieldset>
      </section>
    </div>
  );
};

export default CommitSection;
