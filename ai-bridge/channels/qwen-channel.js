/**
 * Qwen Code channel — command routing for per-process mode.
 */
import {
  sendMessagePersistent,
  sendMessageWithAttachmentsPersistent,
  preconnectPersistent,
  resetRuntimePersistent,
  getContextUsagePersistent,
} from '../services/qwen/persistent-query-service.js';
import {
  emitMcpServerStatus,
  emitMcpServerTools,
} from '../services/qwen/mcp-query-service.js';
import { generateFollowupSuggestion } from '../services/followup-suggestion-service.js';
import { emitFollowupSuggestion } from '../utils/marker-protocol.js';

export function getQwenCommandList() {
  return [
    'send',
    'sendWithAttachments',
    'preconnect',
    'resetRuntime',
    'getContextUsage',
    'getMcpServerStatus',
    'getMcpServerTools',
    'generate_followup_suggestion',
    'generateFollowupSuggestion',
  ];
}

export async function handleQwenCommand(command, args, stdinData) {
  switch (command) {
    case 'send':
      await sendMessagePersistent(stdinData);
      break;
    case 'sendWithAttachments':
      await sendMessageWithAttachmentsPersistent(stdinData);
      break;
    case 'preconnect':
      await preconnectPersistent(stdinData);
      break;
    case 'resetRuntime':
      await resetRuntimePersistent(stdinData);
      break;
    case 'getContextUsage':
      await getContextUsagePersistent(stdinData);
      break;
    case 'getMcpServerStatus': {
      const cwd = stdinData?.cwd || args?.[0] || null;
      await emitMcpServerStatus(cwd);
      break;
    }
    case 'getMcpServerTools': {
      const serverId = stdinData?.serverId || args?.[0] || null;
      const cwd = stdinData?.cwd || args?.[1] || null;
      await emitMcpServerTools(serverId, cwd);
      break;
    }
    case 'generate_followup_suggestion':
    case 'generateFollowupSuggestion': {
      // Standalone post-turn action for the Java host: computes one suggestion
      // (never throws), emits the wire-compatible marker when accepted, and
      // finishes with a JSON result envelope for both one-shot and daemon
      // callers (`qwen.generate_followup_suggestion` / camelCase alias).
      const result = await generateFollowupSuggestion(stdinData || {});
      if (result && result.suggestion) {
        emitFollowupSuggestion({
          sessionId: result.sessionId,
          suggestion: result.suggestion,
          promptId: result.promptId,
        });
      }
      console.log(
        JSON.stringify({
          success: true,
          sessionId: result?.sessionId || '',
          suggestion: result?.suggestion ?? null,
          promptId: result?.promptId || '',
          filterReason: result?.filterReason ?? null,
          source: result?.source ?? 'none',
          latencyMs: Number.isFinite(result?.latencyMs) ? Math.max(0, Math.round(result.latencyMs)) : 0,
        })
      );
      break;
    }
    default:
      console.log(JSON.stringify({ success: false, error: `Unknown qwen command: ${command}` }));
  }
}
