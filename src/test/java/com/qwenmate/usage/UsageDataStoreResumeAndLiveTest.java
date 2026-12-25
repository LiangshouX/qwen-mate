package com.qwenmate.usage;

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

public class UsageDataStoreResumeAndLiveTest {

    private static final long DAY_MS = 24L * 60 * 60 * 1000;
    private static final long NOW_MS = System.currentTimeMillis();

    @Test
    public void liveTranscriptMakesPayloadSupportedWithoutUsageRecordFile() throws Exception {
        Path qwenDir = Files.createTempDirectory("usage-live-only");
        long endMs = NOW_MS - 60_000L;
        writeChat(qwenDir, "live-only-session", endMs, 110L, 100L, 10L);

        UsageSnapshot snapshot = UsageDataStore.load(qwenDir, true);

        assertFalse(snapshot.dataFileExists);
        assertEquals(1, snapshot.records.size());
        assertEquals(1, snapshot.liveSessionCount);

        JsonObject payload = UsageStatsAggregator.buildPayload(
                snapshot, System.currentTimeMillis(), "1.0.0", "0.18.0");
        assertTrue(payload.get("supported").getAsBoolean());
        assertFalse(payload.get("dataFileExists").getAsBoolean());
        assertEquals(1, payload.get("sessionCount").getAsLong());
        JsonObject d7 = payload.getAsJsonObject("windows").getAsJsonObject("d7");
        assertEquals(1, d7.get("sessions").getAsLong());
        assertEquals(110L, d7.get("totalTokens").getAsLong());
    }

    @Test
    public void resumedTranscriptNewerThanPersistedRecordOverridesWithRebuiltTokens() throws Exception {
        Path qwenDir = Files.createTempDirectory("usage-resume-override");
        long persistedTs = NOW_MS - 120_000L;
        String sessionId = "resumed-session";
        Path usageFile = qwenDir.resolve("usage_record.jsonl");
        Files.writeString(usageFile, persistedLine(sessionId, persistedTs, 1000L) + "\n",
                StandardCharsets.UTF_8);

        // GUI --resume continued the session after the usage record was flushed:
        // transcript mtime (persistedTs + 5000) exceeds persistedTs + 2000 tolerance.
        Path chat = writeChat(qwenDir, sessionId, persistedTs + 5_000L, 2500L, 2000L, 500L);
        Files.setLastModifiedTime(chat, FileTime.fromMillis(persistedTs + 5_000L));

        UsageSnapshot snapshot = UsageDataStore.load(qwenDir, true);

        assertTrue(snapshot.dataFileExists);
        assertEquals(1, snapshot.records.size());
        assertEquals(1, snapshot.liveSessionCount);
        JsonObject record = snapshot.records.get(0);
        assertEquals(sessionId, record.get("sessionId").getAsString());
        assertEquals(2500L, record.getAsJsonObject("models").getAsJsonObject("m")
                .get("totalTokens").getAsLong());

        JsonObject payload = UsageStatsAggregator.buildPayload(
                snapshot, persistedTs + 6_000L, "1.0.0", "0.18.0");
        assertEquals(2500L, payload.getAsJsonObject("windows").getAsJsonObject("d7")
                .get("totalTokens").getAsLong());
    }

    @Test
    public void staleTranscriptWithinToleranceKeepsPersistedRecord() throws Exception {
        Path qwenDir = Files.createTempDirectory("usage-resume-tolerance");
        long persistedTs = NOW_MS - 180_000L;
        String sessionId = "stale-session";
        Path usageFile = qwenDir.resolve("usage_record.jsonl");
        Files.writeString(usageFile, persistedLine(sessionId, persistedTs, 1000L) + "\n",
                StandardCharsets.UTF_8);

        Path chat = writeChat(qwenDir, sessionId, persistedTs + 1_000L, 2500L, 2000L, 500L);
        // Within the 2000 ms grace window -> transcript is not authoritative.
        Files.setLastModifiedTime(chat, FileTime.fromMillis(persistedTs + 1_000L));

        UsageSnapshot snapshot = UsageDataStore.load(qwenDir, true);

        assertEquals(1, snapshot.records.size());
        assertEquals(0, snapshot.liveSessionCount);
        JsonObject record = snapshot.records.get(0);
        assertEquals(1000L, record.getAsJsonObject("models").getAsJsonObject("m")
                .get("totalTokens").getAsLong());
    }

    @Test
    public void liveTranscriptOlderThanLegacy35DayWindowIsStillRebuilt() throws Exception {
        Path qwenDir = Files.createTempDirectory("usage-window-extended");
        long endMs = NOW_MS - 60L * DAY_MS;
        Path chat = writeChat(qwenDir, "sixty-day-old-session", endMs, 42L, 40L, 2L);
        Files.setLastModifiedTime(chat, FileTime.fromMillis(endMs));

        UsageSnapshot snapshot = UsageDataStore.load(qwenDir, true);

        assertFalse(snapshot.dataFileExists);
        assertEquals(1, snapshot.records.size());
        assertEquals(1, snapshot.liveSessionCount);
        assertEquals(366L * DAY_MS, UsageSnapshot.LIVE_REBUILD_WINDOW_MS);
    }

    private static String persistedLine(String sessionId, long timestamp, long totalTokens) {
        return "{\"version\":1,\"sessionId\":\"" + sessionId + "\",\"timestamp\":" + timestamp
                + ",\"startTime\":" + (timestamp - 60_000L)
                + ",\"models\":{\"m\":{\"requests\":1,\"inputTokens\":" + (totalTokens - 100L)
                + ",\"outputTokens\":100,\"cachedTokens\":0,\"thoughtsTokens\":0,\"totalTokens\":"
                + totalTokens + ",\"totalLatencyMs\":500}}}";
    }

    private static Path writeChat(Path qwenDir, String sessionId, long endMs,
                                  long totalTokens, long inputTokens, long outputTokens) throws IOException {
        Path chats = qwenDir.resolve("projects").resolve("demo-project").resolve("chats");
        Files.createDirectories(chats);
        Path chat = chats.resolve(sessionId + ".jsonl");
        String startIso = Instant.ofEpochMilli(endMs - 1_000L).toString();
        String endIso = Instant.ofEpochMilli(endMs).toString();
        String first = "{\"timestamp\":\"" + startIso + "\",\"type\":\"user\",\"cwd\":\"D:\\\\demo\"}";
        String event = "{\"timestamp\":\"" + endIso + "\",\"type\":\"system\",\"subtype\":\"ui_telemetry\","
                + "\"systemPayload\":{\"uiEvent\":{\"event.name\":\"qwen-code.api_response\","
                + "\"model\":\"m\",\"duration_ms\":1000,"
                + "\"input_token_count\":" + inputTokens + ","
                + "\"output_token_count\":" + outputTokens + ","
                + "\"cached_content_token_count\":0,\"thoughts_token_count\":0,"
                + "\"total_token_count\":" + totalTokens + "}}}";
        String last = "{\"timestamp\":\"" + endIso + "\",\"type\":\"assistant\"}";
        Files.write(chat, List.of(first, event, last), StandardCharsets.UTF_8);
        return chat;
    }
}
