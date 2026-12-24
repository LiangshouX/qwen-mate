import { createContext, useContext } from 'react';
import type { ToolInput, ToolResultBlock } from '../../types';
import { useIsToolDenied } from '../../hooks/useIsToolDenied';
import { stripAnsi } from '../../utils/stripAnsi';

export type ToolExecutionStatus = 'running' | 'completed' | 'error' | 'interrupted';

/**
 * Whether the surrounding assistant message is actively streaming. Provided
 * by GroupedBlocksRenderer so tool blocks without an explicit prop can still
 * distinguish live execution (`running`) from settled history (`interrupted`).
 */
export const ToolStreamingContext = createContext<boolean>(false);

export function useToolStreaming(): boolean {
  return useContext(ToolStreamingContext);
}

/**
 * Settled-turn tool status rule:
 *   result ? (result.is_error ? 'error' : 'completed')
 *          : (isStreaming ? 'running' : 'interrupted')
 * A denied tool call keeps the existing explicit error terminal state.
 */
export function resolveToolExecutionStatus(args: {
  result?: ToolResultBlock | null;
  isStreaming: boolean;
  isDenied?: boolean;
}): ToolExecutionStatus {
  const { result, isStreaming, isDenied = false } = args;
  if (isDenied) return 'error';
  if (result) return result.is_error === true ? 'error' : 'completed';
  return isStreaming ? 'running' : 'interrupted';
}

/** Map execution status to the rendered indicator class (running keeps pending spinner). */
export function toolStatusClass(status: ToolExecutionStatus): string {
  switch (status) {
    case 'running':
      return 'pending';
    case 'completed':
      return 'completed';
    case 'error':
      return 'error';
    case 'interrupted':
      return 'interrupted';
  }
}

interface UseBashToolStateArgs {
  input?: ToolInput;
  result?: ToolResultBlock | null;
  toolId?: string;
  /** Explicit override for the message-level streaming flag (context otherwise). */
  isStreaming?: boolean;
}

export function useBashToolState({ input, result, toolId, isStreaming }: UseBashToolStateArgs) {
  const isDenied = useIsToolDenied(toolId);
  const contextStreaming = useToolStreaming();
  const effectiveStreaming = isStreaming ?? contextStreaming;

  const command = typeof input?.command === 'string' ? input.command : '';
  const description = typeof input?.description === 'string' ? input.description : '';

  const status = resolveToolExecutionStatus({
    result,
    isStreaming: effectiveStreaming,
    isDenied,
  });
  // Denied tools and is_error results are terminal error states; both keep
  // the historical isCompleted=true contract so header styling stays stable.
  const isError = status === 'error';
  const isCompleted = status === 'completed' || (isError && (result != null || isDenied));
  const isInterrupted = status === 'interrupted';
  const statusClass = toolStatusClass(status);

  let output = '';

  if (result) {
    const content = result.content;
    if (typeof content === 'string') {
      output = content;
    } else if (Array.isArray(content)) {
      output = content.map((block) => block.text ?? '').join('\n');
    }
    output = stripAnsi(output);
  }

  return { command, description, isCompleted, isError, isInterrupted, status, statusClass, output };
}
