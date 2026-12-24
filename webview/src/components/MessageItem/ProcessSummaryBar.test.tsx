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
const findToolResult = (_toolId: string | undefined): ToolResultBlock | null => ({ type: 'tool_result', content: 'ok' });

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

function renderMessageItem(message: QwenMateMessage) {
  return render(
    <MessageItem
      message={message}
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
}

afterEach(() => {
  cleanup();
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

  it('keeps a manual expand locked when streaming appends more final text', () => {
    const { container, rerender } = renderMessageItem(makeStreamingMessage('H'));

    const region = () => container.querySelector('.process-region-body') as HTMLElement;
    expect(container.querySelector('.process-summary-toggle')).toBeTruthy();
    expect(region().getAttribute('data-expanded')).toBe('false');

    fireEvent.click(container.querySelector('.process-summary-toggle') as HTMLElement);
    expect(region().getAttribute('data-expanded')).toBe('true');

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

    expect(region().getAttribute('data-expanded')).toBe('true');
  });

  it('expands a collapsed process region when in-page search matches hidden content', () => {
    const { container } = renderMessageItem(makeStreamingMessage('final'));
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
});
