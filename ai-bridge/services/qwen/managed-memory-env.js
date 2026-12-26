/**
 * GUI-side managed auto-memory switch (方案 G).
 *
 * Headless turns block on managed auto-memory tasks before emitting `result`
 * (interactive TUI does not), which leaves the GUI spinner waiting 40s-5min
 * after the model stops. The plugin therefore keeps memory OFF by default and
 * injects `QWEN_CODE_SYSTEM_DEFAULTS_PATH` pointing at a plugin-owned settings
 * fragment with both memory keys set to false. The system-defaults layer has
 * the LOWEST merge priority in CLI 0.25.0 (system > workspace > user >
 * system-defaults), so explicit user/workspace/enterprise config always wins
 * and no other settings file is bypassed.
 *
 * State flows: Java persists the toggle in ~/.qwenmate/config.json and
 * projects it to `managed-memory.json` (this module never reads config.json).
 * Missing or corrupt projection reads as OFF — the safe default keeps the
 * end-of-turn stall fixed.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getQwenMateDir } from '../../utils/path-utils.js';

export const MANAGED_MEMORY_FILE_NAME = 'managed-memory.json';
export const MANAGED_MEMORY_OVERRIDES_FILE_NAME = 'managed-memory-overrides.json';

// Thinking-off quadrants get their own static fragments. A foreground chat turn
// (disableThinking=false) and a background turn (disableThinking=true, e.g.
// CommitMessageCleanup) may run concurrently against the same data dir, so the
// two states must never rewrite the same JSON file underneath each other.
export const THINKING_OFF_OVERRIDES_FILE_NAME = 'thinking-off-overrides.json';
export const MANAGED_MEMORY_AND_THINKING_OFF_OVERRIDES_FILE_NAME =
  'managed-memory-thinking-off-overrides.json';

// One-shot auxiliary generations (askOneShot: session titles, commit messages,
// prompt enhancement, followup fallback) must never leave internal chat
// sessions on disk. `disableChatRecording: true` therefore gets its own static
// `oneshot-*` fragments (one per memory × thinking quadrant) that additionally
// set `general.chatRecording: false`. They never share a file with the normal
// quadrants above, so concurrent chat turns cannot overwrite them.
export const ONESHOT_OVERRIDES_FILE_NAME = 'oneshot-overrides.json';
export const ONESHOT_MANAGED_MEMORY_OVERRIDES_FILE_NAME = 'oneshot-managed-memory-overrides.json';
export const ONESHOT_THINKING_OFF_OVERRIDES_FILE_NAME = 'oneshot-thinking-off-overrides.json';
export const ONESHOT_MANAGED_MEMORY_AND_THINKING_OFF_OVERRIDES_FILE_NAME =
  'oneshot-managed-memory-thinking-off-overrides.json';

const MEMORY_OFF_OVERRIDES = `${JSON.stringify({
  memory: {
    enableManagedAutoMemory: false,
    enableManagedAutoDream: false,
  },
}, null, 2)}\n`;

// `reasoningEffort: 'none'` is NOT an SDK query() option (its zod enum only
// accepts low/medium/high/xhigh/max). It is injected through the lowest-priority
// system-defaults layer instead, which makes the built-in CLI initialise
// `cfg.reasoning = false` without ever touching the user's ~/.qwen/settings.json.
const THINKING_OFF_OVERRIDES = `${JSON.stringify({
  model: {
    reasoningEffort: 'none',
  },
}, null, 2)}\n`;

const MEMORY_OFF_AND_THINKING_OFF_OVERRIDES = `${JSON.stringify({
  memory: {
    enableManagedAutoMemory: false,
    enableManagedAutoDream: false,
  },
  model: {
    reasoningEffort: 'none',
  },
}, null, 2)}\n`;

// One-shot quadrants: same memory / thinking switches plus chat recording OFF.
const ONESHOT_CHAT_RECORDING_OFF_OVERRIDES = `${JSON.stringify({
  general: {
    chatRecording: false,
  },
}, null, 2)}\n`;

const ONESHOT_MEMORY_OFF_OVERRIDES = `${JSON.stringify({
  memory: {
    enableManagedAutoMemory: false,
    enableManagedAutoDream: false,
  },
  general: {
    chatRecording: false,
  },
}, null, 2)}\n`;

const ONESHOT_THINKING_OFF_OVERRIDES = `${JSON.stringify({
  model: {
    reasoningEffort: 'none',
  },
  general: {
    chatRecording: false,
  },
}, null, 2)}\n`;

const ONESHOT_MEMORY_OFF_AND_THINKING_OFF_OVERRIDES = `${JSON.stringify({
  memory: {
    enableManagedAutoMemory: false,
    enableManagedAutoDream: false,
  },
  model: {
    reasoningEffort: 'none',
  },
  general: {
    chatRecording: false,
  },
}, null, 2)}\n`;

// mtime-keyed cache: one stat per query, re-parse only when Java rewrites.
let toggleCache = { path: null, mtimeMs: -1, enabled: false };

function readManagedMemoryEnabled(dir) {
  const path = join(dir, MANAGED_MEMORY_FILE_NAME);
  let mtimeMs;
  try {
    mtimeMs = statSync(path).mtimeMs;
  } catch {
    toggleCache = { path, mtimeMs: -1, enabled: false };
    return false;
  }
  if (toggleCache.path === path && toggleCache.mtimeMs === mtimeMs) {
    return toggleCache.enabled;
  }
  let enabled = false;
  try {
    enabled = JSON.parse(readFileSync(path, 'utf8'))?.managedMemoryEnabled === true;
  } catch {
    // Corrupt projection: fall through as OFF (safe default).
  }
  toggleCache = { path, mtimeMs, enabled };
  return enabled;
}

/**
 * Write the fragment only when it is missing or stale (content compare), so a
 * repeated call with stable state never rewrites the file or bumps its mtime.
 *
 * @param {string} dir
 * @param {string} fileName
 * @param {string} content
 * @returns {Record<string, string> | undefined}
 */
function ensureOverridesFile(dir, fileName, content) {
  const overridesPath = join(dir, fileName);
  try {
    mkdirSync(dir, { recursive: true });
    let current = null;
    try {
      current = readFileSync(overridesPath, 'utf8');
    } catch {
      // Missing overrides file → write it below.
    }
    if (current !== content) {
      writeFileSync(overridesPath, content, 'utf8');
    }
    return { QWEN_CODE_SYSTEM_DEFAULTS_PATH: overridesPath };
  } catch (error) {
    console.error(`[managed-memory] failed to write overrides for ${overridesPath}: ${error.message}`);
    // Stale-but-present overrides still enforce OFF; only a missing file means
    // we cannot inject at all.
    return existsSync(overridesPath) ? { QWEN_CODE_SYSTEM_DEFAULTS_PATH: overridesPath } : undefined;
  }
}

/**
 * Env delta for the CLI spawn, or undefined when neither managed memory nor
 * thinking needs a system-defaults override.
 *
 * Four quadrants (memory toggle × thinking switch), each with its own static
 * fragment file so concurrent turns in different states cannot overwrite each
 * other:
 *   1. memory ON  + thinking ON  → undefined (plain CLI configuration)
 *   2. memory OFF + thinking ON  → managed-memory-overrides.json (unchanged)
 *   3. memory OFF + thinking OFF → managed-memory-thinking-off-overrides.json
 *   4. memory ON  + thinking OFF → thinking-off-overrides.json
 *
 * With `disableChatRecording: true` the same four quadrants are written to
 * separate `oneshot-*` static fragments that additionally carry
 * `general: { chatRecording: false }`. The `disableChatRecording: false`
 * (default) fragments above stay byte-for-byte unchanged.
 *
 * @param {string} [dir] qwen-mate data dir (injectable for tests)
 * @param {{ disableThinking?: boolean, disableChatRecording?: boolean }} [options]
 * @returns {Record<string, string> | undefined}
 */
export function managedMemoryQueryEnv(
  dir = getQwenMateDir(),
  { disableThinking = false, disableChatRecording = false } = {}
) {
  const memoryEnabled = readManagedMemoryEnabled(dir);
  const thinkingOff = disableThinking === true;

  if (disableChatRecording === true) {
    if (thinkingOff) {
      return memoryEnabled
        ? ensureOverridesFile(
          dir,
          ONESHOT_THINKING_OFF_OVERRIDES_FILE_NAME,
          ONESHOT_THINKING_OFF_OVERRIDES,
        )
        : ensureOverridesFile(
          dir,
          ONESHOT_MANAGED_MEMORY_AND_THINKING_OFF_OVERRIDES_FILE_NAME,
          ONESHOT_MEMORY_OFF_AND_THINKING_OFF_OVERRIDES,
        );
    }
    return memoryEnabled
      ? ensureOverridesFile(dir, ONESHOT_OVERRIDES_FILE_NAME, ONESHOT_CHAT_RECORDING_OFF_OVERRIDES)
      : ensureOverridesFile(
        dir,
        ONESHOT_MANAGED_MEMORY_OVERRIDES_FILE_NAME,
        ONESHOT_MEMORY_OFF_OVERRIDES,
      );
  }

  if (thinkingOff) {
    return memoryEnabled
      ? ensureOverridesFile(dir, THINKING_OFF_OVERRIDES_FILE_NAME, THINKING_OFF_OVERRIDES)
      : ensureOverridesFile(
        dir,
        MANAGED_MEMORY_AND_THINKING_OFF_OVERRIDES_FILE_NAME,
        MEMORY_OFF_AND_THINKING_OFF_OVERRIDES,
      );
  }

  if (memoryEnabled) {
    return undefined;
  }
  return ensureOverridesFile(dir, MANAGED_MEMORY_OVERRIDES_FILE_NAME, MEMORY_OFF_OVERRIDES);
}
