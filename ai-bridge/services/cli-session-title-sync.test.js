import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { syncCliSessionTitle } from './cli-session-title-sync.js';
import {
  generateSessionTitle,
  resetTitleTriggerStateForTests,
  __setSessionTitleTestHooks,
} from './session-title-service.js';

function makeCliFixture(t, sessionId = '11111111-2222-3333-4444-555555555555', options = {}) {
  const homeDir = mkdtempSync(join(tmpdir(), 'qwen-cli-title-'));
  t.after(() => rmSync(homeDir, { recursive: true, force: true }));
  const chatsDir = join(homeDir, '.qwen', 'projects', 'd--code-demo', 'chats');
  mkdirSync(chatsDir, { recursive: true });
  const transcriptPath = join(chatsDir, `${sessionId}.jsonl`);
  const sidecarPath = join(chatsDir, `${sessionId}.title.json`);
  const firstRecord = {
    uuid: 'record-uuid-1',
    parentUuid: null,
    sessionId,
    timestamp: '2026-12-26T06:44:02.000Z',
    type: 'user',
    cwd: 'D:/Code/demo',
    version: '0.29.7',
    message: { role: 'user', content: '原始输入' },
  };
  writeFileSync(transcriptPath, `${JSON.stringify(firstRecord)}\n`, 'utf8');
  if (options.sidecar !== null) {
    writeFileSync(sidecarPath, JSON.stringify({
      version: 1,
      displayName: '原始输入',
      source: options.sidecarSource || 'prompt',
      updatedAt: '2026-12-26T06:44:02.264Z',
    }, null, 2), 'utf8');
  }
  return { homeDir, chatsDir, transcriptPath, sidecarPath, sessionId };
}

test('syncCliSessionTitle appends a CLI custom_title record and writes the sidecar', (t) => {
  const fixture = makeCliFixture(t);
  const result = syncCliSessionTitle(fixture.sessionId, '排查用量统计不准问题', {
    homeDir: fixture.homeDir,
    cwd: 'D:/Code/demo',
  });

  assert.equal(result.synced, true);
  const lines = readFileSync(fixture.transcriptPath, 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  const lastLine = lines[1];
  assert.ok(lastLine.includes('"subtype":"custom_title"'));
  assert.ok(lastLine.includes('"customTitle":"排查用量统计不准问题"'));
  assert.ok(lastLine.includes('"titleSource":"auto"'));
  const record = JSON.parse(lastLine);
  assert.equal(record.type, 'system');
  assert.equal(record.parentUuid, 'record-uuid-1');
  assert.equal(record.sessionId, fixture.sessionId);
  assert.equal(record.cwd, 'D:/Code/demo');
  assert.equal(record.version, '0.29.7');
  assert.deepEqual(record.systemPayload, {
    customTitle: '排查用量统计不准问题',
    titleSource: 'auto',
  });

  const sidecar = JSON.parse(readFileSync(fixture.sidecarPath, 'utf8'));
  assert.equal(sidecar.version, 1);
  assert.equal(sidecar.displayName, '排查用量统计不准问题');
  assert.equal(sidecar.source, 'auto');
  assert.ok(typeof sidecar.updatedAt === 'string' && sidecar.updatedAt.length > 0);
});

test('syncCliSessionTitle never overwrites a manual CLI rename', (t) => {
  const fixture = makeCliFixture(t, '22222222-3333-4444-5555-666666666666', { sidecarSource: 'manual' });
  const before = readFileSync(fixture.transcriptPath, 'utf8');
  const result = syncCliSessionTitle(fixture.sessionId, '自动摘要标题', { homeDir: fixture.homeDir });
  assert.equal(result.synced, false);
  assert.equal(result.reason, 'manual');
  assert.equal(readFileSync(fixture.transcriptPath, 'utf8'), before);
  assert.equal(JSON.parse(readFileSync(fixture.sidecarPath, 'utf8')).source, 'manual');
});

test('syncCliSessionTitle skips when transcript already carries a manual custom_title', (t) => {
  const fixture = makeCliFixture(t, '33333333-4444-5555-6666-777777777777', { sidecar: null });
  const manualLine = JSON.stringify({
    uuid: 'manual-1',
    parentUuid: 'record-uuid-1',
    sessionId: fixture.sessionId,
    timestamp: '2026-12-26T07:00:00.000Z',
    type: 'system',
    provenance: 'system',
    cwd: 'D:/Code/demo',
    version: '0.29.7',
    subtype: 'custom_title',
    systemPayload: { customTitle: '用户手动标题', titleSource: 'manual' },
  });
  writeFileSync(fixture.transcriptPath, `${readFileSync(fixture.transcriptPath, 'utf8')}${manualLine}\n`, 'utf8');
  const before = readFileSync(fixture.transcriptPath, 'utf8');
  const result = syncCliSessionTitle(fixture.sessionId, '自动摘要标题', { homeDir: fixture.homeDir });
  assert.equal(result.synced, false);
  assert.equal(result.reason, 'manual');
  assert.equal(readFileSync(fixture.transcriptPath, 'utf8'), before);
});

test('syncCliSessionTitle reports missing transcript without throwing', (t) => {
  const homeDir = mkdtempSync(join(tmpdir(), 'qwen-cli-title-missing-'));
  t.after(() => rmSync(homeDir, { recursive: true, force: true }));
  const result = syncCliSessionTitle('44444444-5555-6666-7777-888888888888', '标题', { homeDir });
  assert.equal(result.synced, false);
  assert.equal(result.reason, 'transcript-not-found');
});

test('generateSessionTitle mirrors the AI title into the CLI transcript', async (t) => {
  resetTitleTriggerStateForTests();
  const sessionId = '55555555-6666-7777-8888-999999999999';
  const fixture = makeCliFixture(t, sessionId);
  const store = {
    titles: new Map(),
    getAiTitle(id) { return this.titles.get(id) || null; },
    setAiTitle(id, title) { this.titles.set(id, title); return true; },
  };
  t.after(() => __setSessionTitleTestHooks({}));
  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: store,
    homeDir: fixture.homeDir,
    askOneShot: async () => '{"title":"修复登录按钮"}',
  });

  const ok = await generateSessionTitle('帮我修复登录按钮', sessionId, 'D:/Code/demo', 'deepseek-chat');
  assert.equal(ok, true);
  assert.equal(store.getAiTitle(sessionId), '修复登录按钮');

  const lines = readFileSync(fixture.transcriptPath, 'utf8').trim().split('\n');
  const last = JSON.parse(lines[lines.length - 1]);
  assert.equal(last.subtype, 'custom_title');
  assert.equal(last.systemPayload.customTitle, '修复登录按钮');
  assert.equal(last.systemPayload.titleSource, 'auto');
  const sidecar = JSON.parse(readFileSync(fixture.sidecarPath, 'utf8'));
  assert.equal(sidecar.displayName, '修复登录按钮');
  assert.equal(sidecar.source, 'auto');
});

test('generateSessionTitle leaves the CLI transcript alone when the plugin has a manual title', async (t) => {
  resetTitleTriggerStateForTests();
  const sessionId = '66666666-7777-8888-9999-000000000000';
  const fixture = makeCliFixture(t, sessionId);
  const store = {
    titles: new Map(),
    getTitle: () => '插件手动标题',
    getAiTitle: () => null,
    setAiTitle: (id, title) => { store.titles.set(id, title); return true; },
  };
  t.after(() => __setSessionTitleTestHooks({}));
  __setSessionTitleTestHooks({
    isTitleGenerationEnabled: async () => true,
    configuredTitleModel: null,
    titleStore: store,
    homeDir: fixture.homeDir,
    askOneShot: async () => '{"title":"不该覆盖"}',
  });

  const beforeTranscript = readFileSync(fixture.transcriptPath, 'utf8');
  const beforeSidecarMtime = statSync(fixture.sidecarPath).mtimeMs;
  await generateSessionTitle('帮我修复登录按钮', sessionId, 'D:/Code/demo', 'deepseek-chat');
  assert.equal(readFileSync(fixture.transcriptPath, 'utf8'), beforeTranscript);
  assert.equal(statSync(fixture.sidecarPath).mtimeMs, beforeSidecarMtime);
});
