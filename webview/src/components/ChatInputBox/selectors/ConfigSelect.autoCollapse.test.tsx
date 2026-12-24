import { describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { UIStateProvider } from '../../../contexts/UIStateContext';
import { ConfigSelect } from './ConfigSelect';

const bridgeMocks = vi.hoisted(() => ({
  sendToJava: vi.fn(),
}));

vi.mock('../../../utils/bridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../utils/bridge')>();
  return { ...actual, sendToJava: bridgeMocks.sendToJava };
});

afterEach(() => {
  cleanup();
  bridgeMocks.sendToJava.mockReset();
});

describe('ConfigSelect auto-collapse process quick toggle', () => {
  it('renders the auto-collapse switch below Thinking and sends set_auto_collapse_process_enabled', () => {
    const { container } = render(
      <UIStateProvider>
        <ConfigSelect streamingEnabled alwaysThinkingEnabled={false} />
      </UIStateProvider>,
    );

    fireEvent.click(screen.getByTitle('配置'));

    const row = screen.getByRole('button', { name: /自动折叠过程/ });
    expect(row).toBeTruthy();
    expect(row.querySelector('[data-app-icon="lucide"]')).toBeTruthy();
    const thinkingRow = screen.getByRole('button', { name: /思考/ });
    expect(
      Boolean(thinkingRow.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    fireEvent.click(row);
    expect(bridgeMocks.sendToJava).toHaveBeenCalledWith(
      'set_auto_collapse_process_enabled',
      JSON.stringify({ autoCollapseProcessEnabled: false }),
    );

    fireEvent.click(row);
    expect(bridgeMocks.sendToJava).toHaveBeenLastCalledWith(
      'set_auto_collapse_process_enabled',
      JSON.stringify({ autoCollapseProcessEnabled: true }),
    );
    expect(container.querySelector('[data-config-option="auto-collapse-process"]')).toBeTruthy();
  });
});
