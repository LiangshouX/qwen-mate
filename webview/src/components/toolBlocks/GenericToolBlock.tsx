import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ToolInput, ToolResultBlock } from '../../types';
import { openFile } from '../../utils/bridge';
import { AppIcon } from '../common/AppIcon';
import ToolDetailsAccordion from './ToolDetailsAccordion';
import ToolSummarySection from './ToolSummarySection';
import { useGenericToolState } from './useGenericToolState';

interface GenericToolBlockProps {
  name?: string;
  input?: ToolInput;
  result?: ToolResultBlock | null;
  /** Unique ID of the tool call, used to determine if the user denied permission */
  toolId?: string;
  /** Explicit override for the message-level streaming flag (context otherwise). */
  isStreaming?: boolean;
}

/** Map the normalized tool name to a Lucide vector icon for the timeline row. */
function resolveTimelineIcon(lowerName: string): string {
  if (/(bash|shell|exec|terminal)/.test(lowerName)) return 'Terminal';
  if (/(grep|glob|search|find)/.test(lowerName)) return 'Search';
  if (/(edit|write|patch|replace|strreplace)/.test(lowerName)) return 'FilePenLine';
  if (/read/.test(lowerName)) return 'FileText';
  if (/(web|fetch)/.test(lowerName)) return 'Globe';
  if (lowerName === 'agent' || lowerName === 'spawn_agent') return 'Bot';
  if (lowerName === 'task') return 'List';
  return 'Wrench';
}

const GenericToolBlock = memo(function GenericToolBlock({ name, input, result, toolId, isStreaming }: GenericToolBlockProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  // Hook order is load-bearing (useTranslation → useState → useIsToolDenied →
  // useResolvedFileLinkTooltip): useGenericToolState wraps the latter two and
  // must stay above the early returns.
  const {
    lowerName,
    target,
    isInterrupted,
    statusClass,
    displayName,
    summary,
    otherParams,
    patchFiles,
    resultImages,
    hasExpandableContent,
    isDirectoryPath,
    lineInfo,
    fileIconSvg,
    effectiveIsFile,
    fileLinkTooltip,
  } = useGenericToolState({ t, name, input, result, toolId, isStreaming });

  // Ignore write_stdin tool - it's waiting for previous command result
  if (lowerName === 'write_stdin') {
    return null;
  }

  if (!input) {
    return null;
  }

  const handleFileClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (target) {
      openFile(target.openPath, lineInfo.start, lineInfo.end);
    }
  };

  const headerStyle: React.CSSProperties = {
    cursor: hasExpandableContent ? 'pointer' : 'default',
  };

  return (
    <div className={`task-container tool-timeline-row${isInterrupted ? ' is-interrupted' : ''}`}>
      <div
        className="task-header"
        onClick={hasExpandableContent ? () => setExpanded((prev) => !prev) : undefined}
        style={headerStyle}
      >
        <div className="task-title-section">
          <span className="tool-timeline-icon tool-title-icon" aria-hidden="true">
            <AppIcon name={resolveTimelineIcon(lowerName)} size={14} />
          </span>

          <span className="tool-title-text">
            {displayName}
          </span>
          <ToolSummarySection
            summary={summary}
            patchFiles={patchFiles}
            effectiveIsFile={!!effectiveIsFile}
            isDirectoryPath={isDirectoryPath}
            fileLinkTooltip={fileLinkTooltip}
            onFileClick={handleFileClick}
            fileIconSvg={fileIconSvg}
            lineInfo={lineInfo}
            resultImagesCount={resultImages.length}
          />
        </div>

        <div
          className={`tool-status-indicator ${statusClass}`}
          title={isInterrupted ? t('tools.status.interrupted') : undefined}
        />
      </div>
      {hasExpandableContent && (
        <ToolDetailsAccordion
          expanded={expanded}
          otherParams={otherParams}
          resultImages={resultImages}
        />
      )}
    </div>
  );
});

export default GenericToolBlock;
