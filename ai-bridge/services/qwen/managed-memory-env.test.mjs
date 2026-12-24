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
