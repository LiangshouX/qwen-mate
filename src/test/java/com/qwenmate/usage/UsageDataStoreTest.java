package com.qwenmate.usage;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Instant;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * Tests for the internal one-shot session exclusion in {@link UsageDataStore}:
 * legacy askOneShot sessions (titles, suggestions, commit messages, prompt
 * enhancement) must vanish from persisted rows, live rebuilds and the
 * session-dimension daily series without affecting normal sessions.
 */
public class UsageDataStoreTest {

    private static final String TITLE_PROMPT =
            "Generate a concise title (3-7 words) for this coding session. "
                    + "The title must be in the SAME LANGUAGE as the user's message.";
    private static final String SUGGESTION_PROMPT =
            "[SUGGESTION MODE: Predict what the user will naturally type next.]\n\n"
                    + "Read the recent user message and predict ONE short next message.";

    @Test
    public void persistedInternalOneShotRowIsExcludedEvenWithinResumeTolerance() throws Exception {
        Path qwenDir = Files.createTempDirectory("usage-internal-persisted");
        long persistedTs = System.currentTimeMillis() - 120_000L;
        String internalId = "794a49fc-1111-4111-8111-111111111111";
        String normalId = "normal-1111-4111-8111-111111111111";
        Path usageFile = qwenDir.resolve("usage_record.jsonl");
        Files.writeString(usageFile,
                persistedLine(internalId, persistedTs, 1000L) + "\n"
                        + persistedLine(normalId, persistedTs, 200L) + "\n",
                StandardCharsets.UTF_8);
        Path chat = writeChat(qwenDir, internalId, persistedTs, TITLE_PROMPT, 1000L);
        // Within the 2s resume tolerance: without the internal filter this row would be kept.
        Files.setLastModifiedTime(chat, FileTime.fromMillis(persistedTs + 1_000L));

        UsageSnapshot snapshot = UsageDataStore.load(qwenDir, true);

        assertTrue(snapshot.dataFileExists);
        assertEquals(1, snapshot.records.size());
        assertEquals(1, snapshot.rawRecordCount);
        assertEquals(0, snapshot.liveSessionCount);
        assertEquals(normalId, snapshot.records.get(0).get("sessionId").getAsString());
    }

    @Test
    public void persistedInternalOneShotRowAlone_leavesNoUsageRecords() throws Exception {
        Path qwenDir = Files.createTempDirectory("usage-internal-only");
        long persistedTs = System.currentTimeMillis() - 300_000L;
        String internalId = "794a49fc-2222-4222-8222-222222222222";
        Files.writeString(qwenDir.resolve("usage_record.jsonl"),
                persistedLine(internalId, persistedTs, 4321L) + "\n",
                StandardCharsets.UTF_8);
        writeChat(qwenDir, internalId, persistedTs, TITLE_PROMPT, 4321L);

        UsageSnapshot snapshot = UsageDataStore.load(qwenDir, true);

        assertTrue(snapshot.dataFileExists);
        assertEquals(0, snapshot.records.size());
        assertEquals(0, snapshot.rawRecordCount);
        assertEquals(0, snapshot.liveSessionCount);

        JsonObject payload = UsageStatsAggregator.buildPayload(
                snapshot, System.currentTimeMillis(), "1.0.0", "0.18.0");
        assertEquals(0L, payload.get("sessionCount").getAsLong());
    }

    @Test
    public void liveInternalOneShotTranscriptIsExcludedFromLiveRecords() throws Exception {
        Path qwenDir = Files.createTempDirectory("usage-internal-live");
        long endMs = System.currentTimeMillis() - 60_000L;
        writeChat(qwenDir, "suggest-1111-4111-8111-111111111111", endMs, SUGGESTION_PROMPT, 321L);

        UsageSnapshot snapshot = UsageDataStore.load(qwenDir, true);

        assertFalse(snapshot.dataFileExists);
        assertEquals(0, snapshot.records.size());
        assertEquals(0, snapshot.liveSessionCount);
    }

    @Test
    public void liveInternalOneShotTranscriptDoesNotHideNormalLiveSession() throws Exception {
        Path qwenDir = Files.createTempDirectory("usage-internal-mixed");
        long endMs = System.currentTimeMillis() - 60_000L;
        String commitPrompt = "Generate a concise commit message for the staged changes.\n\n"
                + "Remember: output only the commit message, wrapped in <commit></commit>, "
                + "with no explanation. Do not run tools.";
        writeChat(qwenDir, "commit-1111-4111-8111-111111111111", endMs, commitPrompt, 900L);
        writeChat(qwenDir, "normal-live", endMs, "Explain this repository", 450L);

        UsageSnapshot snapshot = UsageDataStore.load(qwenDir, true);

        assertEquals(1, snapshot.records.size());
        assertEquals(1, snapshot.liveSessionCount);
        assertEquals("normal-live", snapshot.records.get(0).get("sessionId").getAsString());
    }

    @Test
    public void sessionDailyReturnsEmptyForInternalTranscriptAndDataForNormalTranscript() throws Exception {
        Path qwenDir = Files.createTempDirectory("usage-internal-daily");
        long endMs = System.currentTimeMillis() - 60_000L;
        String internalId = "daily-internal";
        String normalId = "daily-normal";
        writeChat(qwenDir, internalId, endMs, TITLE_PROMPT, 700L);
        writeChat(qwenDir, normalId, endMs, "Explain this repository", 120L);

        JsonArray internalDaily = UsageDataStore.sessionDaily(qwenDir, internalId);
        assertEquals(0, internalDaily.size());

        JsonArray normalDaily = UsageDataStore.sessionDaily(qwenDir, normalId);
        assertEquals(1, normalDaily.size());
        JsonObject day = normalDaily.get(0).getAsJsonObject();
        assertEquals(120L, day.get("tokens").getAsLong());
        assertEquals(1, day.get("sessions").getAsInt());
    }

    private static String persistedLine(String sessionId, long timestamp, long totalTokens) {
        return "{\"version\":1,\"sessionId\":\"" + sessionId + "\",\"timestamp\":" + timestamp
                + ",\"startTime\":" + (timestamp - 60_000L)
                + ",\"models\":{\"m\":{\"requests\":1,\"inputTokens\":" + (totalTokens - 100L)
                + ",\"outputTokens\":100,\"cachedTokens\":0,\"thoughtsTokens\":0,\"totalTokens\":"
                + totalTokens + ",\"totalLatencyMs\":500}}}";
    }

    private static Path writeChat(Path qwenDir, String sessionId, long endMs,
                                  String userPrompt, long totalTokens) throws IOException {
        Path chats = qwenDir.resolve("projects").resolve("demo-project").resolve("chats");
        Files.createDirectories(chats);
        Path chat = chats.resolve(sessionId + ".jsonl");
        String startIso = Instant.ofEpochMilli(endMs - 1_000L).toString();
        String endIso = Instant.ofEpochMilli(endMs).toString();
        String user = "{\"timestamp\":\"" + startIso + "\",\"type\":\"user\",\"cwd\":\"D:\\\\demo\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":"
                + new Gson().toJson(userPrompt) + "}]}}";
        String event = "{\"timestamp\":\"" + endIso + "\",\"type\":\"system\",\"subtype\":\"ui_telemetry\","
                + "\"systemPayload\":{\"uiEvent\":{\"event.name\":\"qwen-code.api_response\","
                + "\"model\":\"m\",\"duration_ms\":1000,"
                + "\"input_token_count\":" + (totalTokens - 10L) + ","
                + "\"output_token_count\":10,"
                + "\"cached_content_token_count\":0,\"thoughts_token_count\":0,"
                + "\"total_token_count\":" + totalTokens + "}}}";
        String assistant = "{\"timestamp\":\"" + endIso + "\",\"type\":\"assistant\","
                + "\"message\":{\"role\":\"model\",\"parts\":[{\"text\":\"ok\"}]}}";
        Files.write(chat, List.of(user, event, assistant), StandardCharsets.UTF_8);
        Files.setLastModifiedTime(chat, FileTime.fromMillis(endMs));
        return chat;
    }
}
