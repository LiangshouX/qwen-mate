import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ToolInput, ToolResultBlock } from '../../types';
import { CollapsibleRegion } from '../common/CollapsibleRegion';
import { AppIcon } from '../common/AppIcon';
import TaskExecutionHeader from './TaskExecutionHeader';
import TaskExecutionDetails from './TaskExecutionDetails';
import { useTaskExecutionState } from './useTaskExecutionState';

interface TaskExecutionBlockProps {
  name?: string;
  input?: ToolInput;
  result?: ToolResultBlock | null;
  toolId?: string;
  isStreaming?: boolean;
}

const TaskExecutionBlock = memo(function TaskExecutionBlock({ name, input, result, toolId, isStreaming }: TaskExecutionBlockProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const state = useTaskExecutionState({ name, input, result, toolId, expanded, isStreaming });

  if (!input) {
    return null;
  }

  return (
    <div
      className={`task-container tool-timeline-row has-timeline-glyph${state.isInterrupted ? ' is-interrupted' : ''}`}
      title={state.isInterrupted ? t('tools.status.interrupted') : undefined}
    >
      <span className="tool-timeline-glyph" aria-hidden="true">
        <AppIcon name="Bot" size={14} />
      </span>
      <TaskExecutionHeader
        name={name}
        expanded={expanded}
        onToggle={() => setExpanded((prev) => !prev)}
        isSpawnAgent={state.isSpawnAgent}
        identityLabel={state.identityLabel}
        modelSummary={state.modelSummary}
        shortAgentId={state.shortAgentId}
        descriptionText={state.descriptionText}
        isError={state.isError}
        isCompleted={state.isCompleted}
      />

      {expanded && (
        <CollapsibleRegion expanded={expanded} durationMs={220} className="task-details-region">
          <TaskExecutionDetails
            spawnMeta={state.spawnMeta}
            isSpawnAgent={state.isSpawnAgent}
            isAgentTool={state.isAgentTool}
            detailAgentId={state.detailAgentId}
            detailDurationMs={state.detailDurationMs}
            detailTokens={state.detailTokens}
            detailToolUseCount={state.detailToolUseCount}
            detailResultText={state.detailResultText}
            promptText={state.promptText}
            rest={state.rest}
            history={state.history}
            canLoad={state.canLoad}
          />
        </CollapsibleRegion>
      )}
    </div>
  );
});

export default TaskExecutionBlock;
