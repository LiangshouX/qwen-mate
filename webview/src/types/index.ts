export type MessageRole = 'user' | 'assistant' | 'error' | 'task_notification' | 'notification' | 'compact_notification' | string;

export type ToolInput = Record<string, unknown>;

export interface CompactNotificationItem {
  type: 'stdout';
  text: string;
}

/**
 * Metadata for compact summary messages.
 * Contains information about the compaction operation.
 * The real transcript shape lives on a separate `type: 'system',
 * subtype: 'compact_boundary'` line under `compactMetadata`
 * ({ trigger, preTokens, postTokens, durationMs, … }).
 */
export interface CompactSummaryMetadata {
  messagesSummarized?: number;
  direction?: 'up_to' | 'from';
  userContext?: string;
  /** What initiated the compaction ('manual' | 'auto'). */
  trigger?: string;
  /** Context tokens before compaction. */
  preTokens?: number;
  /** Context tokens after compaction. */
  postTokens?: number;
  /** How long the compaction took, in milliseconds. */
  durationMs?: number;
}

/**
 * Type guard for CompactSummaryMetadata.
 */
export function isCompactSummaryMetadata(obj: unknown): obj is CompactSummaryMetadata {
  if (!obj || typeof obj !== 'object') return false;
  const m = obj as Record<string, unknown>;
  if (m.messagesSummarized !== undefined && typeof m.messagesSummarized !== 'number') return false;
  if (m.direction !== undefined && m.direction !== 'up_to' && m.direction !== 'from') return false;
  if (m.userContext !== undefined && typeof m.userContext !== 'string') return false;
  if (m.trigger !== undefined && typeof m.trigger !== 'string') return false;
  if (m.preTokens !== undefined && typeof m.preTokens !== 'number') return false;
  if (m.postTokens !== undefined && typeof m.postTokens !== 'number') return false;
  if (m.durationMs !== undefined && typeof m.durationMs !== 'number') return false;
  return true;
}

export type QwenMateContentBlock =
  | { type: 'text'; text?: string }
  | { type: 'thinking'; thinking?: string; text?: string }
  | { type: 'tool_use'; id?: string; name?: string; input?: ToolInput }
  | { type: 'image'; src?: string; mediaType?: string; alt?: string }
  | { type: 'attachment'; fileName?: string; mediaType?: string }
  | { type: 'task_notification'; icon: string; summary: string; status: string; detail?: string }
  | { type: 'compact_notification'; headerText: string; items: CompactNotificationItem[] }
  | { type: 'compact_summary'; title: string; content: string; metadata?: CompactSummaryMetadata };

export interface ToolResultBlock {
  type: 'tool_result';
  tool_use_id?: string;
  content?: string | Array<{ type?: string; text?: string }>;
  is_error?: boolean;
  [key: string]: unknown;
}

export type QwenMateContentOrResultBlock = QwenMateContentBlock | ToolResultBlock;

export interface QwenMateRawMessage {
  content?: string | QwenMateContentOrResultBlock[];
  message?: { content?: string | QwenMateContentOrResultBlock[] };
  type?: string;
  /** Origin indicates message source - used to filter synthetic messages */
  origin?: { kind: string };
  isMeta?: boolean;
  toolUseResult?: unknown;
  isCompactSummary?: boolean;
  [key: string]: unknown;
}

/** Represents a single message in the chat conversation. */
export interface QwenMateMessage {
  type: MessageRole;
  content?: string;
  raw?: QwenMateRawMessage | string;
  timestamp?: string;
  isStreaming?: boolean;
  isOptimistic?: boolean;
  /**
   * Runtime-only: numeric turn identifier for streaming assistant isolation.
   * Set by frontend during streaming to distinguish messages from different
   * conversation turns. Messages with different __turnId values should never
   * be merged. Undefined for history messages loaded from JSONL files.
   */
  __turnId?: number;
  /**
   * History turn isolation index (R2-W1-T1 -> R2-W1-T3 contract): every real
   * human user prompt increments this counter (0, 1, 2, ...) and the Java
   * transcript parser stamps it on the user row and every following
   * assistant / tool_result row. Adjacent assistant messages whose turnIndex
   * differs belong to different turns and must never be merged.
   */
  turnIndex?: number;
  [key: string]: unknown;
}

/**
 * Pagination metadata for disk-backed (qwen) history pages, pushed through the
 * `qwenMateHistoryPageInfo` window callback after each `load_qwen_history_page`
 * response. The page's messages themselves arrive through the standard
 * updateMessages / updateMessageTail transport — this payload only carries the
 * turn-window cursor the next request needs.
 */
export interface QwenMateHistoryPageInfo {
  sessionId: string;
  /** First turn of the currently loaded window (0 = the session's first turn). */
  fromTurn: number;
  /** Exclusive end turn of the loaded window; the Java payload may omit it. */
  toTurn?: number;
  totalTurns: number;
  /** Earlier turns remain on disk iff `fromTurn > 0`. */
  hasMore: boolean;
  /**
   * The requested cursor no longer matched the transcript (turns landed after
   * it was computed). The delivered page is the latest one: the transcript is
   * replaced wholesale, never prepended, or every visible message duplicates.
   */
  cursorReset?: boolean;
  /** CLI-derived session title carried by the page, when available. */
  sessionTitle?: string | null;
}

export interface TodoItem {
  id?: string;
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
  /** IDs of tasks that block this task (numeric string format from TaskCreate/TaskUpdate, e.g., "1", "2") */
  blockedBy?: string[];
}

export interface HistorySessionSummary {
  sessionId: string;
  title: string;
  messageCount: number;
  lastTimestamp?: string;
  isFavorited?: boolean;
  favoritedAt?: number;
  provider?: string; // 'qwen' | …
  /** Model used by this session when known (restored on open). */
  model?: string;
  /** Agent name when known. */
  agent?: string;
  fileSize?: number;
  entrypoint?: string; // Session entrypoint: 'cli', 'sdk-cli', 'claude-vscode', etc.
}

export interface HistoryData {
  success: boolean;
  error?: string;
  sessions?: HistorySessionSummary[];
  total?: number;
  favorites?: Record<string, { favoritedAt: number }>;
}

// File changes types
export type { FileChangeStatus, EditOperation, FileChangeSummary } from './fileChanges';

// Subagent types
export type {
  SubagentStatus,
  SubagentInfo,
  SubagentHistoryResponse,
  SubagentStatusSnapshot,
  SubagentStatusesResponse,
  TaskEvent,
  TaskEventMap,
  TaskEventStatus,
} from './subagent';
