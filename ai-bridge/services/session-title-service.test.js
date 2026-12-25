import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  parseTitleFromResponse,
  maybeGenerateSessionTitle,
  resetTitleTriggerStateForTests,
  sanitizePromptForTitle,
  resolveTitleModel,
  generateSessionTitle,
  __setSessionTitleTestHooks,
} from './session-title-service.js';
import { askOneShot, __setQwenQueryForTests } from './ask-service.js';
import { extractUserMessageText } from './qwen/persistent-query-service.js';

// ---------- parseTitleFromResponse ----------

test('parseTitleFromResponse reads a bare JSON title', () => {
  assert.equal(parseTitleFromResponse('{"title": "修复登录按钮问题"}'), '修复登录按钮问题');
});

test('parseTitleFromResponse trims the returned title', () => {
  assert.equal(parseTitleFromResponse('{"title": "  Fix login button  "}'), 'Fix login button');
});

test('parseTitleFromResponse extracts a JSON title embedded in prose', () => {
  const text = 'Here is the title: {"title": "Refactor API errors"} — done.';
  assert.equal(parseTitleFromResponse(text), 'Refactor API errors');
});

test('parseTitleFromResponse returns null for empty or missing input', () => {
  assert.equal(parseTitleFromResponse(''), null);
  assert.equal(parseTitleFromResponse('   '), null);
  assert.equal(parseTitleFromResponse(null), null);
  assert.equal(parseTitleFromResponse(undefined), null);
});

test('parseTitleFromResponse parses a fenced ```json block', () => {
  const fenced = '```json\n{"title": "排查页面配色冲突"}\n```';
  assert.equal(parseTitleFromResponse(fenced), '排查页面配色冲突');
});

test('parseTitleFromResponse parses multi-line JSON objects and extra quotes', () => {
  assert.equal(
    parseTitleFromResponse('{\n  "title": "修复登录按钮"\n}'),
    '修复登录按钮'
  );
  assert.equal(
    parseTitleFromResponse('```\n{\n  "title": "  \\"排查配色冲突\\" "\n}\n```'),
    '排查配色冲突'
  );
  assert.equal(parseTitleFromResponse('"\\"重构 API 错误处理\\""'), '重构 API 错误处理');
});

test('parseTitleFromResponse extracts fenced JSON inside surrounding prose', () => {
  const text = 'Here is the title:\n```json\n{"title": "优化首屏加载"}\n```\nDone.';
  assert.equal(parseTitleFromResponse(text), '优化首屏加载');
});

// ---------- sanitizePromptForTitle ----------

test('sanitizePromptForTitle strips line-leading @path tokens', () => {
  assert.equal(
    sanitizePromptForTitle('@D:/Code/Java/jetbrains-qc-gui/foo.png 帮我排查这个页面的配色冲突'),
    '帮我排查这个页面的配色冲突'
  );
  assert.equal(
    sanitizePromptForTitle('@D:/Code/Java/jetbrains-qc-gui/a.png 排查配色'),
    '排查配色'
  );
});

test('sanitizePromptForTitle strips inline and backslash @path tokens', () => {
  assert.equal(
    sanitizePromptForTitle('帮我看看 @/Users/me/project/a.ts 这个文件的逻辑'),
    '帮我看看 这个文件的逻辑'
  );
  assert.equal(
    sanitizePromptForTitle('@D:\\Code\\Java\\jetbrains-qc-gui\\a.png\n请优化配色'),
    '请优化配色'
  );
  assert.equal(
    sanitizePromptForTitle('@src/components/App.tsx 修复编译错误'),
    '修复编译错误'
  );
});

test('sanitizePromptForTitle removes system wrapper tags but keeps user intent', () => {
  assert.equal(
    sanitizePromptForTitle(
      '<system-reminder>internal context</system-reminder>\n帮我修复登录按钮\n<context>workspace</context>'
    ),
    '帮我修复登录按钮'
  );
  assert.equal(
    sanitizePromptForTitle('<user_query>排查内存泄漏</user_query>'),
    '排查内存泄漏'
  );
});

// ---------- resolveTitleModel ----------

test('resolveTitleModel prefers the current session model when no dedicated title model is set', () => {
  assert.equal(resolveTitleModel(null, 'deepseek-chat'), 'deepseek-chat');
  assert.equal(resolveTitleModel('auto', 'deepseek-chat'), 'deepseek-chat');
  assert.equal(resolveTitleModel('', 'mimo-v2-flash'), 'mimo-v2-flash');
  assert.equal(resolveTitleModel('default', 'deepseek-chat'), 'deepseek-chat');
});

test('resolveTitleModel honors an explicit configured title model', () => {
  assert.equal(resolveTitleModel('qwen3-coder-flash', 'deepseek-chat'), 'qwen3-coder-flash');
  assert.equal(resolveTitleModel(null, null), 'auto');
  assert.equal(resolveTitleModel('auto', ''), 'auto');
});

// ---------- Full title chain: generateSessionTitle -> askOneShot ----------

function makeMemoryTitleStore() {
  const titles = new Map();
  return {
    getAiTitle: (sessionId) => titles.get(sessionId) || null,
    setAiTitle: (sessionId, title) => {
      titles.set(sessionId, title);
      return true;
    },
  };
}

test('generateSessionTitle passes deepseek-chat, cwd and disableThinking to askOneShot', async (t) => {
  resetTitleTriggerStateForTests();
  let captured = null;
  t.after(() => __setSessionTitleTestHooks({}));
  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: makeMemoryTitleStore(),
    askOneShot: async (options) => {
      captured = options;
      return '{"title": "排查页面配色冲突"}';
    },
  });

  const ok = await generateSessionTitle(
    '@D:/Code/Java/jetbrains-qc-gui/foo.png 帮我排查这个页面的配色冲突',
    'sess-thirdparty-title',
    'D:/work/custom-project',
    'deepseek-chat'
  );

  assert.equal(ok, true);
  assert.ok(captured, 'askOneShot must be called');
  assert.equal(captured.provider, 'qwen');
  assert.equal(captured.model, 'deepseek-chat');
  assert.equal(captured.cwd, 'D:/work/custom-project');
  assert.equal(captured.disableThinking, true);
  assert.equal(captured.prompt, '帮我排查这个页面的配色冲突');
  assert.equal(captured.timeoutMs, 30000);
});

test('generateSessionTitle falls back to the session model when config titleModel is auto', async (t) => {
  resetTitleTriggerStateForTests();
  let captured = null;
  t.after(() => __setSessionTitleTestHooks({}));
  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: 'auto',
    titleStore: makeMemoryTitleStore(),
    askOneShot: async (options) => {
      captured = options;
      return '{"title": "修复按钮"}';
    },
  });

  await generateSessionTitle('修复按钮', 'sess-auto-model', 'D:/work/proj', 'mimo-v2-flash');
  assert.equal(captured.model, 'mimo-v2-flash');
  assert.equal(captured.cwd, 'D:/work/proj');
});

test('maybeGenerateSessionTitle forwards the session model to the generator', async () => {
  resetTitleTriggerStateForTests();
  let captured = null;
  const result = await maybeGenerateSessionTitle(
    'hello',
    'sess-model-passthrough',
    'D:/work/proj',
    'deepseek-chat',
    async (message, sessionId, cwd, model) => {
      captured = { message, sessionId, cwd, model };
      return true;
    }
  );
  assert.equal(result, true);
  assert.deepEqual(captured, {
    message: 'hello',
    sessionId: 'sess-model-passthrough',
    cwd: 'D:/work/proj',
    model: 'deepseek-chat',
  });
});

test('askOneShot injects the thinking-off system defaults env into SDK options', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'qwen-title-ask-'));
  t.after(() => {
    __setQwenQueryForTests(null);
    rmSync(dir, { recursive: true, force: true });
  });

  let captured = null;
  __setQwenQueryForTests(({ prompt, options }) => {
    captured = { prompt, options };
    return (async function* fakeQuery() {
      yield { type: 'result', subtype: 'success', is_error: false, result: '{"title":"ok"}' };
    })();
  });

  const text = await askOneShot({
    provider: 'qwen',
    prompt: 'hi',
    model: 'deepseek-chat',
    cwd: 'D:/work/project',
    timeoutMs: 5000,
    disableThinking: true,
    qwenMateDir: dir,
  });

  assert.equal(text, '{"title":"ok"}');
  assert.equal(captured.options.model, 'deepseek-chat');
  assert.equal(captured.options.cwd, 'D:/work/project');
  const envPath = captured.options.env?.QWEN_CODE_SYSTEM_DEFAULTS_PATH;
  assert.ok(envPath, 'thinking-off env must set QWEN_CODE_SYSTEM_DEFAULTS_PATH');
  const overrides = JSON.parse(readFileSync(envPath, 'utf8'));
  assert.equal(overrides.model?.reasoningEffort, 'none');
  assert.equal(overrides.memory?.enableManagedAutoMemory, false);
});

// ---------- maybeGenerateSessionTitle (dedupe / throttle) ----------

test('maybeGenerateSessionTitle dedupes concurrent triggers for the same session', async () => {
  resetTitleTriggerStateForTests();
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const generateFn = async () => {
    calls++;
    await gate;
    return true;
  };

  const first = maybeGenerateSessionTitle('hi', 'session-dedupe', null, generateFn);
  const second = maybeGenerateSessionTitle('hi again', 'session-dedupe', null, generateFn);
  release();
  const [firstResult, secondResult] = await Promise.all([first, second]);

  assert.equal(calls, 1, 'generator must run only once for concurrent triggers');
  assert.equal(firstResult, true);
  assert.equal(secondResult, true);
});

test('maybeGenerateSessionTitle generates only once per session', async () => {
  resetTitleTriggerStateForTests();
  let calls = 0;
  const generateFn = async () => { calls++; return true; };

  assert.equal(await maybeGenerateSessionTitle('hi', 'session-once', null, generateFn), true);
  assert.equal(await maybeGenerateSessionTitle('next turn', 'session-once', null, generateFn), true);
  assert.equal(calls, 1, 'later turns must not regenerate the title');
});

test('maybeGenerateSessionTitle treats different sessions independently', async () => {
  resetTitleTriggerStateForTests();
  let calls = 0;
  const generateFn = async () => { calls++; return true; };

  await maybeGenerateSessionTitle('hi', 'session-a', null, generateFn);
  await maybeGenerateSessionTitle('hi', 'session-b', null, generateFn);
  assert.equal(calls, 2);
});

test('maybeGenerateSessionTitle throttles retries after transient failure', async () => {
  resetTitleTriggerStateForTests();
  let calls = 0;
  const failing = async () => { calls++; return false; };

  // First attempt fails (transient) — result is false.
  assert.equal(await maybeGenerateSessionTitle('hi', 'session-retry', null, failing), false);
  assert.equal(calls, 1);

  // Immediate retry is suppressed by the cooldown window.
  assert.equal(await maybeGenerateSessionTitle('hi', 'session-retry', null, failing), true);
  assert.equal(calls, 1, 'retry within the cooldown must be throttled');

  // After a reset (simulates the cooldown elapsing) the retry goes through.
  resetTitleTriggerStateForTests();
  assert.equal(await maybeGenerateSessionTitle('hi', 'session-retry', null, failing), false);
  assert.equal(calls, 2);
});

test('maybeGenerateSessionTitle throttles when the generator throws', async () => {
  resetTitleTriggerStateForTests();
  let calls = 0;
  const throwing = async () => { calls++; throw new Error('network down'); };

  assert.equal(await maybeGenerateSessionTitle('hi', 'session-throw', null, throwing), false);
  assert.equal(await maybeGenerateSessionTitle('hi', 'session-throw', null, throwing), true);
  assert.equal(calls, 1, 'thrown failures must also be throttled');
});

test('maybeGenerateSessionTitle never throws and skips empty session ids', async () => {
  resetTitleTriggerStateForTests();
  let calls = 0;
  const generateFn = async () => { calls++; return true; };

  assert.equal(await maybeGenerateSessionTitle('hi', null, null, generateFn), true);
  assert.equal(await maybeGenerateSessionTitle('hi', undefined, null, generateFn), true);
  assert.equal(calls, 0);
});

// ---------- extractUserMessageText ----------

test('extractUserMessageText handles plain strings and content blocks', () => {
  assert.equal(extractUserMessageText('hello'), 'hello');
  assert.equal(
    extractUserMessageText([
      { type: 'text', text: 'part one' },
      { type: 'image', data: 'xxx' },
      { type: 'text', text: 'part two' },
    ]),
    'part one\npart two'
  );
  assert.equal(extractUserMessageText([{ type: 'image', data: 'xxx' }]), null);
  assert.equal(extractUserMessageText(42), null);
  assert.equal(extractUserMessageText(null), null);
});
