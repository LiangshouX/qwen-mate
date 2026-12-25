import { useState, useMemo, useEffect, useRef, useCallback, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { FileChangeSummary } from '../../types';
import { undoFileChanges, sendToJava } from '../../utils/bridge';
import { getFileName } from '../../utils/helpers';
import { AppIcon } from '../common/AppIcon';
import TodoList from './TodoList';
import SubagentList from './SubagentList';
import FileChangesList from './FileChangesList';
import UndoConfirmDialog from './UndoConfirmDialog';
import DiscardAllDialog from './DiscardAllDialog';
import type { TabType, StatusPanelProps } from './types';
import './StatusPanel.less';

// ─────────────────────────────────────────────────────────────────────────────
// Composer pod slot registry
//
// ChatInputBox publishes its stable slot container through a ref callback
// (`setComposerPodSlot`). StatusPanel subscribes via useSyncExternalStore so
// the portal target is always delivered directly from the mounted ref instead
// of being looked up once with document.querySelector on mount.
// ─────────────────────────────────────────────────────────────────────────────
type PodSlotElement = HTMLElement | null;

let sharedPodSlotElement: PodSlotElement = null;
const podSlotSubscribers = new Set<() => void>();

export function getComposerPodSlot(): PodSlotElement {
  return sharedPodSlotElement;
}

export function setComposerPodSlot(element: PodSlotElement): void {
  if (sharedPodSlotElement === element) return;
  sharedPodSlotElement = element;
  podSlotSubscribers.forEach((notify) => notify());
}

export function subscribeComposerPodSlot(listener: () => void): () => void {
  podSlotSubscribers.add(listener);
  return () => {
    podSlotSubscribers.delete(listener);
  };
}

export type StatusPanelComponentProps = StatusPanelProps & {
  /** Explicit portal target (takes precedence over the ref-callback registry). */
  podSlotElement?: PodSlotElement;
};

const StatusPanel = ({
  todos,
  fileChanges,
  subagents,
  subagentHistories,
  currentSessionId,
  currentProvider,
  expanded = true,
  isStreaming = false,
  onUndoFile,
  onDiscardAll,
  onKeepAll,
  podSlotElement,
}: StatusPanelComponentProps) => {
  const { t } = useTranslation();
  const [openPopover, setOpenPopover] = useState<TabType | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const registeredPodSlot = useSyncExternalStore(
    subscribeComposerPodSlot,
    getComposerPodSlot,
    () => null
  );
  const podSlot = podSlotElement !== undefined ? podSlotElement : registeredPodSlot;

  // Undo related state
  const [undoingFile, setUndoingFile] = useState<string | null>(null);
  const [confirmUndoFile, setConfirmUndoFile] = useState<FileChangeSummary | null>(null);

  // Discard All confirmation state
  const [confirmDiscardAll, setConfirmDiscardAll] = useState(false);
  const [isDiscardingAll, setIsDiscardingAll] = useState(false);

  const hasTodos = todos.length > 0;
  const hasFileChanges = fileChanges.length > 0;
  const hasSubagents = subagents.length > 0;
  const hasVisibleItems = hasTodos || hasFileChanges || hasSubagents;

  // Calculate todo stats
  const { completedCount, totalCount, hasInProgressTodo } = useMemo(() => {
    const completed = todos.filter((todo) => todo.status === 'completed').length;
    const inProgress = todos.some((todo) => todo.status === 'in_progress');
    return { completedCount: completed, totalCount: todos.length, hasInProgressTodo: inProgress };
  }, [todos]);

  // Calculate subagent stats
  const { subagentCompletedCount, subagentTotalCount, hasRunningSubagent } = useMemo(() => {
    const completed = subagents.filter((s) => s.status === 'completed').length;
    const running = subagents.some((s) => s.status === 'running');
    return { subagentCompletedCount: completed, subagentTotalCount: subagents.length, hasRunningSubagent: running };
  }, [subagents]);

  // Calculate total file changes stats
  const { totalAdditions, totalDeletions } = useMemo(() => {
    return fileChanges.reduce(
      (acc, file) => ({
        totalAdditions: acc.totalAdditions + file.additions,
        totalDeletions: acc.totalDeletions + file.deletions,
      }),
      { totalAdditions: 0, totalDeletions: 0 }
    );
  }, [fileChanges]);

  // Close popover when collapsed — render-time adjustment (self-bounding).
  // The empty-data skeleton stays mounted while expanded (R2-D2=A).
  if (!expanded && openPopover !== null) {
    setOpenPopover(null);
  }

  // Close popover when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        setOpenPopover(null);
      }
    };

    if (openPopover) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [openPopover]);

  const handleTabClick = useCallback((tab: TabType) => {
    setOpenPopover((prev) => (prev === tab ? null : tab));
  }, []);

  // Undo handlers
  const handleUndoClick = useCallback((fileChange: FileChangeSummary) => {
    setConfirmUndoFile(fileChange);
  }, []);

  const handleConfirmUndo = useCallback(() => {
    if (!confirmUndoFile) return;

    const { filePath, operations } = confirmUndoFile;
    const safeStatus = confirmUndoFile.status === 'A' ? 'A' : 'M';

    setUndoingFile(filePath);
    setConfirmUndoFile(null);

    const ops = operations.map((op) => ({
      oldString: op.oldString,
      newString: op.newString,
      replaceAll: op.replaceAll,
    }));

    undoFileChanges(filePath, safeStatus, ops);
  }, [confirmUndoFile]);

  const handleCancelUndo = useCallback(() => {
    setConfirmUndoFile(null);
  }, []);

  // Discard All handlers
  const handleDiscardAllClick = useCallback(() => {
    setConfirmDiscardAll(true);
  }, []);

  const handleConfirmDiscardAll = useCallback(() => {
    if (fileChanges.length === 0) return;

    setIsDiscardingAll(true);
    setConfirmDiscardAll(false);

    const files = fileChanges.map((fc) => ({
      filePath: fc.filePath,
      status: fc.status === 'A' ? 'A' : 'M',
      operations: fc.operations.map((op) => ({
        oldString: op.oldString,
        newString: op.newString,
        replaceAll: op.replaceAll,
      })),
    }));

    sendToJava('undo_all_file_changes', { files });
  }, [fileChanges]);

  const handleCancelDiscardAll = useCallback(() => {
    setConfirmDiscardAll(false);
  }, []);

  // Keep All handler
  const handleKeepAllClick = useCallback(() => {
    onKeepAll?.();
    window.addToast?.(t('statusPanel.keepAllSuccess'), 'success');
  }, [onKeepAll, t]);

  // Register undo result callback
  useEffect(() => {
    const handleUndoResult = (resultJson: string) => {
      try {
        const result = JSON.parse(resultJson);
        setUndoingFile(null);

        if (result.success) {
          onUndoFile?.(result.filePath);
          window.addToast?.(
            t('statusPanel.undoSuccess', { fileName: getFileName(result.filePath) }),
            'success'
          );
        } else {
          window.addToast?.(
            t('statusPanel.undoFailed', { error: result.error || 'Unknown error' }),
            'error'
          );
        }
      } catch {
        // JSON parse failed, reset state silently
        setUndoingFile(null);
      }
    };

    window.onUndoFileResult = handleUndoResult;
    return () => {
      delete window.onUndoFileResult;
    };
  }, [onUndoFile, t]);

  // Register batch undo result callback
  useEffect(() => {
    const handleUndoAllResult = (resultJson: string) => {
      try {
        const result = JSON.parse(resultJson);
        setIsDiscardingAll(false);

        if (result.success) {
          onDiscardAll?.();
          window.addToast?.(t('statusPanel.discardAllSuccess'), 'success');
        } else {
          window.addToast?.(
            t('statusPanel.discardAllFailed', { error: result.error || 'Unknown error' }),
            'error'
          );
        }
      } catch {
        // JSON parse failed, reset state silently
        setIsDiscardingAll(false);
      }
    };

    window.onUndoAllFileResult = handleUndoAllResult;
    return () => {
      delete window.onUndoAllFileResult;
    };
  }, [onDiscardAll, t]);

  if (!expanded) {
    return null;
  }

  const renderPopoverContent = () => {
    switch (openPopover) {
      case 'todo':
        return hasTodos
          ? <TodoList todos={todos} isStreaming={isStreaming} />
          : <div className="status-panel-empty status-panel-empty--hint" role="status">{t('statusPanel.emptyTodos')}</div>;
      case 'subagent':
        return hasSubagents
          ? <SubagentList subagents={subagents} histories={subagentHistories} currentSessionId={currentSessionId} currentProvider={currentProvider} isStreaming={isStreaming} />
          : <div className="status-panel-empty status-panel-empty--hint" role="status">{t('statusPanel.emptySubagents')}</div>;
      case 'files':
        return hasFileChanges
          ? (
            <FileChangesList
              fileChanges={fileChanges}
              undoingFile={undoingFile}
              isDiscardingAll={isDiscardingAll}
              onUndoClick={handleUndoClick}
              onDiscardAllClick={handleDiscardAllClick}
              onKeepAllClick={handleKeepAllClick}
            />
          )
          : <div className="status-panel-empty status-panel-empty--hint" role="status">{t('statusPanel.emptyEdits')}</div>;
      default:
        return null;
    }
  };

  const panel = (
    <div
      className={`status-panel${podSlot ? ' status-panel--pod' : ''}${hasVisibleItems ? '' : ' status-panel--silent'}`}
      ref={popoverRef}
      data-status-panel-silent={hasVisibleItems ? undefined : 'true'}
    >
      {/* Tab Header — always present while expanded (silent skeleton on empty data) */}
      <div className="status-panel-tabs" role="tablist" aria-label={t('statusPanel.tasksTab')}>
        {/* Todo Tab */}
        <button
          type="button"
          role="tab"
          data-tab="todo"
          aria-selected={openPopover === 'todo'}
          aria-expanded={openPopover === 'todo'}
          className={`status-panel-tab status-panel-tab--todo ${openPopover === 'todo' ? 'active' : ''} ${hasTodos ? 'has-data' : 'is-empty'}`}
          onClick={() => handleTabClick('todo')}
        >
          <AppIcon name="List" size={14} className="status-panel-tab-icon" aria-hidden="true" />
          <span className="tab-label">
            {t('statusPanel.tasksTab')}
          </span>
          {hasTodos && (
            <span className="tab-progress">
              {completedCount}/{totalCount}
            </span>
          )}
          {isStreaming && hasInProgressTodo && (
            <AppIcon name="LoaderCircle" size={12} className="status-panel-tab-loading" aria-hidden="true" />
          )}
        </button>

        {/* Subagent Tab */}
        <button
          type="button"
          role="tab"
          data-tab="subagent"
          aria-selected={openPopover === 'subagent'}
          aria-expanded={openPopover === 'subagent'}
          className={`status-panel-tab status-panel-tab--subagent ${openPopover === 'subagent' ? 'active' : ''} ${hasSubagents ? 'has-data' : 'is-empty'}`}
          onClick={() => handleTabClick('subagent')}
        >
          <AppIcon name="Bot" size={14} className="status-panel-tab-icon" aria-hidden="true" />
          <span className="tab-label">{t('statusPanel.subagentTab')}</span>
          {hasSubagents && (
            <span className="tab-progress">
              {subagentCompletedCount}/{subagentTotalCount}
            </span>
          )}
          {isStreaming && hasRunningSubagent && (
            <AppIcon name="LoaderCircle" size={12} className="status-panel-tab-loading" aria-hidden="true" />
          )}
        </button>

        {/* File Changes Tab */}
        <button
          type="button"
          role="tab"
          data-tab="files"
          aria-selected={openPopover === 'files'}
          aria-expanded={openPopover === 'files'}
          className={`status-panel-tab status-panel-tab--files ${openPopover === 'files' ? 'active' : ''} ${hasFileChanges ? 'has-data' : 'is-empty'}`}
          onClick={() => handleTabClick('files')}
        >
          <AppIcon name="FilePenLine" size={14} className="status-panel-tab-icon" aria-hidden="true" />
          <span className="tab-label">{t('statusPanel.editsTab')}</span>
          {hasFileChanges && (
            <span className="tab-stats">
              <span className="stat-additions">+{totalAdditions}</span>
              <span className="stat-deletions">-{totalDeletions}</span>
            </span>
          )}
        </button>
      </div>

      {/* Popover Content */}
      {openPopover && (
        <div className="status-panel-popover">
          {renderPopoverContent()}
        </div>
      )}

      {/* Dialogs */}
      <UndoConfirmDialog
        fileChange={confirmUndoFile}
        onConfirm={handleConfirmUndo}
        onCancel={handleCancelUndo}
      />
      <DiscardAllDialog
        visible={confirmDiscardAll}
        onConfirm={handleConfirmDiscardAll}
        onCancel={handleCancelDiscardAll}
      />
    </div>
  );

  return podSlot ? createPortal(panel, podSlot) : panel;
};

export default StatusPanel;
