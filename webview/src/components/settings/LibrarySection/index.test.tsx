import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import LibrarySection, { type LibraryTab } from './index';
import SettingsSidebar, { type PrimarySettingsTab, type SettingsTab } from '../SettingsSidebar';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('../AgentSection', () => ({
  default: () => <div data-testid="mock-agent-section">agents-panel</div>,
}));

vi.mock('../../skills/SkillsSettingsSection', () => ({
  SkillsSettingsSection: () => <div data-testid="mock-skills-section">skills-panel</div>,
}));

vi.mock('../PromptSection', () => ({
  default: () => <div data-testid="mock-prompt-section">prompts-panel</div>,
}));

const PRIMARY_TABS: PrimarySettingsTab[] = [
  'general',
  'modelsRuntime',
  'aiFeatures',
  'mcp',
  'library',
  'usage',
];

function LibraryFlowHarness() {
  const [currentTab, setCurrentTab] = useState<PrimarySettingsTab>('general');
  const [libraryTab, setLibraryTab] = useState<LibraryTab>('agents');

  const handleSidebarTabChange = (tab: SettingsTab) => {
    if (PRIMARY_TABS.includes(tab as PrimarySettingsTab)) {
      setCurrentTab(tab as PrimarySettingsTab);
    }
  };

  return (
    <div>
      <SettingsSidebar
        currentTab={currentTab}
        onTabChange={handleSidebarTabChange}
        isCollapsed={false}
      />
      {currentTab === 'library' && (
        <LibrarySection
          activeTab={libraryTab}
          onTabChange={setLibraryTab}
        />
      )}
      {currentTab !== 'library' && (
        <div data-testid="primary-panel">{currentTab}</div>
      )}
    </div>
  );
}

describe('LibrarySection', () => {
  it('exposes exactly six primary sidebar entries with Lucide AppIcon markup', () => {
    render(<LibraryFlowHarness />);
    const sidebar = screen.getByRole('navigation');
    const buttons = within(sidebar).getAllByRole('button');
    expect(buttons).toHaveLength(6);
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'settings.nav.general',
      'settings.nav.modelsRuntime',
      'settings.nav.aiFeatures',
      'settings.nav.mcp',
      'settings.nav.library',
      'settings.nav.usage',
    ]);
    buttons.forEach((button) => {
      expect(button.querySelector('[data-app-icon="lucide"]')).toBeTruthy();
    });
  });

  it('opens the library from the sidebar and switches Agents/Skills/Prompts via the pill segmented control', () => {
    render(<LibraryFlowHarness />);

    expect(screen.queryByRole('tablist')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'settings.nav.library' }));

    const tablist = screen.getByRole('tablist', { name: 'settings.nav.library' });
    const agentsTab = within(tablist).getByRole('tab', { name: 'settings.library.tabAgents' });
    const skillsTab = within(tablist).getByRole('tab', { name: 'settings.library.tabSkills' });
    const promptsTab = within(tablist).getByRole('tab', { name: 'settings.library.tabPrompts' });

    expect(agentsTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('mock-agent-section')).toBeTruthy();

    fireEvent.click(skillsTab);
    expect(skillsTab.getAttribute('aria-selected')).toBe('true');
    expect(agentsTab.getAttribute('aria-selected')).toBe('false');
    expect(screen.getByTestId('mock-skills-section')).toBeTruthy();
    expect(screen.queryByTestId('mock-agent-section')).toBeNull();

    fireEvent.click(promptsTab);
    expect(promptsTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('mock-prompt-section')).toBeTruthy();
    expect(screen.queryByTestId('mock-skills-section')).toBeNull();

    fireEvent.click(agentsTab);
    expect(agentsTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('mock-agent-section')).toBeTruthy();
  });

  it('supports uncontrolled deep-link entry directly into the prompts segment', () => {
    render(<LibrarySection initialTab="prompts" />);

    expect(screen.getByRole('tab', { name: 'settings.library.tabPrompts' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('mock-prompt-section')).toBeTruthy();
    expect(screen.getByRole('tabpanel').getAttribute('data-library-panel')).toBe('prompts');
  });
});
