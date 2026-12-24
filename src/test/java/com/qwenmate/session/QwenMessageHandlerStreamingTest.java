package com.qwenmate.session;

import com.qwenmate.permission.PermissionRequest;
import org.junit.Test;

import java.util.List;

import static org.junit.Assert.assertEquals;

/**
 * Guards the streaming dual-channel dedup contract: while a stream is active,
 * thinking deltas only travel through the lightweight thinking channel and never
 * serialize a full message snapshot per token.
 */
public class QwenMessageHandlerStreamingTest {

    @Test
    public void streamingThinkingDeltasNeverBroadcastFullMessageSnapshots() {
        SessionState state = new SessionState();
        state.setProvider("qwen");
        RecordingCallback callback = new RecordingCallback();
        CallbackHandler callbackHandler = new CallbackHandler();
        callbackHandler.setCallback(callback);
        QwenMessageHandler handler = new QwenMessageHandler(state, callbackHandler);

        handler.onMessage("stream_start", "");
        for (int i = 0; i < 10; i++) {
            handler.onMessage("thinking_delta", "thought-" + i);
        }

        assertEquals(10, callback.thinkingDeltaCount);
        assertEquals(0, callback.messageUpdateCount);
    }

    @Test
    public void nonStreamingThinkingDeltaStillRefreshesMessageSnapshot() {
        SessionState state = new SessionState();
        state.setProvider("qwen");
        RecordingCallback callback = new RecordingCallback();
        CallbackHandler callbackHandler = new CallbackHandler();
        callbackHandler.setCallback(callback);
        QwenMessageHandler handler = new QwenMessageHandler(state, callbackHandler);

        handler.onMessage("thinking_delta", "single");

        assertEquals(1, callback.thinkingDeltaCount);
        assertEquals(1, callback.messageUpdateCount);
    }

    private static final class RecordingCallback implements QwenMateSession.SessionCallback {
        private int messageUpdateCount;
        private int thinkingDeltaCount;

        @Override
        public void onMessageUpdate(List<QwenMateSession.Message> messages) {
            messageUpdateCount++;
        }

        @Override
        public void onStateChange(boolean busy, boolean loading, String error) {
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
        public void onThinkingDelta(String delta) {
            thinkingDeltaCount++;
        }
    }
}
