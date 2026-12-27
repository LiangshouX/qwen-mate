package com.qwenmate.ui;

import com.qwenmate.i18n.QwenMateBundle;
import com.qwenmate.notifications.QwenMateNotifier;
import com.qwenmate.session.QwenMateSession;
import com.qwenmate.settings.QwenMateSettingsService;
import com.qwenmate.handler.AgentHandler;
import com.qwenmate.handler.ClipboardHandler;
import com.qwenmate.handler.ContextHandler;
import com.qwenmate.handler.CliModelsHandler;
import com.qwenmate.handler.CliStatusHandler;
import com.qwenmate.handler.DependencyHandler;
import com.qwenmate.handler.DiffHandler;
import com.qwenmate.handler.core.HandlerContext;
import com.qwenmate.handler.history.HistoryHandler;
import com.qwenmate.handler.McpServerHandler;
import com.qwenmate.handler.marketplace.McpMarketplaceHandler;
import com.qwenmate.handler.importer.McpServerImportHandler;
import com.qwenmate.handler.core.MessageDispatcher;
import com.qwenmate.handler.NodeProcessHandler;
import com.qwenmate.handler.PermissionHandler;
import com.qwenmate.handler.PromptEnhancerHandler;
import com.qwenmate.handler.PromptHandler;
import com.qwenmate.handler.provider.CustomModelPricingHandler;
import com.qwenmate.handler.provider.ProviderHandler;
import com.qwenmate.handler.SessionHandler;
import com.qwenmate.handler.SettingsHandler;
import com.qwenmate.handler.SkillHandler;
import com.qwenmate.handler.CommandHandler;
import com.qwenmate.handler.TabHandler;
import com.qwenmate.handler.UsagePushService;
import com.qwenmate.handler.UsageStatsHandler;
import com.qwenmate.handler.WindowEventHandler;
import com.qwenmate.handler.file.FileExportHandler;
import com.qwenmate.handler.file.FileHandler;
import com.qwenmate.handler.file.OpenClassHandler;
import com.qwenmate.handler.file.UndoFileHandler;
import com.qwenmate.permission.PermissionService;
import com.qwenmate.provider.qwen.QwenSDKBridge;
import com.qwenmate.provider.common.MessageCallback;
import com.qwenmate.provider.common.SDKResult;
import com.qwenmate.session.SessionLifecycleManager;
import com.qwenmate.session.StreamMessageCoalescer;
import com.qwenmate.ui.toolwindow.QwenMateChatWindow;
import com.qwenmate.util.JsUtils;
import com.google.gson.JsonObject;
import com.intellij.ide.util.PropertiesComponent;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.diagnostic.Logger;
import com.intellij.openapi.project.Project;
import com.intellij.ui.content.Content;
import com.intellij.ui.jcef.JBCefBrowser;
import com.intellij.util.concurrency.AppExecutorUtil;

import java.util.UUID;
import javax.swing.*;
import java.util.List;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * Delegates for initialization setup and runtime operations:
 * handler registration, permission setup, tab status, QuickFix, and frontend ready handling.
 */
public class ChatWindowDelegate {

    private static final Logger LOG = Logger.getInstance(ChatWindowDelegate.class);
    private static final String NODE_PATH_PROPERTY_KEY = "qwenmate.node.path";
    private static final String PERMISSION_MODE_PROPERTY_KEY = "qwenmate.permission.mode";
    private static final int STATUS_RESET_DELAY_SECONDS = 5;

    public enum TabAnswerStatus {
        IDLE,
        ANSWERING,
        COMPLETED
    }

    public interface DelegateHost {
        Project getProject();
        QwenSDKBridge getQwenSDKBridge();
        QwenMateSession getSession();
        QwenMateSettingsService getSettingsService();
        JPanel getMainPanel();
        JBCefBrowser getBrowser();
        boolean isDisposed();
        void callJavaScript(String fn, String... args);
        void executeJavaScriptCode(String jsCode);
        Content getParentContent();
        String getOriginalTabName();
        void setOriginalTabName(String name);
        String getSessionId();
        boolean isActiveContent();
        void activateContent();
        HandlerContext getHandlerContext();
        void setHandlerContext(HandlerContext ctx);
        void setMessageDispatcher(MessageDispatcher d);
        void setPermissionHandler(PermissionHandler h);
        void setHistoryHandler(HistoryHandler h);
        SessionLifecycleManager getSessionLifecycleManager();
        StreamMessageCoalescer getStreamCoalescer();
        WebviewWatchdog getWebviewWatchdog();
        PermissionHandler getPermissionHandler();
        void interruptDueToPermissionDenial();
        boolean isFrontendReady();
        boolean isRuntimeRecoveryPage();
        void setFrontendReady(boolean ready);
        void onHistoryRenderComplete(long commitEpoch);
        void onSurfaceDamageApplied(String token, String phase, boolean applied);
        void onRequestSurfaceInvalidate(String reason);
        void setSlashCommandsFetched(boolean fetched);
        void setFetchedSlashCommandsCount(int count);
        void persistTabSessionState();

        /**
         * Soft-reload the currently active session's transcript without interrupting
         * any in-flight turn.
         * <p>Invoked when the user re-opens the session that is already active —
         * refreshes the transcript from the server instead of tearing the session
         * down (interrupt + recreate). Safe to call while a turn is streaming: the
         * reload is deferred to stream end.</p>
         */
        void reloadActiveSessionMessages();

        /** The concrete chat window owning this delegate (used to exclude self in tab lookup). */
        QwenMateChatWindow getOwnerWindow();

        /**
         * Restore the previously active session in this tab after a history load
         * was redirected to another tab already running the requested session.
         */
        void restoreActiveSessionAfterHistoryRedirect();
    }

    private final DelegateHost host;
    private TabAnswerStatus currentTabStatus = TabAnswerStatus.IDLE;
    private ScheduledFuture<?> statusResetTask;
    private volatile String pendingQuickFixPrompt = null;
    private volatile MessageCallback pendingQuickFixCallback = null;
    /** One prewarm per frontend (re)load: the first send must not pay daemon+SDK cold start. */
    private volatile boolean qwenPrewarmed = false;
    // Reference to the SettingsHandler for clean theme-callback unregistration on dispose.
    private SettingsHandler settingsHandler;

    public ChatWindowDelegate(DelegateHost host) {
        this.host = host;
    }

    private void applyNodePathToBridges(String path) {
        QwenSDKBridge qwenSDKBridge = host.getQwenSDKBridge();
        if (qwenSDKBridge != null) {
            qwenSDKBridge.setNodeExecutable(path);
        }
    }

    private void applySessionIdToBridges(String sessionId) {
        QwenSDKBridge qwenSDKBridge = host.getQwenSDKBridge();
        if (qwenSDKBridge != null) {
            qwenSDKBridge.setSessionId(sessionId);
        }
    }

    public void loadNodePathFromSettings() {
        try {
            PropertiesComponent props = PropertiesComponent.getInstance();
            String savedNodePath = props.getValue(NODE_PATH_PROPERTY_KEY);

            if (savedNodePath != null && !savedNodePath.trim().isEmpty()) {
                String path = savedNodePath.trim();
                applyNodePathToBridges(path);
                // The webview initializer performs the authoritative verification on its
                // preparation worker before creating the browser. Avoid starting a duplicate
                // subprocess here; this constructor path must remain non-blocking.
                LOG.info("Using manually configured Node.js path: " + path
                        + " (verification deferred to webview preparation)");
            } else {
                // WebviewInitializer owns the startup preparation and performs the single
                // background detection there. Keeping construction free of a second probe
                // avoids duplicate shell processes and competing writes to the shared cache.
                LOG.info("No saved Node.js path; deferring detection to webview preparation...");
            }
        } catch (Exception e) {
            LOG.error("Failed to load Node.js path: " + e.getMessage(), e);
        }
    }

    public void loadPermissionModeFromSettings() {
        try {
            PropertiesComponent props = PropertiesComponent.getInstance();
            String savedMode = props.getValue(PERMISSION_MODE_PROPERTY_KEY);
            if (savedMode != null && !savedMode.trim().isEmpty()) {
                String mode = savedMode.trim();
                QwenMateSession session = host.getSession();
                if (session != null) {
                    session.setPermissionMode(mode);
                    host.persistTabSessionState();
                    LOG.info("Loaded permission mode from settings: " + mode);
                    QwenMateNotifier.setMode(host.getProject(), mode);
                }
            }
        } catch (Exception e) {
            LOG.warn("Failed to load permission mode: " + e.getMessage());
        }
    }

    public void savePermissionModeToSettings(String mode) {
        try {
            PropertiesComponent props = PropertiesComponent.getInstance();
            props.setValue(PERMISSION_MODE_PROPERTY_KEY, mode);
            LOG.info("Saved permission mode to settings: " + mode);
        } catch (Exception e) {
            LOG.warn("Failed to save permission mode: " + e.getMessage());
        }
    }

    /**
     * Intentionally a no-op for startup.
     * <p>
     * The legacy provider settings sync was removed;
     * qwen configures auth through its own
     * settings block, so there is nothing to repair on window open.
     */
    public void syncActiveProvider() {
        // TODO: re-evaluate once qwen grows an equivalent managed-settings repair pass.
        LOG.info("[QwenMateToolWindow] Provider settings repair skipped (legacy provider settings sync removed)");
    }

    public String setupPermissionService() {
        Project project = host.getProject();
        QwenSDKBridge qwenSDKBridge = host.getQwenSDKBridge();
        String sessionId = qwenSDKBridge != null ? qwenSDKBridge.getSessionId() : null;

        if (sessionId == null || sessionId.isEmpty()) {
            LOG.warn("Failed to get session ID from bridges, generating fallback UUID");
            sessionId = UUID.randomUUID().toString();
        }

        applySessionIdToBridges(sessionId);
        LOG.info("Unified bridge sessionId for PermissionService routing: " + sessionId);

        PermissionService permissionService = PermissionService.getInstance(project, sessionId);
        permissionService.start();
        permissionService.registerDialogShower(project, (toolName, inputs) ->
            host.getPermissionHandler().showFrontendPermissionDialog(toolName, inputs));
        permissionService.registerAskUserQuestionDialogShower(project, (requestId, questionsData) ->
            host.getPermissionHandler().showAskUserQuestionDialog(requestId, questionsData));
        permissionService.registerPlanApprovalDialogShower(project, (requestId, planData) ->
            host.getPermissionHandler().showPlanApprovalDialog(requestId, planData));
        LOG.info("Started permission service with frontend dialog, AskUserQuestion dialog, and PlanApproval dialog for project: " + project.getName());
        return sessionId;
    }

    public void initializeHandlers() {
        Project project = host.getProject();
        QwenMateSettingsService settingsService = host.getSettingsService();

        HandlerContext.JsCallback jsCallback = new HandlerContext.JsCallback() {
            @Override
            public void callJavaScript(String functionName, String... args) {
                host.callJavaScript(functionName, args);
            }
            @Override
            public void executeJavaScript(String jsCode) {
                host.executeJavaScriptCode(jsCode);
            }
            @Override
            public String escapeJs(String str) {
                return JsUtils.escapeJs(str);
            }
        };

        HandlerContext handlerContext = new HandlerContext(
                project,
                host.getQwenSDKBridge(),
                settingsService,
                jsCallback,
                host::isActiveContent,
                () -> {
                    String originalTabName = host.getOriginalTabName();
                    if (originalTabName != null && !originalTabName.isBlank()) {
                        return originalTabName;
                    }
                    Content content = host.getParentContent();
                    return content == null ? null : content.getDisplayName();
                });
        handlerContext.setContentActivator(host::activateContent);
        handlerContext.setSession(host.getSession());
        host.setHandlerContext(handlerContext);

        MessageDispatcher messageDispatcher = new MessageDispatcher();
        host.setMessageDispatcher(messageDispatcher);

        messageDispatcher.registerHandler(new ProviderHandler(handlerContext));
        messageDispatcher.registerHandler(new CustomModelPricingHandler(handlerContext, settingsService));
        messageDispatcher.registerHandler(new McpServerHandler(handlerContext));
        messageDispatcher.registerHandler(new McpMarketplaceHandler(handlerContext));
        messageDispatcher.registerHandler(new McpServerImportHandler(handlerContext));
        messageDispatcher.registerHandler(new SkillHandler(handlerContext));
        messageDispatcher.registerHandler(new CommandHandler(handlerContext));
        messageDispatcher.registerHandler(new FileHandler(handlerContext));
        this.settingsHandler = new SettingsHandler(handlerContext);
        messageDispatcher.registerHandler(this.settingsHandler);
        messageDispatcher.registerHandler(new SessionHandler(handlerContext));
        messageDispatcher.registerHandler(new ContextHandler(handlerContext));
        messageDispatcher.registerHandler(new FileExportHandler(handlerContext));
        messageDispatcher.registerHandler(new DiffHandler(handlerContext));
        messageDispatcher.registerHandler(new PromptEnhancerHandler(handlerContext));
        messageDispatcher.registerHandler(new AgentHandler(handlerContext));
        messageDispatcher.registerHandler(new PromptHandler(handlerContext));
        messageDispatcher.registerHandler(new TabHandler(handlerContext));
        messageDispatcher.registerHandler(new UndoFileHandler(handlerContext));
        messageDispatcher.registerHandler(new DependencyHandler(handlerContext));
        messageDispatcher.registerHandler(new CliModelsHandler(handlerContext));
        messageDispatcher.registerHandler(new CliStatusHandler(handlerContext));
        messageDispatcher.registerHandler(new ClipboardHandler(handlerContext));
        messageDispatcher.registerHandler(new NodeProcessHandler(handlerContext));
        messageDispatcher.registerHandler(new UsageStatsHandler(handlerContext));

        messageDispatcher.registerHandler(new WindowEventHandler(handlerContext, new WindowEventHandler.Callback() {
            @Override public void onHeartbeat(String content) { host.getWebviewWatchdog().handleHeartbeat(content); }
            @Override public void onTabLoadingChanged(boolean loading) { updateTabLoadingState(loading); }
            @Override public void onTabStatusChanged(String statusStr) {
                TabAnswerStatus status;
                switch (statusStr) {
                    case "answering":
                        status = TabAnswerStatus.ANSWERING;
                        break;
                    case "completed":
                        status = TabAnswerStatus.COMPLETED;
                        break;
                    default:
                        status = TabAnswerStatus.IDLE;
                        break;
                }
                updateTabStatus(status);
            }
            @Override public void onCreateNewSession() {
                host.getSessionLifecycleManager().createNewSession();
            }
            @Override public void onFrontendReady() { handleFrontendReady(); }
            @Override public void onHistoryRenderComplete(long commitEpoch) {
                host.onHistoryRenderComplete(commitEpoch);
            }
            @Override public void onSurfaceDamageApplied(
                    String token,
                    String phase,
                    boolean applied
            ) {
                host.onSurfaceDamageApplied(token, phase, applied);
            }
            @Override public void onRequestSurfaceInvalidate(String reason) {
                host.onRequestSurfaceInvalidate(reason);
            }
            @Override public void onRefreshSlashCommands() {
                host.getSessionLifecycleManager().fetchSlashCommandsOnStartup();
            }
        }));

        PermissionHandler permissionHandler = new PermissionHandler(handlerContext);
        permissionHandler.setPermissionDeniedCallback(host::interruptDueToPermissionDenial);
        host.setPermissionHandler(permissionHandler);
        messageDispatcher.registerHandler(permissionHandler);

        HistoryHandler historyHandler = new HistoryHandler(handlerContext);
        historyHandler.setSessionLoadCallback((sessionId, projectPath, provider, model) -> {
            QwenMateSession current = host.getSession();
            boolean sameSession = current != null
                    && sessionId != null
                    && sessionId.equals(current.getSessionId())
                    && (provider == null || provider.trim().isEmpty()
                                || provider.equals(current.getProvider()));
            if (sameSession) {
                // Re-opening the very session already active: soft-reload its transcript
                // instead of interrupting the in-flight turn.
                LOG.info("[HistoryHandler] Same-session resume, soft-reloading transcript: " + sessionId);
                if (model != null && !model.trim().isEmpty()) {
                    current.setModel(model.trim());
                }
                host.reloadActiveSessionMessages();
            } else {
                // Stale running-session map fallback: if another tab owns the
                // live turn for this session, focus that tab and restore this one
                // instead of creating a second static copy of a running session.
                QwenMateChatWindow runningWindow = QwenMateChatWindow.findRunningSessionWindow(
                        host.getProject(), sessionId, host.getOwnerWindow());
                if (runningWindow != null) {
                    LOG.info("[HistoryHandler] Session " + sessionId + " is running in tab "
                            + runningWindow.getTabDisplayName() + "; focusing that tab");
                    runningWindow.focusTab();
                    host.restoreActiveSessionAfterHistoryRedirect();
                    return;
                }
                host.getSessionLifecycleManager().loadHistorySession(sessionId, projectPath, provider, model);
            }
        });
        host.setHistoryHandler(historyHandler);
        messageDispatcher.registerHandler(historyHandler);

        LOG.info("Registered " + messageDispatcher.getHandlerCount() + " message handlers");
    }

    public void initializeStatusBar() {
        ApplicationManager.getApplication().invokeLater(() -> {
            Project project = host.getProject();
            if (project == null || host.isDisposed()) { return; }

            QwenMateSession session = host.getSession();
            String mode = session != null ? session.getPermissionMode() : "default";
            QwenMateNotifier.setMode(project, mode);

            String model = session != null ? session.getModel() : "";
            QwenMateNotifier.setModel(project, model);

            try {
                QwenMateSettingsService settingsService = host.getSettingsService();
                String selectedId = settingsService.getSelectedAgentId();
                if (selectedId != null) {
                    JsonObject agent = settingsService.getAgent(selectedId);
                    if (agent != null) {
                        String agentName = agent.has("name") ? agent.get("name").getAsString() : "Agent";
                        QwenMateNotifier.setAgent(project, agentName);
                    }
                }
            } catch (Exception e) {
                LOG.warn("Failed to set initial agent in status bar: " + e.getMessage());
            }
        });
    }

    public void updateTabStatus(TabAnswerStatus status) {
        Content parentContent = host.getParentContent();
        String originalTabName = host.getOriginalTabName();
        if (parentContent == null || originalTabName == null) {
            LOG.warn("[TabStatus] Cannot update - parentContent or originalTabName is null");
            return;
        }

        if (status == currentTabStatus) {
            LOG.debug("[TabStatus] Skipping redundant update for tab: " + originalTabName);
            return;
        }

        currentTabStatus = status;

        if (statusResetTask != null && !statusResetTask.isDone()) {
            statusResetTask.cancel(false);
            statusResetTask = null;
        }

        ApplicationManager.getApplication().invokeLater(() -> {
            String tabName = originalTabName;
            String currentDisplayName = parentContent.getDisplayName();
            if (currentDisplayName != null && !currentDisplayName.startsWith(tabName)) {
                tabName = currentDisplayName.endsWith("...")
                    ? currentDisplayName.substring(0, currentDisplayName.length() - 3)
                    : currentDisplayName;
                host.setOriginalTabName(tabName);
                LOG.debug("[TabStatus] Detected external rename, updated originalTabName to: " + tabName);
            }

            String displayName;
            switch (status) {
                case ANSWERING:
                    displayName = tabName + "...";
                    LOG.debug("[TabStatus] Set answering state for tab: " + displayName);
                    break;
                case COMPLETED:
                    String completedText = QwenMateBundle.message("tab.status.completed");
                    displayName = tabName + " (" + completedText + ")";
                    LOG.debug("[TabStatus] Set completed state for tab: " + displayName);

                    statusResetTask = AppExecutorUtil.getAppScheduledExecutorService().schedule(() -> {
                        ApplicationManager.getApplication().invokeLater(() -> {
                            updateTabStatus(TabAnswerStatus.IDLE);
                        });
                    }, STATUS_RESET_DELAY_SECONDS, TimeUnit.SECONDS);
                    break;
                case IDLE:
                default:
                    displayName = tabName;
                    LOG.debug("[TabStatus] Restored idle state for tab: " + displayName);
                    break;
            }
            parentContent.setDisplayName(displayName);
        });
    }

    @Deprecated
    public void updateTabLoadingState(boolean loading) {
        updateTabStatus(loading ? TabAnswerStatus.ANSWERING : TabAnswerStatus.IDLE);
    }

    public void sendQuickFixMessage(String prompt, boolean isQuickFix, MessageCallback callback) {
        QwenMateSession session = host.getSession();
        if (session == null) {
            LOG.warn("QuickFix: Session is null, cannot send message");
            ApplicationManager.getApplication().invokeLater(() -> {
                callback.onError("Session not initialized. Please wait for the tool window to fully load.");
            });
            return;
        }

        session.getContextCollector().setQuickFix(isQuickFix);

        if (!host.isFrontendReady()) {
            LOG.info("QuickFix: Frontend not ready, queuing message for later");
            pendingQuickFixPrompt = prompt;
            pendingQuickFixCallback = callback;
            return;
        }

        executeQuickFixInternal(prompt, callback);
    }

    private void executePendingQuickFix(String prompt, MessageCallback callback) {
        QwenMateSession session = host.getSession();
        if (session == null || host.isDisposed()) {
            ApplicationManager.getApplication().invokeLater(() -> {
                callback.onError("Session not available");
            });
            return;
        }
        executeQuickFixInternal(prompt, callback);
    }

    private void executeQuickFixInternal(String prompt, MessageCallback callback) {
        String escapedPrompt = JsUtils.escapeJs(prompt);
        host.callJavaScript("addUserMessage", escapedPrompt);
        host.callJavaScript("showLoading", "true");

        host.getSession().send(prompt, null, (String) null).thenRun(() -> {
            // Only the last message's content string is read, and content is immutable,
            // so the shallow copy is enough — getMessagesSnapshot would deep-copy every
            // raw tree in the transcript for a value this call never touches.
            List<QwenMateSession.Message> messages = host.getSession().getMessages();
            if (!messages.isEmpty()) {
                QwenMateSession.Message last = messages.get(messages.size() - 1);
                if (last.type == QwenMateSession.Message.Type.ASSISTANT && last.content != null) {
                    ApplicationManager.getApplication().invokeLater(() -> {
                        callback.onComplete(SDKResult.success(last.content));
                    });
                }
            }
        }).exceptionally(ex -> {
            ApplicationManager.getApplication().invokeLater(() -> {
                callback.onError(ex.getMessage());
            });
            return null;
        });
    }

    /**
     * Start the shared Qwen daemon and preload the SDK as soon as the frontend
     * can send, so the first turn does not inline daemon spawn + SDK load
     * (observed as ~0.8s of the send→first-token budget). Fire-and-forget; a
     * failed prewarm just falls back to the on-demand path in getDaemonBridge().
     */
    private void prewarmQwenDaemonOnce() {
        if (qwenPrewarmed) {
            return;
        }
        try {
            Project project = host.getProject();
            QwenSDKBridge bridge = host.getQwenSDKBridge();
            if (project == null || bridge == null || host.isDisposed() || project.getBasePath() == null) {
                return;
            }
            qwenPrewarmed = true;
            QwenMateSession session = host.getSession();
            String epoch = session != null ? session.getRuntimeSessionEpoch() : null;
            bridge.prewarmDaemonAsync(project.getBasePath(), epoch);
            LOG.info("Prewarming Qwen daemon + SDK on frontend ready (epoch=" + epoch + ")");
        } catch (Throwable t) {
            LOG.warn("Qwen daemon prewarm failed: " + t.getMessage());
        }
    }

    public void handleFrontendReady() {
        LOG.info("Received frontend_ready signal, frontend is now ready to receive data");
        boolean runtimeRecovery = host.isRuntimeRecoveryPage();
        host.setFrontendReady(true);
        host.getWebviewWatchdog().markFrontendReady();
        prewarmQwenDaemonOnce();

        host.callJavaScript(
            "window.updateLinkifyCapabilities",
            JsUtils.escapeJs(OpenClassHandler.buildCapabilitiesJson())
        );
        if (runtimeRecovery) {
            pushCurrentTabStateToFrontend();
        }
        host.getSessionLifecycleManager().sendCurrentPermissionMode();
        // A page (re)load can silently drop the one-shot dialog-show injection,
        // leaving the future blocked until the safety net fires with the dialog
        // never shown. The webview is now ready, so replay whatever is pending.
        host.getPermissionHandler().replayPendingDialogsToWebview();
        replayCurrentSessionStateToFrontend();
        if (host.getOwnerWindow() != null) {
            host.getOwnerWindow().replayLiveFollowStateToFrontend();
        }
        if (runtimeRecovery) {
            refreshFrontendDerivedState();
        }
        host.persistTabSessionState();

        if (this.pendingQuickFixPrompt != null && this.pendingQuickFixCallback != null) {
            LOG.info("Processing pending QuickFix message after frontend ready");
            String prompt = this.pendingQuickFixPrompt;
            MessageCallback callback = this.pendingQuickFixCallback;
            this.pendingQuickFixPrompt = null;
            this.pendingQuickFixCallback = null;
            ApplicationManager.getApplication().executeOnPooledThread(() -> {
                this.executePendingQuickFix(prompt, callback);
            });
        }

        // replayCurrentSessionStateToFrontend already force-fulls the live transcript
        // through the coalescer. A second flush would serialize the same snapshot
        // again and discard the first. Only the no-session path still flushes:
        // replay is a no-op then, and the coalescer may still hold a parked snapshot
        // from the previous page.
        if (this.host.getSession() == null) {
            this.host.getStreamCoalescer().flush(null);
        }

        // A freshly (re)loaded tab needs the current cross-tab running-session
        // snapshot to route running-session history clicks correctly.
        QwenMateChatWindow.broadcastRunningSessions(host.getProject());
    }

    /**
     * Pushes the current Java session configuration before replaying its transcript.
     * A native JCEF reload reuses the tab's original HTML snapshot, so Java remains
     * authoritative for provider and model selection during watchdog recovery.
     */
    private void pushCurrentTabStateToFrontend() {
        QwenMateSession session = host.getSession();
        if (session == null || host.isDisposed()) {
            return;
        }

        String payload = buildBackendTabStateJson(
                session.getProvider(),
                session.getModel(),
                session.getPermissionMode(),
                session.getReasoningEffort()
        );
        host.callJavaScript("window.applyBackendTabState", JsUtils.escapeJs(payload));
    }

    /**
     * Builds the authoritative tab-state snapshot consumed by the frontend recovery callback.
     * Package-private visibility keeps serialization independently testable without JCEF.
     */
    static String buildBackendTabStateJson(
            String provider,
            String model,
            String permissionMode,
            String reasoningEffort
    ) {
        JsonObject state = new JsonObject();
        state.addProperty("provider", provider);
        state.addProperty("model", model);
        state.addProperty("permissionMode", permissionMode);
        state.addProperty("reasoningEffort", reasoningEffort);
        return state.toString();
    }

    /**
     * Replays the non-mutating UI refreshes formerly triggered by boot-time provider/model sync.
     * Usage is restored only from an existing provider snapshot. Empty sessions may still be
     * loading history and must not overwrite a valid frontend value with a synthetic zero.
     */
    private void refreshFrontendDerivedState() {
        QwenMateSession session = host.getSession();
        HandlerContext context = host.getHandlerContext();
        if (session == null || context == null || host.isDisposed()) {
            return;
        }

        UsagePushService usagePushService = new UsagePushService(context);
        usagePushService.pushCurrentUsageIfAvailable(resolveModelContextLimitForRecovery(
                session.getProvider(),
                session.getModel(),
                context.getSettingsService()
        ));
        usagePushService.refreshContextBar();
    }

    /**
     * Resolves the provider-aware context-window limit used during WebView recovery.
     */
    static int resolveModelContextLimitForRecovery(
            String provider,
            String model,
            QwenMateSettingsService settingsService
    ) {
        return SettingsHandler.getModelContextLimit(provider, model);
    }

    private void replayCurrentSessionStateToFrontend() {
        QwenMateSession session = host.getSession();
        if (session == null || host.isDisposed()) {
            return;
        }

        host.getStreamCoalescer().resetDeliveryBaseline();
        try {
            String sessionId = session.getSessionId();
            if (sessionId != null && !sessionId.trim().isEmpty()) {
                host.callJavaScript("setSessionId", JsUtils.escapeJs(sessionId));
            }

            List<QwenMateSession.Message> messages = session.getMessagesSnapshot();
            host.getStreamCoalescer().replayLatestSnapshot(messages);

            host.callJavaScript("showLoading", String.valueOf(session.isLoading()));
            host.callJavaScript("showThinkingStatus", String.valueOf(false));

            String summary = session.getSummary();
            if (summary != null && !summary.trim().isEmpty()) {
                host.callJavaScript("showSummary", JsUtils.escapeJs(summary));
            }

            // FIX: Restore streaming state after webview reload.
            // When the watchdog reloads the webview during active streaming, the frontend's
            // isStreamingRef is reset to false, causing all onContentDelta callbacks to be
            // silently dropped.  Re-sending onStreamStart ensures the frontend accepts
            // subsequent streaming deltas and the stall watchdog is properly initialized.
            boolean streamActive = host.getStreamCoalescer().isStreamActive();
            if (streamActive) {
                LOG.debug("Replaying streaming state to frontend (session was actively streaming during reload)");
                host.callJavaScript("onStreamStart", "replay");
            }

            LOG.info("Replayed current session state to frontend: sessionId="
                    + (sessionId != null ? sessionId : "(none)")
                    + ", messages=" + messages.size()
                    + ", loading=" + session.isLoading()
                    + ", streaming=" + streamActive);
        } catch (Exception e) {
            LOG.warn("Failed to replay current session state to frontend: " + e.getMessage(), e);
        }
    }

    public void dispose() {
        if (statusResetTask != null && !statusResetTask.isDone()) {
            statusResetTask.cancel(false);
            statusResetTask = null;
            LOG.debug("[TabStatus] Cancelled pending status reset task");
        }
        // Unregister the theme-change callback to prevent notifications to the disposed webview.
        // This fixes the "Cannot call JS function window.onIdeThemeChanged: disposed=true" warning
        // and ensures stale sessions don't interfere with theme updates for remaining windows.
        if (settingsHandler != null) {
            settingsHandler.dispose();
            settingsHandler = null;
        }
    }
}
