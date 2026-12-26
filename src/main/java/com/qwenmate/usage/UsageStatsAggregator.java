package com.qwenmate.usage;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;

/**
 * Builds the usage-statistics payload consumed by the settings page
 * (Settings → 用量统计).
 *
 * <p>Aggregation semantics mirror qwen-code's own {@code aggregateUsage()},
 * which is what Qwen Code Desktop renders:
 * <ul>
 *   <li>records are deduplicated per project + sessionId using qwen-code's
 *       {@code dedupBySessionId()} semantics: legacy (pre-runScoped) cumulative
 *       lines keep the last one, while 0.31.x+ {@code runScoped} segments are
 *       additive — every non-overlapping run of a session is kept, a
 *       {@code transcriptRebuild} snapshot covers the runs it contains, and
 *       {@code transcriptSupplement} rows only count when not already covered
 *       (tracked through {@code requestExecutionIds});</li>
 *   <li>a window filters by the record's end {@code timestamp}: "today" is the
 *       local calendar day, "7d"/"30d" are rolling windows from now;</li>
 *   <li>{@code sessions} counts distinct session ids, not records — one
 *       session can contribute several run segments to the same window;</li>
 *   <li>{@code totalTokens} sums per-model {@code totalTokens} (= input +
 *       output, thoughts excluded — matching the CLI's
 *       {@code metricsToUsageRecord()});</li>
 *   <li>the "输入" card shows {@code inputTokens} (which already includes cache
 *       reads), "输出" shows output + thoughts, and the cache ratio is
 *       {@code cached / input};</li>
 *   <li>daily charts bucket each record by the local date of its end
 *       timestamp, so a rolling window's first day is a partial day — the same
 *       shape Desktop's line chart shows.</li>
 * </ul>
 */
public final class UsageStatsAggregator {

    public static final String WINDOW_TODAY = "today";
    public static final String WINDOW_7D = "d7";
    public static final String WINDOW_30D = "d30";

    /** Heatmap covers this many calendar months (the current one included). */
    public static final int HEATMAP_MONTHS = 12;

    private static final DateTimeFormatter ISO_DATE = DateTimeFormatter.ISO_LOCAL_DATE;
    private static final long DAY_MS = 24L * 60 * 60 * 1000;
    private static final int TOP_SKILLS = 10;
    private static final String[] COVERAGE_MODEL_FIELDS = {
            "requests", "errors", "inputTokens", "outputTokens",
            "cachedTokens", "thoughtsTokens", "totalTokens"
    };

    private UsageStatsAggregator() {
    }

    /**
     * Returns the current OS timezone, refreshing the JVM's cached default
     * first. A long-lived IDE process caches {@code TimeZone.getDefault()} from
     * startup; when the user changes the system timezone afterwards (e.g.
     * switches between Pacific and Beijing time), the stale zone would keep
     * shifting the "today" boundary until the IDE restarts. Clearing the cached
     * default (only when no explicit {@code user.timezone} override is set)
     * makes date bucketing follow the OS again.
     */
    public static ZoneId currentSystemZone() {
        String explicit = System.getProperty("user.timezone");
        if (explicit == null || explicit.isEmpty()) {
            TimeZone.setDefault(null);
        }
        return ZoneId.systemDefault();
    }

    /**
     * Deduplicates records per project + sessionId — a Java port of
     * qwen-code's {@code dedupBySessionId()}. Legacy cumulative records keep
     * their last line; {@code runScoped} run segments are additive; a
     * {@code transcriptRebuild} snapshot supersedes the runs it covers; and
     * {@code transcriptSupplement} rows are appended only when none of their
     * request execution ids were already counted.
     */
    public static List<JsonObject> dedupBySessionId(List<JsonObject> records) {
        Map<String, String> projectBySession = new LinkedHashMap<>();
        for (JsonObject record : records) {
            if (record == null || !record.has("sessionId")) {
                continue;
            }
            String sessionId = stringField(record, "sessionId");
            String project = stringField(record, "project");
            if (!sessionId.isEmpty() && !project.isEmpty()) {
                projectBySession.putIfAbsent(sessionId, project);
            }
        }
        Map<String, List<JsonObject>> groups = new LinkedHashMap<>();
        for (JsonObject record : records) {
            if (record == null || !record.has("sessionId")) {
                continue;
            }
            String sessionId = stringField(record, "sessionId");
            String project = stringField(record, "project");
            if (project.isEmpty()) {
                project = projectBySession.getOrDefault(sessionId, "");
            }
            groups.computeIfAbsent(sessionId + "\0" + project, k -> new ArrayList<>()).add(record);
        }

        List<JsonObject> out = new ArrayList<>();
        for (List<JsonObject> group : groups.values()) {
            dedupGroup(group, out);
        }
        return out;
    }

    private static void dedupGroup(List<JsonObject> group, List<JsonObject> out) {
        List<JsonObject> runs = new ArrayList<>();
        List<JsonObject> rebuilt = new ArrayList<>();
        List<JsonObject> supplements = new ArrayList<>();
        for (JsonObject record : group) {
            if (boolField(record, "transcriptSupplement")) {
                supplements.add(record);
            } else if (boolField(record, "runScoped")) {
                runs.add(record);
            } else if (boolField(record, "transcriptRebuild")) {
                rebuilt.add(record);
            }
        }
        if (runs.isEmpty()) {
            JsonObject last = group.get(group.size() - 1);
            JsonObject newestRebuild = newestByTimestamp(rebuilt);
            boolean coversSupplement = newestRebuild != null
                    && boolField(last, "transcriptSupplement")
                    && hasValidRequestIds(last) && hasValidRequestIds(newestRebuild)
                    && rebuildCoversRun(newestRebuild, last, true);
            if (newestRebuild != null
                    && (longField(newestRebuild, "timestamp") > longField(last, "timestamp") || coversSupplement)) {
                out.add(newestRebuild);
            } else {
                out.add(last);
            }
            return;
        }

        List<JsonObject> kept = new ArrayList<>();
        for (JsonObject run : runs) {
            JsonObject candidateRun = run;
            boolean keepRun = true;
            for (int i = kept.size() - 1; i >= 0; i--) {
                JsonObject keptRun = kept.get(i);
                boolean overlaps = longField(keptRun, "startTime") < longField(run, "timestamp")
                        && longField(run, "startTime") < longField(keptRun, "timestamp");
                boolean sameWindow = longField(keptRun, "startTime") == longField(run, "startTime")
                        && longField(keptRun, "timestamp") == longField(run, "timestamp");
                if ((overlaps || sameWindow) && !Boolean.FALSE.equals(requestIdsOverlap(keptRun, run))) {
                    boolean partialOverlap = requestIdsPartiallyOverlap(keptRun, run);
                    if (!partialOverlap || rebuildCoversRun(candidateRun, keptRun, true)) {
                        kept.remove(i);
                        candidateRun = withCoveredRunSkills(candidateRun, keptRun);
                    } else if (rebuildCoversRun(keptRun, candidateRun, true)) {
                        kept.set(i, withCoveredRunSkills(keptRun, candidateRun));
                        keepRun = false;
                        break;
                    }
                }
            }
            if (keepRun) {
                kept.add(candidateRun);
            }
        }

        List<JsonObject> coveringSnapshots = new ArrayList<>(rebuilt);
        for (JsonObject record : group) {
            if (!boolField(record, "runScoped")
                    && !boolField(record, "transcriptRebuild")
                    && !boolField(record, "transcriptSupplement")
                    && hasIdentifiedConsumption(record)) {
                coveringSnapshots.add(record);
            }
        }
        JsonObject latestRebuild = newestByTimestamp(coveringSnapshots);
        if (latestRebuild == null) {
            out.addAll(kept);
        } else {
            List<JsonObject> compatibleRuns = new ArrayList<>();
            List<JsonObject> coveredRuns = new ArrayList<>();
            boolean canKeepRebuild = true;
            for (JsonObject run : kept) {
                if (hasRequestIds(run) && hasRequestIds(latestRebuild)) {
                    if (rebuildCoversRun(latestRebuild, run, false)) {
                        coveredRuns.add(run);
                    } else if (Boolean.FALSE.equals(requestIdsOverlap(latestRebuild, run))) {
                        compatibleRuns.add(run);
                    } else if (requestIdsPartiallyOverlap(latestRebuild, run)
                            && countRequestIds(latestRebuild) > countRequestIds(run)
                            && rebuildCoversRun(latestRebuild, run, true)) {
                        coveredRuns.add(run);
                    } else {
                        canKeepRebuild = false;
                        break;
                    }
                    continue;
                }
                if (longField(run, "timestamp") == longField(latestRebuild, "timestamp")
                        && longField(run, "startTime") == longField(latestRebuild, "startTime")) {
                    canKeepRebuild = false;
                    break;
                }
                if (longField(run, "timestamp") <= longField(latestRebuild, "startTime")
                        || longField(latestRebuild, "timestamp") <= longField(run, "startTime")) {
                    compatibleRuns.add(run);
                } else if (!rebuildCoversRun(latestRebuild, run, false)) {
                    canKeepRebuild = false;
                    break;
                } else {
                    coveredRuns.add(run);
                }
            }
            if (canKeepRebuild) {
                if (coveredRuns.isEmpty()) {
                    out.add(latestRebuild);
                } else {
                    out.add(addCoveredRunSkills(latestRebuild, coveredRuns));
                }
                out.addAll(compatibleRuns);
            } else {
                if (!boolField(latestRebuild, "runScoped") && !boolField(latestRebuild, "transcriptRebuild")) {
                    out.add(latestRebuild);
                }
                out.addAll(kept);
            }
        }

        for (JsonObject supplement : supplements) {
            boolean alreadyCounted = false;
            for (JsonObject record : out) {
                if (requestIdsIntersect(supplement, record)) {
                    alreadyCounted = true;
                    break;
                }
            }
            if (!alreadyCounted) {
                out.add(supplement);
            }
        }
    }

    /** {@code left.requestExecutionIds ∩ right.requestExecutionIds}; null when either side has none. */
    private static Boolean requestIdsOverlap(JsonObject left, JsonObject right) {
        if (!(left.has("requestExecutionIds") && right.has("requestExecutionIds"))) {
            return null;
        }
        Set<String> rightIds = idSet(right);
        for (String id : idSet(left)) {
            if (rightIds.contains(id)) {
                return Boolean.TRUE;
            }
        }
        return Boolean.FALSE;
    }

    private static boolean requestIdsIntersect(JsonObject left, JsonObject right) {
        if (!hasRequestIds(left) || !hasRequestIds(right)) {
            return false;
        }
        Set<String> ids = idSet(right.getAsJsonArray("requestExecutionIds"));
        for (String id : idSet(left)) {
            if (ids.contains(id)) {
                return true;
            }
        }
        return false;
    }

    private static boolean requestIdsPartiallyOverlap(JsonObject left, JsonObject right) {
        if (!hasValidRequestIds(left) || !hasValidRequestIds(right)) {
            return false;
        }
        Set<String> leftIds = idSet(left);
        Set<String> rightIds = idSet(right);
        boolean shared = false;
        for (String id : leftIds) {
            if (rightIds.contains(id)) {
                shared = true;
                break;
            }
        }
        if (!shared) {
            return false;
        }
        return leftIds.size() != rightIds.size() || !leftIds.containsAll(rightIds);
    }

    /**
     * Whether {@code rebuilt} covers {@code run}: the run's execution ids are a
     * subset, every per-model counter is at least as large, and the tool/file
     * totals cover the run's. {@code allowLaterStart} mirrors the CLI's
     * override of the start-time guard for partial-overlap run dedup.
     */
    private static boolean rebuildCoversRun(JsonObject rebuilt, JsonObject run, boolean allowLaterStart) {
        if (!allowLaterStart && longField(rebuilt, "startTime") > longField(run, "startTime")) {
            return false;
        }
        boolean runHasIds = hasRequestIds(run);
        boolean rebuiltHasIds = hasRequestIds(rebuilt);
        if (runHasIds && rebuiltHasIds) {
            Set<String> rebuiltIds = idSet(rebuilt);
            for (String id : idSet(run)) {
                if (!rebuiltIds.contains(id)) {
                    return false;
                }
            }
        }
        if (runHasIds != rebuiltHasIds) {
            return false;
        }
        JsonObject runModels = objectField(run, "models");
        JsonObject rebuiltModels = objectField(rebuilt, "models");
        if (runModels == null || rebuiltModels == null) {
            return false;
        }
        for (Map.Entry<String, JsonElement> entry : runModels.entrySet()) {
            if (!entry.getValue().isJsonObject()) {
                return false;
            }
            JsonObject counters = entry.getValue().getAsJsonObject();
            JsonObject full = objectField(rebuiltModels, entry.getKey());
            if (full == null) {
                return false;
            }
            for (String field : COVERAGE_MODEL_FIELDS) {
                if (longField(full, field) < longField(counters, field)) {
                    return false;
                }
            }
        }
        return toolsAndFilesCoverRun(rebuilt, run);
    }

    private static boolean toolsAndFilesCoverRun(JsonObject rebuilt, JsonObject run) {
        JsonObject rebuiltTools = objectField(rebuilt, "tools");
        JsonObject runTools = objectField(run, "tools");
        JsonObject rebuiltFiles = objectField(rebuilt, "files");
        JsonObject runFiles = objectField(run, "files");
        if (rebuiltTools == null || runTools == null || rebuiltFiles == null || runFiles == null) {
            return false;
        }
        JsonObject rebuiltByName = objectField(rebuiltTools, "byName");
        JsonObject runByName = objectField(runTools, "byName");
        if (rebuiltByName == null || runByName == null) {
            return false;
        }
        if (longField(rebuiltTools, "totalCalls") < longField(runTools, "totalCalls")
                || longField(rebuiltTools, "totalSuccess") < longField(runTools, "totalSuccess")
                || longField(rebuiltTools, "totalFail") < longField(runTools, "totalFail")
                || longField(rebuiltFiles, "linesAdded") < longField(runFiles, "linesAdded")
                || longField(rebuiltFiles, "linesRemoved") < longField(runFiles, "linesRemoved")) {
            return false;
        }
        for (Map.Entry<String, JsonElement> entry : runByName.entrySet()) {
            if (!entry.getValue().isJsonObject()) {
                return false;
            }
            JsonObject counters = entry.getValue().getAsJsonObject();
            JsonObject full = objectField(rebuiltByName, entry.getKey());
            if (full == null
                    || longField(full, "count") < longField(counters, "count")
                    || longField(full, "success") < longField(counters, "success")
                    || longField(full, "fail") < longField(counters, "fail")) {
                return false;
            }
        }
        return true;
    }

    /** Keeps the richer skills block when two overlapping runs collapse into one. */
    private static JsonObject withCoveredRunSkills(JsonObject winner, JsonObject covered) {
        JsonObject source = compareSkills(winner, covered) >= 0 ? winner : covered;
        JsonObject sourceSkills = objectField(source, "skills");
        if (source == winner || sourceSkills == null) {
            return winner;
        }
        JsonObject result = winner.deepCopy();
        result.add("skills", sourceSkills.deepCopy());
        return result;
    }

    /** Adds every covered run's skill invocations onto a covering snapshot (CLI merge). */
    private static JsonObject addCoveredRunSkills(JsonObject snapshot, List<JsonObject> coveredRuns) {
        JsonObject result = snapshot.deepCopy();
        JsonObject existing = objectField(result, "skills");
        long totalCalls = existing == null ? 0 : longField(existing, "totalCalls");
        long totalSuccess = existing == null ? 0 : longField(existing, "totalSuccess");
        long totalFail = existing == null ? 0 : longField(existing, "totalFail");
        Map<String, long[]> mergedByName = new LinkedHashMap<>();
        if (existing != null) {
            JsonObject byName = objectField(existing, "byName");
            if (byName != null) {
                for (Map.Entry<String, JsonElement> entry : byName.entrySet()) {
                    if (entry.getValue().isJsonObject()) {
                        mergedByName.put(entry.getKey(), skillCounters(entry.getValue().getAsJsonObject()));
                    }
                }
            }
        }
        for (JsonObject run : coveredRuns) {
            JsonObject skills = objectField(run, "skills");
            if (skills == null) {
                continue;
            }
            totalCalls += longField(skills, "totalCalls");
            totalSuccess += longField(skills, "totalSuccess");
            totalFail += longField(skills, "totalFail");
            JsonObject byName = objectField(skills, "byName");
            if (byName == null) {
                continue;
            }
            for (Map.Entry<String, JsonElement> entry : byName.entrySet()) {
                if (!entry.getValue().isJsonObject()) {
                    continue;
                }
                long[] added = skillCounters(entry.getValue().getAsJsonObject());
                long[] current = mergedByName.computeIfAbsent(entry.getKey(), k -> new long[3]);
                current[0] += added[0];
                current[1] += added[1];
                current[2] += added[2];
            }
        }
        if (mergedByName.isEmpty() && existing == null) {
            return result;
        }
        JsonObject skills = new JsonObject();
        skills.addProperty("totalCalls", totalCalls);
        skills.addProperty("totalSuccess", totalSuccess);
        skills.addProperty("totalFail", totalFail);
        JsonObject byNameJson = new JsonObject();
        for (Map.Entry<String, long[]> entry : mergedByName.entrySet()) {
            JsonObject counter = new JsonObject();
            counter.addProperty("count", entry.getValue()[0]);
            counter.addProperty("success", entry.getValue()[1]);
            counter.addProperty("fail", entry.getValue()[2]);
            byNameJson.add(entry.getKey(), counter);
        }
        skills.add("byName", byNameJson);
        result.add("skills", skills);
        return result;
    }

    private static long[] skillCounters(JsonObject skill) {
        return new long[]{
                longField(skill, "count"),
                longField(skill, "success"),
                longField(skill, "fail")
        };
    }

    /** Compares the skill blocks of two runs (totalCalls, totalSuccess, totalFail, byName coverage). */
    private static int compareSkills(JsonObject left, JsonObject right) {
        long[] leftTuple = skillsTuple(left);
        long[] rightTuple = skillsTuple(right);
        for (int i = 0; i < leftTuple.length; i++) {
            if (leftTuple[i] != rightTuple[i]) {
                return Long.compare(leftTuple[i], rightTuple[i]);
            }
        }
        return 0;
    }

    private static long[] skillsTuple(JsonObject record) {
        JsonObject skills = objectField(record, "skills");
        if (skills == null) {
            return new long[4];
        }
        long byNameCoverage = 0;
        JsonObject byName = objectField(skills, "byName");
        if (byName != null) {
            for (Map.Entry<String, JsonElement> entry : byName.entrySet()) {
                if (!entry.getValue().isJsonObject()) {
                    continue;
                }
                long[] counters = skillCounters(entry.getValue().getAsJsonObject());
                byNameCoverage += counters[0] + counters[1] + counters[2];
            }
        }
        return new long[]{
                longField(skills, "totalCalls"),
                longField(skills, "totalSuccess"),
                longField(skills, "totalFail"),
                byNameCoverage
        };
    }

    private static boolean hasValidRequestIds(JsonObject record) {
        if (!record.has("requestExecutionIds") || !record.get("requestExecutionIds").isJsonArray()) {
            return false;
        }
        JsonArray ids = record.getAsJsonArray("requestExecutionIds");
        if (ids.isEmpty()) {
            return false;
        }
        Set<String> seen = new LinkedHashSet<>();
        for (JsonElement element : ids) {
            if (!element.isJsonPrimitive() || !element.getAsJsonPrimitive().isString()) {
                return false;
            }
            String id = element.getAsString();
            if (id.isEmpty() || !seen.add(id)) {
                return false;
            }
        }
        return true;
    }

    private static boolean hasRequestIds(JsonObject record) {
        if (!record.has("requestExecutionIds") || !record.get("requestExecutionIds").isJsonArray()) {
            return false;
        }
        return !record.getAsJsonArray("requestExecutionIds").isEmpty();
    }

    private static int countRequestIds(JsonObject record) {
        if (!hasRequestIds(record)) {
            return 0;
        }
        return record.getAsJsonArray("requestExecutionIds").size();
    }

    private static Set<String> idSet(JsonObject record) {
        if (!hasRequestIds(record)) {
            return new LinkedHashSet<>();
        }
        return idSet(record.getAsJsonArray("requestExecutionIds"));
    }

    private static Set<String> idSet(JsonArray array) {
        Set<String> ids = new LinkedHashSet<>();
        for (JsonElement element : array) {
            if (element.isJsonPrimitive()) {
                ids.add(element.getAsString());
            }
        }
        return ids;
    }

    /** A cumulative snapshot carrying both execution ids and model counters (CLI identified consumption). */
    private static boolean hasIdentifiedConsumption(JsonObject record) {
        return record.has("project") && record.get("project").isJsonPrimitive()
                && hasValidRequestIds(record)
                && objectField(record, "models") != null;
    }

    private static JsonObject newestByTimestamp(List<JsonObject> records) {
        JsonObject newest = null;
        long newestTs = Long.MIN_VALUE;
        for (JsonObject record : records) {
            long ts = longField(record, "timestamp");
            if (newest == null || ts > newestTs) {
                newest = record;
                newestTs = ts;
            }
        }
        return newest;
    }

    /**
     * Builds the full payload: metadata, the three time windows, and the
     * 12-month daily heatmap.
     *
     * @param snapshot          merged dataset (already deduplicated)
     * @param nowMs             evaluation time (injectable for tests)
     * @param cliVersion        detected Qwen Code CLI version, may be null
     * @param minSupportedVersion minimum version that records usage data
     */
    public static JsonObject buildPayload(
            UsageSnapshot snapshot,
            long nowMs,
            String cliVersion,
            String minSupportedVersion
    ) {
        return buildPayload(snapshot, nowMs, cliVersion, minSupportedVersion, Map.of());
    }

    /**
     * Dimension-aware variant: additionally groups each window by project
     * (full stats per group, including the daily series the charts need) and
     * by session (slim stats; the per-day series for a selected session is
     * rebuilt from its transcript on demand). Session groups carry a
     * {@code title} when {@code sessionTitles} provides one — the same title
     * chain the history panel renders; sessions without one fall back to a
     * truncated id on the frontend.
     *
     * @param sessionTitles sessionId → display title (see SessionTitleIndex)
     */
    public static JsonObject buildPayload(
            UsageSnapshot snapshot,
            long nowMs,
            String cliVersion,
            String minSupportedVersion,
            Map<String, String> sessionTitles
    ) {
        ZoneId zone = currentSystemZone();
        List<JsonObject> records = snapshot.records;

        JsonObject payload = new JsonObject();
        payload.addProperty("generatedAtMs", nowMs);
        // Pure-GUI users have no usage_record.jsonl but still have live transcript
        // sessions rebuilt from chats/<sessionId>.jsonl(+.telemetry.json) — those
        // count as supported data.
        payload.addProperty("supported", snapshot.dataFileExists || !records.isEmpty());
        payload.addProperty("dataFileExists", snapshot.dataFileExists);
        payload.addProperty("dataFile", snapshot.dataFile);
        payload.addProperty("recordCount", snapshot.rawRecordCount);
        payload.addProperty("sessionCount", distinctSessionCount(records));
        payload.addProperty("liveSessionCount", snapshot.liveSessionCount);
        payload.addProperty("cliVersion", cliVersion == null ? "" : cliVersion);
        payload.addProperty("minSupportedVersion", minSupportedVersion);

        long earliest = 0;
        long latest = 0;
        for (JsonObject record : records) {
            long ts = longField(record, "timestamp");
            if (earliest == 0 || (ts > 0 && ts < earliest)) {
                earliest = ts;
            }
            if (ts > latest) {
                latest = ts;
            }
        }
        payload.addProperty("earliestRecordMs", earliest);
        payload.addProperty("latestRecordMs", latest);

        long todayStartMs = startOfDayMs(nowMs, zone);
        JsonObject windows = new JsonObject();
        windows.add(WINDOW_TODAY, windowStats(records, todayStartMs, nowMs, zone));
        windows.add(WINDOW_7D, windowStats(records, nowMs - 7 * DAY_MS, nowMs, zone));
        windows.add(WINDOW_30D, windowStats(records, nowMs - 30 * DAY_MS, nowMs, zone));
        payload.add("windows", windows);

        payload.add("heatmap", heatmapStats(records, nowMs, zone));

        JsonObject dimensions = new JsonObject();
        JsonObject projects = new JsonObject();
        projects.add(WINDOW_TODAY, projectGroups(records, todayStartMs, nowMs, zone));
        projects.add(WINDOW_7D, projectGroups(records, nowMs - 7 * DAY_MS, nowMs, zone));
        projects.add(WINDOW_30D, projectGroups(records, nowMs - 30 * DAY_MS, nowMs, zone));
        dimensions.add("projects", projects);
        JsonObject sessions = new JsonObject();
        sessions.add(WINDOW_TODAY, sessionGroups(records, todayStartMs, nowMs, zone, sessionTitles));
        sessions.add(WINDOW_7D, sessionGroups(records, nowMs - 7 * DAY_MS, nowMs, zone, sessionTitles));
        sessions.add(WINDOW_30D, sessionGroups(records, nowMs - 30 * DAY_MS, nowMs, zone, sessionTitles));
        dimensions.add("sessions", sessions);
        payload.add("dimensions", dimensions);
        return payload;
    }

    private static long distinctSessionCount(List<JsonObject> records) {
        Set<String> sessionIds = new LinkedHashSet<>();
        int anonymous = 0;
        for (JsonObject record : records) {
            if (boolField(record, "transcriptSupplement")) {
                continue;
            }
            String sessionId = stringField(record, "sessionId");
            sessionIds.add(sessionId.isEmpty() ? "#" + anonymous++ : sessionId);
        }
        return sessionIds.size();
    }

    /** Window aggregate: headline counters, token split, models, skills, daily buckets. */
    static JsonObject windowStats(List<JsonObject> records, long startMs, long endMs, ZoneId zone) {
        return windowStats(records, startMs, endMs, zone, true);
    }

    /**
     * Window aggregate with an optional daily series. Group rows pass
     * {@code withDaily=false}: dropping the zero-filled series keeps a 30-day
     * window's session list from bloating the payload.
     */
    static JsonObject windowStats(List<JsonObject> records, long startMs, long endMs,
                                  ZoneId zone, boolean withDaily) {
        Set<String> sessionIds = new LinkedHashSet<>();
        int anonymousSessions = 0;
        long requests = 0;
        long toolCalls = 0;
        long linesAdded = 0;
        long linesRemoved = 0;
        long input = 0;
        long output = 0;
        long cached = 0;
        long thoughts = 0;
        long total = 0;

        Map<String, long[]> models = new LinkedHashMap<>();  // [requests, in, out, cache, think, total]
        Map<String, Long> skills = new LinkedHashMap<>();
        Map<String, Long> dailyTokens = new LinkedHashMap<>();
        Map<String, Set<String>> dailySessions = new LinkedHashMap<>();

        for (JsonObject record : records) {
            long ts = longField(record, "timestamp");
            if (ts < startMs || ts > endMs) {
                continue;
            }
            boolean supplement = boolField(record, "transcriptSupplement");
            String sessionKey = null;
            if (!supplement) {
                String sessionId = stringField(record, "sessionId");
                sessionKey = sessionId.isEmpty() ? "#" + anonymousSessions++ : sessionId;
                sessionIds.add(sessionKey);
            }

            long recordTotal = 0;
            JsonObject modelsJson = objectField(record, "models");
            if (modelsJson != null) {
                for (Map.Entry<String, JsonElement> entry : modelsJson.entrySet()) {
                    if (!entry.getValue().isJsonObject()) {
                        continue;
                    }
                    JsonObject m = entry.getValue().getAsJsonObject();
                    long mReq = longField(m, "requests");
                    long mIn = longField(m, "inputTokens");
                    long mOut = longField(m, "outputTokens");
                    long mCache = longField(m, "cachedTokens");
                    long mThink = longField(m, "thoughtsTokens");
                    long mTotal = m.has("totalTokens")
                            ? longField(m, "totalTokens") : mIn + mOut;

                    requests += mReq;
                    input += mIn;
                    output += mOut;
                    cached += mCache;
                    thoughts += mThink;
                    total += mTotal;
                    recordTotal += mTotal;

                    long[] agg = models.computeIfAbsent(entry.getKey(), k -> new long[6]);
                    agg[0] += mReq;
                    agg[1] += mIn;
                    agg[2] += mOut;
                    agg[3] += mCache;
                    agg[4] += mThink;
                    agg[5] += mTotal;
                }
            }

            if (!supplement) {
                JsonObject tools = objectField(record, "tools");
                if (tools != null) {
                    toolCalls += longField(tools, "totalCalls");
                }
                JsonObject files = objectField(record, "files");
                if (files != null) {
                    linesAdded += longField(files, "linesAdded");
                    linesRemoved += longField(files, "linesRemoved");
                }
                JsonObject skillsByName = objectField(objectField(record, "skills"), "byName");
                if (skillsByName != null) {
                    for (Map.Entry<String, JsonElement> entry : skillsByName.entrySet()) {
                        if (!entry.getValue().isJsonObject()) {
                            continue;
                        }
                        long count = longField(entry.getValue().getAsJsonObject(), "count");
                        skills.merge(entry.getKey(), count, Long::sum);
                    }
                }
            }

            String day = Instant.ofEpochMilli(ts).atZone(zone).toLocalDate().format(ISO_DATE);
            dailyTokens.merge(day, recordTotal, Long::sum);
            if (sessionKey != null) {
                dailySessions.computeIfAbsent(day, k -> new LinkedHashSet<>()).add(sessionKey);
            }
        }

        JsonObject stats = new JsonObject();
        stats.addProperty("startMs", startMs);
        stats.addProperty("endMs", endMs);
        stats.addProperty("sessions", sessionIds.size());
        stats.addProperty("requests", requests);
        stats.addProperty("toolCalls", toolCalls);
        stats.addProperty("changes", linesAdded + linesRemoved);
        stats.addProperty("linesAdded", linesAdded);
        stats.addProperty("linesRemoved", linesRemoved);
        stats.addProperty("inputTokens", input);
        stats.addProperty("outputTokens", output);
        stats.addProperty("cachedTokens", cached);
        stats.addProperty("thoughtsTokens", thoughts);
        stats.addProperty("totalTokens", total);
        stats.addProperty("cachePct", input > 0 ? round1(cached * 100.0 / input) : 0);

        // Models ranked by token share (the Desktop "模型份额" list).
        List<Map.Entry<String, long[]>> ranked = new ArrayList<>(models.entrySet());
        ranked.sort((a, b) -> Long.compare(b.getValue()[5], a.getValue()[5]));
        JsonArray modelArray = new JsonArray();
        for (Map.Entry<String, long[]> entry : ranked) {
            long[] m = entry.getValue();
            JsonObject model = new JsonObject();
            model.addProperty("name", entry.getKey());
            model.addProperty("requests", m[0]);
            model.addProperty("inputTokens", m[1]);
            model.addProperty("outputTokens", m[2]);
            model.addProperty("cachedTokens", m[3]);
            model.addProperty("thoughtsTokens", m[4]);
            model.addProperty("totalTokens", m[5]);
            model.addProperty("sharePct", total > 0 ? round1(m[5] * 100.0 / total) : 0);
            model.addProperty("cachePct", m[1] > 0 ? round1(m[3] * 100.0 / m[1]) : 0);
            modelArray.add(model);
        }
        stats.add("models", modelArray);

        List<Map.Entry<String, Long>> rankedSkills = new ArrayList<>(skills.entrySet());
        rankedSkills.sort((a, b) -> Long.compare(b.getValue(), a.getValue()));
        JsonArray skillArray = new JsonArray();
        for (Map.Entry<String, Long> entry : rankedSkills) {
            if (skillArray.size() >= TOP_SKILLS) {
                break;
            }
            JsonObject skill = new JsonObject();
            skill.addProperty("name", entry.getKey());
            skill.addProperty("count", entry.getValue());
            skillArray.add(skill);
        }
        stats.add("skills", skillArray);

        // Zero-filled daily buckets so charts keep a continuous x axis.
        JsonArray dailyArray = new JsonArray();
        if (withDaily) {
            LocalDate cursor = Instant.ofEpochMilli(startMs).atZone(zone).toLocalDate();
            LocalDate last = Instant.ofEpochMilli(endMs).atZone(zone).toLocalDate();
            while (!cursor.isAfter(last)) {
                String key = cursor.format(ISO_DATE);
                JsonObject day = new JsonObject();
                day.addProperty("date", key);
                day.addProperty("tokens", dailyTokens.getOrDefault(key, 0L));
                day.addProperty("sessions", dailySessions.getOrDefault(key, Set.of()).size());
                dailyArray.add(day);
                cursor = cursor.plusDays(1);
            }
        }
        stats.add("daily", dailyArray);
        return stats;
    }

    /**
     * 12-month heatmap: {@code start} is the Monday of the week containing the
     * first day of the month 11 months ago (so month labels line up like the
     * Desktop heatmap), {@code today} marks the last real cell, {@code days}
     * is a sparse date → tokens map, and {@code cachePct} is a sparse
     * date → daily cache ratio (cached / input, 0-100) for the hover tooltip.
     */
    static JsonObject heatmapStats(List<JsonObject> records, long nowMs, ZoneId zone) {
        LocalDate today = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate();
        LocalDate firstDay = today.withDayOfMonth(1).minusMonths(HEATMAP_MONTHS - 1L);
        LocalDate start = firstDay.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        long startMs = start.atStartOfDay(zone).toInstant().toEpochMilli();

        Map<String, long[]> days = new LinkedHashMap<>();   // date -> [tokens, input, cached]
        for (JsonObject record : records) {
            long ts = longField(record, "timestamp");
            if (ts < startMs || ts > nowMs) {
                continue;
            }
            long tokens = 0;
            long input = 0;
            long cached = 0;
            JsonObject modelsJson = objectField(record, "models");
            if (modelsJson != null) {
                for (Map.Entry<String, JsonElement> entry : modelsJson.entrySet()) {
                    if (!entry.getValue().isJsonObject()) {
                        continue;
                    }
                    JsonObject m = entry.getValue().getAsJsonObject();
                    tokens += m.has("totalTokens")
                            ? longField(m, "totalTokens")
                            : longField(m, "inputTokens") + longField(m, "outputTokens");
                    input += longField(m, "inputTokens");
                    cached += longField(m, "cachedTokens");
                }
            }
            String day = Instant.ofEpochMilli(ts).atZone(zone).toLocalDate().format(ISO_DATE);
            long[] bucket = days.computeIfAbsent(day, k -> new long[3]);
            bucket[0] += tokens;
            bucket[1] += input;
            bucket[2] += cached;
        }

        JsonObject heatmap = new JsonObject();
        heatmap.addProperty("start", start.format(ISO_DATE));
        heatmap.addProperty("today", today.format(ISO_DATE));
        JsonObject daysJson = new JsonObject();
        JsonObject cacheJson = new JsonObject();
        long max = 0;
        for (Map.Entry<String, long[]> entry : days.entrySet()) {
            long[] value = entry.getValue();
            daysJson.addProperty(entry.getKey(), value[0]);
            max = Math.max(max, value[0]);
            // Days with no input tokens have no meaningful ratio — omit them.
            if (value[1] > 0) {
                cacheJson.addProperty(entry.getKey(), round1(value[2] * 100.0 / value[1]));
            }
        }
        heatmap.add("days", daysJson);
        heatmap.add("cachePct", cacheJson);
        heatmap.addProperty("maxDayTokens", max);
        return heatmap;
    }

    /**
     * Per-project groups of one window, ranked by token share — the same
     * shape qwen-code's {@code aggregateUsage()} exposes as {@code projects}.
     * Each group is a full window-stats object (daily series included, the
     * project detail view charts it) plus the raw {@code project} path; the
     * frontend derives the display name from it.
     */
    static JsonArray projectGroups(List<JsonObject> records, long startMs, long endMs, ZoneId zone) {
        Map<String, List<JsonObject>> byProject = new LinkedHashMap<>();
        for (JsonObject record : records) {
            long ts = longField(record, "timestamp");
            if (ts < startMs || ts > endMs) {
                continue;
            }
            byProject.computeIfAbsent(stringField(record, "project"), k -> new ArrayList<>()).add(record);
        }

        List<JsonObject> groups = new ArrayList<>();
        for (Map.Entry<String, List<JsonObject>> entry : byProject.entrySet()) {
            JsonObject stats = windowStats(entry.getValue(), startMs, endMs, zone);
            stats.addProperty("project", entry.getKey());
            groups.add(stats);
        }
        groups.sort((a, b) -> Long.compare(b.get("totalTokens").getAsLong(), a.get("totalTokens").getAsLong()));
        JsonArray array = new JsonArray();
        for (JsonObject group : groups) {
            array.add(group);
        }
        return array;
    }

    /**
     * Per-session rows of one window, most recent first. One row per session:
     * all run segments of the session that fall inside the window are merged
     * into it, so a session resumed several times does not show up repeatedly.
     * Rows are slim — the zero-filled daily series is dropped and the per-day
     * line chart is fetched on demand from the transcript when the user selects
     * a session that spans days. {@code title} is only present when the
     * history-panel title chain resolved one; the frontend falls back to a
     * truncated session id.
     */
    static JsonArray sessionGroups(List<JsonObject> records, long startMs, long endMs,
                                   ZoneId zone, Map<String, String> sessionTitles) {
        Map<String, List<JsonObject>> bySession = new LinkedHashMap<>();
        for (JsonObject record : records) {
            long ts = longField(record, "timestamp");
            if (ts < startMs || ts > endMs) {
                continue;
            }
            String sessionId = stringField(record, "sessionId");
            String key = sessionId.isEmpty() ? "#" + bySession.size() : sessionId;
            bySession.computeIfAbsent(key, k -> new ArrayList<>()).add(record);
        }

        List<JsonObject> rows = new ArrayList<>();
        for (List<JsonObject> group : bySession.values()) {
            String sessionId = "";
            String project = "";
            long minStart = Long.MAX_VALUE;
            long maxTs = Long.MIN_VALUE;
            for (JsonObject record : group) {
                String id = stringField(record, "sessionId");
                if (sessionId.isEmpty()) {
                    sessionId = id;
                }
                String proj = stringField(record, "project");
                if (project.isEmpty()) {
                    project = proj;
                }
                long ts = longField(record, "timestamp");
                long start = longField(record, "startTime");
                minStart = Math.min(minStart, start > 0 ? start : ts);
                maxTs = Math.max(maxTs, ts);
            }
            JsonObject row = windowStats(group, startMs, endMs, zone, false);
            row.addProperty("sessionId", sessionId);
            row.addProperty("startTimeMs", minStart == Long.MAX_VALUE ? 0 : minStart);
            row.addProperty("timestampMs", maxTs);
            row.addProperty("project", project);
            String title = sessionTitles.get(sessionId);
            if (title != null && !title.isBlank()) {
                row.addProperty("title", title);
            }
            rows.add(row);
        }
        rows.sort((a, b) -> Long.compare(b.get("timestampMs").getAsLong(), a.get("timestampMs").getAsLong()));
        JsonArray array = new JsonArray();
        for (JsonObject row : rows) {
            array.add(row);
        }
        return array;
    }

    private static long startOfDayMs(long nowMs, ZoneId zone) {
        return Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()
                .atStartOfDay(zone).toInstant().toEpochMilli();
    }

    private static JsonObject objectField(JsonObject obj, String key) {
        if (obj != null && obj.has(key) && obj.get(key).isJsonObject()) {
            return obj.getAsJsonObject(key);
        }
        return null;
    }

    private static String stringField(JsonObject obj, String key) {
        if (obj != null && obj.has(key) && obj.get(key).isJsonPrimitive()) {
            try {
                return obj.get(key).getAsString();
            } catch (RuntimeException e) {
                return "";
            }
        }
        return "";
    }

    private static boolean boolField(JsonObject obj, String key) {
        if (obj != null && obj.has(key) && obj.get(key).isJsonPrimitive()) {
            try {
                return obj.get(key).getAsBoolean();
            } catch (RuntimeException e) {
                return false;
            }
        }
        return false;
    }

    private static long longField(JsonObject obj, String key) {
        if (obj != null && obj.has(key) && obj.get(key).isJsonPrimitive()) {
            try {
                return obj.get(key).getAsLong();
            } catch (RuntimeException e) {
                return 0;
            }
        }
        return 0;
    }

    private static double round1(double value) {
        return Math.round(value * 10.0) / 10.0;
    }
}
