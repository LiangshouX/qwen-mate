package com.qwenmate.session;

import com.qwenmate.permission.PermissionRequest;
import org.junit.Test;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * R3-D4 Java side: follow-up suggestions travel through the session's own
 * callback handler (per window/tab) instead of a process-wide static broadcast.
 */
public class FollowupSuggestionIsolationTest {

    private static final class RecordingCallback implements QwenMateSession.SessionCallback {
        final List<String> followups = new ArrayList<>();

        @Override
        public void onMessageUpdate(List<QwenMateSession.Message> messages) {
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
        public void onFollowupSuggestion(String payload) {
            followups.add(payload);
        }
    }

    @Test
    public void followupSuggestionRoutesOnlyToBoundSessionCallback() {
        CallbackHandler ai1 = new CallbackHandler();
        CallbackHandler ai2 = new CallbackHandler();
        RecordingCallback cb1 = new RecordingCallback();
        RecordingCallback cb2 = new RecordingCallback();
        ai1.setCallback(cb1);
        ai2.setCallback(cb2);

        String payload = "{\"sessionId\":\"AI1\",\"suggestion\":\"run tests\",\"promptId\":\"p1\"}";
        ai1.notifyFollowupSuggestion(payload);

        assertEquals(List.of(payload), cb1.followups);
        assertTrue("second tab must not receive the first tab's suggestion", cb2.followups.isEmpty());

        // A handler without a bound callback is a safe no-op (and never broadcasts).
        new CallbackHandler().notifyFollowupSuggestion(payload);
        assertTrue(cb2.followups.isEmpty());
    }

    @Test
    public void sessionCallbackFacadeForwardsFollowupToItsOwnHandler() {
        SessionCallbackFacade facade1 = new SessionCallbackFacade(null);
        SessionCallbackFacade facade2 = new SessionCallbackFacade(null);
        RecordingCallback cb1 = new RecordingCallback();
        RecordingCallback cb2 = new RecordingCallback();
        facade1.setCallback(cb1);
        facade2.setCallback(cb2);

        String payload = "{\"sessionId\":\"AI2\",\"suggestion\":\"提交代码\",\"promptId\":\"p2\"}";
        facade2.notifyFollowupSuggestion(payload);

        assertTrue(cb1.followups.isEmpty());
        assertEquals(List.of(payload), cb2.followups);
    }

    @Test
    public void qwenMessageHandlerDeliversFollowupViaInstanceCallbackOnce() {
        SessionState state1 = new SessionState();
        SessionState state2 = new SessionState();
        CallbackHandler handler1 = new CallbackHandler();
        CallbackHandler handler2 = new CallbackHandler();
        RecordingCallback cb1 = new RecordingCallback();
        RecordingCallback cb2 = new RecordingCallback();
        handler1.setCallback(cb1);
        handler2.setCallback(cb2);
        QwenMessageHandler qwen1 = new QwenMessageHandler(state1, handler1);
        QwenMessageHandler qwen2 = new QwenMessageHandler(state2, handler2);

        String payload = "{\"sessionId\":\"AI1\",\"suggestion\":\"run tests\"}";
        qwen1.onMessage("followup_suggestion", payload);
        qwen1.onMessage("followup_suggestion", payload);

        assertNotNull(qwen2);
        assertEquals(List.of(payload), cb1.followups);
        assertTrue(cb2.followups.isEmpty());
    }

    @Test
    public void sessionCallbackAdapterOverridesInstanceLevelFollowupMethod() throws Exception {
        // The adapter must override the default no-op so the window receives suggestions
        // through its own bound session callback.
        Method method = SessionCallbackAdapter.class.getMethod("onFollowupSuggestion", String.class);
        assertEquals(SessionCallbackAdapter.class, method.getDeclaringClass());
    }
}
