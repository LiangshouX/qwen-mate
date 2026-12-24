import { useEffect } from 'react';
import type { SubagentHistoryResponse, ToolInput, ToolResultBlock } from '../../types';
import { sendBridgeEvent } from '../../utils/bridge';
import { hasSubagentTranscript, type SpawnAgentMeta } from '../../utils/subagentResult';
import {
  useSubagentHistories,
  useSessionId,
  useSessionProvider,
  useGetToolResultRaw,
  useTaskEvent,
} from '../../contexts/SubagentContext';
import { resolveTaskDetails, resolveTaskInputMeta, resolveTaskStatus } from './taskExecutionMeta';
import {
  resolveToolExecutionStatus,
  toolStatusClass,
  useToolStreaming,
  type ToolExecutionStatus,
} from './useBashToolState';

export interface TaskExecutionState {
  isSpawnAgent: boolean;
  isAgentTool: boolean;
  spawnMeta: SpawnAgentMeta;
  identityLabel?: string;
  modelSummary: string;
  shortAgentId?: string;
  descriptionText?: string;
  promptText?: string;
  rest: ToolInput;
  isCompleted: boolean;
  isError: boolean;
  isInterrupted: boolean;
  status: ToolExecutionStatus;
  statusClass: string;
  history?: SubagentHistoryResponse;
  detailAgentId?: string;
  detailDurationMs?: number;
  detailTokens?: number;
  detailToolUseCount?: number;
  detailResultText?: string;
  canLoad: boolean;
}

interface UseTaskExecutionStateArgs {
  name?: string;
  input?: ToolInput;
  result?: ToolResultBlock | null;
  toolId?: string;
  expanded: boolean;
  isStreaming?: boolean;
}

export function useTaskExecutionState({ name, input, result, toolId, expanded, isStreaming }: UseTaskExecutionStateArgs): TaskExecutionState {
  const contextStreaming = useToolStreaming();
  const effectiveStreaming = isStreaming ?? contextStreaming;
  const histories = useSubagentHistories();
  const currentSessionId = useSessionId();
  const currentProvider = useSessionProvider();
  const getToolResultRaw = useGetToolResultRaw();
  const taskEvent = useTaskEvent(toolId);

  // Compute derived values up front, guarding input, so both useEffects below
  // run before the !input early return (React rules-of-hooks). input is always
  // defined for tool_use blocks in practice; the guard keeps hook order stable.
  const meta = resolveTaskInputMeta({ name, input, result, toolId, getToolResultRaw });
  const { isSpawnAgent, isAgentTool, spawnMeta, identityLabel, modelSummary, shortAgentId } = meta;
  const { historyDescription, descriptionText, promptText, rest } = meta;
  const status = resolveTaskStatus({
    input,
    normalizedName: meta.normalizedName,
    result,
    toolId,
    getToolResultRaw,
    taskEvent,
    histories,
    agentId: meta.agentId,
    agentPath: meta.agentPath,
  });
  const { history, resolvedAgentId, resolvedAgentPath, isCompleted, isError } = status;
  // Async agents may still be running after the main turn settles, so they
  // keep the spinning pending state until a terminal event/history arrives.
  // Sync tools without a result in a settled message converge to interrupted.
  let executionStatus: ToolExecutionStatus;
  if (isError) {
    executionStatus = 'error';
  } else if (isCompleted) {
    executionStatus = 'completed';
  } else if (status.isAsync) {
    executionStatus = 'running';
  } else {
    executionStatus = resolveToolExecutionStatus({
      result,
      isStreaming: effectiveStreaming,
    });
  }
  const isInterrupted = executionStatus === 'interrupted';
  const statusClass = toolStatusClass(executionStatus);
  const details = resolveTaskDetails({
    isAsync: status.isAsync,
    taskEvent,
    resolvedAgentId,
    agentToolMeta: meta.agentToolMeta,
    result,
  });

  useEffect(() => {
    if (!input || !expanded || !isAgentTool || !currentSessionId || !toolId || hasSubagentTranscript(history)) return;
    sendBridgeEvent('load_subagent_session', JSON.stringify({
      sessionId: currentSessionId,
      provider: currentProvider,
      agentId: resolvedAgentId,
      agentPath: resolvedAgentPath,
      description: historyDescription,
      toolUseId: toolId,
    }));
  }, [input, currentProvider, currentSessionId, expanded, history, historyDescription, isAgentTool, resolvedAgentId, resolvedAgentPath, toolId]);

  // Poll while an expanded async Agent is unresolved, including after a main
  // turn settles. This lets a reloaded session observe the sidechain's terminal
  // end_turn without relying on the live-only task_notification event. Stop once
  // the agent reaches a terminal state (completed or error) so a failed
  // background agent does not leak an interval forever.
  const shouldPollHistory = expanded
    && isAgentTool
    && Boolean(currentSessionId)
    && Boolean(toolId)
    && !isCompleted
    && !isError;

  useEffect(() => {
    if (!input || !shouldPollHistory || !currentSessionId || !toolId) return;
    const timer = window.setInterval(() => {
      sendBridgeEvent('load_subagent_session', JSON.stringify({
        sessionId: currentSessionId,
        provider: currentProvider,
        agentId: resolvedAgentId,
        agentPath: resolvedAgentPath,
        description: historyDescription,
        toolUseId: toolId,
      }));
    }, 2_000);
    return () => window.clearInterval(timer);
  }, [input, currentProvider, currentSessionId, historyDescription, resolvedAgentId, resolvedAgentPath, shouldPollHistory, toolId]);

  return {
    isSpawnAgent,
    isAgentTool,
    spawnMeta,
    identityLabel,
    modelSummary,
    shortAgentId,
    descriptionText,
    promptText,
    rest,
    isCompleted,
    isError,
    isInterrupted,
    status: executionStatus,
    statusClass,
    history,
    detailAgentId: details.detailAgentId,
    detailDurationMs: details.detailDurationMs,
    detailTokens: details.detailTokens,
    detailToolUseCount: details.detailToolUseCount,
    detailResultText: details.detailResultText,
    canLoad: Boolean(currentSessionId),
  };
}
