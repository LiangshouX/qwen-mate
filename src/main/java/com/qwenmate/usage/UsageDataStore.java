package com.qwenmate.usage;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.qwenmate.provider.qwen.QwenInternalSessionFilter;

import java.io.BufferedReader;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Loads the usage dataset from {@code ~/.qwen}:
 * <ul>
 *   <li>{@code usage_record.jsonl} — per-session usage records written by
 *       qwen-code's {@code persistSessionUsage()} (and transcript deletion
 *       backfill). Append-only. Legacy (pre-0.31) lines are cumulative
 *       snapshots where the last line per session wins; 0.31.x+ lines carry
 *       {@code runScoped: true} and are additive segments — one per run —
 *       deduplicated by {@code UsageStatsAggregator.dedupBySessionId()}
 *       (a port of qwen-code's own {@code dedupBySessionId()}).</li>
 *   <li>{@code projects/<proj>/chats/<sessionId>.jsonl} — live session transcripts.
 *       Sessions absent from the usage file (still open, or crashed before flush)
 *       are rebuilt from their {@code ui_telemetry} events, matching qwen-code's
 *       {@code summarizeTranscript()}. Since 0.31.x the telemetry events live in
 *       the sibling sidecar {@code <sessionId>.telemetry.json}; legacy transcripts
 *       carry them inline and are still read from the {@code .jsonl}.</li>
 * </ul>
 *
 * <p>Results are cached with a short TTL; transcripts/sidecars are additionally
 * cached per file signature (mtime + size) so unchanged files are never re-parsed.
 */
public final class UsageDataStore {

    /** Snapshot reuse window — the settings page re-requests on every refresh. */
    private static final long SNAPSHOT_TTL_MS = 3_000;

    private static final String TELEMETRY_SIDECAR_SUFFIX = ".telemetry.json";

    private static final Object LOCK = new Object();
    private static volatile UsageSnapshot snapshot;
    private static volatile long snapshotAtMs;

    /** path -> parsed live record (record == null means "no telemetry events"). */
    private static final Map<String, CachedLive> LIVE_CACHE = new ConcurrentHashMap<>();

    /** path -> per-day token series for one session (session-dimension chart). */
    private static final Map<String, CachedDaily> DAILY_CACHE = new ConcurrentHashMap<>();

    private static final class CachedLive {
        final String signature;
        final JsonObject record;

        CachedLive(String signature, JsonObject record) {
            this.signature = signature;
            this.record = record;
        }
    }

    private static final class CachedDaily {
        final String signature;
        final JsonArray daily;

        CachedDaily(String signature, JsonArray daily) {
            this.signature = signature;
            this.daily = daily;
        }
    }

    private UsageDataStore() {
    }

    /**
     * Returns the merged usage snapshot, rebuilding it when the cache is stale
     * or {@code force} is set (explicit user refresh).
     */
    public static UsageSnapshot load(Path qwenDir, boolean force) {
        long now = System.currentTimeMillis();
        UsageSnapshot current = snapshot;
        if (!force && current != null && now - snapshotAtMs < SNAPSHOT_TTL_MS) {
            return current;
        }
        synchronized (LOCK) {
            now = System.currentTimeMillis();
            current = snapshot;
            if (!force && current != null && now - snapshotAtMs < SNAPSHOT_TTL_MS) {
                return current;
            }
            UsageSnapshot built = build(qwenDir);
            snapshot = built;
            snapshotAtMs = now;
            return built;
        }
    }

    private static UsageSnapshot build(Path qwenDir) {
        Path usageFile = qwenDir.resolve("usage_record.jsonl");
        boolean exists = Files.isRegularFile(usageFile);
        List<JsonObject> persistedLines = new ArrayList<>();
        if (exists) {
            try (BufferedReader reader = Files.newBufferedReader(usageFile, StandardCharsets.UTF_8)) {
                String line;
                while ((line = reader.readLine()) != null) {
                    JsonObject record = parseRecord(line);
                    if (record != null) {
                        persistedLines.add(record);
                    }
                }
            } catch (IOException e) {
                // Unreadable file is treated as absent; the UI surfaces
                // dataFileExists separately so the user still sees a hint.
                exists = false;
            }
        }

        // Persisted end timestamp per sessionId (file order, last line wins): with
        // runScoped segments the last line is the last flushed run. A live
        // transcript/sidecar whose mtime is newer than this timestamp + 2s was
        // resumed in the GUI after the usage record was flushed, so the unflushed
        // requests are rebuilt from telemetry.
        Map<String, Long> persistedEndMsBySession = new LinkedHashMap<>();
        Map<String, Set<String>> persistedRequestIdsBySession = new LinkedHashMap<>();
        for (JsonObject record : persistedLines) {
            if (!record.has("sessionId")) {
                continue;
            }
            String sessionId = record.get("sessionId").getAsString();
            persistedEndMsBySession.put(sessionId, parseTimestampField(record));
            collectRequestIds(sessionId, record, persistedRequestIdsBySession);
        }

        // Internal askOneShot sessions never count as usage, whether their row was
        // already flushed to usage_record.jsonl or is still only a live transcript.
        Set<String> internalSessionIds = new HashSet<>();
        List<JsonObject> liveRecords = loadLiveSessions(qwenDir, persistedEndMsBySession,
                persistedRequestIdsBySession, internalSessionIds);
        if (!internalSessionIds.isEmpty()) {
            persistedLines.removeIf(record -> internalSessionIds.contains(record.get("sessionId").getAsString()));
            liveRecords.removeIf(record -> internalSessionIds.contains(record.get("sessionId").getAsString()));
        }

        // Persisted records (possibly several run segments per session) and rebuilt
        // live records go through the same dedup: legacy lines keep their last copy,
        // runScoped segments accumulate, and a rebuilt snapshot covers the runs it
        // contains (the live rebuild already skips requests whose execution ids were
        // flushed, see parseTranscript()).
        List<JsonObject> combined = new ArrayList<>(persistedLines);
        combined.addAll(liveRecords);
        List<JsonObject> deduped = UsageStatsAggregator.dedupBySessionId(combined);

        return new UsageSnapshot(
                deduped,
                exists,
                usageFile.toAbsolutePath().toString(),
                persistedLines.size(),
                liveRecords.size()
        );
    }

    /** Adds one record's {@code requestExecutionIds} to the per-session flushed-id set. */
    private static void collectRequestIds(String sessionId, JsonObject record,
                                          Map<String, Set<String>> bySession) {
        if (!record.has("requestExecutionIds") || !record.get("requestExecutionIds").isJsonArray()) {
            return;
        }
        JsonArray ids = record.getAsJsonArray("requestExecutionIds");
        if (ids.isEmpty()) {
            return;
        }
        Set<String> target = bySession.computeIfAbsent(sessionId, k -> new TreeSet<>());
        for (int i = 0; i < ids.size(); i++) {
            if (ids.get(i).isJsonPrimitive()) {
                target.add(ids.get(i).getAsString());
            }
        }
    }

    /** Epoch-millis {@code timestamp} of a parsed usage record (0 when unreadable). */
    private static long parseTimestampField(JsonObject record) {
        if (record == null || !record.has("timestamp") || !record.get("timestamp").isJsonPrimitive()) {
            return 0L;
        }
        try {
            return record.get("timestamp").getAsLong();
        } catch (RuntimeException e) {
            return 0L;
        }
    }

    /** Grace window between a persisted usage record's timestamp and a resumed transcript mtime. */
    static final long RESUME_MTIME_TOLERANCE_MS = 2_000L;

    /** Parses one usage_record line; returns null for blanks, garbage or non-v1 rows. */
    static JsonObject parseRecord(String line) {
        if (line == null || line.isBlank()) {
            return null;
        }
        try {
            JsonObject record = JsonParser.parseString(line.trim()).getAsJsonObject();
            if (!record.has("version") || record.get("version").getAsInt() != 1) {
                return null;
            }
            if (!record.has("sessionId") || !record.has("timestamp")) {
                return null;
            }
            return record;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * Rebuilds live sessions from transcripts under
     * {@code ~/.qwen/projects/<proj>/chats/<sessionId>.jsonl} (+ the sibling
     * {@code <sessionId>.telemetry.json} sidecar written by 0.31.x+): sessions
     * not yet persisted to {@code usage_record.jsonl}, plus persisted sessions
     * whose transcript was modified later (GUI {@code --resume} continued the
     * session without flushing the usage file). A transcript overrides its
     * persisted record only when {@code mtimeMs > persistedTimestamp + 2_000L}
     * (the newer of transcript and sidecar mtime).
     */
    private static List<JsonObject> loadLiveSessions(Path qwenDir, Map<String, Long> persistedEndMsBySession,
                                                     Map<String, Set<String>> persistedRequestIdsBySession,
                                                     Set<String> internalSessionIds) {
        List<JsonObject> result = new ArrayList<>();
        Path projectsDir = qwenDir.resolve("projects");
        if (!Files.isDirectory(projectsDir)) {
            return result;
        }
        long sinceMs = System.currentTimeMillis() - UsageSnapshot.LIVE_REBUILD_WINDOW_MS;
        try (DirectoryStream<Path> projects = Files.newDirectoryStream(projectsDir)) {
            for (Path projectDir : projects) {
                if (!Files.isDirectory(projectDir)) {
                    continue;
                }
                Path chatsDir = projectDir.resolve("chats");
                if (!Files.isDirectory(chatsDir)) {
                    continue;
                }
                try (DirectoryStream<Path> chats = Files.newDirectoryStream(chatsDir, "*.jsonl")) {
                    for (Path chat : chats) {
                        String fileName = chat.getFileName().toString();
                        if (fileName.endsWith(".ledger.jsonl")) {
                            continue;
                        }
                        String sessionId = fileName.substring(0, fileName.length() - ".jsonl".length());
                        boolean persisted = persistedEndMsBySession.containsKey(sessionId);
                        boolean hasFlushedRequestIds = persisted
                                && persistedRequestIdsBySession.containsKey(sessionId);
                        try {
                            BasicFileAttributes attrs = Files.readAttributes(chat, BasicFileAttributes.class);
                            // Classify every transcript BEFORE the persisted-session tolerance
                            // shortcut: legacy dirty rows already flushed to usage_record.jsonl
                            // (e.g. 794a49fc…) must still be excluded from the merged totals.
                            if (QwenInternalSessionFilter.isInternalOneShotTranscriptFile(chat, attrs)) {
                                internalSessionIds.add(sessionId);
                                continue;
                            }
                            Path sidecar = telemetrySidecar(chat);
                            long mtimeMs = attrs.lastModifiedTime().toMillis();
                            if (sidecar != null && Files.isRegularFile(sidecar)) {
                                mtimeMs = Math.max(mtimeMs,
                                        Files.getLastModifiedTime(sidecar).toMillis());
                            }
                            if (hasFlushedRequestIds) {
                                // Request-level flushed records: whether anything is still
                                // unflushed is decided per requestExecutionIds inside
                                // parseTranscript(), not by mtime — an auxiliary request
                                // (e.g. managed memory) can flush after the last main
                                // transcript write while older telemetry segments were
                                // never flushed at all.
                                if (mtimeMs < sinceMs) {
                                    continue;
                                }
                            } else if (persisted) {
                                // Legacy cumulative record: only a transcript touched after
                                // the flushed snapshot can replace it.
                                Long persistedEndMs = persistedEndMsBySession.get(sessionId);
                                if (persistedEndMs == null
                                        || mtimeMs <= persistedEndMs + RESUME_MTIME_TOLERANCE_MS) {
                                    continue;
                                }
                            } else if (mtimeMs < sinceMs) {
                                continue;
                            }
                            Set<String> excludedIds = persisted
                                    ? persistedRequestIdsBySession.getOrDefault(sessionId, Set.of())
                                    : Set.of();
                            JsonObject record = liveRecord(chat, sidecar, sessionId, excludedIds);
                            if (record != null) {
                                result.add(record);
                            }
                        } catch (IOException e) {
                            // Skip unreadable transcripts — same as the CLI's rebuild.
                        }
                    }
                }
            }
        } catch (IOException e) {
            return result;
        }
        return result;
    }

    /**
     * Returns the rebuilt record for one transcript, using the per-file cache.
     * {@code excludedIds} are execution ids already flushed to
     * {@code usage_record.jsonl} for this session; their events are left out so
     * the rebuilt record only carries the unflushed remainder.
     */
    private static JsonObject liveRecord(Path chat, Path sidecar, String sessionId,
                                         Set<String> excludedIds) throws IOException {
        String key = chat.toAbsolutePath().toString();
        String signature = fileSignature(chat) + "|" + fileSignature(sidecar)
                + "|" + excludedIds.size() + ":" + excludedIds.hashCode();
        CachedLive cached = LIVE_CACHE.get(key);
        if (cached != null && cached.signature.equals(signature)) {
            return cached.record;
        }
        JsonObject record = parseTranscript(chat, sessionId, excludedIds);
        LIVE_CACHE.put(key, new CachedLive(signature, record));
        return record;
    }

    /**
     * Rebuilds the per-day token series for ONE session from its transcript
     * ({@code <sessionId>.jsonl} + {@code <sessionId>.telemetry.json}) under
     * {@code ~/.qwen/projects/<proj>/chats/} — the session-dimension line
     * chart's data source (a usage record buckets a whole session onto its end
     * date, which cannot show a multi-day session's shape). Returns a
     * zero-filled {@code [{date, tokens, sessions}]} array spanning the
     * session's first to last telemetry day, or an empty array when the
     * transcript is missing or has no telemetry. Cached per file signature.
     */
    public static JsonArray sessionDaily(Path qwenDir, String sessionId) {
        if (sessionId == null || sessionId.isBlank()) {
            return new JsonArray();
        }
        Path chat = findTranscript(qwenDir, sessionId);
        if (chat == null) {
            return new JsonArray();
        }
        try {
            BasicFileAttributes attrs = Files.readAttributes(chat, BasicFileAttributes.class);
            if (QwenInternalSessionFilter.isInternalOneShotTranscriptFile(chat, attrs)) {
                return new JsonArray();
            }
            String key = chat.toAbsolutePath().toString();
            String signature = fileSignature(chat) + "|" + fileSignature(telemetrySidecar(chat));
            CachedDaily cached = DAILY_CACHE.get(key);
            if (cached != null && cached.signature.equals(signature)) {
                return cached.daily;
            }
            JsonArray daily = parseTranscriptDaily(chat);
            DAILY_CACHE.put(key, new CachedDaily(signature, daily));
            return daily;
        } catch (IOException e) {
            return new JsonArray();
        }
    }

    /** Locates {@code <sessionId>.jsonl} under any project's chats directory. */
    private static Path findTranscript(Path qwenDir, String sessionId) {
        Path projectsDir = qwenDir.resolve("projects");
        if (!Files.isDirectory(projectsDir)) {
            return null;
        }
        try (DirectoryStream<Path> projects = Files.newDirectoryStream(projectsDir)) {
            for (Path projectDir : projects) {
                if (!Files.isDirectory(projectDir)) {
                    continue;
                }
                Path chat = projectDir.resolve("chats").resolve(sessionId + ".jsonl");
                if (Files.isRegularFile(chat)) {
                    return chat;
                }
            }
        } catch (IOException e) {
            return null;
        }
        return null;
    }

    /**
     * Buckets one session's {@code api_response} telemetry events by the local
     * date of each event's own timestamp (the record-level rebuild uses only
     * the first/last line, which collapses a multi-day session onto one day).
     * Reads the 0.31.x+ telemetry sidecar when present and falls back to the
     * transcript's inline telemetry for legacy sessions. Zero-fills the span so
     * the chart keeps a continuous x axis.
     */
    static JsonArray parseTranscriptDaily(Path chat) throws IOException {
        DateTimeFormatter isoDate = DateTimeFormatter.ISO_LOCAL_DATE;
        ZoneId zone = UsageStatsAggregator.currentSystemZone();
        Map<String, Long> byDay = new LinkedHashMap<>();

        for (Path source : telemetrySources(chat)) {
            try (BufferedReader reader = Files.newBufferedReader(source, StandardCharsets.UTF_8)) {
                String line;
                while ((line = reader.readLine()) != null) {
                    if (!line.contains("ui_telemetry")) {
                        continue;
                    }
                    JsonObject record = parseLoose(line);
                    JsonObject payload = objectOrNull(record, "systemPayload");
                    JsonObject event = objectOrNull(payload, "uiEvent");
                    if (event == null
                            || !"qwen-code.api_response".equals(optString(event, "event.name"))) {
                        continue;
                    }
                    long ts = parseTimestamp(optString(event, "event.timestamp"));
                    if (ts < 0) {
                        ts = parseTimestamp(optString(record, "timestamp"));
                    }
                    if (ts < 0) {
                        continue;
                    }
                    long tokens = longOpt(event, "total_token_count");
                    String day = Instant.ofEpochMilli(ts).atZone(zone).toLocalDate().format(isoDate);
                    byDay.merge(day, tokens, Long::sum);
                }
            }
        }

        JsonArray daily = new JsonArray();
        if (byDay.isEmpty()) {
            return daily;
        }
        LocalDate first = LocalDate.parse(byDay.keySet().iterator().next(), isoDate);
        LocalDate last = first;
        for (String key : byDay.keySet()) {
            LocalDate date = LocalDate.parse(key, isoDate);
            if (date.isAfter(last)) {
                last = date;
            }
        }
        LocalDate cursor = first;
        while (!cursor.isAfter(last)) {
            String key = cursor.format(isoDate);
            JsonObject day = new JsonObject();
            day.addProperty("date", key);
            day.addProperty("tokens", byDay.getOrDefault(key, 0L));
            day.addProperty("sessions", byDay.containsKey(key) ? 1 : 0);
            daily.add(day);
            cursor = cursor.plusDays(1);
        }
        return daily;
    }

    /**
     * Field-for-field mirror of qwen-code's {@code summarizeTranscript()}:
     * start/end timestamps from the first/last transcript records, metrics
     * accumulated from {@code ui_telemetry} events (the sidecar
     * {@code <sessionId>.telemetry.json} for 0.31.x+, inline lines for legacy
     * transcripts). Returns null when there are no usage telemetry events.
     */
    static JsonObject parseTranscript(Path chat, String sessionId) throws IOException {
        return parseTranscript(chat, sessionId, Set.of());
    }

    /**
     * Same rebuild, optionally skipping events whose request execution id was
     * already flushed to {@code usage_record.jsonl} (and tool calls tied to
     * those responses via {@code response_id}). The result is the unflushed
     * remainder — requests recorded by an auxiliary lane (e.g. managed memory
     * one-shots) that never reach the transcript still stay on the persisted
     * side, so nothing is double counted or lost.
     */
    static JsonObject parseTranscript(Path chat, String sessionId,
                                      Set<String> excludedExecutionIds) throws IOException {
        String firstTimestamp = null;
        String lastTimestamp = null;
        String cwd = null;
        String lastLine = null;
        List<JsonObject> events = new ArrayList<>();

        try (BufferedReader reader = Files.newBufferedReader(chat, StandardCharsets.UTF_8)) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (line.isBlank()) {
                    continue;
                }
                if (firstTimestamp == null) {
                    JsonObject first = parseLoose(line);
                    if (first != null) {
                        firstTimestamp = optString(first, "timestamp");
                        cwd = optString(first, "cwd");
                    }
                }
                lastLine = line;
                collectTelemetryLine(line, events);
            }
        }

        Path sidecar = telemetrySidecar(chat);
        if (sidecar != null && Files.isRegularFile(sidecar)) {
            try (BufferedReader reader = Files.newBufferedReader(sidecar, StandardCharsets.UTF_8)) {
                String line;
                while ((line = reader.readLine()) != null) {
                    collectTelemetryLine(line, events);
                }
            }
        }

        TranscriptMetrics metrics = new TranscriptMetrics();
        Map<String, String> responseExecution = new LinkedHashMap<>();
        for (JsonObject event : events) {
            String name = optString(event, "event.name");
            if ("qwen-code.api_response".equals(name) || "qwen-code.api_error".equals(name)) {
                String responseId = optString(event, "response_id");
                String executionId = optString(event, "execution_id");
                if (responseId != null && !responseId.isEmpty()
                        && executionId != null && !executionId.isEmpty()) {
                    responseExecution.putIfAbsent(responseId, executionId);
                }
            }
        }
        for (JsonObject event : events) {
            metrics.accept(event, responseExecution, excludedExecutionIds);
        }

        if (!metrics.hasEvents) {
            return null;
        }
        if (lastLine != null && lastTimestamp == null) {
            JsonObject last = parseLoose(lastLine);
            if (last != null) {
                lastTimestamp = optString(last, "timestamp");
            }
        }
        if (firstTimestamp == null) {
            return null;
        }
        if (lastTimestamp == null) {
            lastTimestamp = firstTimestamp;
        }
        long startMs = parseTimestamp(firstTimestamp);
        long endMs = parseTimestamp(lastTimestamp);
        if (startMs < 0 || endMs < 0) {
            return null;
        }

        JsonObject record = new JsonObject();
        record.addProperty("version", 1);
        record.addProperty("sessionId", sessionId);
        record.addProperty("timestamp", endMs);
        record.addProperty("startTime", startMs);
        if (cwd != null) {
            record.addProperty("project", cwd);
        }
        record.addProperty("durationMs", Math.max(0, endMs - startMs));
        record.addProperty("transcriptRebuild", true);

        long totalLatency = 0;
        JsonObject modelsJson = new JsonObject();
        for (Map.Entry<String, long[]> entry : metrics.models.entrySet()) {
            long[] m = entry.getValue();
            JsonObject model = new JsonObject();
            model.addProperty("requests", m[0]);
            model.addProperty("inputTokens", m[1]);
            model.addProperty("outputTokens", m[2]);
            model.addProperty("cachedTokens", m[3]);
            model.addProperty("thoughtsTokens", m[4]);
            model.addProperty("totalTokens", m[5] > 0 ? m[5] : m[1] + m[2]);
            model.addProperty("totalLatencyMs", m[6]);
            if (m[7] > 0) {
                model.addProperty("errors", m[7]);
                model.addProperty("errorLatencyMs", m[8]);
            }
            modelsJson.add(entry.getKey(), model);
            totalLatency += m[6];
        }
        record.add("models", modelsJson);
        record.addProperty("totalLatencyMs", totalLatency);
        if (!metrics.requestExecutionIds.isEmpty()) {
            record.add("requestExecutionIds", toJsonArray(metrics.requestExecutionIds));
        }
        if (!metrics.successfulRequestExecutionIds.isEmpty()) {
            record.add("successfulRequestExecutionIds", toJsonArray(metrics.successfulRequestExecutionIds));
        }

        JsonObject toolsJson = new JsonObject();
        toolsJson.addProperty("totalCalls", metrics.toolTotals[0]);
        toolsJson.addProperty("totalSuccess", metrics.toolTotals[1]);
        toolsJson.addProperty("totalFail", metrics.toolTotals[2]);
        JsonObject byName = new JsonObject();
        for (Map.Entry<String, long[]> entry : metrics.tools.entrySet()) {
            long[] t = entry.getValue();
            JsonObject tool = new JsonObject();
            tool.addProperty("count", t[0]);
            tool.addProperty("success", t[1]);
            tool.addProperty("fail", t[2]);
            tool.addProperty("totalDurationMs", t[3]);
            byName.add(entry.getKey(), tool);
        }
        toolsJson.add("byName", byName);
        record.add("tools", toolsJson);

        JsonObject files = new JsonObject();
        files.addProperty("linesAdded", metrics.linesAdded);
        files.addProperty("linesRemoved", metrics.linesRemoved);
        record.add("files", files);
        return record;
    }

    /**
     * Accumulates one session's telemetry events the way qwen-code's
     * {@code UiTelemetryService} does: {@code api_response} adds requests and
     * token counters, {@code api_error} adds a request + error latency, and
     * {@code tool_call} adds tool/file counters. Lifecycle events are ignored.
     */
    private static final class TranscriptMetrics {
        // model -> [requests, input, output, cached, thoughts, total, latencyMs, errors, errorLatencyMs]
        final Map<String, long[]> models = new LinkedHashMap<>();
        // tool -> [count, success, fail, durationMs]
        final Map<String, long[]> tools = new LinkedHashMap<>();
        final long[] toolTotals = new long[3]; // count, success, fail
        final Set<String> requestExecutionIds = new TreeSet<>();
        final Set<String> successfulRequestExecutionIds = new TreeSet<>();
        boolean hasEvents;
        long linesAdded;
        long linesRemoved;

        void accept(JsonObject event, Map<String, String> responseExecution,
                    Set<String> excludedExecutionIds) {
            String name = optString(event, "event.name");
            if ("qwen-code.api_response".equals(name)) {
                if (isExcludedExecution(event, excludedExecutionIds)) {
                    return;
                }
                hasEvents = true;
                String model = optString(event, "model");
                if (model == null) {
                    model = "unknown";
                }
                long[] m = models.computeIfAbsent(model, k -> new long[9]);
                m[0]++;
                m[1] += longOpt(event, "input_token_count");
                m[2] += longOpt(event, "output_token_count");
                m[3] += longOpt(event, "cached_content_token_count");
                m[4] += longOpt(event, "thoughts_token_count");
                m[5] += longOpt(event, "total_token_count");
                m[6] += longOpt(event, "duration_ms");
                collectExecutionId(event, true);
            } else if ("qwen-code.api_error".equals(name)) {
                if (isExcludedExecution(event, excludedExecutionIds)) {
                    return;
                }
                hasEvents = true;
                String model = optString(event, "model");
                if (model == null) {
                    model = "unknown";
                }
                long duration = longOpt(event, "duration_ms");
                long[] m = models.computeIfAbsent(model, k -> new long[9]);
                m[0]++;
                m[6] += duration;
                m[7]++;
                m[8] += duration;
                collectExecutionId(event, false);
            } else if ("qwen-code.tool_call".equals(name)) {
                String responseId = optString(event, "response_id");
                if (responseId != null) {
                    String executionId = responseExecution.get(responseId);
                    if (executionId != null && excludedExecutionIds.contains(executionId)) {
                        return;
                    }
                }
                hasEvents = true;
                String function = optString(event, "function_name");
                if (function == null) {
                    function = "unknown";
                }
                boolean success = event.has("success") && event.get("success").getAsBoolean();
                long duration = longOpt(event, "duration_ms");
                long[] t = tools.computeIfAbsent(function, k -> new long[4]);
                t[0]++;
                t[1] += success ? 1 : 0;
                t[2] += success ? 0 : 1;
                t[3] += duration;
                toolTotals[0]++;
                toolTotals[1] += success ? 1 : 0;
                toolTotals[2] += success ? 0 : 1;
                if (event.has("metadata") && event.get("metadata").isJsonObject()) {
                    JsonObject meta = event.getAsJsonObject("metadata");
                    linesAdded += longOpt(meta, "model_added_lines") + longOpt(meta, "user_added_lines");
                    linesRemoved += longOpt(meta, "model_removed_lines") + longOpt(meta, "user_removed_lines");
                }
            }
        }

        private boolean isExcludedExecution(JsonObject event, Set<String> excludedExecutionIds) {
            if (excludedExecutionIds.isEmpty()) {
                return false;
            }
            String executionId = optString(event, "execution_id");
            return executionId != null && excludedExecutionIds.contains(executionId);
        }

        private void collectExecutionId(JsonObject event, boolean successful) {
            String executionId = optString(event, "execution_id");
            if (executionId == null || executionId.isEmpty()) {
                return;
            }
            requestExecutionIds.add(executionId);
            if (successful) {
                successfulRequestExecutionIds.add(executionId);
            }
        }
    }

    private static void collectTelemetryLine(String line, List<JsonObject> events) {
        if (line == null || !line.contains("ui_telemetry")) {
            return;
        }
        JsonObject record = parseLoose(line);
        JsonObject payload = objectOrNull(record, "systemPayload");
        JsonObject event = objectOrNull(payload, "uiEvent");
        if (event != null) {
            events.add(event);
        }
    }

    /** Transcript plus the 0.31.x+ telemetry sidecar when it exists. */
    private static List<Path> telemetrySources(Path chat) {
        List<Path> sources = new ArrayList<>();
        sources.add(chat);
        Path sidecar = telemetrySidecar(chat);
        if (sidecar != null && Files.isRegularFile(sidecar)) {
            sources.add(sidecar);
        }
        return sources;
    }

    /** {@code <sessionId>.jsonl} -> sibling {@code <sessionId>.telemetry.json}. */
    static Path telemetrySidecar(Path chat) {
        if (chat == null) {
            return null;
        }
        String fileName = chat.getFileName().toString();
        if (!fileName.endsWith(".jsonl")) {
            return null;
        }
        String base = fileName.substring(0, fileName.length() - ".jsonl".length());
        return chat.resolveSibling(base + TELEMETRY_SIDECAR_SUFFIX);
    }

    /** Stable cache signature for a file: {@code mtimeMs:size}, or "-" when absent. */
    private static String fileSignature(Path path) throws IOException {
        if (path == null || !Files.isRegularFile(path)) {
            return "-";
        }
        BasicFileAttributes attrs = Files.readAttributes(path, BasicFileAttributes.class);
        return attrs.lastModifiedTime().toMillis() + ":" + attrs.size();
    }

    private static JsonArray toJsonArray(Set<String> values) {
        JsonArray array = new JsonArray();
        for (String value : values) {
            array.add(value);
        }
        return array;
    }

    private static JsonObject parseLoose(String line) {
        try {
            return JsonParser.parseString(line).getAsJsonObject();
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static JsonObject objectOrNull(JsonObject obj, String key) {
        if (obj != null && obj.has(key) && obj.get(key).isJsonObject()) {
            return obj.getAsJsonObject(key);
        }
        return null;
    }

    private static String optString(JsonObject obj, String key) {
        if (obj.has(key) && obj.get(key).isJsonPrimitive()) {
            return obj.get(key).getAsString();
        }
        return null;
    }

    private static long longOpt(JsonObject obj, String key) {
        if (obj.has(key) && obj.get(key).isJsonPrimitive()) {
            try {
                return obj.get(key).getAsLong();
            } catch (RuntimeException e) {
                return 0;
            }
        }
        return 0;
    }

    private static long parseTimestamp(String iso) {
        try {
            return Instant.parse(iso).toEpochMilli();
        } catch (RuntimeException e) {
            return -1;
        }
    }
}
