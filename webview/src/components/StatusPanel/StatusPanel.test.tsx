import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import StatusPanel from './StatusPanel';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(() => {
  cleanup();
  document.querySelectorAll('[data-composer-pod-status-slot]').forEach((el) => el.remove());
});

describe('StatusPanel', () => {
  it('renders nothing (zero height) when there are no todos, subagents or file changes', () => {
    const { container } = render(
      <StatusPanel
        todos={[]}
        fileChanges={[]}
        subagents={[]}
        currentProvider="qwen"
      />,
    );

    expect(container.firstChild).toBeNull();
  });

  it('uses the tasks tab label when there is a visible panel item', () => {
    render(
      <StatusPanel
        todos={[{ id: '1', content: 'Task', status: 'in_progress' }]}
        fileChanges={[]}
        subagents={[]}
        currentProvider="qwen"
      />,
    );

    expect(screen.getByText('statusPanel.tasksTab')).toBeTruthy();
  });

  it('portals into the composer pod top drawer slot when present', () => {
    const slot = document.createElement('div');
    slot.setAttribute('data-composer-pod-status-slot', '');
    document.body.appendChild(slot);

    const { container } = render(
      <StatusPanel
        todos={[{ id: '1', content: 'Task', status: 'in_progress' }]}
        fileChanges={[]}
        subagents={[]}
        currentProvider="qwen"
      />,
    );

    expect(container.firstChild).toBeNull();
    expect(slot.querySelector('.status-panel--pod')).not.toBeNull();
    expect(slot.textContent).toContain('statusPanel.tasksTab');
  });
});
