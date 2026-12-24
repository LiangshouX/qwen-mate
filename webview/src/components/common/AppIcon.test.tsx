import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AppIcon, ProviderIcon } from './AppIcon';

afterEach(cleanup);

describe('AppIcon', () => {
  it('renders a Lucide icon locked to strokeWidth 1.75', () => {
    const { container } = render(<AppIcon name="Settings" size={20} />);
    const wrapper = container.querySelector('[data-app-icon="lucide"]') as HTMLElement;
    const svg = wrapper?.querySelector('svg');

    expect(wrapper).toBeTruthy();
    expect(svg).toBeTruthy();
    expect(svg?.getAttribute('stroke-width')).toBe('1.75');
    expect(svg?.getAttribute('width')).toBe('20');
    expect(svg?.getAttribute('height')).toBe('20');
  });

  it('normalizes kebab/snake/camel icon names', () => {
    const { container, rerender } = render(<AppIcon name="sliders-horizontal" />);
    expect(container.querySelector('[data-app-icon="lucide"] svg')).toBeTruthy();

    rerender(<AppIcon name="bar_chart_3" />);
    expect(container.querySelector('[data-app-icon="lucide"] svg')).toBeTruthy();

    rerender(<AppIcon icon="foldVertical" />);
    expect(container.querySelector('[data-app-icon="lucide"] svg')).toBeTruthy();
  });

  it('falls back to a safe default icon for unknown names without crashing', () => {
    const { container } = render(<AppIcon name="definitely-not-an-icon" />);
    const wrapper = container.querySelector('[data-app-icon="lucide"]') as HTMLElement;

    expect(wrapper).toBeTruthy();
    expect(wrapper.querySelector('svg')).toBeTruthy();
  });

  it('renders a Lobe provider/model badge when provider metadata is supplied', () => {
    const { container } = render(
      <AppIcon provider="qwen" modelId="qwen3-coder-plus" size={18} colored />,
    );
    const wrapper = container.querySelector('[data-app-icon="provider"]') as HTMLElement;

    expect(wrapper).toBeTruthy();
    expect(wrapper.querySelector('svg')).toBeTruthy();
  });

  it('ProviderIcon defaults to the qwen vendor badge', () => {
    const { container } = render(<ProviderIcon modelId="qwen3-coder-plus" />);
    const wrapper = container.querySelector('[data-app-icon="provider"]') as HTMLElement;

    expect(wrapper).toBeTruthy();
    expect(wrapper.querySelector('svg')).toBeTruthy();
  });
});
