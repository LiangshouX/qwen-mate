import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  FOLLOWUP_TIMEOUT_MS,
  DIRECT_HTTP_TIMEOUT_MS,
  TITLE_STAGGER_MAX_WAIT_MS,
  loadFollowupSettings,
  extractTipSuggestion,
  validateFollowupSuggestion,
  generateFollowupSuggestion,
  recordCompletedTurnContext,
  getCompletedTurnContext,
  clearCompletedTurnContextForTests,
  tryExtractImmediateFollowupTip,
  __setAskOneShotForTests,
  __setDirectFetchForTests,
} from './followup-suggestion-service.js';
import {
  maybeGenerateSessionTitle,
  resetTitleTriggerStateForTests,
  isSessionTitleInFlight,
} from './session-title-service.js';
import { emitFollowupSuggestion } from '../utils/marker-protocol.js';
import { getQwenCommandList, handleQwenCommand } from '../channels/qwen-channel.js';

function makeDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeQwenSettings(baseDir, settings) {
  const qwenDir = join(baseDir, '.qwen');
  mkdirSync(qwenDir, { recursive: true });
  writeFileSync(join(qwenDir, 'settings.json'), JSON.stringify(settings, null, 2), 'utf8');
}

function assertRejected(raw, expectedReason, lastUserPrompt = '') {
  const result = validateFollowupSuggestion(raw, lastUserPrompt);
  assert.equal(result.suggestion, null, `expected rejection for ${JSON.stringify(raw)}`);
  assert.equal(typeof result.filterReason, 'string');
  if (expectedReason) {
    assert.equal(result.filterReason, expectedReason, `reason for ${JSON.stringify(raw)}`);
  }
  return result;
}

function assertAccepted(raw, expected, lastUserPrompt = '') {
  const result = validateFollowupSuggestion(raw, lastUserPrompt);
  assert.equal(result.filterReason, null, `expected acceptance for ${JSON.stringify(raw)}, got ${result.filterReason}`);
  assert.equal(result.suggestion, expected);
  return result;
}

// ---------------------------------------------------------------------------
// Zero-cost explicit Tip extraction
// ---------------------------------------------------------------------------

test('extractTipSuggestion extracts English and Chinese explicit tips', () => {
  assert.equal(
    extractTipSuggestion('修复完成。\nTip: type npm test to verify'),
    'npm test'
  );
  assert.equal(
    extractTipSuggestion('Review done.\nTip: type `post comments` to publish findings'),
    'post comments'
  );
  assert.equal(
    extractTipSuggestion('审查完成。\n提示：输入 post comments 将发现作为 PR 行内评论发布。'),
    'post comments'
  );
  assert.equal(
    extractTipSuggestion('提示：输入 `fix these issues` 以应用修复'),
    'fix these issues'
  );
  assert.equal(extractTipSuggestion('普通回复，没有任何提示。'), null);
  assert.equal(extractTipSuggestion(''), null);
  assert.equal(extractTipSuggestion(null), null);
});

test('generateFollowupSuggestion returns an extracted Tip in zero tokens (0 LLM calls)', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  let askCalls = 0;
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-tip-en',
    promptId: 'prompt-tip-en',
    lastUserPrompt: '修复测试失败',
    lastAssistantText: '修复完成。\nTip: type npm test to verify',
    model: 'deepseek-chat',
    cwd: null,
    homeDir,
    askFn: async () => {
      askCalls += 1;
      return 'run the tests';
    },
  });

  assert.equal(askCalls, 0, 'explicit Tip must not invoke the LLM');
  assert.equal(result.sessionId, 'sess-tip-en');
  assert.equal(result.suggestion, 'npm test');
  assert.equal(result.promptId, 'prompt-tip-en');
  assert.equal(result.filterReason, null);
  assert.equal(result.source, 'tip');
  assert.ok(Number.isFinite(result.latencyMs) && result.latencyMs >= 0);
});

test('generateFollowupSuggestion extracts a Chinese Tip in zero tokens', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  let askCalls = 0;
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-tip-zh',
    promptId: 'prompt-tip-zh',
    lastUserPrompt: '审查这个 PR',
    lastAssistantText: '审查完成。\n提示：输入 post comments 将发现作为 PR 行内评论发布。',
    model: 'deepseek-chat',
    homeDir,
    askFn: async () => {
      askCalls += 1;
      return 'run tests';
    },
  });

  assert.equal(askCalls, 0);
  assert.equal(result.suggestion, 'post comments');
  assert.equal(result.filterReason, null);
});

test('a Tip rejected by the quality gate falls through to the LLM path', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  let askCalls = 0;
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-tip-rejected',
    promptId: 'prompt-tip-rejected',
    lastUserPrompt: '修复测试失败',
    lastAssistantText: 'Tip: type thanks to acknowledge',
    model: 'deepseek-chat',
    homeDir,
    askFn: async () => {
      askCalls += 1;
      return 'run the tests';
    },
  });

  assert.equal(askCalls, 1);
  assert.equal(result.suggestion, 'run the tests');
  assert.equal(result.filterReason, null);
});

// ---------------------------------------------------------------------------
// Settings + model selection
// ---------------------------------------------------------------------------

test('loadFollowupSettings defaults to enabled with no fastModel', (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  assert.deepEqual(loadFollowupSettings({ homeDir, cwd: null }), {
    enabled: true,
    fastModel: '',
  });
});

test('loadFollowupSettings merges workspace over user (workspace wins)', (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  const cwd = makeDir(t, 'followup-proj-');
  writeQwenSettings(homeDir, {
    fastModel: 'user-fast',
    ui: { enableFollowupSuggestions: true },
  });
  writeQwenSettings(cwd, {
    fastModel: 'project-fast',
    ui: { enableFollowupSuggestions: false },
  });

  assert.deepEqual(loadFollowupSettings({ homeDir, cwd }), {
    enabled: false,
    fastModel: 'project-fast',
  });
});

test('fastModel from ~/.qwen/settings.json takes priority over the session model', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  const cwd = makeDir(t, 'followup-proj-');
  writeQwenSettings(homeDir, {
    fastModel: 'qwen3-coder-flash',
    ui: { enableFollowupSuggestions: true },
  });

  let captured = null;
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-fast-model',
    promptId: 'prompt-fast-model',
    lastUserPrompt: '帮我修复登录按钮',
    lastAssistantText: '已修复登录按钮的点击事件。',
    model: 'deepseek-chat',
    cwd,
    homeDir,
    askFn: async (options) => {
      captured = options;
      return '运行相关单元测试';
    },
  });

  assert.equal(captured.model, 'qwen3-coder-flash');
  assert.equal(captured.cwd, cwd);
  assert.equal(captured.disableThinking, true);
  assert.equal(captured.timeoutMs, FOLLOWUP_TIMEOUT_MS);
  assert.equal(captured.provider, 'qwen');
  assert.equal(result.suggestion, '运行相关单元测试');
});

test('without fastModel, falls back to the current session model with disableThinking', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  const cwd = makeDir(t, 'followup-proj-');

  let captured = null;
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-fallback-model',
    promptId: 'prompt-fallback-model',
    lastUserPrompt: 'fix the bug',
    lastAssistantText: 'I fixed the null check in the parser.',
    model: 'deepseek-chat',
    cwd,
    homeDir,
    askFn: async (options) => {
      captured = options;
      return 'run the tests';
    },
  });

  assert.equal(captured.model, 'deepseek-chat');
  assert.equal(captured.disableThinking, true);
  assert.equal(captured.timeoutMs, 15000);
  assert.equal(result.suggestion, 'run the tests');
  assert.equal(result.filterReason, null);
  assert.equal(result.source, 'sdk_oneshot');
  assert.ok(Number.isFinite(result.latencyMs) && result.latencyMs >= 0);
});

test('__setAskOneShotForTests lets callers observe the default ask path', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  t.after(() => __setAskOneShotForTests(null));
  let captured = null;
  __setAskOneShotForTests(async (options) => {
    captured = options;
    return 'run the tests';
  });

  const result = await generateFollowupSuggestion({
    sessionId: 'sess-hook',
    promptId: 'prompt-hook',
    lastUserPrompt: 'fix bug',
    lastAssistantText: 'fixed',
    model: 'deepseek-chat',
    homeDir,
  });
  assert.equal(captured.model, 'deepseek-chat');
  assert.equal(captured.disableThinking, true);
  assert.equal(result.suggestion, 'run the tests');
});

// ---------------------------------------------------------------------------
// Trigger gates (0 LLM calls)
// ---------------------------------------------------------------------------

test('ui.enableFollowupSuggestions=false skips generation with 0 calls', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  writeQwenSettings(homeDir, { ui: { enableFollowupSuggestions: false } });
  let askCalls = 0;

  const result = await generateFollowupSuggestion({
    sessionId: 'sess-disabled',
    promptId: 'prompt-disabled',
    lastUserPrompt: '修复测试',
    lastAssistantText: 'Tip: type npm test to verify',
    homeDir,
    askFn: async () => {
      askCalls += 1;
      return 'run tests';
    },
  });

  assert.equal(askCalls, 0);
  assert.equal(result.suggestion, null);
  assert.equal(result.filterReason, 'disabled');
});

test('workspace ui.enableFollowupSuggestions=false overrides the user default', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  const cwd = makeDir(t, 'followup-proj-');
  writeQwenSettings(homeDir, { ui: { enableFollowupSuggestions: true } });
  writeQwenSettings(cwd, { ui: { enableFollowupSuggestions: false } });
  let askCalls = 0;

  const result = await generateFollowupSuggestion({
    sessionId: 'sess-project-disabled',
    promptId: 'prompt-project-disabled',
    lastUserPrompt: 'fix tests',
    lastAssistantText: 'fixed',
    cwd,
    homeDir,
    askFn: async () => {
      askCalls += 1;
      return 'run tests';
    },
  });

  assert.equal(askCalls, 0);
  assert.equal(result.filterReason, 'disabled');
});

test('permissionMode=plan skips generation with 0 calls', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  let askCalls = 0;
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-plan',
    promptId: 'prompt-plan',
    lastUserPrompt: 'refactor parser',
    lastAssistantText: 'Here is the plan... Tip: type npm test to verify',
    permissionMode: 'plan',
    homeDir,
    askFn: async () => {
      askCalls += 1;
      return 'run tests';
    },
  });
  assert.equal(askCalls, 0);
  assert.equal(result.suggestion, null);
  assert.equal(result.filterReason, 'plan_mode');
});

test('failed or aborted turns skip generation with 0 calls', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  let askCalls = 0;
  const askFn = async () => {
    askCalls += 1;
    return 'run tests';
  };
  const base = {
    lastUserPrompt: 'fix bug',
    lastAssistantText: 'Tip: type npm test to verify',
    homeDir,
    askFn,
  };

  const failed = await generateFollowupSuggestion({
    ...base,
    sessionId: 'sess-failed',
    promptId: 'p-failed',
    outcome: { success: false, error: 'boom' },
  });
  assert.equal(failed.suggestion, null);
  assert.equal(failed.filterReason, 'turn_failed');

  const errored = await generateFollowupSuggestion({
    ...base,
    sessionId: 'sess-errored',
    promptId: 'p-errored',
    error: 'network down',
  });
  assert.equal(errored.suggestion, null);
  assert.equal(errored.filterReason, 'turn_failed');

  const aborted = await generateFollowupSuggestion({
    ...base,
    sessionId: 'sess-aborted',
    promptId: 'p-aborted',
    aborted: true,
  });
  assert.equal(aborted.suggestion, null);
  assert.equal(aborted.filterReason, 'aborted');

  assert.equal(askCalls, 0);
});

test('LLM failures and invalid responses never throw', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  const base = {
    sessionId: 'sess-errors',
    promptId: 'prompt-errors',
    lastUserPrompt: 'fix bug',
    lastAssistantText: 'Done.',
    model: 'deepseek-chat',
    homeDir,
  };

  const thrown = await generateFollowupSuggestion({
    ...base,
    askFn: async () => {
      throw new Error('Query aborted by user (timeout)');
    },
  });
  assert.equal(thrown.suggestion, null);
  assert.equal(thrown.filterReason, 'timeout');

  const failed = await generateFollowupSuggestion({
    ...base,
    askFn: async () => {
      throw new Error('network down');
    },
  });
  assert.equal(failed.suggestion, null);
  assert.equal(failed.filterReason, 'error');

  const empty = await generateFollowupSuggestion({
    ...base,
    askFn: async () => '   ',
  });
  assert.equal(empty.suggestion, null);
  assert.equal(empty.filterReason, 'empty');
});

test('generateFollowupSuggestion parses JSON responses and applies the filters', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  const base = {
    sessionId: 'sess-json',
    promptId: 'prompt-json',
    lastUserPrompt: 'fix bug',
    lastAssistantText: 'Fixed.',
    model: 'deepseek-chat',
    homeDir,
  };

  const jsonWrapped = await generateFollowupSuggestion({
    ...base,
    askFn: async () => '```json\n{"suggestion": "run the tests"}\n```',
  });
  assert.equal(jsonWrapped.suggestion, 'run the tests');

  const filtered = await generateFollowupSuggestion({
    ...base,
    askFn: async () => '看起来不错，谢谢！',
  });
  assert.equal(filtered.suggestion, null);
  assert.equal(filtered.filterReason, 'evaluative');
});

// ---------------------------------------------------------------------------
// The 7 official quality filters
// ---------------------------------------------------------------------------

test('filter 1: length and word-count bounds', () => {
  assertAccepted('运行测试', '运行测试');
  assertAccepted('运行单元测试验证修复', '运行单元测试验证修复');
  assertAccepted('run tests', 'run tests');
  assertAccepted('commit', 'commit');
  assertAccepted('test', 'test');
  assertAccepted('yes', 'yes');
  assertAccepted('/review', '/review');
  assertAccepted('/commit', '/commit');

  assertRejected('跑', 'too_few_words');
  assertAccepted('运'.repeat(31), '运'.repeat(31));
  assertAccepted('运'.repeat(50), '运'.repeat(50));
  assertRejected('运'.repeat(51), 'too_many_words');
  assertRejected('hmm', 'too_few_words');
  assertRejected('maybe', 'too_few_words');
  assertRejected('one two three four five six seven eight nine ten eleven twelve thirteen', 'too_many_words');
  assertRejected('a'.repeat(101), 'too_long');
});

test('filter 2: evaluative and polite chatter', () => {
  assertRejected('看起来不错，谢谢！', 'evaluative');
  assertRejected('看起来不错', 'evaluative');
  assertRejected('谢谢', 'evaluative');
  assertRejected('好的', 'evaluative');
  assertRejected('没问题', 'evaluative');
  assertRejected('辛苦了', 'evaluative');
  assertRejected('looks good', 'evaluative');
  assertRejected('thanks', 'evaluative');
  assertRejected('thank you', 'evaluative');
  assertRejected('great', 'evaluative');
  assertAccepted('运行测试', '运行测试');
});

test('filter 3: AI self-voice', () => {
  assertRejected('让我来帮你运行测试', 'ai_voice');
  assertRejected('让我检查日志', 'ai_voice');
  assertRejected('我将修复这个错误', 'ai_voice');
  assertRejected('好的，我来运行测试', 'ai_voice');
  assertRejected('接下来我运行测试', 'ai_voice');
  assertRejected('Let me run the tests', 'ai_voice');
  assertRejected("I'll fix the tests", 'ai_voice');
  assertRejected('I will update the docs', 'ai_voice');
  assertRejected('Sure, I can help', 'ai_voice');
  assertRejected('Here is the summary', 'ai_voice');
  assertAccepted('运行测试', '运行测试');
});

test('filter 4: multiple sentences, newlines and Markdown', () => {
  assertRejected('第一句。\n第二句。', 'has_formatting');
  assertRejected('第一句。第二句。', 'multiple_sentences');
  assertRejected('Run the tests. Then commit.', 'multiple_sentences');
  assertRejected('Hello! How are you?', 'multiple_sentences');
  assertRejected('```bash\nnpm test\n```', 'has_formatting');
  assertRejected('run the **tests**', 'has_formatting');
  assertRejected('`npm test`', 'has_formatting');
  assertRejected('- run tests', 'has_formatting');
  assertRejected('1. run tests', 'has_formatting');
  assertAccepted('run the tests', 'run the tests');
  assertAccepted('运行测试', '运行测试');
});

test('filter 5: meta-commentary and empty placeholders', () => {
  assertRejected('nothing to suggest', 'meta_text');
  assertRejected('no suggestion', 'meta_text');
  assertRejected('none', 'meta_text');
  assertRejected('null', 'meta_text');
  assertRejected('N/A', 'meta_text');
  assertRejected('silence', 'meta_text');
  assertRejected('(silence)', 'meta_wrapped');
  assertRejected('[no suggestion]', 'meta_wrapped');
  assertRejected('无建议', 'meta_text');
  assertRejected('没有建议', 'meta_text');
  assertRejected('无需操作', 'meta_text');
});

test('filter 6: prefixed labels and error messages', () => {
  assertRejected('Suggestion: run tests', 'prefixed_label');
  assertRejected('Next: commit changes', 'prefixed_label');
  assertRejected('Tip: type npm test to verify', 'prefixed_label');
  assertRejected('建议：运行测试', 'prefixed_label');
  assertRejected('下一步：提交代码', 'prefixed_label');
  assertRejected('API error: 500', 'error_message');
  assertRejected('request timed out', 'error_message');
  assertRejected('prompt is too long', 'error_message');
  assertRejected('invalid api key', 'error_message');
  assertRejected('错误：无法连接', 'error_message');
  assertRejected('请求超时', 'error_message');
});

test('filter 7: exact repetition of the previous user prompt', () => {
  assertRejected('运行测试', 'repeats_last_prompt', '运行测试');
  assertRejected('run tests', 'repeats_last_prompt', '  Run   Tests ');
  assertAccepted('运行单元测试', '运行单元测试', '运行测试');
  assertAccepted('run all the tests', 'run all the tests', 'fix the bug');
});

test('wrapped quotes are stripped before validation and returned clean', () => {
  assertAccepted('"run the tests"', 'run the tests');
  assertAccepted('“运行测试”', '运行测试');
  assertRejected('"看起来不错"', 'evaluative');
});

// ---------------------------------------------------------------------------
// Wire marker + command registration
// ---------------------------------------------------------------------------

test('emitFollowupSuggestion writes the 09-event-schema marker line', () => {
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => lines.push(args.join(' '));
  try {
    const emitted = emitFollowupSuggestion({
      sessionId: 'sess-marker',
      suggestion: 'run the tests',
      promptId: 'prompt-marker',
    });
    const skipped = emitFollowupSuggestion({
      sessionId: 'sess-marker',
      suggestion: null,
      promptId: 'prompt-marker',
    });
    assert.equal(emitted, true);
    assert.equal(skipped, false);
  } finally {
    console.log = originalLog;
  }
  assert.equal(lines.length, 1);
  assert.ok(lines[0].startsWith('[FOLLOWUP_SUGGESTION] '));
  assert.deepEqual(JSON.parse(lines[0].slice('[FOLLOWUP_SUGGESTION] '.length)), {
    sessionId: 'sess-marker',
    suggestion: 'run the tests',
    promptId: 'prompt-marker',
  });
});

test('qwen command router registers generate_followup_suggestion', () => {
  assert.ok(getQwenCommandList().includes('generate_followup_suggestion'));
  assert.ok(getQwenCommandList().includes('generateFollowupSuggestion'));
});

// ---------------------------------------------------------------------------
// Completed-turn context cache + synchronous immediate Tip path
// ---------------------------------------------------------------------------

test('recordCompletedTurnContext keeps the latest turn and enforces a 32-session LRU cap', () => {
  clearCompletedTurnContextForTests();
  try {
    for (let i = 0; i < 33; i += 1) {
      recordCompletedTurnContext({
        sessionId: `sess-lru-${i}`,
        promptId: `prompt-${i}`,
        lastUserPrompt: `user ${i}`,
        lastAssistantText: `assistant ${i}`,
        model: 'deepseek-chat',
        cwd: 'D:/work',
        permissionMode: 'default',
      });
    }

    assert.equal(getCompletedTurnContext('sess-lru-0'), null, 'oldest session must be evicted');
    assert.ok(getCompletedTurnContext('sess-lru-1'), 'second oldest survives after one eviction');
    const latest = getCompletedTurnContext('sess-lru-32');
    assert.equal(latest.promptId, 'prompt-32');
    assert.equal(latest.lastUserPrompt, 'user 32');
    assert.equal(latest.lastAssistantText, 'assistant 32');
    assert.equal(latest.model, 'deepseek-chat');
    assert.equal(latest.cwd, 'D:/work');
    assert.equal(latest.permissionMode, 'default');
    assert.equal(latest.tipDeliveredInStream, false);
    assert.equal(typeof latest.turnSeq, 'number');

    // Re-recording replaces the previous entry for the same session.
    recordCompletedTurnContext({
      sessionId: 'sess-lru-32',
      promptId: 'prompt-32b',
      lastUserPrompt: 'new user',
      lastAssistantText: 'new assistant',
    });
    const replaced = getCompletedTurnContext('sess-lru-32');
    assert.equal(replaced.promptId, 'prompt-32b');
    assert.equal(replaced.lastUserPrompt, 'new user');
    assert.ok(replaced.turnSeq > latest.turnSeq);
  } finally {
    clearCompletedTurnContextForTests();
  }
});

test('tryExtractImmediateFollowupTip is synchronous, 0-token and marks tipDeliveredInStream', (t) => {
  clearCompletedTurnContextForTests();
  const homeDir = makeDir(t, 'followup-home-');
  t.after(() => clearCompletedTurnContextForTests());
  writeQwenSettings(homeDir, { ui: { enableFollowupSuggestions: true } });

  recordCompletedTurnContext({
    sessionId: 'sess-immediate-tip',
    promptId: 'prompt-immediate-tip',
    lastUserPrompt: '修复测试失败',
    lastAssistantText: '修复完成。\nTip: type npm test to verify',
    model: 'deepseek-chat',
    cwd: null,
    permissionMode: 'default',
    outcome: { success: true },
  });

  let captured = null;
  __setAskOneShotForTests(async () => {
    captured = 'llm';
    return 'run the tests';
  });
  t.after(() => __setAskOneShotForTests(null));

  const immediate = tryExtractImmediateFollowupTip({
    sessionId: 'sess-immediate-tip',
    promptId: 'prompt-immediate-tip',
    lastUserPrompt: '修复测试失败',
    lastAssistantText: '修复完成。\nTip: type npm test to verify',
    model: 'deepseek-chat',
    homeDir,
    outcome: { success: true },
  });
  assert.equal(typeof immediate?.then, 'undefined', 'must be a plain synchronous return');
  assert.deepEqual(immediate, {
    sessionId: 'sess-immediate-tip',
    suggestion: 'npm test',
    promptId: 'prompt-immediate-tip',
  });
  assert.equal(captured, null, 'immediate tip path must never call askOneShot');
  assert.equal(getCompletedTurnContext('sess-immediate-tip').tipDeliveredInStream, true);
});

test('tryExtractImmediateFollowupTip returns null for disabled, plan, aborted, failed or non-tip turns', (t) => {
  clearCompletedTurnContextForTests();
  const homeDir = makeDir(t, 'followup-home-');
  const disabledHome = makeDir(t, 'followup-home-');
  t.after(() => clearCompletedTurnContextForTests());
  writeQwenSettings(homeDir, { ui: { enableFollowupSuggestions: true } });
  writeQwenSettings(disabledHome, { ui: { enableFollowupSuggestions: false } });

  const base = {
    sessionId: 'sess-immediate-gate',
    promptId: 'prompt-immediate-gate',
    lastUserPrompt: '修复测试失败',
    lastAssistantText: '修复完成。\nTip: type npm test to verify',
    model: 'deepseek-chat',
    outcome: { success: true },
  };
  recordCompletedTurnContext(base);

  assert.equal(tryExtractImmediateFollowupTip({ ...base, homeDir: disabledHome }), null);
  assert.equal(tryExtractImmediateFollowupTip({ ...base, homeDir, permissionMode: 'plan' }), null);
  assert.equal(tryExtractImmediateFollowupTip({ ...base, homeDir, aborted: true }), null);
  assert.equal(tryExtractImmediateFollowupTip({ ...base, homeDir, failed: true }), null);
  assert.equal(tryExtractImmediateFollowupTip({ ...base, homeDir, outcome: { success: false } }), null);
  assert.equal(
    tryExtractImmediateFollowupTip({ ...base, homeDir, lastAssistantText: '普通回复，没有提示。' }),
    null
  );
  assert.equal(
    tryExtractImmediateFollowupTip({
      ...base,
      homeDir,
      lastUserPrompt: 'thanks',
      lastAssistantText: 'Tip: type thanks to acknowledge',
    }),
    null,
    'quality-filtered tip must be dropped'
  );
  assert.equal(getCompletedTurnContext('sess-immediate-gate').tipDeliveredInStream, false);
});

test('generateFollowupSuggestion backfills missing context from the cached completed turn', async (t) => {
  clearCompletedTurnContextForTests();
  const homeDir = makeDir(t, 'followup-home-');
  t.after(() => clearCompletedTurnContextForTests());
  writeQwenSettings(homeDir, { ui: { enableFollowupSuggestions: true } });

  recordCompletedTurnContext({
    sessionId: 'sess-backfill',
    promptId: 'prompt-backfill',
    lastUserPrompt: '修复登录按钮',
    lastAssistantText: '已修复登录按钮的点击事件。',
    model: 'deepseek-chat',
    cwd: 'D:/work/custom-project',
    permissionMode: 'auto-edit',
  });

  let askCalls = 0;
  let captured = null;
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-backfill',
    homeDir,
    askFn: async (options) => {
      askCalls += 1;
      captured = options;
      return '运行相关单元测试';
    },
  });

  assert.equal(askCalls, 1);
  assert.equal(result.suggestion, '运行相关单元测试');
  assert.equal(result.promptId, 'prompt-backfill');
  assert.equal(result.filterReason, null);
  assert.equal(captured.model, 'deepseek-chat');
  assert.equal(captured.cwd, 'D:/work/custom-project');
  assert.match(captured.prompt, /修复登录按钮/);
  assert.match(captured.prompt, /已修复登录按钮的点击事件。/);
});

test('generateFollowupSuggestion dedupes an in-stream Tip and short-circuits empty context', async (t) => {
  clearCompletedTurnContextForTests();
  const homeDir = makeDir(t, 'followup-home-');
  t.after(() => clearCompletedTurnContextForTests());
  writeQwenSettings(homeDir, { ui: { enableFollowupSuggestions: true } });

  recordCompletedTurnContext({
    sessionId: 'sess-delivered-tip',
    promptId: 'prompt-delivered-tip',
    lastUserPrompt: '修复测试失败',
    lastAssistantText: '修复完成。\nTip: type npm test to verify',
  });
  assert.ok(
    tryExtractImmediateFollowupTip({
      sessionId: 'sess-delivered-tip',
      promptId: 'prompt-delivered-tip',
      lastUserPrompt: '修复测试失败',
      lastAssistantText: '修复完成。\nTip: type npm test to verify',
      homeDir,
      outcome: { success: true },
    })
  );

  let askCalls = 0;
  const deduped = await generateFollowupSuggestion({
    sessionId: 'sess-delivered-tip',
    homeDir,
    askFn: async () => {
      askCalls += 1;
      return 'run the tests';
    },
  });
  assert.equal(askCalls, 0);
  assert.equal(deduped.suggestion, null);
  assert.equal(deduped.promptId, 'prompt-delivered-tip');
  assert.equal(deduped.filterReason, 'already_delivered_in_stream');

  const missing = await generateFollowupSuggestion({
    sessionId: 'sess-never-recorded',
    homeDir,
    askFn: async () => {
      askCalls += 1;
      return 'run the tests';
    },
  });
  assert.equal(askCalls, 0, 'empty context must never invoke askOneShot');
  assert.equal(missing.suggestion, null);
  assert.equal(missing.filterReason, 'missing_context');
});

test('qwen-channel accepts both generate_followup_suggestion and generateFollowupSuggestion', async (t) => {
  clearCompletedTurnContextForTests();
  const homeDir = makeDir(t, 'followup-home-');
  t.after(() => {
    clearCompletedTurnContextForTests();
    __setAskOneShotForTests(null);
  });
  writeQwenSettings(homeDir, { ui: { enableFollowupSuggestions: true } });

  const asked = [];
  __setAskOneShotForTests(async (options) => {
    asked.push(options);
    return 'run the tests';
  });

  for (const [command, sessionId] of [
    ['generate_followup_suggestion', 'sess-alias-snake'],
    ['generateFollowupSuggestion', 'sess-alias-camel'],
  ]) {
    recordCompletedTurnContext({
      sessionId,
      promptId: `prompt-${sessionId}`,
      lastUserPrompt: 'fix the parser bug',
      lastAssistantText: 'Fixed the null check in the parser.',
      model: 'deepseek-chat',
      cwd: 'D:/work/custom-project',
    });

    const lines = [];
    const originalLog = console.log;
    console.log = (...args) => lines.push(args.join(' '));
    try {
      await handleQwenCommand(command, [], { sessionId, homeDir });
    } finally {
      console.log = originalLog;
    }

    assert.ok(
      !lines.some((line) => line.includes('Unknown qwen command')),
      `${command} must be routed`
    );
    assert.ok(lines.some((line) => line.startsWith('[FOLLOWUP_SUGGESTION]')), `${command} emits marker`);
    const envelope = JSON.parse(lines[lines.length - 1]);
    assert.equal(envelope.success, true);
    assert.equal(envelope.sessionId, sessionId);
    assert.equal(envelope.suggestion, 'run the tests');
    assert.equal(envelope.promptId, `prompt-${sessionId}`);
    assert.equal(envelope.filterReason, null);
    assert.equal(envelope.source, 'sdk_oneshot');
    assert.ok(Number.isFinite(envelope.latencyMs) && envelope.latencyMs >= 0);
  }
  assert.equal(asked.length, 2, 'one prediction per standalone command');
});

// ---------------------------------------------------------------------------
// Direct HTTP fast lane (in-process fetch)
// ---------------------------------------------------------------------------

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    body: null,
    json: async () => body,
  };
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
  extraProviders,
} = {}) {
  const providerEntry = { id: modelId, name: modelId, baseUrl, envKey };
  if (wireApi) providerEntry.wireApi = wireApi;
  const settings = {
    ui: { enableFollowupSuggestions: true },
    security: { auth: { selectedType } },
    model: { name: modelName, baseUrl },
    modelProviders: {
      [bucket]: [providerEntry],
      ...(extraProviders || {}),
    },
    env: envValue === undefined ? {} : { [envKey]: envValue },
  };
  if (fastModel !== undefined && fastModel !== null) settings.fastModel = fastModel;
  if (providerProtocol) settings.providerProtocol = providerProtocol;
  return settings;
}

test('followup timing constants: 15s askOneShot fallback, 8s direct HTTP, 2.5s title stagger', () => {
  assert.equal(FOLLOWUP_TIMEOUT_MS, 15000);
  assert.equal(DIRECT_HTTP_TIMEOUT_MS, 8000);
  assert.equal(TITLE_STAGGER_MAX_WAIT_MS, 2500);
});

test('direct HTTP fast lane posts to /chat/completions and reads only choices[0].message.content', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  const cwd = makeDir(t, 'followup-proj-');
  writeQwenSettings(cwd, directSettings({ baseUrl: 'https://api.deepseek.com/', envValue: 'sk-real-test-key' }));
  const captured = [];
  let askCalls = 0;
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-direct-basic',
    promptId: 'p-direct-basic',
    lastUserPrompt: '修复解析器空指针',
    lastAssistantText: '已修复空指针并补充测试。',
    model: 'other-session-model',
    cwd,
    homeDir,
    fetchFn: async (url, options) => {
      captured.push({ url, options });
      return jsonResponse(200, {
        choices: [{ message: { content: '运行单元测试', reasoning_content: 'should be ignored' } }],
      });
    },
    askFn: async () => {
      askCalls += 1;
      return 'should not run';
    },
  });

  assert.equal(askCalls, 0);
  assert.equal(captured.length, 1);
  assert.equal(result.suggestion, '运行单元测试');
  assert.equal(result.source, 'direct_http');
  assert.equal(result.filterReason, null);
  assert.ok(Number.isFinite(result.latencyMs) && result.latencyMs >= 0);

  const { url, options } = captured[0];
  assert.equal(url, 'https://api.deepseek.com/chat/completions');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers['Content-Type'], 'application/json');
  assert.equal(options.headers.Authorization, 'Bearer sk-real-test-key');
  assert.ok(options.signal, 'AbortController signal must be attached');
  const body = JSON.parse(options.body);
  assert.equal(body.model, 'deepseek-chat', 'fastModel wins over the session model');
  assert.equal(body.max_tokens, 64);
  assert.equal(body.temperature, 0.2);
  assert.equal(body.stream, false);
  assert.deepEqual(body.thinking, { type: 'disabled' });
  assert.equal(body.enable_thinking, undefined);
  assert.equal(body.messages.length, 2);
  assert.equal(body.messages[0].role, 'system');
  assert.match(body.messages[0].content, /Predict what the user will naturally type next/);
  assert.equal(body.messages[1].role, 'user');
  assert.match(body.messages[1].content, /修复解析器空指针/);
});

test('direct HTTP attaches enable_thinking=false for DashScope endpoints via a custom OpenAI-compatible bucket', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  const cwd = makeDir(t, 'followup-proj-');
  writeQwenSettings(
    cwd,
    directSettings({
      bucket: 'mygw',
      providerProtocol: { mygw: 'openai' },
      modelId: 'qwen3-coder-flash',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      envKey: 'DASHSCOPE_API_KEY',
      envValue: 'sk-dashscope-real',
      selectedType: 'mygw',
    })
  );
  let capturedBody = null;
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-direct-dashscope',
    promptId: 'p-direct-dashscope',
    lastUserPrompt: 'fix parser',
    lastAssistantText: 'Fixed.',
    cwd,
    homeDir,
    fetchFn: async (url, options) => {
      capturedBody = JSON.parse(options.body);
      return jsonResponse(200, { choices: [{ message: { content: 'run the tests' } }] });
    },
    askFn: async () => {
      throw new Error('askOneShot must not run when direct lane succeeds');
    },
  });

  assert.equal(result.suggestion, 'run the tests');
  assert.equal(result.source, 'direct_http');
  assert.equal(capturedBody.model, 'qwen3-coder-flash');
  assert.equal(capturedBody.enable_thinking, false);
  assert.equal(capturedBody.thinking, undefined);
});

test('direct HTTP uses thinking={type:disabled} for MiMo and GLM endpoints', async (t) => {
  const endpoints = [
    { baseUrl: 'https://api.xiaomimimo.com/v1', modelId: 'mimo-v2-flash' },
    { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', modelId: 'glm-4.7' },
  ];
  for (const { baseUrl, modelId } of endpoints) {
    const homeDir = makeDir(t, 'followup-home-');
    const cwd = makeDir(t, 'followup-proj-');
    writeQwenSettings(cwd, directSettings({ baseUrl, modelId, envValue: 'sk-real-key' }));
    let capturedBody = null;
    const result = await generateFollowupSuggestion({
      sessionId: `sess-direct-${modelId}`,
      promptId: `p-direct-${modelId}`,
      lastUserPrompt: 'fix parser',
      lastAssistantText: 'Fixed.',
      cwd,
      homeDir,
      fetchFn: async (url, options) => {
        capturedBody = JSON.parse(options.body);
        return jsonResponse(200, { choices: [{ message: { content: 'run the tests' } }] });
      },
      askFn: async () => 'should not run',
    });
    assert.equal(result.source, 'direct_http', modelId);
    assert.deepEqual(capturedBody.thinking, { type: 'disabled' }, modelId);
    assert.equal(capturedBody.enable_thinking, undefined, modelId);
  }
});

test('direct HTTP ignores reasoning_content when content is absent', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  const cwd = makeDir(t, 'followup-proj-');
  writeQwenSettings(cwd, directSettings({ envValue: 'sk-real-key' }));
  let askCalls = 0;
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-direct-reasoning-only',
    promptId: 'p-direct-reasoning-only',
    lastUserPrompt: 'fix parser',
    lastAssistantText: 'Fixed.',
    cwd,
    homeDir,
    fetchFn: async () => jsonResponse(200, {
      choices: [{ message: { content: null, reasoning_content: 'run the tests' } }],
    }),
    askFn: async () => {
      askCalls += 1;
      return 'should not run';
    },
  });
  assert.equal(askCalls, 0);
  assert.equal(result.suggestion, null);
  assert.equal(result.filterReason, 'empty');
  assert.equal(result.source, 'direct_http');
});

test('direct HTTP 400/422 strips thinkingOffFields and retries once with pure OpenAI body', async (t) => {
  for (const status of [400, 422]) {
    const homeDir = makeDir(t, 'followup-home-');
    const cwd = makeDir(t, 'followup-proj-');
    writeQwenSettings(cwd, directSettings({ envValue: 'sk-retry-key' }));
    const bodies = [];
    let askCalls = 0;
    const result = await generateFollowupSuggestion({
      sessionId: `sess-retry-${status}`,
      promptId: `p-retry-${status}`,
      lastUserPrompt: 'fix bug',
      lastAssistantText: 'Fixed.',
      cwd,
      homeDir,
      fetchFn: async (url, options) => {
        bodies.push(JSON.parse(options.body));
        if (bodies.length === 1) {
          return jsonResponse(status, { error: { message: 'thinking not supported' } });
        }
        return jsonResponse(200, { choices: [{ message: { content: 'run the tests' } }] });
      },
      askFn: async () => {
        askCalls += 1;
        return 'should not run';
      },
    });
    assert.equal(bodies.length, 2, `retry once on ${status}`);
    assert.deepEqual(bodies[0].thinking, { type: 'disabled' });
    assert.equal(bodies[1].thinking, undefined, 'retry body must be pure OpenAI schema');
    assert.equal(bodies[1].model, bodies[0].model);
    assert.equal(bodies[1].messages.length, 2);
    assert.equal(askCalls, 0);
    assert.equal(result.suggestion, 'run the tests');
    assert.equal(result.source, 'direct_http');
  }
});

test('direct HTTP 400 without thinkingOffFields does not retry and falls back to askOneShot', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  const cwd = makeDir(t, 'followup-proj-');
  writeQwenSettings(
    cwd,
    directSettings({
      modelId: 'gpt-4o-mini',
      baseUrl: 'https://api.openai.com/v1',
      envKey: 'OPENAI_API_KEY',
      envValue: 'sk-openai-real',
    })
  );
  let fetchCalls = 0;
  let askCalls = 0;
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-no-retry',
    promptId: 'p-no-retry',
    lastUserPrompt: 'fix bug',
    lastAssistantText: 'Fixed.',
    cwd,
    homeDir,
    fetchFn: async (url, options) => {
      fetchCalls += 1;
      const body = JSON.parse(options.body);
      assert.equal(body.thinking, undefined);
      assert.equal(body.enable_thinking, undefined);
      return jsonResponse(400, { error: { message: 'bad request' } });
    },
    askFn: async () => {
      askCalls += 1;
      return '运行测试';
    },
  });
  assert.equal(fetchCalls, 1);
  assert.equal(askCalls, 1);
  assert.equal(result.suggestion, '运行测试');
  assert.equal(result.source, 'sdk_oneshot');
});

test('direct HTTP network/5xx/auth/retry failures fall back to askOneShot with sdk_oneshot', async (t) => {
  const scenarios = [
    { name: 'network', fetchFn: async () => { throw new Error('ECONNREFUSED'); }, expectedFetchCalls: 1 },
    { name: '500', fetchFn: async () => jsonResponse(500, { error: 'boom' }), expectedFetchCalls: 1 },
    { name: '401', fetchFn: async () => jsonResponse(401, { error: 'unauthorized' }), expectedFetchCalls: 1 },
    { name: '400-retry-failed', fetchFn: async () => jsonResponse(400, { error: 'bad' }), expectedFetchCalls: 2 },
  ];
  for (const scenario of scenarios) {
    const homeDir = makeDir(t, 'followup-home-');
    const cwd = makeDir(t, 'followup-proj-');
    writeQwenSettings(cwd, directSettings({ envValue: 'sk-real-key' }));
    let fetchCalls = 0;
    let askCalls = 0;
    const result = await generateFollowupSuggestion({
      sessionId: `sess-fallback-${scenario.name}`,
      promptId: `p-fallback-${scenario.name}`,
      lastUserPrompt: 'fix bug',
      lastAssistantText: 'Fixed.',
      cwd,
      homeDir,
      fetchFn: async (url, options) => {
        fetchCalls += 1;
        return scenario.fetchFn(url, options);
      },
      askFn: async () => {
        askCalls += 1;
        return '运行测试';
      },
    });
    assert.equal(fetchCalls, scenario.expectedFetchCalls, scenario.name);
    assert.equal(askCalls, 1, scenario.name);
    assert.equal(result.suggestion, '运行测试', scenario.name);
    assert.equal(result.source, 'sdk_oneshot', scenario.name);
    assert.equal(result.filterReason, null, scenario.name);
  }
});

test('__setDirectFetchForTests injects the direct lane fetch stub', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  const cwd = makeDir(t, 'followup-proj-');
  writeQwenSettings(cwd, directSettings({ envValue: 'sk-real-key' }));
  t.after(() => __setDirectFetchForTests(null));
  __setDirectFetchForTests(async () => jsonResponse(200, {
    choices: [{ message: { content: '运行单元测试' } }],
  }));
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-direct-hook',
    promptId: 'p-direct-hook',
    lastUserPrompt: 'fix bug',
    lastAssistantText: 'Fixed.',
    cwd,
    homeDir,
    askFn: async () => 'should not run',
  });
  assert.equal(result.suggestion, '运行单元测试');
  assert.equal(result.source, 'direct_http');
});

test('non-chat protocols (qwen-oauth, anthropic, gemini, vertex-ai, responses) skip direct HTTP and use askOneShot', async (t) => {
  const cases = [
    {
      name: 'qwen-oauth',
      model: 'qwen3-coder-plus',
      settings: {
        ui: { enableFollowupSuggestions: true },
        security: { auth: { selectedType: 'qwen-oauth' } },
        model: { name: 'qwen3-coder-plus', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
        env: { OPENAI_API_KEY: 'sk-should-not-be-used' },
      },
    },
    {
      name: 'anthropic',
      model: 'claude-sonnet',
      settings: {
        ui: { enableFollowupSuggestions: true },
        security: { auth: { selectedType: 'anthropic' } },
        fastModel: 'claude-sonnet',
        modelProviders: { anthropic: [{ id: 'claude-sonnet', baseUrl: 'https://api.anthropic.com', envKey: 'ANTHROPIC_API_KEY' }] },
        env: { ANTHROPIC_API_KEY: 'sk-ant-real' },
      },
    },
    {
      name: 'gemini',
      model: 'gemini-2.5-pro',
      settings: {
        ui: { enableFollowupSuggestions: true },
        security: { auth: { selectedType: 'gemini' } },
        fastModel: 'gemini-2.5-pro',
        modelProviders: { gemini: [{ id: 'gemini-2.5-pro', baseUrl: 'https://generativelanguage.googleapis.com', envKey: 'GEMINI_API_KEY' }] },
        env: { GEMINI_API_KEY: 'sk-gemini-real' },
      },
    },
    {
      name: 'vertex-ai',
      model: 'gemini-2.5-pro',
      settings: {
        ui: { enableFollowupSuggestions: true },
        security: { auth: { selectedType: 'vertex-ai' } },
        fastModel: 'gemini-2.5-pro',
        modelProviders: { 'vertex-ai': [{ id: 'gemini-2.5-pro', baseUrl: 'https://aiplatform.googleapis.com', envKey: 'VERTEX_KEY' }] },
        env: { VERTEX_KEY: 'sk-vertex-real' },
      },
    },
    {
      name: 'responses-wireApi',
      model: 'deepseek-chat',
      settings: directSettings({ wireApi: 'responses', envValue: 'sk-real-key' }),
    },
    {
      name: 'openai-responses-bucket',
      model: 'gpt-5-mini',
      settings: {
        ui: { enableFollowupSuggestions: true },
        security: { auth: { selectedType: 'openai-responses' } },
        fastModel: 'gpt-5-mini',
        modelProviders: { 'openai-responses': [{ id: 'gpt-5-mini', baseUrl: 'https://api.openai.com/v1', envKey: 'OPENAI_API_KEY' }] },
        env: { OPENAI_API_KEY: 'sk-openai-real' },
      },
    },
  ];

  for (const testCase of cases) {
    const homeDir = makeDir(t, 'followup-home-');
    const cwd = makeDir(t, 'followup-proj-');
    writeQwenSettings(cwd, testCase.settings);
    let fetchCalls = 0;
    let askCalls = 0;
    const result = await generateFollowupSuggestion({
      sessionId: `sess-proto-${testCase.name}`,
      promptId: `p-proto-${testCase.name}`,
      lastUserPrompt: 'fix bug',
      lastAssistantText: 'Fixed.',
      model: testCase.model,
      cwd,
      homeDir,
      fetchFn: async () => {
        fetchCalls += 1;
        return jsonResponse(200, { choices: [{ message: { content: 'wrong path' } }] });
      },
      askFn: async () => {
        askCalls += 1;
        return '运行测试';
      },
    });
    assert.equal(fetchCalls, 0, `${testCase.name} must not use direct HTTP`);
    assert.equal(askCalls, 1, `${testCase.name} must use askOneShot`);
    assert.equal(result.suggestion, '运行测试', testCase.name);
    assert.equal(result.source, 'sdk_oneshot', testCase.name);
  }
});

test('direct API key priority is project env > user env > process.env and placeholders are rejected', async (t) => {
  const envKey = 'QWENMATE_FOLLOWUP_TEST_API_KEY';
  const original = process.env[envKey];
  try {
    const homeDir = makeDir(t, 'followup-home-');
    const cwd = makeDir(t, 'followup-proj-');
    const userSettings = directSettings({
      envKey,
      envValue: 'user-env-key',
      baseUrl: 'https://api.deepseek.com',
    });
    writeQwenSettings(homeDir, userSettings);
    writeQwenSettings(cwd, { env: { [envKey]: 'project-env-key' } });
    process.env[envKey] = 'process-env-key';

    const seenKeys = [];
    const fetchFn = async (url, options) => {
      seenKeys.push(options.headers.Authorization);
      return jsonResponse(200, { choices: [{ message: { content: 'run the tests' } }] });
    };
    const baseParams = {
      sessionId: 'sess-priority',
      lastUserPrompt: 'fix bug',
      lastAssistantText: 'Fixed.',
      model: 'deepseek-chat',
      cwd,
      homeDir,
      fetchFn,
      askFn: async () => 'run the tests',
    };

    let result = await generateFollowupSuggestion({ ...baseParams, promptId: 'p-priority-1' });
    assert.equal(result.source, 'direct_http');
    assert.equal(seenKeys.at(-1), 'Bearer project-env-key');

    writeQwenSettings(cwd, { env: { [envKey]: `\${${envKey}}` } });
    result = await generateFollowupSuggestion({ ...baseParams, promptId: 'p-priority-2' });
    assert.equal(result.source, 'direct_http');
    assert.equal(seenKeys.at(-1), 'Bearer user-env-key');

    writeQwenSettings(homeDir, { ...userSettings, env: { [envKey]: 'your-api-key-here' } });
    result = await generateFollowupSuggestion({ ...baseParams, promptId: 'p-priority-3' });
    assert.equal(result.source, 'direct_http');
    assert.equal(seenKeys.at(-1), 'Bearer process-env-key');

    process.env[envKey] = 'sk-...';
    const keysBefore = seenKeys.length;
    let asks = 0;
    result = await generateFollowupSuggestion({
      ...baseParams,
      promptId: 'p-priority-4',
      askFn: async () => {
        asks += 1;
        return 'run the tests';
      },
    });
    assert.equal(seenKeys.length, keysBefore, 'placeholder key must not trigger direct HTTP');
    assert.equal(asks, 1);
    assert.equal(result.source, 'sdk_oneshot');
  } finally {
    if (original === undefined) {
      delete process.env[envKey];
    } else {
      process.env[envKey] = original;
    }
  }
});

test('direct target model follows fastModel > session model > settings.model.name', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  const cwd = makeDir(t, 'followup-proj-');
  const baseUrl = 'https://api.deepseek.com';
  const settings = {
    ui: { enableFollowupSuggestions: true },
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
  const seenModels = [];
  const common = {
    homeDir,
    cwd,
    lastUserPrompt: 'fix bug',
    lastAssistantText: 'Fixed.',
    fetchFn: async (url, options) => {
      seenModels.push(JSON.parse(options.body).model);
      return jsonResponse(200, { choices: [{ message: { content: 'run the tests' } }] });
    },
    askFn: async () => 'should not run',
  };

  writeQwenSettings(cwd, { ...settings, fastModel: 'm-fast' });
  let result = await generateFollowupSuggestion({ ...common, sessionId: 'sess-order-1', promptId: 'p-order-1', model: 'm-session' });
  assert.equal(result.source, 'direct_http');
  assert.equal(seenModels.at(-1), 'm-fast');

  writeQwenSettings(cwd, settings);
  result = await generateFollowupSuggestion({ ...common, sessionId: 'sess-order-2', promptId: 'p-order-2', model: 'm-session' });
  assert.equal(result.source, 'direct_http');
  assert.equal(seenModels.at(-1), 'm-session');

  result = await generateFollowupSuggestion({ ...common, sessionId: 'sess-order-3', promptId: 'p-order-3', model: null });
  assert.equal(result.source, 'direct_http');
  assert.equal(seenModels.at(-1), 'm-name');
});

// ---------------------------------------------------------------------------
// <think> stripping + title stagger
// ---------------------------------------------------------------------------

test('parseSuggestionResponse strips closed and unclosed <think> blocks before parsing', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  writeQwenSettings(homeDir, { ui: { enableFollowupSuggestions: true } });
  const cases = [
    ['<think>plan the answer</think>run the tests', 'run the tests', null],
    ['<THINK>multi\nline</THINK>\n  run the tests', 'run the tests', null],
    ['run the tests<think>unclosed tail reasoning', 'run the tests', null],
    ['<think>reasoning only, nothing after', null, 'empty'],
    ['<think>a</think><think>b</think>{"suggestion":"run the tests"}', 'run the tests', null],
  ];
  for (let i = 0; i < cases.length; i += 1) {
    const [raw, expected, expectedReason] = cases[i];
    const result = await generateFollowupSuggestion({
      sessionId: `sess-think-${i}`,
      promptId: `p-think-${i}`,
      lastUserPrompt: 'fix bug',
      lastAssistantText: 'Fixed.',
      homeDir,
      askFn: async () => raw,
    });
    if (expected) {
      assert.equal(result.suggestion, expected, `case ${i}`);
      assert.equal(result.filterReason, null, `case ${i}`);
    } else {
      assert.equal(result.suggestion, null, `case ${i}`);
      assert.equal(result.filterReason, expectedReason || 'empty', `case ${i}`);
    }
    assert.equal(result.source, 'sdk_oneshot', `case ${i}`);
    assert.ok(Number.isFinite(result.latencyMs), `case ${i}`);
  }
});

test('askOneShot fallback staggers behind an in-flight title generation for the same session', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  writeQwenSettings(homeDir, { ui: { enableFollowupSuggestions: true } });
  resetTitleTriggerStateForTests();
  t.after(() => resetTitleTriggerStateForTests());

  let releaseTitle;
  const titleGate = new Promise((resolve) => {
    releaseTitle = resolve;
  });
  const titlePromise = maybeGenerateSessionTitle(
    'fix parser',
    'sess-stagger',
    null,
    'deepseek-chat',
    async () => {
      await titleGate;
      return true;
    }
  );
  assert.equal(isSessionTitleInFlight('sess-stagger'), true);

  let askCalls = 0;
  let askAt = 0;
  const startedAt = Date.now();
  const suggestionPromise = generateFollowupSuggestion({
    sessionId: 'sess-stagger',
    promptId: 'p-stagger',
    lastUserPrompt: 'fix parser',
    lastAssistantText: 'Fixed.',
    model: 'deepseek-chat',
    homeDir,
    askFn: async () => {
      askCalls += 1;
      askAt = Date.now();
      return 'run the tests';
    },
  });

  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(askCalls, 0, 'must wait while title generation is in flight');

  releaseTitle();
  await titlePromise;
  const result = await suggestionPromise;

  assert.equal(askCalls, 1);
  assert.ok(askAt - startedAt >= 100, 'ask must have been delayed behind the title');
  assert.equal(result.suggestion, 'run the tests');
  assert.equal(result.source, 'sdk_oneshot');
  assert.equal(isSessionTitleInFlight('sess-stagger'), false);
});

test('title stagger waits at most TITLE_STAGGER_MAX_WAIT_MS (2500ms)', async (t) => {
  const homeDir = makeDir(t, 'followup-home-');
  writeQwenSettings(homeDir, { ui: { enableFollowupSuggestions: true } });
  resetTitleTriggerStateForTests();
  t.after(() => resetTitleTriggerStateForTests());

  let releaseTitle;
  const titleGate = new Promise((resolve) => {
    releaseTitle = resolve;
  });
  const titlePromise = maybeGenerateSessionTitle(
    'fix parser',
    'sess-stagger-cap',
    null,
    'deepseek-chat',
    async () => {
      await titleGate;
      return true;
    }
  );
  assert.equal(isSessionTitleInFlight('sess-stagger-cap'), true);

  let askCalls = 0;
  const startedAt = Date.now();
  const result = await generateFollowupSuggestion({
    sessionId: 'sess-stagger-cap',
    promptId: 'p-stagger-cap',
    lastUserPrompt: 'fix parser',
    lastAssistantText: 'Fixed.',
    homeDir,
    askFn: async () => {
      askCalls += 1;
      return 'run the tests';
    },
  });
  const waited = Date.now() - startedAt;
  assert.equal(askCalls, 1);
  assert.equal(result.source, 'sdk_oneshot');
  assert.ok(waited >= TITLE_STAGGER_MAX_WAIT_MS - 150, `waited ${waited}ms, expected near ${TITLE_STAGGER_MAX_WAIT_MS}ms`);
  assert.ok(waited < TITLE_STAGGER_MAX_WAIT_MS + 1500, `waited ${waited}ms, should not exceed the cap by much`);
  assert.equal(isSessionTitleInFlight('sess-stagger-cap'), true, 'title still running when cap elapsed');

  releaseTitle();
  await titlePromise;
});
