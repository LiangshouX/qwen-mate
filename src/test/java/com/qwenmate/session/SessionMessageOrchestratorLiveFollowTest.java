package com.qwenmate.session;

import com.qwenmate.permission.PermissionRequest;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * Quiet live-follow refresh and tail-append tests against the message orchestrator.
 */
public class SessionMessageOrchestratorLiveFollowTest {

    @Test
    public void quietRefreshReplacesLatestPageAndReportsTrailingState() {
        SessionState state = new SessionState();
        state.setProvider("qwen");
        state.setSessionId("sess-live");
        state.setCwd("D:/workspace");
        state.addMessage(new QwenMateSession.Message(QwenMateSession.Message.Type.USER, "stale"));

        RecordingCallback callback = new RecordingCallback();
        SessionCallbackFacade facade = new SessionCallbackFacade(null);
        facade.setCallback(callback);

        JsonObject user = message("user", "u0", null, "hello");
        JsonObject toolUse = message("assistant", "u1", "u0", "checking");
        toolUse.getAsJsonObject("message").getAsJsonArray("content").add(toolUseBlock("call_1"));
        JsonObject page = page(List.of(user, toolUse));

        SessionMessageOrchestrator orchestrator = new SessionMessageOrchestrator(
                state, new MessageParser(), facade, historyAccess(page), (used, max) -> {
        });

        SessionMessageOrchestrator.LivePageRefresh result = orchestrator.refreshLivePageQuietly();

        assertTrue(result.applied);
        assertTrue(result.trailingTurnIncomplete);
        assertEquals("u1", result.lastConversationUuid);
        assertEquals(2, state.getMessages().size());
        assertFalse(state.isLoading());
        assertEquals(1, callback.messageUpdates.size());
        assertEquals(1, callback.pageInfos.size());
    }

    @Test
    public void quietRefreshSkipsWhileSessionIsBusy() {
        SessionState state = new SessionState();
        state.setProvider("qwen");
        state.setSessionId("sess-live");
        state.setCwd("D:/workspace");
        state.setBusy(true);
        state.addMessage(new QwenMateSession.Message(QwenMateSession.Message.Type.USER, "live"));

        RecordingCallback callback = new RecordingCallback();
        SessionCallbackFacade facade = new SessionCallbackFacade(null);
        facade.setCallback(callback);
        JsonObject page = page(List.of(message("assistant", "u1", null, "done")));
        SessionMessageOrchestrator orchestrator = new SessionMessageOrchestrator(
                state, new MessageParser(), facade, historyAccess(page), (used, max) -> {
        });

        SessionMessageOrchestrator.LivePageRefresh result = orchestrator.refreshLivePageQuietly();

        assertFalse(result.applied);
        assertEquals(1, state.getMessages().size());
        assertTrue(callback.messageUpdates.isEmpty());
    }

    @Test
    public void appendLiveMessagesAddsParsedTailAndRejectsWhileBusy() {
        SessionState state = new SessionState();
        state.setProvider("qwen");
        state.setSessionId("sess-live");
        state.addMessage(new QwenMateSession.Message(QwenMateSession.Message.Type.USER, "hello"));

        RecordingCallback callback = new RecordingCallback();
        SessionCallbackFacade facade = new SessionCallbackFacade(null);
        facade.setCallback(callback);
        SessionMessageOrchestrator orchestrator = new SessionMessageOrchestrator(
                state, new MessageParser(), facade, historyAccess(page(List.of())), (used, max) -> {
        });

        JsonObject finalReply = message("assistant", "u2", "u1", "done");
        assertTrue(orchestrator.appendLiveFollowMessages(List.of(finalReply)));
        assertEquals(2, state.getMessages().size());
        assertEquals("done", state.getMessages().get(1).content);
        assertEquals(1, callback.messageUpdates.size());

        state.setBusy(true);
        JsonObject another = message("assistant", "u3", "u2", "more");
        assertFalse(orchestrator.appendLiveFollowMessages(List.of(another)));
        assertEquals(2, state.getMessages().size());
    }

    private static SessionMessageOrchestrator.SessionHistoryAccess historyAccess(JsonObject page) {
        return new SessionMessageOrchestrator.SessionHistoryAccess() {
            @Override
            public List<JsonObject> getProviderSessionMessages(String provider, String sessionId, String cwd) {
                JsonArray array = page.getAsJsonArray("messages");
                List<JsonObject> list = new ArrayList<>();
                for (int i = 0; i < array.size(); i++) {
                    list.add(array.get(i).getAsJsonObject());
                }
                return list;
            }

            @Override
            public JsonObject getProviderSessionMessagesPage(
                    String provider, String sessionId, String cwd, Integer beforeTurn, int turnLimit) {
                return page;
            }
        };
    }

    private static JsonObject message(String type, String uuid, String parentUuid, String text) {
        JsonObject message = new JsonObject();
        message.addProperty("type", type);
        message.addProperty("uuid", uuid);
        if (parentUuid != null) {
            message.addProperty("parentUuid", parentUuid);
        }
        JsonObject inner = new JsonObject();
        inner.addProperty("role", "user".equals(type) ? "user" : "assistant");
        JsonArray content = new JsonArray();
        JsonObject block = new JsonObject();
        block.addProperty("type", "text");
        block.addProperty("text", text);
        content.add(block);
        inner.add("content", content);
        message.add("message", inner);
        return message;
    }

    private static JsonObject toolUseBlock(String id) {
        JsonObject block = new JsonObject();
        block.addProperty("type", "tool_use");
        block.addProperty("id", id);
        block.addProperty("name", "Read");
        JsonObject input = new JsonObject();
        input.addProperty("path", "a.txt");
        block.add("input", input);
        return block;
    }

    private static JsonObject page(List<JsonObject> messages) {
        JsonObject page = new JsonObject();
        page.addProperty("success", true);
        JsonArray array = new JsonArray();
        for (JsonObject message : messages) {
            array.add(message);
        }
        page.add("messages", array);
        page.addProperty("fromTurn", 0);
        page.addProperty("toTurn", 1);
        page.addProperty("totalTurns", 1);
        page.addProperty("hasMore", false);
        page.addProperty("cursorReset", false);
        page.addProperty("sessionTitle", "Live Title");
        return page;
    }

    private static final class RecordingCallback implements QwenMateSession.SessionCallback {
        private final List<List<QwenMateSession.Message>> messageUpdates = new ArrayList<>();
        private final List<String> pageInfos = new ArrayList<>();
        private final AtomicInteger stateChanges = new AtomicInteger();

        @Override
        public void onMessageUpdate(List<QwenMateSession.Message> messages) {
            messageUpdates.add(messages);
        }

        @Override
        public void onStateChange(boolean busy, boolean loading, String error) {
            stateChanges.incrementAndGet();
        }

        @Override
        public void onSessionIdReceived(String sessionId) {
        }

        @Override
        public void onPermissionRequested(PermissionRequest request) {
        }

        @Override
        public void onThinkingStatusChanged(boolean isThinking) {
        }

        @Override
        public void onSlashCommandsReceived(List<String> slashCommands) {
        }

        @Override
        public void onNodeLog(String log) {
        }

        @Override
        public void onSummaryReceived(String summary) {
        }

        @Override
        public void onQwenMateHistoryPageInfo(
                String sessionId, int fromTurn, int totalTurns, boolean hasMore, boolean cursorReset, String sessionTitle) {
            pageInfos.add(sessionId + "|" + fromTurn + "|" + totalTurns + "|" + hasMore);
        }
    }
}
