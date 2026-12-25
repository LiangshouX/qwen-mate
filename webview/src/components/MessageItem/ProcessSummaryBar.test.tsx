import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QwenMateContentBlock, QwenMateMessage, ToolResultBlock } from '../../types';
import { extractMarkdownContent } from '../../utils/copyUtils';
import { ProcessSummaryBar } from './ProcessSummaryBar';
import { MessageItem } from './MessageItem';
import { expandMatchingCollapsedProcessRegions } from '../../hooks/useConversationSearch';

vi.mock('../MarkdownBlock', () => ({
  default: ({ content }: { content: string }) => <div data-testid="markdown-block">{content}</div>,
}));

vi.mock('./ContentBlockRenderer', () => ({
  ContentBlockRenderer: ({ block }: { block: QwenMateContentBlock }) => (
    <div data-testid={`content-block-${block.type}`}>
      {block.type === 'text'
        ? block.text
        : block.type === 'thinking'
          ? (block.thinking ?? block.text ?? '')
          : block.type === 'tool_use'
            ? (block.name ?? 'tool')
            : block.type}
    </div>
  ),
}));

vi.mock('../toolBlocks', () => ({
  ReadToolBlock: () => <div data-testid="read-tool-block">read</div>,
  ReadToolGroupBlock: () => <div data-testid="read-tool-group-block">read-group</div>,
  EditToolBlock: () => <div data-testid="edit-tool-block">edit</div>,
  EditToolGroupBlock: () => <div data-testid="edit-tool-group-block">edit-group</div>,
  BashToolBlock: () => <div data-testid="bash-tool-block">bash</div>,
  BashToolGroupBlock: () => <div data-testid="bash-tool-group-block">bash-group</div>,
  SearchToolGroupBlock: () => <div data-testid="search-tool-group-block">search-group</div>,
  AgentGroupBlock: () => <div data-testid="agent-group-block">agent</div>,
}));

vi.mock('./ProviderNotConfiguredCard', () => ({
  ProviderNotConfiguredCard: () => <div data-testid="provider-not-configured-card">provider-card</div>,
}));

const translations: Record<string, string> = {
  'chat.processSummary.completed': '已完成 {{count}} 个步骤',
  'chat.processSummary.running': '正在执行 {{count}} 个步骤',
  'chat.processSummary.stopped': '已停止 · {{count}} 个步骤',
  'chat.processSummary.failed': '执行中断 · {{count}} 个步骤',
  'chat.processSummary.collapseBottom': '收起过程',
  'chat.processSummary.jumpToLatest': '最新步骤',
  'chat.processSummary.thinkingCount': '思考',
  'chat.processSummary.commandCount': '命令',
  'chat.processSummary.editCount': '编辑',
  'chat.processSummary.readSearchCount': '读取/搜索',
  'chat.processSummary.retryBadge': '重试',
  'chat.processSummary.expand': '展开',
  'chat.processSummary.collapse': '收起',
  'markdown.copyMessage': '复制消息',
  'markdown.quoteMessage': '引用消息',
  'markdown.copySuccess': '已复制',
  'common.thinking': '思考',
  'common.thinkingProcess': '思考过程',
  'chat.noThinkingContent': '无思考内容',
};

const t = ((key: string, opts?: Record<string, unknown>) => {
  let result = translations[key] ?? key;
  if (opts) {
    for (const [k, v] of Object.entries(opts)) {
      result = result.replace(`{{${k}}}`, String(v));
    }
  }
  return result;
}) as any;

const getMessageText = (message: QwenMateMessage) => message.content ?? '';
const getContentBlocks = (message: QwenMateMessage): QwenMateContentBlock[] => {
  const raw = message.raw as { content?: QwenMateContentBlock[] } | undefined;
  return Array.isArray(raw?.content) ? raw.content : [];
};
let toolResultOverride: ToolResultBlock | null = { type: 'tool_result', content: 'ok' };
const findToolResult = (_toolId: string | undefined): ToolResultBlock | null => toolResultOverride;

function makeStreamingMessage(finalText: string): QwenMateMessage {
  return {
    type: 'assistant',
    raw: {
      content: [
        { type: 'thinking', thinking: 'hidden plan' },
        { type: 'tool_use', id: 'tool-1', name: 'bash', input: { command: 'npm test' } },
        { type: 'text', text: finalText },
      ],
    } as any,
  };
}

function makeProcessOnlyMessage(tail: QwenMateContentBlock[] = []): QwenMateMessage {
  return {
    type: 'assistant',
    raw: {
      content: [
        { type: 'thinking', thinking: 'plan' },
        { type: 'tool_use', id: 'tool-1', name: 'bash', input: { command: 'npm test' } },
        ...tail,
      ],
    } as any,
  };
}

function renderMessageItem(
  message: QwenMateMessage,
  options: { streamingActive?: boolean; isLast?: boolean } = {},
) {
  return render(
    <MessageItem
      message={message}
      messageIndex={0}
      messageKey="message-0"
      isLast={options.isLast ?? true}
      streamingActive={options.streamingActive ?? true}
      isThinking={false}
      t={t}
      getMessageText={getMessageText}
      getContentBlocks={getContentBlocks}
      findToolResult={findToolResult}
      extractMarkdownContent={extractMarkdownContent}
    />,
  );
}

afterEach(() => {
  cleanup();
  toolResultOverride = { type: 'tool_result', content: 'ok' };
});

describe('ProcessSummaryBar', () => {
  it('renders accurate category counts with explicit numeric nodes and retry badge', () => {
    const { container } = render(
      <ProcessSummaryBar
        stats={{
          totalSteps: 7,
          thinkingCount: 2,
          commandCount: 1,
          editCount: 1,
          readSearchCount: 3,
          hasRetry: true,
        }}
        expanded={false}
        onToggle={vi.fn()}
        t={t}
      />,
    );

    expect(screen.getByText('已完成 7 个步骤')).toBeTruthy();
    expect(container.querySelector('[data-category="thinking"]')?.textContent).toBe('思考 2');
    expect(container.querySelector('[data-category="command"]')?.textContent).toBe('命令 1');
    expect(container.querySelector('[data-category="edit"]')?.textContent).toBe('编辑 1');
    expect(container.querySelector('[data-category="readSearch"]')?.textContent).toBe('读取/搜索 3');
    expect(container.querySelector('.process-summary-chip-count.tabular-nums')?.textContent).toBe('2');
    expect(container.querySelector('.process-summary-retry-badge')?.textContent).toBe('重试');
  });

  it('renders each of the four summary states with its own title', () => {
    const stats = {
      totalSteps: 3,
      thinkingCount: 1,
      commandCount: 1,
      editCount: 0,
      readSearchCount: 1,
      hasRetry: false,
    };
    const { rerender, container } = render(
      <ProcessSummaryBar stats={stats} expanded summaryState="running" onToggle={vi.fn()} t={t} />,
    );
    expect(screen.getByText('正在执行 3 个步骤')).toBeTruthy();
    expect(container.querySelector('.process-summary-bar')?.getAttribute('data-summary-state')).toBe('running');

    rerender(<ProcessSummaryBar stats={stats} expanded summaryState="stopped" onToggle={vi.fn()} t={t} />);
    expect(screen.getByText('已停止 · 3 个步骤')).toBeTruthy();

    rerender(<ProcessSummaryBar stats={stats} expanded summaryState="failed" onToggle={vi.fn()} t={t} />);
    expect(screen.getByText('执行中断 · 3 个步骤')).toBeTruthy();

    rerender(<ProcessSummaryBar stats={stats} expanded summaryState="completed" onToggle={vi.fn()} t={t} />);
    expect(screen.getByText('已完成 3 个步骤')).toBeTruthy();
  });
});

describe('Bounded Process Pod (MessageItem + four-state machine)', () => {
  it('keeps the pod expanded and running during streaming, and allows manual collapse locked afterwards', () => {
    const { container, rerender } = renderMessageItem(makeStreamingMessage('H'));

    const region = () => container.querySelector('.process-region-body') as HTMLElement;
    expect(container.querySelector('[data-process-pod="true"]')).toBeTruthy();
    expect(container.querySelector('.process-pod-header')).toBeTruthy();
    expect(container.querySelector('.process-pod-scroll')).toBeTruthy();
    expect(region().getAttribute('data-expanded')).toBe('true');
    expect(screen.getByText('正在执行 2 个步骤')).toBeTruthy();
    expect(container.querySelector('.process-region')?.getAttribute('data-process-state')).toBe('running');

    // Manual collapse during streaming is honored immediately...
    fireEvent.click(container.querySelector('.process-summary-toggle') as HTMLElement);
    expect(region().getAttribute('data-expanded')).toBe('false');

    // ...and stays locked when the stream appends more text.
    rerender(
      <MessageItem
        message={makeStreamingMessage('Hello, streaming continues')}
        messageIndex={0}
        messageKey="message-0"
        isLast
        streamingActive
        isThinking={false}
        t={t}
        getMessageText={getMessageText}
        getContentBlocks={getContentBlocks}
        findToolResult={findToolResult}
        extractMarkdownContent={extractMarkdownContent}
      />,
    );
    expect(region().getAttribute('data-expanded')).toBe('false');
    expect(screen.getByText('正在执行 2 个步骤')).toBeTruthy();
  });

  it('collapses exactly once on the settle frame when a final text answer arrives', () => {
    const { container, rerender } = renderMessageItem(makeStreamingMessage('final answer'), {
      streamingActive: true,
      isLast: true,
    });
    const region = () => container.querySelector('.process-region-body') as HTMLElement;
    expect(region().getAttribute('data-expanded')).toBe('true');
    expect(screen.getByText('正在执行 2 个步骤')).toBeTruthy();

    rerender(
      <MessageItem
        message={makeStreamingMessage('final answer')}
        messageIndex={0}
        messageKey="message-0"
        isLast={false}
        streamingActive={false}
        isThinking={false}
        t={t}
        getMessageText={getMessageText}
        getContentBlocks={getContentBlocks}
        findToolResult={findToolResult}
        extractMarkdownContent={extractMarkdownContent}
      />,
    );
    expect(region().getAttribute('data-expanded')).toBe('false');
    expect(container.querySelector('.process-region')?.getAttribute('data-process-collapsed')).toBe('true');
    expect(screen.getByText('已完成 2 个步骤')).toBeTruthy();
  });

  it('expands a collapsed process region when in-page search matches hidden content', () => {
    const { container } = renderMessageItem(makeStreamingMessage('final'), {
      streamingActive: false,
      isLast: false,
    });
    const region = () => container.querySelector('.process-region-body') as HTMLElement;
    expect(region().getAttribute('data-expanded')).toBe('false');

    let expandedCount = 0;
    act(() => {
      expandedCount = expandMatchingCollapsedProcessRegions(container, 'hidden plan');
    });

    expect(expandedCount).toBe(1);
    expect(region().getAttribute('data-expanded')).toBe('true');
    expect(container.querySelector('.process-region')?.getAttribute('data-process-collapsed')).toBe('false');
  });

  it('auto-collapses a user-stopped turn (no final text, last tool succeeded) as stopped', () => {
    toolResultOverride = { type: 'tool_result', content: 'ok', is_error: false };
    const { container } = renderMessageItem(makeProcessOnlyMessage(), {
      streamingActive: false,
      isLast: false,
    });
    expect(container.querySelector('.process-region-body')?.getAttribute('data-expanded')).toBe('false');
    expect(screen.getByText('已停止 · 2 个步骤')).toBeTruthy();
    expect(container.querySelector('.process-region')?.getAttribute('data-process-state')).toBe('stopped');
  });

  it('keeps a bounded pod expanded for a tool is_error failure and highlights the failing state', () => {
    toolResultOverride = { type: 'tool_result', content: 'failed', is_error: true };
    const { container } = renderMessageItem(makeProcessOnlyMessage(), {
      streamingActive: false,
      isLast: false,
    });
    expect(container.querySelector('.process-region-body')?.getAttribute('data-expanded')).toBe('true');
    expect(screen.getByText('执行中断 · 2 个步骤')).toBeTruthy();
    expect(container.querySelector('.process-region')?.getAttribute('data-process-state')).toBe('failed');
    expect(container.querySelector('.process-pod--failed')).toBeTruthy();

    // The pod header can collapse it at any time.
    fireEvent.click(container.querySelector('.process-summary-toggle') as HTMLElement);
    expect(container.querySelector('.process-region-body')?.getAttribute('data-expanded')).toBe('false');
  });

  it('surfaces the 24px collapse-bottom bar when the pod overflows, and the jump-to-latest pill after scrolling up while streaming', () => {
    const { container } = renderMessageItem(makeStreamingMessage('streaming text'), {
      streamingActive: true,
      isLast: true,
    });
    const scrollEl = container.querySelector('.process-pod-scroll') as HTMLElement;
    expect(scrollEl).toBeTruthy();
    Object.defineProperty(scrollEl, 'scrollHeight', { value: 600, configurable: true });
    Object.defineProperty(scrollEl, 'clientHeight', { value: 220, configurable: true });
    Object.defineProperty(scrollEl, 'scrollTop', { value: 40, writable: true, configurable: true });

    act(() => {
      fireEvent.scroll(scrollEl);
    });

    const collapseBottom = container.querySelector('.process-pod-collapse-bottom') as HTMLElement;
    expect(collapseBottom).toBeTruthy();
    expect(collapseBottom.textContent).toContain('收起过程');

    // Streaming + scrolled up > 24px -> jump-to-latest pill appears.
    const jumpPill = container.querySelector('.process-pod-jump-latest') as HTMLElement;
    expect(jumpPill).toBeTruthy();
    expect(jumpPill.textContent).toContain('最新步骤');

    // Clicking it restores stick-to-bottom and hides the pill.
    fireEvent.click(jumpPill);
    expect(container.querySelector('.process-pod-jump-latest')).toBeNull();

    // Scrolling back to the bottom and clicking the bottom bar collapses the pod.
    Object.defineProperty(scrollEl, 'scrollTop', { value: 380, writable: true, configurable: true });
    act(() => {
      fireEvent.scroll(scrollEl);
    });
    const bottomBar = container.querySelector('.process-pod-collapse-bottom') as HTMLElement;
    fireEvent.click(bottomBar);
    expect(container.querySelector('.process-region-body')?.getAttribute('data-expanded')).toBe('false');
  });
});
