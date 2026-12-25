import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import StatusPanel, { setComposerPodSlot } from './StatusPanel';
import { ContextToolsRight } from '../ChatInputBox/ContextToolsRight';
import type { SubagentInfo } from '../../types';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(() => {
  cleanup();
  act(() => setComposerPodSlot(null));
  document.body.innerHTML = '';
});

function SkeletonHarness() {
  const [expanded, setExpanded] = useState(true);
  return (
    <div>
      <ContextToolsRight
        statusPanelExpanded={expanded}
        onToggleStatusPanel={() => setExpanded((prev) => !prev)}
      />
      <StatusPanel
        todos={[]}
        fileChanges={[]}
        subagents={[]}
        currentProvider="qwen"
        expanded={expanded}
      />
    </div>
  );
}

describe('StatusPanel', () => {
  it('keeps the three-tab silent skeleton visible for empty new sessions and uses AppIcon without zero badges', () => {
    const { container } = render(<SkeletonHarness />);

    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(3);
    expect(tabs.map((tab) => tab.getAttribute('data-tab'))).toEqual(['todo', 'subagent', 'files']);
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'statusPanel.tasksTab',
      'statusPanel.subagentTab',
      'statusPanel.editsTab',
    ]);

    tabs.forEach((tab) => {
      expect(tab.querySelector('[data-app-icon="lucide"]')).not.toBeNull();
      expect(tab.querySelector('.codicon')).toBeNull();
      expect(tab.classList.contains('is-empty')).toBe(true);
      expect(tab.querySelector('.tab-progress')).toBeNull();
      expect(tab.querySelector('.tab-stats')).toBeNull();
    });
    expect(container.querySelector('.status-panel--silent')).not.toBeNull();
    expect(container.textContent).not.toMatch(/\b0\b/);
  });

  it('collapses and restores the skeleton from the right-side toggle button', () => {
    render(<SkeletonHarness />);

    expect(screen.getAllByRole('tab')).toHaveLength(3);
    const collapseButton = screen.getByRole('button', { name: 'statusPanel.collapse' });
    expect(collapseButton.querySelector('[data-app-icon="lucide"]')).not.toBeNull();

    fireEvent.click(collapseButton);
    expect(screen.queryAllByRole('tab')).toHaveLength(0);

    const expandButton = screen.getByRole('button', { name: 'statusPanel.expand' });
    fireEvent.click(expandButton);
    expect(screen.getAllByRole('tab')).toHaveLength(3);
  });

  it('shows a lightweight single-line empty hint when clicking each zero-count tab', () => {
    render(<SkeletonHarness />);

    fireEvent.click(screen.getByRole('tab', { name: 'statusPanel.tasksTab' }));
    expect(screen.getByRole('status').textContent).toBe('statusPanel.emptyTodos');

    fireEvent.click(screen.getByRole('tab', { name: 'statusPanel.subagentTab' }));
    expect(screen.getByRole('status').textContent).toBe('statusPanel.emptySubagents');

    fireEvent.click(screen.getByRole('tab', { name: 'statusPanel.editsTab' }));
    expect(screen.getByRole('status').textContent).toBe('statusPanel.emptyEdits');

    // Clicking the active tab again closes the hint.
    fireEvent.click(screen.getByRole('tab', { name: 'statusPanel.editsTab' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('highlights count badges and add/delete stats when data is present', () => {
    const subagents: SubagentInfo[] = [{
      id: 'sub-1',
      type: 'explore',
      description: 'scan files',
      status: 'running',
      prompt: 'scan',
      messageIndex: 0,
    }];
    render(
      <StatusPanel
        todos={[{ id: '1', content: 'Task', status: 'in_progress' }]}
        fileChanges={[{
          filePath: 'src/a.ts',
          fileName: 'a.ts',
          status: 'M',
          additions: 5,
          deletions: 2,
          operations: [],
        }]}
        subagents={subagents}
        currentProvider="qwen"
      />,
    );

    const tabs = screen.getAllByRole('tab');
    tabs.forEach((tab) => {
      expect(tab.classList.contains('has-data')).toBe(true);
      expect(tab.classList.contains('is-empty')).toBe(false);
    });
    expect(tabs[0].querySelector('.tab-progress')?.textContent).toBe('0/1');
    expect(tabs[1].querySelector('.tab-progress')?.textContent).toBe('0/1');
    expect(tabs[2].querySelector('.tab-stats')?.textContent).toBe('+5-2');

    fireEvent.click(tabs[0]);
    expect(screen.getByText('Task')).toBeTruthy();
    fireEvent.click(tabs[2]);
    expect(screen.getByText('a.ts')).toBeTruthy();
  });

  it('renders nothing while collapsed', () => {
    const { container } = render(
      <StatusPanel
        todos={[]}
        fileChanges={[]}
        subagents={[]}
        currentProvider="qwen"
        expanded={false}
      />,
    );

    expect(container.firstChild).toBeNull();
  });

  it('portals into the slot delivered through the composer ref-callback registry', () => {
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    act(() => setComposerPodSlot(slot));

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

  it('uses an explicitly passed podSlotElement without touching the DOM registry', () => {
    const slot = document.createElement('div');
    document.body.appendChild(slot);

    const { container } = render(
      <StatusPanel
        todos={[]}
        fileChanges={[]}
        subagents={[]}
        currentProvider="qwen"
        podSlotElement={slot}
      />,
    );

    expect(container.firstChild).toBeNull();
    expect(slot.querySelector('.status-panel--pod.status-panel--silent')).not.toBeNull();
  });
});
