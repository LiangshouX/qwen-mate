import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CollapsibleRegion } from './CollapsibleRegion';

afterEach(cleanup);

describe('CollapsibleRegion', () => {
  it('switches data-expanded and aria-hidden when toggled between collapsed and expanded', () => {
    const { container, rerender } = render(
      <CollapsibleRegion expanded={false}>
        <span>body</span>
      </CollapsibleRegion>,
    );
    const root = container.firstElementChild as HTMLElement;
    const inner = root.querySelector('[data-collapsible-content]') as HTMLElement;

    expect(root.dataset.expanded).toBe('false');
    expect(root.getAttribute('aria-hidden')).toBe('true');
    expect(inner.getAttribute('aria-hidden')).toBe('true');
    expect(root.style.gridTemplateRows).toBe('0fr');
    expect(root.style.transition).toContain('220ms');
    expect(root.style.transition).toContain('cubic-bezier(0.22, 1, 0.36, 1)');

    rerender(
      <CollapsibleRegion expanded>
        <span>body</span>
      </CollapsibleRegion>,
    );

    expect(root.dataset.expanded).toBe('true');
    expect(root.getAttribute('aria-hidden')).toBe('false');
    expect(inner.getAttribute('aria-hidden')).toBe('false');
    expect(root.style.gridTemplateRows).toBe('1fr');
  });

  it('uses a CSS grid 0fr/1fr container with a clipping inner region', () => {
    const { container } = render(
      <CollapsibleRegion
        expanded={false}
        contentClassName="collapsible-body"
        contentStyle={{ paddingTop: 4 }}
      >
        content
      </CollapsibleRegion>,
    );
    const root = container.firstElementChild as HTMLElement;
    const inner = root.firstElementChild as HTMLElement;

    expect(root.style.display).toBe('grid');
    expect(root.style.gridTemplateRows).toBe('0fr');
    expect(inner.className).toContain('collapsible-body');
    expect(inner.style.overflow).toBe('hidden');
    expect(inner.style.paddingTop).toBe('4px');
    expect(parseFloat(inner.style.minHeight || '0')).toBe(0);
  });

  it('honours a custom transition duration', () => {
    const { container } = render(
      <CollapsibleRegion expanded durationMs={320}>
        content
      </CollapsibleRegion>,
    );
    const root = container.firstElementChild as HTMLElement;

    expect(root.style.transition).toContain('320ms');
    expect(root.style.transition).toContain('grid-template-rows');
  });
});
