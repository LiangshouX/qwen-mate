package com.qwenmate.handler.history;

import com.qwenmate.handler.NodeJsServiceCaller;
import com.qwenmate.handler.core.BaseMessageHandler;
import com.qwenmate.handler.core.HandlerContext;
import com.qwenmate.ui.toolwindow.QwenMateChatWindow;
import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.intellij.openapi.diagnostic.Logger;

/**
 * History data handler.
 * Routes history-related messages to dedicated service classes.
 */
public class HistoryHandler extends BaseMessageHandler {

    private static final Logger LOG = Logger.getInstance(HistoryHandler.class);

    private static final String[] SUPPORTED_TYPES = {
            "load_history_data",
            "load_session",
            "load_qwen_history_page",
            "delete_session",  // Delete session
            "delete_sessions", // Batch delete sessions
            "export_session",  // Export session
            "toggle_favorite", // Toggle favorite status
            "update_title",    // Update session title
            "delete_title",    // Delete orphaned custom title (B-011)
            "deep_search_history", // Deep search (clear cache and reload)
            "focus_running_session", // Focus the tab actively running this session
            "load_subagent_session", // Load Qwen Code sidechain Agent process log
            "load_subagent_statuses" // Load lightweight subagent statuses
    };

    // Session load callback interface
    public interface SessionLoadCallback {
        /**
         * @param model optional model id from the history row; null/blank keeps previous UI model
         */
        void onLoadSession(String sessionId, String projectPath, String provider, String model);
    }

    private SessionLoadCallback sessionLoadCallback;
    private String currentProvider = "qwen"; // Default to qwen

    private final HistoryLoadService historyLoadService;
    private final HistoryDeleteService historyDeleteService;
    private final HistoryExportService historyExportService;
    private final HistoryMessageInjector historyMessageInjector;
    private final HistoryMetadataService historyMetadataService;
    private final SubagentHistoryService subagentHistoryService;

    public HistoryHandler(HandlerContext context) {
        super(context);
        NodeJsServiceCaller nodeJsServiceCaller = new NodeJsServiceCaller(context);
        this.historyLoadService = new HistoryLoadService(context, nodeJsServiceCaller);
        this.historyDeleteService = new HistoryDeleteService(context, nodeJsServiceCaller, historyLoadService);
        this.historyExportService = new HistoryExportService(context);
        this.historyMessageInjector = new HistoryMessageInjector(context);
        this.historyMetadataService = new HistoryMetadataService(context, nodeJsServiceCaller);
        this.subagentHistoryService = new SubagentHistoryService(context);
    }

    public void setSessionLoadCallback(SessionLoadCallback callback) {
        this.sessionLoadCallback = callback;
    }

    @Override
    public String[] getSupportedTypes() {
        return SUPPORTED_TYPES;
    }

    private void handleFocusRunningSession(String content) {
        String sessionId = content == null ? "" : content.trim();
        if (sessionId.startsWith("{")) {
            try {
                JsonObject payload = new Gson().fromJson(sessionId, JsonObject.class);
                if (payload != null && payload.has("sessionId") && payload.get("sessionId").isJsonPrimitive()) {
                    sessionId = payload.get("sessionId").getAsString().trim();
                }
            } catch (Exception ignored) {
                // Fall back to raw payload handling below.
            }
        }
        if (sessionId.isEmpty()) {
            LOG.warn("[HistoryHandler] focus_running_session missing sessionId");
            return;
        }
        boolean focused = QwenMateChatWindow.focusRunningSessionWindow(context.getProject(), sessionId);
        if (focused) {
            LOG.info("[HistoryHandler] Focused running tab for session " + sessionId);
        } else {
            LOG.info("[HistoryHandler] Running tab for session " + sessionId + " not found");
        }
    }

    @Override
    public boolean handle(String type, String content) {
        switch (type) {
            case "load_history_data":
                LOG.debug("[HistoryHandler] 处理: load_history_data, provider=" + content);
                this.currentProvider = content != null && !content.isEmpty() ? content : "qwen";
                historyLoadService.handleLoadHistoryData(currentProvider);
                return true;
            case "load_session":
                LOG.debug("[HistoryHandler] 处理: load_session");
                historyMessageInjector.handleLoadSession(content, currentProvider, sessionLoadCallback);
                return true;
            case "load_qwen_history_page":
                LOG.debug("[HistoryHandler] Processing: load_qwen_history_page");
                historyMessageInjector.loadEarlierHistoryPage(content);
                return true;
            case "delete_session":
                LOG.info("[HistoryHandler] 处理: delete_session, sessionId=" + content);
                historyDeleteService.handleDeleteSession(content, currentProvider);
                return true;
            case "delete_sessions":
                LOG.info("[HistoryHandler] 处理: delete_sessions");
                historyDeleteService.handleDeleteSessions(content, currentProvider);
                return true;
            case "export_session":
                LOG.info("[HistoryHandler] 处理: export_session, sessionId=" + content);
                historyExportService.handleExportSession(content, currentProvider);
                return true;
            case "toggle_favorite":
                LOG.info("[HistoryHandler] 处理: toggle_favorite, sessionId=" + content);
                historyMetadataService.handleToggleFavorite(content);
                return true;
            case "update_title":
                LOG.info("[HistoryHandler] 处理: update_title");
                historyMetadataService.handleUpdateTitle(content);
                return true;
            case "delete_title":
                LOG.info("[HistoryHandler] 处理: delete_title, sessionId=" + content);
                historyMetadataService.handleDeleteTitle(content);
                return true;
            case "deep_search_history":
                LOG.info("[HistoryHandler] 处理: deep_search_history, provider=" + content);
                this.currentProvider = content != null && !content.isEmpty() ? content : "qwen";
                historyLoadService.handleDeepSearchHistory(currentProvider);
                return true;
            case "load_subagent_session":
                LOG.debug("[HistoryHandler] 处理: load_subagent_session");
                subagentHistoryService.handleLoadSubagentSession(content);
                return true;
            case "load_subagent_statuses":
                LOG.debug("[HistoryHandler] Processing: load_subagent_statuses");
                subagentHistoryService.handleLoadSubagentStatuses(content);
                return true;
            case "focus_running_session":
                handleFocusRunningSession(content);
                return true;
            default:
                return false;
        }
    }
}
