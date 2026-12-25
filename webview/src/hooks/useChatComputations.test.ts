import { describe, expect, it } from 'vitest';
import type { QwenMateContentBlock, QwenMateMessage } from '../types';
import { sliceLatestConversationTurn } from '../utils/turnScope';
import {
  isCommandEchoFrame,
  mergeConsecutiveAssistantMessages,
  normalizeBlocks,
  shouldShowMessage,
} from '../utils/messageUtils';
import { deriveSessionTitle, deriveTodosForTurn } from './useChatComputations';

interface TestMessage extends QwenMateMessage {
  __blocks?: QwenMateContentBlock[];
}

const getContentBlocks = (message: QwenMateMessage): QwenMateContentBlock[] =>
  (message as TestMessage).__blocks ?? [];

const user = (content: string): QwenMateMessage => ({ type: 'user', content });

const assistant = (blocks: QwenMateContentBlock[]): QwenMateMessage =>
  ({ type: 'assistant', __blocks: blocks }) as TestMessage;

const toolUse = (id: string, name: string, input: Record<string, unknown>): QwenMateContentBlock =>
  ({ type: 'tool_use', id, name, input });

describe('deriveTodosForTurn', () => {
  it('does not carry a completed plan into a new user turn', () => {
    const messages = [
      user('previous request'),
      assistant([
        toolUse('plan-1', 'update_plan', {
          plan: Array.from({ length: 5 }, (_, index) => ({
            step: `Previous step ${index + 1}`,
            status: 'completed',
          })),
        }),
      ]),
      user('Only answer OK'),
    ];

    const latestTurn = sliceLatestConversationTurn(messages);
    expect(deriveTodosForTurn(latestTurn, getContentBlocks, true, 'qwen')).toEqual([]);
  });

  it('shows the latest plan created in the current turn', () => {
    const messages = [
      user('previous request'),
      assistant([toolUse('old-plan', 'update_plan', {
        plan: [{ step: 'Old step', status: 'completed' }],
      })]),
      user('new request'),
      assistant([toolUse('new-plan', 'update_plan', {
        plan: [
          { step: 'First', status: 'in_progress' },
          { step: 'Second', status: 'pending' },
          { step: 'Third', status: 'pending' },
        ],
      })]),
    ];

    const latestTurn = sliceLatestConversationTurn(messages);
    expect(deriveTodosForTurn(latestTurn, getContentBlocks, true, 'qwen')).toEqual([
      { content: 'First', status: 'in_progress' },
      { content: 'Second', status: 'pending' },
      { content: 'Third', status: 'pending' },
    ]);
  });

  it('does not carry completed structured tasks into a new user turn', () => {
    const messages = [
      user('previous request'),
      assistant([toolUse('task-create-1', 'TaskCreate', { subject: 'Previous task' })]),
      {
        type: 'user',
        raw: {
          content: [{
            type: 'tool_result',
            tool_use_id: 'task-create-1',
            content: 'Task #1 created successfully',
          }],
        },
      } as QwenMateMessage,
      assistant([toolUse('task-update-1', 'TaskUpdate', { taskId: '1', status: 'completed' })]),
      user('Only answer OK'),
    ];

    const latestTurn = sliceLatestConversationTurn(messages);
    expect(deriveTodosForTurn(latestTurn, getContentBlocks, true, 'qwen')).toEqual([]);
  });

  it('keeps earlier todos when the full transcript is scoped (settled history replay)', () => {
    // Non-streaming scope feeds the WHOLE transcript to deriveTodosForTurn, so an
    // earlier turn's plan survives even when the last turn has no task tool —
    // exactly what a resumed history session needs to render its task list.
    const messages = [
      user('previous request'),
      assistant([toolUse('old-plan', 'update_plan', {
        plan: [
          { step: 'Kept step', status: 'completed' },
          { step: 'In-flight step', status: 'in_progress' },
        ],
      })]),
      user('Only answer OK'),
    ];

    expect(deriveTodosForTurn(messages, getContentBlocks, false, 'qwen')).toEqual([
      { content: 'Kept step', status: 'completed' },
      { content: 'In-flight step', status: 'completed' },
    ]);
  });

  it('lets structured tasks survive an empty TodoWrite snapshot', () => {
    const messages = [
      user('implement the fix'),
      assistant([toolUse('legacy-todos', 'TodoWrite', {
        todos: [{ content: 'Legacy task', status: 'in_progress' }],
      })]),
      assistant([toolUse('task-create-1', 'TaskCreate', { subject: 'Review implementation' })]),
      {
        type: 'user',
        raw: {
          content: [{
            type: 'tool_result',
            tool_use_id: 'task-create-1',
            content: 'Task #1 created successfully',
          }],
        },
      } as QwenMateMessage,
      assistant([toolUse('empty-todos', 'TodoWrite', { todos: [] })]),
    ];

    expect(deriveTodosForTurn(messages, getContentBlocks, false, 'qwen')).toEqual([
      { id: '1', content: 'Review implementation', status: 'pending' },
    ]);
  });
});

describe('deriveSessionTitle', () => {
  const messageText = (message: QwenMateMessage) => message.content ?? '';
  const derive = (overrides: Partial<Parameters<typeof deriveSessionTitle>[0]> = {}) => deriveSessionTitle({
    customSessionTitle: null,
    restoredSessionTitle: null,
    currentSessionId: null,
    messages: [],
    fallbackTitle: 'New Session',
    getMessageText: messageText,
    ...overrides,
  });

  it('prefers a user-set custom title over every other source', () => {
    expect(derive({
      customSessionTitle: 'Renamed by hand',
      restoredSessionTitle: { sessionId: 's1', title: 'CLI title' },
      currentSessionId: 's1',
      messages: [user('first prompt')],
    })).toBe('Renamed by hand');
  });

  it('prefers the CLI title of the session on screen over prompt derivation', () => {
    expect(derive({
      restoredSessionTitle: { sessionId: 's1', title: 'CLI title' },
      currentSessionId: 's1',
      messages: [user('mid-conversation prompt')],
    })).toBe('CLI title');
  });

  it('ignores a CLI title belonging to another session', () => {
    expect(derive({
      restoredSessionTitle: { sessionId: 'other', title: 'CLI title' },
      currentSessionId: 's1',
      messages: [user('first prompt')],
    })).toBe('first prompt');
  });

  it('falls back to the new-session label when nothing can title the session', () => {
    expect(derive({ messages: [{ type: 'assistant', content: 'hi' }] })).toBe('New Session');
  });

  it('skips tool-result carriers so a paginated page never titles from a tool row', () => {
    // The carrier's rendered text is not the "[tool_result]" marker, so only the
    // raw block type identifies it.
    const carrier: QwenMateMessage = {
      type: 'user',
      content: 'Bash tool output preview',
      raw: { message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } },
    };
    expect(derive({ messages: [carrier, user('real prompt')] })).toBe('real prompt');
  });

  it('skips meta rows and internal XML wrappers', () => {
    expect(derive({
      messages: [
        { type: 'user', content: 'caveat', raw: { isMeta: true } } as QwenMateMessage,
        user('<local-command-caveat>noise</local-command-caveat>'),
        user('real prompt'),
      ],
    })).toBe('real prompt');
  });

  it('keeps a long single-sentence prompt intact for flexible CSS ellipsis', () => {
    expect(derive({ messages: [user('abcdefghijklmnopqrstuvwxyz')] })).toBe('abcdefghijklmnopqrstuvwxyz');
  });

  it('strips @path file reference tokens before taking the natural-language title', () => {
    expect(derive({
      messages: [user('@D:\\Code\\Java\\app\\src\\Main.java 请帮我检查这段代码的线程安全问题')],
    })).toBe('请帮我检查这段代码的线程安全问题');
    expect(derive({
      messages: [user('@/repo/src/index.ts fix the build error please')],
    })).toBe('fix the build error please');
    expect(derive({
      messages: [user('@"C:\\My Docs\\design notes.md" 总结一下这份设计文档')],
    })).toBe('总结一下这份设计文档');
  });

  it('takes only the first sentence of the cleaned natural language', () => {
    expect(derive({
      messages: [user('@a.png 请修复登录问题。另外顺便看看注册流程')],
    })).toBe('请修复登录问题。');
  });

  it('falls back to the short file name when the prompt contains only @file references', () => {
    expect(derive({
      messages: [user('@D:\\Assets\\Screenshots\\a.png')],
    })).toBe('@a.png');
    expect(derive({
      messages: [user('@a.png')],
    })).toBe('@a.png');
  });
});

describe('R2 cross-turn assistant merge guard (turnIndex)', () => {
  const normalize = () => [{ type: 'text', text: 'x' }] as QwenMateContentBlock[];

  it('never merges adjacent assistant messages carrying different turnIndex values (no user row between)', () => {
    const messages = [
      { type: 'assistant', turnIndex: 0, content: 'first turn answer' },
      { type: 'assistant', turnIndex: 1, content: 'second turn answer' },
    ] as QwenMateMessage[];

    const merged = mergeConsecutiveAssistantMessages(messages, normalize);
    expect(merged).toHaveLength(2);
    expect(merged[0].content).toBe('first turn answer');
    expect(merged[1].content).toBe('second turn answer');
  });

  it('reads turnIndex from the raw payload written by the Java transcript parser', () => {
    const messages = [
      { type: 'assistant', content: 'raw first', raw: { content: [], turnIndex: 3 } },
      { type: 'assistant', content: 'raw second', raw: { content: [], turnIndex: 4 } },
    ] as QwenMateMessage[];

    expect(mergeConsecutiveAssistantMessages(messages, normalize)).toHaveLength(2);
  });

  it('still merges adjacent assistant fragments that share the same turnIndex', () => {
    const messages = [
      { type: 'assistant', turnIndex: 2, content: 'part one' },
      { type: 'assistant', turnIndex: 2, content: 'part two' },
    ] as QwenMateMessage[];

    const merged = mergeConsecutiveAssistantMessages(messages, normalize);
    expect(merged).toHaveLength(1);
  });
});

describe('R2 command echo frame filter (exact wrapper structure)', () => {
  const t = ((key: string) => key) as any;

  it('keeps natural-language prompts that merely mention a CLI frame tag in prose', () => {
    expect(isCommandEchoFrame('请检查 <command-args> 解析逻辑')).toBe(false);
    expect(isCommandEchoFrame('why does <local-command-stdout> show up in history?')).toBe(false);
    expect(isCommandEchoFrame('<command-args> 开头但不闭合的自然语言')).toBe(false);

    const blocks = normalizeBlocks('请检查 <command-args> 解析逻辑', (text) => text, t);
    expect(blocks).toHaveLength(1);
    expect(blocks?.[0]).toEqual({ type: 'text', text: '请检查 <command-args> 解析逻辑' });
  });

  it('still filters pure wrapped CLI command echo frames', () => {
    expect(isCommandEchoFrame('<command-name>/compress</command-name>')).toBe(true);
    expect(isCommandEchoFrame('<local-command-stdout>hello</local-command-stdout>')).toBe(true);
    expect(isCommandEchoFrame('<command-name>/compress</command-name>\n<command-args></command-args>')).toBe(true);
    expect(isCommandEchoFrame('<local-command-stderr>oops</local-command-stderr>')).toBe(true);

    expect(normalizeBlocks(
      { type: 'user', content: '<command-name>/compress</command-name>' },
      (text) => text,
      t,
    )).toBeNull();
  });

  it('keeps shouldShowMessage visible for human prompts containing frame-tag substrings', () => {
    const humanPrompt: QwenMateMessage = { type: 'user', content: '检查 <command-args> 解析逻辑' };
    expect(shouldShowMessage(humanPrompt, (m) => m.content ?? '', () => null, t)).toBe(true);
  });
});
