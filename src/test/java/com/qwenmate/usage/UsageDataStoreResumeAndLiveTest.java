package com.qwenmate.usage;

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

    @Test
    public void persistedRunScopedSegmentsAreAllKeptAndCountedOnce() throws Exception {
        Path qwenDir = Files.createTempDirectory("usage-runscoped");
        String sessionId = "run-scoped-session";
        long end1 = NOW_MS - 180_000L;
        long end2 = NOW_MS - 60_000L;
        Path usageFile = qwenDir.resolve("usage_record.jsonl");
        Files.write(usageFile, List.of(
                runSegmentLine(sessionId, end1 - 60_000L, end1, 1000L, "exec-1"),
                runSegmentLine(sessionId, end2 - 60_000L, end2, 2000L, "exec-2")),
                StandardCharsets.UTF_8);

        UsageSnapshot snapshot = UsageDataStore.load(qwenDir, true);

        assertEquals(2, snapshot.rawRecordCount);
        assertEquals(0, snapshot.liveSessionCount);
        assertEquals(2, snapshot.records.size());
        JsonObject payload = UsageStatsAggregator.buildPayload(
                snapshot, System.currentTimeMillis(), "0.31.1", "0.18.0");
        JsonObject d7 = payload.getAsJsonObject("windows").getAsJsonObject("d7");
        assertEquals(1, d7.get("sessions").getAsLong());
        assertEquals(2, d7.get("requests").getAsLong());
        assertEquals(3000L, d7.get("totalTokens").getAsLong());
    }

    @Test
    public void liveSidecarRemainderMergesWithFlushedRunSegments() throws Exception {
        Path qwenDir = Files.createTempDirectory("usage-sidecar-cover");
        String sessionId = "sidecar-session";
        long base = NOW_MS - 60_000L;
        Path usageFile = qwenDir.resolve("usage_record.jsonl");
        Files.writeString(usageFile,
                runSegmentLine(sessionId, base - 120_000L, base - 60_000L, 1000L, "exec-1") + "\n",
                StandardCharsets.UTF_8);

        // The GUI resumed the session after the run was flushed: the transcript
        // (new 0.31 format, no inline telemetry) points at a telemetry sidecar
        // holding both the flushed execution and the new one. The flushed id is
        // excluded from the rebuild, so the remainder and the flushed run are
        // kept side by side without double counting.
        writeSidecarChat(qwenDir, sessionId, base - 130_000L, base, List.of(
                sidecarApiResponse(base - 120_000L, "m", "exec-1", 1000L),
                sidecarApiResponse(base - 10_000L, "m", "exec-2", 2500L)));

        UsageSnapshot snapshot = UsageDataStore.load(qwenDir, true);

        assertEquals(1, snapshot.rawRecordCount);
        assertEquals(1, snapshot.liveSessionCount);
        assertEquals(2, snapshot.records.size());
        JsonObject payload = UsageStatsAggregator.buildPayload(
                snapshot, base + 1_000L, "0.31.1", "0.18.0");
        JsonObject d7 = payload.getAsJsonObject("windows").getAsJsonObject("d7");
        assertEquals(1, d7.get("sessions").getAsLong());
        assertEquals(2, d7.get("requests").getAsLong());
        assertEquals(3500L, d7.get("totalTokens").getAsLong());
    }

    @Test
    public void unflushedTelemetryIsRecoveredEvenWhenRunFlushedAfterTranscriptWrite() throws Exception {
        Path qwenDir = Files.createTempDirectory("usage-sidecar-late-flush");
        String sessionId = "late-flush-session";
        long base = NOW_MS - 300_000L;
        long transcriptEnd = base - 60_000L;
        Path usageFile = qwenDir.resolve("usage_record.jsonl");
        Files.writeString(usageFile,
                runSegmentLine(sessionId, transcriptEnd - 40_000L, base, 1500L, "exec-new") + "\n",
                StandardCharsets.UTF_8);

        // The sidecar keeps an older telemetry segment (exec-old) that never made it
        // into usage_record.jsonl, plus the execution the flushed run did cover.
        // Both files' mtimes stay at transcriptEnd (earlier than the flushed run's
        // timestamp), reproducing a run that flushed after the last transcript write.
        writeSidecarChat(qwenDir, sessionId, base - 400_000L, transcriptEnd, List.of(
                sidecarApiResponse(base - 380_000L, "m", "exec-old", 800L),
                sidecarApiResponse(base - 70_000L, "m", "exec-new", 1500L)));

        UsageSnapshot snapshot = UsageDataStore.load(qwenDir, true);

        assertEquals(1, snapshot.rawRecordCount);
        assertEquals(1, snapshot.liveSessionCount);
        assertEquals(2, snapshot.records.size());
        JsonObject payload = UsageStatsAggregator.buildPayload(
                snapshot, base + 1_000L, "0.31.1", "0.18.0");
        JsonObject d7 = payload.getAsJsonObject("windows").getAsJsonObject("d7");
        assertEquals(1, d7.get("sessions").getAsLong());
        assertEquals(2, d7.get("requests").getAsLong());
        assertEquals(2300L, d7.get("totalTokens").getAsLong());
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

    private static String runSegmentLine(String sessionId, long startMs, long endMs,
                                         long totalTokens, String executionId) {
        JsonObject m = new JsonObject();
        m.addProperty("requests", 1);
        m.addProperty("inputTokens", totalTokens);
        m.addProperty("outputTokens", 0);
        m.addProperty("cachedTokens", 0);
        m.addProperty("thoughtsTokens", 0);
        m.addProperty("totalTokens", totalTokens);
        m.addProperty("totalLatencyMs", 100L);
        JsonObject models = new JsonObject();
        models.add("m", m);

        JsonObject tools = new JsonObject();
        tools.addProperty("totalCalls", 0);
        tools.addProperty("totalSuccess", 0);
        tools.addProperty("totalFail", 0);
        tools.add("byName", new JsonObject());

        JsonObject files = new JsonObject();
        files.addProperty("linesAdded", 0);
        files.addProperty("linesRemoved", 0);

        JsonArray ids = new JsonArray();
        ids.add(executionId);

        JsonObject r = new JsonObject();
        r.addProperty("version", 1);
        r.addProperty("sessionId", sessionId);
        r.addProperty("timestamp", endMs);
        r.addProperty("startTime", startMs);
        r.addProperty("project", "D:\\demo");
        r.addProperty("runScoped", true);
        r.add("models", models);
        r.add("tools", tools);
        r.add("files", files);
        r.add("requestExecutionIds", ids);
        return r.toString();
    }

    private static void writeSidecarChat(Path qwenDir, String sessionId, long startMs, long endMs,
                                         List<String> events) throws IOException {
        Path chats = qwenDir.resolve("projects").resolve("demo-project").resolve("chats");
        Files.createDirectories(chats);
        Path chat = chats.resolve(sessionId + ".jsonl");
        String startIso = Instant.ofEpochMilli(startMs).toString();
        String endIso = Instant.ofEpochMilli(endMs).toString();
        Files.write(chat, List.of(
                "{\"timestamp\":\"" + startIso + "\",\"type\":\"user\",\"cwd\":\"D:\\\\demo\","
                        + "\"version\":\"0.31.1\",\"message\":{\"role\":\"user\","
                        + "\"parts\":[{\"text\":\"Explain this repository\"}]}}",
                "{\"timestamp\":\"" + endIso + "\",\"type\":\"assistant\","
                        + "\"message\":{\"role\":\"model\",\"parts\":[{\"text\":\"ok\"}]}}"),
                StandardCharsets.UTF_8);
        Path sidecar = chats.resolve(sessionId + ".telemetry.json");
        Files.write(sidecar, events, StandardCharsets.UTF_8);
        Files.setLastModifiedTime(chat, FileTime.fromMillis(endMs));
        Files.setLastModifiedTime(sidecar, FileTime.fromMillis(endMs));
    }

    private static String sidecarApiResponse(long timestampMs, String model, String executionId,
                                             long totalTokens) {
        JsonObject event = new JsonObject();
        event.addProperty("event.name", "qwen-code.api_response");
        event.addProperty("event.timestamp", Instant.ofEpochMilli(timestampMs).toString());
        event.addProperty("execution_id", executionId);
        event.addProperty("model", model);
        event.addProperty("duration_ms", 100);
        event.addProperty("input_token_count", totalTokens);
        event.addProperty("output_token_count", 0);
        event.addProperty("cached_content_token_count", 0);
        event.addProperty("thoughts_token_count", 0);
        event.addProperty("total_token_count", totalTokens);

        JsonObject payload = new JsonObject();
        payload.add("uiEvent", event);
        JsonObject record = new JsonObject();
        record.addProperty("timestamp", Instant.ofEpochMilli(timestampMs).toString());
        record.addProperty("type", "system");
        record.addProperty("subtype", "ui_telemetry");
        record.add("systemPayload", payload);
        return record.toString();
    }
}
