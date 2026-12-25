import { useState, useCallback, useMemo, memo, useEffect, useRef, useContext, useLayoutEffect } from 'react';
import type { TFunction } from 'i18next';
import type { QwenMateMessage, QwenMateContentBlock, ToolResultBlock } from '../../types';

import { isProviderNotConfiguredError } from './providerNotConfigured';
import { matchErrorPattern } from '../../utils/errorMatcher';
import { UserMessageHeader, AssistantMessageActions, MessageRoleLabel } from './MessageActionButtons';
import { MessageDurationFooter } from './MessageDurationFooter';
import { GroupedBlocksRenderer } from './GroupedBlocksRenderer';
import { ProcessSummaryBar } from './ProcessSummaryBar';
import { CollapsibleRegion } from '../common/CollapsibleRegion';
import { AppIcon } from '../common/AppIcon';
import { UIStateContext } from '../../contexts/UIStateContext';
import { DialogContext } from '../../contexts/DialogContext';
import { copyToClipboard } from '../../utils/copyUtils';
import { quoteToChatInput } from '../../utils/quoteUtils';
import { isNonRenderedToolUse } from '../../utils/toolConstants';
import { groupBlocks, type GroupedBlock } from './groupBlocks';
import { partitionTurnBlocks, PROCESS_REGION_EXPAND_EVENT } from './partitionTurnBlocks';

export interface MessageItemProps {
  message: QwenMateMessage;
  messageIndex: number;
  messageKey: string;
  isLast: boolean;
  streamingActive: boolean;
  isThinking: boolean;
  t: TFunction;
  getMessageText: (message: QwenMateMessage) => string;
  getContentBlocks: (message: QwenMateMessage) => QwenMateContentBlock[];
  findToolResult: (toolId: string | undefined, messageIndex: number) => ToolResultBlock | null | undefined;
  extractMarkdownContent: (message: QwenMateMessage) => string;
  onNodeRef?: (id: string, node: HTMLDivElement | null) => void;
  onNavigateToProviderSettings?: () => void;
  onNavigateToDependencySettings?: () => void;
  toolResultSignature?: string;
  /** Current active provider id (e.g. 'qwen'); drives the streaming-connect label. */
  currentProvider?: string;
  /** Show opt-in detailed footer extras such as turn cost and cache-hit ratio. */
  detailedOutputEnabled?: boolean;
}

export const MessageItem = memo(function MessageItem({
  message,
  messageIndex,
  messageKey,
  isLast,
  streamingActive,
  isThinking,
  t,
  getMessageText,
  getContentBlocks,
  findToolResult,
  extractMarkdownContent,
  onNodeRef,
  onNavigateToProviderSettings,
  onNavigateToDependencySettings,
  toolResultSignature: _toolResultSignature,
  currentProvider,
  detailedOutputEnabled = false,
}: MessageItemProps): React.ReactElement {
  const [copiedMessageIndex, setCopiedMessageIndex] = useState<number | null>(null);
  const [quotedMessageIndex, setQuotedMessageIndex] = useState<number | null>(null);
  const [showStreamingConnectHint, setShowStreamingConnectHint] = useState(false);

  // Track timeout to properly cleanup on unmount
  const copyTimeoutRef = useRef<number | null>(null);
  const quoteTimeoutRef = useRef<number | null>(null);

  // Auto-collapse configuration + transient permission guard. Contexts are
  // read optionally so standalone renders/tests without providers keep the
  // default (auto-collapse enabled, no pending authorization).
  const uiState = useContext(UIStateContext);
  const autoCollapseProcessEnabled = uiState?.autoCollapseProcessEnabled ?? true;
  const dialogState = useContext(DialogContext);
  const hasPendingPermission = Boolean(dialogState?.permissionDialogOpen || dialogState?.currentPermissionRequest);

  // Per-message manual override: clicking the summary bar locks the local
  // choice so subsequent streaming updates never snap it back.
  const [manualProcessOverride, setManualProcessOverride] = useState<'expanded' | 'collapsed' | null>(null);
  const [prevAutoCollapseEnabled, setPrevAutoCollapseEnabled] = useState(autoCollapseProcessEnabled);
  if (prevAutoCollapseEnabled !== autoCollapseProcessEnabled) {
    setPrevAutoCollapseEnabled(autoCollapseProcessEnabled);
    setManualProcessOverride(null);
  }

  const contentRef = useRef<HTMLDivElement>(null);
  const prevContentHeightRef = useRef<number | null>(null);
  const prevPodExpandedRef = useRef(false);
  // Bounded Process Pod: inner scroll viewport, stick-to-bottom lock and overflow state.
  const podScrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const [podStickPaused, setPodStickPaused] = useState(false);
  const [podHasOverflow, setPodHasOverflow] = useState(false);

  // Manage thinking expansion state locally to avoid prop drilling and unnecessary re-renders
  const [expandedThinking, setExpandedThinking] = useState<Record<number, boolean>>({});
  // Track which thinking blocks were manually expanded by the user
  const [manuallyExpandedThinking, setManuallyExpandedThinking] = useState<Record<number, boolean>>({});

  const toggleThinking = useCallback((blockIndex: number) => {
    const newExpanded = !expandedThinking[blockIndex];
    setExpandedThinking((prev) => ({
      ...prev,
      [blockIndex]: !prev[blockIndex],
    }));
    // Mark this block as manually toggled by the user
    setManuallyExpandedThinking((manualPrev) => ({
      ...manualPrev,
      [blockIndex]: newExpanded,
    }));
  }, [expandedThinking]);

  const isThinkingExpanded = useCallback(
    (blockIndex: number) => Boolean(expandedThinking[blockIndex]),
    [expandedThinking]
  );

  const isLastAssistantMessage = message.type === 'assistant' && isLast;
  const isMessageStreaming = streamingActive && isLastAssistantMessage;

  // Cache markdown content extraction for better performance
  const markdownContent = useMemo(() => {
    // Only extract for user and assistant messages that need copy functionality
    if (message.type === 'user' || message.type === 'assistant') {
      return extractMarkdownContent(message);
    }
    return '';
  }, [message, extractMarkdownContent]);
  const hasCopyableText = markdownContent.trim().length > 0;

  const handleCopyMessage = useCallback(async () => {
    // Prevent copying if message is empty or already in "copied" state
    if (!hasCopyableText || copiedMessageIndex === messageIndex) return;

    const success = await copyToClipboard(markdownContent);
    if (success) {
      setCopiedMessageIndex(messageIndex);

      // Clear any existing timeout before setting new one
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
      }

      // Set new timeout and store ID for cleanup
      copyTimeoutRef.current = window.setTimeout(() => {
        setCopiedMessageIndex(null);
        copyTimeoutRef.current = null;
      }, 1500);
    }
  }, [hasCopyableText, markdownContent, messageIndex, copiedMessageIndex]);

  const handleQuoteMessage = useCallback(() => {
    if (!hasCopyableText) return;
    if (!quoteToChatInput(markdownContent)) return;
    setQuotedMessageIndex(messageIndex);
    if (quoteTimeoutRef.current !== null) {
      window.clearTimeout(quoteTimeoutRef.current);
    }
    quoteTimeoutRef.current = window.setTimeout(() => {
      setQuotedMessageIndex(null);
      quoteTimeoutRef.current = null;
    }, 1500);
  }, [hasCopyableText, markdownContent, messageIndex]);

  // Cleanup timeout on unmount to prevent memory leaks
  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
        copyTimeoutRef.current = null;
      }
      if (quoteTimeoutRef.current !== null) {
        window.clearTimeout(quoteTimeoutRef.current);
        quoteTimeoutRef.current = null;
      }
    };
  }, []);

  // Memoize blocks and grouped blocks to avoid recalculation on every render
  const blocks = useMemo(() => getContentBlocks(message), [message, getContentBlocks]);
  // Tool calls that render nothing (TodoWrite, TaskCreate, ...) still live in
  // `blocks`, so their arrival re-rendered the message and - worse - flipped
  // the streaming thinking block's last-block status, which switched its
  // MarkdownBlock between the streaming and full-pipeline renderers (they
  // differ in height on single-newline content) and made the thinking block
  // visibly collapse then re-expand. Filter them out of the rendered list so
  // non-rendered tools never disturb the message list. `blocks` is kept whole
  // for the empty-placeholder check below, since a message carrying only a
  // non-rendered tool is not an empty streaming placeholder.
  const renderedBlocks = useMemo(
    () => blocks.filter((block) => !isNonRenderedToolUse(block, isMessageStreaming)),
    [blocks, isMessageStreaming],
  );
  const isUserImageOnly =
    message.type === 'user' &&
    renderedBlocks.length > 0 &&
    renderedBlocks.every((block) => block.type === 'image');
  const isEmptyStreamingPlaceholder =
    message.type === 'assistant' &&
    isMessageStreaming &&
    blocks.length === 0 &&
    !(message.content && message.content.trim().length > 0);

  useEffect(() => {
    if (!isEmptyStreamingPlaceholder) {
      setShowStreamingConnectHint(false);
      return;
    }
    const timer = window.setTimeout(() => setShowStreamingConnectHint(true), 350);
    return () => window.clearTimeout(timer);
  }, [isEmptyStreamingPlaceholder]);

  // Auto-expand the latest thinking block during streaming — render-time
  // adjustment keyed on the last thinking block index (same transitions the
  // old effect produced, without the extra commit). The tracked index avoids
  // overriding user interaction with the same block.
  const thinkingIndices: number[] = [];
  renderedBlocks.forEach((block, index) => {
    if (block.type === 'thinking') thinkingIndices.push(index);
  });
  const lastThinkingIndex = thinkingIndices.length > 0
    ? thinkingIndices[thinkingIndices.length - 1]
    : -1;
  const [lastAutoExpandedIndex, setLastAutoExpandedIndex] = useState(-1);
  if (
    isMessageStreaming &&
    lastThinkingIndex !== -1 &&
    lastThinkingIndex !== lastAutoExpandedIndex
  ) {
    setLastAutoExpandedIndex(lastThinkingIndex);
    setExpandedThinking((prev) => {
      const newState = { ...prev };
      // Only collapse thinking blocks that were NOT manually expanded by the user
      thinkingIndices.forEach((idx) => {
        // Preserve manually expanded state
        if (!manuallyExpandedThinking[idx]) {
          newState[idx] = false;
        }
      });
      // Auto-expand the latest one (unless user manually collapsed it)
      if (!manuallyExpandedThinking[lastThinkingIndex] || prev[lastThinkingIndex] === undefined) {
        newState[lastThinkingIndex] = true;
      }
      return newState;
    });
  }

  const partition = useMemo(
    () => partitionTurnBlocks(renderedBlocks, {
      findToolResult: (toolId) => findToolResult(toolId, messageIndex),
      hasPendingPermission,
      autoCollapseProcessEnabled,
      isMessageStreaming,
    }),
    [renderedBlocks, findToolResult, messageIndex, hasPendingPermission, autoCollapseProcessEnabled, isMessageStreaming],
  );
  // R2-D3=A: the process pod is mounted whenever the turn has >= 1 process
  // step. Streaming locks it expanded; settled frames may auto-collapse; a
  // manual click during streaming (or after) overrides until the setting flips.
  const showProcessPod = partition.hasProcess;
  const processRegionId = `${messageKey}-process`;
  const effectiveProcessExpanded = manualProcessOverride !== null
    ? manualProcessOverride === 'expanded'
    : !partition.shouldAutoCollapse;

  const handleToggleProcess = useCallback(() => {
    setManualProcessOverride(effectiveProcessExpanded ? 'collapsed' : 'expanded');
  }, [effectiveProcessExpanded]);

  const handleCollapseProcessBottom = useCallback(() => {
    setManualProcessOverride('collapsed');
  }, []);

  const updatePodOverflow = useCallback(() => {
    const el = podScrollRef.current;
    if (!el) return;
    setPodHasOverflow(el.scrollHeight > el.clientHeight + 2);
  }, []);

  const handlePodScroll = useCallback(() => {
    const el = podScrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distance <= 24) {
      stickToBottomRef.current = true;
      setPodStickPaused(false);
    } else if (isMessageStreaming) {
      // User scrolled up (> 24px) while streaming: pause auto-follow and surface
      // the lightweight "jump to latest" pill.
      stickToBottomRef.current = false;
      setPodStickPaused(true);
    }
    setPodHasOverflow(el.scrollHeight > el.clientHeight + 2);
  }, [isMessageStreaming]);

  const handleJumpToLatest = useCallback(() => {
    const el = podScrollRef.current;
    stickToBottomRef.current = true;
    setPodStickPaused(false);
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    if (typeof el.scrollTo === 'function') {
      try {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      } catch {
        // Older engines / jsdom may not accept options — direct scrollTop wins.
      }
    }
  }, []);

  // Track overflow so the 24px "collapse process" footer only appears when
  // the pod inner viewport actually overflows (scrollHeight > clientHeight + 2).
  useEffect(() => {
    if (!showProcessPod || !effectiveProcessExpanded) {
      setPodHasOverflow(false);
      return;
    }
    updatePodOverflow();
    const el = podScrollRef.current;
    if (!el) return;
    const raf = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(updatePodOverflow)
      : null;
    window.addEventListener('resize', updatePodOverflow);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updatePodOverflow);
      observer.observe(el);
    }
    return () => {
      if (raf !== null) cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePodOverflow);
      observer?.disconnect();
    };
  }, [showProcessPod, effectiveProcessExpanded, partition.processBlocks, updatePodOverflow]);

  // Smart stick-to-bottom inside the pod while streaming (only when the user
  // has not scrolled up > 24px).
  useEffect(() => {
    if (!showProcessPod || !effectiveProcessExpanded || !isMessageStreaming) return;
    if (!stickToBottomRef.current) return;
    const el = podScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
    updatePodOverflow();
  }, [showProcessPod, effectiveProcessExpanded, isMessageStreaming, partition.processBlocks, updatePodOverflow]);

  // Reset the follow lock as soon as the stream settles.
  useEffect(() => {
    if (!isMessageStreaming) {
      stickToBottomRef.current = true;
      setPodStickPaused(false);
    }
  }, [isMessageStreaming]);

  // In-page search (Ctrl/Cmd+F) emits this event when a query matches text
  // hidden inside a collapsed process region, forcing that region open and
  // centering the matched step inside the pod.
  useEffect(() => {
    const handleExpandRequest = (event: Event) => {
      const detail = (event as CustomEvent<{ regionId?: string; query?: string }>).detail;
      if (!showProcessPod || detail?.regionId !== processRegionId) return;
      setManualProcessOverride('expanded');
      const centerMatch = (attempt: number) => {
        if (typeof document === 'undefined') return;
        const regions = Array.from(document.querySelectorAll<HTMLElement>('[data-process-region-id]'));
        const region = regions.find(
          (candidate) => candidate.getAttribute('data-process-region-id') === processRegionId,
        );
        if (!region) return;
        const target = region.querySelector<HTMLElement>(
          'mark.cc-search-match, .cc-search-block-match, .cc-search-current-match',
        ) ?? region.querySelector<HTMLElement>('.process-region-content');
        if (target && typeof target.scrollIntoView === 'function') {
          target.scrollIntoView({ block: 'center' });
          return;
        }
        if (attempt < 4) window.setTimeout(() => centerMatch(attempt + 1), 30);
      };
      window.setTimeout(() => centerMatch(0), 0);
    };
    window.addEventListener(PROCESS_REGION_EXPAND_EVENT, handleExpandRequest);
    return () => window.removeEventListener(PROCESS_REGION_EXPAND_EVENT, handleExpandRequest);
  }, [showProcessPod, processRegionId]);

  // Compensate the scroll container on the auto-collapse trigger frame so the
  // message content below does not visually jump upward.
  useLayoutEffect(() => {
    const content = contentRef.current;
    const height = content ? content.getBoundingClientRect().height : 0;
    const prevHeight = prevContentHeightRef.current;
    const wasPodExpanded = prevPodExpandedRef.current;
    if (
      showProcessPod
      && wasPodExpanded
      && !effectiveProcessExpanded
      && content
      && prevHeight !== null
      && height > 0
      && prevHeight > height
    ) {
      const container = content.closest('.messages-container') as HTMLElement | null;
      if (container && container.scrollTop > 0) {
        container.scrollTop = Math.max(0, container.scrollTop - (prevHeight - height));
      }
    }
    prevContentHeightRef.current = height;
    prevPodExpandedRef.current = showProcessPod && effectiveProcessExpanded;
  });

  const groupedBlocks = useMemo(() => groupBlocks(renderedBlocks), [renderedBlocks]);
  const groupedProcessBlocks = useMemo(
    () => (partition.hasProcess ? groupBlocks(partition.processBlocks) : []),
    [partition.hasProcess, partition.processBlocks],
  );
  const groupedFinalBlocks = useMemo(
    () => (partition.hasProcess ? groupBlocks(partition.finalAnswerBlocks) : []),
    [partition.hasProcess, partition.finalAnswerBlocks],
  );

  // Register user message DOM node for anchor navigation
  // Must be called before any early returns to satisfy React hooks rules
  const anchorRefCallback = useCallback((node: HTMLDivElement | null) => {
    if (message.type === 'user' && onNodeRef) {
      onNodeRef(messageKey, node);
    }
  }, [message.type, messageKey, onNodeRef]);

  const isProviderNotConfigured = message.type === 'error' && isProviderNotConfiguredError(getMessageText(message));
  const errorDiagnosticPattern = useMemo(
    () => (message.type === 'error' && !isProviderNotConfigured
      ? matchErrorPattern(getMessageText(message))
      : null),
    [message, isProviderNotConfigured, getMessageText]
  );

  if (isEmptyStreamingPlaceholder && !showStreamingConnectHint) {
    return <></>;
  }

  const renderGroupedBlocks = (groups: GroupedBlock[], renderedBlockCount: number) => (
    <GroupedBlocksRenderer
      message={message}
      messageIndex={messageIndex}
      messageKey={messageKey}
      t={t}
      getMessageText={getMessageText}
      findToolResult={findToolResult}
      isProviderNotConfigured={isProviderNotConfigured}
      errorDiagnosticPattern={errorDiagnosticPattern}
      isEmptyStreamingPlaceholder={isEmptyStreamingPlaceholder}
      currentProvider={currentProvider}
      groupedBlocks={groups}
      renderedBlockCount={renderedBlockCount}
      isMessageStreaming={isMessageStreaming}
      isThinking={isThinking}
      isLast={isLast}
      isThinkingExpanded={isThinkingExpanded}
      onToggleThinking={toggleThinking}
      onNavigateToProviderSettings={onNavigateToProviderSettings}
      onNavigateToDependencySettings={onNavigateToDependencySettings}
    />
  );

  return (
    <div
      className={`message ${message.type}${isLast ? ' is-last-message' : ''}${isProviderNotConfigured ? ' provider-not-configured' : ''}`}
      ref={anchorRefCallback}
      data-message-anchor-id={message.type === 'user' ? messageKey : undefined}
    >
      <UserMessageHeader
        messageType={message.type}
        timestamp={message.timestamp}
        hasCopyableText={hasCopyableText}
        isQuoted={quotedMessageIndex === messageIndex}
        isCopied={copiedMessageIndex === messageIndex}
        onQuote={handleQuoteMessage}
        onCopy={handleCopyMessage}
        t={t}
      />

      <AssistantMessageActions
        messageType={message.type}
        isMessageStreaming={isMessageStreaming}
        hasCopyableText={hasCopyableText}
        isQuoted={quotedMessageIndex === messageIndex}
        isCopied={copiedMessageIndex === messageIndex}
        onQuote={handleQuoteMessage}
        onCopy={handleCopyMessage}
        t={t}
      />

      <MessageRoleLabel messageType={message.type} />

      <div
        className={`message-content${isUserImageOnly ? ' image-only' : ''}`}
        ref={contentRef}
      >
        {showProcessPod ? (
          <>
            <div
              className="process-region"
              data-process-region-id={processRegionId}
              data-process-collapsed={effectiveProcessExpanded ? 'false' : 'true'}
              data-process-state={partition.summaryState}
            >
              <div
                className={`process-pod process-pod--${partition.summaryState}`}
                data-process-pod="true"
                data-pod-state={partition.summaryState}
                data-expanded={effectiveProcessExpanded ? 'true' : 'false'}
              >
                <div className="process-pod-header">
                  <ProcessSummaryBar
                    stats={partition.stats}
                    expanded={effectiveProcessExpanded}
                    onToggle={handleToggleProcess}
                    summaryState={partition.summaryState}
                    t={t}
                  />
                </div>
                <CollapsibleRegion
                  expanded={effectiveProcessExpanded}
                  durationMs={220}
                  className="process-region-body"
                >
                  <div
                    className="process-pod-scroll"
                    ref={podScrollRef}
                    onScroll={handlePodScroll}
                    data-pod-scroll="true"
                  >
                    <div className="process-region-content">
                      {renderGroupedBlocks(groupedProcessBlocks, partition.processBlocks.length)}
                    </div>
                  </div>
                  {effectiveProcessExpanded && podHasOverflow && (
                    <button
                      type="button"
                      className="process-pod-collapse-bottom"
                      onClick={handleCollapseProcessBottom}
                    >
                      <span>{t('chat.processSummary.collapseBottom')}</span>
                      <AppIcon name="ChevronUp" size={12} />
                    </button>
                  )}
                </CollapsibleRegion>
                {effectiveProcessExpanded && isMessageStreaming && podStickPaused && (
                  <button
                    type="button"
                    className="process-pod-jump-latest"
                    onClick={handleJumpToLatest}
                  >
                    <AppIcon name="ArrowDown" size={12} />
                    <span>{t('chat.processSummary.jumpToLatest')}</span>
                  </button>
                )}
              </div>
            </div>
            {partition.finalAnswerBlocks.length > 0
              && renderGroupedBlocks(groupedFinalBlocks, partition.finalAnswerBlocks.length)}
          </>
        ) : (
          renderGroupedBlocks(groupedBlocks, renderedBlocks.length)
        )}
      </div>

      <MessageDurationFooter
        message={message}
        isMessageStreaming={isMessageStreaming}
        detailedOutputEnabled={detailedOutputEnabled}
        t={t}
      />
    </div>
  );
});
