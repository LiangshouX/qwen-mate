import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { HistoryData, HistorySessionSummary } from '../../types';
import { sendBridgeEvent } from '../../utils/bridge';
import { copyToClipboard } from '../../utils/copyUtils';
import { HistoryListItem } from './HistoryListItem';
import { HistoryHeader } from './HistoryHeader';
import { HistoryBackButton } from './HistoryBackButton';
import { HistorySessionList } from './HistorySessionList';
import { HistoryConfirmDialogs } from './HistoryConfirmDialogs';
import { HistoryLoadingState, HistoryErrorState } from './HistoryStatusView';
import { useHistorySessions } from './useHistorySessions';
import { useHistorySelection } from './useHistorySelection';
import { useRunningSessions } from '../../utils/runningSessions';

// Deep search timeout (milliseconds)
const DEEP_SEARCH_TIMEOUT_MS = 30000;

const ROOT_STYLE: React.CSSProperties = {
  height: '100%',
  display: 'flex',
  flexDirection: 'column',
};

interface HistoryViewProps {
  historyData: HistoryData | null;
  currentProvider?: string; // Current provider (qwen)
  onLoadSession: (sessionId: string, provider?: string, model?: string, agent?: string) => void;
  onDeleteSession: (sessionId: string) => void; // Delete session callback
  onDeleteSessions: (sessionIds: string[]) => void; // Batch delete sessions callback
  onExportSession: (sessionId: string, title: string) => void; // Export session callback
  onToggleFavorite: (sessionId: string) => void; // Toggle favorite callback
  onUpdateTitle: (sessionId: string, newTitle: string) => void; // Update title callback
  onBack?: () => void; // Exit history view callback
}

const HistoryView = ({ historyData, currentProvider, onLoadSession, onDeleteSession, onDeleteSessions, onExportSession, onToggleFavorite, onUpdateTitle, onBack }: HistoryViewProps) => {
  const { t } = useTranslation();
  const runningSessions = useRunningSessions();
  const [viewportHeight, setViewportHeight] = useState(() => window.innerHeight || 600);
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null); // Session ID pending deletion
  const [inputValue, setInputValue] = useState(''); // Immediate value of search input
  const [searchQuery, setSearchQuery] = useState(''); // Actual search keyword (debounced)
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null); // Session ID being edited
  const [editingTitle, setEditingTitle] = useState(''); // Title content being edited
  const [isDeepSearching, setIsDeepSearching] = useState(false); // Deep search in-progress state
  const deepSearchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null); // Deep search timeout timer
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null); // Copy status timeout timer
  const [copiedSessionId, setCopiedSessionId] = useState<string | null>(null); // Track which session ID was copied
  const [copyFailedSessionId, setCopyFailedSessionId] = useState<string | null>(null); // Track which session ID copy failed

  const { sessions, infoBar } = useHistorySessions(historyData, searchQuery, t);
  const {
    isSelectionMode,
    selectedSessionIds,
    selectedCount,
    allVisibleSelected,
    isDeletingSelected,
    enterSelectionMode,
    exitSelectionMode,
    toggleSessionSelection,
    toggleSelectAllVisible,
    confirmDeleteSelected,
    startDeleteSelected,
    cancelDeleteSelected,
  } = useHistorySelection(sessions, onDeleteSessions);

  // Clean up all timeout timers on unmount
  useEffect(() => {
    return () => {
      if (deepSearchTimeoutRef.current) {
        clearTimeout(deepSearchTimeoutRef.current);
        deepSearchTimeoutRef.current = null;
      }
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current);
        copyTimeoutRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const handleResize = () => setViewportHeight(window.innerHeight || 600);
    window.addEventListener('resize', handleResize, { passive: true });
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Debounce: update search keyword 300ms after input stops
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearchQuery(inputValue);
    }, 300);

    return () => clearTimeout(timer);
  }, [inputValue]);

  // When history data content updates, stop deep search state and clean up timeout timer.
  // Depend on stable content fields so an existing history list refresh also clears the spinner.
  useEffect(() => {
    if (historyData) {
      clearTimeout(deepSearchTimeoutRef.current ?? undefined);
      deepSearchTimeoutRef.current = null;
      setIsDeepSearching(false);
    }
  }, [historyData?.success, historyData?.total, historyData?.sessions]);

  const handleDeleteRequest = useCallback((sessionId: string) => {
    setDeletingSessionId(sessionId);
  }, []);

  const handleExportRequest = useCallback((sessionId: string, title: string) => {
    onExportSession(sessionId, title);
  }, [onExportSession]);

  const handleFavoriteRequest = useCallback((sessionId: string) => {
    onToggleFavorite(sessionId);
  }, [onToggleFavorite]);

  const confirmDelete = useCallback(() => {
    if (deletingSessionId) {
      onDeleteSession(deletingSessionId);
      setDeletingSessionId(null);
    }
  }, [deletingSessionId, onDeleteSession]);

  const cancelDelete = useCallback(() => {
    setDeletingSessionId(null);
  }, []);

  const handleEditStart = useCallback((sessionId: string, currentTitle: string) => {
    setEditingSessionId(sessionId);
    setEditingTitle(currentTitle);
  }, []);

  const handleEditSave = useCallback((sessionId: string, title: string) => {
    const trimmedTitle = title.trim();

    if (!trimmedTitle) {
      return; // Title cannot be empty
    }

    if (trimmedTitle.length > 50) {
      return;
    }

    onUpdateTitle(sessionId, trimmedTitle);
    setEditingSessionId(null);
    setEditingTitle('');
  }, [onUpdateTitle]);

  const handleEditCancel = useCallback(() => {
    setEditingSessionId(null);
    setEditingTitle('');
  }, []);

  const handleCopySessionId = useCallback(async (sessionId: string) => {
    if (copyTimeoutRef.current) {
      clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = null;
    }
    const success = await copyToClipboard(sessionId);
    if (success) {
      setCopiedSessionId(sessionId);
      setCopyFailedSessionId(null);
    } else {
      setCopyFailedSessionId(sessionId);
      setCopiedSessionId(null);
    }
    copyTimeoutRef.current = setTimeout(() => {
      setCopiedSessionId(null);
      setCopyFailedSessionId(null);
      copyTimeoutRef.current = null;
    }, 2000);
  }, []);

  const handleItemClick = useCallback((session: HistorySessionSummary, isEditing: boolean) => {
    if (isSelectionMode) {
      toggleSessionSelection(session.sessionId);
      return;
    }
    if (!isEditing) {
      onLoadSession(session.sessionId, session.provider, session.model, session.agent);
    }
  }, [isSelectionMode, toggleSessionSelection, onLoadSession]);

  const handleDeepSearch = useCallback(() => {
    if (isDeepSearching) return;

    sendBridgeEvent('deep_search_history', currentProvider || 'qwen');

    clearTimeout(deepSearchTimeoutRef.current ?? undefined);

    deepSearchTimeoutRef.current = setTimeout(() => {
      setIsDeepSearching(false);
      deepSearchTimeoutRef.current = null;
    }, DEEP_SEARCH_TIMEOUT_MS);

    setIsDeepSearching(true);
  }, [isDeepSearching, currentProvider]);

  const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setInputValue(e.target.value);
  }, []);

  useEffect(() => {
    if (!onBack) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (editingSessionId || deletingSessionId || isSelectionMode) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      event.preventDefault();
      onBack();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onBack, editingSessionId, deletingSessionId, isSelectionMode]);

  if (!historyData) {
    return (
      <div style={ROOT_STYLE}>
        {onBack ? (
          <div className="history-back-bar">
            <HistoryBackButton onBack={onBack} t={t} />
          </div>
        ) : null}
        <HistoryLoadingState t={t} />
      </div>
    );
  }

  if (!historyData.success) {
    return (
      <div style={ROOT_STYLE}>
        {onBack ? (
          <div className="history-back-bar">
            <HistoryBackButton onBack={onBack} t={t} />
          </div>
        ) : null}
        <HistoryErrorState error={historyData.error} t={t} />
      </div>
    );
  }

  const renderHistoryItem = (session: HistorySessionSummary) => {
    const runningEntry = runningSessions[session.sessionId];
    return (
      <HistoryListItem
        key={`${session.sessionId}-${session.lastTimestamp ?? '0'}`}
        session={session}
        isEditing={editingSessionId === session.sessionId}
        isSelected={selectedSessionIds.has(session.sessionId)}
        isSelectionMode={isSelectionMode}
        isCopied={copiedSessionId === session.sessionId}
        isCopyFailed={copyFailedSessionId === session.sessionId}
        isRunning={Boolean(runningEntry)}
        runningTabName={runningEntry?.tabName}
        editingTitle={editingSessionId === session.sessionId ? editingTitle : ''}
        searchQuery={searchQuery}
        t={t}
        onItemClick={handleItemClick}
        onSelectionToggle={toggleSessionSelection}
        onEditStart={handleEditStart}
        onEditSave={handleEditSave}
        onEditCancel={handleEditCancel}
        onEditTitleChange={setEditingTitle}
        onExport={handleExportRequest}
        onDelete={handleDeleteRequest}
        onFavorite={handleFavoriteRequest}
        onCopySessionId={handleCopySessionId}
      />
    );
  };

  const listHeight = Math.max(240, viewportHeight - 118);

  return (
    <div style={ROOT_STYLE}>
      <HistoryHeader
        isSelectionMode={isSelectionMode}
        selectedCount={selectedCount}
        infoBar={infoBar}
        allVisibleSelected={allVisibleSelected}
        visibleCount={sessions.length}
        isDeepSearching={isDeepSearching}
        inputValue={inputValue}
        t={t}
        onBack={onBack}
        onEnterSelectionMode={enterSelectionMode}
        onExitSelectionMode={exitSelectionMode}
        onToggleSelectAllVisible={toggleSelectAllVisible}
        onStartDeleteSelected={startDeleteSelected}
        onDeepSearch={handleDeepSearch}
        onInputChange={handleInputChange}
      />
      <HistorySessionList
        sessions={sessions}
        height={listHeight}
        renderItem={renderHistoryItem}
        searchQuery={searchQuery}
        t={t}
      />
      <HistoryConfirmDialogs
        deletingSessionId={deletingSessionId}
        isDeletingSelected={isDeletingSelected}
        selectedCount={selectedCount}
        t={t}
        onCancelDelete={cancelDelete}
        onConfirmDelete={confirmDelete}
        onCancelDeleteSelected={cancelDeleteSelected}
        onConfirmDeleteSelected={confirmDeleteSelected}
      />
    </div>
  );
};

export default HistoryView;
