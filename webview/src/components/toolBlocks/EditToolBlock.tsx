import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ToolInput, ToolResultBlock } from '../../types';
import { CollapsibleRegion } from '../common/CollapsibleRegion';
import { AppIcon } from '../common/AppIcon';
import EditToolGroupBlock from './EditToolGroupBlock';
import EditDiffTopBar from './EditDiffTopBar';
import EditFileHeader from './EditFileHeader';
import EditDiffView from './EditDiffView';
import GenericToolBlock from './GenericToolBlock';
import { useEditToolState } from './useEditToolState';

/** A single edit tool call within a (possibly batched) edit group. */
export interface EditToolItem {
  name?: string;
  input?: ToolInput;
  result?: ToolResultBlock | null;
  /** Unique ID of the tool call, used to determine if the user denied permission */
  toolId?: string;
}

interface EditToolBlockProps {
  /** One or more edit tool calls. A single item renders the inline-diff view;
      multiple items delegate to EditToolGroupBlock. Routing both cases through
      this one component keeps the instance (and its state) alive as edits
      stream in 1 -> 2 -> ..., so the transition no longer unmounts the block. */
  items: EditToolItem[];
  /** Denied/interrupted tool ids, forwarded to the grouped view so batch rows
      finalize out of "pending" instead of spinning forever. */
  deniedToolIds?: Set<string>;
  /** Explicit override for the message-level streaming flag (context otherwise). */
  isStreaming?: boolean;
}

const ROOT_STYLE: React.CSSProperties = { margin: '4px 0' };

const TASK_CONTAINER_STYLE: React.CSSProperties = { margin: 0 };

const EditToolBlock = memo(function EditToolBlock({ items, deniedToolIds, isStreaming }: EditToolBlockProps) {
  const { t } = useTranslation();
  // All hooks live in useEditToolState (called unconditionally for any item
  // count), so the component instance - and its state - is preserved when the
  // item count crosses from 1 to many; React reuses this instance and only
  // swaps the rendered subtree instead of unmounting EditToolBlock.
  const {
    expanded,
    setExpanded,
    name,
    result,
    toolId,
    normalizedInput,
    target,
    filePath,
    oldString,
    newString,
    diff,
    isError,
    isCompleted,
    isInterrupted,
    effectiveStreaming,
    lineInfo,
    extraEditCount,
  } = useEditToolState(items, isStreaming);

  // Multiple edits: delegate to the grouped list view. This return sits after
  // the hook call above, so the component instance (and its state) survives
  // the 1 -> N transition.
  if (items.length > 1) {
    const hasUnsettledSettledItem = !effectiveStreaming && items.some(
      (item) => !item.result && !(item.toolId && window.__deniedToolIds?.has(item.toolId)),
    );
    return (
      <div
        className={`tool-interrupted-scope${hasUnsettledSettledItem ? ' is-interrupted' : ''}`}
        title={hasUnsettledSettledItem ? t('tools.status.interrupted') : undefined}
      >
        <EditToolGroupBlock items={items} deniedToolIds={deniedToolIds} />
      </div>
    );
  }

  if (!normalizedInput) {
    return null;
  }

  if (!oldString && !newString) {
    return <GenericToolBlock name={name} input={normalizedInput} result={result} toolId={toolId} isStreaming={isStreaming} />;
  }

  return (
    <div
      style={ROOT_STYLE}
      className={isInterrupted ? 'is-interrupted' : undefined}
      title={isInterrupted ? t('tools.status.interrupted') : undefined}
    >
      {/* Top Row: Buttons (Right aligned) */}
      <EditDiffTopBar
        filePath={filePath}
        oldString={oldString}
        newString={newString}
        fileName={target?.cleanFileName ?? filePath}
      />

      <div
        className={`task-container tool-timeline-row has-timeline-glyph${isInterrupted ? ' is-interrupted' : ''}`}
        style={TASK_CONTAINER_STYLE}
      >
        <span className="tool-timeline-glyph" aria-hidden="true">
          <AppIcon name="FilePenLine" size={14} />
        </span>
        <EditFileHeader
          filePath={filePath}
          displayPath={target?.displayPath || filePath}
          target={target}
          lineInfo={lineInfo}
          extraEditCount={extraEditCount}
          additions={diff.additions}
          deletions={diff.deletions}
          isError={isError}
          isCompleted={isCompleted}
          onToggle={() => setExpanded((prev) => !prev)}
        />

        <CollapsibleRegion expanded={expanded} durationMs={220} className="edit-details-region">
          <EditDiffView diff={diff} />
        </CollapsibleRegion>
      </div>
    </div>
  );
});

export default EditToolBlock;
