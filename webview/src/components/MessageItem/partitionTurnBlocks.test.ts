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

describe('partitionTurnBlocks', () => {
  it('keeps the process flat while executing (tail is tool_use with no final text)', () => {
    const blocks = [thinking('plan'), toolUse('t1', 'bash', { command: 'npm test' })];
    const result = partitionTurnBlocks(blocks, {
      findToolResult: () => null,
      autoCollapseProcessEnabled: true,
    });

    expect(result.hasProcess).toBe(false);
    expect(result.processBlocks).toEqual(blocks);
    expect(result.finalAnswerBlocks).toEqual([]);
    expect(result.shouldAutoCollapse).toBe(false);
  });

  it('splits and auto-collapses on the first non-whitespace final text character', () => {
    const blocks = [thinking('plan'), toolUse('t1', 'bash', { command: 'npm test' }), text('  \n\t')];
    const whitespaceOnly = partitionTurnBlocks(blocks, { findToolResult: () => toolResult(false) });
    expect(whitespaceOnly.hasProcess).toBe(false);
    expect(whitespaceOnly.shouldAutoCollapse).toBe(false);

    const streamingFirstChar = partitionTurnBlocks(
      [thinking('plan'), toolUse('t1', 'bash', { command: 'npm test' }), text('  H')],
      { findToolResult: () => toolResult(false) },
    );
    expect(streamingFirstChar.hasProcess).toBe(true);
    expect(streamingFirstChar.processBlocks).toHaveLength(2);
    expect(streamingFirstChar.finalAnswerBlocks).toHaveLength(1);
    expect(streamingFirstChar.finalAnswerBlocks[0]).toEqual(text('  H'));
    expect(streamingFirstChar.shouldAutoCollapse).toBe(true);
  });

  it('keeps transitional text between tools inside processBlocks', () => {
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

  it('refuses to auto-collapse while a permission request is pending', () => {
    const blocks = [toolUse('t-pending', 'bash', { command: 'rm -rf tmp' }), text('done')];
    const result = partitionTurnBlocks(blocks, {
      findToolResult: () => null,
      hasPendingPermission: true,
      autoCollapseProcessEnabled: true,
    });

    expect(result.hasProcess).toBe(true);
    expect(result.hasPendingPermissionGuard).toBe(true);
    expect(result.shouldAutoCollapse).toBe(false);
  });

  it('defaults collapsed for history turns and expands when auto-collapse is disabled', () => {
    const blocks = [thinking('history plan'), toolUse('t1', 'read_file', { file_path: 'a.ts' }), text('final')];

    const enabled = partitionTurnBlocks(blocks, {
      findToolResult: () => toolResult(false),
      autoCollapseProcessEnabled: true,
    });
    expect(enabled.hasProcess).toBe(true);
    expect(enabled.shouldAutoCollapse).toBe(true);

    const disabled = partitionTurnBlocks(blocks, {
      findToolResult: () => toolResult(false),
      autoCollapseProcessEnabled: false,
    });
    expect(disabled.hasProcess).toBe(true);
    expect(disabled.shouldAutoCollapse).toBe(false);
    expect([...disabled.processBlocks, ...disabled.finalAnswerBlocks]).toEqual(blocks);
  });

  it('keeps an aborted turn without a final answer expanded when an is_error tool exists', () => {
    const blocks = [thinking('plan'), toolUse('t1', 'bash', { command: 'npm test' })];
    const result = partitionTurnBlocks(blocks, {
      findToolResult: () => toolResult(true),
      autoCollapseProcessEnabled: true,
    });

    expect(result.hasProcess).toBe(false);
    expect(result.hasFatalErrorWithoutAnswer).toBe(true);
    expect(result.shouldAutoCollapse).toBe(false);
  });

  it('collapses a turn with intermediate retries and reports the retry badge', () => {
    const blocks = [
      thinking('plan'),
      toolUse('t-fail', 'bash', { command: 'npm test' }),
      toolUse('t-ok', 'grep', { pattern: 'x' }),
      text('final answer'),
    ];
    const result = partitionTurnBlocks(blocks, {
      findToolResult: (id) => (id === 't-fail' ? toolResult(true) : toolResult(false)),
      autoCollapseProcessEnabled: true,
    });

    expect(result.hasProcess).toBe(true);
    expect(result.shouldAutoCollapse).toBe(true);
    expect(result.stats.hasRetry).toBe(true);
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
