/**
 * Qwen Code persistent query service — daemon-mode entry point.
 *
 * Contract (mirrors the shared persistent-query service shape):
 *   sendMessagePersistent / preconnectPersistent / resetRuntimePersistent /
 *   abortCurrentTurn / setPermissionModePersistent / getContextUsagePersistent /
 *   shutdownPersistentRuntimes / getRuntimeSnapshot
 *
 * Uses the Qwen Code TypeScript SDK (`@qwen-code/sdk`) with its `query()` API.
 */
import {
  beginStream,
  endStream,
  emitSessionId,
  emitUsage,
  emitSlashCommands,
  emitMessageMarker,
  emitSendError,
  emitFollowupSuggestion,
} from '../../utils/marker-protocol.js';
import { loadQwenSdk, isQwenSdkAvailable } from '../../utils/sdk-loader.js';
import {
  maybeGenerateSessionTitle,
  sanitizePromptForTitle,
} from '../session-title-service.js';
import {
  recordCompletedTurnContext,
  tryExtractImmediateFollowupTip,
} from '../followup-suggestion-service.js';
import {
  DEFAULT_SAFETY_NET_MS,
  pollAskQuestionResponse,
  pollPermissionResponse,
  removeAskQuestionFiles,
  removePermissionFiles,
  resolvePermissionIpcConfig,
  writeAskQuestionRequest,
  writePermissionRequest,
} from './permission-file-ipc.js';
import { managedMemoryQueryEnv } from './managed-memory-env.js';
import { persistAttachments, prependAttachmentRefs, inlineExternalImageRefs } from './attachment-files.js';

// ─── Runtime registry (mirrors the upstream SDK pattern) ───

const runtimes = new Map();          // key → { query, sessionId, model, permissionMode, ... }
const activeTurns = new Map();       // key → { abortController, ... }
let activeTurnRuntime = null;

// Test seams: inject a fake SDK / observe the synchronous in-stream tip path
// without installing @qwen-code/sdk or waiting on a real model.
const persistentTestHooks = {
  loadSdk: null,
  extractImmediateTip: null,
  emitFollowup: null,
};

export function __setPersistentQueryTestHooks(hooks = {}) {
  persistentTestHooks.loadSdk = typeof hooks.loadSdk === 'function' ? hooks.loadSdk : null;
  persistentTestHooks.extractImmediateTip =
    typeof hooks.extractImmediateTip === 'function'
      ? hooks.extractImmediateTip
      : typeof hooks.tryExtractImmediateTip === 'function'
        ? hooks.tryExtractImmediateTip
        : null;
  persistentTestHooks.emitFollowup =
    typeof hooks.emitFollowup === 'function' ? hooks.emitFollowup : null;
}

// ─── Helpers ───

function makeRuntimeKey(params) {
  return `${params.sessionId || 'anon'}::${params.cwd || process.cwd()}::${params.model || 'default'}`;
}

// Qwen Code CLI approval modes (mirrors its ApprovalMode enum). Legacy CC GUI
// ids are migrated so persisted sessions keep their meaning.
const VALID_PERMISSION_MODES = ['plan', 'default', 'auto-edit', 'auto', 'yolo'];
const LEGACY_MODE_ALIASES = {
  acceptEdits: 'auto-edit',
  autoEdit: 'auto-edit',
  bypassPermissions: 'yolo',
};

function normalizePermissionMode(mode) {
  const aliased = LEGACY_MODE_ALIASES[mode] ?? mode;
  return VALID_PERMISSION_MODES.includes(aliased) ? aliased : 'default';
}

// Qwen Code reasoning-effort tiers (mirrors the CLI REASONING_EFFORT_TIERS and
// the SDK query() zod enum). Anything else is dropped instead of forwarded —
// the SDK rejects unknown effort values outright. Exported for tests.
const VALID_REASONING_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

export function normalizeReasoningEffort(effort) {
  // 'default' (and '', null, undefined, unknown strings) mean "no explicit
  // tier": the SDK enum has no such member, so nothing may reach options.effort
  // and the CLI follows its own configuration instead.
  if (typeof effort !== 'string' || !VALID_REASONING_EFFORTS.includes(effort)) {
    return undefined;
  }
  return effort;
}

/**
 * Resolve the thinking-related halves of the query() options: the SDK `effort`
 * tier and the system-defaults env delta.
 *
 * `disableThinking` wins over `reasoningEffort`: the SDK exposes no
 * disableThinking option and its effort enum has no 'none', so a thinking-off
 * turn must (a) omit options.effort entirely — even when the GUI still carries
 * a tier such as 'xhigh' — and (b) get thinking turned off through the
 * lowest-priority system-defaults fragment from managed-memory-env.js.
 *
 * Pure with respect to the caller: the only side effect is the fragment file
 * that managedMemoryQueryEnv writes into `qwenMateDir`.
 *
 * @param {{ reasoningEffort?: unknown, disableThinking?: boolean, qwenMateDir?: string }} [params]
 * @returns {{ effort: string | undefined, env: Record<string, string> | undefined }}
 */
export function resolveQueryEffortAndEnv({ reasoningEffort, disableThinking = false, qwenMateDir } = {}) {
  const thinkingOff = disableThinking === true;
  const effort = thinkingOff ? undefined : normalizeReasoningEffort(reasoningEffort);
  const env = managedMemoryQueryEnv(qwenMateDir, { disableThinking: thinkingOff });
  return { effort, env };
}

function buildUserMessage(text, sessionId) {
  return {
    type: 'user',
    session_id: sessionId || 'qwen-session',
    parent_tool_use_id: null,
    message: { role: 'user', content: [{ type: 'text', text }] },
  };
}

function emitContentDelta(text) {
  if (text) {
    noteDelta('text');
    console.log(`[CONTENT_DELTA] ${JSON.stringify(text)}`);
  }
}

// ─── Turn timing instrumentation ───
// One [TIMING] line per milestone, forwarded by QwenSDKBridge.processOutputLine
// as an INFO log. This is the only way to see where a turn's wall time goes
// (CLI spawn vs. first token vs. end-of-turn result) — the phases below used to
// be invisible, which made "GUI slower than CLI" unfalsifiable from logs.
let turnBaseMillis = 0;
let lastDeltaMillis = 0;
let lastActivityMillis = 0;
let lastEventKind = null;
let firstDeltaKind = null;
let toolEventsAfterDelta = 0;

function emitTiming(event, extra) {
  const at = Date.now();
  const base = turnBaseMillis || at;
  console.log(`[TIMING] ${JSON.stringify({ event, relMs: at - base, at, ...extra })}`);
}

// Single choke point for every outgoing delta: records first/last delta
// milestones so the end-of-turn tail (last token → result) is measurable.
function noteDelta(kind) {
  const now = Date.now();
  lastDeltaMillis = now;
  lastActivityMillis = now;
  lastEventKind = kind;
  toolEventsAfterDelta = 0;
  if (!firstDeltaKind) {
    firstDeltaKind = kind;
    emitTiming('first_delta', { kind });
  }
}

// Tool markers are activity too: a turn can go delta-silent for minutes while
// tools run (CLI keeps printing, so it never looks stalled). Tracking them
// separates "tail = tool execution" from "tail = true silence waiting on the
// gateway/CLI to close the turn".
function noteActivity(kind) {
  lastActivityMillis = Date.now();
  lastEventKind = kind;
  if (lastDeltaMillis > 0) {
    toolEventsAfterDelta += 1;
  }
}

function emitThinkingDelta(text) {
  if (text) {
    noteDelta('thinking');
    console.log(`[THINKING_DELTA] ${JSON.stringify(text)}`);
  }
}

function emitToolUse(toolUse) {
  noteActivity('tool_use');
  emitMessageMarker({
    type: 'assistant',
    message: {
      role: 'assistant',
      content: [{
        type: 'tool_use',
        id: toolUse.id || `tool_${Date.now()}`,
        name: toolUse.name,
        input: toolUse.input || {},
      }],
    },
  });
}

function emitToolResult(toolResult) {
  noteActivity('tool_result');
  // SDK ToolResultBlock fields are snake_case ({ tool_use_id, is_error }).
  // Reading camelCase here dropped the id entirely: findToolResult could never
  // match the result (tool cards spun forever) and useFileChanges counted
  // nothing because it requires a successful result. camelCase stays as a
  // fallback for ACP-normalized shapes.
  emitMessageMarker({
    type: 'user',
    message: {
      role: 'user',
      content: [{
        type: 'tool_result',
        tool_use_id: toolResult.tool_use_id ?? toolResult.toolUseId ?? toolResult.id,
        content: toolResult.content ?? '',
        is_error: toolResult.is_error ?? !!toolResult.isError,
      }],
    },
  });
}

function safeString(v, max = 20000) {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > max ? s.slice(0, Math.floor(max * 0.65)) + '\n...[truncated]...\n' + s.slice(-Math.floor(max * 0.35)) : s;
}

/**
 * Extract plain text out of the user prompt (string or content-block array)
 * for session-title generation. Exported for tests.
 * @param {string|Array|unknown} message
 * @returns {string|null}
 */
export function extractUserMessageText(message) {
  if (typeof message === 'string') {
    return message;
  }
  if (Array.isArray(message)) {
    const text = message
      .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('\n');
    return text || null;
  }
  return null;
}

// ─── Event normalization: SDK messages → marker protocol ───

function safeInvokeOnSessionInit(hooks, sessionId) {
  const callback = hooks && typeof hooks.onSessionInit === 'function' ? hooks.onSessionInit : null;
  if (!callback) return;
  try {
    const maybePromise = callback(sessionId);
    if (maybePromise && typeof maybePromise.catch === 'function') {
      maybePromise.catch(() => { /* fire-and-forget hook must never break the stream */ });
    }
  } catch {
    // A broken hook must never break stream consumption.
  }
}

// Exported for tests: consumes a raw SDK query() stream and re-emits it as
// marker-protocol stdout lines. `hooks.onSessionInit(sessionId)` (optional) is
// invoked once, right after the first `system` frame surfaces the session id,
// so callers can kick off parallel work (session titles) while the stream runs.
export async function consumeQueryStream(result, sessionId, hooks = {}) {
  let hasStreamEvents = false;
  let sawSessionId = false;
  let lastUsage = null;
  // Assistant text accumulation for the followup-suggestion engine. Full
  // assistant snapshots win over partial deltas; streamedText is the fallback
  // when the SDK only delivers stream_event frames.
  let streamedText = '';
  let lastAssistantSnapshot = '';

  for await (const message of result) {
    // System init message: session ID plus the command surface this mode exposes
    if (message.type === 'system') {
      if (message.session_id && !sawSessionId) {
        sawSessionId = true;
        emitSessionId(message.session_id);
        sessionId = message.session_id;
        emitTiming('session_init');
        // Fire only after the session id has been emitted + timed.
        safeInvokeOnSessionInit(hooks, message.session_id);
      }
      if (Array.isArray(message.slash_commands)) {
        emitSlashCommands(message.slash_commands);
      }
    }

    // Partial/streaming messages
    if (message.type === 'assistant' || message.type === 'partial_assistant') {
      const content = message.message?.content;
      if (!content) continue;

      if (Array.isArray(content)) {
        let snapshotText = '';
        for (const block of content) {
          if (block.type === 'text') {
            if (message.type === 'partial_assistant') {
              if (!hasStreamEvents) {
                beginStream();
                hasStreamEvents = true;
              }
              if (typeof block.text === 'string') streamedText += block.text;
              emitContentDelta(block.text);
            } else {
              // Full snapshot
              if (typeof block.text === 'string') snapshotText += block.text;
              emitMessageMarker({
                type: 'assistant',
                message: { role: 'assistant', content: [block] },
              });
            }
          } else if (block.type === 'thinking') {
            if (message.type === 'partial_assistant') {
              if (!hasStreamEvents) {
                beginStream();
                hasStreamEvents = true;
              }
              emitThinkingDelta(block.thinking || block.text);
            } else {
              emitMessageMarker({
                type: 'assistant',
                message: { role: 'assistant', content: [block] },
              });
            }
          } else if (block.type === 'tool_use') {
            emitToolUse(block);
          }
        }
        if (message.type === 'assistant' && snapshotText.trim()) {
          lastAssistantSnapshot = snapshotText;
        }
      } else if (typeof content === 'string') {
        if (!hasStreamEvents) {
          beginStream();
          hasStreamEvents = true;
        }
        if (message.type === 'assistant') {
          if (content.trim()) lastAssistantSnapshot = content;
        } else {
          streamedText += content;
        }
        emitContentDelta(content);
      }

      // Track usage from assistant messages. The SDK carries the per-round
      // usage on `message.message.usage` (SDKAssistantMessage); the top-level
      // field exists only on the result message, so this check never matched
      // and the context ring stayed frozen until a history reload. Emitting the
      // round's usage is what drives the live ring in the webview.
      const roundUsage = message.message?.usage ?? message.usage;
      if (roundUsage) {
        lastUsage = roundUsage;
        // Sub-agent rounds measure their own context window, not the main
        // session's, so they must not move the main ring.
        if (!message.parent_tool_use_id) {
          emitUsage(roundUsage);
        }
      }
    }

    // Streaming deltas. The SDK wraps incremental events as `stream_event`
    // (payload in `.event`); the legacy `partial_assistant` branch above never
    // fires, which left [CONTENT_DELTA]/[THINKING_DELTA] unemitted — text only
    // arrived via whole-message snapshots, so the UI rendered chat-style chunks
    // instead of streaming token by token.
    if (message.type === 'stream_event') {
      const event = message.event;
      if (event?.type === 'content_block_delta') {
        const delta = event.delta;
        if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
          // beginStream() is intentionally skipped: sendMessagePersistent
          // already emitted [MESSAGE_START]/[STREAM_START] before the query.
          // hasStreamEvents only drives endStream() + the final-text fallback.
          hasStreamEvents = true;
          streamedText += delta.text;
          emitContentDelta(delta.text);
        } else if (delta?.type === 'thinking_delta' && typeof delta.thinking === 'string') {
          hasStreamEvents = true;
          emitThinkingDelta(delta.thinking);
        }
      }
    }

    // User messages (tool results)
    if (message.type === 'user') {
      const content = message.message?.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block.type === 'tool_result') {
            emitToolResult(block);
          }
        }
      }
    }

    // Result message
    if (message.type === 'result') {
      // Tail composition of this turn:
      //   deltaTailMs        — last text/thinking token → result (UI output stops)
      //   silentMs           — last ANY outbound event (incl. tool markers) → result
      //   lastEvent          — what the UI was last showing
      //   toolEventsAfterDelta — tool markers emitted inside the delta-tail
      // deltaTailMs big + silentMs small + tools>0  ⇒ tail was tool execution
      // (CLI shows scrolling tool output, GUI must too — not a gateway stall).
      // Both big                                  ⇒ true silence waiting on the
      // gateway/CLI to close the turn.
      const timingExtra = {};
      if (lastDeltaMillis > 0) timingExtra.deltaTailMs = Date.now() - lastDeltaMillis;
      if (lastActivityMillis > 0) timingExtra.silentMs = Date.now() - lastActivityMillis;
      if (lastEventKind) timingExtra.lastEvent = lastEventKind;
      if (toolEventsAfterDelta > 0) timingExtra.toolEventsAfterDelta = toolEventsAfterDelta;
      emitTiming('result_received', timingExtra);
      if (message.usage) {
        lastUsage = message.usage;
      }

      if (message.is_error || message.subtype === 'error_during_execution') {
        const error = message.error?.message || message.result || 'Unknown error';
        if (hasStreamEvents) endStream();
        emitSendError(String(error));
        return {
          success: false,
          sessionId,
          error: String(error),
          assistantText: lastAssistantSnapshot || streamedText,
        };
      }

      // Emit final assistant message if we haven't yet
      if (!hasStreamEvents && message.result) {
        emitMessageMarker({
          type: 'assistant',
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: String(message.result) }],
          },
        });
      }

      const assistantText =
        lastAssistantSnapshot ||
        streamedText ||
        (typeof message.result === 'string' ? message.result : '');

      if (hasStreamEvents) endStream();
      emitMessageMarker({ type: 'result', result: message.result, usage: lastUsage });
      return { success: true, sessionId, assistantText };
    }
  }

  // Stream ended without explicit result
  if (hasStreamEvents) endStream();
  console.log('[MESSAGE_END]');
  return {
    success: true,
    sessionId,
    assistantText: lastAssistantSnapshot || streamedText,
  };
}

// ─── CanUseTool callback (permission handling) ───

// Qwen Code tool names (lowercase wire ids) plus upstream-style aliases, so the
// gates below match regardless of the naming the SDK reports.
const READ_ONLY_TOOL_NAMES = new Set([
  'read_file', 'grep', 'grep_search', 'glob', 'list_directory', 'ls',
  'web_search', 'web_fetch', 'todo_write', 'todo_read', 'tool_search',
  'read_mcp_resource', 'lsp', 'zoom_image',
  'Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'TodoWrite', 'TodoRead',
]);

// Auto-edit auto-approves exactly these (mirrors the CLI docs: "自动审批的编辑
// 工具包括 edit、write_file 和 notebook_edit").
const AUTO_EDIT_TOOL_NAMES = new Set([
  'edit', 'write_file', 'notebook_edit',
  'Edit', 'Write', 'MultiEdit', 'NotebookEdit',
]);

function isReadOnlyTool(toolName) {
  return READ_ONLY_TOOL_NAMES.has(toolName);
}

const ASK_USER_QUESTION_TOOL_NAMES = new Set(['ask_user_question', 'AskUserQuestion']);

function isAskUserQuestionTool(toolName) {
  return ASK_USER_QUESTION_TOOL_NAMES.has(toolName);
}

// Exported for tests.
export function buildCanUseTool(params) {
  const mode = normalizePermissionMode(params.permissionMode);

  return async (toolName, input, { signal } = {}) => {
    // AskUserQuestion is an answer dialog, never an allow/deny question, in
    // every approval mode: the CLI auto-confirms a bare allow with no answers
    // and the turn continues with "No valid answers were provided".
    if (isAskUserQuestionTool(toolName)) {
      emitAskEvent('can_use_tool_entered', { requestId: `ask_${Date.now()}` });
      return requestAskUserAnswers(toolName, input, { signal, cwd: params.cwd });
    }

    // YOLO: the CLI auto-approves every tool call. Keep a permissive callback as
    // a second gate for anything the CLI still surfaces (plugin tools etc.).
    if (mode === 'yolo') {
      return { behavior: 'allow', updatedInput: input };
    }

    // Plan: read-only analysis only — no edits, no shell (mirrors the CLI's own
    // plan restrictions as a second gate).
    if (mode === 'plan') {
      if (isReadOnlyTool(toolName)) {
        return { behavior: 'allow', updatedInput: input };
      }
      return { behavior: 'deny', message: 'Plan mode: write operations are not allowed' };
    }

    // auto-edit / auto / default (Ask Permissions): the CLI's approval-mode
    // policy decides which tools ask at all (auto-edit pre-approves edits, auto
    // runs its classifier). Whatever still reaches us goes to the GUI dialog,
    // except read-only tools which never need confirmation.
    if (isReadOnlyTool(toolName)) {
      return { behavior: 'allow', updatedInput: input };
    }
    if (mode === 'auto-edit' && AUTO_EDIT_TOOL_NAMES.has(toolName)) {
      return { behavior: 'allow', updatedInput: input };
    }
    return requestPermissionFromJava(toolName, input, { signal, cwd: params.cwd });
  };
}

// Permission request/response bridge (file IPC, see permission-file-ipc.js)
const pendingPermissions = new Map();

// Node-side fallbacks must answer AFTER the Java dialog safety net
// (QWEN_MATE_PERMISSION_SAFETY_NET_MS) so a live host always wins the race.
const PERMISSION_FALLBACK_EXTRA_MS = 10_000;
// The SDK/CLI canUseTool timeout (default 60s) would cancel the command while
// the approval dialog is still open; stretch it over the whole dialog window.
const SDK_CAN_USE_TOOL_EXTRA_MS = 30_000;

function permissionCanUseToolTimeoutMs() {
  const config = resolvePermissionIpcConfig();
  return (config.ok ? config.safetyNetMs : DEFAULT_SAFETY_NET_MS) + SDK_CAN_USE_TOOL_EXTRA_MS;
}

// Exported for tests: file-IPC approval entry point used by buildCanUseTool.
export function requestPermissionFromJava(toolName, input, { signal, cwd } = {}) {
  return new Promise((resolve) => {
    const requestId = `perm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const config = resolvePermissionIpcConfig();
    if (!config.ok) {
      // Without an IPC dir the Java host cannot be asked at all — fail fast
      // with the reason instead of hanging until some timeout.
      resolve({ behavior: 'deny', message: `Permission bridge unavailable: ${config.reason}` });
      return;
    }

    const entry = { resolve, input, timer: null, poll: null, cleanup: null };
    pendingPermissions.set(requestId, entry);

    entry.cleanup = () => {
      if (entry.timer) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
      if (entry.poll) {
        entry.poll.stop();
        entry.poll = null;
      }
      // Drop unconsumed IPC files so an aborted turn leaves no ghost dialog.
      removePermissionFiles(config, requestId);
    };

    try {
      writePermissionRequest(config, requestId, { toolName, inputs: input, cwd });
    } catch (error) {
      pendingPermissions.delete(requestId);
      resolve({ behavior: 'deny', message: `Permission request failed: ${error.message}` });
      return;
    }

    entry.poll = pollPermissionResponse(config, requestId, {
      onResult: (allow) => {
        respondToPermission(requestId, allow, allow ? undefined : 'Denied by user');
      },
    });

    entry.timer = setTimeout(() => {
      respondToPermission(requestId, false, 'Permission request timed out');
    }, config.safetyNetMs + PERMISSION_FALLBACK_EXTRA_MS);

    if (signal) {
      signal.addEventListener('abort', () => {
        respondToPermission(requestId, false, 'Request cancelled');
      }, { once: true });
    }
  });
}

export function respondToPermission(requestId, allowed, message, updatedInput) {
  const entry = pendingPermissions.get(requestId);
  if (!entry) {
    return false;
  }
  pendingPermissions.delete(requestId);
  if (entry.cleanup) {
    entry.cleanup();
  }
  if (allowed) {
    entry.resolve({ behavior: 'allow', updatedInput: updatedInput !== undefined ? updatedInput : entry.input });
  } else {
    entry.resolve({ behavior: 'deny', message: message || 'Denied by user' });
  }
  return true;
}

// The GUI dialog keys answers by question text; the CLI only accepts decimal
// question indices ("0".."n") and string values — translate both shape and
// key so execute() actually picks the answers up.
function normalizeAskAnswers(questions, answers) {
  const normalized = {};
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    return normalized;
  }
  const list = Array.isArray(questions) ? questions : [];
  for (const [key, value] of Object.entries(answers)) {
    let index = null;
    if (/^\d+$/.test(key) && Number(key) < list.length) {
      index = Number(key);
    } else {
      const matched = list.findIndex((question) => question && question.question === key);
      if (matched >= 0) {
        index = matched;
      }
    }
    if (index === null) {
      continue;
    }
    const answer = Array.isArray(value)
      ? value.filter((item) => typeof item === 'string' && item.trim() !== '').join(', ')
      : typeof value === 'string' ? value : String(value);
    if (answer.trim() === '') {
      continue;
    }
    normalized[String(index)] = answer;
  }
  return normalized;
}

// Exported for tests: AskUserQuestion answer collection via file IPC. Writes
// ask-user-question-*.json, waits for Java's answer dialog, then resolves
// canUseTool with updatedInput.answers — the CLI treats a bare allow as
// "proceed with no answers", so the choices must travel with the allow.
// Every exit path emits [ASK_EVENT] (→ Java INFO log): the fast-deny paths
// used to be completely silent, which made "model continued without waiting
// for an answer" undiagnosable from logs.
function emitAskEvent(stage, extra = {}) {
  console.log(`[ASK_EVENT] ${JSON.stringify({ stage, at: Date.now(), ...extra })}`);
}

export function requestAskUserAnswers(toolName, input, { signal, cwd } = {}) {
  return new Promise((resolve) => {
    const requestId = `ask_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const config = resolvePermissionIpcConfig();
    if (!config.ok) {
      emitAskEvent('deny_no_ipc', { requestId, reason: config.reason });
      resolve({ behavior: 'deny', message: `Permission bridge unavailable: ${config.reason}` });
      return;
    }

    const questions = Array.isArray(input?.questions) ? input.questions : [];
    const entry = { resolve, input, questions, timer: null, poll: null, cleanup: null };
    pendingPermissions.set(requestId, entry);
    emitAskEvent('request_written', {
      requestId,
      questionCount: questions.length,
      safetyNetMs: config.safetyNetMs,
    });

    entry.cleanup = () => {
      if (entry.timer) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
      if (entry.poll) {
        entry.poll.stop();
        entry.poll = null;
      }
      removeAskQuestionFiles(config, requestId);
    };

    try {
      writeAskQuestionRequest(config, requestId, { toolName, questions, cwd });
    } catch (error) {
      pendingPermissions.delete(requestId);
      emitAskEvent('deny_write_failed', { requestId, error: String(error?.message || error) });
      resolve({ behavior: 'deny', message: `Ask question request failed: ${error.message}` });
      return;
    }

    entry.poll = pollAskQuestionResponse(config, requestId, {
      onResult: (answers) => {
        const normalized = normalizeAskAnswers(entry.questions, answers);
        emitAskEvent('answers_received', {
          requestId,
          answerKeys: Object.keys(normalized || {}),
        });
        const updatedInput = { ...entry.input, answers: normalized };
        respondToPermission(requestId, true, undefined, updatedInput);
      },
    });

    entry.timer = setTimeout(() => {
      emitAskEvent('deny_timeout', { requestId, timeoutMs: config.safetyNetMs + PERMISSION_FALLBACK_EXTRA_MS });
      respondToPermission(requestId, false, 'Ask user question timed out');
    }, config.safetyNetMs + PERMISSION_FALLBACK_EXTRA_MS);

    if (signal) {
      signal.addEventListener('abort', () => {
        emitAskEvent('deny_aborted', { requestId });
        respondToPermission(requestId, false, 'Request cancelled');
      }, { once: true });
    }
  });
}

// ─── Persistent service API (daemon contract) ───

/**
 * Whether a failed turn should be retried without `--resume`.
 *
 * The CLI skips session recording for slash-command turns
 * (SLASH_COMMANDS_SKIP_RECORDING), so a session whose early turns were slash
 * commands has no file on disk. Every later turn passes --resume <id>; with no
 * saved session the CLI dies during startup ("No saved session found with ID
 * ..., exit 1") before answering the initialize handshake, the SDK surfaces
 * that as "CLI process exited with code 1", and every subsequent turn of that
 * session fails the same way. Retrying once WITHOUT resume is safe only when
 * the failed attempt died before initialize — no message arrived, so it
 * executed nothing (a mid-turn crash must NOT be retried: tools may have run).
 *
 * Exported for tests.
 */
export function shouldRetryWithoutResume(error, { resume, sawAnyMessage }) {
  if (!resume || sawAnyMessage) return false;
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('CLI process exited with code')
    || message.includes('CLI process terminated by signal');
}

/** Wrap an SDK message stream to record whether any message arrived. */
async function* trackFirstMessage(result, state) {
  for await (const message of result) {
    state.sawAnyMessage = true;
    yield message;
  }
}

export async function sendMessagePersistent(params = {}) {
  const {
    message,
    sessionId: requestSessionId,
    cwd,
    permissionMode = 'default',
    model,
    streaming = true,
    attachments,
    reasoningEffort,
    disableThinking = false,
  } = params;

  const runtimeKey = makeRuntimeKey(params);

  try {
    // Timing base for every [TIMING] line of this turn (see emitTiming).
    turnBaseMillis = Date.now();
    lastDeltaMillis = 0;
    lastActivityMillis = 0;
    lastEventKind = null;
    firstDeltaKind = null;
    toolEventsAfterDelta = 0;
    emitTiming('turn_start');

    // Load SDK
    const sdk = persistentTestHooks.loadSdk
      ? await persistentTestHooks.loadSdk()
      : await loadQwenSdk();
    emitTiming('sdk_ready');
    const queryFn = sdk?.query;
    if (typeof queryFn !== 'function') {
      throw new Error('Qwen SDK does not export a query() function');
    }

    // Build options
    const options = {
      cwd: cwd || process.cwd(),
      permissionMode: normalizePermissionMode(permissionMode),
      includePartialMessages: streaming,
    };

    if (model) options.model = model;
    // Reasoning effort from the GUI selector / /effort command, plus the
    // system-defaults env delta. The CLI clamps the tier to what the active
    // model supports; a thinking-off turn omits the tier entirely and is turned
    // off through the fragment (see resolveQueryEffortAndEnv).
    const { effort, env } = resolveQueryEffortAndEnv({ reasoningEffort, disableThinking });
    if (effort) options.effort = effort;
    if (requestSessionId) options.resume = requestSessionId;
    // Stretch the SDK/CLI canUseTool timeout over the whole approval dialog
    // window; the 60s default cancels the command while the dialog is open.
    options.timeout = { canUseTool: permissionCanUseToolTimeoutMs() };

    // Managed memory off (default) and/or thinking off: point the CLI at our
    // system-defaults fragment so headless turns stop blocking `result` on
    // memory tasks and thinking-off turns really run without reasoning.
    if (env) options.env = env;

    // Attachments are persisted to the CLI-visible temp dir and referenced
    // by @path, mirroring the CLI composer. The prompt must stay a plain
    // string: the SDK ContentBlock union has no image variant, and the CLI's
    // non-interactive input reader stringifies every non-text block into
    // message text (nonInteractiveHelpers.ts), which floods the context with
    // base64 and never reaches the model as an image. The model reads the
    // persisted file with read_file instead (inlineData parts it can see).
    // A string prompt also keeps the SDK's single-turn lifecycle (it closes
    // stdin itself; array prompts would leak one CLI process per turn).
    // Disk-first persistence: a sourcePath already referenced by the message
    // (the frontend prepends @sourcePath so the first bubble shows it) is
    // skipped — inlineExternalImageRefs below owns its temp copy, and
    // re-prepending would duplicate the reference the model counts as a
    // second image.
    const attachmentRefs = persistAttachments(attachments, {
      cwd,
      message: typeof message === 'string' ? message : '',
    });
    // Typed @path refs to images outside the workspace get an inline temp copy
    // in front of them, so they expand to inlineData instead of costing a
    // read_file round-trip; the original token stays as location info with a
    // "(same file)" annotation so the model doesn't count two images.
    const { message: messageWithInlinedImages } = inlineExternalImageRefs(message, { cwd });
    const prompt = prependAttachmentRefs(messageWithInlinedImages, attachmentRefs);

    // Extract the user's natural-language intent up front (before runAttempt)
    // so the AI title lane can start on the very first `session_init` frame —
    // in parallel with the streaming reply — instead of waiting for it to end.
    // The frontend prepends "@sourcePath\n\n" to the message; strip that ref
    // line and any inline `@path` tokens so titles/followups see natural
    // language intent, not temp file paths.
    const rawUserText = extractUserMessageText(message)?.replace(/^@\S[^\n]*\n\n/, '') || '';
    const cleanUserText = sanitizePromptForTitle(rawUserText);
    const titlePrompt = cleanUserText || rawUserText.trim();
    const titleTriggerOptions = params.homeDir ? { homeDir: params.homeDir } : undefined;
    const triggerTitleGeneration = (targetSessionId) => {
      if (!targetSessionId || !titlePrompt) return;
      maybeGenerateSessionTitle(
        titlePrompt,
        targetSessionId,
        cwd || null,
        model || null,
        undefined,
        titleTriggerOptions
      ).catch(() => { /* fire-and-forget must never throw */ });
    };

    // Permission callback
    const canUseTool = buildCanUseTool(params);
    if (canUseTool) options.canUseTool = canUseTool;

    // Emit stream markers
    console.log('[MESSAGE_START]');
    console.log('[STREAM_START]');

    // Execute query
    const abortController = new AbortController();
    options.abortController = abortController;

    activeTurns.set(runtimeKey, { abortController });
    activeTurnRuntime = runtimeKey;

    let activeQuery = null;
    const runAttempt = async () => {
      const streamState = { sawAnyMessage: false };
      try {
        activeQuery = queryFn({ prompt, options });
        // query() returns once the CLI child process is spawned and the Query
        // is constructed — everything after this waits on the CLI, not on us.
        emitTiming('query_created');
        const outcome = await consumeQueryStream(
          trackFirstMessage(activeQuery, streamState),
          requestSessionId,
          {
            // Brand-new sessions only: fire title generation the moment the
            // first system init frame carries the new session id.
            onSessionInit: (initSessionId) => {
              if (!requestSessionId) triggerTitleGeneration(initSessionId);
            },
          }
        );
        return { outcome };
      } catch (error) {
        return { error, streamState };
      }
    };

    let attempt = await runAttempt();
    if (attempt.error
        && shouldRetryWithoutResume(attempt.error, {
          resume: options.resume,
          sawAnyMessage: attempt.streamState.sawAnyMessage,
        })) {
      // Startup-stage resume failure (most often: session file never written
      // because the session's early turns were slash commands). [TIMING] is
      // forwarded by QwenSDKBridge as an INFO log for diagnosis.
      emitTiming('resume_retry', {
        sessionId: requestSessionId,
        reason: attempt.error instanceof Error ? attempt.error.message : String(attempt.error),
      });
      delete options.resume;
      const retryAbortController = new AbortController();
      options.abortController = retryAbortController;
      activeTurns.set(runtimeKey, { abortController: retryAbortController });
      attempt = await runAttempt();
    }

    if (attempt.error) {
      throw attempt.error;
    }
    const outcome = attempt.outcome;

    activeTurns.delete(runtimeKey);
    activeTurnRuntime = null;

    emitTiming('turn_end');

    // Turn finalization MUST run before [MESSAGE_END]: daemon.js still holds a
    // valid activeRequestId here, so an explicit 0-token Tip can be emitted
    // in-stream straight to Java instead of becoming an ownerless daemon.log
    // line after the command returns. Async LLM prediction is intentionally
    // NOT started here — Java's onComplete sends its own standalone
    // `qwen.generate_followup_suggestion` command (with its own activeRequestId)
    // which runs askOneShot exactly once.
    if (outcome.success && normalizePermissionMode(permissionMode) !== 'plan') {
      const followupSessionId = outcome.sessionId || requestSessionId || '';
      if (followupSessionId) {
        const followupParams = {
          sessionId: followupSessionId,
          promptId: params.promptId || params.turnId || params.requestId || '',
          lastUserPrompt: cleanUserText || rawUserText,
          lastAssistantText: outcome.assistantText || '',
          model: model || null,
          cwd: cwd || null,
          permissionMode: normalizePermissionMode(permissionMode),
          outcome: { success: true },
        };
        if (params.homeDir) followupParams.homeDir = params.homeDir;
        recordCompletedTurnContext(followupParams);
        const extractImmediateTip =
          persistentTestHooks.extractImmediateTip || tryExtractImmediateFollowupTip;
        const immediateTip = extractImmediateTip(followupParams);
        if (immediateTip && immediateTip.suggestion) {
          const emit = persistentTestHooks.emitFollowup || emitFollowupSuggestion;
          emit({
            sessionId: immediateTip.sessionId || followupSessionId,
            suggestion: immediateTip.suggestion,
            promptId: immediateTip.promptId || followupParams.promptId,
          });
        }
      }
    }

    console.log('[MESSAGE_END]');

    // Emit final result
    const resultPayload = {
      success: outcome.success,
      sessionId: outcome.sessionId || requestSessionId,
    };
    if (outcome.error) resultPayload.error = outcome.error;

    console.log(JSON.stringify(resultPayload));

    // Idempotent fallback: brand-new sessions (not resumes) normally already
    // triggered title generation on the first `session_init` frame above. A
    // stream without that system frame only reaches the title lane here; for an
    // already-triggered session the dedupe/attempted guard inside
    // maybeGenerateSessionTitle makes this call a no-op. Failures stay silent
    // (logged as structured daemon events). Pass the turn's effective model +
    // cwd all the way down: third-party providers (DeepSeek/MiMo) cannot
    // resolve a bare 'auto' model.
    if (outcome.success && outcome.sessionId && !requestSessionId) {
      triggerTitleGeneration(outcome.sessionId);
    }

  } catch (error) {
    activeTurns.delete(runtimeKey);
    activeTurnRuntime = null;
    emitSendError(safeString(error?.message || error));
    console.log(JSON.stringify({ success: false, error: safeString(error?.message || error, 5000) }));
  }
}

export async function sendMessageWithAttachmentsPersistent(params = {}) {
  return sendMessagePersistent(params);
}

export async function preconnectPersistent(params = {}) {
  try {
    await loadQwenSdk();
    console.log(JSON.stringify({ success: true, preconnected: true }));
  } catch (error) {
    emitSendError(`Preconnect failed: ${error?.message || error}`);
    console.log(JSON.stringify({ success: false, error: String(error?.message || error) }));
  }
}

export async function resetRuntimePersistent(params = {}) {
  // Close any running queries
  for (const [key, turn] of activeTurns) {
    try {
      turn.abortController?.abort();
    } catch { /* ignore */ }
    activeTurns.delete(key);
  }
  activeTurnRuntime = null;

  // Clear cached runtimes
  runtimes.clear();
  console.log(JSON.stringify({ success: true }));
}

export async function setPermissionModePersistent(params = {}) {
  // Qwen SDK supports setPermissionMode on active query
  // For now, this is handled per-turn via options.permissionMode
  console.log(JSON.stringify({ success: true }));
}

export async function abortCurrentTurn() {
  if (activeTurnRuntime && activeTurns.has(activeTurnRuntime)) {
    try {
      activeTurns.get(activeTurnRuntime).abortController?.abort();
    } catch { /* ignore */ }
    activeTurns.delete(activeTurnRuntime);
    activeTurnRuntime = null;
    return true;
  }
  // Also resolve any pending permission requests as denied
  for (const id of [...pendingPermissions.keys()]) {
    respondToPermission(id, false, 'Turn cancelled');
  }
  return false;
}

export async function getContextUsagePersistent(params = {}) {
  try {
    const sdk = await loadQwenSdk();
    // The Qwen SDK's query instance has getContextUsage()
    // For now, return a placeholder — this requires an active query instance
    console.log(JSON.stringify({ success: true, usage: { used: 0, size: 1000000 } }));
  } catch (error) {
    console.log(JSON.stringify({ success: false, error: String(error?.message || error) }));
  }
}

export async function shutdownPersistentRuntimes() {
  await abortCurrentTurn();
  runtimes.clear();
}

export function getRuntimeSnapshot() {
  return {
    qwen: {
      runtimes: runtimes.size,
      activeTurns: activeTurns.size,
      hasActiveTurn: activeTurnRuntime !== null,
      sdkAvailable: isQwenSdkAvailable(),
    },
  };
}
