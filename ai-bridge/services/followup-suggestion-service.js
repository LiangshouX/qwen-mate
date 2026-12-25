/**
 * Ghost-text followup suggestion engine.
 *
 * Qwen Code's non-interactive SDK `query()` mode never emits the
 * `followup_suggestion` event (only the interactive TUI and `qwen serve` daemon
 * SSE do). This service mirrors the official 09-event-schema payload and the
 * 7 quality filters on top of the one-shot ask channel:
 *
 *   1. settings gate: ~/.qwen/settings.json (and <cwd>/.qwen/settings.json)
 *      `ui.enableFollowupSuggestions` (default true) + `fastModel` (falling
 *      back to the current session model to share the prefix cache);
 *   2. zero-token explicit `Tip: type <cmd> to ...` / `提示：输入 <cmd> ...`
 *      extraction from the tail of the assistant's last message;
 *   3. otherwise a direct in-process `fetch` to the OpenAI-compatible
 *      `/chat/completions` endpoint when the target model resolves to a real
 *      HTTP(S) baseUrl + non-placeholder API key (8s ceiling, thinking off,
 *      pure-schema retry on 400/422);
 *   4. falling back to the grounded `askOneShot` call (thinking disabled, 15s
 *      ceiling) when the direct lane is unavailable or fails, staggered behind
 *      an in-flight session-title generation for the same session;
 *   5. every candidate runs through `validateFollowupSuggestion` and is
 *      silently dropped (`{ suggestion: null, filterReason }`) when rejected.
 *
 * `generateFollowupSuggestion` never throws — callers can fire-and-forget it
 * after a clean turn without risking the main conversation stream.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { askOneShot } from './ask-service.js';
import { isSessionTitleInFlight } from './session-title-service.js';
import jsonc from './settings-jsonc.cjs';
import { getRealHomeDir } from '../utils/path-utils.js';

export const FOLLOWUP_TIMEOUT_MS = 15000;
export const DIRECT_HTTP_TIMEOUT_MS = 8000;
export const TITLE_STAGGER_MAX_WAIT_MS = 2500;

// Single-word English suggestions are only allowed for common development
// commands; slash commands are always allowed separately.
const ALLOWED_SINGLE_WORDS = new Set(['yes', 'commit', 'push', 'test', 'build', 'lint']);

const CJK_RE = /[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/;

const EVALUATIVE_EN_RE =
  /\b(?:thanks|thank\s+you|looks?\s+good|sounds?\s+good|that\s+works|that\s+worked|that'?s\s+all|nice|great|perfect|makes?\s+sense|awesome|excellent|ok|okay|good\s+job|well\s+done|no\s+problem)\b/i;
const EVALUATIVE_ZH_RE =
  /(?:看起来不错|看起来很好|没问题|辛苦了|谢谢|感谢|多谢|不错|太棒|真棒|完美|可以了|很好)/;
const EVALUATIVE_ZH_STANDALONE_RE = /^(?:好的|好|行|嗯|哦|收到|可以的|好吧)[。！!.，,\s]*$/;

const AI_VOICE_EN_RE =
  /^(?:let\s+me|i'?ll|i\s+will|i'?ve|i'?m|i\s+can|i\s+would|i\s+think|i\s+notice|here'?s|here\s+is|here\s+are|that'?s|this\s+is|this\s+will|you\s+can|you\s+should|you\s+could|sure\b|of\s+course|certainly|as\s+an\s+ai|happy\s+to)\b/i;
const AI_VOICE_ZH_RE =
  /^(?:让我|我将|我来|我來|我来帮|好的[，,\s]*我|接下来我|下面我|以下我|这是|这里是|以下是|我会|我可以|讓我|我將|我來)/;

const META_EXACT_RE =
  /^(?:none|null|n\/?a|na|silence|nothing\s+found|done|no\s+suggestions?|nothing|skip|无|无建议|没有建议|无需操作|无须操作|无内容|暂无建议|跳过)[.!。！?\s]*$/i;
const META_PREFIX_RE =
  /^(?:nothing\s+to\s+suggest|no\s+suggestions?\b|nothing\s+found\b|stay(?:s|ing)?\s+silent\b|silence\s+is\b|无建议|没有建议|无需操作|无须操作|暂无建议)/i;

const PREFIX_LABEL_RE = /^(?:[A-Za-z][A-Za-z0-9_-]*\s*[:：]|(?:建议|下一步|后续建议|提示|回答|答案|推荐)\s*[:：])/;
const ERROR_PREFIX_RE =
  /^(?:api\s*error|error|exception|traceback|failed|failure|timeout|timed\s*out|request\s+timed\s+out|prompt\s+is\s+too\s+long|invalid\s+api\s+key|image\s+was\s+too\s+large|internal\s+server\s+error|bad\s+gateway|rate\s+limit|network\s+error)\b/i;
const CHINESE_ERROR_PREFIX_RE = /^(?:错误|报错|异常|失败|请求超时|网络错误|服务器错误|解析错误|未知错误)/;

const KNOWN_ABBREVIATIONS = new Set([
  'Mr', 'Mrs', 'Dr', 'Ms', 'Prof', 'Sr', 'Jr', 'St', 'vs', 'etc',
]);
const SENTENCE_BOUNDARY_RE = /[.!?。！？]\s+[A-Za-z\u4e00-\u9fff]/g;

// Test seam: lets unit tests observe the exact askOneShot arguments/model.
let askOneShotOverride = null;

export function __setAskOneShotForTests(fn) {
  askOneShotOverride = typeof fn === 'function' ? fn : null;
}

// Test seam: injects the fetch implementation used by the direct HTTP fast lane.
let directFetchOverride = null;

export function __setDirectFetchForTests(fn) {
  directFetchOverride = typeof fn === 'function' ? fn : null;
}

function pickString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value;
  }
  return '';
}

function resolvePromptId(params) {
  const explicit = pickString(params.promptId, params.turnId, params.messageId, params.requestId);
  return explicit || `followup-${Date.now().toString(36)}`;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

function readSettingsObject(filePath) {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    const raw = readFileSync(filePath, 'utf8');
    const parsed = jsonc.parseJsoncObject(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readEnabledFlag(settings) {
  const ui = settings && typeof settings.ui === 'object' ? settings.ui : null;
  if (ui && typeof ui.enableFollowupSuggestions === 'boolean') {
    return ui.enableFollowupSuggestions;
  }
  return undefined;
}

function readFastModel(settings) {
  if (!settings || typeof settings.fastModel !== 'string') return '';
  return settings.fastModel.trim();
}

/**
 * Resolve followup settings with workspace > user priority, matching Qwen
 * Code's settings merge order.
 *
 * @param {{ cwd?: string|null, homeDir?: string }} [options]
 * @returns {{ enabled: boolean, fastModel: string }}
 */
export function loadFollowupSettings({ cwd = null, homeDir = getRealHomeDir() } = {}) {
  const userFile = join(homeDir, '.qwen', 'settings.json');
  const projectFile = cwd ? join(cwd, '.qwen', 'settings.json') : null;
  const userSettings = readSettingsObject(userFile) || {};
  const projectSettings = readSettingsObject(projectFile) || {};

  let enabled = readEnabledFlag(projectSettings);
  if (enabled === undefined) enabled = readEnabledFlag(userSettings);
  if (enabled === undefined) enabled = true;

  const fastModel = readFastModel(projectSettings) || readFastModel(userSettings);
  return { enabled, fastModel };
}

// ---------------------------------------------------------------------------
// Direct OpenAI-compatible /chat/completions fast lane (in-process fetch)
// ---------------------------------------------------------------------------

const BUILTIN_PROTOCOLS = new Set([
  'openai',
  'openai-responses',
  'qwen-oauth',
  'anthropic',
  'gemini',
  'vertex-ai',
]);

// Protocols that cannot be called through an OpenAI-compatible /chat/completions request.
const NON_CHAT_COMPLETIONS_PROTOCOLS = new Set([
  'qwen-oauth',
  'anthropic',
  'gemini',
  'vertex-ai',
  'openai-responses',
]);

const MODEL_SELECTOR_PREFIXES = [
  'openai-responses',
  'openai',
  'anthropic',
  'gemini',
  'vertex-ai',
  'qwen-oauth',
];

// Same "no explicit model" sentinels ask-service.js treats as unset.
const MODEL_SENTINELS = new Set([
  'auto',
  'default',
  '__config_default__',
  'config-default',
  'config_default',
  '(default)',
  'qwen-default',
]);

function isPlainRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function firstNonEmptyString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/**
 * Reject empty values, settings-template placeholders (`${VAR}`, `$VAR`) and
 * common literal placeholders so the direct lane never sends a fake key.
 *
 * @param {unknown} raw
 * @returns {boolean}
 */
function isPlaceholderApiKey(raw) {
  const value = trimString(raw);
  if (!value) return true;
  if (/^\$\{[^}]+\}$/.test(value) || /^\$[A-Za-z_][A-Za-z0-9_]*/.test(value)) return true;
  if (/^<[^>]*>$/.test(value)) return true;
  if (/^(?:sk-)?\.{3,}$/i.test(value)) return true;
  if (/^[*xX._-]+$/.test(value)) return true;
  if (/^sk-xxx+/i.test(value)) return true;
  if (/(?:your|my)[-_ ]?(?:api[-_ ]?key|key|token|secret)/i.test(value)) return true;
  if (/^(?:placeholder|changeme|change[-_ ]?me|none|null|undefined|todo)$/i.test(value)) return true;
  return false;
}

function readEnvObject(settings) {
  return settings && isPlainRecord(settings.env) ? settings.env : {};
}

/**
 * Resolve one environment-style value with the documented priority:
 * project `.qwen/settings.json` env > user `~/.qwen/settings.json` env > process.env.
 * Placeholder values are skipped (never treated as real credentials).
 */
function resolveEnvValue(name, projectSettings, userSettings) {
  const key = trimString(name);
  if (!key) return '';
  for (const settings of [projectSettings, userSettings]) {
    const env = readEnvObject(settings);
    const raw = env[key];
    if (typeof raw === 'string' && !isPlaceholderApiKey(raw)) {
      return raw.trim();
    }
  }
  const fromProcess = process.env ? process.env[key] : undefined;
  if (typeof fromProcess === 'string' && !isPlaceholderApiKey(fromProcess)) {
    return fromProcess.trim();
  }
  return '';
}

function resolveHttpBaseUrl(raw) {
  const value = trimString(raw);
  if (!value || !/^https?:\/\//i.test(value)) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (parsed.username || parsed.password) return '';
    return value;
  } catch {
    return '';
  }
}

/**
 * Parse a model selector as stored in `fastModel` / `model.name` / the session
 * model. Settings may encode auxiliary selectors as `authType:model\0endpoint`.
 *
 * @param {unknown} raw
 * @returns {{ authType: string, modelId: string, endpoint: string }}
 */
function parseModelSelector(raw) {
  const value = typeof raw === 'string' ? raw : '';
  const separator = value.indexOf('\0');
  const head = (separator >= 0 ? value.slice(0, separator) : value).trim();
  const endpoint = separator >= 0 ? value.slice(separator + 1).trim() : '';
  let authType = '';
  let modelId = head;
  const colon = head.indexOf(':');
  if (colon > 0) {
    const prefix = head.slice(0, colon).toLowerCase();
    if (MODEL_SELECTOR_PREFIXES.includes(prefix)) {
      authType = prefix;
      modelId = head.slice(colon + 1).trim();
    }
  }
  if (MODEL_SENTINELS.has(modelId.toLowerCase())) {
    modelId = '';
  }
  return { authType, modelId, endpoint };
}

function resolveEntryProtocol(bucketId, entry, providerProtocol) {
  const mapped =
    providerProtocol && typeof providerProtocol[bucketId] === 'string'
      ? providerProtocol[bucketId].trim().toLowerCase()
      : '';
  const baseProtocol = mapped || String(bucketId || '').toLowerCase();
  const wireApi = entry && typeof entry.wireApi === 'string' ? entry.wireApi : undefined;
  if (wireApi === 'responses') return 'openai-responses';
  if (wireApi === 'chat-completions') {
    if (
      baseProtocol === 'openai' ||
      baseProtocol === 'openai-responses' ||
      !BUILTIN_PROTOCOLS.has(baseProtocol)
    ) {
      return 'openai';
    }
  }
  return baseProtocol;
}

/** OpenAI-compatible chat-completions: `openai` or a custom bucket not excluded. */
function isChatCompletionsProtocol(protocol) {
  if (!protocol) return false;
  if (NON_CHAT_COMPLETIONS_PROTOCOLS.has(protocol)) return false;
  return protocol === 'openai' || !BUILTIN_PROTOCOLS.has(protocol);
}

function collectProviderCandidates(projectSettings, userSettings, providerProtocol) {
  const candidates = [];
  const sources = [
    { settings: projectSettings, sourceRank: 0 },
    { settings: userSettings, sourceRank: 1 },
  ];
  for (const { settings, sourceRank } of sources) {
    const buckets =
      settings && isPlainRecord(settings.modelProviders) ? settings.modelProviders : null;
    if (!buckets) continue;
    for (const [bucketId, entries] of Object.entries(buckets)) {
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (!isPlainRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim()) continue;
        candidates.push({
          bucketId,
          entry,
          sourceRank,
          protocol: resolveEntryProtocol(bucketId, entry, providerProtocol),
        });
      }
    }
  }
  return candidates;
}

function readSelectedType(projectSettings, userSettings) {
  return firstNonEmptyString(
    projectSettings?.security?.auth?.selectedType,
    userSettings?.security?.auth?.selectedType
  );
}

function readModelSelection(projectSettings, userSettings) {
  const projectModel = projectSettings && isPlainRecord(projectSettings.model) ? projectSettings.model : {};
  const userModel = userSettings && isPlainRecord(userSettings.model) ? userSettings.model : {};
  return {
    name: firstNonEmptyString(projectModel.name, projectModel.id, userModel.name, userModel.id),
    baseUrl: firstNonEmptyString(projectModel.baseUrl, userModel.baseUrl),
  };
}

function defaultEnvKeysForBaseUrl(baseUrl) {
  const lower = String(baseUrl || '').toLowerCase();
  if (/dashscope|aliyuncs\.com|aliyun\.com/.test(lower)) return ['DASHSCOPE_API_KEY', 'OPENAI_API_KEY'];
  return ['OPENAI_API_KEY'];
}

/**
 * Resolve the direct HTTP target from `<cwd>/.qwen/settings.json` and
 * `~/.qwen/settings.json`. Returns `null` when the target model is not an
 * OpenAI-compatible chat-completions route or lacks a valid baseUrl/apiKey.
 * The returned object contains the API key — never log it.
 *
 * @param {{ cwd?: string|null, homeDir?: string, model?: string|null }} [options]
 * @returns {{ baseUrl: string, apiKey: string, model: string, envKey: string, protocol: string }|null}
 */
function resolveDirectChatConfig({ cwd = null, homeDir = getRealHomeDir(), model = null } = {}) {
  try {
    const userFile = join(homeDir, '.qwen', 'settings.json');
    const projectFile = cwd ? join(cwd, '.qwen', 'settings.json') : null;
    const userSettings = readSettingsObject(userFile) || {};
    const projectSettings = readSettingsObject(projectFile) || {};

    const fastModel = readFastModel(projectSettings) || readFastModel(userSettings);
    const modelSelection = readModelSelection(projectSettings, userSettings);
    const selectedType = readSelectedType(projectSettings, userSettings);
    const rawSelector = fastModel || trimString(model) || modelSelection.name;
    if (!rawSelector) return null;
    const selector = parseModelSelector(rawSelector);
    const targetModelId = selector.modelId;
    if (!targetModelId) return null;
    if (selector.authType && NON_CHAT_COMPLETIONS_PROTOCOLS.has(selector.authType)) {
      return null;
    }

    const providerProtocol = {
      ...(userSettings && isPlainRecord(userSettings.providerProtocol) ? userSettings.providerProtocol : {}),
      ...(projectSettings && isPlainRecord(projectSettings.providerProtocol) ? projectSettings.providerProtocol : {}),
    };
    const candidates = collectProviderCandidates(projectSettings, userSettings, providerProtocol);

    let best = null;
    let bestScore = -Infinity;
    for (const candidate of candidates) {
      if (candidate.entry.id.trim() !== targetModelId) continue;
      let score = 0;
      const bucket = String(candidate.bucketId);
      const bucketLower = bucket.toLowerCase();
      if (selector.authType) {
        if (bucketLower === selector.authType) score += 100;
        else if (candidate.protocol === selector.authType) score += 80;
      }
      if (selector.endpoint && trimString(candidate.entry.baseUrl) === selector.endpoint) score += 50;
      if (
        modelSelection.name === candidate.entry.id &&
        modelSelection.baseUrl &&
        trimString(candidate.entry.baseUrl) === modelSelection.baseUrl
      ) {
        score += 30;
      }
      if (!selector.authType && selectedType) {
        const selectedLower = selectedType.toLowerCase();
        if (bucketLower === selectedLower) score += 40;
        else if (candidate.protocol === selectedLower) score += 20;
      }
      if (bucketLower === 'openai') score += 10;
      score -= candidate.sourceRank;
      if (score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    }

    if (best) {
      if (!isChatCompletionsProtocol(best.protocol)) return null;
      const entry = best.entry;
      const baseUrlCandidates = [entry.baseUrl, selector.endpoint];
      if (!modelSelection.name || modelSelection.name === entry.id) {
        baseUrlCandidates.push(modelSelection.baseUrl);
      }
      baseUrlCandidates.push(resolveEnvValue('OPENAI_BASE_URL', projectSettings, userSettings));
      let baseUrl = '';
      for (const raw of baseUrlCandidates) {
        baseUrl = resolveHttpBaseUrl(raw);
        if (baseUrl) break;
      }
      if (!baseUrl) return null;

      const envKeyName = trimString(entry.envKey);
      const envKeyNames =
        envKeyName && envKeyName.length > 0
          ? [envKeyName]
          : defaultEnvKeysForBaseUrl(baseUrl);
      for (const keyName of envKeyNames) {
        const apiKey = resolveEnvValue(keyName, projectSettings, userSettings);
        if (apiKey) {
          return {
            baseUrl,
            apiKey,
            model: targetModelId,
            envKey: keyName,
            protocol: best.protocol,
          };
        }
      }
      return null;
    }

    // No modelProviders entry matched: environment-only OpenAI-compatible route.
    const protocolHint = (selector.authType || selectedType || '').toLowerCase();
    if (protocolHint && NON_CHAT_COMPLETIONS_PROTOCOLS.has(protocolHint)) return null;
    if (protocolHint && BUILTIN_PROTOCOLS.has(protocolHint) && protocolHint !== 'openai') return null;
    const baseUrlCandidates = [selector.endpoint];
    if (!modelSelection.name || modelSelection.name === targetModelId) {
      baseUrlCandidates.push(modelSelection.baseUrl);
    }
    baseUrlCandidates.push(resolveEnvValue('OPENAI_BASE_URL', projectSettings, userSettings));
    let baseUrl = '';
    for (const raw of baseUrlCandidates) {
      baseUrl = resolveHttpBaseUrl(raw);
      if (baseUrl) break;
    }
    if (!baseUrl) return null;
    for (const keyName of defaultEnvKeysForBaseUrl(baseUrl)) {
      const apiKey = resolveEnvValue(keyName, projectSettings, userSettings);
      if (apiKey) {
        return { baseUrl, apiKey, model: targetModelId, envKey: keyName, protocol: 'openai' };
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Protocol-level thinking-off fields for known OpenAI-compatible endpoints.
 * DashScope/Aliyun uses top-level `enable_thinking`; MiMo/DeepSeek/GLM use
 * `thinking: { type: 'disabled' }`.
 */
function resolveThinkingOffFields(baseUrl, modelId) {
  const url = String(baseUrl || '').toLowerCase();
  const model = String(modelId || '').toLowerCase();
  if (/dashscope|aliyuncs\.com|aliyun\.com/.test(url)) {
    return { enable_thinking: false };
  }
  if (
    /deepseek\.com|xiaomimimo\.com|bigmodel\.cn|(?:^|\.)z\.ai/.test(url) ||
    /^(?:deepseek|glm|mimo)/.test(model)
  ) {
    return { thinking: { type: 'disabled' } };
  }
  return {};
}

async function requestDirectChatCompletion(config, predictionPrompt, fetchFn) {
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const thinkingOffFields = resolveThinkingOffFields(config.baseUrl, config.model);
  const baseBody = {
    model: config.model,
    messages: [
      { role: 'system', content: FOLLOWUP_SYSTEM_PROMPT },
      { role: 'user', content: predictionPrompt },
    ],
    max_tokens: 64,
    temperature: 0.2,
    stream: false,
  };

  const post = async (extraFields) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DIRECT_HTTP_TIMEOUT_MS);
    try {
      return await fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({ ...baseBody, ...extraFields }),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal && controller.signal.aborted) {
        throw new Error('direct followup request timed out');
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };

  let response = await post(thinkingOffFields);
  if (
    response &&
    (response.status === 400 || response.status === 422) &&
    Object.keys(thinkingOffFields).length > 0
  ) {
    try {
      if (response.body && typeof response.body.cancel === 'function') {
        await response.body.cancel();
      }
    } catch {
      // Ignore body-cancel failures; the retry below is what matters.
    }
    response = await post({});
  }
  const ok =
    response && typeof response.ok === 'boolean'
      ? response.ok
      : Boolean(response && response.status >= 200 && response.status < 300);
  if (!ok) {
    const status = response && typeof response.status === 'number' ? response.status : 'unknown';
    throw new Error(`direct followup HTTP status ${status}`);
  }
  const data = await response.json();
  // Only the assistant's final content matters; reasoning_content is ignored.
  const content = data?.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content : '';
}

async function waitForTitleStagger(sessionId) {
  if (!sessionId || typeof isSessionTitleInFlight !== 'function' || !isSessionTitleInFlight(sessionId)) {
    return 0;
  }
  const startedAt = Date.now();
  const deadline = startedAt + TITLE_STAGGER_MAX_WAIT_MS;
  while (isSessionTitleInFlight(sessionId)) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(25, remaining)));
  }
  return Date.now() - startedAt;
}

// ---------------------------------------------------------------------------
// Zero-token explicit tip extraction
// ---------------------------------------------------------------------------

function cleanTipCandidate(raw) {
  let text = String(raw ?? '').trim();
  const pairs = [
    ['`', '`'],
    ['"', '"'],
    ["'", "'"],
    ['“', '”'],
    ['「', '」'],
    ['『', '』'],
  ];
  let changed = true;
  let guard = 0;
  while (changed && guard < 6) {
    changed = false;
    guard += 1;
    for (const [open, close] of pairs) {
      if (text.length >= open.length + close.length && text.startsWith(open) && text.endsWith(close)) {
        const inner = text.slice(open.length, text.length - close.length).trim();
        if (inner) {
          text = inner;
          changed = true;
          break;
        }
      }
    }
  }
  // Drop trailing sentence punctuation that belongs to the tip sentence, not
  // the command itself (keep ASCII '.' because commands/versions may use it).
  text = text.replace(/[。；；，,]+$/g, '').trim();
  return text;
}

/**
 * Extract an explicit next-step tip from the tail of the assistant's last
 * message. Supports `Tip: type <cmd> to ...` and `提示：输入 <cmd> ...`
 * (with optional backticks/quotes around the command).
 *
 * @param {string} lastAssistantText
 * @returns {string|null}
 */
export function extractTipSuggestion(lastAssistantText) {
  if (typeof lastAssistantText !== 'string' || !lastAssistantText.trim()) return null;
  const normalized = lastAssistantText.replace(/\r\n?/g, '\n');
  const tail = normalized.length > 1600 ? normalized.slice(-1600) : normalized;

  const patterns = [
    /(?:^|\n)[ \t]*(?:»\s*)?Tip\s*[:：]\s*type\s+`([^`\n]+)`\s+to\b[^\n]*/gi,
    /(?:^|\n)[ \t]*(?:»\s*)?Tip\s*[:：]\s*type\s+"([^"\n]+)"\s+to\b[^\n]*/gi,
    /(?:^|\n)[ \t]*(?:»\s*)?Tip\s*[:：]\s*type\s+([^\n]+?)\s+to\b[^\n]*/gi,
    /(?:^|\n)[ \t]*(?:»\s*)?Tip\s*[:：]\s*(?:run|use|try)\s+`([^`\n]+)`[^\n]*/gi,
    /(?:^|\n)[ \t]*(?:»\s*)?Tip\s*[:：]\s*(?:run|use|try)\s+"([^"\n]+)"[^\n]*/gi,
    /(?:^|\n)[ \t]*(?:»\s*)?Tip\s*[:：]\s*(?:run|use|try)\s+(\/[A-Za-z0-9_-]+)[^\n]*/gi,
    /(?:^|\n)[ \t]*提示\s*[:：]\s*输入\s*`([^`\n]+)`[^\n]*/g,
    /(?:^|\n)[ \t]*提示\s*[:：]\s*输入\s*"([^"\n]+)"[^\n]*/g,
    /(?:^|\n)[ \t]*提示\s*[:：]\s*输入\s*([^\n`"]+?)(?=\s*(?:以|来|可|将|会|进行|发布|提交|运行|查看|执行|完成|继续|触发|打开|修复|验证|同步|创建|生成)|\s*[，。；！？]|$)/g,
  ];

  let best = null;
  let bestIndex = -1;
  for (const re of patterns) {
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(tail)) !== null) {
      if (match[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      const captured = cleanTipCandidate(match[1]);
      if (captured && match.index >= bestIndex) {
        best = captured;
        bestIndex = match.index;
      }
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Official 7-filter quality gate
// ---------------------------------------------------------------------------

function stripWrappingQuotes(text) {
  let value = String(text ?? '').trim();
  const pairs = [
    ['"', '"'],
    ["'", "'"],
    ['“', '”'],
    ['‘', '’'],
    ['「', '」'],
    ['『', '』'],
  ];
  let changed = true;
  let guard = 0;
  while (changed && guard < 8) {
    changed = false;
    guard += 1;
    for (const [open, close] of pairs) {
      if (
        value.length >= open.length + close.length &&
        value.startsWith(open) &&
        value.endsWith(close)
      ) {
        const inner = value.slice(open.length, value.length - close.length).trim();
        if (inner) {
          value = inner;
          changed = true;
          break;
        }
      }
    }
  }
  return value.trim();
}

function hasSentenceBoundary(suggestion) {
  SENTENCE_BOUNDARY_RE.lastIndex = 0;
  for (const match of suggestion.matchAll(SENTENCE_BOUNDARY_RE)) {
    const index = match.index ?? 0;
    const before = suggestion.slice(0, index);
    const wordMatch = before.match(/(\w+)$/);
    const word = wordMatch ? wordMatch[1] : '';
    if (!word) return true;
    if (KNOWN_ABBREVIATIONS.has(word)) continue;
    if ((word === 'g' && /e\.g$/i.test(before)) || (word === 'e' && /i\.e$/i.test(before))) {
      continue;
    }
    return true;
  }
  return false;
}

function normalizeForRepeat(text) {
  return String(text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Run every Qwen Code quality filter against a candidate followup suggestion.
 *
 * @param {unknown} raw - Raw candidate text (untrusted model/tip output)
 * @param {string} [lastUserPrompt] - Previous user input (repeat guard)
 * @returns {{ suggestion: string|null, filterReason: string|null }}
 */
export function validateFollowupSuggestion(raw, lastUserPrompt = '') {
  if (typeof raw !== 'string') {
    return { suggestion: null, filterReason: 'empty' };
  }
  let text = raw.replace(/\r\n?/g, '\n').trim();
  text = stripWrappingQuotes(text);
  if (!text) {
    return { suggestion: null, filterReason: 'empty' };
  }

  // Filter 5: meta-commentary / empty placeholders.
  if (/^\(.*\)$|^\[.*\]$/.test(text)) {
    return { suggestion: null, filterReason: 'meta_wrapped' };
  }
  if (META_EXACT_RE.test(text) || META_PREFIX_RE.test(text)) {
    return { suggestion: null, filterReason: 'meta_text' };
  }

  // Filter 6: error messages and prefixed labels.
  if (PREFIX_LABEL_RE.test(text)) {
    return { suggestion: null, filterReason: 'prefixed_label' };
  }
  if (ERROR_PREFIX_RE.test(text) || CHINESE_ERROR_PREFIX_RE.test(text)) {
    return { suggestion: null, filterReason: 'error_message' };
  }

  // Filter 3: AI self-voice.
  if (AI_VOICE_EN_RE.test(text) || AI_VOICE_ZH_RE.test(text)) {
    return { suggestion: null, filterReason: 'ai_voice' };
  }

  // Filter 2: evaluative / polite chatter.
  if (
    EVALUATIVE_EN_RE.test(text) ||
    EVALUATIVE_ZH_RE.test(text) ||
    EVALUATIVE_ZH_STANDALONE_RE.test(text)
  ) {
    return { suggestion: null, filterReason: 'evaluative' };
  }

  // Filter 4: multi-line, Markdown or multiple sentences.
  if (/[\r\n]/.test(text)) {
    return { suggestion: null, filterReason: 'has_formatting' };
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f]/.test(text)) {
    return { suggestion: null, filterReason: 'control_chars' };
  }
  if (
    text.includes('```') ||
    text.includes('**') ||
    text.includes('`') ||
    /^(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+)/.test(text) ||
    /\[[^\]\n]+\]\([^)\n]+\)/.test(text)
  ) {
    return { suggestion: null, filterReason: 'has_formatting' };
  }
  const sentenceMarks = text.match(/[。！？!?]/g) || [];
  if (
    sentenceMarks.length > 1 ||
    /[。！？!?]{2,}|\.{2,}/.test(text) ||
    (sentenceMarks.length === 1 && !/[。！？!?]['"”’」』)）]*$/.test(text)) ||
    hasSentenceBoundary(text)
  ) {
    return { suggestion: null, filterReason: 'multiple_sentences' };
  }

  // Filter 1: length / word-count bounds.
  const charCount = Array.from(text).length;
  if (charCount > 100) {
    return { suggestion: null, filterReason: 'too_long' };
  }
  const hasCJK = CJK_RE.test(text);
  if (hasCJK) {
    if (charCount < 2) return { suggestion: null, filterReason: 'too_few_words' };
    if (charCount > 50) return { suggestion: null, filterReason: 'too_many_words' };
  } else {
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words.length < 2) {
      if (!text.startsWith('/') && !ALLOWED_SINGLE_WORDS.has(text.toLowerCase())) {
        return { suggestion: null, filterReason: 'too_few_words' };
      }
    }
    if (words.length > 12) {
      return { suggestion: null, filterReason: 'too_many_words' };
    }
  }

  // Filter 7: exact repetition of the last user prompt.
  const previous = normalizeForRepeat(lastUserPrompt);
  if (previous && normalizeForRepeat(text) === previous) {
    return { suggestion: null, filterReason: 'repeats_last_prompt' };
  }

  const cleaned = text.replace(/[ \t]+/g, ' ').trim();
  return { suggestion: cleaned || null, filterReason: cleaned ? null : 'empty' };
}

// ---------------------------------------------------------------------------
// Completed-turn context cache (bounded LRU) + immediate 0-token tip path
// ---------------------------------------------------------------------------

// Keeps the last completed turn per session so the standalone
// `qwen.generate_followup_suggestion` command (which Java fires after the main
// stream has ended and the bridge request id is gone) can still predict from
// real context. Capped so a long-lived daemon never grows unboundedly.
const COMPLETED_TURN_CONTEXT_LIMIT = 32;
const completedTurnContexts = new Map();
let completedTurnSeq = 0;

function touchCompletedTurnContext(sessionId) {
  if (typeof sessionId !== 'string' || !sessionId) return null;
  const entry = completedTurnContexts.get(sessionId);
  if (!entry) return null;
  completedTurnContexts.delete(sessionId);
  completedTurnContexts.set(sessionId, entry);
  return entry;
}

/**
 * Record the completed turn's context for later standalone suggestion calls.
 * Bounded LRU: evicts the least-recently-used session past 32 entries.
 *
 * @param {object} [params]
 * @returns {object|null}
 */
export function recordCompletedTurnContext(params = {}) {
  const sessionId = typeof params.sessionId === 'string' ? params.sessionId : '';
  if (!sessionId) return null;
  const model = typeof params.model === 'string' && params.model.trim() ? params.model : null;
  const cwd = typeof params.cwd === 'string' && params.cwd.trim() ? params.cwd : null;
  const permissionMode =
    typeof params.permissionMode === 'string' && params.permissionMode.trim()
      ? params.permissionMode
      : null;
  const entry = {
    sessionId,
    promptId: resolvePromptId(params),
    lastUserPrompt: pickString(params.lastUserPrompt, params.userPrompt, params.prompt),
    lastAssistantText: pickString(
      params.lastAssistantText,
      params.assistantText,
      params.responseText
    ),
    model,
    cwd,
    permissionMode,
    turnSeq: ++completedTurnSeq,
    tipDeliveredInStream: params.tipDeliveredInStream === true,
  };
  completedTurnContexts.delete(sessionId);
  completedTurnContexts.set(sessionId, entry);
  while (completedTurnContexts.size > COMPLETED_TURN_CONTEXT_LIMIT) {
    const oldestKey = completedTurnContexts.keys().next().value;
    completedTurnContexts.delete(oldestKey);
  }
  return { ...entry };
}

/**
 * Read the most recent completed-turn context for a session (refreshes LRU).
 *
 * @param {string} sessionId
 * @returns {object|null}
 */
export function getCompletedTurnContext(sessionId) {
  const entry = touchCompletedTurnContext(sessionId);
  return entry ? { ...entry } : null;
}

export function clearCompletedTurnContextForTests() {
  completedTurnContexts.clear();
  completedTurnSeq = 0;
}

/**
 * Synchronous, 0ms / 0-token explicit `Tip:` extractor for the in-stream turn
 * tail. Runs while daemon.js still has an activeRequestId, so a valid explicit
 * tip can be emitted before `[MESSAGE_END]`. Never calls askOneShot.
 *
 * @param {object} [params]
 * @returns {{ sessionId: string, suggestion: string, promptId: string }|null}
 */
export function tryExtractImmediateFollowupTip(params = {}) {
  try {
    const sessionId = typeof params.sessionId === 'string' ? params.sessionId : '';
    const cached = sessionId ? completedTurnContexts.get(sessionId) : null;

    const cwd =
      (typeof params.cwd === 'string' && params.cwd.trim() ? params.cwd : null) ||
      (cached && cached.cwd) ||
      null;
    const homeDir = params.homeDir || getRealHomeDir();
    const settings = loadFollowupSettings({ cwd, homeDir });
    if (settings.enabled === false) return null;

    if (resolveTurnGate(params) !== null) return null;

    const lastUserPrompt = pickString(
      params.lastUserPrompt,
      params.userPrompt,
      params.prompt,
      cached && cached.lastUserPrompt
    );
    const lastAssistantText = pickString(
      params.lastAssistantText,
      params.assistantText,
      params.responseText,
      cached && cached.lastAssistantText
    );

    const tip = extractTipSuggestion(lastAssistantText);
    if (!tip) return null;
    const validated = validateFollowupSuggestion(tip, lastUserPrompt);
    if (!validated.suggestion) return null;

    const promptId =
      pickString(params.promptId, params.turnId, params.messageId, params.requestId) ||
      (cached && cached.promptId) ||
      resolvePromptId(params);

    if (sessionId) {
      const entry = completedTurnContexts.get(sessionId);
      if (entry) {
        entry.tipDeliveredInStream = true;
      }
    }

    return { sessionId, suggestion: validated.suggestion, promptId };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// LLM fallback prediction
// ---------------------------------------------------------------------------

const FOLLOWUP_SYSTEM_PROMPT = `[SUGGESTION MODE: Predict what the user will naturally type next.]

Read the recent user message and the tail of the assistant's last response. Predict ONE short next message the user would type, in the user's language and style.

PRIORITY: If the assistant's last message ends with an explicit tip like "Tip: type X to ..." or "提示：输入 X ...", use X exactly.

Rules:
- Reply with ONLY the suggestion text, no quotes, no explanation, no markdown.
- 2-12 words for English; 2-50 characters for Chinese/Japanese/Korean.
- Write from the USER's voice (an instruction to the assistant, e.g. "run the tests"), never the assistant's voice.
- Never reply with praise/small talk ("looks good", "thanks", "好的", "谢谢").
- Never use multiple sentences or newlines.
- Reply exactly "none" when the next step is not obvious.`;

function clip(text, maxChars) {
  if (typeof text !== 'string') return '';
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return trimmed.slice(-maxChars);
}

function buildPredictionPrompt({ lastUserPrompt, lastAssistantText, contextSummary }) {
  const sections = [];
  if (contextSummary.trim()) {
    sections.push(`Conversation summary:\n${clip(contextSummary, 900)}`);
  }
  if (lastUserPrompt.trim()) {
    sections.push(`User's last message:\n${clip(lastUserPrompt, 600)}`);
  }
  if (lastAssistantText.trim()) {
    sections.push(`Assistant's last response (tail):\n${clip(lastAssistantText, 1200)}`);
  }
  sections.push(
    'Predict the single message the user is most likely to type next. Reply with ONLY that message (or "none").'
  );
  return sections.join('\n\n');
}

function stripThinkBlocks(text) {
  return String(text)
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '');
}

function parseSuggestionResponse(text) {
  if (typeof text !== 'string') return '';
  // Reasoning models may prepend a <think>…</think> block (or leave it unclosed).
  let raw = stripThinkBlocks(text).trim();
  if (!raw) return '';

  const fence = raw.match(/```(?:json|[A-Za-z0-9_-]*)?\s*([\s\S]*?)```/);
  if (fence) raw = fence[1].trim();

  const extractJsonValue = (value) => {
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object') {
      for (const key of ['suggestion', 'text', 'title']) {
        if (typeof value[key] === 'string') return value[key];
      }
    }
    return '';
  };

  try {
    const parsed = JSON.parse(raw);
    const value = extractJsonValue(parsed);
    if (value) return stripWrappingQuotes(value);
  } catch {
    // Not JSON — fall through.
  }

  const embedded = raw.match(/\{[^{}]*"(?:suggestion|text|title)"\s*:\s*"(?:\\.|[^"\\])*"[^{}]*\}/);
  if (embedded) {
    try {
      const value = extractJsonValue(JSON.parse(embedded[0]));
      if (value) return stripWrappingQuotes(value);
    } catch {
      // ignore malformed embedded JSON
    }
  }

  const line = raw.split('\n').map((part) => part.trim()).find(Boolean) || '';
  return stripWrappingQuotes(cleanTipCandidate(line));
}

function resolveTurnGate(params) {
  if (params.permissionMode === 'plan') return 'plan_mode';
  if (params.aborted === true || params.cancelled === true || params.canceled === true) {
    return 'aborted';
  }
  if (params.failed === true || params.error) return 'turn_failed';
  if (params.success === false) return 'turn_failed';
  const outcome = params.outcome || params.turnOutcome;
  if (outcome && typeof outcome === 'object') {
    if (outcome.aborted === true || outcome.cancelled === true || outcome.canceled === true) {
      return 'aborted';
    }
    if (outcome.success === false || outcome.error) return 'turn_failed';
  }
  return null;
}

/**
 * Generate a followup suggestion for a cleanly completed turn.
 *
 * Gating (0 LLM calls): `ui.enableFollowupSuggestions === false`, plan mode,
 * failed turn, or aborted/cancelled turn. A valid explicit tip in the last
 * assistant text returns in 0 tokens. Otherwise the direct OpenAI-compatible
 * `/chat/completions` fast lane is tried first (in-process fetch, 8s ceiling);
 * when unavailable or failed it falls back to `askOneShot` (thinking disabled,
 * 15s ceiling), staggered up to 2.5s behind an in-flight title generation for
 * the same session. Never throws.
 *
 * @param {object} [params]
 * @param {string} [params.sessionId]
 * @param {string} [params.promptId]
 * @param {string} [params.lastUserPrompt]
 * @param {string} [params.lastAssistantText]
 * @param {string} [params.contextSummary]
 * @param {string|null} [params.model] - current session model (fallback)
 * @param {string|null} [params.cwd]
 * @param {string} [params.permissionMode]
 * @param {string} [params.homeDir] - overrides real home (tests)
 * @param {Function} [params.askFn] - overrides askOneShot (tests)
 * @param {Function} [params.fetchFn] - overrides fetch for the direct lane (tests)
 * @returns {Promise<{ sessionId: string, suggestion: string|null, promptId: string, filterReason: string|null, source: string, latencyMs: number }>}
 */
export async function generateFollowupSuggestion(params = {}) {
  const startedAt = Date.now();
  const incoming = params && typeof params === 'object' ? params : {};
  const sessionId = typeof incoming.sessionId === 'string' ? incoming.sessionId : '';
  const cached = sessionId ? getCompletedTurnContext(sessionId) : null;
  const explicitLastUserPrompt = pickString(
    incoming.lastUserPrompt,
    incoming.userPrompt,
    incoming.prompt
  );
  const explicitLastAssistantText = pickString(
    incoming.lastAssistantText,
    incoming.assistantText,
    incoming.responseText
  );
  const elapsed = () => Math.max(0, Date.now() - startedAt);

  // The explicit Tip already streamed before [MESSAGE_END]; don't emit it a
  // second time when the host's post-turn command carries no fresh context.
  if (cached && cached.tipDeliveredInStream === true && !explicitLastUserPrompt && !explicitLastAssistantText) {
    return {
      sessionId,
      suggestion: null,
      promptId:
        pickString(
          incoming.promptId,
          incoming.turnId,
          incoming.messageId,
          incoming.requestId,
          cached.promptId
        ) || resolvePromptId(incoming),
      filterReason: 'already_delivered_in_stream',
      source: 'none',
      latencyMs: elapsed(),
    };
  }

  // Auto-backfill from the completed turn so callers may send only
  // `{ sessionId }` to the standalone generate_followup_suggestion command.
  const effectiveParams = { ...incoming };
  if (cached) {
    if (!pickString(effectiveParams.lastUserPrompt, effectiveParams.userPrompt, effectiveParams.prompt)) {
      effectiveParams.lastUserPrompt = cached.lastUserPrompt;
    }
    if (!pickString(effectiveParams.lastAssistantText, effectiveParams.assistantText, effectiveParams.responseText)) {
      effectiveParams.lastAssistantText = cached.lastAssistantText;
    }
    if (!pickString(effectiveParams.promptId, effectiveParams.turnId, effectiveParams.messageId, effectiveParams.requestId)) {
      effectiveParams.promptId = cached.promptId;
    }
    if (!pickString(effectiveParams.model) && cached.model) {
      effectiveParams.model = cached.model;
    }
    if (!pickString(effectiveParams.cwd) && cached.cwd) {
      effectiveParams.cwd = cached.cwd;
    }
    if (!pickString(effectiveParams.permissionMode) && cached.permissionMode) {
      effectiveParams.permissionMode = cached.permissionMode;
    }
  }

  const promptId = resolvePromptId(effectiveParams);
  const result = { sessionId, suggestion: null, promptId, filterReason: null, source: 'none', latencyMs: 0 };
  const finish = (extra = {}) => ({ ...result, ...extra, latencyMs: elapsed() });
  const lastUserPrompt = pickString(
    effectiveParams.lastUserPrompt,
    effectiveParams.userPrompt,
    effectiveParams.prompt
  );
  const lastAssistantText = pickString(
    effectiveParams.lastAssistantText,
    effectiveParams.assistantText,
    effectiveParams.responseText
  );
  const contextSummary = pickString(effectiveParams.contextSummary, effectiveParams.summary);

  // Empty-context short circuit: never ask the model to predict from nothing.
  if (!lastUserPrompt.trim() && !lastAssistantText.trim() && !contextSummary.trim()) {
    return finish({ filterReason: 'missing_context' });
  }

  try {
    const cwd = effectiveParams.cwd || null;
    const homeDir = effectiveParams.homeDir || getRealHomeDir();
    const settings = loadFollowupSettings({ cwd, homeDir });
    if (settings.enabled === false) {
      return finish({ filterReason: 'disabled' });
    }

    const gate = resolveTurnGate(effectiveParams);
    if (gate) {
      return finish({ filterReason: gate });
    }

    // Zero-cost path: explicit tip in the assistant's last message.
    const tip = extractTipSuggestion(lastAssistantText);
    if (tip) {
      const validated = validateFollowupSuggestion(tip, lastUserPrompt);
      if (validated.suggestion) {
        return finish({ suggestion: validated.suggestion, filterReason: null, source: 'tip' });
      }
    }

    const model = settings.fastModel || effectiveParams.model || null;
    const predictionPrompt = buildPredictionPrompt({ lastUserPrompt, lastAssistantText, contextSummary });

    let responseText = '';
    let source = 'none';

    // Fast lane: in-process fetch straight to the OpenAI-compatible endpoint.
    const fetchFn =
      typeof effectiveParams.fetchFn === 'function'
        ? effectiveParams.fetchFn
        : directFetchOverride || globalThis.fetch;
    const directConfig = resolveDirectChatConfig({
      cwd,
      homeDir,
      model: effectiveParams.model || null,
    });
    if (directConfig && typeof fetchFn === 'function') {
      try {
        responseText = await requestDirectChatCompletion(directConfig, predictionPrompt, fetchFn);
        source = 'direct_http';
      } catch {
        // Network/5xx/auth/4xx failures fall through to askOneShot below.
        responseText = '';
        source = 'none';
      }
    }

    if (source !== 'direct_http') {
      // Stagger behind an in-flight title generation for the same session so two
      // cold CLI child processes do not race on Windows.
      await waitForTitleStagger(sessionId);
      const ask =
        typeof effectiveParams.askFn === 'function'
          ? effectiveParams.askFn
          : askOneShotOverride || askOneShot;
      const timeoutMs =
        Number.isFinite(effectiveParams.timeoutMs) && effectiveParams.timeoutMs > 0
          ? effectiveParams.timeoutMs
          : FOLLOWUP_TIMEOUT_MS;
      try {
        responseText = await ask({
          provider: 'qwen',
          prompt: predictionPrompt,
          systemPrompt: FOLLOWUP_SYSTEM_PROMPT,
          model,
          cwd: cwd || undefined,
          timeoutMs,
          disableThinking: true,
        });
        source = 'sdk_oneshot';
      } catch (error) {
        const message = String(error?.message || error || '');
        return finish({
          filterReason: /abort|timeout|timed\s*out/i.test(message) ? 'timeout' : 'error',
          source: 'none',
        });
      }
    }

    const candidate = parseSuggestionResponse(responseText);
    if (!candidate) {
      return finish({ filterReason: 'empty', source });
    }
    const validated = validateFollowupSuggestion(candidate, lastUserPrompt);
    return finish({
      suggestion: validated.suggestion,
      filterReason: validated.filterReason,
      source,
    });
  } catch {
    return finish({ filterReason: 'error', source: 'none' });
  }
}
