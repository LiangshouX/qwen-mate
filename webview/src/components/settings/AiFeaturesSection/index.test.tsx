import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AiFeaturesSection from './index';
import type { CommitAiConfig } from '../../../types/aiFeatureConfig';
import { DEFAULT_AI_FEATURE_MODELS } from '../../../types/aiFeatureConfig';
import type { PromptEnhancerConfig } from '../../../types/promptEnhancer';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('../../../hooks/providers/useCliModels', () => ({
  useCliModels: () => ({
    cliModels: [
      { id: 'gpt-5.5', label: 'GPT-5.5' },
      { id: 'gpt-5.4', label: 'GPT-5.4' },
    ],
    cliCatalogHasEntries: true,
    cliModelsLoading: false,
    cliModelsError: null,
  }),
  useOmpRoles: () => [],
}));

const COMMIT_CONFIG: CommitAiConfig = {
  provider: null,
  effectiveProvider: 'qwen',
  resolutionSource: 'auto',
  models: { ...DEFAULT_AI_FEATURE_MODELS },
  availability: {
    qwen: true,
  },
};

const PROMPT_ENHANCER_CONFIG: PromptEnhancerConfig = {
  provider: null,
  effectiveProvider: 'qwen',
  resolutionSource: 'auto',
  models: { ...DEFAULT_AI_FEATURE_MODELS },
  availability: {
    qwen: true,
  },
};

interface HarnessProps {
  onCommitGenerationChange?: (enabled: boolean) => void;
  onCommitPromptChange?: (prompt: string) => void;
}

function AiFeaturesHarness({
  onCommitGenerationChange,
  onCommitPromptChange = vi.fn(),
}: HarnessProps) {
  const [commitGenerationEnabled, setCommitGenerationEnabled] = useState(true);

  return (
    <AiFeaturesSection
      commitAiConfig={COMMIT_CONFIG}
      onCommitAiProviderChange={vi.fn()}
      onCommitAiModelChange={vi.fn()}
      onCommitAiResetToDefault={vi.fn()}
      commitPrompt="use english"
      projectCommitPrompt="project rules"
      onCommitPromptChange={onCommitPromptChange}
      onProjectCommitPromptChange={vi.fn()}
      onSaveCommitPrompt={vi.fn()}
      onSaveProjectCommitPrompt={vi.fn()}
      savingCommitPrompt={false}
      savingProjectCommitPrompt={false}
      commitGenerationEnabled={commitGenerationEnabled}
      onCommitGenerationEnabledChange={(next) => {
        setCommitGenerationEnabled(next);
        onCommitGenerationChange?.(next);
      }}
      promptEnhancerConfig={PROMPT_ENHANCER_CONFIG}
      onPromptEnhancerProviderChange={vi.fn()}
      onPromptEnhancerModelChange={vi.fn()}
      onPromptEnhancerResetToDefault={vi.fn()}
    />
  );
}

describe('AiFeaturesSection', () => {
  it('unifies the commit master toggle, model panel and commit prompts inside one commit card', () => {
    render(<AiFeaturesHarness />);

    const commitCard = screen.getByTestId('commit-ai-card');
    expect(within(commitCard).getByText('settings.aiFeatures.commitCardTitle')).toBeTruthy();
    expect(within(commitCard).getByTestId('commit-ai-provider-card')).toBeTruthy();
    expect(within(commitCard).getByRole('checkbox', {
      name: 'settings.basic.commitGeneration.label',
    })).toBeTruthy();
    expect(within(commitCard).getByDisplayValue('use english')).toBeTruthy();
    expect(within(commitCard).getByDisplayValue('project rules')).toBeTruthy();

    const promptCard = screen.getByTestId('prompt-enhancer-provider-card');
    expect(within(promptCard).getByText('settings.aiFeatures.promptEnhancerCardTitle')).toBeTruthy();
    expect(within(promptCard).getByTestId('ai-feature-mode-segment')).toBeTruthy();
  });

  it('links the commit master toggle to its model/prompt fields and notifies the backend callback', () => {
    const onCommitGenerationChange = vi.fn();
    render(<AiFeaturesHarness onCommitGenerationChange={onCommitGenerationChange} />);

    const commitCard = screen.getByTestId('commit-ai-card');
    const checkbox = within(commitCard).getByRole('checkbox', {
      name: 'settings.basic.commitGeneration.label',
    }) as HTMLInputElement;
    const fields = screen.getByTestId('commit-ai-fields');

    expect(checkbox.checked).toBe(true);
    expect(fields.hasAttribute('disabled')).toBe(false);

    fireEvent.click(checkbox);
    expect(onCommitGenerationChange).toHaveBeenCalledWith(false);
    expect(checkbox.checked).toBe(false);
    expect(fields.hasAttribute('disabled')).toBe(true);
    expect(within(commitCard).getByTestId('commit-ai-provider-card')).toBeTruthy();

    fireEvent.click(checkbox);
    expect(onCommitGenerationChange).toHaveBeenLastCalledWith(true);
    expect(fields.hasAttribute('disabled')).toBe(false);
  });

  it('keeps commit prompt editing wired to the shared prompt callback', () => {
    const onCommitPromptChange = vi.fn();
    render(<AiFeaturesHarness onCommitPromptChange={onCommitPromptChange} />);

    const textarea = screen.getByDisplayValue('use english');
    fireEvent.change(textarea, { target: { value: 'use chinese' } });
    expect(onCommitPromptChange).toHaveBeenCalledWith('use chinese');
  });
});
