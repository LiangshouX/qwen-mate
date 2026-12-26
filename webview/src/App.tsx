import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useThemeInit,
  useContextActions,
  useModelProviderState,
} from './hooks';
import type { MessageListRevealHandle } from './components/ConversationSearch/types';
import { ToastContainer } from './components/Toast';
import { AppHeader } from './components/AppHeader';
import { AppSettingsOverlay } from './components/AppSettingsOverlay';
import { AppChatArea } from './components/AppChatArea';
import { AppDialogMounts } from './components/AppDialogMounts';
import HistoryView from './components/history/HistoryView';
import { useUIState } from './contexts/UIStateContext';
import { useSession } from './contexts/SessionContext';
import { DEFAULT_PERMISSION_DIALOG_TIMEOUT_SECONDS } from './utils/permissionDialogTimeout';
import { forceWebviewRepaint } from './utils/forceWebviewRepaint';
import { useOsrPortalRepaintGuard } from './utils/osrPortalRepaintGuard';
import { createApplyHistoryModel } from './applyHistoryModel';
import { useAppGlobalEffects } from './useAppGlobalEffects';
import { useAppChatController } from './useAppChatController';

const CHAT_SHELL_STYLE: React.CSSProperties = {
  display: 'flex',
  flex: 1,
  minHeight: 0,
  flexDirection: 'column',
  overflow: 'hidden',
};

const HIDDEN_CHAT_SHELL_STYLE: React.CSSProperties = {
  ...CHAT_SHELL_STYLE,
  visibility: 'hidden',
  pointerEvents: 'none',
};

const VIEW_OVERLAY_STYLE: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 100,
  isolation: 'isolate',
  background: 'var(--bg-canvas)',
  display: 'flex',
  flexDirection: 'column',
  opacity: 1,
  transition: 'opacity 150ms ease',
  animation: 'qm-view-overlay-fade-in 150ms ease-out',
};

const App = () => {
  const { t } = useTranslation();

  // Toast queue + current view drive the top-level layout regions below;
  // everything else from UIStateContext is consumed inside the extracted
  // components/hooks (same convention as ChatScreen / AppDialogs).
  const { toasts, dismissToast, currentView, setCurrentView, addToast } = useUIState();
  const { historyData } = useSession();

  // ── Permission dialog timeout (synced with backend config) ──
  const [permissionDialogTimeoutSeconds, setPermissionDialogTimeoutSeconds] = useState(DEFAULT_PERMISSION_DIALOG_TIMEOUT_SECONDS);

  // StatusPanel collapse state — kept in App.tsx because forceStatusUpdate is
  // intentionally local: a tiny re-render trigger paired with userCollapsedRef.
  const userCollapsedRef = useRef(false);
  const [, forceStatusUpdate] = useState(0);

  // Message anchor node registry for anchor rail navigation
  const messageNodeMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const [anchorCollapsedCount, setAnchorCollapsedCount] = useState(0);
  const handleMessageNodeRef = useCallback((id: string, node: HTMLDivElement | null) => {
    if (node) { messageNodeMapRef.current.set(id, node); }
    else { messageNodeMapRef.current.delete(id); }
  }, []);

  // Imperative handle for the in-page search panel to expand collapsed earlier messages.
  const messageListRef = useRef<MessageListRevealHandle | null>(null);

  // ── Theme & context actions ──
  useThemeInit();
  useContextActions();

  // ── OSR portal repaint guard: any modal scrim / floating layer that unmounts
  // triggers a coalesced repaint pulse so JCEF OSR drops stale framebuffer
  // regions (prevents ghosting/tearing after full-screen overlays close) ──
  useOsrPortalRepaintGuard();

  // ── Model/Provider state ──
  const model = useModelProviderState({ addToast, t });

  // ── Global effects: diff theme, drag interception, search hotkey, slash
  // command preloading, task-event recovery ──
  useAppGlobalEffects();

  // ── View switch repaint pulse: after the new overlay/chats layout commits
  // and paints for two frames, nudge JCEF OSR to drop stale regions ──
  const previousViewRef = useRef(currentView);
  useEffect(() => {
    if (previousViewRef.current === currentView) return;
    previousViewRef.current = currentView;
    let firstFrame = 0;
    let secondFrame = 0;
    firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => {
        forceWebviewRepaint(`view-change:${currentView}`);
      });
    });
    return () => {
      cancelAnimationFrame(firstFrame);
      cancelAnimationFrame(secondFrame);
    };
  }, [currentView]);

  const applyHistoryModel = createApplyHistoryModel({ modelState: model });

  // ── Chat orchestration: scroll/streaming, session management, bridge window
  // callbacks, message processing/sending, queue, computations ──
  const {
    sessionTitle, mergedMessages, getMessageText, getContentBlocks,
    findToolResult, getToolResultRaw, subagents, globalTodos,
    filteredFileChanges,
    subagentHistoryCtxValue, sessionIdCtxValue,
    chatInputRef, messagesContainerRef, messagesEndRef, inputAreaRef, isAutoScrollingRef,
    handleUndoFile, onDiscardAll, handleKeepAll,
    handleSubmit, interruptSession, messageQueue, dequeueMessage, reorderMessageQueue,
    handleEditQueuedMessage, handleRestoreQueuedMessages,
    handleNavigateToProviderSettings, wrappedHandleProviderSelect,
    createNewSession, loadHistorySession, deleteHistorySession, deleteHistorySessions,
    exportHistorySession, toggleFavoriteSession, updateHistoryTitle,
    showNewSessionConfirm, handleConfirmNewSession, handleCancelNewSession,
    showInterruptConfirm, handleConfirmInterrupt, handleCancelInterrupt,
  } = useAppChatController({ model, applyHistoryModel, setPermissionDialogTimeoutSeconds });

  const statusPanelExpanded = !userCollapsedRef.current;
  const isChatView = currentView === 'chat';

  // ── Render ──
  return (
    <>
      <ToastContainer messages={toasts} onDismiss={dismissToast} />
      <AppHeader
        sessionTitle={sessionTitle}
        onNewSession={createNewSession}
        onUpdateHistoryTitle={updateHistoryTitle}
      />

      {/* Keep-Alive: AppChatArea (and MessageList) never unmounts across views. */}
      <div
        style={isChatView ? CHAT_SHELL_STYLE : HIDDEN_CHAT_SHELL_STYLE}
        aria-hidden={isChatView ? undefined : true}
        inert={isChatView ? undefined : true}
        data-app-chat-shell=""
      >
        <AppChatArea
          mergedMessages={mergedMessages}
          sessionTitle={sessionTitle}
          getMessageText={getMessageText}
          getContentBlocks={getContentBlocks}
          findToolResult={findToolResult}
          getToolResultRaw={getToolResultRaw}
          subagents={subagents}
          globalTodos={globalTodos}
          filteredFileChanges={filteredFileChanges}
          subagentHistoryCtxValue={subagentHistoryCtxValue}
          sessionIdCtxValue={sessionIdCtxValue}
          chatInputRef={chatInputRef}
          messagesContainerRef={messagesContainerRef}
          messagesEndRef={messagesEndRef}
          inputAreaRef={inputAreaRef}
          messageNodeMapRef={messageNodeMapRef}
          userCollapsedRef={userCollapsedRef}
          messageListRef={messageListRef}
          isAutoScrollingRef={isAutoScrollingRef}
          anchorCollapsedCount={anchorCollapsedCount}
          setAnchorCollapsedCount={setAnchorCollapsedCount}
          onMessageNodeRef={handleMessageNodeRef}
          statusPanelExpanded={statusPanelExpanded}
          forceStatusUpdate={forceStatusUpdate}
          onUndoFile={handleUndoFile}
          onDiscardAll={onDiscardAll}
          onKeepAll={handleKeepAll}
          onSubmit={handleSubmit}
          onInterrupt={interruptSession}
          onNavigateToProviderSettings={handleNavigateToProviderSettings}
          onProviderSelect={wrappedHandleProviderSelect}
          currentProvider={model.currentProvider}
          selectedModel={model.selectedModel}
          permissionMode={model.permissionMode}
          selectedAgent={model.selectedAgent}
          sdkStatusLoading={model.sdkStatusLoading}
          sdkStatusError={model.sdkStatusError}
          onRetrySdkStatus={model.retrySdkStatus}
          currentSdkInstalled={model.currentSdkInstalled}
          alwaysThinkingEnabled={model.alwaysThinkingEnabled}
          reasoningEffort={model.reasoningEffort}
          streamingEnabledSetting={model.streamingEnabledSetting}
          managedMemoryEnabledSetting={model.managedMemoryEnabledSetting}
          sendShortcut={model.sendShortcut}
          autoOpenFileEnabled={model.autoOpenFileEnabled}
          usagePercentage={model.usagePercentage}
          usageUsedTokens={model.usageUsedTokens}
          usageMaxTokens={model.usageMaxTokens}
          onModeSelect={model.handleModeSelect}
          onModelSelect={model.handleModelSelect}
          onAgentSelect={model.handleAgentSelect}
          onReasoningChange={model.handleReasoningChange}
          onToggleThinking={model.handleToggleThinking}
          onStreamingEnabledChange={model.handleStreamingEnabledChange}
          onManagedMemoryEnabledChange={model.handleManagedMemoryEnabledChange}
          onAutoOpenFileEnabledChange={model.handleAutoOpenFileEnabledChange}
          messageQueue={messageQueue}
          onRemoveFromQueue={dequeueMessage}
          onReorderQueue={reorderMessageQueue}
          onEditFromQueue={handleEditQueuedMessage}
          onRestoreQueue={handleRestoreQueuedMessages}
        />
      </div>

      {currentView === 'history' && (
        <div
          style={VIEW_OVERLAY_STYLE}
          className="qm-view-overlay"
          data-view-overlay="history"
        >
          <HistoryView
            historyData={historyData}
            currentProvider={model.currentProvider}
            onLoadSession={loadHistorySession}
            onDeleteSession={deleteHistorySession}
            onDeleteSessions={deleteHistorySessions}
            onExportSession={exportHistorySession}
            onToggleFavorite={toggleFavoriteSession}
            onUpdateTitle={updateHistoryTitle}
            onBack={() => setCurrentView('chat')}
          />
        </div>
      )}

      {currentView === 'settings' && (
        <AppSettingsOverlay
          currentProvider={model.currentProvider}
          streamingEnabled={model.streamingEnabledSetting}
          onStreamingEnabledChange={model.handleStreamingEnabledChange}
          sendShortcut={model.sendShortcut}
          onSendShortcutChange={model.handleSendShortcutChange}
          autoOpenFileEnabled={model.autoOpenFileEnabled}
          onAutoOpenFileEnabledChange={model.handleAutoOpenFileEnabledChange}
          permissionDialogTimeoutSeconds={permissionDialogTimeoutSeconds}
          onPermissionDialogTimeoutChange={setPermissionDialogTimeoutSeconds}
        />
      )}

      <AppDialogMounts
        showNewSessionConfirm={showNewSessionConfirm}
        onConfirmNewSession={handleConfirmNewSession}
        onCancelNewSession={handleCancelNewSession}
        showInterruptConfirm={showInterruptConfirm}
        onConfirmInterrupt={handleConfirmInterrupt}
        onCancelInterrupt={handleCancelInterrupt}
        permissionDialogTimeoutSeconds={permissionDialogTimeoutSeconds}
        onModeSelect={model.handleModeSelect}
        onModelSaved={(modelId) => addToast(
          t('modelSelect.saved', {
            model: modelId,
            defaultValue: `Default model set to ${modelId}`,
          }),
          'success',
        )}
        onOpenProviderSettings={handleNavigateToProviderSettings}
      />
    </>
  );
};

export default App;
