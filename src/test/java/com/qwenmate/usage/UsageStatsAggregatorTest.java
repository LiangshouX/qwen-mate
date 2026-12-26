package com.qwenmate.usage;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * Tests for the usage-statistics aggregation (Settings → 用量统计).
 *
 * <p>The semantics under test are the ones Qwen Code Desktop renders:
 * qwen-code's {@code dedupBySessionId()} (last-line-wins for legacy cumulative
 * records, additive {@code runScoped} segments, covering {@code transcriptRebuild}
 * snapshots, deduplicated {@code transcriptSupplement} rows), distinct-session
 * counting, calendar-day "today" vs rolling 7d/30d windows filtered by record
 * end timestamp, totalTokens = input + output (thoughts excluded), cache ratio
 * = cached / input, zero-filled daily buckets, and the Monday-anchored 12-month
 * heatmap.
 */
public class UsageStatsAggregatorTest {

    private static final ZoneId ZONE = ZoneId.systemDefault();
    /** Local noon so window boundaries (midnight) are never hit by rounding. */
    private static final long NOW = LocalDate.of(2026, 10, 9)
            .atTime(LocalTime.NOON).atZone(ZONE).toInstant().toEpochMilli();

    private static long at(LocalDate date, int hour) {
        return date.atTime(hour, 0).atZone(ZONE).toInstant().toEpochMilli();
    }

    private static JsonObject model(long requests, long in, long out, long cached, long think, long total) {
        JsonObject m = new JsonObject();
        m.addProperty("requests", requests);
        m.addProperty("inputTokens", in);
        m.addProperty("outputTokens", out);
        m.addProperty("cachedTokens", cached);
        m.addProperty("thoughtsTokens", think);
        m.addProperty("totalTokens", total);
        m.addProperty("totalLatencyMs", 1000L);
        return m;
    }

    private static JsonObject record(String sessionId, long timestamp, String modelName, JsonObject model) {
        JsonObject r = new JsonObject();
        r.addProperty("version", 1);
        r.addProperty("sessionId", sessionId);
        r.addProperty("timestamp", timestamp);
        r.addProperty("startTime", timestamp - 60_000);
        r.addProperty("project", "/tmp/proj");

        JsonObject models = new JsonObject();
        models.add(modelName, model);
        r.add("models", models);

        JsonObject tools = new JsonObject();
        tools.addProperty("totalCalls", 5);
        tools.addProperty("totalSuccess", 4);
        tools.addProperty("totalFail", 1);
        r.add("tools", tools);

        JsonObject files = new JsonObject();
        files.addProperty("linesAdded", 742);
        files.addProperty("linesRemoved", 11);
        r.add("files", files);

        JsonObject skill = new JsonObject();
        skill.addProperty("count", 2);
        skill.addProperty("success", 2);
        skill.addProperty("fail", 0);
        JsonObject byName = new JsonObject();
        byName.add("qc-helper", skill);
        JsonObject skills = new JsonObject();
        skills.addProperty("totalCalls", 2);
        skills.addProperty("totalSuccess", 2);
        skills.addProperty("totalFail", 0);
        skills.add("byName", byName);
        r.add("skills", skills);
        return r;
    }

    private static JsonObject payload(List<JsonObject> records) {
        UsageSnapshot snapshot = new UsageSnapshot(records, true, "/tmp/usage_record.jsonl", records.size(), 0);
        return UsageStatsAggregator.buildPayload(snapshot, NOW, "0.25.0", "0.18.0");
    }

    private static JsonObject window(JsonObject payload, String key) {
        return payload.getAsJsonObject("windows").getAsJsonObject(key);
    }

    @Test
    public void dedupKeepsLastLinePerLegacySession() {
        JsonObject first = record("s1", at(LocalDate.of(2026, 10, 9), 8), "m", model(1, 1, 1, 0, 0, 2));
        JsonObject second = record("s1", at(LocalDate.of(2026, 10, 9), 9), "m", model(2, 2, 2, 0, 0, 4));
        JsonObject other = record("s2", at(LocalDate.of(2026, 10, 9), 9), "m", model(3, 3, 3, 0, 0, 6));

        List<JsonObject> deduped = UsageStatsAggregator.dedupBySessionId(Arrays.asList(first, other, second));

        assertEquals(2, deduped.size());
        JsonObject s1 = deduped.stream()
                .filter(r -> r.get("sessionId").getAsString().equals("s1"))
                .findFirst().orElseThrow();
        assertEquals(at(LocalDate.of(2026, 10, 9), 9), s1.get("timestamp").getAsLong());
        // s1 contributes only its last segment (2 requests) alongside s2 (3) → 5 total,
        // not 6 from counting the stale first segment too.
        assertEquals(5, window(payload(deduped), "today").get("requests").getAsLong());
    }

    @Test
    public void todayIsCalendarDayWhileSevenDaysIsRolling() {
        JsonObject yesterday = record("old", at(LocalDate.of(2026, 10, 8), 23), "m",
                model(10, 1000, 100, 800, 50, 1100));
        JsonObject today = record("now", at(LocalDate.of(2026, 10, 9), 10), "m",
                model(2, 200, 20, 160, 10, 220));

        JsonObject p = payload(Arrays.asList(yesterday, today));

        assertEquals(1, window(p, "today").get("sessions").getAsLong());
        assertEquals(2, window(p, "today").get("requests").getAsLong());
        assertEquals(2, window(p, "d7").get("sessions").getAsLong());
        assertEquals(12, window(p, "d7").get("requests").getAsLong());
        // Rolling window starts 7*24h before noon Oct 9 → Oct 2 noon.
        assertTrue(window(p, "d7").get("daily").getAsJsonArray().size() >= 7);
    }

    @Test
    public void aggregatesTokensCountersModelsAndSkills() {
        JsonObject r = record("s1", at(LocalDate.of(2026, 10, 9), 10), "model-a",
                model(10, 1000, 100, 800, 50, 1100));
        r.getAsJsonObject("models").add("model-b", model(4, 400, 60, 100, 0, 460));

        JsonObject today = window(payload(List.of(r)), "today");

        assertEquals(1, today.get("sessions").getAsLong());
        assertEquals(14, today.get("requests").getAsLong());
        assertEquals(5, today.get("toolCalls").getAsLong());
        assertEquals(753, today.get("changes").getAsLong());
        assertEquals(1400, today.get("inputTokens").getAsLong());
        assertEquals(160, today.get("outputTokens").getAsLong());
        assertEquals(900, today.get("cachedTokens").getAsLong());
        assertEquals(50, today.get("thoughtsTokens").getAsLong());
        assertEquals(1560, today.get("totalTokens").getAsLong());
        // cache ratio = cached / input = 900 / 1400
        assertEquals(64.3, today.get("cachePct").getAsDouble(), 0.05);

        JsonArray models = today.getAsJsonArray("models");
        assertEquals(2, models.size());
        JsonObject top = models.get(0).getAsJsonObject();
        assertEquals("model-a", top.get("name").getAsString());
        assertEquals(1100, top.get("totalTokens").getAsLong());
        assertEquals(70.5, top.get("sharePct").getAsDouble(), 0.1);
        assertEquals(80.0, top.get("cachePct").getAsDouble(), 0.05);

        JsonArray skills = today.getAsJsonArray("skills");
        assertEquals(1, skills.size());
        assertEquals("qc-helper", skills.get(0).getAsJsonObject().get("name").getAsString());
        assertEquals(2, skills.get(0).getAsJsonObject().get("count").getAsLong());
    }

    @Test
    public void dailyBucketsAreZeroFilledAndOrdered() {
        JsonObject first = record("a", at(LocalDate.of(2026, 10, 3), 10), "m", model(1, 10, 0, 0, 0, 10));
        JsonObject second = record("b", at(LocalDate.of(2026, 10, 9), 11), "m", model(1, 20, 0, 0, 0, 20));

        JsonArray daily = window(payload(Arrays.asList(first, second)), "d7").getAsJsonArray("daily");

        // Oct 2 noon → Oct 9 noon covers 8 local dates; Oct 2 is a partial day.
        assertEquals(8, daily.size());
        assertEquals("2026-10-02", daily.get(0).getAsJsonObject().get("date").getAsString());
        assertEquals("2026-10-09", daily.get(daily.size() - 1).getAsJsonObject().get("date").getAsString());
        assertEquals(0, daily.get(0).getAsJsonObject().get("tokens").getAsLong());
        assertEquals(10, daily.get(1).getAsJsonObject().get("tokens").getAsLong());
        assertEquals(0, daily.get(2).getAsJsonObject().get("tokens").getAsLong());
        assertEquals(20, daily.get(7).getAsJsonObject().get("tokens").getAsLong());

        long sessionSum = 0;
        for (int i = 0; i < daily.size(); i++) {
            sessionSum += daily.get(i).getAsJsonObject().get("sessions").getAsLong();
        }
        assertEquals(2, sessionSum);
    }

    @Test
    public void heatmapStartsOnMondayAndSpansTwelveMonths() {
        JsonObject old = record("old", at(LocalDate.of(2026, 8, 3), 9), "m", model(1, 100, 0, 0, 0, 100));
        JsonObject recent = record("new", at(LocalDate.of(2026, 10, 9), 9), "m", model(1, 50, 0, 45, 0, 50));

        JsonObject heatmap = payload(Arrays.asList(old, recent)).getAsJsonObject("heatmap");

        LocalDate start = LocalDate.parse(heatmap.get("start").getAsString());
        assertEquals(java.time.DayOfWeek.MONDAY, start.getDayOfWeek());
        // 12 months back from Oct 2026 → first day is 2025-11-01, backed to Monday.
        assertTrue(!start.isAfter(LocalDate.of(2025, 11, 3)));
        assertTrue(!start.isBefore(LocalDate.of(2025, 9, 1)));
        assertEquals("2026-10-09", heatmap.get("today").getAsString());

        JsonObject days = heatmap.getAsJsonObject("days");
        assertEquals(100, days.get("2026-08-03").getAsLong());
        assertEquals(50, days.get("2026-10-09").getAsLong());
        assertEquals(100, heatmap.get("maxDayTokens").getAsLong());

        // Daily cache ratio = day cached / day input, for the hover tooltip.
        JsonObject cachePct = heatmap.getAsJsonObject("cachePct");
        assertEquals(0.0, cachePct.get("2026-08-03").getAsDouble(), 0.05);
        assertEquals(90.0, cachePct.get("2026-10-09").getAsDouble(), 0.05);
    }

    @Test
    public void payloadReportsUnsupportedWhenDataFileIsMissing() {
        UsageSnapshot snapshot = new UsageSnapshot(List.of(), false, "/tmp/usage_record.jsonl", 0, 0);
        JsonObject p = UsageStatsAggregator.buildPayload(snapshot, NOW, null, "0.16.0");

        assertFalse(p.get("supported").getAsBoolean());
        assertFalse(p.get("dataFileExists").getAsBoolean());
        assertEquals("0.16.0", p.get("minSupportedVersion").getAsString());
        assertEquals(0, window(p, "today").get("sessions").getAsLong());
    }

    @Test
    public void parseRecordRejectsGarbageAndOtherSchemaVersions() {
        assertNull(UsageDataStore.parseRecord(""));
        assertNull(UsageDataStore.parseRecord("not json"));
        assertNull(UsageDataStore.parseRecord("{\"version\":2,\"sessionId\":\"x\",\"timestamp\":1}"));
        assertNull(UsageDataStore.parseRecord("{\"sessionId\":\"x\"}"));
        assertNotNull(UsageDataStore.parseRecord(
                "{\"version\":1,\"sessionId\":\"x\",\"timestamp\":123}"));
    }

    @Test
    public void transcriptTelemetryRebuildMatchesPersistedFields() throws IOException {
        Path chat = Files.createTempFile("usage-live", ".jsonl");
        try {
            Files.write(chat, Arrays.asList(
                    "{\"timestamp\":\"2026-10-09T02:00:00.000Z\",\"type\":\"system\",\"cwd\":\"D:\\\\proj\","
                            + "\"version\":\"0.25.0\",\"subtype\":\"ui_telemetry\",\"systemPayload\":{\"uiEvent\":{"
                            + "\"event.name\":\"qwen-code.api_response\",\"model\":\"mimo-v2.6-flash\","
                            + "\"duration_ms\":1000,\"input_token_count\":100,\"output_token_count\":10,"
                            + "\"cached_content_token_count\":80,\"thoughts_token_count\":5,"
                            + "\"total_token_count\":110}}}",
                    "{\"timestamp\":\"2026-10-09T02:00:01.000Z\",\"type\":\"system\","
                            + "\"subtype\":\"ui_telemetry\",\"systemPayload\":{\"uiEvent\":{"
                            + "\"event.name\":\"qwen-code.tool_call\",\"function_name\":\"edit\","
                            + "\"duration_ms\":50,\"success\":true,"
                            + "\"metadata\":{\"model_added_lines\":7,\"model_removed_lines\":3,"
                            + "\"user_added_lines\":1,\"user_removed_lines\":0}}}}",
                    "{\"timestamp\":\"2026-10-09T02:00:02.000Z\",\"type\":\"user\"}"),
                    StandardCharsets.UTF_8);

            JsonObject rebuilt = UsageDataStore.parseTranscript(chat, "live-session");

            assertNotNull(rebuilt);
            assertEquals("live-session", rebuilt.get("sessionId").getAsString());
            assertEquals("D:\\proj", rebuilt.get("project").getAsString());
            assertEquals(2000, rebuilt.get("durationMs").getAsLong());

            JsonObject model = rebuilt.getAsJsonObject("models").getAsJsonObject("mimo-v2.6-flash");
            assertEquals(1, model.get("requests").getAsLong());
            assertEquals(100, model.get("inputTokens").getAsLong());
            assertEquals(110, model.get("totalTokens").getAsLong());
            assertEquals(1000, model.get("totalLatencyMs").getAsLong());

            JsonObject tools = rebuilt.getAsJsonObject("tools");
            assertEquals(1, tools.get("totalCalls").getAsLong());
            assertEquals(1, tools.get("totalSuccess").getAsLong());
            assertEquals(50,
                    tools.getAsJsonObject("byName").getAsJsonObject("edit").get("totalDurationMs").getAsLong());

            JsonObject files = rebuilt.getAsJsonObject("files");
            assertEquals(8, files.get("linesAdded").getAsLong());
            assertEquals(3, files.get("linesRemoved").getAsLong());
        } finally {
            Files.deleteIfExists(chat);
        }
    }

    @Test
    public void transcriptWithoutTelemetryYieldsNoRecord() throws IOException {
        Path chat = Files.createTempFile("usage-empty", ".jsonl");
        try {
            Files.write(chat, List.of("{\"timestamp\":\"2026-10-09T02:00:00.000Z\",\"type\":\"user\"}"),
                    StandardCharsets.UTF_8);
            assertNull(UsageDataStore.parseTranscript(chat, "no-events"));
        } finally {
            Files.deleteIfExists(chat);
        }
    }

    @Test
    public void transcriptDailyBucketsTokensPerLocalDayAndZeroFills() throws IOException {
        Path chat = Files.createTempFile("usage-daily", ".jsonl");
        try {
            // Two api_response events on the same day plus one two days later.
            // UTC noon keeps the local date stable across real-world timezones.
            Files.write(chat, Arrays.asList(
                    telemetryLine("2026-10-08T12:00:00.000Z", 100),
                    telemetryLine("2026-10-08T13:00:00.000Z", 50),
                    telemetryLine("2026-10-10T12:00:00.000Z", 25)),
                    StandardCharsets.UTF_8);

            JsonArray daily = UsageDataStore.parseTranscriptDaily(chat);

            assertEquals(3, daily.size());
            assertEquals("2026-10-08", daily.get(0).getAsJsonObject().get("date").getAsString());
            assertEquals(150, daily.get(0).getAsJsonObject().get("tokens").getAsLong());
            // The gap day is zero-filled so the chart keeps a continuous axis.
            assertEquals("2026-10-09", daily.get(1).getAsJsonObject().get("date").getAsString());
            assertEquals(0, daily.get(1).getAsJsonObject().get("tokens").getAsLong());
            assertEquals(25, daily.get(2).getAsJsonObject().get("tokens").getAsLong());
        } finally {
            Files.deleteIfExists(chat);
        }
    }

    @Test
    public void transcriptDailyWithoutTelemetryYieldsEmptySeries() throws IOException {
        Path chat = Files.createTempFile("usage-daily-empty", ".jsonl");
        try {
            Files.write(chat, List.of("{\"timestamp\":\"2026-10-09T02:00:00.000Z\",\"type\":\"user\"}"),
                    StandardCharsets.UTF_8);
            assertEquals(0, UsageDataStore.parseTranscriptDaily(chat).size());
        } finally {
            Files.deleteIfExists(chat);
        }
    }

    private static String telemetryLine(String isoTimestamp, long totalTokens) {
        return "{\"timestamp\":\"" + isoTimestamp + "\",\"type\":\"system\",\"subtype\":\"ui_telemetry\","
                + "\"systemPayload\":{\"uiEvent\":{\"event.name\":\"qwen-code.api_response\","
                + "\"model\":\"m\",\"total_token_count\":" + totalTokens + "}}}";
    }

    /**
     * A usage record shaped like qwen-code 0.31.x's metricsToUsageRecord()
     * output: full tools.byName/files blocks so rebuildCoversRun() can compare
     * counters, and the given request execution ids.
     */
    private static JsonObject cliRecord(String sessionId, long startMs, long endMs, String modelName,
                                        long requests, long totalTokens, long toolCalls, long linesAdded,
                                        String... executionIds) {
        JsonObject r = new JsonObject();
        r.addProperty("version", 1);
        r.addProperty("sessionId", sessionId);
        r.addProperty("timestamp", endMs);
        r.addProperty("startTime", startMs);
        r.addProperty("project", "/tmp/proj");

        JsonObject m = new JsonObject();
        m.addProperty("requests", requests);
        m.addProperty("inputTokens", totalTokens);
        m.addProperty("outputTokens", 0);
        m.addProperty("cachedTokens", 0);
        m.addProperty("thoughtsTokens", 0);
        m.addProperty("totalTokens", totalTokens);
        m.addProperty("totalLatencyMs", 100L);
        JsonObject models = new JsonObject();
        models.add(modelName, m);
        r.add("models", models);

        JsonObject tools = new JsonObject();
        tools.addProperty("totalCalls", toolCalls);
        tools.addProperty("totalSuccess", toolCalls);
        tools.addProperty("totalFail", 0);
        JsonObject tool = new JsonObject();
        tool.addProperty("count", toolCalls);
        tool.addProperty("success", toolCalls);
        tool.addProperty("fail", 0);
        tool.addProperty("totalDurationMs", 10L);
        JsonObject byName = new JsonObject();
        byName.add("edit", tool);
        tools.add("byName", byName);
        r.add("tools", tools);

        JsonObject files = new JsonObject();
        files.addProperty("linesAdded", linesAdded);
        files.addProperty("linesRemoved", 0);
        r.add("files", files);

        if (executionIds.length > 0) {
            JsonArray ids = new JsonArray();
            for (String id : executionIds) {
                ids.add(id);
            }
            r.add("requestExecutionIds", ids);
        }
        return r;
    }

    private static JsonObject skillsJson(long count, String name) {
        JsonObject counter = new JsonObject();
        counter.addProperty("count", count);
        counter.addProperty("success", count);
        counter.addProperty("fail", 0);
        JsonObject byName = new JsonObject();
        byName.add(name, counter);
        JsonObject skills = new JsonObject();
        skills.addProperty("totalCalls", count);
        skills.addProperty("totalSuccess", count);
        skills.addProperty("totalFail", 0);
        skills.add("byName", byName);
        return skills;
    }

    private static long parseIso(String iso) {
        return Instant.parse(iso).toEpochMilli();
    }

    private static String sidecarLine(long timestampMs, JsonObject uiEvent) {
        JsonObject record = new JsonObject();
        record.addProperty("timestamp", Instant.ofEpochMilli(timestampMs).toString());
        record.addProperty("type", "system");
        record.addProperty("subtype", "ui_telemetry");
        JsonObject payload = new JsonObject();
        payload.add("uiEvent", uiEvent);
        record.add("systemPayload", payload);
        return record.toString();
    }

    @Test
    public void runScopedSegmentsAccumulatePerSessionAndCountOnce() {
        long h8 = at(LocalDate.of(2026, 10, 9), 8);
        long h9 = at(LocalDate.of(2026, 10, 9), 9);
        JsonObject seg1 = cliRecord("s1", h8 - 600_000, h8, "m", 1, 1000, 1, 3, "exec-1");
        seg1.addProperty("runScoped", true);
        JsonObject seg2 = cliRecord("s1", h9 - 600_000, h9, "m", 1, 2000, 1, 4, "exec-2");
        seg2.addProperty("runScoped", true);
        JsonObject other = cliRecord("s2", h9 - 90_000, h9 - 30_000, "m", 1, 500, 0, 0, "exec-3");
        other.addProperty("runScoped", true);

        List<JsonObject> deduped = UsageStatsAggregator.dedupBySessionId(Arrays.asList(seg1, seg2, other));

        // Both runs of s1 survive (additive segments), alongside s2.
        assertEquals(3, deduped.size());
        JsonObject p = payload(deduped);
        JsonObject today = window(p, "today");
        assertEquals(2, today.get("sessions").getAsLong());
        assertEquals(3, today.get("requests").getAsLong());
        assertEquals(3500, today.get("totalTokens").getAsLong());
        assertEquals(2, today.get("toolCalls").getAsLong());

        JsonArray rows = p.getAsJsonObject("dimensions").getAsJsonObject("sessions")
                .getAsJsonArray("today");
        assertEquals(2, rows.size());
        JsonObject s1Row = rows.get(0).getAsJsonObject();
        assertEquals("s1", s1Row.get("sessionId").getAsString());
        assertEquals(1, s1Row.get("sessions").getAsLong());
        assertEquals(2, s1Row.get("requests").getAsLong());
        assertEquals(3000, s1Row.get("totalTokens").getAsLong());
        assertEquals(h9, s1Row.get("timestampMs").getAsLong());
    }

    @Test
    public void overlappingRunSegmentsWithSameRequestIdsCollapse() {
        long t = at(LocalDate.of(2026, 10, 9), 10);
        JsonObject first = cliRecord("s1", t - 100_000, t, "m", 1, 1000, 1, 2, "exec-1");
        first.addProperty("runScoped", true);
        JsonObject replay = cliRecord("s1", t - 100_000, t, "m", 1, 1000, 1, 2, "exec-1");
        replay.addProperty("runScoped", true);

        List<JsonObject> deduped = UsageStatsAggregator.dedupBySessionId(Arrays.asList(first, replay));

        assertEquals(1, deduped.size());
        assertEquals(1000, window(payload(deduped), "today").get("totalTokens").getAsLong());
    }

    @Test
    public void disjointRunSegmentsOverlappingInTimeAreBothKept() {
        long t = at(LocalDate.of(2026, 10, 9), 10);
        JsonObject first = cliRecord("s1", t - 100_000, t, "m", 1, 1000, 1, 1, "exec-1");
        first.addProperty("runScoped", true);
        JsonObject second = cliRecord("s1", t - 50_000, t + 50_000, "m", 1, 2000, 1, 1, "exec-2");
        second.addProperty("runScoped", true);

        List<JsonObject> deduped = UsageStatsAggregator.dedupBySessionId(Arrays.asList(first, second));

        // Different execution ids are different consumption, even with overlapping clocks.
        assertEquals(2, deduped.size());
        JsonObject today = window(payload(deduped), "today");
        assertEquals(1, today.get("sessions").getAsLong());
        assertEquals(2, today.get("requests").getAsLong());
        assertEquals(3000, today.get("totalTokens").getAsLong());
    }

    @Test
    public void coveringTranscriptRebuildSupersedesRunsAndKeepsSkills() {
        long h10 = at(LocalDate.of(2026, 10, 9), 10);
        JsonObject run1 = cliRecord("s1", h10 - 900_000, h10 - 600_000, "m", 1, 1000, 1, 3, "exec-1");
        run1.addProperty("runScoped", true);
        run1.add("skills", skillsJson(1, "qc-helper"));
        JsonObject run2 = cliRecord("s1", h10 - 590_000, h10 - 300_000, "m", 1, 2000, 1, 4, "exec-2");
        run2.addProperty("runScoped", true);
        run2.add("skills", skillsJson(1, "qc-helper"));
        JsonObject rebuild = cliRecord("s1", h10 - 950_000, h10 - 100_000, "m",
                3, 3500, 2, 7, "exec-1", "exec-2", "exec-3");
        rebuild.addProperty("transcriptRebuild", true);

        List<JsonObject> deduped = UsageStatsAggregator.dedupBySessionId(Arrays.asList(run1, run2, rebuild));

        // The rebuilt snapshot covers both flushed runs; skills from the covered
        // runs are folded onto it instead of being lost.
        assertEquals(1, deduped.size());
        assertTrue(deduped.get(0).get("transcriptRebuild").getAsBoolean());
        JsonObject today = window(payload(deduped), "today");
        assertEquals(1, today.get("sessions").getAsLong());
        assertEquals(3, today.get("requests").getAsLong());
        assertEquals(3500, today.get("totalTokens").getAsLong());
        JsonArray skills = today.getAsJsonArray("skills");
        assertEquals(1, skills.size());
        assertEquals("qc-helper", skills.get(0).getAsJsonObject().get("name").getAsString());
        assertEquals(2, skills.get(0).getAsJsonObject().get("count").getAsLong());
    }

    @Test
    public void supplementsCountOnlyOnceAndDoNotAddSessionsOrTools() {
        long h11 = at(LocalDate.of(2026, 10, 9), 11);
        JsonObject run = cliRecord("s1", h11 - 300_000, h11 - 100_000, "m", 1, 1000, 1, 1, "exec-1");
        run.addProperty("runScoped", true);
        JsonObject rebuild = cliRecord("s1", h11 - 320_000, h11 - 50_000, "m", 1, 1000, 1, 1, "exec-1");
        rebuild.addProperty("transcriptRebuild", true);
        JsonObject duplicate = cliRecord("s1", h11 - 40_000, h11 - 30_000, "m", 1, 500, 1, 2, "exec-1");
        duplicate.addProperty("transcriptRebuild", true);
        duplicate.addProperty("transcriptSupplement", true);
        JsonObject fresh = cliRecord("s1", h11 - 20_000, h11 - 10_000, "m", 1, 400, 2, 5, "exec-2");
        fresh.addProperty("transcriptRebuild", true);
        fresh.addProperty("transcriptSupplement", true);

        List<JsonObject> deduped = UsageStatsAggregator.dedupBySessionId(
                Arrays.asList(run, rebuild, duplicate, fresh));

        // rebuild supersedes the flushed run; the supplement whose execution id is
        // already counted is dropped; the fresh supplement's tokens count but its
        // tools/lines/session do not.
        assertEquals(2, deduped.size());
        JsonObject today = window(payload(deduped), "today");
        assertEquals(1, today.get("sessions").getAsLong());
        assertEquals(2, today.get("requests").getAsLong());
        assertEquals(1400, today.get("totalTokens").getAsLong());
        assertEquals(1, today.get("toolCalls").getAsLong());
        assertEquals(1, today.get("changes").getAsLong());
    }

    @Test
    public void transcriptRebuildSkipsExcludedExecutionsAndTheirToolCalls() throws IOException {
        Path dir = Files.createTempDirectory("usage-sidecar-exclude");
        Path chat = dir.resolve("sid.jsonl");
        Path sidecar = dir.resolve("sid.telemetry.json");
        try {
            Files.write(chat, Arrays.asList(
                    "{\"timestamp\":\"2026-10-09T02:00:00.000Z\",\"type\":\"user\",\"cwd\":\"D:\\\\proj\"}",
                    "{\"timestamp\":\"2026-10-09T02:00:05.000Z\",\"type\":\"assistant\"}"),
                    StandardCharsets.UTF_8);

            JsonObject responseA = new JsonObject();
            responseA.addProperty("event.name", "qwen-code.api_response");
            responseA.addProperty("event.timestamp", "2026-10-09T02:00:01.000Z");
            responseA.addProperty("execution_id", "exec-a");
            responseA.addProperty("response_id", "resp-a");
            responseA.addProperty("model", "m");
            responseA.addProperty("duration_ms", 100);
            responseA.addProperty("input_token_count", 1000);
            responseA.addProperty("output_token_count", 0);
            responseA.addProperty("cached_content_token_count", 0);
            responseA.addProperty("thoughts_token_count", 0);
            responseA.addProperty("total_token_count", 1000);
            JsonObject responseB = new JsonObject();
            responseB.addProperty("event.name", "qwen-code.api_response");
            responseB.addProperty("event.timestamp", "2026-10-09T02:00:03.000Z");
            responseB.addProperty("execution_id", "exec-b");
            responseB.addProperty("response_id", "resp-b");
            responseB.addProperty("model", "m");
            responseB.addProperty("duration_ms", 100);
            responseB.addProperty("input_token_count", 2000);
            responseB.addProperty("output_token_count", 0);
            responseB.addProperty("cached_content_token_count", 0);
            responseB.addProperty("thoughts_token_count", 0);
            responseB.addProperty("total_token_count", 2000);
            JsonObject toolA = new JsonObject();
            toolA.addProperty("event.name", "qwen-code.tool_call");
            toolA.addProperty("event.timestamp", "2026-10-09T02:00:02.000Z");
            toolA.addProperty("response_id", "resp-a");
            toolA.addProperty("function_name", "edit");
            toolA.addProperty("duration_ms", 10);
            toolA.addProperty("success", true);
            JsonObject toolB = new JsonObject();
            toolB.addProperty("event.name", "qwen-code.tool_call");
            toolB.addProperty("event.timestamp", "2026-10-09T02:00:04.000Z");
            toolB.addProperty("response_id", "resp-b");
            toolB.addProperty("function_name", "edit");
            toolB.addProperty("duration_ms", 10);
            toolB.addProperty("success", true);
            Files.write(sidecar, Arrays.asList(
                    sidecarLine(parseIso("2026-10-09T02:00:01.000Z"), responseA),
                    sidecarLine(parseIso("2026-10-09T02:00:02.000Z"), toolA),
                    sidecarLine(parseIso("2026-10-09T02:00:03.000Z"), responseB),
                    sidecarLine(parseIso("2026-10-09T02:00:04.000Z"), toolB)),
                    StandardCharsets.UTF_8);

            JsonObject remainder = UsageDataStore.parseTranscript(chat, "sid", Set.of("exec-a"));

            assertNotNull(remainder);
            JsonObject model = remainder.getAsJsonObject("models").getAsJsonObject("m");
            assertEquals(1, model.get("requests").getAsLong());
            assertEquals(2000, model.get("totalTokens").getAsLong());
            assertEquals(1, remainder.getAsJsonObject("tools").get("totalCalls").getAsLong());
            JsonArray ids = remainder.getAsJsonArray("requestExecutionIds");
            assertEquals(1, ids.size());
            assertEquals("exec-b", ids.get(0).getAsString());
            // An exclusion set that covers every event yields no record at all.
            assertNull(UsageDataStore.parseTranscript(chat, "sid", Set.of("exec-a", "exec-b")));
        } finally {
            Files.deleteIfExists(chat);
            Files.deleteIfExists(sidecar);
        }
    }

    @Test
    public void transcriptTelemetryRebuildReadsSidecarAndExecutionIds() throws IOException {
        Path dir = Files.createTempDirectory("usage-sidecar");
        Path chat = dir.resolve("sid.jsonl");
        Path sidecar = dir.resolve("sid.telemetry.json");
        try {
            // 0.31.x transcript: no ui_telemetry lines, only usageMetadata on assistant turns.
            Files.write(chat, Arrays.asList(
                    "{\"timestamp\":\"2026-10-09T02:00:00.000Z\",\"type\":\"user\",\"cwd\":\"D:\\\\proj\","
                            + "\"version\":\"0.31.1\",\"message\":{\"role\":\"user\","
                            + "\"parts\":[{\"text\":\"hi\"}]}}",
                    "{\"timestamp\":\"2026-10-09T02:00:03.000Z\",\"type\":\"assistant\","
                            + "\"message\":{\"role\":\"model\",\"parts\":[{\"text\":\"ok\"}]},"
                            + "\"usageMetadata\":{\"promptTokenCount\":100,\"candidatesTokenCount\":10,"
                            + "\"totalTokenCount\":110}}"),
                    StandardCharsets.UTF_8);

            JsonObject response = new JsonObject();
            response.addProperty("event.name", "qwen-code.api_response");
            response.addProperty("event.timestamp", "2026-10-09T02:00:01.000Z");
            response.addProperty("execution_id", "exec-a");
            response.addProperty("model", "m");
            response.addProperty("duration_ms", 200);
            response.addProperty("input_token_count", 100);
            response.addProperty("output_token_count", 10);
            response.addProperty("cached_content_token_count", 0);
            response.addProperty("thoughts_token_count", 0);
            response.addProperty("total_token_count", 110);

            JsonObject error = new JsonObject();
            error.addProperty("event.name", "qwen-code.api_error");
            error.addProperty("event.timestamp", "2026-10-09T02:00:02.500Z");
            error.addProperty("execution_id", "exec-b");
            error.addProperty("model", "m");
            error.addProperty("duration_ms", 300);

            JsonObject tool = new JsonObject();
            tool.addProperty("event.name", "qwen-code.tool_call");
            tool.addProperty("event.timestamp", "2026-10-09T02:00:02.000Z");
            tool.addProperty("function_name", "edit");
            tool.addProperty("duration_ms", 50);
            tool.addProperty("success", true);
            JsonObject meta = new JsonObject();
            meta.addProperty("model_added_lines", 4);
            meta.addProperty("model_removed_lines", 1);
            tool.add("metadata", meta);

            JsonObject lifecycle = new JsonObject();
            lifecycle.addProperty("event.name", "request_lifecycle");
            lifecycle.addProperty("phase", "started");

            Files.write(sidecar, Arrays.asList(
                    sidecarLine(parseIso("2026-10-09T02:00:01.000Z"), response),
                    sidecarLine(parseIso("2026-10-09T02:00:02.000Z"), tool),
                    sidecarLine(parseIso("2026-10-09T02:00:02.500Z"), error),
                    sidecarLine(parseIso("2026-10-09T02:00:02.600Z"), lifecycle)),
                    StandardCharsets.UTF_8);

            JsonObject rebuilt = UsageDataStore.parseTranscript(chat, "sid");

            assertNotNull(rebuilt);
            assertTrue(rebuilt.get("transcriptRebuild").getAsBoolean());
            assertEquals(parseIso("2026-10-09T02:00:00.000Z"), rebuilt.get("startTime").getAsLong());
            assertEquals(parseIso("2026-10-09T02:00:03.000Z"), rebuilt.get("timestamp").getAsLong());
            assertEquals("D:\\proj", rebuilt.get("project").getAsString());
            JsonObject model = rebuilt.getAsJsonObject("models").getAsJsonObject("m");
            // api_error counts as a request + error latency, matching UiTelemetryService.
            assertEquals(2, model.get("requests").getAsLong());
            assertEquals(100, model.get("inputTokens").getAsLong());
            assertEquals(110, model.get("totalTokens").getAsLong());
            assertEquals(1, model.get("errors").getAsLong());
            assertEquals(500, model.get("totalLatencyMs").getAsLong());
            assertEquals(300, model.get("errorLatencyMs").getAsLong());
            JsonArray requestIds = rebuilt.getAsJsonArray("requestExecutionIds");
            assertEquals(2, requestIds.size());
            assertEquals("exec-a", requestIds.get(0).getAsString());
            assertEquals("exec-b", requestIds.get(1).getAsString());
            JsonArray successfulIds = rebuilt.getAsJsonArray("successfulRequestExecutionIds");
            assertEquals(1, successfulIds.size());
            assertEquals("exec-a", successfulIds.get(0).getAsString());
            assertEquals(1, rebuilt.getAsJsonObject("tools").get("totalCalls").getAsLong());
            assertEquals(4, rebuilt.getAsJsonObject("files").get("linesAdded").getAsLong());

            JsonArray daily = UsageDataStore.parseTranscriptDaily(chat);
            assertEquals(1, daily.size());
            assertEquals(110, daily.get(0).getAsJsonObject().get("tokens").getAsLong());
        } finally {
            Files.deleteIfExists(chat);
            Files.deleteIfExists(sidecar);
        }
    }

    @Test
    public void supportedPayloadCarriesCliVersionMetadata() {
        JsonObject p = payload(List.of(record("s", NOW, "m", model(1, 1, 0, 0, 0, 1))));
        assertTrue(p.get("supported").getAsBoolean());
        assertEquals("0.25.0", p.get("cliVersion").getAsString());
        assertEquals("0.18.0", p.get("minSupportedVersion").getAsString());
        assertEquals(NOW, p.get("latestRecordMs").getAsLong());
        assertEquals("/tmp/usage_record.jsonl", p.get("dataFile").getAsString());
    }

    @Test
    public void dimensionsGroupProjectsByPathAndRankByTokens() {
        JsonObject big = record("s1", at(LocalDate.of(2026, 10, 9), 8), "m",
                model(5, 5000, 500, 4000, 0, 5500));
        big.addProperty("project", "D:\\Code\\big");
        JsonObject small = record("s2", at(LocalDate.of(2026, 10, 9), 9), "m",
                model(1, 100, 10, 80, 0, 110));
        small.addProperty("project", "D:\\Code\\small");

        JsonObject p = payload(Arrays.asList(big, small));
        JsonArray todayProjects = p.getAsJsonObject("dimensions")
                .getAsJsonObject("projects").getAsJsonArray("today");

        assertEquals(2, todayProjects.size());
        // Ranked by totalTokens desc — the bigger project leads.
        assertEquals("D:\\Code\\big", todayProjects.get(0).getAsJsonObject().get("project").getAsString());
        assertEquals(5500, todayProjects.get(0).getAsJsonObject().get("totalTokens").getAsLong());
        assertEquals("D:\\Code\\small", todayProjects.get(1).getAsJsonObject().get("project").getAsString());
        // Project groups keep their daily series (the detail view charts it).
        assertTrue(todayProjects.get(0).getAsJsonObject().getAsJsonArray("daily").size() >= 1);
    }

    @Test
    public void dimensionsListSessionsNewestFirstWithResolvedTitles() {
        JsonObject older = record("s-old", at(LocalDate.of(2026, 10, 8), 9), "m",
                model(1, 10, 0, 0, 0, 10));
        older.addProperty("project", "D:\\Code\\a");
        JsonObject newer = record("s-new", at(LocalDate.of(2026, 10, 9), 10), "m",
                model(2, 20, 0, 0, 0, 20));
        newer.addProperty("project", "D:\\Code\\b");

        UsageSnapshot snapshot = new UsageSnapshot(
                Arrays.asList(older, newer), true, "/tmp/usage_record.jsonl", 2, 0);
        JsonObject p = UsageStatsAggregator.buildPayload(
                snapshot, NOW, "0.25.0", "0.18.0", Map.of("s-old", "修 Bug 会话"));

        // The Oct 8 record is outside the today window; d7 holds both.
        JsonArray todaySessions = p.getAsJsonObject("dimensions")
                .getAsJsonObject("sessions").getAsJsonArray("today");
        assertEquals(1, todaySessions.size());
        JsonObject first = todaySessions.get(0).getAsJsonObject();
        assertEquals("s-new", first.get("sessionId").getAsString());
        assertEquals("D:\\Code\\b", first.get("project").getAsString());
        assertEquals(at(LocalDate.of(2026, 10, 9), 10), first.get("timestampMs").getAsLong());
        // Resolved title is attached; unresolved sessions omit the field.
        assertFalse(first.has("title"));

        JsonArray d7Sessions = p.getAsJsonObject("dimensions")
                .getAsJsonObject("sessions").getAsJsonArray("d7");
        assertEquals(2, d7Sessions.size());
        // Newest first across the whole window.
        assertEquals("s-new", d7Sessions.get(0).getAsJsonObject().get("sessionId").getAsString());
        JsonObject second = d7Sessions.get(1).getAsJsonObject();
        assertEquals("s-old", second.get("sessionId").getAsString());
        assertEquals("修 Bug 会话", second.get("title").getAsString());
        // Session rows are slim: no zero-filled daily series.
        assertFalse(first.has("daily") && first.getAsJsonArray("daily").size() > 1);
    }

    @Test
    public void dimensionsExcludeSessionsOutsideTheWindow() {
        JsonObject old = record("s-old", at(LocalDate.of(2026, 8, 1), 9), "m",
                model(1, 10, 0, 0, 0, 10));
        JsonObject today = record("s-now", at(LocalDate.of(2026, 10, 9), 9), "m",
                model(1, 10, 0, 0, 0, 10));

        JsonObject p = payload(Arrays.asList(old, today));

        JsonArray todaySessions = p.getAsJsonObject("dimensions")
                .getAsJsonObject("sessions").getAsJsonArray("today");
        assertEquals(1, todaySessions.size());
        assertEquals("s-now", todaySessions.get(0).getAsJsonObject().get("sessionId").getAsString());
        JsonArray todayProjects = p.getAsJsonObject("dimensions")
                .getAsJsonObject("projects").getAsJsonArray("today");
        assertEquals(1, todayProjects.size());
    }
}
