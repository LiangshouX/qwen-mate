import { useTranslation } from 'react-i18next';
import type { CommitAiConfig, CommitAiProvider } from '../../../types/aiFeatureConfig';
import type { PromptEnhancerConfig, PromptEnhancerProvider } from '../../../types/promptEnhancer';
import CommitSection from '../CommitSection';
import PromptEnhancerSection from '../PromptEnhancerSection';
import styles from './style.module.less';

export type AiFeaturesFocus = 'commit' | 'promptEnhancer';

export interface AiFeaturesSectionProps {
  commitAiConfig?: CommitAiConfig;
  onCommitAiProviderChange?: (provider: CommitAiProvider) => void;
  onCommitAiModelChange?: (model: string) => void;
  onCommitAiResetToDefault?: () => void;
  commitPrompt: string;
  projectCommitPrompt: string;
  onCommitPromptChange: (prompt: string) => void;
  onProjectCommitPromptChange: (prompt: string) => void;
  onSaveCommitPrompt: () => void;
  onSaveProjectCommitPrompt: () => void;
  savingCommitPrompt: boolean;
  savingProjectCommitPrompt: boolean;
  commitGenerationEnabled?: boolean;
  onCommitGenerationEnabledChange?: (enabled: boolean) => void;
  promptEnhancerConfig?: PromptEnhancerConfig;
  onPromptEnhancerProviderChange?: (provider: PromptEnhancerProvider) => void;
  onPromptEnhancerModelChange?: (model: string) => void;
  onPromptEnhancerResetToDefault?: () => void;
  focusedCard?: AiFeaturesFocus;
}

const AiFeaturesSection = ({
  commitAiConfig,
  onCommitAiProviderChange,
  onCommitAiModelChange,
  onCommitAiResetToDefault,
  commitPrompt,
  projectCommitPrompt,
  onCommitPromptChange,
  onProjectCommitPromptChange,
  onSaveCommitPrompt,
  onSaveProjectCommitPrompt,
  savingCommitPrompt,
  savingProjectCommitPrompt,
  commitGenerationEnabled = true,
  onCommitGenerationEnabledChange,
  promptEnhancerConfig,
  onPromptEnhancerProviderChange,
  onPromptEnhancerModelChange,
  onPromptEnhancerResetToDefault,
  focusedCard,
}: AiFeaturesSectionProps) => {
  const { t } = useTranslation();

  return (
    <div className={styles.aiFeaturesSection} data-focused-card={focusedCard ?? ''}>
      <header className={styles.aiFeaturesHeader}>
        <h2 className={styles.aiFeaturesTitle}>{t('settings.nav.aiFeatures')}</h2>
      </header>

      <div
        className={styles.cardSlot}
        data-focused={focusedCard === 'commit' ? 'true' : 'false'}
        data-ai-card="commit"
      >
        <CommitSection
          commitAiConfig={commitAiConfig}
          onCommitAiProviderChange={onCommitAiProviderChange}
          onCommitAiModelChange={onCommitAiModelChange}
          onCommitAiResetToDefault={onCommitAiResetToDefault}
          commitPrompt={commitPrompt}
          projectCommitPrompt={projectCommitPrompt}
          onCommitPromptChange={onCommitPromptChange}
          onProjectCommitPromptChange={onProjectCommitPromptChange}
          onSaveCommitPrompt={onSaveCommitPrompt}
          onSaveProjectCommitPrompt={onSaveProjectCommitPrompt}
          savingCommitPrompt={savingCommitPrompt}
          savingProjectCommitPrompt={savingProjectCommitPrompt}
          commitGenerationEnabled={commitGenerationEnabled}
          onCommitGenerationEnabledChange={onCommitGenerationEnabledChange}
        />
      </div>

      <div
        className={styles.cardSlot}
        data-focused={focusedCard === 'promptEnhancer' ? 'true' : 'false'}
        data-ai-card="promptEnhancer"
      >
        <PromptEnhancerSection
          promptEnhancerConfig={promptEnhancerConfig}
          onPromptEnhancerProviderChange={onPromptEnhancerProviderChange}
          onPromptEnhancerModelChange={onPromptEnhancerModelChange}
          onPromptEnhancerResetToDefault={onPromptEnhancerResetToDefault}
        />
      </div>
    </div>
  );
};

export default AiFeaturesSection;
