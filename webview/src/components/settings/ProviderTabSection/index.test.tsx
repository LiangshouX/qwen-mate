import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ProviderTabSection from './index';

const translations: Record<string, string> = {
  'settings.modelsRuntime.healthBarTitle': 'Runtime Health',
  'settings.modelsRuntime.expandEnv': 'Expand environment variables',
  'settings.modelsRuntime.collapseEnv': 'Collapse environment variables',
  'settings.dependency.title': 'SDK Dependency Management',
  'settings.basic.tabs.environment': 'Environment',
  'settings.providerTab.cli': 'CLI Tools',
};

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => translations[key] ?? key,
  }),
}));

vi.mock('../ProviderManageSection', () => ({
  default: () => <div data-testid="provider-manage-stub" />,
}));

vi.mock('../CliSection', () => ({
  default: () => <div data-testid="cli-section-stub" />,
}));

vi.mock('../DependencySection', () => ({
  default: () => <div data-testid="dependency-section-stub" />,
}));

vi.mock('../BasicConfigSection/EnvironmentTab', () => ({
  default: () => <div data-testid="environment-tab-stub" />,
}));

describe('ProviderTabSection', () => {
  it('omits the working directory pill when no directory is configured', () => {
    render(<ProviderTabSection currentProvider="qwen" addToast={vi.fn()} />);

    expect(screen.getByTestId('runtime-health-bar').getAttribute('data-expanded')).toBe('false');
    expect(screen.queryByTestId('runtime-working-dir')).toBeNull();
    // No isolated dash placeholder after the SDK dependency badge.
    expect(screen.getByTestId('runtime-sdk-status').nextElementSibling).toBeNull();
  });

  it('renders the directory basename as a monospace pill with the full path title', () => {
    render(
      <ProviderTabSection
        currentProvider="qwen"
        addToast={vi.fn()}
        workingDirectory={'C:\\Users\\dev\\workspace'}
      />,
    );

    const dir = screen.getByTestId('runtime-working-dir');
    expect(dir.textContent).toContain('workspace');
    expect(dir.textContent).not.toContain('-');
    expect(dir.getAttribute('title')).toBe('C:\\Users\\dev\\workspace');
  });

  it('uses an explicit toggle pill and flips the expanded state', () => {
    render(<ProviderTabSection currentProvider="qwen" addToast={vi.fn()} />);

    const toggle = screen.getByTestId('runtime-health-toggle');
    const pill = screen.getByTestId('runtime-health-pill');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(pill).getByText('Expand environment variables')).toBeTruthy();

    fireEvent.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(within(pill).getByText('Collapse environment variables')).toBeTruthy();
    expect(screen.getByTestId('runtime-health-bar').getAttribute('data-expanded')).toBe('true');
    expect(screen.getByTestId('runtime-health-details-content')).toBeTruthy();
  });
});
