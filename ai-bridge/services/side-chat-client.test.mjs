import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  isPlaceholderApiKey,
  readQwenSettingsPair,
  resolveDirectChatConfig,
  resolveThinkingOffFields,
  requestDirectChatCompletion,
  stripThinkBlocks,
} from './side-chat-client.js';

function makeDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeQwenSettings(baseDir, settings, raw) {
  const qwenDir = join(baseDir, '.qwen');
  mkdirSync(qwenDir, { recursive: true });
  const file = join(qwenDir, 'settings.json');
  writeFileSync(file, raw !== undefined ? raw : JSON.stringify(settings, null, 2), 'utf8');
  return file;
}

function jsonResponse(status, body, { withCancel } = {}) {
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

function directSettings({
  bucket = 'openai',
  modelId = 'deepseek-chat',
  baseUrl = 'https://api.deepseek.com',
  envKey = 'DEEPSEEK_API_KEY',
  envValue = 'sk-real-test-key',
  fastModel = modelId,
  wireApi,
  providerProtocol,
  selectedType = 'openai',
  modelName = modelId,
} = {}) {
  const entry = { id: modelId, name: modelId, baseUrl, envKey };
  if (wireApi) entry.wireApi = wireApi;
  const settings = {
    security: { auth: { selectedType } },
    model: { name: modelName, baseUrl },
    modelProviders: { [bucket]: [entry] },
    env: envValue === undefined ? {} : { [envKey]: envValue },
  };
  if (fastModel !== undefined && fastModel !== null) settings.fastModel = fastModel;
  if (providerProtocol) settings.providerProtocol = providerProtocol;
  return settings;
}

// ---------------------------------------------------------------------------
// isPlaceholderApiKey
// ---------------------------------------------------------------------------

test('isPlaceholderApiKey rejects empty, template and literal placeholders', () => {
  const placeholders = [
    '',
    '   ',
    null,
    undefined,
    42,
    '${DEEPSEEK_API_KEY}',
    '$DEEPSEEK_API_KEY',
    '<your-api-key>',
    '...',
    'sk-...',
    '***',
    'xxxx',
    'sk-xxxxxx',
    'your-api-key-here',
    'my_api_key',
    'placeholder',
    'changeme',
    'change-me',
    'none',
    'null',
    'undefined',
    'todo',
  ];
  for (const raw of placeholders) {
    assert.equal(isPlaceholderApiKey(raw), true, `expected placeholder: ${JSON.stringify(raw)}`);
  }
});

test('isPlaceholderApiKey accepts realistic API keys', () => {
  for (const raw of ['sk-real-test-key', 'sk-ant-api03-abcdef', 'user-env-key', 'project-env-key']) {
    assert.equal(isPlaceholderApiKey(raw), false, raw);
  }
});

// ---------------------------------------------------------------------------
// readQwenSettingsPair
// ---------------------------------------------------------------------------

test('readQwenSettingsPair reads project and user settings (JSONC comments allowed)', (t) => {
  const homeDir = makeDir(t, 'side-chat-home-');
  const cwd = makeDir(t, 'side-chat-proj-');
  writeQwenSettings(homeDir, { fastModel: 'user-fast', env: { USER_KEY: 'u' } });
  writeQwenSettings(
    cwd,
    null,
    '{\n  // project comment\n  "fastModel": "project-fast",\n  "env": { "PROJ_KEY": "p" },\n}\n'
  );

  const pair = readQwenSettingsPair({ cwd, homeDir });
  assert.equal(pair.userSettings.fastModel, 'user-fast');
  assert.equal(pair.projectSettings.fastModel, 'project-fast');
  assert.deepEqual(pair.projectSettings.env, { PROJ_KEY: 'p' });
});

test('readQwenSettingsPair degrades to empty objects for missing or malformed files', (t) => {
  const homeDir = makeDir(t, 'side-chat-home-');
  writeQwenSettings(homeDir, null, '{ not valid json');

  const missing = readQwenSettingsPair({ cwd: null, homeDir });
  assert.deepEqual(missing, { projectSettings: {}, userSettings: {} });

  const safeDefault = readQwenSettingsPair({ cwd: makeDir(t, 'side-chat-proj-'), homeDir });
  assert.deepEqual(safeDefault, { projectSettings: {}, userSettings: {} });
});

// ---------------------------------------------------------------------------
// resolveDirectChatConfig: model selection order
// ---------------------------------------------------------------------------

test('resolveDirectChatConfig prefers a non-sentinel preferredModel over fastModel and session model', (t) => {
  const homeDir = makeDir(t, 'side-chat-home-');
  const cwd = makeDir(t, 'side-chat-proj-');
  const baseUrl = 'https://api.deepseek.com';
  writeQwenSettings(cwd, {
    security: { auth: { selectedType: 'openai' } },
    model: { name: 'm-name', baseUrl },
    fastModel: 'm-fast',
    modelProviders: {
      openai: ['m-preferred', 'm-fast', 'm-session', 'm-name'].map((id) => ({
        id,
        name: id,
        baseUrl,
        envKey: 'DEEPSEEK_API_KEY',
      })),
    },
    env: { DEEPSEEK_API_KEY: 'sk-real-key' },
  });

  const config = resolveDirectChatConfig({
    cwd,
    homeDir,
    preferredModel: 'm-preferred',
    model: 'm-session',
    useFastModel: true,
  });
  assert.equal(config.model, 'm-preferred');
});

test('resolveDirectChatConfig ignores sentinel preferredModel values and keeps the normal order', (t) => {
  const homeDir = makeDir(t, 'side-chat-home-');
  const cwd = makeDir(t, 'side-chat-proj-');
  const baseUrl = 'https://api.deepseek.com';
  const settings = {
    security: { auth: { selectedType: 'openai' } },
    model: { name: 'm-name', baseUrl },
    modelProviders: {
      openai: ['m-fast', 'm-session', 'm-name'].map((id) => ({
        id,
        name: id,
        baseUrl,
        envKey: 'DEEPSEEK_API_KEY',
      })),
    },
    env: { DEEPSEEK_API_KEY: 'sk-real-key' },
  };
  writeQwenSettings(cwd, { ...settings, fastModel: 'm-fast' });

  for (const sentinel of [null, undefined, '', '   ', 'auto', 'AUTO', 'default', '(default)', 'qwen-default', 'config-default', '-x']) {
    const config = resolveDirectChatConfig({
      cwd,
      homeDir,
      preferredModel: sentinel,
      model: 'm-session',
      useFastModel: true,
    });
    assert.equal(config?.model, 'm-fast', `sentinel ${JSON.stringify(sentinel)} must fall back to fastModel`);
  }
});

test('resolveDirectChatConfig useFastModel=false skips fastModel: session model > settings.model.name', (t) => {
  const homeDir = makeDir(t, 'side-chat-home-');
  const cwd = makeDir(t, 'side-chat-proj-');
  const baseUrl = 'https://api.deepseek.com';
  writeQwenSettings(cwd, {
    security: { auth: { selectedType: 'openai' } },
    model: { name: 'm-name', baseUrl },
    fastModel: 'm-fast',
    modelProviders: {
      openai: ['m-fast', 'm-session', 'm-name'].map((id) => ({
        id,
        name: id,
        baseUrl,
        envKey: 'DEEPSEEK_API_KEY',
      })),
    },
    env: { DEEPSEEK_API_KEY: 'sk-real-key' },
  });

  let config = resolveDirectChatConfig({ cwd, homeDir, model: 'm-session', useFastModel: false });
  assert.equal(config?.model, 'm-session');

  config = resolveDirectChatConfig({ cwd, homeDir, model: null, useFastModel: false });
  assert.equal(config?.model, 'm-name');
});

test('resolveDirectChatConfig default useFastModel order is fastModel > session model > settings.model.name', (t) => {
  const homeDir = makeDir(t, 'side-chat-home-');
  const cwd = makeDir(t, 'side-chat-proj-');
  const baseUrl = 'https://api.deepseek.com';
  const settings = {
    security: { auth: { selectedType: 'openai' } },
    model: { name: 'm-name', baseUrl },
    modelProviders: {
      openai: ['m-fast', 'm-session', 'm-name'].map((id) => ({
        id,
        name: id,
        baseUrl,
        envKey: 'DEEPSEEK_API_KEY',
      })),
    },
    env: { DEEPSEEK_API_KEY: 'sk-real-key' },
  };

  writeQwenSettings(cwd, { ...settings, fastModel: 'm-fast' });
  assert.equal(resolveDirectChatConfig({ cwd, homeDir, model: 'm-session' })?.model, 'm-fast');

  writeQwenSettings(cwd, settings);
  assert.equal(resolveDirectChatConfig({ cwd, homeDir, model: 'm-session' })?.model, 'm-session');
  assert.equal(resolveDirectChatConfig({ cwd, homeDir, model: null })?.model, 'm-name');
});

// ---------------------------------------------------------------------------
// resolveDirectChatConfig: credentials + protocol rules
// ---------------------------------------------------------------------------

test('resolveDirectChatConfig credential priority is project > user > process.env and rejects placeholders', (t) => {
  const envKey = 'QWENMATE_SIDE_CHAT_TEST_KEY';
  const original = process.env[envKey];
  try {
    const homeDir = makeDir(t, 'side-chat-home-');
    const cwd = makeDir(t, 'side-chat-proj-');
    writeQwenSettings(homeDir, directSettings({ envKey, envValue: 'user-env-key' }));
    writeQwenSettings(cwd, { env: { [envKey]: 'project-env-key' } });
    process.env[envKey] = 'process-env-key';

    assert.equal(resolveDirectChatConfig({ cwd, homeDir, model: 'deepseek-chat' })?.apiKey, 'project-env-key');

    writeQwenSettings(cwd, { env: { [envKey]: `\${${envKey}}` } });
    assert.equal(resolveDirectChatConfig({ cwd, homeDir, model: 'deepseek-chat' })?.apiKey, 'user-env-key');

    writeQwenSettings(homeDir, directSettings({ envKey, envValue: 'your-api-key-here' }));
    assert.equal(resolveDirectChatConfig({ cwd, homeDir, model: 'deepseek-chat' })?.apiKey, 'process-env-key');

    process.env[envKey] = 'sk-...';
    writeQwenSettings(homeDir, { ...directSettings({ envKey }), env: {} });
    assert.equal(resolveDirectChatConfig({ cwd, homeDir, model: 'deepseek-chat' }), null);
  } finally {
    if (original === undefined) {
      delete process.env[envKey];
    } else {
      process.env[envKey] = original;
    }
  }
});

test('resolveDirectChatConfig parses authType:model\\0endpoint selectors and pins the matching provider', (t) => {
  const homeDir = makeDir(t, 'side-chat-home-');
  const cwd = makeDir(t, 'side-chat-proj-');
  const baseUrl = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
  writeQwenSettings(cwd, {
    security: { auth: { selectedType: 'openai' } },
    modelProviders: {
      openai: [
        { id: 'shared-model', baseUrl: 'https://api.deepseek.com', envKey: 'DEEPSEEK_API_KEY' },
      ],
      mygw: [{ id: 'shared-model', baseUrl, envKey: 'DASHSCOPE_API_KEY' }],
    },
    providerProtocol: { mygw: 'openai' },
    env: { DEEPSEEK_API_KEY: 'sk-deepseek-key', DASHSCOPE_API_KEY: 'sk-dashscope-key' },
  });

  const config = resolveDirectChatConfig({
    cwd,
    homeDir,
    model: `openai:shared-model\0${baseUrl}`,
  });
  assert.ok(config, 'selector must resolve');
  assert.equal(config.model, 'shared-model');
  assert.equal(config.baseUrl, baseUrl);
  assert.equal(config.envKey, 'DASHSCOPE_API_KEY');
  assert.equal(config.apiKey, 'sk-dashscope-key');
});

test('resolveDirectChatConfig returns null for non chat-completions protocols', (t) => {
  const cases = [
    {
      name: 'qwen-oauth selectedType',
      settings: {
        security: { auth: { selectedType: 'qwen-oauth' } },
        model: { name: 'qwen3-coder-plus', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
        env: { OPENAI_API_KEY: 'sk-should-not-be-used' },
      },
    },
    {
      name: 'anthropic selector prefix',
      settings: {
        fastModel: 'anthropic:claude-sonnet',
        modelProviders: { anthropic: [{ id: 'claude-sonnet', baseUrl: 'https://api.anthropic.com', envKey: 'ANTHROPIC_API_KEY' }] },
        env: { ANTHROPIC_API_KEY: 'sk-ant-real' },
      },
    },
    {
      name: 'anthropic bucket',
      settings: directSettings({ bucket: 'anthropic', modelId: 'claude-sonnet', baseUrl: 'https://api.anthropic.com', envKey: 'ANTHROPIC_API_KEY', selectedType: 'anthropic' }),
    },
    {
      name: 'gemini bucket',
      settings: directSettings({ bucket: 'gemini', modelId: 'gemini-2.5-pro', baseUrl: 'https://generativelanguage.googleapis.com', envKey: 'GEMINI_API_KEY', selectedType: 'gemini' }),
    },
    {
      name: 'vertex-ai bucket',
      settings: directSettings({ bucket: 'vertex-ai', modelId: 'gemini-2.5-pro', baseUrl: 'https://aiplatform.googleapis.com', envKey: 'VERTEX_KEY', selectedType: 'vertex-ai' }),
    },
    {
      name: 'openai-responses bucket',
      settings: directSettings({ bucket: 'openai-responses', modelId: 'gpt-5-mini', baseUrl: 'https://api.openai.com/v1', envKey: 'OPENAI_API_KEY', selectedType: 'openai-responses' }),
    },
    {
      name: 'wireApi responses',
      settings: directSettings({ wireApi: 'responses' }),
    },
    {
      name: 'responses selector prefix',
      settings: { ...directSettings({}), fastModel: 'openai-responses:deepseek-chat' },
    },
  ];

  for (const testCase of cases) {
    const homeDir = makeDir(t, 'side-chat-home-');
    const cwd = makeDir(t, 'side-chat-proj-');
    writeQwenSettings(cwd, testCase.settings);
    const config = resolveDirectChatConfig({ cwd, homeDir, model: testCase.settings.fastModel || testCase.settings.model?.name });
    assert.equal(config, null, testCase.name);
  }
});

test('resolveDirectChatConfig returns null when baseUrl or apiKey is unusable', (t) => {
  const homeDir = makeDir(t, 'side-chat-home-');
  const cwd = makeDir(t, 'side-chat-proj-');
  const savedDeepseekKey = process.env.DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  t.after(() => {
    if (savedDeepseekKey === undefined) {
      delete process.env.DEEPSEEK_API_KEY;
    } else {
      process.env.DEEPSEEK_API_KEY = savedDeepseekKey;
    }
  });

  // Missing credentials entirely.
  writeQwenSettings(cwd, { ...directSettings({}), env: {} });
  assert.equal(resolveDirectChatConfig({ cwd, homeDir, model: 'deepseek-chat' }), null);

  // Credentials embedded in the URL are rejected.
  writeQwenSettings(cwd, directSettings({ baseUrl: 'https://user:pass@api.deepseek.com' }));
  assert.equal(resolveDirectChatConfig({ cwd, homeDir, model: 'deepseek-chat' }), null);

  // Non-HTTP baseUrl is rejected.
  writeQwenSettings(cwd, directSettings({ baseUrl: 'ftp://api.deepseek.com' }));
  assert.equal(resolveDirectChatConfig({ cwd, homeDir, model: 'deepseek-chat' }), null);
});

test('resolveDirectChatConfig env-only route works without modelProviders (OPENAI_BASE_URL + OPENAI_API_KEY)', (t) => {
  const homeDir = makeDir(t, 'side-chat-home-');
  const cwd = makeDir(t, 'side-chat-proj-');
  writeQwenSettings(cwd, {
    security: { auth: { selectedType: 'openai' } },
    model: { name: 'gpt-4o-mini' },
    env: { OPENAI_BASE_URL: 'https://api.openai.com/v1', OPENAI_API_KEY: 'sk-openai-real' },
  });

  const config = resolveDirectChatConfig({ cwd, homeDir });
  assert.deepEqual(config, {
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-openai-real',
    model: 'gpt-4o-mini',
    envKey: 'OPENAI_API_KEY',
    protocol: 'openai',
  });
});

// ---------------------------------------------------------------------------
// resolveThinkingOffFields
// ---------------------------------------------------------------------------

test('resolveThinkingOffFields maps endpoints/models to protocol-level thinking-off fields', () => {
  assert.deepEqual(resolveThinkingOffFields('https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen3-coder-flash'), {
    enable_thinking: false,
  });
  assert.deepEqual(resolveThinkingOffFields('https://dashscope-intl.aliyuncs.com/compatible-mode/v1', 'qwen-plus'), {
    enable_thinking: false,
  });

  for (const [baseUrl, modelId] of [
    ['https://api.deepseek.com', 'deepseek-chat'],
    ['https://api.deepseek.com/v1', 'any-model'],
    ['https://api.xiaomimimo.com/v1', 'mimo-v2-flash'],
    ['https://open.bigmodel.cn/api/paas/v4', 'glm-4.7'],
    ['https://api.z.ai/api/paas/v4', 'glm-4.7'],
    ['https://custom.gateway.example/v1', 'mimo-v2-flash'],
    ['https://custom.gateway.example/v1', 'deepseek-chat'],
    ['https://custom.gateway.example/v1', 'glm-4.7'],
  ]) {
    assert.deepEqual(resolveThinkingOffFields(baseUrl, modelId), { thinking: { type: 'disabled' } }, `${baseUrl} / ${modelId}`);
  }

  assert.deepEqual(resolveThinkingOffFields('https://api.openai.com/v1', 'gpt-4o-mini'), {});
  assert.deepEqual(resolveThinkingOffFields('', ''), {});
});

// ---------------------------------------------------------------------------
// requestDirectChatCompletion
// ---------------------------------------------------------------------------

const BASE_CONFIG = {
  baseUrl: 'https://api.deepseek.com/',
  apiKey: 'sk-real-secret-key',
  model: 'deepseek-chat',
};

test('requestDirectChatCompletion posts system/user messages and reads choices[0].message.content', async () => {
  const captured = [];
  const content = await requestDirectChatCompletion(BASE_CONFIG, {
    systemPrompt: 'You are a helper.',
    userPrompt: 'Predict the next message.',
    fetchFn: async (url, options) => {
      captured.push({ url, options });
      return jsonResponse(200, {
        choices: [{ message: { content: 'run the tests', reasoning_content: 'ignored reasoning' } }],
      }).response;
    },
  });

  assert.equal(content, 'run the tests');
  assert.equal(captured.length, 1);
  const { url, options } = captured[0];
  assert.equal(url, 'https://api.deepseek.com/chat/completions');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers['Content-Type'], 'application/json');
  assert.equal(options.headers.Authorization, 'Bearer sk-real-secret-key');
  assert.ok(options.signal, 'AbortController signal must be attached');

  const body = JSON.parse(options.body);
  assert.equal(body.model, 'deepseek-chat');
  assert.equal(body.stream, false);
  assert.equal(body.max_tokens, 64, 'default maxTokens');
  assert.equal(body.temperature, 0.2, 'default temperature');
  assert.deepEqual(body.messages, [
    { role: 'system', content: 'You are a helper.' },
    { role: 'user', content: 'Predict the next message.' },
  ]);
  assert.deepEqual(body.thinking, { type: 'disabled' });
  assert.equal(body.enable_thinking, undefined);
});

test('requestDirectChatCompletion honors custom maxTokens, temperature and DashScope enable_thinking', async () => {
  let body = null;
  const content = await requestDirectChatCompletion(
    {
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      apiKey: 'sk-dashscope-real',
      model: 'qwen3-coder-flash',
    },
    {
      systemPrompt: 'sys',
      userPrompt: 'user',
      maxTokens: 80,
      temperature: 0.2,
      label: 'title',
      fetchFn: async (url, options) => {
        body = JSON.parse(options.body);
        return jsonResponse(200, { choices: [{ message: { content: 'ok' } }] }).response;
      },
    }
  );

  assert.equal(content, 'ok');
  assert.equal(body.max_tokens, 80);
  assert.equal(body.temperature, 0.2);
  assert.equal(body.enable_thinking, false);
  assert.equal(body.thinking, undefined);
});

test('requestDirectChatCompletion ignores reasoning_content and returns empty string for non-string content', async () => {
  for (const message of [
    { content: null, reasoning_content: 'should be ignored' },
    { reasoning_content: 'only reasoning' },
    { content: 123 },
  ]) {
    const content = await requestDirectChatCompletion(BASE_CONFIG, {
      systemPrompt: 's',
      userPrompt: 'u',
      fetchFn: async () => jsonResponse(200, { choices: [{ message }] }).response,
    });
    assert.equal(content, '');
  }
  const noChoices = await requestDirectChatCompletion(BASE_CONFIG, {
    systemPrompt: 's',
    userPrompt: 'u',
    fetchFn: async () => jsonResponse(200, {}).response,
  });
  assert.equal(noChoices, '');
});

test('requestDirectChatCompletion cancels the 400/422 body and retries once with the pure OpenAI body', async () => {
  for (const status of [400, 422]) {
    const bodies = [];
    const first = jsonResponse(status, { error: { message: 'thinking not supported' } }, { withCancel: true });
    const content = await requestDirectChatCompletion(BASE_CONFIG, {
      systemPrompt: 's',
      userPrompt: 'u',
      fetchFn: async (url, options) => {
        bodies.push(JSON.parse(options.body));
        if (bodies.length === 1) return first.response;
        return jsonResponse(200, { choices: [{ message: { content: 'ok' } }] }).response;
      },
    });

    assert.equal(content, 'ok', `status ${status}`);
    assert.equal(bodies.length, 2, `retries exactly once on ${status}`);
    assert.deepEqual(bodies[0].thinking, { type: 'disabled' });
    assert.equal(bodies[1].thinking, undefined, 'retry body has no thinking field');
    assert.equal(bodies[1].enable_thinking, undefined);
    assert.equal(bodies[1].model, bodies[0].model);
    assert.equal(bodies[1].messages.length, 2);
    assert.equal(first.wasCancelled(), true, 'the rejected body must be safely cancelled before retrying');
  }
});

test('requestDirectChatCompletion cancels the rejected response body before retrying', async () => {
  let cancelCalls = 0;
  let fetchCalls = 0;
  const content = await requestDirectChatCompletion(BASE_CONFIG, {
    systemPrompt: 's',
    userPrompt: 'u',
    fetchFn: async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        return {
          ok: false,
          status: 400,
          body: {
            cancel: async () => {
              cancelCalls += 1;
            },
          },
          json: async () => ({}),
        };
      }
      return jsonResponse(200, { choices: [{ message: { content: 'recovered' } }] }).response;
    },
  });
  assert.equal(content, 'recovered');
  assert.equal(cancelCalls, 1, 'rejected response body must be cancelled exactly once');
  assert.equal(fetchCalls, 2);
});

test('requestDirectChatCompletion does not retry 400 when no thinkingOffFields were attached', async () => {
  let fetchCalls = 0;
  await assert.rejects(
    () =>
      requestDirectChatCompletion(
        { baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-openai-real', model: 'gpt-4o-mini' },
        {
          systemPrompt: 's',
          userPrompt: 'u',
          fetchFn: async (url, options) => {
            fetchCalls += 1;
            const body = JSON.parse(options.body);
            assert.equal(body.thinking, undefined);
            assert.equal(body.enable_thinking, undefined);
            return jsonResponse(400, { error: 'bad request' }).response;
          },
        }
      ),
    /HTTP status 400/
  );
  assert.equal(fetchCalls, 1);
});

test('requestDirectChatCompletion error messages never leak the apiKey or URL', async () => {
  const config = {
    baseUrl: 'https://api.deepseek.com',
    apiKey: 'sk-super-secret-value-123',
    model: 'deepseek-chat',
  };
  for (const status of [401, 500, 503]) {
    await assert.rejects(
      () =>
        requestDirectChatCompletion(config, {
          systemPrompt: 's',
          userPrompt: 'u',
          label: 'title',
          fetchFn: async () => jsonResponse(status, { error: 'boom' }).response,
        }),
      (error) => {
        assert.match(error.message, new RegExp(`title HTTP status ${status}`));
        assert.equal(error.message.includes(config.apiKey), false, 'apiKey must never be logged');
        assert.equal(error.message.includes('api.deepseek.com'), false, 'URL must not be echoed');
        return true;
      }
    );
  }

  // Network failure from fetch: the raw error must be rethrown without the key.
  await assert.rejects(
    () =>
      requestDirectChatCompletion(config, {
        systemPrompt: 's',
        userPrompt: 'u',
        label: 'title',
        fetchFn: async () => {
          throw new Error('ECONNREFUSED');
        },
      }),
    (error) => {
      assert.equal(error.message.includes(config.apiKey), false);
      return true;
    }
  );
});

test('requestDirectChatCompletion aborts and reports a timeout when fetch hangs', async () => {
  let sawAbort = false;
  const startedAt = Date.now();
  await assert.rejects(
    () =>
      requestDirectChatCompletion(
        { baseUrl: 'https://api.deepseek.com', apiKey: 'sk-timeout-key', model: 'deepseek-chat' },
        {
          systemPrompt: 's',
          userPrompt: 'u',
          timeoutMs: 40,
          label: 'title',
          fetchFn: (url, { signal }) =>
            new Promise((resolve, reject) => {
              signal.addEventListener('abort', () => {
                sawAbort = true;
                reject(new Error('aborted by signal'));
              });
            }),
        }
      ),
    /title request timed out/
  );
  assert.equal(sawAbort, true, 'the AbortController signal must abort on timeout');
  assert.ok(Date.now() - startedAt < 2000);
});

test('requestDirectChatCompletion throws on missing config or fetch implementation', async () => {
  await assert.rejects(() => requestDirectChatCompletion(null), /configuration is missing/);
  await assert.rejects(
    () =>
      requestDirectChatCompletion(BASE_CONFIG, {
        systemPrompt: 's',
        userPrompt: 'u',
        fetchFn: null,
      }),
    /fetch implementation is unavailable/
  );
});

// ---------------------------------------------------------------------------
// stripThinkBlocks
// ---------------------------------------------------------------------------

test('stripThinkBlocks removes closed and unclosed <think> blocks', () => {
  assert.equal(stripThinkBlocks('<think>plan</think>run the tests'), 'run the tests');
  assert.equal(stripThinkBlocks('<THINK>multi\nline</THINK>\n  answer'), '\n  answer');
  assert.equal(stripThinkBlocks('answer<think>unclosed tail reasoning'), 'answer');
  assert.equal(stripThinkBlocks('<think>a</think><think>b</think>{"title":"x"}'), '{"title":"x"}');
  assert.equal(stripThinkBlocks('<think>only reasoning, nothing after'), '');
  assert.equal(stripThinkBlocks('plain text'), 'plain text');
  assert.equal(stripThinkBlocks(null), '');
  assert.equal(stripThinkBlocks(undefined), '');
});
