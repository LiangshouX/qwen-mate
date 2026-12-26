/**
 * One-shot text generation service (no session, no tools).
 *
 * Unified "ask" entry for the AI-assisted GUI features (commit message,
 * prompt enhancement, session titles) so they no longer depend on the
 * Qwen Code SDK.
 *
 * Generation engine: the Qwen Code SDK (`@qwen-code/sdk`) `query()` API in
 * single-turn, deny-all-tools mode.
 */

import { loadQwenSdk } from '../utils/sdk-loader.js';
import { managedMemoryQueryEnv } from './qwen/managed-memory-env.js';

export const ASK_PROVIDERS = ['qwen'];

// Same sentinel set the removed CLI askers used: these mean "no explicit model".
const DEFAULT_MODEL_TOKENS = new Set([
  'auto',
  'default',
  '__config_default__',
  'config-default',
  'config_default',
  '(default)',
  'qwen-default',
]);

// Safety net so a hung generation never pins the caller's process forever.
const DEFAULT_TIMEOUT_MS = 120_000;

// Older SDK/CLI builds reject the `--no-chat-recording` extra arg (or the
// `extraArgs` option itself) during startup / option validation. Such failures
// happen before any text is produced and are safe to retry without extraArgs.
const EXTRA_ARGS_COMPAT_ERROR_RE =
  /extraArgs|no-chat-recording|chat-recording|Unknown argument|Unrecognized key/i;

// Test seam: a fake query() function lets unit tests pin the exact SDK
// options/env produced by askOneShot without an installed SDK under ~/.qwenmate.
let qwenQueryOverride = null;

export function __setQwenQueryForTests(queryFn) {
  qwenQueryOverride = typeof queryFn === 'function' ? queryFn : null;
}

export function isAskProvider(provider) {
  return typeof provider === 'string' && ASK_PROVIDERS.includes(provider);
}

function resolveModelFlag(model) {
  if (model == null) return null;
  const trimmed = String(model).trim();
  if (!trimmed || DEFAULT_MODEL_TOKENS.has(trimmed.toLowerCase())) return null;
  // A leading dash would be parsed as a flag by CLI backends / rejected by the SDK.
  if (trimmed.startsWith('-')) return null;
  return trimmed;
}

/** Snapshot-style text merge: returns only the appended slice of a growing snapshot. */
function extractAppendedDelta(previousText, nextText) {
  const previous = typeof previousText === 'string' ? previousText : '';
  const next = typeof nextText === 'string' ? nextText : '';
  if (!next.trim()) return '';
  if (!previous) return next;
  if (next === previous) return '';
  if (!next.startsWith(previous)) return next;
  return next.slice(previous.length);
}

/**
 * Build the QueryOptions object for a one-shot ask turn.
 *
 * Kept as a pure function so tests can pin the shape: the SDK validates
 * QueryOptions strictly and rejects unknown keys (e.g. a stray `maxTurns`
 * fails every call with "Unrecognized key(s) in object").
 *
 * @param {object} options
 * @param {string} [options.cwd]
 * @param {string} [options.model]
 * @param {AbortController} [options.abortController]
 * @param {boolean} [options.disableChatRecording=true] - injects
 *   `extraArgs: ['--no-chat-recording']` so the CLI never persists an internal
 *   session for this one-shot call (titles, commit messages, prompt polish).
 * @returns {object} SDK QueryOptions
 */
export function buildAskQueryOptions({
  cwd,
  model,
  abortController,
  disableChatRecording = true,
} = {}) {
  const options = {
    // A string prompt is already single-turn in the SDK; tool use stays denied.
    includePartialMessages: true,
    // One-shot text generation must never execute tools: prompts embed
    // third-party controlled text (git diffs, pasted content).
    canUseTool: async () => ({ behavior: 'deny', message: 'One-shot generation does not execute tools' }),
  };
  if (cwd && String(cwd).trim()) options.cwd = String(cwd).trim();
  const modelFlag = resolveModelFlag(model);
  if (modelFlag) options.model = modelFlag;
  if (abortController) options.abortController = abortController;
  // Global chat-recording opt-out for every one-shot auxiliary call.
  if (disableChatRecording !== false) {
    options.extraArgs = ['--no-chat-recording'];
  }
  return options;
}

/**
 * Run one prompt through the Qwen Code SDK and collect the assistant text.
 *
 * @param {object} options
 * @param {string} options.prompt
 * @param {string} [options.systemPrompt] - prepended to the prompt (the SDK has
 *   no first-class system prompt for one-shot calls).
 * @param {string} [options.model]
 * @param {string} [options.cwd]
 * @param {(delta: string) => void} [options.onDelta] - progressive text chunks
 * @param {number} [options.timeoutMs]
 * @param {boolean} [options.disableThinking]
 * @param {string} [options.qwenMateDir] - overrides ~/.qwenmate (tests)
 * @returns {Promise<string>} trimmed assistant text
 */
async function generateWithQwenSdk({
  prompt,
  systemPrompt,
  model,
  cwd,
  onDelta,
  timeoutMs,
  disableThinking = true,
  qwenMateDir,
}) {
  let queryFn = qwenQueryOverride;
  if (typeof queryFn !== 'function') {
    const sdk = await loadQwenSdk();
    queryFn = sdk?.query;
  }
  if (typeof queryFn !== 'function') {
    throw new Error('Qwen SDK does not export a query() function');
  }

  const parts = [];
  const systemPromptText = (systemPrompt || '').trim();
  if (systemPromptText) {
    parts.push(systemPromptText);
  }
  parts.push(prompt);

  const abortController = new AbortController();
  const options = buildAskQueryOptions({
    cwd,
    model,
    abortController,
    disableChatRecording: true,
  });
  // Same managed-memory env as chat turns: a one-shot query also awaits
  // `result`, so memory tasks would stall titles/prompts by the same margin.
  // Background one-shot calls (titles, commit messages, prompt enhancement,
  // followup suggestions) ALWAYS disable long reasoning: a thinking model can
  // spend >30s before emitting a few title tokens and trip the caller's timeout.
  // `disableChatRecording: true` adds a second, independent defence
  // (`general.chatRecording: false` in an `oneshot-*` system-defaults
  // fragment) in case an older CLI ignores `--no-chat-recording`.
  const memoryEnv = managedMemoryQueryEnv(qwenMateDir, {
    disableThinking: disableThinking !== false,
    disableChatRecording: true,
  });
  if (memoryEnv) options.env = memoryEnv;
  const timeoutHandle = setTimeout(
    () => abortController.abort(),
    timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS
  );

  let text = '';
  let lastSnapshot = '';
  const promptText = parts.join('\n\n');

  const consume = async () => {
    for await (const message of queryFn({ prompt: promptText, options })) {
      const type = message?.type;
      const content = message?.message?.content;

      if (type === 'partial_assistant' && Array.isArray(content)) {
        for (const block of content) {
          if (block?.type === 'text' && block.text) {
            text += block.text;
            if (typeof onDelta === 'function') onDelta(block.text);
          }
        }
        continue;
      }

      if (type === 'assistant') {
        let snapshot = '';
        if (Array.isArray(content)) {
          for (const block of content) {
            if (block?.type === 'text' && block.text) snapshot += block.text;
          }
        } else if (typeof content === 'string') {
          snapshot = content;
        }
        if (!snapshot) continue;
        const delta = extractAppendedDelta(lastSnapshot, snapshot);
        lastSnapshot = snapshot;
        if (delta) {
          text += delta;
          if (typeof onDelta === 'function') onDelta(delta);
        }
        continue;
      }

      if (type === 'result') {
        const result = typeof message.result === 'string' ? message.result.trim() : '';
        if (!text.trim() && result) {
          text = result;
          if (typeof onDelta === 'function') onDelta(result);
        }
      }
    }
  };

  try {
    try {
      await consume();
    } catch (error) {
      const errorMessage = String(error?.message || error || '');
      const hasExtraArgs =
        Array.isArray(options.extraArgs) && options.extraArgs.length > 0;
      // Version-compat fallback: an older SDK/CLI that rejects the
      // `--no-chat-recording` flag (or the extraArgs option) fails before any
      // text is produced. Drop extraArgs and retry exactly once; the
      // `oneshot-*` env fragment still disables recording via
      // `general.chatRecording: false`.
      if (hasExtraArgs && !text.trim() && EXTRA_ARGS_COMPAT_ERROR_RE.test(errorMessage)) {
        delete options.extraArgs;
        lastSnapshot = '';
        await consume();
      } else {
        throw error;
      }
    }
  } finally {
    clearTimeout(timeoutHandle);
  }

  const finalText = text.trim();
  if (!finalText) {
    throw new Error('Qwen one-shot response is empty');
  }
  return finalText;
}

/**
 * One-shot text generation for an AI feature.
 *
 * @param {object} options
 * @param {'qwen'} options.provider
 * @param {string} options.prompt
 * @param {string} [options.systemPrompt]
 * @param {string} [options.model]
 * @param {string} [options.cwd]
 * @param {(delta: string) => void} [options.onDelta]
 * @param {number} [options.timeoutMs]
 * @param {boolean} [options.disableThinking=true] - background calls default to
 *   thinking OFF; pass false only for an interactive foreground use case.
 * @param {string} [options.qwenMateDir] - overrides ~/.qwenmate (tests)
 * @returns {Promise<string>}
 */
export async function askOneShot({
  provider,
  prompt,
  systemPrompt,
  model,
  cwd,
  onDelta,
  timeoutMs,
  disableThinking = true,
  qwenMateDir,
} = {}) {
  if (!provider || !isAskProvider(provider)) {
    throw new Error(`Unsupported ask provider: ${provider || '(none)'}`);
  }
  if (!prompt || !String(prompt).trim()) {
    return '';
  }

  return generateWithQwenSdk({
    prompt: String(prompt),
    systemPrompt,
    model,
    cwd,
    onDelta,
    timeoutMs,
    disableThinking,
    qwenMateDir,
  });
}
