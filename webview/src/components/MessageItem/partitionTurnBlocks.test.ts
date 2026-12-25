import { describe, expect, it, vi } from 'vitest';
import type { QwenMateContentBlock, ToolResultBlock } from '../../types';
import { partitionTurnBlocks } from './partitionTurnBlocks';

const thinking = (text: string): QwenMateContentBlock => ({ type: 'thinking', thinking: text });
const text = (value: string): QwenMateContentBlock => ({ type: 'text', text: value });
const toolUse = (id: string, name: string, input: Record<string, unknown> = {}): QwenMateContentBlock => ({
  type: 'tool_use',
  id,
  name,
  input,
});
const toolResult = (isError = false): ToolResultBlock => ({
  type: 'tool_result',
  content: isError ? 'failed' : 'ok',
  is_error: isError,
});

describe('partitionTurnBlocks — four-state streaming-stable machine (R2-D3=A / R2-D4=A)', () => {
  it('phase 1: streaming [thinking, tool_use, text] never auto-collapses and does not flicker when the next tool arrives', () => {
    const transitional = [thinking('plan'), toolUse('t1', 'bash', { command: 'npm test' }), text('阶段性说明')];
    const streaming = partitionTurnBlocks(transitional, {
      findToolResult: () => toolResult(false),
      autoCollapseProcessEnabled: true,
      isMessageStreaming: true,
    });

    expect(streaming.hasProcess).toBe(true);
    expect(streaming.shouldAutoCollapse).toBe(false);
    expect(streaming.summaryState).toBe('running');
    expect(streaming.stats.totalSteps).toBe(2);
    // Trailing transitional text stays visible as streaming text below the pod.
    expect(streaming.finalAnswerBlocks).toEqual([transitional[2]]);

    // A second tool arrives: hasProcess stays locked true with zero flicker and
    // the transitional text naturally moves into the ordered process stream.
    const withSecondTool = [
      ...transitional,
      toolUse('t2', 'read_file', { file_path: 'a.ts' }),
    ];
    const stillStreaming = partitionTurnBlocks(withSecondTool, {
      findToolResult: () => toolResult(false),
      autoCollapseProcessEnabled: true,
      isMessageStreaming: true,
    });
    expect(stillStreaming.hasProcess).toBe(true);
    expect(stillStreaming.shouldAutoCollapse).toBe(false);
    expect(stillStreaming.summaryState).toBe('running');
    expect(stillStreaming.processBlocks).toEqual(withSecondTool);
    expect(stillStreaming.stats.totalSteps).toBe(3);
  });

  it('phase 2: collapsible exactly once on the settle frame when a final text answer exists', () => {
    const blocks = [
      thinking('plan'),
      toolUse('t1', 'bash', { command: 'npm test' }),
      text('阶段说明'),
      toolUse('t2', 'read_file', { file_path: 'a.ts' }),
      text('最终答案'),
    ];
    const streaming = partitionTurnBlocks(blocks, {
      findToolResult: () => toolResult(false),
      autoCollapseProcessEnabled: true,
      isMessageStreaming: true,
    });
    expect(streaming.hasProcess).toBe(true);
    expect(streaming.shouldAutoCollapse).toBe(false);
    expect(streaming.summaryState).toBe('running');

    const settled = partitionTurnBlocks(blocks, {
      findToolResult: () => toolResult(false),
      autoCollapseProcessEnabled: true,
      isMessageStreaming: false,
    });
    expect(settled.hasProcess).toBe(true);
    expect(settled.shouldAutoCollapse).toBe(true);
    expect(settled.summaryState).toBe('completed');
    expect(settled.stats.totalSteps).toBe(3);
    expect(settled.processBlocks).toEqual([blocks[0], blocks[1], blocks[2], blocks[3]]);
    expect(settled.finalAnswerBlocks).toEqual([blocks[4]]);
  });

  it('phase 3 (Stop): settled without final text and last tool succeeded auto-collapses as stopped', () => {
    const blocks = [thinking('plan'), toolUse('t1', 'bash', { command: 'npm test' })];
    const result = partitionTurnBlocks(blocks, {
      findToolResult: () => toolResult(false),
      autoCollapseProcessEnabled: true,
      isMessageStreaming: false,
    });

    expect(result.hasProcess).toBe(true);
    expect(result.shouldAutoCollapse).toBe(true);
    expect(result.summaryState).toBe('stopped');
    expect(result.processBlocks).toEqual(blocks);
    expect(result.finalAnswerBlocks).toEqual([]);
    expect(result.hasFatalErrorWithoutAnswer).toBe(false);
  });

  it('phase 3 (Stop mid-tool): a pending tool without result is still treated as user Stop, not failure', () => {
    const blocks = [thinking('plan'), toolUse('t1', 'bash', { command: 'npm test' })];
    const result = partitionTurnBlocks(blocks, {
      findToolResult: () => null,
      autoCollapseProcessEnabled: true,
      isMessageStreaming: false,
    });

    expect(result.hasProcess).toBe(true);
    expect(result.shouldAutoCollapse).toBe(true);
    expect(result.summaryState).toBe('stopped');
  });

  it('phase 3 (tool is_error): aborted turn stays expanded as failed pod and highlights the error row', () => {
    const blocks = [thinking('plan'), toolUse('t1', 'bash', { command: 'npm test' })];
    const result = partitionTurnBlocks(blocks, {
      findToolResult: () => toolResult(true),
      autoCollapseProcessEnabled: true,
      isMessageStreaming: false,
    });

    expect(result.hasProcess).toBe(true);
    expect(result.shouldAutoCollapse).toBe(false);
    expect(result.summaryState).toBe('failed');
    expect(result.hasFatalErrorWithoutAnswer).toBe(true);
    expect(result.processBlocks).toEqual(blocks);
    expect(result.finalAnswerBlocks).toEqual([]);
  });

  it('phase 3 (Stop during pure thinking without any tool) collapses as stopped', () => {
    const result = partitionTurnBlocks([thinking('plan only')], {
      findToolResult: () => null,
      autoCollapseProcessEnabled: true,
      isMessageStreaming: false,
    });
    expect(result.hasProcess).toBe(true);
    expect(result.shouldAutoCollapse).toBe(true);
    expect(result.summaryState).toBe('stopped');
  });

  it('phase 4: plain text-only messages render flat with no process pod', () => {
    const result = partitionTurnBlocks([text('just a reply')], {
      findToolResult: () => null,
      autoCollapseProcessEnabled: true,
      isMessageStreaming: false,
    });
    expect(result.hasProcess).toBe(false);
    expect(result.shouldAutoCollapse).toBe(false);
    expect(result.processBlocks).toEqual([text('just a reply')]);
    expect(result.finalAnswerBlocks).toEqual([]);
  });

  it('does not treat a whitespace-only text tail during streaming as a final answer', () => {
    const result = partitionTurnBlocks(
      [thinking('plan'), toolUse('t1', 'bash', { command: 'npm test' }), text('  \n\t')],
      { findToolResult: () => toolResult(false), isMessageStreaming: true },
    );
    expect(result.hasProcess).toBe(true);
    expect(result.shouldAutoCollapse).toBe(false);
    expect(result.finalAnswerBlocks).toEqual([]);
  });

  it('refuses to auto-collapse while a permission request is pending', () => {
    const blocks = [toolUse('t-pending', 'bash', { command: 'rm -rf tmp' }), text('done')];
    const result = partitionTurnBlocks(blocks, {
      findToolResult: () => null,
      hasPendingPermission: true,
      autoCollapseProcessEnabled: true,
      isMessageStreaming: false,
    });

    expect(result.hasProcess).toBe(true);
    expect(result.hasPendingPermissionGuard).toBe(true);
    expect(result.shouldAutoCollapse).toBe(false);
  });

  it('defaults collapsed for settled history turns and expands when auto-collapse is disabled', () => {
    const blocks = [thinking('history plan'), toolUse('t1', 'read_file', { file_path: 'a.ts' }), text('final')];

    const enabled = partitionTurnBlocks(blocks, {
      findToolResult: () => toolResult(false),
      autoCollapseProcessEnabled: true,
    });
    expect(enabled.hasProcess).toBe(true);
    expect(enabled.shouldAutoCollapse).toBe(true);
    expect(enabled.summaryState).toBe('completed');

    const disabled = partitionTurnBlocks(blocks, {
      findToolResult: () => toolResult(false),
      autoCollapseProcessEnabled: false,
    });
    expect(disabled.hasProcess).toBe(true);
    expect(disabled.shouldAutoCollapse).toBe(false);
    expect([...disabled.processBlocks, ...disabled.finalAnswerBlocks]).toEqual(blocks);
  });

  it('honors autoCollapseProcessEnabled=false for a stopped turn', () => {
    const result = partitionTurnBlocks(
      [thinking('plan'), toolUse('t1', 'bash', { command: 'echo hi' })],
      { findToolResult: () => toolResult(false), autoCollapseProcessEnabled: false },
    );
    expect(result.summaryState).toBe('stopped');
    expect(result.shouldAutoCollapse).toBe(false);
  });

  it('collapses a completed turn with intermediate retries and reports the retry badge', () => {
    const blocks = [
      thinking('plan'),
      toolUse('t-fail', 'bash', { command: 'npm test' }),
      toolUse('t-ok', 'grep', { pattern: 'x' }),
      text('final answer'),
    ];
    const result = partitionTurnBlocks(blocks, {
      findToolResult: (id) => (id === 't-fail' ? toolResult(true) : toolResult(false)),
      autoCollapseProcessEnabled: true,
      isMessageStreaming: false,
    });

    expect(result.hasProcess).toBe(true);
    expect(result.shouldAutoCollapse).toBe(true);
    expect(result.summaryState).toBe('completed');
    expect(result.stats.hasRetry).toBe(true);
  });

  it('keeps transitional text between tools inside processBlocks in original order', () => {
    const blocks = [
      thinking('plan'),
      text('let me inspect'),
      toolUse('t1', 'edit', { file_path: 'a.ts' }),
      text('final answer'),
    ];
    const result = partitionTurnBlocks(blocks, { findToolResult: () => toolResult(false) });

    expect(result.hasProcess).toBe(true);
    expect(result.processBlocks).toEqual([blocks[0], blocks[1], blocks[2]]);
    expect(result.finalAnswerBlocks).toEqual([blocks[3]]);
    expect(result.stats.totalSteps).toBe(2);
    expect(result.stats.thinkingCount).toBe(1);
    expect(result.stats.editCount).toBe(1);
  });

  it('classifies category counts correctly', () => {
    const blocks = [
      thinking('one'),
      thinking('two'),
      toolUse('t1', 'run_shell_command', { command: 'ls' }),
      toolUse('t2', 'read_file', { file_path: 'a' }),
      toolUse('t3', 'grep', { pattern: 'needle' }),
      toolUse('t4', 'edit_file', { file_path: 'a' }),
      toolUse('t5', 'webfetch', { url: 'https://example.com' }),
      text('final'),
    ];
    const findToolResult = vi.fn(() => toolResult(false));
    const result = partitionTurnBlocks(blocks, {
      findToolResult,
      autoCollapseProcessEnabled: true,
    });

    expect(result.stats).toEqual({
      totalSteps: 7,
      thinkingCount: 2,
      commandCount: 1,
      editCount: 1,
      readSearchCount: 2,
      hasRetry: false,
    });
  });
});
