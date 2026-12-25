package com.qwenmate.handler;

import com.qwenmate.handler.core.HandlerContext;

import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.diagnostic.Logger;

/**
 * Legacy input-history message compatibility stub.
 *
 * <p>The old implementation cold-started a Node.js child process
 * ({@code input-history-service.cjs}) through {@link ProcessBuilder} on every
 * message send/record. That service has been retired (the CLI-backed history
 * engine replaces it and the ghost follow-up suggestion flow now lives in
 * ai-bridge), so this handler is a pure in-memory, side-effect-free stub: it
 * never spawns a process and always returns a safe empty JSON response so
 * stale frontend messages keep getting a well-formed callback instead of
 * hanging or throwing.</p>
 */
public class InputHistoryHandler {

    private static final Logger LOG = Logger.getInstance(InputHistoryHandler.class);

    private static final String EMPTY_HISTORY_JSON = "{\"items\":[],\"counts\":{}}";
    private static final String EMPTY_RESULT_JSON = "{\"success\":true}";

    private final HandlerContext context;

    public InputHistoryHandler(HandlerContext context) {
        this.context = context;
    }

    /** Get input history records (empty compatibility response). */
    public void handleGetInputHistory() {
        callBack("window.onInputHistoryLoaded", EMPTY_HISTORY_JSON);
    }

    /** Record input history (no-op compatibility response). */
    public void handleRecordInputHistory(String content) {
        callBack("window.onInputHistoryRecorded", EMPTY_RESULT_JSON);
    }

    /** Delete a single input history item (no-op compatibility response). */
    public void handleDeleteInputHistoryItem(String content) {
        callBack("window.onInputHistoryDeleted", EMPTY_RESULT_JSON);
    }

    /** Clear all input history (no-op compatibility response). */
    public void handleClearInputHistory() {
        callBack("window.onInputHistoryCleared", EMPTY_RESULT_JSON);
    }

    /**
     * Pure in-memory replacement for the retired Node.js input-history service call.
     * Never starts a child process; always returns a valid empty JSON payload.
     *
     * @param functionName legacy service function name (ignored)
     * @param param        legacy parameter (ignored)
     * @return safe empty JSON string
     */
    public String callInputHistoryService(String functionName, String param) throws Exception {
        return responseFor(functionName);
    }

    /**
     * Array-parameter variant kept for source compatibility with old call sites.
     * Pure in-memory no-op; never starts a child process.
     */
    public String callInputHistoryServiceWithArray(String functionName, String jsonArrayParam) throws Exception {
        return responseFor(functionName);
    }

    private static String responseFor(String functionName) {
        if (functionName != null && functionName.toLowerCase(java.util.Locale.ROOT).contains("get")) {
            return EMPTY_HISTORY_JSON;
        }
        return EMPTY_RESULT_JSON;
    }

    private void callBack(String functionName, String json) {
        try {
            if (context == null) {
                return;
            }
            ApplicationManager.getApplication().invokeLater(() ->
                context.callJavaScript(functionName, context.escapeJs(json)));
        } catch (Exception e) {
            LOG.debug("[InputHistoryHandler] Compatibility callback skipped: " + e.getMessage());
        }
    }
}
