import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import {
  askOneShot,
  buildAskQueryOptions,
  isAskProvider,
  __setQwenQueryForTests,
} from './ask-service.js';
import {
  MANAGED_MEMORY_FILE_NAME,
  ONESHOT_MANAGED_MEMORY_OVERRIDES_FILE_NAME,
  ONESHOT_MANAGED_MEMORY_AND_THINKING_OFF_OVERRIDES_FILE_NAME,
  ONESHOT_THINKING_OFF_OVERRIDES_FILE_NAME,
} from './qwen/managed-memory-env.js';

function makeDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'qwen-ask-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeToggle(dir, enabled) {
  writeFileSync(
    join(dir, MANAGED_MEMORY_FILE_NAME),
    JSON.stringify({ managedMemoryEnabled: enabled }),
    'utf8'
  );
}

function makeCapturingQuery(handler) {
  const calls = [];
  const queryFn = (request) => {
    let snapshot;
    try {
      const optionsSnapshot = { ...request.options };
      if (Array.isArray(request.options.extraArgs)) {
        optionsSnapshot.extraArgs = [...request.options.extraArgs];
      } else {
        delete optionsSnapshot.extraArgs;
      }
      snapshot = { prompt: request.prompt, options: optionsSnapshot };
    } catch {
      snapshot = request;
    }
    calls.push(snapshot);
    return handler(request, calls.length);
  };
  return { queryFn, calls };
}

// ---------------------------------------------------------------------------
// buildAskQueryOptions
// ---------------------------------------------------------------------------

test('buildAskQueryOptions injects --no-chat-recording by default', async () => {
  const abortController = new AbortController();
  const options = buildAskQueryOptions({
    cwd: '  D:/work/proj  ',
    model: 'deepseek-chat',
    abortController,
  });

  assert.deepEqual(options.extraArgs, ['--no-chat-recording']);
  assert.equal(options.cwd, 'D:/work/proj');
  assert.equal(options.model, 'deepseek-chat');
  assert.equal(options.abortController, abortController);
  assert.equal(options.includePartialMessages, true);

  const decision = await options.canUseTool('read_file', {});
  assert.equal(decision.behavior, 'deny');
});

test('buildAskQueryOptions({ disableChatRecording: false }) omits extraArgs', () => {
  const options = buildAskQueryOptions({
    cwd: 'D:/work/proj',
    model: 'deepseek-chat',
    disableChatRecording: false,
  });
  assert.equal('extraArgs' in options, false);
});

test('buildAskQueryOptions drops sentinel and flag-like models', () => {
  for (const model of [null, undefined, '', 'auto', 'default', '(default)', 'qwen-default', '-x', '  ']) {
    const options = buildAskQueryOptions({ model });
    assert.equal('model' in options, false, `model ${JSON.stringify(model)} must not be forwarded`);
    assert.deepEqual(options.extraArgs, ['--no-chat-recording']);
  }
  assert.equal(buildAskQueryOptions({ cwd: '   ' }).cwd, undefined);
});

test('isAskProvider only accepts qwen', () => {
  assert.equal(isAskProvider('qwen'), true);
  assert.equal(isAskProvider('openai'), false);
  assert.equal(isAskProvider(null), false);
});

// ---------------------------------------------------------------------------
// askOneShot: extraArgs + oneshot-* system-defaults env
// ---------------------------------------------------------------------------

test('askOneShot passes extraArgs and the oneshot thinking-off env to the SDK query', async (t) => {
  const dir = makeDir(t);
  t.after(() => __setQwenQueryForTests(null));
  const { queryFn, calls } = makeCapturingQuery(() => (async function* fake() {
    yield { type: 'result', subtype: 'success', is_error: false, result: '{"title":"ok"}' };
  })());
  __setQwenQueryForTests(queryFn);

  const text = await askOneShot({
    provider: 'qwen',
    prompt: 'hello',
    systemPrompt: 'SYSTEM RULES',
    model: 'deepseek-chat',
    cwd: 'D:/work/project',
    timeoutMs: 5000,
    qwenMateDir: dir,
  });

  assert.equal(text, '{"title":"ok"}');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].prompt, 'SYSTEM RULES\n\nhello');
  assert.deepEqual(calls[0].options.extraArgs, ['--no-chat-recording']);
  assert.equal(calls[0].options.model, 'deepseek-chat');
  assert.equal(calls[0].options.cwd, 'D:/work/project');

  const envPath = calls[0].options.env?.QWEN_CODE_SYSTEM_DEFAULTS_PATH;
  assert.ok(envPath, 'oneshot env must set QWEN_CODE_SYSTEM_DEFAULTS_PATH');
  assert.equal(basename(envPath), ONESHOT_MANAGED_MEMORY_AND_THINKING_OFF_OVERRIDES_FILE_NAME);
  assert.deepEqual(JSON.parse(readFileSync(envPath, 'utf8')), {
    memory: { enableManagedAutoMemory: false, enableManagedAutoDream: false },
    model: { reasoningEffort: 'none' },
    general: { chatRecording: false },
  });
});

test('askOneShot disableThinking=false still disables chat recording via the oneshot fragment', async (t) => {
  const dir = makeDir(t);
  t.after(() => __setQwenQueryForTests(null));
  const { queryFn, calls } = makeCapturingQuery(() => (async function* fake() {
    yield { type: 'result', result: 'done' };
  })());
  __setQwenQueryForTests(queryFn);

  const text = await askOneShot({
    provider: 'qwen',
    prompt: 'hello',
    disableThinking: false,
    qwenMateDir: dir,
  });
  assert.equal(text, 'done');

  const envPath = calls[0].options.env?.QWEN_CODE_SYSTEM_DEFAULTS_PATH;
  assert.equal(basename(envPath), ONESHOT_MANAGED_MEMORY_OVERRIDES_FILE_NAME);
  const overrides = JSON.parse(readFileSync(envPath, 'utf8'));
  assert.deepEqual(overrides, {
    memory: { enableManagedAutoMemory: false, enableManagedAutoDream: false },
    general: { chatRecording: false },
  });
  assert.equal('model' in overrides, false, 'thinking is ON, so no model fragment');
  assert.deepEqual(calls[0].options.extraArgs, ['--no-chat-recording']);
});

test('askOneShot with managed memory ON + disableThinking uses the oneshot thinking-off fragment', async (t) => {
  const dir = makeDir(t);
  writeToggle(dir, true);
  t.after(() => __setQwenQueryForTests(null));
  const { queryFn, calls } = makeCapturingQuery(() => (async function* fake() {
    yield { type: 'result', result: 'done' };
  })());
  __setQwenQueryForTests(queryFn);

  await askOneShot({
    provider: 'qwen',
    prompt: 'hello',
    disableThinking: true,
    qwenMateDir: dir,
  });

  const envPath = calls[0].options.env?.QWEN_CODE_SYSTEM_DEFAULTS_PATH;
  assert.equal(basename(envPath), ONESHOT_THINKING_OFF_OVERRIDES_FILE_NAME);
  const overrides = JSON.parse(readFileSync(envPath, 'utf8'));
  assert.deepEqual(overrides, {
    model: { reasoningEffort: 'none' },
    general: { chatRecording: false },
  });
  assert.equal('memory' in overrides, false);
});

// ---------------------------------------------------------------------------
// Version-compat fallback: drop extraArgs and retry once
// ---------------------------------------------------------------------------

test('askOneShot drops extraArgs and retries once on old-SDK/CLI extra-args rejection', async (t) => {
  const messages = [
    'Unknown argument: --no-chat-recording',
    'Unrecognized key(s) in object: extraArgs',
    'chat-recording is not supported by this CLI',
    'no-chat-recording: unknown option',
    'Error: extraArgs are rejected',
  ];
  for (const errorMessage of messages) {
    const dir = makeDir(t);
    t.after(() => __setQwenQueryForTests(null));
    const { queryFn, calls } = makeCapturingQuery((request, callNumber) => (async function* fake() {
      if (callNumber === 1) {
        throw new Error(errorMessage);
      }
      yield { type: 'assistant', message: { content: [{ type: 'text', text: 'retried ok' }] } };
      yield { type: 'result', result: 'retried ok' };
    })());
    __setQwenQueryForTests(queryFn);

    const text = await askOneShot({
      provider: 'qwen',
      prompt: 'hello',
      qwenMateDir: dir,
    });

    assert.equal(text, 'retried ok', errorMessage);
    assert.equal(calls.length, 2, `exactly one retry for: ${errorMessage}`);
    assert.deepEqual(calls[0].options.extraArgs, ['--no-chat-recording']);
    assert.equal('extraArgs' in calls[1].options, false, 'retry must drop extraArgs');
    // The second defence stays in place on the retry.
    const envPath = calls[1].options.env?.QWEN_CODE_SYSTEM_DEFAULTS_PATH;
    assert.equal(basename(envPath), ONESHOT_MANAGED_MEMORY_AND_THINKING_OFF_OVERRIDES_FILE_NAME);
    assert.equal(JSON.parse(readFileSync(envPath, 'utf8')).general.chatRecording, false);
  }
});

test('askOneShot retries once when query() throws synchronously with a compat error', async (t) => {
  const dir = makeDir(t);
  t.after(() => __setQwenQueryForTests(null));
  const calls = [];
  __setQwenQueryForTests((request) => {
    calls.push(request.options.extraArgs ? [...request.options.extraArgs] : null);
    if (calls.length === 1) {
      throw new Error('Unknown argument: --no-chat-recording');
    }
    return (async function* fake() {
      yield { type: 'result', result: 'second try' };
    })();
  });

  const text = await askOneShot({ provider: 'qwen', prompt: 'hi', qwenMateDir: dir });
  assert.equal(text, 'second try');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], ['--no-chat-recording']);
  assert.equal(calls[1], null);
});

test('askOneShot does not retry unrelated startup errors', async (t) => {
  const dir = makeDir(t);
  t.after(() => __setQwenQueryForTests(null));
  const { queryFn, calls } = makeCapturingQuery(() => (async function* fake() {
    throw new Error('network unreachable');
  })());
  __setQwenQueryForTests(queryFn);

  await assert.rejects(
    () => askOneShot({ provider: 'qwen', prompt: 'hi', qwenMateDir: dir }),
    /network unreachable/
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].options.extraArgs, ['--no-chat-recording']);
});

test('askOneShot does not retry once any text was produced', async (t) => {
  const dir = makeDir(t);
  t.after(() => __setQwenQueryForTests(null));
  const { queryFn, calls } = makeCapturingQuery(() => (async function* fake() {
    yield {
      type: 'partial_assistant',
      message: { content: [{ type: 'text', text: 'partial answer' }] },
    };
    throw new Error('Unknown argument: --no-chat-recording');
  })());
  __setQwenQueryForTests(queryFn);

  await assert.rejects(
    () => askOneShot({ provider: 'qwen', prompt: 'hi', qwenMateDir: dir }),
    /Unknown argument/
  );
  assert.equal(calls.length, 1, 'must not retry after text reached the caller');
});

test('askOneShot retries at most once when the compat error persists', async (t) => {
  const dir = makeDir(t);
  t.after(() => __setQwenQueryForTests(null));
  const { queryFn, calls } = makeCapturingQuery(() => (async function* fake() {
    throw new Error("Unrecognized key(s) in object: 'extraArgs'");
  })());
  __setQwenQueryForTests(queryFn);

  await assert.rejects(
    () => askOneShot({ provider: 'qwen', prompt: 'hi', qwenMateDir: dir }),
    /Unrecognized key/
  );
  assert.equal(calls.length, 2, 'one initial attempt + exactly one retry');
  assert.deepEqual(calls[0].options.extraArgs, ['--no-chat-recording']);
  assert.equal('extraArgs' in calls[1].options, false);
});

test('askOneShot retry resets the snapshot tracker and delivers the retried text once', async (t) => {
  const dir = makeDir(t);
  t.after(() => __setQwenQueryForTests(null));
  const deltas = [];
  const { queryFn, calls } = makeCapturingQuery((request, callNumber) => (async function* fake() {
    if (callNumber === 1) {
      yield { type: 'system', subtype: 'init', session_id: 'x' };
      throw new Error('Unknown argument: --no-chat-recording');
    }
    yield { type: 'assistant', message: { content: [{ type: 'text', text: 'full title' }] } };
    yield { type: 'result', result: 'full title' };
  })());
  __setQwenQueryForTests(queryFn);

  const text = await askOneShot({
    provider: 'qwen',
    prompt: 'hi',
    onDelta: (delta) => deltas.push(delta),
    qwenMateDir: dir,
  });
  assert.equal(text, 'full title');
  assert.equal(calls.length, 2);
  assert.deepEqual(deltas, ['full title']);
});

test('askOneShot rejects unsupported providers and short-circuits blank prompts', async (t) => {
  let calls = 0;
  __setQwenQueryForTests(() => {
    calls += 1;
    return (async function* fake() {
      yield { type: 'result', result: 'nope' };
    })();
  });
  t.after(() => __setQwenQueryForTests(null));

  await assert.rejects(() => askOneShot({ provider: 'openai', prompt: 'hi' }), /Unsupported ask provider/);
  assert.equal(await askOneShot({ provider: 'qwen', prompt: '   ' }), '');
  assert.equal(calls, 0);
});
