package com.qwenmate.provider.qwen;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * Incremental tail cursor tests: linear appends, partial lines, turn-state
 * transitions, marker records and reset fallbacks.
 */
public class QwenTranscriptLiveCursorTest {

    private static final String USER = "{\"uuid\":\"u0\",\"parentUuid\":null,\"sessionId\":\"s1\","
            + "\"timestamp\":\"2026-12-26T17:00:00.000Z\",\"type\":\"user\","
            + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"hello\"}]}}";
    private static final String ASSISTANT_TOOL = "{\"uuid\":\"u1\",\"parentUuid\":\"u0\",\"sessionId\":\"s1\","
            + "\"timestamp\":\"2026-12-26T17:00:01.000Z\",\"type\":\"assistant\","
            + "\"message\":{\"role\":\"model\",\"parts\":[{\"text\":\"checking\"},"
            + "{\"functionCall\":{\"id\":\"call_1\",\"name\":\"Read\",\"args\":{\"path\":\"a.txt\"}}}]}}";
    private static final String TOOL_RESULT = "{\"uuid\":\"u2\",\"parentUuid\":\"u1\",\"sessionId\":\"s1\","
            + "\"timestamp\":\"2026-12-26T17:00:02.000Z\",\"type\":\"tool_result\","
            + "\"message\":{\"role\":\"user\",\"parts\":[{\"functionResponse\":{\"id\":\"call_1\","
            + "\"name\":\"Read\",\"response\":{\"output\":\"file text\"}}}]},"
            + "\"toolCallResult\":{\"status\":\"success\",\"result\":\"file text\"}}";
    private static final String ASSISTANT_FINAL = "{\"uuid\":\"u3\",\"parentUuid\":\"u2\",\"sessionId\":\"s1\","
            + "\"timestamp\":\"2026-12-26T17:00:03.000Z\",\"type\":\"assistant\","
            + "\"message\":{\"role\":\"model\",\"parts\":[{\"text\":\"all done\"}]}}";

    private Path tempDir;

    @Before
    public void setUp() throws IOException {
        tempDir = Files.createTempDirectory("qwen-live-cursor-");
    }

    @After
    public void tearDown() throws IOException {
        if (tempDir == null || !Files.exists(tempDir)) {
            return;
        }
        try (Stream<Path> walk = Files.walk(tempDir)) {
            walk.sorted(Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (IOException ignored) {
                    // Best-effort temp cleanup.
                }
            });
        }
    }

    @Test
    public void followsLinearAppendsAndTransitionsTurnState() throws IOException {
        Path file = tempDir.resolve("session.jsonl");
        write(file, USER + "\n" + ASSISTANT_TOOL + "\n");

        QwenTranscriptLiveCursor cursor = QwenTranscriptLiveCursor.openAtEnd(file, true);
        assertEquals("u1", cursor.getLastConversationRecordUuid());
        assertEquals("u1", cursor.getLastRecordUuid());
        assertTrue(cursor.isTurnRunning());
        assertTrue(cursor.poll().newMessages.isEmpty());

        append(file, TOOL_RESULT + "\n");
        QwenTranscriptLiveCursor.PollResult afterResult = cursor.poll();
        assertFalse(afterResult.resetRequired);
        assertEquals(1, afterResult.newMessages.size());
        assertEquals("user", afterResult.newMessages.get(0).get("type").getAsString());
        assertTrue(afterResult.turnRunning);
        assertEquals("u2", cursor.getLastConversationRecordUuid());

        append(file, ASSISTANT_FINAL + "\n");
        QwenTranscriptLiveCursor.PollResult afterFinal = cursor.poll();
        assertFalse(afterFinal.resetRequired);
        assertEquals(1, afterFinal.newMessages.size());
        assertEquals("assistant", afterFinal.newMessages.get(0).get("type").getAsString());
        assertFalse(afterFinal.turnRunning);
        assertEquals("u3", cursor.getLastConversationRecordUuid());
    }

    @Test
    public void partialTrailingLineIsReplayedOnceCompleted() throws IOException {
        Path file = tempDir.resolve("partial.jsonl");
        write(file, USER + "\n");
        String next = ASSISTANT_FINAL.replace("\"parentUuid\":\"u2\"", "\"parentUuid\":\"u0\"") + "\n";
        int split = next.length() / 2;
        append(file, next.substring(0, split));

        QwenTranscriptLiveCursor cursor = QwenTranscriptLiveCursor.openAtEnd(file, true);
        assertEquals("u0", cursor.getLastConversationRecordUuid());
        assertTrue(cursor.poll().newMessages.isEmpty());

        append(file, next.substring(split));
        QwenTranscriptLiveCursor.PollResult result = cursor.poll();
        assertFalse(result.resetRequired);
        assertEquals(1, result.newMessages.size());
        assertEquals("assistant", result.newMessages.get(0).get("type").getAsString());
        assertFalse(result.turnRunning);
    }

    @Test
    public void incompleteLineArrivingLaterIsBufferedUntilNewline() throws IOException {
        Path file = tempDir.resolve("buffer.jsonl");
        write(file, USER + "\n");
        QwenTranscriptLiveCursor cursor = QwenTranscriptLiveCursor.openAtEnd(file, false);

        String line = ASSISTANT_TOOL.replace("\"parentUuid\":\"u0\"", "\"parentUuid\":\"u0\"") + "\n";
        append(file, line.substring(0, 20));
        assertTrue(cursor.poll().newMessages.isEmpty());
        append(file, line.substring(20));
        QwenTranscriptLiveCursor.PollResult result = cursor.poll();
        assertFalse(result.resetRequired);
        assertEquals(1, result.newMessages.size());
        assertTrue(result.turnRunning);
    }

    @Test
    public void markerRecordsControlRunningState() throws IOException {
        Path file = tempDir.resolve("markers.jsonl");
        write(file, USER + "\n" + ASSISTANT_FINAL.replace("\"parentUuid\":\"u2\"", "\"parentUuid\":\"u0\"") + "\n");
        QwenTranscriptLiveCursor cursor = QwenTranscriptLiveCursor.openAtEnd(file, false);
        assertFalse(cursor.isTurnRunning());

        String attempt = "{\"uuid\":\"s0\",\"parentUuid\":\"u3\",\"type\":\"system\","
                + "\"subtype\":\"turn_attempt\",\"timestamp\":\"2026-12-26T17:00:04.000Z\"}";
        append(file, attempt + "\n");
        QwenTranscriptLiveCursor.PollResult started = cursor.poll();
        assertFalse(started.resetRequired);
        assertTrue(started.newMessages.isEmpty());
        assertTrue(started.turnRunning);

        String toolCall = ASSISTANT_TOOL.replace("\"uuid\":\"u1\"", "\"uuid\":\"u4\"")
                .replace("\"parentUuid\":\"u0\"", "\"parentUuid\":\"s0\"");
        String resultLine = TOOL_RESULT.replace("\"uuid\":\"u2\"", "\"uuid\":\"u5\"")
                .replace("\"parentUuid\":\"u1\"", "\"parentUuid\":\"u4\"");
        append(file, toolCall + "\n" + resultLine + "\n");
        QwenTranscriptLiveCursor.PollResult busy = cursor.poll();
        assertFalse(busy.resetRequired);
        assertEquals(2, busy.newMessages.size());
        assertTrue(busy.turnRunning);

        String turnResult = "{\"uuid\":\"s1\",\"parentUuid\":\"u5\",\"type\":\"system\","
                + "\"subtype\":\"turn_result\",\"timestamp\":\"2026-12-26T17:00:05.000Z\"}";
        append(file, turnResult + "\n");
        QwenTranscriptLiveCursor.PollResult finished = cursor.poll();
        assertFalse(finished.resetRequired);
        assertTrue(finished.newMessages.isEmpty());
        assertFalse(finished.turnRunning);
    }

    @Test
    public void truncationAndChainMismatchRequireReset() throws IOException {
        Path file = tempDir.resolve("reset.jsonl");
        write(file, USER + "\n" + ASSISTANT_FINAL.replace("\"parentUuid\":\"u2\"", "\"parentUuid\":\"u0\"") + "\n");
        QwenTranscriptLiveCursor cursor = QwenTranscriptLiveCursor.openAtEnd(file, false);

        String otherBranch = ASSISTANT_TOOL.replace("\"uuid\":\"u1\"", "\"uuid\":\"b1\"")
                .replace("\"parentUuid\":\"u0\"", "\"parentUuid\":\"missing\"");
        append(file, otherBranch + "\n");
        assertTrue(cursor.poll().resetRequired);

        QwenTranscriptLiveCursor truncated = QwenTranscriptLiveCursor.openAtEnd(file, false);
        write(file, USER + "\n");
        assertTrue(truncated.poll().resetRequired);
    }

    @Test
    public void duplicateUuidFragmentRequiresReset() throws IOException {
        Path file = tempDir.resolve("fragment.jsonl");
        write(file, USER + "\n" + ASSISTANT_TOOL + "\n");
        QwenTranscriptLiveCursor cursor = QwenTranscriptLiveCursor.openAtEnd(file, true);

        String fragment = ASSISTANT_TOOL.replace("\"text\":\"checking\"", "\"text\":\" more\"");
        append(file, fragment + "\n");
        assertTrue(cursor.poll().resetRequired);
    }

    @Test
    public void helperRecognizesOnlyFinalAssistantText() {
        JsonObject finalText = QwenTranscriptParser.parseLines(List.of(ASSISTANT_FINAL)).messages.get(0);
        assertTrue(QwenTranscriptLiveCursor.isFinalAssistantTextMessage(finalText));
        assertFalse(QwenTranscriptLiveCursor.isTrailingMessageIncomplete(finalText));

        JsonObject toolCall = QwenTranscriptParser.parseLines(List.of(ASSISTANT_TOOL)).messages.get(0);
        assertFalse(QwenTranscriptLiveCursor.isFinalAssistantTextMessage(toolCall));
        assertTrue(QwenTranscriptLiveCursor.isTrailingMessageIncomplete(toolCall));

        JsonObject thinkingOnly = JsonParser.parseString(
                "{\"type\":\"assistant\",\"message\":{\"role\":\"assistant\",\"content\":["
                        + "{\"type\":\"thinking\",\"thinking\":\"hmm\"}]}}").getAsJsonObject();
        assertFalse(QwenTranscriptLiveCursor.isFinalAssistantTextMessage(thinkingOnly));
        JsonObject user = QwenTranscriptParser.parseLines(List.of(USER)).messages.get(0);
        assertTrue(QwenTranscriptLiveCursor.isTrailingMessageIncomplete(user));
        assertNotNull(finalText.get("message"));
    }

    private static void write(Path file, String content) throws IOException {
        Files.writeString(file, content, StandardCharsets.UTF_8,
                StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING);
    }

    private static void append(Path file, String content) throws IOException {
        Files.writeString(file, content, StandardCharsets.UTF_8, StandardOpenOption.APPEND);
    }
}
