import type { QwenMateContentBlock, ToolResultBlock } from '../../types';
import {
  BASH_TOOL_NAMES,
  EDIT_TOOL_NAMES,
  READ_TOOL_NAMES,
  SEARCH_TOOL_NAMES,
  isToolName,
} from '../../utils/toolConstants';

/** Event dispatched by the in-page search to reveal a collapsed process region. */
export const PROCESS_REGION_EXPAND_EVENT = 'qm-expand-process-region';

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
}

export interface PartitionTurnBlocksResult {
  /** Intermediate thinking / tool / transitional text blocks. */
  processBlocks: QwenMateContentBlock[];
  /** Trailing final answer text blocks (empty when there is no split). */
  finalAnswerBlocks: QwenMateContentBlock[];
  /** True when a final answer exists after >= 1 thinking/tool_use block. */
  hasProcess: boolean;
  stats: TurnProcessStats;
  /** Whether the process region should be auto-collapsed right now. */
  shouldAutoCollapse: boolean;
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
 * Splits an assistant turn into its intermediate process blocks and trailing
 * final answer blocks.
 *
 * Rules:
 * - Only splits when the meaningful tail is a non-whitespace final text block
 *   AND at least one thinking/tool_use block precedes it.
 * - Transitional text blocks between tools stay in processBlocks so the
 *   expanded timeline preserves the original order 100%.
 * - Pending permission requests keep the turn expanded.
 * - A turn aborted with no final answer and an is_error tool stays expanded.
 * - An intermediate is_error retry with a final answer still collapses and
 *   surfaces the retry badge.
 */
export function partitionTurnBlocks(
  blocks: QwenMateContentBlock[],
  options: PartitionTurnBlocksOptions = {},
): PartitionTurnBlocksResult {
  const {
    findToolResult,
    hasPendingPermission = false,
    autoCollapseProcessEnabled = true,
  } = options;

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
  const hasFinalAnswer = trailingBlocks.length > 0 && hasNonEmptyText(trailingBlocks);
  const candidateProcessBlocks = hasFinalAnswer ? blocks.slice(0, tailStart) : [];
  const hasProcessCandidate = candidateProcessBlocks.some(
    (block) => block.type === 'thinking' || block.type === 'tool_use',
  );
  const hasProcess = hasFinalAnswer && hasProcessCandidate;

  const processBlocks = hasProcess ? candidateProcessBlocks : blocks;
  const finalAnswerBlocks = hasProcess ? trailingBlocks : [];

  const { stats: processStats, toolErrorCount: processErrorCount } = collectStats(processBlocks, findToolResult);
  const { toolErrorCount: allErrorCount } = hasProcess
    ? { toolErrorCount: processErrorCount }
    : collectStats(blocks, findToolResult);

  const stats: TurnProcessStats = {
    ...processStats,
    hasRetry: hasProcess && processErrorCount > 0,
  };

  const hasPendingPermissionGuard = hasPendingPermission && processBlocks.some((block) => {
    if (block.type !== 'tool_use') return false;
    const result = findToolResult?.(block.id) ?? null;
    return result === null;
  });

  const hasFatalErrorWithoutAnswer = !hasFinalAnswer && allErrorCount > 0;

  const shouldAutoCollapse = hasProcess
    && autoCollapseProcessEnabled
    && !hasPendingPermissionGuard
    && !hasFatalErrorWithoutAnswer;

  if (!hasProcess) {
    return {
      processBlocks: blocks,
      finalAnswerBlocks: [],
      hasProcess: false,
      stats: { ...EMPTY_STATS, ...stats, hasRetry: false },
      shouldAutoCollapse: false,
      hasPendingPermissionGuard,
      hasFatalErrorWithoutAnswer,
    };
  }

  return {
    processBlocks,
    finalAnswerBlocks,
    hasProcess: true,
    stats,
    shouldAutoCollapse,
    hasPendingPermissionGuard,
    hasFatalErrorWithoutAnswer,
  };
}

export default partitionTurnBlocks;
