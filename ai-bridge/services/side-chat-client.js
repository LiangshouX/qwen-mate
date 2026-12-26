/**
 * Shared in-process OpenAI-compatible `/chat/completions` client for silent
 * background side-chats (followup suggestions, session titles, ...).
 *
 * The Qwen CLI/SDK one-shot path (`askOneShot`) boots a full CLI child process
 * for every call, which is slow for a tiny side query and leaves internal
 * sessions on disk. This module talks straight to the user's OpenAI-compatible
 * provider endpoint with the native `fetch`, reusing the same credentials the
 * CLI already has in `.qwen/settings.json` (`<cwd>` project settings >
 * `~/.qwen` user settings > `process.env`).
 *
 * SECURITY: a resolved config carries the API key. Never log the config, the
 * apiKey, or any URL that embeds credentials — error messages only contain the
 * caller-supplied label plus an HTTP status / timeout marker.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import jsonc from './settings-jsonc.cjs';
import { getRealHomeDir } from '../utils/path-utils.js';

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

const DEFAULT_DIRECT_CHAT_TIMEOUT_MS = 8000;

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

/**
 * Read `<cwd>/.qwen/settings.json` (project) and `~/.qwen/settings.json`
 * (user) once. Missing or malformed files degrade to `{}`.
 *
 * @param {{ cwd?: string|null, homeDir?: string }} [options]
 * @returns {{ projectSettings: Record<string, unknown>, userSettings: Record<string, unknown> }}
 */
export function readQwenSettingsPair({ cwd = null, homeDir = getRealHomeDir() } = {}) {
  try {
    const home =
      typeof homeDir === 'string' && homeDir.trim() ? homeDir : getRealHomeDir();
    const userFile = join(home, '.qwen', 'settings.json');
    const projectFile =
      typeof cwd === 'string' && cwd.trim() ? join(cwd, '.qwen', 'settings.json') : null;
    const userSettings = readSettingsObject(userFile) || {};
    const projectSettings = readSettingsObject(projectFile) || {};
    return { projectSettings, userSettings };
  } catch {
    return { projectSettings: {}, userSettings: {} };
  }
}

function readFastModel(settings) {
  if (!settings || typeof settings.fastModel !== 'string') return '';
  return settings.fastModel.trim();
}

/**
 * Reject empty values, settings-template placeholders (`${VAR}`, `$VAR`) and
 * common literal placeholders so the direct lane never sends a fake key.
 *
 * @param {unknown} raw
 * @returns {boolean}
 */
export function isPlaceholderApiKey(raw) {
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
 * A non-empty, non-sentinel explicit model preference (e.g. a configured
 * `titleModel`). Sentinels such as `'auto'` / `'default'` mean "not set".
 */
function normalizePreferredModel(raw) {
  const value = trimString(raw);
  if (!value) return '';
  if (MODEL_SENTINELS.has(value.toLowerCase())) return '';
  if (value.startsWith('-')) return '';
  return value;
}

/**
 * Resolve the direct HTTP target from `<cwd>/.qwen/settings.json` and
 * `~/.qwen/settings.json`. Returns `null` when the target model is not an
 * OpenAI-compatible chat-completions route or lacks a valid baseUrl/apiKey.
 * The returned object contains the API key — never log it.
 *
 * Model resolution order:
 *   1. `preferredModel` when non-empty and not a sentinel (`auto`/`default`/...)
 *   2. `useFastModel ? (fastModel || model || modelSelection.name)
 *                    : (model || modelSelection.name)`
 *
 * @param {object} [options]
 * @param {string|null} [options.cwd]
 * @param {string} [options.homeDir]
 * @param {string|null} [options.preferredModel]
 * @param {string|null} [options.model]
 * @param {boolean} [options.useFastModel]
 * @returns {{ baseUrl: string, apiKey: string, model: string, envKey: string, protocol: string }|null}
 */
export function resolveDirectChatConfig({
  cwd = null,
  homeDir = getRealHomeDir(),
  preferredModel = null,
  model = null,
  useFastModel = true,
} = {}) {
  try {
    const { projectSettings, userSettings } = readQwenSettingsPair({ cwd, homeDir });

    const fastModel = readFastModel(projectSettings) || readFastModel(userSettings);
    const modelSelection = readModelSelection(projectSettings, userSettings);
    const selectedType = readSelectedType(projectSettings, userSettings);
    const preferred = normalizePreferredModel(preferredModel);
    let rawSelector;
    if (preferred) {
      rawSelector = preferred;
    } else if (useFastModel !== false) {
      rawSelector = fastModel || trimString(model) || modelSelection.name;
    } else {
      rawSelector = trimString(model) || modelSelection.name;
    }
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
 *
 * @param {string} baseUrl
 * @param {string} modelId
 * @returns {Record<string, unknown>}
 */
export function resolveThinkingOffFields(baseUrl, modelId) {
  const url = String(baseUrl || '').toLowerCase();
  const model = String(modelId || '').toLowerCase();
  if (/dashscope|aliyuncs\.com|aliyun\.com/.test(url)) {
    return { enable_thinking: false };
  }
  if (
    /deepseek\.com|xiaomimimo\.com|bigmodel\.cn|z\.ai/.test(url) ||
    /^(?:deepseek|glm|mimo)/.test(model)
  ) {
    return { thinking: { type: 'disabled' } };
  }
  return {};
}

/**
 * Send one non-streaming chat completion to an OpenAI-compatible endpoint.
 *
 * - Uses an independent `system` + `user` message pair with `stream: false`.
 * - When protocol-level thinking-off fields were attached and the endpoint
 *   answers HTTP 400/422, cancels the response body and retries once with the
 *   pure OpenAI body (no extra fields).
 * - Returns `choices[0].message.content` and ignores `reasoning_content`.
 * - Error messages never include the API key or the request URL.
 *
 * @param {{ baseUrl: string, apiKey: string, model: string }} config
 * @param {object} [options]
 * @param {string} [options.systemPrompt]
 * @param {string} [options.userPrompt]
 * @param {number} [options.maxTokens]
 * @param {number} [options.temperature]
 * @param {number} [options.timeoutMs]
 * @param {Function} [options.fetchFn]
 * @param {string} [options.label]
 * @returns {Promise<string>}
 */
export async function requestDirectChatCompletion(
  config,
  {
    systemPrompt = '',
    userPrompt = '',
    maxTokens = 64,
    temperature = 0.2,
    timeoutMs = DEFAULT_DIRECT_CHAT_TIMEOUT_MS,
    fetchFn = globalThis.fetch,
    label = 'side-chat',
  } = {}
) {
  const safeLabel = typeof label === 'string' && label.trim() ? label.trim() : 'side-chat';
  if (!config || typeof config.baseUrl !== 'string' || typeof config.model !== 'string' || !config.baseUrl) {
    throw new Error(`${safeLabel} direct chat configuration is missing`);
  }
  if (typeof fetchFn !== 'function') {
    throw new Error(`${safeLabel} fetch implementation is unavailable`);
  }

  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const thinkingOffFields = resolveThinkingOffFields(config.baseUrl, config.model);
  const baseBody = {
    model: config.model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    max_tokens: maxTokens,
    temperature,
    stream: false,
  };
  const effectiveTimeoutMs =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_DIRECT_CHAT_TIMEOUT_MS;

  const post = async (extraFields) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs);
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
        throw new Error(`${safeLabel} request timed out`);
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
    throw new Error(`${safeLabel} HTTP status ${status}`);
  }
  const data = await response.json();
  // Only the assistant's final content matters; reasoning_content is ignored.
  const content = data?.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content : '';
}

/**
 * Strip closed `<think>...</think>` blocks and an unclosed trailing `<think>...`
 * block (reasoning models occasionally leave one open).
 *
 * @param {unknown} text
 * @returns {string}
 */
export function stripThinkBlocks(text) {
  if (typeof text !== 'string') return '';
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '');
}
