/**
 * Session title service.
 * Generates AI titles for sessions via the one-shot ask service
 * (services/ask-service.js, Qwen SDK engine) and stores them in the
 * provider-agnostic session-titles store (services/session-titles-service.cjs).
 */

import { readFile } from 'fs/promises';
import { join } from 'path';
import { askOneShot } from './ask-service.js';
import {
  requestDirectChatCompletion,
  resolveDirectChatConfig,
  stripThinkBlocks,
} from './side-chat-client.js';
import sessionTitles from './session-titles-service.cjs';
import { syncCliSessionTitle } from './cli-session-title-sync.js';
import { getQwenMateDir } from '../utils/path-utils.js';

const DEFAULT_TITLE_MODEL = 'auto';
const MAX_CONVERSATION_TEXT = 1000;
// Aligns with Java HistoryDeleteService.SESSION_ID_PATTERN — alphanumeric,
// dot, dash, underscore. Defeats path-traversal payloads in upstream payloads.
const SESSION_ID_PATTERN = /^[A-Za-z0-9._-]+$/;
// Safety net for title calls — avoids hung requests holding daemon resources.
// 30s: thinking models (e.g. mimo) can spend >15s reasoning before the JSON
// title appears, which surfaced as aborts ("Query aborted by user").
const TITLE_API_TIMEOUT_MS = 30000;
// In-process silent fast lane: one tiny `/chat/completions` request straight to
// the user's OpenAI-compatible endpoint, no CLI child process, no session files.
export const TITLE_DIRECT_HTTP_TIMEOUT_MS = 6000;
const TITLE_DIRECT_MAX_TOKENS = 80;
const TITLE_DIRECT_TEMPERATURE = 0.2;
const TITLE_MAX_CODE_POINTS = 80;

// Same "no explicit model" sentinels ask-service.js treats as unset.
const TITLE_MODEL_SENTINELS = new Set([
  'auto',
  'default',
  '__config_default__',
  'config-default',
  'config_default',
  '(default)',
  'qwen-default',
]);

// Test seams: allow unit tests to pin the ask call / config gate without
// touching the real ~/.qwenmate directory or installing the Qwen SDK.
const sessionTitleTestHooks = {
  askOneShot: null,
  directFetch: null,
  homeDir: undefined,
  isTitleGenerationEnabled: null,
  configuredTitleModel: undefined,
  hasConfiguredTitleModelOverride: false,
  titleStore: null,
};

export function __setSessionTitleTestHooks(hooks = {}) {
  sessionTitleTestHooks.askOneShot =
    typeof hooks.askOneShot === 'function' ? hooks.askOneShot : null;
  sessionTitleTestHooks.directFetch =
    typeof hooks.directFetch === 'function' ? hooks.directFetch : null;
  sessionTitleTestHooks.homeDir =
    typeof hooks.homeDir === 'string' && hooks.homeDir.trim() ? hooks.homeDir : undefined;
  sessionTitleTestHooks.isTitleGenerationEnabled =
    typeof hooks.isTitleGenerationEnabled === 'function'
      ? hooks.isTitleGenerationEnabled
      : null;
  sessionTitleTestHooks.hasConfiguredTitleModelOverride = Object.prototype.hasOwnProperty.call(
    hooks,
    'configuredTitleModel'
  );
  sessionTitleTestHooks.configuredTitleModel = hooks.configuredTitleModel;
  const store = hooks.titleStore;
  sessionTitleTestHooks.titleStore =
    store && typeof store.getAiTitle === 'function' && typeof store.setAiTitle === 'function'
      ? store
      : null;
}

function isValidSessionId(sessionId) {
  return typeof sessionId === 'string' && SESSION_ID_PATTERN.test(sessionId);
}

function normalizeTitleModelCandidate(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || TITLE_MODEL_SENTINELS.has(trimmed.toLowerCase())) return null;
  if (trimmed.startsWith('-')) return null;
  return trimmed;
}

/**
 * Pick the model used for title generation.
 *
 * An explicitly configured title model wins. When it is absent, empty or a
 * sentinel such as `'auto'`, the current session's effective model is reused
 * so third-party providers (DeepSeek, MiMo, ...) work without a second model
 * mapping. Only when neither exists do we fall back to `'auto'`.
 *
 * @param {string|null|undefined} configuredTitleModel
 * @param {string|null|undefined} sessionModel
 * @returns {string}
 */
export function resolveTitleModel(configuredTitleModel, sessionModel) {
  return (
    normalizeTitleModelCandidate(configuredTitleModel) ||
    normalizeTitleModelCandidate(sessionModel) ||
    DEFAULT_TITLE_MODEL
  );
}

async function getConfiguredTitleModel() {
  try {
    const configPath = join(getQwenMateDir(), 'config.json');
    const text = await readFile(configPath, 'utf8');
    const config = JSON.parse(text);
    if (config && typeof config === 'object') {
      for (const key of ['titleModel', 'aiTitleModel', 'sessionTitleModel']) {
        const candidate = normalizeTitleModelCandidate(config[key]);
        if (candidate) return candidate;
      }
    }
  } catch {
    // Missing/malformed config means "no dedicated title model configured".
  }
  return null;
}

// System-internal prompt wrappers whose whole block is noise for a title.
const SYSTEM_BLOCK_TAGS = [
  'system-reminder',
  'system-prompt',
  'agents-instructions',
  'skill',
  'recommended_plugins',
  'context',
  'commit_analysis',
  'function_analysis',
  'pr_analysis',
  'environment_details',
  'ide_opened_file',
  'ide_selection',
  'open_files',
  'attached_files',
  'local-command-caveat',
  'local-command-stdout',
  'image',
];

const FILE_REF_QUOTED_RE = /(^|\s)@"[^"\r\n]+"(?=\s|$|[，。；：、！？（）【】])/g;
// `@D:\...`, `@/path/...`, `@\\server\share`, `@src/foo.ts` — the path body
// stops at whitespace or CJK punctuation so trailing natural language stays.
const FILE_REF_PATH_RE =
  /(^|\s)@(?:(?:[A-Za-z]:[\\/]|\\\\|\/)[^\s"'<>|，。；：、！？（）【】]*|[\w.-]+(?:[\\/][^\s"'<>|，。；：、！？（）【】]+)+)/g;

/**
 * Strip `@path` file-reference tokens (line-leading or inline) and
 * system-wrapper XML tags from a user's first prompt, leaving natural-language
 * intent for title generation. Exposed for tests and shared callers.
 *
 * @param {unknown} rawText
 * @returns {string}
 */
export function sanitizePromptForTitle(rawText) {
  if (typeof rawText !== 'string') return '';
  let text = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

  // Drop system-internal wrapper blocks completely.
  for (const tag of SYSTEM_BLOCK_TAGS) {
    const blockRe = new RegExp(`<${tag}(?:\\s[^>]*)?>[\\s\\S]*?<\\/${tag}>`, 'gi');
    text = text.replace(blockRe, ' ');
  }
  // HTML comments are prompt scaffolding too.
  text = text.replace(/<!--[\s\S]*?-->/g, ' ');

  // Strip `@file` references (quoted paths first, then bare path tokens).
  text = text.replace(FILE_REF_QUOTED_RE, '$1');
  text = text.replace(FILE_REF_PATH_RE, '$1');

  // Remaining wrapper tags: keep the inner user text, drop the markup.
  text = text.replace(/<\/?[A-Za-z][\w:-]*(?:\s[^<>]*)?\/?>/g, ' ');

  return text.replace(/[ \t\f\v]+/g, ' ').replace(/\s*\n\s*/g, ' ').trim();
}

const SESSION_TITLE_PROMPT = `Generate a concise title (3-7 words) for this coding session. The title must be in the SAME LANGUAGE as the user's message.

Return JSON: {"title": "..."}

English examples:
{"title": "Fix login button on mobile"}
{"title": "Refactor API error handling"}

Chinese examples:
{"title": "修复登录按钮移动端问题"}
{"title": "重构API错误处理逻辑"}

Bad: {"title": "Code changes"} (too vague)
Bad: {"title": "修复登录按钮在移动设备上不响应的问题"} (too long)`;

// The exact example titles embedded in SESSION_TITLE_PROMPT (including the two
// "Bad" counter-examples). Models occasionally parrot one of them verbatim
// instead of summarising the conversation; such outputs must be rejected.
const PROMPT_EXAMPLE_TITLES = [
  'Fix login button on mobile',
  'Refactor API error handling',
  '修复登录按钮移动端问题',
  '重构API错误处理逻辑',
  'Code changes',
  '修复登录按钮在移动设备上不响应的问题',
];

const PROMPT_ECHO_EDGE_RE =
  /^[\s"'`“”‘’「」『』【】（）()\[\]《》〈〉〔〕—–\-·.…!?！？。，,;；:：]+|[\s"'`“”‘’「」『』【】（）()\[\]《》〈〉〔〕—–\-·.…!?！？。，,;；:：]+$/g;

function normalizePromptEchoCandidate(value) {
  if (typeof value !== 'string') return '';
  let text = value.trim().toLowerCase();
  let previous;
  let guard = 0;
  do {
    previous = text;
    guard += 1;
    text = text.replace(PROMPT_ECHO_EDGE_RE, '').trim().toLowerCase();
  } while (text !== previous && guard < 8 && text);
  return text;
}

const PROMPT_EXAMPLE_ECHO_KEYS = new Set(PROMPT_EXAMPLE_TITLES.map(normalizePromptEchoCandidate));

/**
 * Guard against the model echoing an example title from SESSION_TITLE_PROMPT.
 * Comparison ignores case and leading/trailing punctuation / wrapping quotes /
 * brackets; the inner text must match an example exactly.
 *
 * @param {unknown} rawTitle
 * @returns {boolean}
 */
export function isPromptExampleEcho(rawTitle) {
  const key = normalizePromptEchoCandidate(rawTitle);
  return Boolean(key) && PROMPT_EXAMPLE_ECHO_KEYS.has(key);
}

// --- Response sanitising ---

// CSI / OSC / two-byte ESC sequences plus 8-bit C1 forms.
const ANSI_OSC_SEQUENCE_RE =
  /(?:\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\))|(?:\u001B\[[0-?]*[ -/]*[@-~])|(?:\u009B[0-?]*[ -/]*[@-~])|(?:\u009D[^\u0007\u009C]*(?:\u0007|\u009C))|(?:\u001B[@-Z\\-_])/g;
// Remaining non-printable C0/C1 control characters (keep \t \n \r for parsing).
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

function stripAnsiAndControl(text) {
  if (typeof text !== 'string') return '';
  return text.replace(ANSI_OSC_SEQUENCE_RE, '').replace(CONTROL_CHARS_RE, '');
}

const TITLE_TRAILING_PUNCT_RE = /[.!?。！？,，;；:：]+$/;
const TITLE_BRACKET_PAIRS = [
  ['【', '】'],
  ['〔', '〕'],
  ['《', '》'],
  ['〈', '〉'],
  ['（', '）'],
];

function stripWrappingBrackets(value) {
  let title = value.trim();
  let changed = true;
  let guard = 0;
  while (changed && guard < 8) {
    changed = false;
    guard += 1;
    for (const [open, close] of TITLE_BRACKET_PAIRS) {
      if (title.length > open.length + close.length && title.startsWith(open) && title.endsWith(close)) {
        const inner = title.slice(open.length, title.length - close.length).trim();
        if (inner) {
          title = inner;
          changed = true;
          break;
        }
      }
    }
  }
  return title;
}

/**
 * Final normalisation for every extracted title candidate: drop stray
 * think/ANSI residue, wrapping quotes/brackets and trailing sentence
 * punctuation, clamp safely to 80 Unicode code points and reject prompt
 * example echoes.
 *
 * @param {unknown} rawTitle
 * @returns {string|null}
 */
function finalizeTitle(rawTitle) {
  if (typeof rawTitle !== 'string') return null;
  let title = rawTitle;
  let changed = true;
  let guard = 0;
  while (changed && guard < 12) {
    changed = false;
    guard += 1;
    const before = title;
    title = stripAnsiAndControl(stripThinkBlocks(title)).trim();
    title = cleanTitleText(title) ?? '';
    title = stripWrappingBrackets(title);
    title = title.replace(TITLE_TRAILING_PUNCT_RE, '').trim();
    if (title !== before) changed = true;
    if (!title) return null;
  }
  // Punctuation removal may have exposed a wrapping quote/bracket layer.
  title = cleanTitleText(title) ?? '';
  title = stripWrappingBrackets(title);
  title = title.replace(TITLE_TRAILING_PUNCT_RE, '').trim();
  if (!title) return null;

  const codePoints = Array.from(title);
  if (codePoints.length > TITLE_MAX_CODE_POINTS) {
    title = codePoints.slice(0, TITLE_MAX_CODE_POINTS).join('').trim();
    title = title.replace(TITLE_TRAILING_PUNCT_RE, '').trim();
    if (!title) return null;
  }
  if (isPromptExampleEcho(title)) return null;
  return title;
}

// --- Logging ---
// Title generation is fired on the first `session_init` frame — i.e. WHILE the
// daemon request is still streaming (activeRequestId !== null) — and also used
// to run after turn completion. During a streaming request daemon.js wraps
// plain `process.stdout.write` output into `{ id: activeRequestId, line }`,
// which Java's DaemonBridge routes to the per-request handler instead of the
// top-level daemon event dispatcher, so top-level `daemon` events would be
// lost. Write raw NDJSON through `process.stdout._originalStdoutWrite`
// (exposed by daemon.js) whenever it exists so title events penetrate the
// active request boundary; fall back to the bound stdout writer otherwise
// (unit tests / standalone scripts). DaemonBridge.java handles "title_log"
// events with appropriate log levels and forwards "title_generated".

function writeTitleStdoutLine(line) {
  if (typeof process.stdout._originalStdoutWrite === 'function') {
    process.stdout._originalStdoutWrite(line);
    return;
  }
  process.stdout.write.bind(process.stdout)(line);
}

function logTitleEvent(level, message) {
  const line = JSON.stringify({
    type: 'daemon',
    event: 'title_log',
    level,
    message
  }) + '\n';
  writeTitleStdoutLine(line);
}

/**
 * Emit a title_generated daemon event so the Java layer can forward the
 * AI title to the frontend for immediate display in the chat header.
 */
function emitTitleGenerated(sessionId, title) {
  const line = JSON.stringify({
    type: 'daemon',
    event: 'title_generated',
    sessionId,
    title
  }) + '\n';
  writeTitleStdoutLine(line);
}

/**
 * Read the AI title generation toggle from ~/.qwenmate/config.json.
 * Defaults to true (enabled) when the config is missing, malformed, or the
 * field is not set, matching the Java QwenMateSettingsService default.
 * @returns {Promise<boolean>}
 */
async function isTitleGenerationEnabled() {
  if (typeof sessionTitleTestHooks.isTitleGenerationEnabled === 'function') {
    return sessionTitleTestHooks.isTitleGenerationEnabled();
  }
  try {
    const configPath = join(getQwenMateDir(), 'config.json');
    const text = await readFile(configPath, 'utf8');
    const config = JSON.parse(text);
    if (config && typeof config === 'object' && 'aiTitleGenerationEnabled' in config) {
      return config.aiTitleGenerationEnabled !== false;
    }
    return true;
  } catch {
    return true;
  }
}

// --- API ---

/**
 * Strip redundant wrapping quotes from a decoded title string (including
 * escaped quotes inside a JSON string value) and reject non-string input.
 * @param {unknown} value
 * @returns {string|null}
 */
function cleanTitleText(value) {
  if (typeof value !== 'string') return null;
  let title = value.trim();
  if (!title) return null;
  const quotePairs = [
    ['"', '"'],
    ["'", "'"],
    ['`', '`'],
    ['“', '”'],
    ['‘', '’'],
    ['「', '」'],
    ['『', '』'],
  ];
  let changed = true;
  let guard = 0;
  while (changed && guard < 10) {
    changed = false;
    guard += 1;
    for (const [open, close] of quotePairs) {
      if (
        title.length >= open.length + close.length &&
        title.startsWith(open) &&
        title.endsWith(close)
      ) {
        const inner = title.slice(open.length, title.length - close.length).trim();
        // Only unwrap when the quotes clearly wrap the whole value.
        if (inner) {
          title = inner;
          changed = true;
          break;
        }
      }
    }
  }
  return title.trim() || null;
}

function extractTitleFromParsed(parsed) {
  if (typeof parsed === 'string') {
    return cleanTitleText(parsed);
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'title' in parsed) {
    if (typeof parsed.title === 'string') {
      return cleanTitleText(parsed.title);
    }
  }
  return null;
}

function tryParseTitleJson(candidate) {
  if (!candidate || typeof candidate !== 'string') return null;
  try {
    const parsed = JSON.parse(candidate);
    const title = extractTitleFromParsed(parsed);
    if (title) return title;
  } catch {
    // Retry once after removing trailing commas (common model slip).
  }
  try {
    const parsed = JSON.parse(candidate.replace(/,\s*([}\]])/g, '$1'));
    return extractTitleFromParsed(parsed);
  } catch {
    return null;
  }
}

const TITLE_OBJECT_RE = /\{[^{}]*"title"\s*:\s*"(?:\\.|[^"\\])*"[^{}]*\}/;
const FENCED_BLOCK_RE = /```[A-Za-z0-9_-]*\s*([\s\S]*?)```/g;

/**
 * Parse the generated title out of the model response text.
 * Accepts bare JSON, a JSON string, fenced ```json blocks, multi-line JSON
 * objects and JSON embedded in surrounding prose. Before parsing, `<think>`
 * blocks and ANSI/OSC control sequences are stripped. Every extracted title is
 * then finalized: wrapping quotes/brackets and trailing sentence punctuation
 * are dropped, the length is clamped safely to 80 Unicode code points, and
 * prompt-example echoes are rejected. Exposed for tests.
 * @param {string} text - Raw model response
 * @returns {string|null} Trimmed title or null
 */
export function parseTitleFromResponse(text) {
  if (!text || typeof text !== 'string') {
    return null;
  }
  const trimmed = stripAnsiAndControl(stripThinkBlocks(text)).replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    return null;
  }

  // 1) Whole response is JSON (object or JSON string).
  let directParsed = null;
  try {
    directParsed = JSON.parse(trimmed);
  } catch {
    // Not direct JSON — continue with fenced/embedded extraction.
  }
  if (directParsed !== null) {
    const directTitle = extractTitleFromParsed(directParsed);
    if (directTitle) return finalizeTitle(directTitle);
    if (typeof directParsed === 'object' && !Array.isArray(directParsed) && 'title' in directParsed) {
      logTitleEvent('warn', 'Title response missing "title" field: ' + trimmed.substring(0, 200));
      return null;
    }
  }

  // 2) Markdown code fences: ```json ... ``` / ``` ... ```.
  let fenceMatch;
  let embeddedMissingTitle = false;
  FENCED_BLOCK_RE.lastIndex = 0;
  while ((fenceMatch = FENCED_BLOCK_RE.exec(trimmed)) !== null) {
    const inner = fenceMatch[1].trim();
    if (!inner) continue;
    const fencedTitle = tryParseTitleJson(inner);
    if (fencedTitle) return finalizeTitle(fencedTitle);
    const innerObjectMatch = inner.match(TITLE_OBJECT_RE);
    if (innerObjectMatch) {
      const title = tryParseTitleJson(innerObjectMatch[0]);
      if (title) return finalizeTitle(title);
    }
    try {
      const parsedInner = JSON.parse(inner);
      if (parsedInner && typeof parsedInner === 'object' && 'title' in parsedInner) {
        embeddedMissingTitle = true;
      }
    } catch {
      // ignore
    }
  }

  // 3) JSON object embedded in prose, possibly spanning multiple lines.
  const objectMatch = trimmed.match(TITLE_OBJECT_RE);
  if (objectMatch) {
    const title = tryParseTitleJson(objectMatch[0]);
    if (title) return finalizeTitle(title);
    embeddedMissingTitle = true;
  }

  // 4) Fenced or raw quoted title string, e.g. ```"修复登录"```.
  const unfenced = trimmed
    .replace(/^```[A-Za-z0-9_-]*\s*/, '')
    .replace(/\s*```$/, '')
    .trim();
  const quoted = cleanTitleText(unfenced);
  if (quoted && /^["'`“「『]/.test(unfenced)) {
    return finalizeTitle(quoted);
  }

  if (embeddedMissingTitle) {
    logTitleEvent('warn', 'Title response missing valid "title" field: ' + trimmed.substring(0, 200));
  } else {
    logTitleEvent('warn', 'Failed to parse title response as JSON: ' + trimmed.substring(0, 200));
  }
  return null;
}

/**
 * Generate a title through the preferred lane and record which lane/model
 * actually served the call in `meta`.
 *
 * Lane priority:
 *   1. `direct_http`: in-process `fetch` to the OpenAI-compatible
 *      `/chat/completions` endpoint (6s ceiling, maxTokens 80, temperature
 *      0.2, protocol-level thinking off). No CLI process, no session files.
 *   2. `sdk_oneshot`: `askOneShot` fallback (thinking disabled, 30s ceiling)
 *      when the direct target cannot be resolved from settings or the request
 *      throws (network / HTTP / timeout).
 *
 * Test-compat guard: when a caller injects only an `askFn` (or a test pins
 * `sessionTitleTestHooks.askOneShot`) without injecting `fetchFn` /
 * `directFetch`, skip the direct lane and call the injected ask function —
 * unit tests must never read the host's real `~/.qwen/settings.json`.
 *
 * @returns {Promise<string|null>} Parsed title or null
 */
async function generateTitleWithLane(
  userMessage,
  { cwd = null, model = null, configuredTitleModel, askFn, fetchFn, homeDir } = {},
  meta = { lane: 'none', model: null }
) {
  let configured = configuredTitleModel;
  if (configured === undefined) {
    if (sessionTitleTestHooks.hasConfiguredTitleModelOverride) {
      configured = sessionTitleTestHooks.configuredTitleModel;
    } else {
      configured = await getConfiguredTitleModel();
    }
  }
  const effectiveModel = resolveTitleModel(configured, model);
  meta.model = effectiveModel;
  logTitleEvent(
    'info',
    'Calling ask service for session title, model: ' +
      effectiveModel +
      (cwd ? ', cwd: ' + cwd : '')
  );

  const injectedAsk =
    typeof askFn === 'function'
      ? askFn
      : typeof sessionTitleTestHooks.askOneShot === 'function'
        ? sessionTitleTestHooks.askOneShot
        : null;
  const explicitFetch =
    typeof fetchFn === 'function'
      ? fetchFn
      : typeof sessionTitleTestHooks.directFetch === 'function'
        ? sessionTitleTestHooks.directFetch
        : null;
  const skipDirectForInjectedAsk = !explicitFetch && Boolean(injectedAsk);

  if (!skipDirectForInjectedAsk) {
    const fetchImpl = explicitFetch || globalThis.fetch;
    const resolvedHomeDir =
      typeof homeDir === 'string' && homeDir.trim() ? homeDir : sessionTitleTestHooks.homeDir;
    const directConfig = resolveDirectChatConfig({
      cwd,
      homeDir: resolvedHomeDir,
      preferredModel: configured,
      model,
      useFastModel: true,
    });
    if (directConfig && typeof fetchImpl === 'function') {
      try {
        const text = await requestDirectChatCompletion(directConfig, {
          systemPrompt: SESSION_TITLE_PROMPT,
          userPrompt: userMessage,
          maxTokens: TITLE_DIRECT_MAX_TOKENS,
          temperature: TITLE_DIRECT_TEMPERATURE,
          timeoutMs: TITLE_DIRECT_HTTP_TIMEOUT_MS,
          fetchFn: fetchImpl,
          label: 'title',
        });
        meta.lane = 'direct_http';
        meta.model = directConfig.model;
        if (!text || !text.trim()) {
          logTitleEvent('warn', 'Title generation returned empty response');
          return null;
        }
        return parseTitleFromResponse(text);
      } catch {
        // Direct lane failed at runtime (network/HTTP/timeout): fall back to askOneShot.
        meta.lane = 'none';
        meta.model = effectiveModel;
      }
    }
  }

  meta.lane = 'sdk_oneshot';
  meta.model = effectiveModel;
  const ask = injectedAsk || askOneShot;

  const text = await ask({
    provider: 'qwen',
    prompt: userMessage,
    systemPrompt: SESSION_TITLE_PROMPT,
    model: effectiveModel,
    cwd: cwd || undefined,
    timeoutMs: TITLE_API_TIMEOUT_MS,
    disableThinking: true,
  });

  if (!text) {
    logTitleEvent('warn', 'Title generation returned empty response');
    return null;
  }
  return parseTitleFromResponse(text);
}

/**
 * Call the title generator (direct_http first, askOneShot fallback) and return
 * the parsed title. Exposed for tests/callers that only need the title.
 * @param {string} userMessage - The user's first message text (sanitized)
 * @param {object} [options]
 * @param {string|null} [options.cwd] - Current workspace directory
 * @param {string|null} [options.model] - Current session's effective model
 * @param {string|null} [options.configuredTitleModel] - Explicit title-model
 *   override; undefined reads ~/.qwenmate/config.json.
 * @param {Function} [options.askFn] - Injection seam (defaults to askOneShot)
 * @param {Function} [options.fetchFn] - Injection seam for the direct lane
 * @param {string} [options.homeDir] - Overrides real home (tests)
 * @returns {Promise<string|null>} Generated title or null
 */
export async function generateTitleViaAsk(userMessage, options = {}) {
  return generateTitleWithLane(userMessage, options, { lane: 'none', model: null });
}

/**
 * Save AI title to the provider-agnostic session titles store and mirror it
 * into the CLI session transcript/sidecar (same persistence as `/rename --auto`).
 * @param {string} sessionId
 * @param {string} title
 * @param {object} [options] - { cwd, homeDir, skipCliSync }
 */
async function saveAiTitle(sessionId, title, options = {}) {
  try {
    const titleStore = sessionTitleTestHooks.titleStore || sessionTitles;
    if (!titleStore.setAiTitle(sessionId, title)) {
      return false;
    }
    logTitleEvent('info', 'Saved AI title: "' + title + '" for session ' + sessionId);

    // Notify the Java layer so it can forward to the frontend for display
    emitTitleGenerated(sessionId, title);

    if (!options.skipCliSync) {
      const cliSync = syncCliSessionTitle(sessionId, title, {
        cwd: options.cwd,
        homeDir: options.homeDir,
      });
      if (cliSync.synced) {
        logTitleEvent('info', 'Synced AI title to CLI session: "' + title + '" for session ' + sessionId);
      } else if (cliSync.reason && cliSync.reason !== 'transcript-not-found') {
        logTitleEvent('info', 'CLI session title sync skipped: ' + cliSync.reason);
      }
    }
    return true;
  } catch (e) {
    logTitleEvent('error', 'Failed to save AI title: ' + e.message);
    return false;
  }
}

function sanitizeSummaryField(value, fallback = 'none') {
  const text =
    typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
  if (!text) return fallback;
  const cleaned = text.replace(/[\s\u0000-\u001f\u007f]+/g, '_').slice(0, 120);
  return cleaned || fallback;
}

function initialSummaryModel(model) {
  return resolveTitleModel(
    sessionTitleTestHooks.hasConfiguredTitleModelOverride
      ? sessionTitleTestHooks.configuredTitleModel
      : null,
    model
  );
}

/**
 * Single-line masked completion summary for every generateSessionTitle call.
 * Never contains credentials: only session id, lane, status, elapsed time and
 * the model that actually served the call.
 */
function logTitleSummary({ sessionId, lane, status, elapsedMs, model }) {
  const line =
    `[Qwen][Title] session=${sanitizeSummaryField(sessionId, 'none')}` +
    ` lane=${lane}` +
    ` status=${status}` +
    ` elapsedMs=${Math.max(0, Math.round(Number.isFinite(elapsedMs) ? elapsedMs : 0))}` +
    ` model=${sanitizeSummaryField(model, 'auto')}`;
  logTitleEvent(status === 'failed' ? 'warn' : 'info', line);
}

/**
 * Generate and save an AI title for the session.
 * Called on the first session_init frame (in parallel with the stream) or
 * when a session turn ends successfully.
 * Fire-and-forget: errors are logged to IDEA via structured daemon events.
 * Always emits one masked `[Qwen][Title] session=... lane=... status=...
 * elapsedMs=... model=...` summary line when done.
 *
 * @param {string} userMessage - The user's first message text (already extracted)
 * @param {string} sessionId - Session ID
 * @param {string|null} [cwd] - Working directory for project settings / SDK
 * @param {string|null} [model] - Current session's effective model
 * @param {object} [options] - Optional overrides ({ homeDir, fetchFn, askFn, configuredTitleModel })
 */
export async function generateSessionTitle(userMessage, sessionId, cwd, model, options = {}) {
  const startedAt = Date.now();
  const meta = { lane: 'none', model: initialSummaryModel(model) };
  let status = 'failed';
  try {
    if (!userMessage || !userMessage.trim() || !sessionId) {
      logTitleEvent('info', 'Skipping title generation: missing userMessage or sessionId');
      // Treat invalid input as "do not retry" — return true so callers don't
      // un-flag titleGenerationAttempted and re-trigger on the next turn.
      status = 'skipped';
      return true;
    }

    if (!isValidSessionId(sessionId)) {
      logTitleEvent('warn', 'Skipping title generation: invalid sessionId rejected');
      status = 'skipped';
      return true;
    }

    if (!(await isTitleGenerationEnabled())) {
      logTitleEvent('info', 'Skipping title generation: disabled in user settings');
      status = 'skipped';
      return true;
    }

    // Defensive: skip if the session already has an AI title (prevents overwrite).
    // The caller guards (!resumeSessionId / !requestedSessionId) normally prevent
    // duplicate calls, but this check protects against edge cases where the guard
    // fails or the session already has a title from another source.
    try {
      const titleStore = sessionTitleTestHooks.titleStore || sessionTitles;
      if (titleStore.getAiTitle(sessionId)) {
        logTitleEvent('info', 'Skipping title generation: session already has an AI title');
        status = 'skipped';
        return true;
      }
    } catch (e) {
      logTitleEvent('warn', 'Failed to check existing AI title, proceeding: ' + e.message);
    }

    // Strip `@path` references and system-wrapper tags before truncating so
    // the title model sees the user's natural-language intent only.
    const cleanedMessage = sanitizePromptForTitle(userMessage);
    if (!cleanedMessage) {
      logTitleEvent('info', 'Skipping title generation: prompt is empty after sanitization');
      status = 'skipped';
      return true;
    }

    // Iterate by Unicode code point so we never split a surrogate pair
    // (e.g. CJK extension characters or emoji) when truncating.
    let input = cleanedMessage;
    if (cleanedMessage.length > MAX_CONVERSATION_TEXT) {
      const codePoints = Array.from(cleanedMessage);
      if (codePoints.length > MAX_CONVERSATION_TEXT) {
        input = codePoints.slice(-MAX_CONVERSATION_TEXT).join('');
      }
    }

    const titleOptions = {};
    if (options && typeof options === 'object') {
      if (typeof options.homeDir === 'string' && options.homeDir.trim()) {
        titleOptions.homeDir = options.homeDir;
      }
      if (typeof options.fetchFn === 'function') titleOptions.fetchFn = options.fetchFn;
      if (typeof options.askFn === 'function') titleOptions.askFn = options.askFn;
      if (Object.prototype.hasOwnProperty.call(options, 'configuredTitleModel')) {
        titleOptions.configuredTitleModel = options.configuredTitleModel;
      }
    }

    const title = await generateTitleWithLane(input, { cwd, model, ...titleOptions }, meta);
    if (title) {
      // A manually renamed session (plugin edit) must keep its title on the
      // CLI side too; only auto-titled sessions are mirrored into the transcript.
      let hasManualTitle = false;
      try {
        const titleStore = sessionTitleTestHooks.titleStore || sessionTitles;
        if (typeof titleStore.getTitle === 'function') {
          hasManualTitle = Boolean(titleStore.getTitle(sessionId));
        }
      } catch {
        hasManualTitle = false;
      }
      // saveAiTitle returning false signals an FS error; don't retry — disk
      // problems are usually persistent and a retry storm helps no one.
      const saved = await saveAiTitle(sessionId, title, {
        cwd,
        homeDir: titleOptions.homeDir || sessionTitleTestHooks.homeDir,
        skipCliSync: hasManualTitle,
      });
      status = saved ? 'emitted' : 'failed';
      return true;
    }
    // generateTitleWithLane returns null for permanent skips (unparseable /
    // echo / empty response). Treat as "already attempted" so the caller does
    // not reset its guard and re-call on the next turn.
    logTitleEvent('info', 'Title generation returned no result for session ' + sessionId);
    status = 'empty';
    return true;
  } catch (e) {
    // Thrown errors come from the SDK / network layer and are typically
    // transient — return false so callers may reset their guard and retry.
    logTitleEvent('error', 'Title generation failed: ' + e.message);
    status = 'failed';
    return false;
  } finally {
    logTitleSummary({
      sessionId,
      lane: meta.lane,
      status,
      elapsedMs: Date.now() - startedAt,
      model: meta.model,
    });
  }
}

// --- Turn-completion trigger (fire-and-forget with per-session dedupe) ---

// Sessions whose title generation already completed (or permanently skipped).
const titleAttemptedSessions = new Set();
// Sessions with a title generation currently in flight.
const titleInFlightSessions = new Set();
// Last transient-failure timestamp per session — throttles retry storms when
// the model/network keeps failing: at most one retry per cooldown window.
const titleRetryAfter = new Map();
const TITLE_RETRY_COOLDOWN_MS = 60_000;

/**
 * Fire-and-forget session title generation with per-session dedupe/throttle.
 *
 * Call this on the first `session_init` frame (in parallel with the stream) or
 * when a session turn completes successfully. Guarantees:
 * - at most one in-flight title request per session (concurrent triggers for
 *   the same session are deduplicated);
 * - at most one completed generation per session (subsequent turns skip);
 * - on transient failure the session may retry, but not within the retry
 *   cooldown window.
 *
 * Never throws — failures are logged as structured daemon events.
 *
 * @param {string} userMessage - The user's first message text (already extracted)
 * @param {string} sessionId - Session ID
 * @param {string|null} [cwd] - Working directory
 * @param {string|null|Function} [model] - Current session's effective model;
 *   passing a function here is treated as the legacy 4th-arg `generateFn`.
 * @param {Function} [generateFn] - Injectable generator (tests); defaults to
 *   {@link generateSessionTitle}. Must resolve to a boolean
 *   (true = attempt consumed, false = transient failure, may retry).
 * @param {object} [options] - Optional pass-through config for the default
 *   generator (e.g. `{ homeDir }`). Never changes the 4th/5th-arg function
 *   injection signature.
 * @returns {Promise<boolean>} true when the attempt was consumed (or skipped),
 *   false on transient failure.
 */
export async function maybeGenerateSessionTitle(
  userMessage,
  sessionId,
  cwd,
  model = null,
  generateFn = generateSessionTitle,
  options = {}
) {
  if (typeof model === 'function') {
    // Legacy 4th-arg injection: maybeGenerateSessionTitle(msg, id, cwd, generateFn[, options])
    if (generateFn && typeof generateFn === 'object' && !Array.isArray(generateFn)) {
      options = generateFn;
    }
    generateFn = model;
    model = null;
  }
  if (!sessionId) {
    return true;
  }

  if (titleAttemptedSessions.has(sessionId) || titleInFlightSessions.has(sessionId)) {
    logTitleEvent('info', 'Skipping title generation: already attempted or in flight for session ' + sessionId);
    return true;
  }

  const retryAfter = titleRetryAfter.get(sessionId);
  if (retryAfter && Date.now() < retryAfter) {
    logTitleEvent('info', 'Skipping title generation: retry cooldown active for session ' + sessionId);
    return true;
  }

  titleInFlightSessions.add(sessionId);
  try {
    const completed = await generateFn(userMessage, sessionId, cwd, model, options);
    if (completed) {
      titleAttemptedSessions.add(sessionId);
      titleRetryAfter.delete(sessionId);
    } else {
      // Transient failure — allow a later turn to retry, but throttle it.
      titleRetryAfter.set(sessionId, Date.now() + TITLE_RETRY_COOLDOWN_MS);
    }
    return completed;
  } catch (e) {
    titleRetryAfter.set(sessionId, Date.now() + TITLE_RETRY_COOLDOWN_MS);
    logTitleEvent('error', 'Title generation attempt failed: ' + e.message);
    return false;
  } finally {
    titleInFlightSessions.delete(sessionId);
  }
}

/**
 * Read-only query used by the follow-up suggestion service to detect when a
 * title generation is running for the same session, so the fallback one-shot
 * call can stagger behind it instead of competing for a cold CLI process.
 *
 * @param {string} sessionId
 * @returns {boolean}
 */
export function isSessionTitleInFlight(sessionId) {
  return typeof sessionId === 'string' && sessionId.length > 0 && titleInFlightSessions.has(sessionId);
}

/**
 * Reset the per-session dedupe/throttle state. Exposed for tests.
 */
export function resetTitleTriggerStateForTests() {
  titleAttemptedSessions.clear();
  titleInFlightSessions.clear();
  titleRetryAfter.clear();
}
