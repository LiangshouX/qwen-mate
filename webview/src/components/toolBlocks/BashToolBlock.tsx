import { memo, useState } from 'react';
import type { ToolInput, ToolResultBlock } from '../../types';
import BashToolHeader from './BashToolHeader';
import BashToolDetails from './BashToolDetails';
import { useBashToolState } from './useBashToolState';
import { CollapsibleRegion } from '../common/CollapsibleRegion';

interface BashToolBlockProps {
  name?: string;
  input?: ToolInput;
  result?: ToolResultBlock | null;
  /** Unique ID of the tool call, used to determine if the user denied permission */
  toolId?: string;
  /** Explicit override for the message-level streaming flag (context otherwise). */
  isStreaming?: boolean;
}

const BashToolBlock = memo(function BashToolBlock({ input, result, toolId, isStreaming }: BashToolBlockProps) {
  const [expanded, setExpanded] = useState(false);
  const {
    command,
    description,
    isCompleted,
    isError,
    isInterrupted,
    output,
  } = useBashToolState({ input, result, toolId, isStreaming });

  if (!input) {
    return null;
  }

  if (!command.trim() && !description.trim()) return null;

  return (
    <div className={`task-container tool-timeline-row${isInterrupted ? ' is-interrupted' : ''}`}>
      <BashToolHeader
        expanded={expanded}
        onToggle={() => setExpanded((prev) => !prev)}
        description={description}
        isError={isError}
        isCompleted={isCompleted}
        isInterrupted={isInterrupted}
      />

      <CollapsibleRegion
        expanded={expanded}
        durationMs={220}
        className="bash-details-region"
      >
        <BashToolDetails command={command} output={output} isError={isError} />
      </CollapsibleRegion>
    </div>
  );
});

export default BashToolBlock;
