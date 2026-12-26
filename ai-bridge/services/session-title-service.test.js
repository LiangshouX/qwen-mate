import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  parseTitleFromResponse,
  maybeGenerateSessionTitle,
  resetTitleTriggerStateForTests,
  sanitizePromptForTitle,
  resolveTitleModel,
  generateSessionTitle,
  generateTitleViaAsk,
  isPromptExampleEcho,
  TITLE_DIRECT_HTTP_TIMEOUT_MS,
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

// ---------- R4: direct_http fast lane + out-of-band stdout + sanitising ----------

function writeQwenSettings(baseDir, settings) {
  const qwenDir = join(baseDir, '.qwen');
  mkdirSync(qwenDir, { recursive: true });
  writeFileSync(join(qwenDir, 'settings.json'), JSON.stringify(settings, null, 2), 'utf8');
}

function jsonResponse(status, body, { withCancel = false } = {}) {
  let cancelled = false;
  const response = {
    ok: status >= 200 && status < 300,
    status,
    body: withCancel
      ? {
          cancel: async () => {
            cancelled = true;
          },
        }
      : null,
    json: async () => body,
  };
  return { response, wasCancelled: () => cancelled };
}

function directTitleSettings({
  baseUrl = 'https://api.deepseek.com',
  modelId = 'deepseek-chat',
  envKey = 'DEEPSEEK_API_KEY',
  envValue = 'sk-title-real-key',
  fastModel,
} = {}) {
  const settings = {
    security: { auth: { selectedType: 'openai' } },
    model: { name: modelId, baseUrl },
    modelProviders: {
      openai: [{ id: modelId, name: modelId, baseUrl, envKey }],
    },
    env: { [envKey]: envValue },
  };
  if (fastModel) settings.fastModel = fastModel;
  return settings;
}

function makeTitleHomeDir(t, settings) {
  const homeDir = mkdtempSync(join(tmpdir(), 'title-home-'));
  t.after(() => rmSync(homeDir, { recursive: true, force: true }));
  writeQwenSettings(homeDir, settings);
  return homeDir;
}

/** Capture raw out-of-band stdout lines written through `_originalStdoutWrite`. */
function installOutOfBandCapture(t) {
  const raw = [];
  const original = process.stdout._originalStdoutWrite;
  process.stdout._originalStdoutWrite = (chunk) => {
    raw.push(String(chunk));
    return true;
  };
  t.after(() => {
    if (original === undefined) {
      delete process.stdout._originalStdoutWrite;
    } else {
      process.stdout._originalStdoutWrite = original;
    }
  });
  return {
    raw,
    events() {
      return raw
        .join('')
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line));
    },
  };
}

test('TITLE_DIRECT_HTTP_TIMEOUT_MS is 6000ms (askOneShot fallback keeps 30000ms)', () => {
  assert.equal(TITLE_DIRECT_HTTP_TIMEOUT_MS, 6000);
});

test('generateSessionTitle prefers direct_http: 80 maxTokens, 0.2 temperature, zero askOneShot calls', async (t) => {
  resetTitleTriggerStateForTests();
  const homeDir = makeTitleHomeDir(t, directTitleSettings());
  const store = makeMemoryTitleStore();
  const captured = [];
  let askCalls = 0;
  t.after(() => __setSessionTitleTestHooks({}));

  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: store,
    homeDir,
    askOneShot: async () => {
      askCalls += 1;
      return '{"title": "wrong lane"}';
    },
    directFetch: async (url, options) => {
      captured.push({ url, options });
      return jsonResponse(200, {
        choices: [{ message: { content: '{"title": "排查页面配色冲突"}', reasoning_content: 'ignored' } }],
      }).response;
    },
  });

  const ok = await generateSessionTitle(
    '帮我排查这个页面的配色冲突',
    'sess-direct-title',
    null,
    'deepseek-chat'
  );

  assert.equal(ok, true);
  assert.equal(askCalls, 0, 'direct_http success must never touch askOneShot');
  assert.equal(store.getAiTitle('sess-direct-title'), '排查页面配色冲突');
  assert.equal(captured.length, 1);
  assert.equal(captured[0].url, 'https://api.deepseek.com/chat/completions');
  const body = JSON.parse(captured[0].options.body);
  assert.equal(body.model, 'deepseek-chat');
  assert.equal(body.max_tokens, 80);
  assert.equal(body.temperature, 0.2);
  assert.equal(body.stream, false);
  assert.deepEqual(body.thinking, { type: 'disabled' });
  assert.equal(body.messages.length, 2);
  assert.equal(body.messages[0].role, 'system');
  assert.match(body.messages[0].content, /Generate a concise title/);
  assert.equal(body.messages[1].role, 'user');
  assert.match(body.messages[1].content, /排查这个页面的配色冲突/);
});

test('direct_http preferredModel (configured titleModel) wins over fastModel and the session model', async (t) => {
  resetTitleTriggerStateForTests();
  const baseUrl = 'https://api.deepseek.com';
  const settings = {
    security: { auth: { selectedType: 'openai' } },
    model: { name: 'session-model', baseUrl },
    fastModel: 'fast-model',
    modelProviders: {
      openai: ['title-model', 'fast-model', 'session-model'].map((id) => ({
        id,
        name: id,
        baseUrl,
        envKey: 'DEEPSEEK_API_KEY',
      })),
    },
    env: { DEEPSEEK_API_KEY: 'sk-multi-real-key' },
  };
  const homeDir = makeTitleHomeDir(t, settings);
  const seenModels = [];
  t.after(() => __setSessionTitleTestHooks({}));

  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: 'title-model',
    titleStore: makeMemoryTitleStore(),
    homeDir,
    directFetch: async (url, options) => {
      seenModels.push(JSON.parse(options.body).model);
      return jsonResponse(200, { choices: [{ message: { content: '{"title":"修复按钮"}' } }] }).response;
    },
  });
  await generateSessionTitle('修复按钮', 'sess-pref-1', null, 'session-model');
  assert.equal(seenModels.at(-1), 'title-model');

  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: 'auto',
    titleStore: makeMemoryTitleStore(),
    homeDir,
    directFetch: async (url, options) => {
      seenModels.push(JSON.parse(options.body).model);
      return jsonResponse(200, { choices: [{ message: { content: '{"title":"修复按钮"}' } }] }).response;
    },
  });
  await generateSessionTitle('修复按钮', 'sess-pref-2', null, 'session-model');
  assert.equal(seenModels.at(-1), 'fast-model', 'sentinel titleModel falls back to useFastModel order');
});

test('direct_http 400/422 cancels the body, retries once with a pure body and never calls askOneShot', async (t) => {
  for (const status of [400, 422]) {
    resetTitleTriggerStateForTests();
    const homeDir = makeTitleHomeDir(t, directTitleSettings());
    const store = makeMemoryTitleStore();
    const bodies = [];
    const first = jsonResponse(status, { error: { message: 'thinking not supported' } }, { withCancel: true });
    let askCalls = 0;
    t.after(() => __setSessionTitleTestHooks({}));

    __setSessionTitleTestHooks({
      isTitleGenerationEnabled: async () => true,
      configuredTitleModel: null,
      titleStore: store,
      homeDir,
      askOneShot: async () => {
        askCalls += 1;
        return '{"title": "should not run"}';
      },
      directFetch: async (url, options) => {
        bodies.push(JSON.parse(options.body));
        if (bodies.length === 1) return first.response;
        return jsonResponse(200, { choices: [{ message: { content: '{"title":"重试后标题"}' } }] }).response;
      },
    });

    const ok = await generateSessionTitle('重试一下', `sess-title-retry-${status}`, null, 'deepseek-chat');
    assert.equal(ok, true);
    assert.equal(bodies.length, 2, `retry once on ${status}`);
    assert.deepEqual(bodies[0].thinking, { type: 'disabled' });
    assert.equal(bodies[1].thinking, undefined, 'retry body must be pure OpenAI schema');
    assert.equal(bodies[1].max_tokens, 80);
    assert.equal(first.wasCancelled(), true, `rejected ${status} body must be cancelled`);
    assert.equal(askCalls, 0);
    assert.equal(store.getAiTitle(`sess-title-retry-${status}`), '重试后标题');
  }
});

test('direct_http unavailable (placeholder key) falls back to askOneShot with 30000ms timeout', async (t) => {
  resetTitleTriggerStateForTests();
  const homeDir = makeTitleHomeDir(t, directTitleSettings({ envValue: '${DEEPSEEK_API_KEY}' }));
  const store = makeMemoryTitleStore();
  let captured = null;
  let directFetchCalls = 0;
  const savedDeepseekKey = process.env.DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  t.after(() => {
    __setSessionTitleTestHooks({});
    if (savedDeepseekKey === undefined) {
      delete process.env.DEEPSEEK_API_KEY;
    } else {
      process.env.DEEPSEEK_API_KEY = savedDeepseekKey;
    }
  });

  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: store,
    homeDir,
    askOneShot: async (options) => {
      captured = options;
      return '{"title": "回退标题"}';
    },
    directFetch: async () => {
      directFetchCalls += 1;
      return jsonResponse(200, { choices: [{ message: { content: '{}' } }] }).response;
    },
  });

  const ok = await generateSessionTitle('修复解析器', 'sess-fallback-null', 'D:/work/proj', 'deepseek-chat');
  assert.equal(ok, true);
  assert.equal(directFetchCalls, 0, 'placeholder key must resolve no direct config');
  assert.ok(captured, 'askOneShot fallback must run');
  assert.equal(captured.disableThinking, true);
  assert.equal(captured.timeoutMs, 30000);
  assert.equal(captured.model, 'deepseek-chat');
  assert.equal(captured.cwd, 'D:/work/proj');
  assert.equal(store.getAiTitle('sess-fallback-null'), '回退标题');
});

test('direct_http network failure falls back to askOneShot and logs lane=sdk_oneshot', async (t) => {
  resetTitleTriggerStateForTests();
  const homeDir = makeTitleHomeDir(t, directTitleSettings());
  const store = makeMemoryTitleStore();
  const oob = installOutOfBandCapture(t);
  let captured = null;
  let directFetchCalls = 0;
  t.after(() => {
    __setSessionTitleTestHooks({});
    resetTitleTriggerStateForTests();
  });

  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: store,
    homeDir,
    askOneShot: async (options) => {
      captured = options;
      return '{"title": "网络失败回退"}';
    },
    directFetch: async () => {
      directFetchCalls += 1;
      throw new Error('ECONNREFUSED');
    },
  });

  const ok = await generateSessionTitle('修复网络问题', 'sess-net-fallback', null, 'deepseek-chat');
  assert.equal(ok, true);
  assert.equal(directFetchCalls, 1);
  assert.equal(captured.timeoutMs, 30000);
  assert.equal(captured.disableThinking, true);
  assert.equal(store.getAiTitle('sess-net-fallback'), '网络失败回退');

  const summaries = oob.events().filter(
    (event) => event.event === 'title_log' && typeof event.message === 'string' && event.message.startsWith('[Qwen][Title]')
  );
  assert.equal(summaries.length, 1);
  assert.match(
    summaries[0].message,
    /^\[Qwen\]\[Title\] session=sess-net-fallback lane=sdk_oneshot status=emitted elapsedMs=\d+ model=deepseek-chat$/
  );
});

test('test-compat guard: injected askFn/askOneShot without fetchFn skips direct_http and never reads host fetch', async (t) => {
  const homeDir = makeTitleHomeDir(t, directTitleSettings());
  const originalFetch = globalThis.fetch;
  let globalFetchCalls = 0;
  globalThis.fetch = async () => {
    globalFetchCalls += 1;
    return jsonResponse(200, { choices: [{ message: { content: '{"title":"wrong"}' } }] }).response;
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    __setSessionTitleTestHooks({});
  });

  let askCaptured = null;
  const title = await generateTitleViaAsk('修复登录按钮', {
    cwd: null,
    model: 'deepseek-chat',
    configuredTitleModel: null,
    homeDir,
    askFn: async (options) => {
      askCaptured = options;
      return '{"title": "修复登录"}';
    },
  });
  assert.equal(title, '修复登录');
  assert.equal(globalFetchCalls, 0, 'askFn without fetchFn must skip the direct lane');
  assert.equal(askCaptured.timeoutMs, 30000);
  assert.equal(askCaptured.disableThinking, true);

  // sessionTitleTestHooks.askOneShot + no directFetch takes the same guard.
  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: makeMemoryTitleStore(),
    homeDir,
    askOneShot: async () => '{"title": "钩子标题"}',
  });
  const ok = await generateSessionTitle('修复登录按钮', 'sess-guard-hook', null, 'deepseek-chat');
  assert.equal(ok, true);
  assert.equal(globalFetchCalls, 0, 'askOneShot hook without directFetch must skip the direct lane');
});

test('direct_http configured properly still runs even when askOneShot hook is also present', async (t) => {
  resetTitleTriggerStateForTests();
  const homeDir = makeTitleHomeDir(t, directTitleSettings());
  const oob = installOutOfBandCapture(t);
  let directCalls = 0;
  let askCalls = 0;
  t.after(() => {
    __setSessionTitleTestHooks({});
    resetTitleTriggerStateForTests();
  });

  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: makeMemoryTitleStore(),
    homeDir,
    directFetch: async () => {
      directCalls += 1;
      return jsonResponse(200, { choices: [{ message: { content: '{"title":"直连标题"}' } }] }).response;
    },
    askOneShot: async () => {
      askCalls += 1;
      return '{"title":"should not run"}';
    },
  });

  const ok = await generateSessionTitle('直连优先', 'sess-direct-wins', null, 'deepseek-chat');
  assert.equal(ok, true);
  assert.equal(directCalls, 1);
  assert.equal(askCalls, 0);
  const summary = oob.events().find(
    (event) => event.event === 'title_log' && event.message?.startsWith('[Qwen][Title]')
  );
  assert.match(
    summary.message,
    /^\[Qwen\]\[Title\] session=sess-direct-wins lane=direct_http status=emitted elapsedMs=\d+ model=deepseek-chat$/
  );
});

test('parseTitleFromResponse strips <think> blocks and ANSI/OSC control sequences first', () => {
  assert.equal(parseTitleFromResponse('<think>reasoning</think>{"title": "排查配色冲突"}'), '排查配色冲突');
  assert.equal(parseTitleFromResponse('{"title": "排查配色冲突"}<think>unclosed tail'), '排查配色冲突');
  assert.equal(parseTitleFromResponse('\u001b[31m{"title": "修复按钮"}\u001b[0m'), '修复按钮');
  assert.equal(parseTitleFromResponse('\u001b]0;window title\u0007{"title": "修复按钮"}'), '修复按钮');
  assert.equal(parseTitleFromResponse('{"title": "\u001b[1;32m修复按钮\u001b[0m"}'), '修复按钮');
  assert.equal(
    parseTitleFromResponse('<THINK>multi\nline</THINK>```json\n{"title": "优化首屏加载"}\n```'),
    '优化首屏加载'
  );
  assert.equal(parseTitleFromResponse('<think>only reasoning, nothing else</think>'), null);
});

test('parseTitleFromResponse strips paired brackets, quotes and trailing punctuation, clamped to 80 code points', () => {
  assert.equal(parseTitleFromResponse('{"title": "【修复登录按钮】"}'), '修复登录按钮');
  assert.equal(parseTitleFromResponse('{"title": "「修复登录按钮」"}'), '修复登录按钮');
  assert.equal(parseTitleFromResponse('{"title": "\\"修复登录按钮\\"。"}'), '修复登录按钮');
  assert.equal(parseTitleFromResponse('{"title": "Fix login button!"}'), 'Fix login button');
  assert.equal(parseTitleFromResponse('{"title": "【\\"修复登录按钮。\\"】"}'), '修复登录按钮');
  assert.equal(parseTitleFromResponse('{"title": "  修复登录按钮；"}'), '修复登录按钮');
  assert.equal(parseTitleFromResponse('{"title": "重构错误处理，"}'), '重构错误处理');
  assert.equal(parseTitleFromResponse('{"title": "Fix login button"}'), 'Fix login button');

  const long = '标'.repeat(100);
  const parsedLong = parseTitleFromResponse(JSON.stringify({ title: long }));
  assert.equal(Array.from(parsedLong).length, 80);
  assert.equal(parsedLong, '标'.repeat(80));

  const emoji = '🚀'.repeat(90);
  const parsedEmoji = parseTitleFromResponse(JSON.stringify({ title: emoji }));
  assert.equal(Array.from(parsedEmoji).length, 80);
  assert.equal(parsedEmoji, '🚀'.repeat(80), 'clamp must not split surrogate pairs');
});

test('isPromptExampleEcho rejects all six prompt examples ignoring case and edge punctuation', () => {
  const echoes = [
    'Fix login button on mobile',
    'fix login button on mobile!',
    '"FIX LOGIN BUTTON ON MOBILE"',
    '【Fix login button on mobile】。',
    'Refactor API error handling',
    'refactor api error handling.',
    '修复登录按钮移动端问题',
    '【修复登录按钮移动端问题】',
    '修复登录按钮移动端问题。',
    '重构API错误处理逻辑',
    '「重构API错误处理逻辑」',
    'Code changes',
    'code changes!',
    '修复登录按钮在移动设备上不响应的问题',
    '修复登录按钮在移动设备上不响应的问题。',
  ];
  for (const raw of echoes) {
    assert.equal(isPromptExampleEcho(raw), true, `expected echo: ${raw}`);
  }
  for (const raw of [
    'Fix login button',
    'Refactor API errors',
    '修复登录按钮问题',
    '重构 API 错误处理',
    'Code change',
    'Fix login button on tablet',
    '',
    null,
  ]) {
    assert.equal(isPromptExampleEcho(raw), false, `must not be treated as echo: ${raw}`);
  }
});

test('parseTitleFromResponse rejects prompt-example echoes with null but keeps near-misses', () => {
  assert.equal(parseTitleFromResponse('{"title": "Fix login button on mobile"}'), null);
  assert.equal(parseTitleFromResponse('{"title": "code changes!"}'), null);
  assert.equal(parseTitleFromResponse('```json\n{"title": "【修复登录按钮移动端问题】"}\n```'), null);
  assert.equal(parseTitleFromResponse('{"title": "重构API错误处理逻辑。"}'), null);
  assert.equal(parseTitleFromResponse('{"title": "Fix login button on tablet"}'), 'Fix login button on tablet');
  assert.equal(parseTitleFromResponse('{"title": "Refactor API errors"}'), 'Refactor API errors');
});

test('logTitleEvent and emitTitleGenerated write through process.stdout._originalStdoutWrite', async (t) => {
  resetTitleTriggerStateForTests();
  const store = makeMemoryTitleStore();
  const oob = installOutOfBandCapture(t);
  const originalWrite = process.stdout.write;
  const intercepted = [];
  process.stdout.write = function (chunk, ...rest) {
    intercepted.push(String(chunk));
    return originalWrite.call(process.stdout, chunk, ...rest);
  };
  t.after(() => {
    process.stdout.write = originalWrite;
    __setSessionTitleTestHooks({});
    resetTitleTriggerStateForTests();
  });

  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: store,
    askOneShot: async () => '{"title": "后台标题"}',
  });

  const ok = await generateSessionTitle('修复登录按钮', 'sess-oob', null, 'deepseek-chat');
  assert.equal(ok, true);
  assert.equal(store.getAiTitle('sess-oob'), '后台标题');
  assert.equal(intercepted.length, 0, 'title events must not go through the intercepted stdout.write');

  const events = oob.events();
  const generated = events.find((event) => event.type === 'daemon' && event.event === 'title_generated');
  assert.deepEqual(generated, {
    type: 'daemon',
    event: 'title_generated',
    sessionId: 'sess-oob',
    title: '后台标题',
  });
  const summaries = events.filter(
    (event) => event.event === 'title_log' && event.message?.startsWith('[Qwen][Title]')
  );
  assert.equal(summaries.length, 1);
  assert.match(
    summaries[0].message,
    /^\[Qwen\]\[Title\] session=sess-oob lane=sdk_oneshot status=emitted elapsedMs=\d+ model=deepseek-chat$/
  );
});

test('title events fall back to bound process.stdout.write when _originalStdoutWrite is absent', async (t) => {
  resetTitleTriggerStateForTests();
  const originalOriginal = process.stdout._originalStdoutWrite;
  delete process.stdout._originalStdoutWrite;
  const originalWrite = process.stdout.write;
  const captured = [];
  process.stdout.write = function (chunk, ...rest) {
    captured.push(String(chunk));
    return originalWrite.call(process.stdout, chunk, ...rest);
  };
  t.after(() => {
    process.stdout.write = originalWrite;
    if (originalOriginal !== undefined) {
      process.stdout._originalStdoutWrite = originalOriginal;
    }
    __setSessionTitleTestHooks({});
    resetTitleTriggerStateForTests();
  });

  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: makeMemoryTitleStore(),
    askOneShot: async () => '{"title": "回退输出"}',
  });

  const ok = await generateSessionTitle('修复按钮', 'sess-fallback-stdout', null, 'deepseek-chat');
  assert.equal(ok, true);
  const lines = captured.join('');
  assert.ok(lines.includes('"event":"title_generated"'), 'title_generated must use the bound writer');
  assert.ok(lines.includes('"event":"title_log"'), 'title_log must use the bound writer');
  assert.ok(lines.includes('session=sess-fallback-stdout'), 'summary line must be included');
});

test('generateSessionTitle emits exactly one masked summary line for emitted/empty/skipped/failed', async (t) => {
  const homeDir = makeTitleHomeDir(t, directTitleSettings());
  t.after(() => {
    __setSessionTitleTestHooks({});
    resetTitleTriggerStateForTests();
  });

  const summaryLines = (oob) =>
    oob
      .events()
      .filter((event) => event.event === 'title_log' && event.message?.startsWith('[Qwen][Title]'))
      .map((event) => event.message);

  // 1) emitted via direct_http
  let oob = installOutOfBandCapture(t);
  resetTitleTriggerStateForTests();
  const emittedStore = makeMemoryTitleStore();
  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: emittedStore,
    homeDir,
    directFetch: async () =>
      jsonResponse(200, { choices: [{ message: { content: '{"title":"直连成功"}' } }] }).response,
  });
  assert.equal(await generateSessionTitle('直连成功', 'sess-sum-emitted', null, 'deepseek-chat'), true);
  let lines = summaryLines(oob);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[Qwen\]\[Title\] session=sess-sum-emitted lane=direct_http status=emitted elapsedMs=\d+ model=deepseek-chat$/);
  assert.equal(oob.raw.join('').includes('sk-title-real-key'), false, 'summary/logs must never contain the apiKey');

  // 2) empty via prompt-example echo
  resetTitleTriggerStateForTests();
  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: makeMemoryTitleStore(),
    homeDir,
    directFetch: async () =>
      jsonResponse(200, { choices: [{ message: { content: '{"title":"Fix login button on mobile"}' } }] }).response,
  });
  assert.equal(await generateSessionTitle('回声示例', 'sess-sum-empty', null, 'deepseek-chat'), true);
  lines = summaryLines(oob);
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^\[Qwen\]\[Title\] session=sess-sum-empty lane=direct_http status=empty elapsedMs=\d+ model=deepseek-chat$/);

  // 3) skipped (disabled in settings)
  resetTitleTriggerStateForTests();
  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => false,
    configuredTitleModel: null,
    titleStore: makeMemoryTitleStore(),
    homeDir,
  });
  assert.equal(await generateSessionTitle('被禁用', 'sess-sum-skipped', null, 'deepseek-chat'), true);
  lines = summaryLines(oob);
  assert.equal(lines.length, 3);
  assert.match(lines[2], /^\[Qwen\]\[Title\] session=sess-sum-skipped lane=none status=skipped elapsedMs=\d+ model=deepseek-chat$/);

  // 4) failed: direct_http throws then askOneShot throws
  resetTitleTriggerStateForTests();
  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: makeMemoryTitleStore(),
    homeDir,
    directFetch: async () => {
      throw new Error('ECONNREFUSED');
    },
    askOneShot: async () => {
      throw new Error('sdk boom');
    },
  });
  assert.equal(await generateSessionTitle('失败路径', 'sess-sum-failed', null, 'deepseek-chat'), false);
  lines = summaryLines(oob);
  assert.equal(lines.length, 4);
  assert.match(lines[3], /^\[Qwen\]\[Title\] session=sess-sum-failed lane=sdk_oneshot status=failed elapsedMs=\d+ model=deepseek-chat$/);
  assert.equal(oob.raw.join('').includes('sk-title-real-key'), false);
});

test('generateSessionTitle sanitises the summary session field (no log injection)', async (t) => {
  resetTitleTriggerStateForTests();
  const oob = installOutOfBandCapture(t);
  t.after(() => {
    __setSessionTitleTestHooks({});
    resetTitleTriggerStateForTests();
  });
  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: makeMemoryTitleStore(),
  });

  const ok = await generateSessionTitle('修复按钮', 'bad id\nwith newline', null, 'deepseek-chat');
  assert.equal(ok, true);
  const summaries = oob.events().filter(
    (event) => event.event === 'title_log' && event.message?.startsWith('[Qwen][Title]')
  );
  assert.equal(summaries.length, 1);
  assert.match(summaries[0].message, /status=skipped/);
  assert.equal(summaries[0].message.includes('\n'), false);
  assert.equal(summaries[0].message.includes('bad_id_with_newline'), true);
});

test('maybeGenerateSessionTitle forwards optional options without breaking legacy generateFn injection', async () => {
  resetTitleTriggerStateForTests();
  const seen = [];
  const gen = async (message, sessionId, cwd, model, options) => {
    seen.push({ message, sessionId, cwd, model, options });
    return true;
  };

  await maybeGenerateSessionTitle('hi', 'sess-opt-1', 'D:/proj', 'deepseek-chat', gen, {
    homeDir: 'D:/fake-home',
  });
  assert.deepEqual(seen[0], {
    message: 'hi',
    sessionId: 'sess-opt-1',
    cwd: 'D:/proj',
    model: 'deepseek-chat',
    options: { homeDir: 'D:/fake-home' },
  });

  // Legacy 4th-arg injection with options as the 5th argument.
  await maybeGenerateSessionTitle('hi', 'sess-opt-2', 'D:/proj', gen, { homeDir: 'D:/fake-home-2' });
  assert.equal(seen[1].options.homeDir, 'D:/fake-home-2');
  assert.equal(seen[1].model, null);
});
