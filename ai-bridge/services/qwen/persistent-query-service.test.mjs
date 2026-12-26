import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  consumeQueryStream,
  requestPermissionFromJava,
  requestAskUserAnswers,
  buildCanUseTool,
  shouldRetryWithoutResume,
  normalizeReasoningEffort,
  resolveQueryEffortAndEnv,
  sendMessagePersistent,
  __setPersistentQueryTestHooks,
} from './persistent-query-service.js';
import {
  __setSessionTitleTestHooks,
  resetTitleTriggerStateForTests,
} from '../session-title-service.js';
import {
  clearCompletedTurnContextForTests,
  getCompletedTurnContext,
  generateFollowupSuggestion,
} from '../followup-suggestion-service.js';


/** Run consumeQueryStream while capturing every stdout line it emits. */
async function captureMarkers(messageFactory) {
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => {
    lines.push(args.join(' '));
  };
  try {
    const outcome = await consumeQueryStream(messageFactory(), 'sess-test');
    return { lines, outcome };
  } finally {
    console.log = originalLog;
  }
}

async function* toAsyncIterable(messages) {
  for (const message of messages) {
    yield message;
  }
}

test('forwards text and thinking deltas from stream_event messages', async () => {
  const { lines, outcome } = await captureMarkers(() => toAsyncIterable([
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } } },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'lo' } } },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hmm' } } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Hello' }] } },
    { type: 'result', subtype: 'success', is_error: false, result: 'Hello', usage: { input_tokens: 1, output_tokens: 2 } },
  ]));

  assert.equal(outcome.success, true);
  assert.ok(lines.some((line) => line.startsWith('[CONTENT_DELTA]') && line.includes('"Hel"')),
    'first text delta must be emitted');
  assert.ok(lines.some((line) => line.startsWith('[CONTENT_DELTA]') && line.includes('"lo"')),
    'second text delta must be emitted');
  assert.ok(lines.some((line) => line.startsWith('[THINKING_DELTA]') && line.includes('"hmm"')),
    'thinking delta must be emitted');
  assert.ok(lines.includes('[STREAM_END]'),
    'a streamed turn must end with [STREAM_END] instead of relying on the onComplete fallback');

  // hasStreamEvents suppresses the final-text fallback, so the result text is
  // not re-emitted as a duplicate assistant snapshot on top of the real one.
  const assistantSnapshots = lines.filter((line) => line.startsWith('[MESSAGE]') && line.includes('"role":"assistant"'));
  assert.equal(assistantSnapshots.length, 1);
});

test('emits tool_result blocks with the SDK snake_case tool_use_id', async () => {
  const { lines } = await captureMarkers(() => toAsyncIterable([
    {
      type: 'user',
      message: {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'call_123', content: 'ok', is_error: false },
          { type: 'tool_result', tool_use_id: 'call_456', content: 'boom', is_error: true },
        ],
      },
    },
    { type: 'result', subtype: 'success', is_error: false, result: 'done' },
  ]));

  const toolResultMessages = lines
    .filter((line) => line.startsWith('[MESSAGE]'))
    .map((line) => JSON.parse(line.slice('[MESSAGE] '.length)))
    .filter((msg) => Array.isArray(msg.message?.content)
      && msg.message.content.some((block) => block.type === 'tool_result'));

  assert.equal(toolResultMessages.length, 2);
  const blocks = toolResultMessages.map((msg) => msg.message.content.find((b) => b.type === 'tool_result'));
  assert.equal(blocks[0].tool_use_id, 'call_123');
  assert.equal(blocks[0].is_error, false);
  assert.equal(blocks[1].tool_use_id, 'call_456');
  assert.equal(blocks[1].is_error, true, 'SDK is_error must survive the round trip');
});

test('keeps the legacy result-text fallback when no partial stream occurred', async () => {
  const { lines, outcome } = await captureMarkers(() => toAsyncIterable([
    { type: 'result', subtype: 'success', is_error: false, result: 'final answer' },
  ]));

  assert.equal(outcome.success, true);
  const assistantSnapshots = lines
    .filter((line) => line.startsWith('[MESSAGE]'))
    .map((line) => JSON.parse(line.slice('[MESSAGE] '.length)))
    .filter((msg) => msg.message?.role === 'assistant');
  assert.equal(assistantSnapshots.length, 1);
  const textBlock = assistantSnapshots[0].message.content.find((block) => block.type === 'text');
  assert.equal(textBlock?.text, 'final answer');
  assert.ok(!lines.includes('[STREAM_END]'), 'non-streamed turns keep the onComplete fallback path');
});

test('emits the runtime slash-command list from the system init message', async () => {
  const { lines } = await captureMarkers(() => toAsyncIterable([
    {
      type: 'system',
      subtype: 'init',
      session_id: 'sess-init',
      slash_commands: ['compress', 'resume', 'help'],
    },
    { type: 'result', subtype: 'success', is_error: false, result: 'ok' },
  ]));

  const marker = lines.find((line) => line.startsWith('[SLASH_COMMANDS]'));
  assert.ok(marker, 'the runtime command list must be forwarded to Java');
  assert.deepEqual(JSON.parse(marker.slice('[SLASH_COMMANDS]'.length)), ['compress', 'resume', 'help']);
  assert.ok(lines.includes('[SESSION_ID] sess-init'), 'session id still forwarded from the same message');
});

test('omits the marker when the CLI reports no slash commands', async () => {
  const { lines } = await captureMarkers(() => toAsyncIterable([
    { type: 'system', subtype: 'init', session_id: 'sess-init' },
    { type: 'result', subtype: 'success', is_error: false, result: 'ok' },
  ]));

  assert.ok(!lines.some((line) => line.startsWith('[SLASH_COMMANDS]')));
});

// ─── Resume-crash recovery (slash-command turns never write a session file) ───

test('retries without resume when the CLI dies before initialize', () => {
  const error = new Error('CLI process exited with code 1');
  assert.equal(shouldRetryWithoutResume(error, { resume: 'sess-1', sawAnyMessage: false }), true);
});

test('does not retry a fresh turn (nothing to resume)', () => {
  const error = new Error('CLI process exited with code 1');
  assert.equal(shouldRetryWithoutResume(error, { resume: undefined, sawAnyMessage: false }), false);
});

test('does not retry after any message arrived (mid-turn crash may have side effects)', () => {
  const error = new Error('CLI process exited with code 1');
  assert.equal(shouldRetryWithoutResume(error, { resume: 'sess-1', sawAnyMessage: true }), false);
});

test('does not retry unrelated errors', () => {
  assert.equal(
    shouldRetryWithoutResume(new Error('Query aborted by user'), { resume: 'sess-1', sawAnyMessage: false }),
    false,
  );
  assert.equal(
    shouldRetryWithoutResume(new Error('Control request timeout: initialize'), { resume: 'sess-1', sawAnyMessage: false }),
    false,
  );
});

test('matches a signal-terminated transport too', () => {
  assert.equal(
    shouldRetryWithoutResume(new Error('CLI process terminated by signal SIGSEGV'), { resume: 'sess-1', sawAnyMessage: false }),
    true,
  );
});

// ─── Attachment handling lives in attachment-files.test.mjs ───

// ─── File-IPC approval flow (Node writes request, polls response) ───

const PERMISSION_ENV_KEYS = [
  'QWEN_MATE_PERMISSION_DIR',
  'QWEN_MATE_SESSION_ID',
  'QWEN_MATE_PERMISSION_SAFETY_NET_MS',
];

function withPermissionEnv(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perm-svc-'));
  const saved = Object.fromEntries(PERMISSION_ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.QWEN_MATE_PERMISSION_DIR = dir;
  process.env.QWEN_MATE_SESSION_ID = 'sess-test';
  // Short safety net: the fallback timer would otherwise keep the runner alive.
  process.env.QWEN_MATE_PERMISSION_SAFETY_NET_MS = '5000';
  t.after(() => {
    for (const key of PERMISSION_ENV_KEYS) {
      if (saved[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = saved[key];
      }
    }
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function findRequestId(dir) {
  const file = readdirSync(dir).find((name) => name.startsWith('request-sess-test-') && name.endsWith('.json'));
  assert.ok(file, 'a request file must be written for Java to pick up');
  return file.slice('request-sess-test-'.length, -'.json'.length);
}

function findAskRequestId(dir) {
  const file = readdirSync(dir).find(
    (name) => name.startsWith('ask-user-question-sess-test-')
      && !name.startsWith('ask-user-question-response-')
      && name.endsWith('.json'),
  );
  assert.ok(file, 'an ask-user-question request file must be written for Java to pick up');
  return file.slice('ask-user-question-sess-test-'.length, -'.json'.length);
}

test('requestPermissionFromJava writes a request file and resolves allow when Java answers', async (t) => {
  const dir = withPermissionEnv(t);
  const input = { command: 'ls' };

  const pending = requestPermissionFromJava('Bash', input, { cwd: 'D:/Code' });

  const requestId = findRequestId(dir);
  const body = JSON.parse(readFileSync(join(dir, `request-sess-test-${requestId}.json`), 'utf8'));
  assert.equal(body.requestId, requestId);
  assert.equal(body.toolName, 'Bash');
  assert.deepEqual(body.inputs, input);
  assert.equal(body.cwd, 'D:/Code');

  writeFileSync(join(dir, `response-sess-test-${requestId}.json`), JSON.stringify({ allow: true }), 'utf8');

  assert.deepEqual(await pending, { behavior: 'allow', updatedInput: input });
  assert.deepEqual(readdirSync(dir), [], 'both IPC files must be consumed');
});

test('requestPermissionFromJava denies when Java answers false', async (t) => {
  const dir = withPermissionEnv(t);

  const pending = requestPermissionFromJava('Bash', { command: 'rm -rf /' });
  const requestId = findRequestId(dir);
  writeFileSync(join(dir, `response-sess-test-${requestId}.json`), JSON.stringify({ allow: false }), 'utf8');

  const decision = await pending;
  assert.equal(decision.behavior, 'deny');
  assert.equal(decision.message, 'Denied by user');
});

test('requestPermissionFromJava denies fast when the IPC env is unavailable', async (t) => {
  const saved = process.env.QWEN_MATE_PERMISSION_DIR;
  delete process.env.QWEN_MATE_PERMISSION_DIR;
  t.after(() => {
    if (saved !== undefined) {
      process.env.QWEN_MATE_PERMISSION_DIR = saved;
    }
  });

  const decision = await requestPermissionFromJava('Bash', { command: 'ls' });
  assert.equal(decision.behavior, 'deny');
  assert.match(decision.message, /Permission bridge unavailable/);
});

test('aborting the turn denies the pending request and removes its files', async (t) => {
  const dir = withPermissionEnv(t);
  const controller = new AbortController();

  const pending = requestPermissionFromJava('Bash', { command: 'ls' }, { signal: controller.signal });
  findRequestId(dir);
  controller.abort();

  const decision = await pending;
  assert.equal(decision.behavior, 'deny');
  assert.equal(decision.message, 'Request cancelled');
  assert.deepEqual(readdirSync(dir), [], 'an aborted turn must leave no ghost dialog behind');
});

// ─── AskUserQuestion answer collection (file IPC) ───

const SAMPLE_QUESTIONS = [
  {
    question: '你倾向哪种实现方案？',
    header: '推送方案',
    options: [{ label: 'WebSocket', description: '长连接' }, { label: 'SSE', description: '单向推送' }],
    multiSelect: false,
  },
  {
    question: '本次范围？',
    header: '范围',
    options: [{ label: '全部', description: '全量实现' }, { label: '一半', description: '部分实现' }],
    multiSelect: false,
  },
];

test('buildCanUseTool routes ask_user_question to the answer dialog even in yolo mode', async (t) => {
  const dir = withPermissionEnv(t);
  const canUseTool = buildCanUseTool({ permissionMode: 'yolo', cwd: 'D:/Code' });
  const input = { questions: SAMPLE_QUESTIONS };

  const pending = canUseTool('ask_user_question', input);

  const requestId = findAskRequestId(dir);
  const body = JSON.parse(readFileSync(join(dir, `ask-user-question-sess-test-${requestId}.json`), 'utf8'));
  assert.equal(body.toolName, 'ask_user_question');
  assert.deepEqual(body.questions, SAMPLE_QUESTIONS);
  assert.equal(body.cwd, 'D:/Code');

  // The GUI keys answers by question text; the bridge must hand the CLI
  // decimal index keys or execute() drops them as "No valid answers".
  writeFileSync(
    join(dir, `ask-user-question-response-sess-test-${requestId}.json`),
    JSON.stringify({ answers: { [SAMPLE_QUESTIONS[0].question]: 'WebSocket' } }),
    'utf8',
  );

  const decision = await pending;
  assert.equal(decision.behavior, 'allow');
  assert.deepEqual(decision.updatedInput, { questions: SAMPLE_QUESTIONS, answers: { '0': 'WebSocket' } });
  assert.deepEqual(readdirSync(dir), [], 'both IPC files must be consumed');
});

test('requestAskUserAnswers keeps valid index keys and flattens multi-select arrays', async (t) => {
  const dir = withPermissionEnv(t);
  const input = { questions: SAMPLE_QUESTIONS };

  const pending = requestAskUserAnswers('ask_user_question', input, { cwd: 'D:/Code' });
  const requestId = findAskRequestId(dir);
  writeFileSync(
    join(dir, `ask-user-question-response-sess-test-${requestId}.json`),
    JSON.stringify({
      answers: { '0': 'SSE', '1': ['全部', '一半'], 2: 'orphan', 9: 'out-of-range', bad: 'text' },
    }),
    'utf8',
  );

  const decision = await pending;
  assert.equal(decision.behavior, 'allow');
  assert.deepEqual(decision.updatedInput.answers, { '0': 'SSE', '1': '全部, 一半' });
});

test('requestAskUserAnswers denies fast when the IPC env is unavailable', async (t) => {
  const saved = process.env.QWEN_MATE_PERMISSION_DIR;
  delete process.env.QWEN_MATE_PERMISSION_DIR;
  t.after(() => {
    if (saved !== undefined) {
      process.env.QWEN_MATE_PERMISSION_DIR = saved;
    }
  });

  const decision = await requestAskUserAnswers('ask_user_question', { questions: SAMPLE_QUESTIONS });
  assert.equal(decision.behavior, 'deny');
  assert.match(decision.message, /Permission bridge unavailable/);
});

test('aborting the turn denies the pending ask and removes its files', async (t) => {
  const dir = withPermissionEnv(t);
  const controller = new AbortController();

  const pending = requestAskUserAnswers('ask_user_question', { questions: SAMPLE_QUESTIONS }, { signal: controller.signal });
  findAskRequestId(dir);
  controller.abort();

  const decision = await pending;
  assert.equal(decision.behavior, 'deny');
  assert.equal(decision.message, 'Request cancelled');
  assert.deepEqual(readdirSync(dir), [], 'an aborted ask must leave no ghost dialog behind');
});

// ─── Reasoning effort tiers (must match the CLI/SDK enum exactly) ───

test('normalizeReasoningEffort accepts every Qwen Code tier verbatim', () => {
  for (const tier of ['low', 'medium', 'high', 'xhigh', 'max']) {
    assert.equal(normalizeReasoningEffort(tier), tier);
  }
});

test('normalizeReasoningEffort drops values the SDK zod enum would reject', () => {
  for (const bad of ['none', 'HIGH', ' xhigh', '', undefined, null, 42]) {
    assert.equal(normalizeReasoningEffort(bad), undefined,
      `value ${JSON.stringify(bad)} must not reach options.effort`);
  }
});

// ─── Thinking switch closure: default tier + system-defaults synthesis ───

function makeQwenMateDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'qwen-thinking-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("normalizeReasoningEffort('default') yields no explicit tier", () => {
  assert.equal(normalizeReasoningEffort('default'), undefined,
    "'default' has no SDK enum member, so it must never reach options.effort");
});

test('resolveQueryEffortAndEnv drops the default tier instead of forwarding it', (t) => {
  const qwenMateDir = makeQwenMateDir(t);

  const { effort } = resolveQueryEffortAndEnv({
    reasoningEffort: 'default',
    disableThinking: false,
    qwenMateDir,
  });

  assert.equal(effort, undefined);
});

test('disableThinking wins over a forwarded tier and turns thinking off via system defaults', (t) => {
  const qwenMateDir = makeQwenMateDir(t);

  const { effort, env } = resolveQueryEffortAndEnv({
    reasoningEffort: 'xhigh',
    disableThinking: true,
    qwenMateDir,
  });

  assert.equal(effort, undefined, 'a thinking-off turn must never leak a tier into options.effort');
  assert.ok(env?.QWEN_CODE_SYSTEM_DEFAULTS_PATH, 'a thinking-off turn must inject system defaults');
  const overrides = JSON.parse(readFileSync(env.QWEN_CODE_SYSTEM_DEFAULTS_PATH, 'utf8'));
  assert.equal(overrides.model?.reasoningEffort, 'none');
});

test('a thinking-on turn keeps its tier and injects no model fragment', (t) => {
  const qwenMateDir = makeQwenMateDir(t);

  const { effort, env } = resolveQueryEffortAndEnv({
    reasoningEffort: 'medium',
    disableThinking: false,
    qwenMateDir,
  });

  assert.equal(effort, 'medium');
  assert.ok(env?.QWEN_CODE_SYSTEM_DEFAULTS_PATH);
  const overrides = JSON.parse(readFileSync(env.QWEN_CODE_SYSTEM_DEFAULTS_PATH, 'utf8'));
  assert.equal('model' in overrides, false, 'thinking is ON, so no model key may be injected');
});

// ─── End-to-end title chain: sendMessagePersistent -> askOneShot ───

function fakeQwenSdk(messages) {
  return {
    query: () => (async function* stream() {
      for (const message of messages) yield message;
    })(),
  };
}

function withTimeout(promise, ms = 3000) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timed out waiting for callback')), ms)),
  ]);
}

test('first turn forwards deepseek-chat, cwd and disableThinking to askOneShot', async (t) => {
  resetTitleTriggerStateForTests();
  let captured = null;
  let resolveAsked;
  const asked = new Promise((resolve) => { resolveAsked = resolve; });

  t.after(() => {
    __setPersistentQueryTestHooks({});
    __setSessionTitleTestHooks({});
    resetTitleTriggerStateForTests();
  });

  __setPersistentQueryTestHooks({
    longLived: false,
    loadSdk: async () => fakeQwenSdk([
      { type: 'system', subtype: 'init', session_id: 'sess-title-chain' },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '已排查完成' }] } },
      { type: 'result', subtype: 'success', is_error: false, result: '已排查完成' },
    ]),
  });
  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: { getAiTitle: () => null, setAiTitle: () => true },
    askOneShot: async (options) => {
      captured = options;
      resolveAsked();
      return '{"title":"排查页面配色冲突"}';
    },
  });

  const originalLog = console.log;
  console.log = () => {};
  try {
    await sendMessagePersistent({
      message: '@D:/Code/Java/jetbrains-qc-gui/foo.png 帮我排查这个页面的配色冲突',
      cwd: 'D:/work/custom-project',
      model: 'deepseek-chat',
      permissionMode: 'default',
      promptId: 'turn-title-1',
    });
    await withTimeout(asked);
  } finally {
    console.log = originalLog;
  }

  assert.ok(captured, 'askOneShot must be invoked after the first turn');
  assert.equal(captured.provider, 'qwen');
  assert.equal(captured.model, 'deepseek-chat');
  assert.equal(captured.cwd, 'D:/work/custom-project');
  assert.equal(captured.disableThinking, true);
  assert.equal(captured.prompt, '帮我排查这个页面的配色冲突');
  assert.equal(captured.timeoutMs, 30000);
});

test('streamed 0-token Tip is emitted synchronously before [MESSAGE_END]', async (t) => {
  resetTitleTriggerStateForTests();
  clearCompletedTurnContextForTests();
  const homeDir = mkdtempSync(join(tmpdir(), 'followup-home-'));
  mkdirSync(join(homeDir, '.qwen'), { recursive: true });
  writeFileSync(
    join(homeDir, '.qwen', 'settings.json'),
    JSON.stringify({ ui: { enableFollowupSuggestions: true } }),
    'utf8',
  );
  const order = [];
  let emitted = null;

  t.after(() => {
    __setPersistentQueryTestHooks({});
    __setSessionTitleTestHooks({});
    resetTitleTriggerStateForTests();
    clearCompletedTurnContextForTests();
    rmSync(homeDir, { recursive: true, force: true });
  });

  __setPersistentQueryTestHooks({
    loadSdk: async () => fakeQwenSdk([
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '修复完成。\nTip: type npm test to verify' }] } },
      { type: 'result', subtype: 'success', is_error: false, result: '修复完成。\nTip: type npm test to verify' },
    ]),
    emitFollowup: (payload) => {
      order.push('emit');
      emitted = payload;
    },
  });

  const originalLog = console.log;
  console.log = (...args) => {
    const line = args.join(' ');
    if (line === '[MESSAGE_END]') order.push('message_end');
    if (line.startsWith('[FOLLOWUP_SUGGESTION]')) order.push('followup_marker');
  };
  try {
    await sendMessagePersistent({
      message: '修复测试失败',
      sessionId: 'sess-followup-live',
      cwd: 'D:/work/custom-project',
      model: 'deepseek-chat',
      permissionMode: 'default',
      promptId: 'turn-followup-1',
      homeDir,
    });
  } finally {
    console.log = originalLog;
  }

  assert.deepEqual(order, ['emit', 'message_end'], 'explicit Tip must emit before [MESSAGE_END]');
  assert.deepEqual(emitted, {
    sessionId: 'sess-followup-live',
    suggestion: 'npm test',
    promptId: 'turn-followup-1',
  });
  const cached = getCompletedTurnContext('sess-followup-live');
  assert.equal(cached.tipDeliveredInStream, true);
  assert.equal(cached.lastUserPrompt, '修复测试失败');
  assert.match(cached.lastAssistantText, /Tip: type npm test to verify/);
  assert.equal(cached.model, 'deepseek-chat');
  assert.equal(cached.cwd, 'D:/work/custom-project');
  assert.equal(cached.permissionMode, 'default');
  assert.equal(typeof cached.turnSeq, 'number');
});

test('turn without Tip caches context for a sessionId-only standalone followup call', async (t) => {
  resetTitleTriggerStateForTests();
  clearCompletedTurnContextForTests();
  const homeDir = mkdtempSync(join(tmpdir(), 'followup-home-'));
  mkdirSync(join(homeDir, '.qwen'), { recursive: true });
  writeFileSync(
    join(homeDir, '.qwen', 'settings.json'),
    JSON.stringify({ ui: { enableFollowupSuggestions: true } }),
    'utf8',
  );

  t.after(() => {
    __setPersistentQueryTestHooks({});
    __setSessionTitleTestHooks({});
    resetTitleTriggerStateForTests();
    clearCompletedTurnContextForTests();
    rmSync(homeDir, { recursive: true, force: true });
  });

  __setPersistentQueryTestHooks({
    loadSdk: async () => fakeQwenSdk([
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '已将登录按钮改为异步提交。' }] } },
      { type: 'result', subtype: 'success', is_error: false, result: '已将登录按钮改为异步提交。' },
    ]),
  });

  const originalLog = console.log;
  console.log = () => {};
  try {
    await sendMessagePersistent({
      message: '修复登录按钮',
      sessionId: 'sess-followup-cache',
      cwd: 'D:/work/custom-project',
      model: 'deepseek-chat',
      permissionMode: 'auto-edit',
      promptId: 'turn-followup-2',
      homeDir,
    });
  } finally {
    console.log = originalLog;
  }

  const cached = getCompletedTurnContext('sess-followup-cache');
  assert.ok(cached, 'completed turn context must be cached');
  assert.equal(cached.tipDeliveredInStream, false);

  let askCalls = 0;
  let captured = null;
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-followup-cache',
    homeDir,
    askFn: async (options) => {
      askCalls += 1;
      captured = options;
      return '运行相关单元测试';
    },
  });

  assert.equal(askCalls, 1, 'LLM prediction runs exactly once in the standalone command');
  assert.equal(result.suggestion, '运行相关单元测试');
  assert.equal(result.promptId, 'turn-followup-2');
  assert.equal(result.filterReason, null);
  assert.equal(captured.model, 'deepseek-chat');
  assert.equal(captured.cwd, 'D:/work/custom-project');
  assert.match(captured.prompt, /修复登录按钮/);
  assert.match(captured.prompt, /已将登录按钮改为异步提交。/);
});

test('engine with Tip already delivered returns already_delivered_in_stream (0 LLM calls)', async (t) => {
  resetTitleTriggerStateForTests();
  clearCompletedTurnContextForTests();
  const homeDir = mkdtempSync(join(tmpdir(), 'followup-home-'));
  mkdirSync(join(homeDir, '.qwen'), { recursive: true });
  writeFileSync(
    join(homeDir, '.qwen', 'settings.json'),
    JSON.stringify({ ui: { enableFollowupSuggestions: true } }),
    'utf8',
  );

  t.after(() => {
    __setPersistentQueryTestHooks({});
    __setSessionTitleTestHooks({});
    resetTitleTriggerStateForTests();
    clearCompletedTurnContextForTests();
    rmSync(homeDir, { recursive: true, force: true });
  });

  __setPersistentQueryTestHooks({
    loadSdk: async () => fakeQwenSdk([
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '修复完成。\nTip: type npm test to verify' }] } },
      { type: 'result', subtype: 'success', is_error: false, result: '修复完成。\nTip: type npm test to verify' },
    ]),
  });

  const originalLog = console.log;
  console.log = () => {};
  try {
    await sendMessagePersistent({
      message: '修复测试失败',
      sessionId: 'sess-followup-dedupe',
      cwd: 'D:/work/custom-project',
      model: 'deepseek-chat',
      permissionMode: 'default',
      promptId: 'turn-followup-3',
      homeDir,
    });
  } finally {
    console.log = originalLog;
  }

  let askCalls = 0;
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-followup-dedupe',
    homeDir,
    askFn: async () => {
      askCalls += 1;
      return 'run the tests';
    },
  });
  assert.equal(askCalls, 0);
  assert.equal(result.suggestion, null);
  assert.equal(result.promptId, 'turn-followup-3');
  assert.equal(result.filterReason, 'already_delivered_in_stream');
});

test('empty context short-circuits with missing_context and 0 askOneShot calls', async (t) => {
  clearCompletedTurnContextForTests();
  const homeDir = mkdtempSync(join(tmpdir(), 'followup-home-'));
  t.after(() => {
    clearCompletedTurnContextForTests();
    rmSync(homeDir, { recursive: true, force: true });
  });

  let askCalls = 0;
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-followup-missing',
    homeDir,
    askFn: async () => {
      askCalls += 1;
      return 'run the tests';
    },
  });
  assert.equal(askCalls, 0, 'missing context must never reach askOneShot');
  assert.equal(result.suggestion, null);
  assert.equal(result.filterReason, 'missing_context');
});

test('plan mode records no completed-turn context and never emits a followup', async (t) => {
  resetTitleTriggerStateForTests();
  clearCompletedTurnContextForTests();
  let emitCalls = 0;
  let extractCalls = 0;

  t.after(() => {
    __setPersistentQueryTestHooks({});
    __setSessionTitleTestHooks({});
    resetTitleTriggerStateForTests();
    clearCompletedTurnContextForTests();
  });

  __setPersistentQueryTestHooks({
    loadSdk: async () => fakeQwenSdk([
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'plan ready\nTip: type npm test to verify' }] } },
      { type: 'result', subtype: 'success', is_error: false, result: 'plan ready\nTip: type npm test to verify' },
    ]),
    extractImmediateTip: () => {
      extractCalls += 1;
      return { sessionId: 'sess-plan', suggestion: 'npm test', promptId: 'p' };
    },
    emitFollowup: () => {
      emitCalls += 1;
    },
  });

  const originalLog = console.log;
  console.log = () => {};
  try {
    await sendMessagePersistent({
      message: '规划一下改动',
      sessionId: 'sess-plan',
      cwd: 'D:/work/custom-project',
      model: 'deepseek-chat',
      permissionMode: 'plan',
    });
  } finally {
    console.log = originalLog;
  }

  assert.equal(extractCalls, 0, 'plan mode must skip the immediate tip extractor');
  assert.equal(emitCalls, 0, 'plan mode must never emit a followup suggestion');
  assert.equal(getCompletedTurnContext('sess-plan'), null, 'plan turns must not be cached');
});

// ─── R4: first-frame session_init parallel title trigger ───

async function waitUntil(predicate, { timeoutMs = 2000, intervalMs = 5 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('timed out waiting for condition');
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

test('consumeQueryStream calls hooks.onSessionInit once, after SESSION_ID and session_init timing', async () => {
  const order = [];
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => {
    const line = args.join(' ');
    lines.push(line);
    if (line.startsWith('[SESSION_ID]')) order.push('session_id');
    if (line.startsWith('[TIMING]') && line.includes('"event":"session_init"')) order.push('timing');
  };
  const hookCalls = [];
  try {
    const outcome = await consumeQueryStream(
      toAsyncIterable([
        { type: 'system', subtype: 'init', session_id: 'sess-hook' },
        { type: 'system', subtype: 'init', session_id: 'sess-hook-second' },
        { type: 'result', subtype: 'success', is_error: false, result: 'ok' },
      ]),
      null,
      {
        onSessionInit: (id) => {
          hookCalls.push(id);
          order.push('hook');
        },
      }
    );

    assert.equal(outcome.success, true);
    assert.equal(outcome.sessionId, 'sess-hook');
  } finally {
    console.log = originalLog;
  }

  assert.deepEqual(hookCalls, ['sess-hook'], 'hook must fire exactly once for the first session id');
  assert.deepEqual(order, ['session_id', 'timing', 'hook']);
  assert.ok(lines.includes('[SESSION_ID] sess-hook'));
});

test('a throwing or rejecting onSessionInit hook never breaks consumeQueryStream', async () => {
  const originalLog = console.log;
  console.log = () => {};
  try {
    const thrown = await consumeQueryStream(
      toAsyncIterable([
        { type: 'system', subtype: 'init', session_id: 'sess-hook-throw' },
        { type: 'result', subtype: 'success', is_error: false, result: 'ok' },
      ]),
      null,
      {
        onSessionInit: () => {
          throw new Error('hook exploded');
        },
      }
    );
    assert.equal(thrown.success, true);
    assert.equal(thrown.sessionId, 'sess-hook-throw');

    const rejected = await consumeQueryStream(
      toAsyncIterable([
        { type: 'system', subtype: 'init', session_id: 'sess-hook-reject' },
        { type: 'result', subtype: 'success', is_error: false, result: 'ok' },
      ]),
      null,
      {
        onSessionInit: async () => {
          throw new Error('async hook exploded');
        },
      }
    );
    assert.equal(rejected.success, true);
  } finally {
    console.log = originalLog;
  }
});

test('first system init frame triggers session title in parallel before the slow stream finishes', async (t) => {
  resetTitleTriggerStateForTests();
  let releaseStream;
  const streamGate = new Promise((resolve) => {
    releaseStream = resolve;
  });
  let askCalls = 0;
  let captured = null;
  const logs = [];

  t.after(() => {
    __setPersistentQueryTestHooks({});
    __setSessionTitleTestHooks({});
    resetTitleTriggerStateForTests();
  });

  __setPersistentQueryTestHooks({
    loadSdk: async () => ({
      query: () =>
        (async function* slowStream() {
          yield { type: 'system', subtype: 'init', session_id: 'sess-title-first-frame' };
          await streamGate;
          yield { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] } };
          yield { type: 'result', subtype: 'success', is_error: false, result: 'done' };
        })(),
    }),
  });
  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: { getAiTitle: () => null, setAiTitle: () => true },
    askOneShot: async (options) => {
      askCalls += 1;
      captured = options;
      return '{"title":"首帧并行标题"}';
    },
  });

  const originalLog = console.log;
  console.log = (...args) => {
    logs.push(args.join(' '));
  };
  try {
    const turn = sendMessagePersistent({
      message: '帮我修复登录按钮',
      cwd: 'D:/work/custom-project',
      model: 'deepseek-chat',
      permissionMode: 'default',
      promptId: 'turn-first-frame',
    });
    try {
      await waitUntil(() => askCalls >= 1);
      assert.equal(askCalls, 1, 'title generation must start before the reply completes');
      assert.equal(logs.includes('[MESSAGE_END]'), false, 'the stream is still blocked when the title starts');
      assert.ok(captured, 'askOneShot must receive options');
      assert.equal(captured.model, 'deepseek-chat');
      assert.equal(captured.cwd, 'D:/work/custom-project');
    } finally {
      releaseStream();
      await turn;
    }
  } finally {
    console.log = originalLog;
  }

  assert.equal(askCalls, 1, 'post-[MESSAGE_END] fallback must be deduped');
  assert.ok(logs.includes('[MESSAGE_END]'));
});

test('resumed sessions never trigger title generation on the system init frame', async (t) => {
  resetTitleTriggerStateForTests();
  let askCalls = 0;
  t.after(() => {
    __setPersistentQueryTestHooks({});
    __setSessionTitleTestHooks({});
    resetTitleTriggerStateForTests();
  });

  __setPersistentQueryTestHooks({
    loadSdk: async () => fakeQwenSdk([
      { type: 'system', subtype: 'init', session_id: 'sess-resume-existing' },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } },
      { type: 'result', subtype: 'success', is_error: false, result: 'ok' },
    ]),
  });
  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: { getAiTitle: () => null, setAiTitle: () => true },
    askOneShot: async () => {
      askCalls += 1;
      return '{"title":"不应生成"}';
    },
  });

  const originalLog = console.log;
  console.log = () => {};
  try {
    await sendMessagePersistent({
      message: '继续修复',
      sessionId: 'sess-resume-existing',
      cwd: 'D:/work/proj',
      model: 'deepseek-chat',
      permissionMode: 'default',
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
  } finally {
    console.log = originalLog;
  }

  assert.equal(askCalls, 0, 'resumed sessions must not regenerate a title');
});

test('sendMessagePersistent forwards params.homeDir so a new session title uses the direct_http lane', async (t) => {
  resetTitleTriggerStateForTests();
  const homeDir = mkdtempSync(join(tmpdir(), 'title-home-'));
  mkdirSync(join(homeDir, '.qwen'), { recursive: true });
  writeFileSync(
    join(homeDir, '.qwen', 'settings.json'),
    JSON.stringify({
      security: { auth: { selectedType: 'openai' } },
      model: { name: 'deepseek-chat', baseUrl: 'https://api.deepseek.com' },
      modelProviders: {
        openai: [
          {
            id: 'deepseek-chat',
            name: 'deepseek-chat',
            baseUrl: 'https://api.deepseek.com',
            envKey: 'DEEPSEEK_API_KEY',
          },
        ],
      },
      env: { DEEPSEEK_API_KEY: 'sk-persistent-title-key' },
    }, null, 2),
    'utf8'
  );
  const directCalls = [];
  const titles = new Map();

  t.after(() => {
    __setPersistentQueryTestHooks({});
    __setSessionTitleTestHooks({});
    resetTitleTriggerStateForTests();
    rmSync(homeDir, { recursive: true, force: true });
  });

  __setPersistentQueryTestHooks({
    loadSdk: async () => fakeQwenSdk([
      { type: 'system', subtype: 'init', session_id: 'sess-title-direct' },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '已处理' }] } },
      { type: 'result', subtype: 'success', is_error: false, result: '已处理' },
    ]),
  });
  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: {
      getAiTitle: (id) => titles.get(id) || null,
      setAiTitle: (id, title) => {
        titles.set(id, title);
        return true;
      },
    },
    directFetch: async (url, options) => {
      directCalls.push({ url, options });
      return {
        ok: true,
        status: 200,
        body: null,
        json: async () => ({ choices: [{ message: { content: '{"title":"静默直连标题"}' } }] }),
      };
    },
  });

  const originalLog = console.log;
  console.log = () => {};
  try {
    await sendMessagePersistent({
      message: '帮我排查标题静默直连',
      cwd: 'D:/work/proj',
      model: 'deepseek-chat',
      permissionMode: 'default',
      promptId: 'turn-title-direct',
      homeDir,
    });
    await waitUntil(() => titles.get('sess-title-direct') && directCalls.length > 0);
  } finally {
    console.log = originalLog;
  }

  assert.equal(directCalls.length, 1, 'direct_http lane must run exactly once');
  assert.equal(directCalls[0].url, 'https://api.deepseek.com/chat/completions');
  const body = JSON.parse(directCalls[0].options.body);
  assert.equal(body.model, 'deepseek-chat');
  assert.equal(body.max_tokens, 80);
  assert.equal(body.temperature, 0.2);
  assert.equal(titles.get('sess-title-direct'), '静默直连标题');
});
