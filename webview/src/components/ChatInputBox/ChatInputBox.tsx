import { forwardRef, memo, useCallback, useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { setComposerPodSlot } from '../StatusPanel/StatusPanel.js';
import type {
  ChatInputBoxHandle,
  ChatInputBoxProps,
} from './types.js';
import { DEFAULT_QWEN_MODEL_ID } from './types.js';
import { ChatInputBoxHeader } from './ChatInputBoxHeader.js';
import { ChatInputBoxFooter } from './ChatInputBoxFooter.js';
import { ResizeHandles } from './ResizeHandles.js';
import { InputEditableArea } from './InputEditableArea.js';
import { useChatInputController } from './hooks/useChatInputController.js';
import './styles.css';

/**
 * ChatInputBox - Chat input component
 * Uses contenteditable div with auto height adjustment, IME handling, @ file references, / slash commands
 *
 * Performance optimizations:
 * - Uses uncontrolled mode with useImperativeHandle for minimal re-renders
 * - Debounced onInput callback to reduce parent component updates
 * - Cached getTextContent to avoid repeated DOM traversal
 *
 * State and event wiring live in useChatInputController (and its
 * useChatInputTextPipeline); the editable region renders via InputEditableArea.
 */
export const ChatInputBox = memo(forwardRef<ChatInputBoxHandle, ChatInputBoxProps>(
  (
    {
      isLoading = false,
      selectedModel = DEFAULT_QWEN_MODEL_ID,
      permissionMode = 'default',
      currentProvider = 'qwen',
      usagePercentage = 0,
      usageUsedTokens,
      usageMaxTokens,
      showUsage = true,
      attachments: externalAttachments,
      placeholder = '', // Will be passed from parent via t('chat.inputPlaceholder')
      disabled = false,
      value,
      onSubmit,
      onStop,
      onInput,
      onAddAttachment,
      onRemoveAttachment,
      onModeSelect,
      onModelSelect,
      onProviderSelect,
      reasoningEffort = 'high',
      onReasoningChange,
      activeFile,
      selectedLines,
      onClearContext,
      alwaysThinkingEnabled,
      onToggleThinking,
      streamingEnabled,
      onStreamingEnabledChange,
      managedMemoryEnabled,
      onManagedMemoryEnabledChange,
      sendShortcut = 'enter',
      selectedAgent,
      onAgentSelect,
      onOpenAgentSettings,
      onOpenPromptSettings,
      onOpenCliSettings,
      statusPanelExpanded = true,
      onToggleStatusPanel,
      sdkInstalled = true, // Default to true to avoid disabling input box on initial state
      sdkStatusLoading = false, // SDK status loading state
      sdkStatusError = false,
      onRetrySdkStatus,
      onInstallSdk,
      addToast,
      messageQueue,
      onRemoveFromQueue,
      onReorderQueue,
      onEditFromQueue,
      onRestoreQueue,
      autoOpenFileEnabled,
      onAutoOpenFileEnabledChange,
    }: ChatInputBoxProps,
    ref: React.ForwardedRef<ChatInputBoxHandle>
  ) => {
    const { t } = useTranslation();

    const {
      attachments,
      handleAddAttachment,
      handleRemoveAttachment,
      showOpenSourceBanner,
      handleDismissOpenSourceBanner,
      containerRef,
      editableRef,
      editableWrapperRef,
      isResizingInputBox,
      containerStyle,
      editableWrapperStyle,
      getHandleProps,
      nudge,
      focusInput,
      handleMouseOver,
      handleMouseLeave,
      hasContent,
      handleInput,
      handleKeyDown,
      handleKeyUp,
      handleSubmit,
      handleCompositionStart,
      handleCompositionEnd,
      handlePaste,
      handleDragOver,
      handleDrop,
      ctxMenu,
      handleCtxMenuCut,
      handleClearFileContext,
      handleRequestEnableFileContext,
      isEnhancing,
      handleEnhancePrompt,
      promptEnhancer,
      handleModeSelect,
      handleModelSelect,
      inlineCompletion,
      tooltip,
      fileCompletion,
      commandCompletion,
      agentCompletion,
      promptCompletion,
      dollarCommandCompletion,
    } = useChatInputController({
      selectedModel,
      currentProvider,
      attachments: externalAttachments,
      value,
      onSubmit,
      onInput,
      onAddAttachment,
      onRemoveAttachment,
      onModeSelect,
      onModelSelect,
      onClearContext,
      onAutoOpenFileEnabledChange,
      sendShortcut,
      sdkInstalled,
      sdkStatusLoading,
      onInstallSdk,
      addToast,
      onAgentSelect,
      onOpenAgentSettings,
      onOpenPromptSettings,
      t,
      ref,
    });

    // Stable container ref callback: StatusPanel receives the portal slot
    // element directly instead of querying the DOM after mount.
    const registerPodSlot = useCallback((element: HTMLDivElement | null) => {
      setComposerPodSlot(element);
    }, []);

    // Empty-input ghost follow-up suggestion: rendered as a real lightweight
    // DOM overlay (`FollowupGhostOverlay` inside InputEditableArea) instead of
    // fragile `:empty::before/::after` pseudo-elements. The data attribute is
    // kept on the editable so the CSS suppresses its own placeholder/suffix
    // pseudo-elements while the overlay is visible (no double rendering).
    const showFollowupGhost = Boolean(inlineCompletion.isFollowup && inlineCompletion.suffix);
    const followupGhostText = showFollowupGhost ? (inlineCompletion.suffix || '') : '';
    const followupAcceptHint = t('chat.followupSuggestion.acceptHint');
    useLayoutEffect(() => {
      const editable = editableRef.current;
      if (!editable) return;
      if (showFollowupGhost) {
        editable.setAttribute('data-followup-ghost', 'true');
      } else {
        editable.removeAttribute('data-followup-ghost');
      }
      return () => {
        editable.removeAttribute('data-followup-ghost');
      };
    }, [showFollowupGhost, editableRef]);

    // One-click fill from the ghost pill: write the suggestion into the
    // editable, put the caret at the end, sync state and focus — never submit.
    const handleAcceptFollowupGhost = useCallback(() => {
      const accepted = inlineCompletion.applySuggestion();
      const editable = editableRef.current;
      if (!accepted || !editable) return;
      try {
        editable.innerText = accepted;
      } catch {
        editable.textContent = accepted;
      }
      try {
        const range = document.createRange();
        const selection = window.getSelection();
        if (selection) {
          range.selectNodeContents(editable);
          range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);
        }
      } catch {
        // JCEF/IME edge cases can throw on DOM selection APIs; the text is already filled.
      }
      handleInput();
      focusInput();
    }, [editableRef, focusInput, handleInput, inlineCompletion]);

    return (
      <div
        className={`chat-input-box composer-pod ${isResizingInputBox ? 'is-resizing' : ''}`}
        onClick={focusInput}
        role="button"
        tabIndex={0}
        aria-label={t('chat.inputPlaceholder')}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            focusInput();
          }
        }}
        ref={containerRef}
        style={containerStyle}
        onMouseOver={handleMouseOver}
        onFocus={(e) => handleMouseOver(e as unknown as React.MouseEvent)}
        onBlur={handleMouseLeave}
        onMouseLeave={handleMouseLeave}
      >
        {/* Unified composer pod: StatusPanel portals its top drawer here via ref callback */}
        <div className="composer-pod-status-slot" data-composer-pod-status-slot="" ref={registerPodSlot} />

        <ResizeHandles getHandleProps={getHandleProps} nudge={nudge} />

        <ChatInputBoxHeader
          sdkStatusLoading={sdkStatusLoading}
          sdkStatusError={sdkStatusError}
          sdkInstalled={sdkInstalled}
          currentProvider={currentProvider}
          onRetrySdkStatus={onRetrySdkStatus}
          onInstallSdk={onInstallSdk}
          t={t}
          attachments={attachments}
          onRemoveAttachment={handleRemoveAttachment}
          activeFile={activeFile}
          selectedLines={selectedLines}
          usagePercentage={usagePercentage}
          usageUsedTokens={usageUsedTokens}
          usageMaxTokens={usageMaxTokens}
          showUsage={showUsage}
          onClearContext={handleClearFileContext}
          onAddAttachment={handleAddAttachment}
          selectedAgent={selectedAgent}
          onClearAgent={() => onAgentSelect?.(null)}
          statusPanelExpanded={statusPanelExpanded}
          onToggleStatusPanel={onToggleStatusPanel}
          messageQueue={messageQueue}
          onRemoveFromQueue={onRemoveFromQueue}
          onReorderQueue={onReorderQueue}
          onEditFromQueue={onEditFromQueue}
          onRestoreQueue={onRestoreQueue}
          showOpenSourceBanner={showOpenSourceBanner}
          onDismissOpenSourceBanner={handleDismissOpenSourceBanner}
          autoOpenFileEnabled={autoOpenFileEnabled}
          onRequestEnableFileContext={handleRequestEnableFileContext}
        />

        {/* Input area */}
        <InputEditableArea
          editableWrapperRef={editableWrapperRef}
          editableWrapperStyle={editableWrapperStyle}
          editableRef={editableRef}
          disabled={disabled}
          placeholder={placeholder}
          completionSuffix={hasContent && !inlineCompletion.isFollowup ? (inlineCompletion.suffix || '') : ''}
          showFollowupGhost={showFollowupGhost}
          followupGhostText={followupGhostText}
          followupAcceptHint={followupAcceptHint}
          onAcceptFollowupGhost={handleAcceptFollowupGhost}
          handleInput={handleInput}
          handleKeyDown={handleKeyDown}
          handleKeyUp={handleKeyUp}
          handleCompositionStart={handleCompositionStart}
          handleCompositionEnd={handleCompositionEnd}
          handlePaste={handlePaste}
          handleDragOver={handleDragOver}
          handleDrop={handleDrop}
          ctxMenu={ctxMenu}
          onCut={handleCtxMenuCut}
          t={t}
        />

        <ChatInputBoxFooter
          disabled={disabled}
          hasInputContent={hasContent || attachments.length > 0}
          isLoading={isLoading}
          isEnhancing={isEnhancing}
          selectedModel={selectedModel}
          permissionMode={permissionMode}
          currentProvider={currentProvider}
          reasoningEffort={reasoningEffort}
          onSubmit={handleSubmit}
          onStop={onStop}
          onModeSelect={handleModeSelect}
          onModelSelect={handleModelSelect}
          onProviderSelect={onProviderSelect}
          onReasoningChange={onReasoningChange}
          onEnhancePrompt={handleEnhancePrompt}
          alwaysThinkingEnabled={alwaysThinkingEnabled}
          onToggleThinking={onToggleThinking}
          streamingEnabled={streamingEnabled}
          onStreamingEnabledChange={onStreamingEnabledChange}
          managedMemoryEnabled={managedMemoryEnabled}
          onManagedMemoryEnabledChange={onManagedMemoryEnabledChange}
          selectedAgent={selectedAgent}
          onAgentSelect={(agent) => onAgentSelect?.(agent)}
          onOpenAgentSettings={onOpenAgentSettings}
          onClearAgent={() => onAgentSelect?.(null)}
          onOpenCliSettings={onOpenCliSettings}
          fileCompletion={fileCompletion}
          commandCompletion={commandCompletion}
          agentCompletion={agentCompletion}
          promptCompletion={promptCompletion}
          dollarCommandCompletion={dollarCommandCompletion}
          tooltip={tooltip}
          promptEnhancer={promptEnhancer}
          t={t}
        />
      </div>
    );
  }
));

// Display name for React DevTools
ChatInputBox.displayName = 'ChatInputBox';

export default ChatInputBox;
