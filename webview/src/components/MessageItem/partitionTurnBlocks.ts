import type { QwenMateContentBlock, ToolResultBlock } from '../../types';

type ToolUseBlock = Extract<QwenMateContentBlock, { type: 'tool_use' }>;
import {
  BASH_TOOL_NAMES,
  EDIT_TOOL_NAMES,
  READ_TOOL_NAMES,
  SEARCH_TOOL_NAMES,
  isToolName,
} from '../../utils/toolConstants';

/** Event dispatched by the in-page search to reveal a collapsed process region. */
export const PROCESS_REGION_EXPAND_EVENT = 'qm-expand-process-region';

export type ProcessSummaryState = 'running' | 'completed' | 'stopped' | 'failed';

export interface TurnProcessStats {
  /** Total thinking + tool_use steps in the intermediate process. */
  totalSteps: number;
  thinkingCount: number;
  commandCount: number;
  editCount: number;
  readSearchCount: number;
  /** True when an intermediate tool failed with is_error while a final answer exists. */
  hasRetry: boolean;
}

export interface PartitionTurnBlocksOptions {
  /** Resolve the tool_result for a tool_use id so error retries can be detected. */
  findToolResult?: (toolId?: string) => ToolResultBlock | null | undefined;
  /** True when an authorization / permission dialog is awaiting the user. */
  hasPendingPermission?: boolean;
  /** Mirrors UIStateContext.autoCollapseProcessEnabled. Defaults to true. */
  autoCollapseProcessEnabled?: boolean;
  /**
   * Lifecycle input (R2-D3=A): true while the assistant message is still
   * streaming. During streaming the process pod is locked expanded (never
   * auto-collapsed), even when the tail block is a transitional text block.
   */
  isMessageStreaming?: boolean;
  /** Optional explicit settle flag; when false it overrides isMessageStreaming. */
  isTurnSettled?: boolean;
}

export interface PartitionTurnBlocksResult {
  /** Intermediate thinking / tool / transitional text blocks. */
  processBlocks: QwenMateContentBlock[];
  /** Trailing final answer text blocks (empty when there is no split). */
  finalAnswerBlocks: QwenMateContentBlock[];
  /** True when the turn contains >= 1 thinking/tool_use step and renders the process pod. */
  hasProcess: boolean;
  stats: TurnProcessStats;
  /** Whether the process region should be auto-collapsed right now. */
  shouldAutoCollapse: boolean;
  /** Summary-bar state driving the running/completed/stopped/failed title. */
  summaryState: ProcessSummaryState;
  hasPendingPermissionGuard: boolean;
  hasFatalErrorWithoutAnswer: boolean;
}

const EMPTY_STATS: TurnProcessStats = {
  totalSteps: 0,
  thinkingCount: 0,
  commandCount: 0,
  editCount: 0,
  readSearchCount: 0,
  hasRetry: false,
};

function isEmptyTextBlock(block: QwenMateContentBlock): boolean {
  return block.type === 'text' && !(block.text ?? '').trim();
}

function hasNonEmptyText(blocks: QwenMateContentBlock[]): boolean {
  return blocks.some((block) => block.type === 'text' && (block.text ?? '').trim().length > 0);
}

function isProcessStep(block: QwenMateContentBlock): boolean {
  return block.type === 'thinking' || block.type === 'tool_use';
}

function collectStats(
  blocks: QwenMateContentBlock[],
  findToolResult?: (toolId?: string) => ToolResultBlock | null | undefined,
): { stats: TurnProcessStats; toolErrorCount: number } {
  let thinkingCount = 0;
  let toolCount = 0;
  let commandCount = 0;
  let editCount = 0;
  let readSearchCount = 0;
  let toolErrorCount = 0;

  for (const block of blocks) {
    if (block.type === 'thinking') {
      thinkingCount += 1;
      continue;
    }
    if (block.type !== 'tool_use') continue;
    toolCount += 1;
    if (isToolName(block.name, BASH_TOOL_NAMES)) {
      commandCount += 1;
    } else if (isToolName(block.name, EDIT_TOOL_NAMES)) {
      editCount += 1;
    } else if (isToolName(block.name, READ_TOOL_NAMES) || isToolName(block.name, SEARCH_TOOL_NAMES)) {
      readSearchCount += 1;
    }
    const result = findToolResult?.(block.id) ?? null;
    if (result?.is_error === true) {
      toolErrorCount += 1;
    }
  }

  return {
    stats: {
      totalSteps: thinkingCount + toolCount,
      thinkingCount,
      commandCount,
      editCount,
      readSearchCount,
      hasRetry: false,
    },
    toolErrorCount,
  };
}

/**
 * Four-state streaming-stable partition machine (R2-D3=A / R2-D4=A):
 *
 * Phase 1 — streaming (`isMessageStreaming === true`):
 *   With >= 1 thinking/tool_use step, `hasProcess` is locked true for the whole
 *   stream and `shouldAutoCollapse` is forced false — a transitional text tail
 *   never triggers the "collapse -> re-explode" flicker. Trailing streaming
 *   text stays in `finalAnswerBlocks`; once a new tool arrives it naturally
 *   becomes part of `processBlocks`.
 *
 * Phase 2 — settled with a final text answer:
 *   All earlier thinking, tools and transitional texts stay ordered inside
 *   `processBlocks`; the trailing summary text is `finalAnswerBlocks`. Auto
 *   collapse (when enabled and no permission is pending) fires once here.
 *
 * Phase 3 — settled without a final text answer (stop / abort / failure):
 *   `hasProcess = true` with every block in `processBlocks`.
 *   - last tool step is not an `is_error` (user pressed Stop) ->
 *     `summaryState = 'stopped'`, auto-collapses to "已停止 · N 个步骤";
 *   - last tool step failed with `is_error` -> `summaryState = 'failed'`,
 *     stays expanded as a bounded pod and highlights the failing row;
 *   - a pending permission dialog keeps the pod expanded.
 *
 * Phase 4 — no process steps at all: renders flat, no pod.
 */
export function partitionTurnBlocks(
  blocks: QwenMateContentBlock[],
  options: PartitionTurnBlocksOptions = {},
): PartitionTurnBlocksResult {
  const {
    findToolResult,
    hasPendingPermission = false,
    autoCollapseProcessEnabled = true,
    isMessageStreaming = false,
    isTurnSettled,
  } = options;

  const streaming = isMessageStreaming === true && isTurnSettled !== true;

  let lastMeaningful = blocks.length - 1;
  while (lastMeaningful >= 0 && isEmptyTextBlock(blocks[lastMeaningful])) {
    lastMeaningful -= 1;
  }

  let lastNonText = -1;
  for (let i = lastMeaningful; i >= 0; i -= 1) {
    if (blocks[i].type !== 'text') {
      lastNonText = i;
      break;
    }
  }

  const tailStart = lastNonText + 1;
  const trailingBlocks = lastNonText < lastMeaningful
    ? blocks.slice(tailStart, lastMeaningful + 1)
    : [];
  const hasTrailingText = trailingBlocks.length > 0 && hasNonEmptyText(trailingBlocks);
  const hasProcessCandidate = blocks.some(isProcessStep);

  const hasProcess = hasProcessCandidate;

  const processBlocks = hasProcess
    ? (hasTrailingText ? blocks.slice(0, tailStart) : blocks)
    : blocks;
  const finalAnswerBlocks = hasProcess && hasTrailingText ? trailingBlocks : [];

  const { stats: processStats, toolErrorCount } = collectStats(
    hasProcess ? processBlocks : blocks,
    findToolResult,
  );

  const toolHasPendingResult = (block: QwenMateContentBlock): boolean => {
    if (block.type !== 'tool_use') return false;
    const result = findToolResult?.(block.id) ?? null;
    return result === null;
  };
  const hasPendingPermissionGuard = hasPendingPermission
    && (hasProcess ? processBlocks : blocks).some(toolHasPendingResult);

  // Last tool step outcome drives the stopped-vs-failed split in phase 3.
  let lastToolBlock: ToolUseBlock | null = null;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    if (blocks[i].type === 'tool_use') {
      lastToolBlock = blocks[i] as ToolUseBlock;
      break;
    }
  }
  const lastToolResult = lastToolBlock ? (findToolResult?.(lastToolBlock.id) ?? null) : null;
  const lastToolErrored = lastToolResult?.is_error === true;

  let summaryState: ProcessSummaryState = 'completed';
  let shouldAutoCollapse = false;
  let hasFatalErrorWithoutAnswer = false;

  if (!hasProcess) {
    return {
      processBlocks: blocks,
      finalAnswerBlocks: [],
      hasProcess: false,
      stats: { ...EMPTY_STATS, ...processStats, hasRetry: false },
      shouldAutoCollapse: false,
      summaryState: 'completed',
      hasPendingPermissionGuard: false,
      hasFatalErrorWithoutAnswer: false,
    };
  }

  if (streaming) {
    // Phase 1: locked expanded while the assistant message is still streaming.
    summaryState = 'running';
    shouldAutoCollapse = false;
  } else if (hasTrailingText) {
    // Phase 2: settled with a final answer text tail.
    summaryState = hasPendingPermissionGuard ? 'running' : 'completed';
    shouldAutoCollapse = autoCollapseProcessEnabled
      && !hasPendingPermissionGuard
      && finalAnswerBlocks.length > 0;
  } else {
    // Phase 3: settled without a final answer text (Stop / abort / failure).
    if (hasPendingPermissionGuard) {
      summaryState = 'running';
      shouldAutoCollapse = false;
    } else if (lastToolErrored) {
      summaryState = 'failed';
      shouldAutoCollapse = false;
      hasFatalErrorWithoutAnswer = true;
    } else {
      summaryState = 'stopped';
      shouldAutoCollapse = autoCollapseProcessEnabled;
    }
  }

  const stats: TurnProcessStats = {
    ...processStats,
    hasRetry: summaryState === 'completed' && toolErrorCount > 0,
  };

  return {
    processBlocks,
    finalAnswerBlocks,
    hasProcess: true,
    stats,
    shouldAutoCollapse,
    summaryState,
    hasPendingPermissionGuard,
    hasFatalErrorWithoutAnswer,
  };
}

export default partitionTurnBlocks;
