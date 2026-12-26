import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MANAGED_MEMORY_FILE_NAME,
  MANAGED_MEMORY_OVERRIDES_FILE_NAME,
  MANAGED_MEMORY_AND_THINKING_OFF_OVERRIDES_FILE_NAME,
  THINKING_OFF_OVERRIDES_FILE_NAME,
  ONESHOT_OVERRIDES_FILE_NAME,
  ONESHOT_MANAGED_MEMORY_OVERRIDES_FILE_NAME,
  ONESHOT_THINKING_OFF_OVERRIDES_FILE_NAME,
  ONESHOT_MANAGED_MEMORY_AND_THINKING_OFF_OVERRIDES_FILE_NAME,
  managedMemoryQueryEnv,
} from './managed-memory-env.js';

function makeTempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'managed-memory-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeToggle(dir, value) {
  writeFileSync(
    join(dir, MANAGED_MEMORY_FILE_NAME),
    JSON.stringify({ managedMemoryEnabled: value }),
    'utf8'
  );
}

test('missing projection reads as OFF: injects the memory-off overrides', (t) => {
  const dir = makeTempDir(t);

  const env = managedMemoryQueryEnv(dir);

  assert.deepEqual(env, {
    QWEN_CODE_SYSTEM_DEFAULTS_PATH: join(dir, MANAGED_MEMORY_OVERRIDES_FILE_NAME),
  });
  const overrides = JSON.parse(readFileSync(join(dir, MANAGED_MEMORY_OVERRIDES_FILE_NAME), 'utf8'));
  assert.deepEqual(overrides, {
    memory: { enableManagedAutoMemory: false, enableManagedAutoDream: false },
  });
});

test('toggle OFF injects; toggle ON injects nothing (follow CLI config)', (t) => {
  const dir = makeTempDir(t);

  writeToggle(dir, false);
  assert.ok(managedMemoryQueryEnv(dir), 'OFF must inject');

  writeToggle(dir, true);
  assert.equal(managedMemoryQueryEnv(dir), undefined, 'ON must not inject');
});

test('projection change is picked up without restart (mtime cache)', (t) => {
  const dir = makeTempDir(t);

  writeToggle(dir, false);
  assert.ok(managedMemoryQueryEnv(dir));

  writeToggle(dir, true);
  assert.equal(managedMemoryQueryEnv(dir), undefined);

  writeToggle(dir, false);
  assert.ok(managedMemoryQueryEnv(dir));
});

test('corrupt projection reads as OFF', (t) => {
  const dir = makeTempDir(t);
  writeFileSync(join(dir, MANAGED_MEMORY_FILE_NAME), '{"managedMemoryEnabled": tru', 'utf8');

  assert.ok(managedMemoryQueryEnv(dir));
});

test('corrupt overrides are rewritten to the memory-off fragment', (t) => {
  const dir = makeTempDir(t);
  writeToggle(dir, false);
  writeFileSync(join(dir, MANAGED_MEMORY_OVERRIDES_FILE_NAME), 'not json', 'utf8');

  managedMemoryQueryEnv(dir);

  const overrides = JSON.parse(readFileSync(join(dir, MANAGED_MEMORY_OVERRIDES_FILE_NAME), 'utf8'));
  assert.deepEqual(overrides, {
    memory: { enableManagedAutoMemory: false, enableManagedAutoDream: false },
  });
});

test('repeated calls with stable state do not rewrite the overrides file', (t) => {
  const dir = makeTempDir(t);
  writeToggle(dir, false);

  managedMemoryQueryEnv(dir);
  const overridesPath = join(dir, MANAGED_MEMORY_OVERRIDES_FILE_NAME);
  const first = readFileSync(overridesPath, 'utf8');
  const mtimeMs = statSync(overridesPath).mtimeMs;

  managedMemoryQueryEnv(dir);
  assert.equal(readFileSync(overridesPath, 'utf8'), first);
  assert.equal(statSync(overridesPath).mtimeMs, mtimeMs);
});

// ─── Thinking switch (disableThinking) quadrants ───

test('memory OFF + disableThinking injects the combined memory-off/thinking-off fragment', (t) => {
  const dir = makeTempDir(t);
  writeToggle(dir, false);

  const env = managedMemoryQueryEnv(dir, { disableThinking: true });

  const overridesPath = join(dir, MANAGED_MEMORY_AND_THINKING_OFF_OVERRIDES_FILE_NAME);
  assert.deepEqual(env, { QWEN_CODE_SYSTEM_DEFAULTS_PATH: overridesPath });
  const overrides = JSON.parse(readFileSync(overridesPath, 'utf8'));
  assert.deepEqual(overrides, {
    memory: { enableManagedAutoMemory: false, enableManagedAutoDream: false },
    model: { reasoningEffort: 'none' },
  });
  assert.equal(overrides.memory.enableManagedAutoMemory, false);
  assert.equal(overrides.memory.enableManagedAutoDream, false);
  assert.equal(overrides.model.reasoningEffort, 'none');
});

test('memory ON + disableThinking injects a thinking-off-only fragment', (t) => {
  const dir = makeTempDir(t);
  writeToggle(dir, true);

  const env = managedMemoryQueryEnv(dir, { disableThinking: true });

  const overridesPath = join(dir, THINKING_OFF_OVERRIDES_FILE_NAME);
  assert.deepEqual(env, { QWEN_CODE_SYSTEM_DEFAULTS_PATH: overridesPath });
  const overrides = JSON.parse(readFileSync(overridesPath, 'utf8'));
  assert.deepEqual(overrides, { model: { reasoningEffort: 'none' } });
  assert.equal('memory' in overrides, false, 'memory is ON, so no memory key may be injected');
});

test('thinking ON and OFF use separate fragment files; stable repeats never rewrite them', (t) => {
  const dir = makeTempDir(t);
  writeToggle(dir, false);

  const thinkingOn = managedMemoryQueryEnv(dir, { disableThinking: false });
  const thinkingOff = managedMemoryQueryEnv(dir, { disableThinking: true });
  const onPath = join(dir, MANAGED_MEMORY_OVERRIDES_FILE_NAME);
  const offPath = join(dir, MANAGED_MEMORY_AND_THINKING_OFF_OVERRIDES_FILE_NAME);

  assert.notEqual(onPath, offPath, 'the two states must not share one fragment file');
  assert.deepEqual(thinkingOn, { QWEN_CODE_SYSTEM_DEFAULTS_PATH: onPath });
  assert.deepEqual(thinkingOff, { QWEN_CODE_SYSTEM_DEFAULTS_PATH: offPath });

  // Alternating states must not overwrite each other.
  assert.equal('model' in JSON.parse(readFileSync(onPath, 'utf8')), false);
  assert.equal(JSON.parse(readFileSync(offPath, 'utf8')).model.reasoningEffort, 'none');

  const onMtimeMs = statSync(onPath).mtimeMs;
  const offMtimeMs = statSync(offPath).mtimeMs;
  managedMemoryQueryEnv(dir, { disableThinking: false });
  managedMemoryQueryEnv(dir, { disableThinking: true });
  assert.equal(statSync(onPath).mtimeMs, onMtimeMs, 'a stable repeat must not rewrite the thinking-on fragment');
  assert.equal(statSync(offPath).mtimeMs, offMtimeMs, 'a stable repeat must not rewrite the thinking-off fragment');
});

test('memory ON + disableThinking false injects nothing', (t) => {
  const dir = makeTempDir(t);
  writeToggle(dir, true);

  assert.equal(managedMemoryQueryEnv(dir, { disableThinking: false }), undefined);
  assert.equal(managedMemoryQueryEnv(dir), undefined, 'the single-argument call keeps its original behaviour');
});

// ─── One-shot chat-recording-off fragments (disableChatRecording) ───

const MEMORY_OFF_JSON = `{
  "memory": {
    "enableManagedAutoMemory": false,
    "enableManagedAutoDream": false
  }
}
`;
const THINKING_OFF_JSON = `{
  "model": {
    "reasoningEffort": "none"
  }
}
`;
const MEMORY_AND_THINKING_OFF_JSON = `{
  "memory": {
    "enableManagedAutoMemory": false,
    "enableManagedAutoDream": false
  },
  "model": {
    "reasoningEffort": "none"
  }
}
`;

test('disableChatRecording=false keeps the four legacy quadrants byte-for-byte unchanged', (t) => {
  const dir = makeTempDir(t);

  // memory OFF + thinking ON
  writeToggle(dir, false);
  assert.deepEqual(managedMemoryQueryEnv(dir, { disableChatRecording: false }), {
    QWEN_CODE_SYSTEM_DEFAULTS_PATH: join(dir, MANAGED_MEMORY_OVERRIDES_FILE_NAME),
  });
  assert.equal(readFileSync(join(dir, MANAGED_MEMORY_OVERRIDES_FILE_NAME), 'utf8'), MEMORY_OFF_JSON);

  // memory OFF + thinking OFF
  assert.deepEqual(
    managedMemoryQueryEnv(dir, { disableThinking: true, disableChatRecording: false }),
    { QWEN_CODE_SYSTEM_DEFAULTS_PATH: join(dir, MANAGED_MEMORY_AND_THINKING_OFF_OVERRIDES_FILE_NAME) }
  );
  assert.equal(
    readFileSync(join(dir, MANAGED_MEMORY_AND_THINKING_OFF_OVERRIDES_FILE_NAME), 'utf8'),
    MEMORY_AND_THINKING_OFF_JSON
  );

  // memory ON + thinking OFF
  writeToggle(dir, true);
  assert.deepEqual(
    managedMemoryQueryEnv(dir, { disableThinking: true, disableChatRecording: false }),
    { QWEN_CODE_SYSTEM_DEFAULTS_PATH: join(dir, THINKING_OFF_OVERRIDES_FILE_NAME) }
  );
  assert.equal(readFileSync(join(dir, THINKING_OFF_OVERRIDES_FILE_NAME), 'utf8'), THINKING_OFF_JSON);

  // memory ON + thinking ON
  assert.equal(managedMemoryQueryEnv(dir, { disableChatRecording: false }), undefined);

  // No legacy fragment may contain general.chatRecording.
  for (const name of [
    MANAGED_MEMORY_OVERRIDES_FILE_NAME,
    MANAGED_MEMORY_AND_THINKING_OFF_OVERRIDES_FILE_NAME,
    THINKING_OFF_OVERRIDES_FILE_NAME,
  ]) {
    assert.equal('general' in JSON.parse(readFileSync(join(dir, name), 'utf8')), false, name);
  }
});

test('disableChatRecording=true emits distinct oneshot-* fragments for all four quadrants', (t) => {
  const dir = makeTempDir(t);

  // 1. memory OFF (default) + thinking ON
  let env = managedMemoryQueryEnv(dir, { disableChatRecording: true });
  let path = join(dir, ONESHOT_MANAGED_MEMORY_OVERRIDES_FILE_NAME);
  assert.deepEqual(env, { QWEN_CODE_SYSTEM_DEFAULTS_PATH: path });
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
    memory: { enableManagedAutoMemory: false, enableManagedAutoDream: false },
    general: { chatRecording: false },
  });

  // 2. memory OFF + thinking OFF
  env = managedMemoryQueryEnv(dir, { disableThinking: true, disableChatRecording: true });
  path = join(dir, ONESHOT_MANAGED_MEMORY_AND_THINKING_OFF_OVERRIDES_FILE_NAME);
  assert.deepEqual(env, { QWEN_CODE_SYSTEM_DEFAULTS_PATH: path });
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
    memory: { enableManagedAutoMemory: false, enableManagedAutoDream: false },
    model: { reasoningEffort: 'none' },
    general: { chatRecording: false },
  });

  // 3. memory ON + thinking OFF
  writeToggle(dir, true);
  env = managedMemoryQueryEnv(dir, { disableThinking: true, disableChatRecording: true });
  path = join(dir, ONESHOT_THINKING_OFF_OVERRIDES_FILE_NAME);
  assert.deepEqual(env, { QWEN_CODE_SYSTEM_DEFAULTS_PATH: path });
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
    model: { reasoningEffort: 'none' },
    general: { chatRecording: false },
  });

  // 4. memory ON + thinking ON still injects (must disable chat recording)
  env = managedMemoryQueryEnv(dir, { disableChatRecording: true });
  path = join(dir, ONESHOT_OVERRIDES_FILE_NAME);
  assert.deepEqual(env, { QWEN_CODE_SYSTEM_DEFAULTS_PATH: path });
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
    general: { chatRecording: false },
  });
});

test('oneshot fragments never share files with normal chat-turn fragments and are not rewritten when stable', (t) => {
  const dir = makeTempDir(t);
  writeToggle(dir, false);

  const normal = managedMemoryQueryEnv(dir, { disableThinking: false });
  const oneshot = managedMemoryQueryEnv(dir, { disableThinking: false, disableChatRecording: true });
  const normalPath = join(dir, MANAGED_MEMORY_OVERRIDES_FILE_NAME);
  const oneshotPath = join(dir, ONESHOT_MANAGED_MEMORY_OVERRIDES_FILE_NAME);

  assert.notEqual(normal.QWEN_CODE_SYSTEM_DEFAULTS_PATH, oneshot.QWEN_CODE_SYSTEM_DEFAULTS_PATH);
  assert.equal(readFileSync(normalPath, 'utf8'), MEMORY_OFF_JSON, 'normal fragment stays byte-identical');
  assert.deepEqual(JSON.parse(readFileSync(oneshotPath, 'utf8')), {
    memory: { enableManagedAutoMemory: false, enableManagedAutoDream: false },
    general: { chatRecording: false },
  });
  assert.equal('general' in JSON.parse(readFileSync(normalPath, 'utf8')), false);

  // Alternating normal / oneshot calls must not overwrite either fragment.
  managedMemoryQueryEnv(dir, { disableThinking: false });
  managedMemoryQueryEnv(dir, { disableThinking: false, disableChatRecording: true });
  assert.equal(readFileSync(normalPath, 'utf8'), MEMORY_OFF_JSON);
  assert.equal(JSON.parse(readFileSync(oneshotPath, 'utf8')).general.chatRecording, false);

  const normalMtime = statSync(normalPath).mtimeMs;
  const oneshotMtime = statSync(oneshotPath).mtimeMs;
  managedMemoryQueryEnv(dir, { disableChatRecording: true });
  assert.equal(statSync(normalPath).mtimeMs, normalMtime, 'stable repeat must not touch the normal fragment');
  assert.equal(statSync(oneshotPath).mtimeMs, oneshotMtime, 'stable repeat must not rewrite the oneshot fragment');
});

test('corrupt oneshot fragment is rewritten to the chat-recording-off content', (t) => {
  const dir = makeTempDir(t);
  writeToggle(dir, false);
  const path = join(dir, ONESHOT_MANAGED_MEMORY_OVERRIDES_FILE_NAME);
  writeFileSync(path, 'not json', 'utf8');

  managedMemoryQueryEnv(dir, { disableChatRecording: true });

  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
    memory: { enableManagedAutoMemory: false, enableManagedAutoDream: false },
    general: { chatRecording: false },
  });
});
