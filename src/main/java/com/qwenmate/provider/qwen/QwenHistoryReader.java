package com.qwenmate.provider.qwen;

import com.qwenmate.bridge.NodeDetector;
import com.qwenmate.cache.SessionIndexManager;
import com.qwenmate.cache.SessionTitleIndex;
import com.qwenmate.util.PathUtils;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.intellij.openapi.diagnostic.Logger;
import com.intellij.util.concurrency.AppExecutorUtil;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * Qwen Code local history reader.
 *
 * <p>Reads session transcripts directly from disk (no daemon round-trip), mirroring
 * the architecture of the reference implementation's history reader: a facade over a
 * transcript parser plus an index service that keeps {@link com.qwenmate.cache.SessionIndexManager}
 * warm.</p>
 *
 * <p>Layout (qwen-code 0.20.x – 0.24.x):
 * {@code ~/.qwen/projects/<sanitizeCwd(cwd)>/chats/<sessionId>.jsonl} with an
 * optional {@code <sessionId>.runtime.json} sidecar and per-session subagent logs
 * under {@code <projectDir>/subagents/<sessionId>/}.</p>
 */
public class QwenHistoryReader {

    private static final Logger LOG = Logger.getInstance(QwenHistoryReader.class);

    static final String QWEN_DIR = ".qwen";
    static final String PROJECTS_DIR = "projects";
    static final String CHATS_DIR = "chats";
    static final String QWENMATE_DIR = ".qwenmate";
    static final String SESSION_TITLES_FILE = "session-titles.json";
    /** Inline @path reference token (whitespace-delimited) stripped from derived titles. */
    private static final Pattern AT_PATH_TOKEN = Pattern.compile("(?:^|\\s)@\\S+");

    private final Gson gson = new Gson();
    private final QwenHistoryIndexService indexService;

    /** In-flight prewarm tasks keyed by resolved qwen home + normalized project path. */
    private static final ConcurrentHashMap<String, CompletableFuture<Void>> PREWARM_IN_FLIGHT =
            new ConcurrentHashMap<>();

    /** Test seam: invoked at the start of the async prewarm task (before reading). */
    static volatile Runnable prewarmTestHook;

    private static Path defaultQwenHome() {
        return Paths.get(NodeDetector.resolveHomeForFileOps(), QWEN_DIR);
    }

    public QwenHistoryReader() {
        this(defaultQwenHome());
    }

    QwenHistoryReader(Path qwenHome) {
        this(qwenHome, SessionIndexManager.getInstance());
    }

    /** Test seam: keeps the durable index inside the fixture directory. */
    QwenHistoryReader(Path qwenHome, SessionIndexManager indexManager) {
        this.indexService = new QwenHistoryIndexService(qwenHome, indexManager);
    }

    /**
     * Idempotent, single-flight background warm-up of one project's session list.
     *
     * <p>Concurrent calls for the same normalized project path share the in-flight
     * future; the entry is removed once the run finishes so a later call (e.g. after a
     * deep search) can warm the refreshed index again. The work runs on the IDE managed
     * application executor (never the common fork-join pool), reports a single
     * {@code [Qwen][History] prewarm} timing line on completion, and honours
     * {@link CompletableFuture#cancel(boolean)} from window teardown: a cancelled run
     * skips its log silently and the returned future is cancelled. Non-cancellation
     * failures are logged as a warning and never propagate.</p>
     *
     * @param projectPath project working directory
     * @return future completed when the warm-up run for this path finishes
     */
    public CompletableFuture<Void> prewarmProjectSessionsAsync(String projectPath) {
        if (projectPath == null || projectPath.isBlank()) {
            return CompletableFuture.completedFuture(null);
        }
        String key = prewarmKey(projectPath);
        CompletableFuture<Void> existing = PREWARM_IN_FLIGHT.get(key);
        if (existing != null) {
            return existing;
        }
        AtomicReference<CompletableFuture<Void>> futureRef = new AtomicReference<>();
        CompletableFuture<Void> task;
        try {
            task = CompletableFuture.runAsync(
                    () -> runPrewarmTask(projectPath, futureRef.get()),
                    AppExecutorUtil.getAppExecutorService());
        } catch (RuntimeException e) {
            LOG.warn("[Qwen][History] prewarm failed for " + projectPath + ": " + e.getMessage());
            return CompletableFuture.completedFuture(null);
        }
        futureRef.set(task);
        CompletableFuture<Void> raced = PREWARM_IN_FLIGHT.putIfAbsent(key, task);
        if (raced != null) {
            task.cancel(true);
            return raced;
        }
        task.whenComplete((ignored, error) -> PREWARM_IN_FLIGHT.remove(key, task));
        return task;
    }

    private void runPrewarmTask(String projectPath, CompletableFuture<Void> handle) {
        long startedAtNanos = System.nanoTime();
        try {
            if (isPrewarmCancelled(handle)) {
                return;
            }
            Runnable hook = prewarmTestHook;
            if (hook != null) {
                hook.run();
            }
            List<SessionInfo> sessions = indexService.readProjectSessions(projectPath);
            long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAtNanos);
            if (isPrewarmCancelled(handle) || Thread.currentThread().isInterrupted()) {
                return;
            }
            LOG.info("[Qwen][History] prewarm project=" + projectPath
                    + " sessions=" + sessions.size()
                    + " elapsedMs=" + elapsedMs);
        } catch (CancellationException e) {
            // Cancelled by window teardown or a newer prewarm: skip silently.
        } catch (Throwable t) {
            if (t instanceof InterruptedException) {
                return;
            }
            if (isPrewarmCancelled(handle) || Thread.currentThread().isInterrupted()) {
                return;
            }
            LOG.warn("[Qwen][History] prewarm failed for " + projectPath + ": " + t.getMessage());
        }
    }

    private static boolean isPrewarmCancelled(CompletableFuture<Void> handle) {
        return handle != null && handle.isCancelled();
    }

    /** Normalizes the project path for prewarm de-duplication (slashes / case / trailing slash). */
    private String prewarmKey(String projectPath) {
        String normalized = projectPath.trim().replace('\\', '/');
        while (normalized.length() > 1 && normalized.endsWith("/")) {
            normalized = normalized.substring(0, normalized.length() - 1);
        }
        if (normalized.length() >= 2 && normalized.charAt(1) == ':') {
            normalized = normalized.toLowerCase(Locale.ROOT);
        }
        String home = indexService.qwenHome().toAbsolutePath().normalize().toString();
        return home + "\n" + normalized;
    }

    /** One session's summary row for the history panel. */
    public static class SessionInfo {
        public String sessionId;
        public String title;
        public int messageCount;
        /** Epoch millis of the newest message (0 when unknown). */
        public long lastTimestamp;
        /** Epoch millis of the oldest message (0 when unknown). */
        public long firstTimestamp;
        public String cwd;
        public long fileSize;
        public String model;
        /** Session source ("cli", "sdk-cli", …) or "" when the transcript records none. */
        public String entrypoint = "";
    }

    /**
     * List the qwen sessions of one project as the history-panel JSON
     * ({@code {success, sessions, total, sessionCount}}).
     *
     * @param projectPath the project working directory
     * @return JSON payload; always well-formed, {@code success:false} on failure
     */
    public String getSessionsForProjectAsJson(String projectPath) {
        try {
            List<SessionInfo> sessions = indexService.readProjectSessions(projectPath);
            int totalMessages = 0;
            for (SessionInfo session : sessions) {
                // Four-level title priority (manual > .jsonl customTitle > AI index title > cleaned prompt)
                session.title = resolveSessionTitle(session.sessionId, null, session.title);
                totalMessages += session.messageCount;
            }
            JsonObject result = new JsonObject();
            result.addProperty("success", true);
            result.add("sessions", gson.toJsonTree(sessions));
            result.addProperty("total", totalMessages);
            result.addProperty("sessionCount", sessions.size());
            return gson.toJson(result);
        } catch (Exception e) {
            LOG.error("[QwenHistoryReader] Failed to read sessions for project: " + e.getMessage(), e);
            JsonObject error = new JsonObject();
            error.addProperty("success", false);
            error.addProperty("error", "Failed to read Qwen sessions: " + e.getMessage());
            error.add("sessions", new JsonArray());
            return gson.toJson(error);
        }
    }

    /**
     * Load one session's messages in the message shape consumed by
     * {@code SessionMessageOrchestrator} (see {@link QwenTranscriptParser}).
     *
     * @param sessionId the session id
     * @param cwd       the project path used to resolve the project directory
     * @return messages in transcript order; empty when the session is missing/unreadable
     */
    public List<JsonObject> getSessionMessages(String sessionId, String cwd) {
        if (sessionId == null || sessionId.isBlank()) {
            return List.of();
        }
        try {
            for (Path chatsDir : chatsDirCandidates(cwd)) {
                Path file = resolveSessionFile(chatsDir, sessionId);
                if (file == null) {
                    continue;
                }
                return QwenTranscriptParser.parse(file).messages;
            }
        } catch (Exception e) {
            LOG.warn("[QwenHistoryReader] Failed to load session " + sessionId + ": " + e.getMessage());
        }
        return List.of();
    }

    /**
     * Load one turn-aligned page of a session's messages.
     *
     * <p>Turns are counted over human user messages (tool-result rows do not start a
     * turn). {@code beforeTurn == null} returns the latest {@code turnLimit} turns;
     * otherwise the page covers turns {@code [max(0, beforeTurn - turnLimit), beforeTurn)}.
     * A cursor past the end reports {@code cursorReset:true} and serves the latest
     * page instead, so the caller replaces rather than prepends a duplicated tail.</p>
     *
     * @param sessionId  the session id
     * @param cwd        the project path used to resolve the project directory
     * @param beforeTurn exclusive turn cursor, or null for the latest page
     * @param turnLimit  maximum turns per page (&gt; 0)
     * @return page payload ({@code success, messages, fromTurn, toTurn, totalTurns,
     *         hasMore, cursorReset, sessionTitle}), or {@code success:false} on failure
     */
    public JsonObject getSessionMessagesPage(String sessionId, String cwd, Integer beforeTurn, int turnLimit) {
        JsonObject page = new JsonObject();
        if (sessionId == null || sessionId.isBlank() || turnLimit <= 0) {
            page.addProperty("success", false);
            page.addProperty("error", "Invalid Qwen history page request");
            return page;
        }
        try {
            for (Path chatsDir : chatsDirCandidates(cwd)) {
                Path file = resolveSessionFile(chatsDir, sessionId);
                if (file == null) {
                    continue;
                }
                QwenTranscriptParser.ParsedSession session = QwenTranscriptParser.parse(file);
                paginate(session, beforeTurn, turnLimit, page);
                page.addProperty("sessionTitle",
                        resolveSessionTitle(sessionId, session.customTitle, session.title));
                page.addProperty("success", true);
                return page;
            }
            page.addProperty("success", false);
            page.addProperty("error", "Session history not found");
        } catch (Exception e) {
            LOG.warn("[QwenHistoryReader] Failed to page session " + sessionId + ": " + e.getMessage());
            page.addProperty("success", false);
            page.addProperty("error", e.getMessage() != null ? e.getMessage() : "History page query failed");
        }
        return page;
    }

    /**
     * Resolve the display title of one session from disk using the four-level priority:
     * manual title in {@code ~/.qwenmate/session-titles.json} &gt; {@code .jsonl}
     * {@code customTitle} ({@code /rename}) &gt; AI/index title &gt; sanitized first prompt.
     *
     * @param sessionId the session id
     * @param cwd       the project path used to resolve the transcript
     * @return resolved title, or {@code null} when the session file is missing
     */
    public String getSessionTitle(String sessionId, String cwd) {
        if (sessionId == null || sessionId.isBlank()) {
            return null;
        }
        try {
            for (Path chatsDir : chatsDirCandidates(cwd)) {
                Path file = resolveSessionFile(chatsDir, sessionId);
                if (file == null) {
                    continue;
                }
                QwenTranscriptParser.ParsedSession session = QwenTranscriptParser.parse(file);
                return resolveSessionTitle(sessionId, session.customTitle, session.title);
            }
        } catch (Exception e) {
            LOG.debug("[QwenHistoryReader] Failed to resolve title for " + sessionId + ": " + e.getMessage());
        }
        return null;
    }

    /**
     * Four-level title resolution shared by the list, single-session and paged read paths:
     * <ol>
     *   <li>manual title in {@code ~/.qwenmate/session-titles.json} ({@code customTitle});</li>
     *   <li>{@code customTitle} recorded in the {@code .jsonl} transcript ({@code /rename});</li>
     *   <li>AI title ({@code ~/.qwenmate/cache/session-index.json} via {@link SessionTitleIndex});</li>
     *   <li>first prompt with {@code @path} references stripped and whitespace collapsed.</li>
     * </ol>
     *
     * @param sessionId        session id used as the title-index key
     * @param jsonlCustomTitle transcript custom title, may be null
     * @param firstPromptTitle first-prompt fallback title, may be null
     * @return resolved title, or null when nothing is available
     */
    public static String resolveSessionTitle(String sessionId, String jsonlCustomTitle, String firstPromptTitle) {
        Path qwenMateDir = Paths.get(NodeDetector.resolveHomeForFileOps(), QWENMATE_DIR);
        Map<String, String> manualTitles = readManualSessionTitles(qwenMateDir);
        String manual = sessionId != null ? manualTitles.get(sessionId) : null;
        if (isNotBlank(manual)) {
            return manual.trim();
        }
        if (isNotBlank(jsonlCustomTitle)) {
            return jsonlCustomTitle.trim();
        }
        Map<String, String> indexedTitles = loadIndexedSessionTitles(qwenMateDir);
        String indexed = sessionId != null ? indexedTitles.get(sessionId) : null;
        if (isNotBlank(indexed)) {
            return indexed.trim();
        }
        return sanitizeFirstPromptTitle(firstPromptTitle);
    }

    /** Strip inline {@code @path} references from a first-prompt title and collapse whitespace. */
    static String sanitizeFirstPromptTitle(String rawTitle) {
        if (rawTitle == null) {
            return null;
        }
        String stripped = AT_PATH_TOKEN.matcher(rawTitle).replaceAll(" ");
        String collapsed = stripped.replaceAll("\\s+", " ").trim();
        if (!collapsed.isEmpty()) {
            return collapsed;
        }
        String original = rawTitle.replaceAll("\\s+", " ").trim();
        return original.isEmpty() ? null : original;
    }

    private static Map<String, String> loadIndexedSessionTitles(Path qwenMateDir) {
        try {
            Map<String, String> titles = SessionTitleIndex.loadTitles(qwenMateDir);
            return titles != null ? titles : Map.of();
        } catch (RuntimeException e) {
            LOG.debug("[QwenHistoryReader] SessionTitleIndex lookup failed: " + e.getMessage());
            return Map.of();
        }
    }

    /** Manual user-edited titles only (entries whose {@code customTitle} is non-blank). */
    private static Map<String, String> readManualSessionTitles(Path qwenMateDir) {
        Map<String, String> manual = new HashMap<>();
        Path file = qwenMateDir.resolve(SESSION_TITLES_FILE);
        if (!Files.isRegularFile(file)) {
            return manual;
        }
        try {
            JsonElement parsed = JsonParser.parseString(Files.readString(file, StandardCharsets.UTF_8));
            if (parsed == null || !parsed.isJsonObject()) {
                return manual;
            }
            for (Map.Entry<String, JsonElement> entry : parsed.getAsJsonObject().entrySet()) {
                if (!entry.getValue().isJsonObject()) {
                    continue;
                }
                JsonObject value = entry.getValue().getAsJsonObject();
                if (value.has("customTitle") && value.get("customTitle").isJsonPrimitive()) {
                    String title = value.get("customTitle").getAsString();
                    if (isNotBlank(title)) {
                        manual.put(entry.getKey(), title);
                    }
                }
            }
        } catch (IOException | RuntimeException e) {
            LOG.debug("[QwenHistoryReader] Failed to read session-titles.json: " + e.getMessage());
        }
        return manual;
    }

    private static boolean isNotBlank(String value) {
        return value != null && !value.isBlank();
    }

    /**
     * Delete a session's transcripts and index entry.
     *
     * <p>Removes {@code <sessionId>.jsonl}, its {@code .runtime.json} sidecar and the
     * per-session subagent directory. The shared session index entry is cleared by
     * the caller ({@code HistoryDeleteService.cleanupCache}).</p>
     *
     * @param sessionId   the session id
     * @param projectPath the project working directory
     * @return true when the main transcript existed and was deleted
     */
    public boolean deleteSession(String sessionId, String projectPath) {
        if (sessionId == null || sessionId.isBlank()) {
            return false;
        }
        String safeSessionId = sessionId.trim();
        boolean deleted = false;
        try {
            for (Path chatsDir : chatsDirCandidates(projectPath)) {
                Path sessionFile = chatsDir.resolve(safeSessionId + ".jsonl").normalize();
                if (!sessionFile.startsWith(chatsDir.normalize())) {
                    continue;
                }
                if (Files.exists(sessionFile)) {
                    Files.delete(sessionFile);
                    deleted = true;
                    LOG.info("[QwenHistoryReader] Deleted session file: " + sessionFile.getFileName());
                }
                Path runtimeFile = chatsDir.resolve(safeSessionId + ".runtime.json").normalize();
                if (runtimeFile.startsWith(chatsDir.normalize())) {
                    Files.deleteIfExists(runtimeFile);
                }
            }
            for (Path subagentsDir : subagentsDirCandidates(projectPath)) {
                Path sessionDir = subagentsDir.resolve(safeSessionId).normalize();
                if (sessionDir.startsWith(subagentsDir.normalize()) && Files.isDirectory(sessionDir)) {
                    deleteRecursively(sessionDir);
                    LOG.info("[QwenHistoryReader] Deleted subagent dir: " + sessionDir);
                }
            }
        } catch (Exception e) {
            LOG.warn("[QwenHistoryReader] Failed to delete session " + safeSessionId + ": " + e.getMessage());
        }
        return deleted;
    }

    /**
     * Resolve one session's transcript file, refusing path traversal and
     * requiring a UUID-style file name.
     */
    Path resolveSessionFile(Path chatsDir, String sessionId) {
        if (sessionId == null || sessionId.isBlank() || chatsDir == null) {
            return null;
        }
        Path file = chatsDir.resolve(sessionId.trim() + ".jsonl").normalize();
        if (!file.startsWith(chatsDir.normalize())) {
            return null;
        }
        return Files.isRegularFile(file) ? file : null;
    }

    /**
     * Project-level {@code chats} directories to probe: canonical key first, then
     * legacy/symlink-resolved key variants (see {@link PathUtils#getSanitizedPathCandidates}).
     */
    List<Path> chatsDirCandidates(String projectPath) {
        List<Path> candidates = new ArrayList<>(2);
        for (Path projectDir : projectDirCandidates(projectPath)) {
            candidates.add(projectDir.resolve(CHATS_DIR));
        }
        return candidates;
    }

    /** Project-level {@code subagents} directories to probe. */
    List<Path> subagentsDirCandidates(String projectPath) {
        List<Path> candidates = new ArrayList<>(2);
        for (Path projectDir : projectDirCandidates(projectPath)) {
            candidates.add(projectDir.resolve("subagents"));
        }
        return candidates;
    }

    /** The qwen project dir ({@code ~/.qwen/projects/<key>}) for every plausible key. */
    List<Path> projectDirCandidates(String projectPath) {
        Path projectsRoot = indexService.qwenHome().resolve(PROJECTS_DIR);
        List<Path> candidates = new ArrayList<>(4);
        Set<String> seen = new HashSet<>();
        for (String key : projectKeyCandidates(projectPath)) {
            if (seen.add(key)) {
                candidates.add(projectsRoot.resolve(key));
            }
        }
        return candidates;
    }

    /**
     * Qwen project keys for a working directory. Mirrors qwen-code's
     * {@code sanitizeCwd} (lowercase + {@code [^a-zA-Z0-9]} → {@code '-'}, matching
     * the CLI on Windows where it lowercases first) plus the non-lowercased form so
     * transcripts written on case-sensitive hosts stay reachable.
     */
    public static List<String> projectKeyCandidates(String projectPath) {
        if (projectPath == null || projectPath.isBlank()) {
            return List.of();
        }
        LinkedHashSet<String> keys = new LinkedHashSet<>();
        for (String candidate : PathUtils.getSanitizedPathCandidates(projectPath.trim())) {
            keys.add(sanitizeCwd(candidate, true));
            keys.add(sanitizeCwd(candidate, false));
        }
        return new ArrayList<>(keys);
    }

    /** qwen-code {@code sanitizeCwd}: optional lowercase, then non-alphanumerics to '-'. */
    static String sanitizeCwd(String path, boolean lowercase) {
        String normalized = lowercase ? path.toLowerCase(Locale.ROOT) : path;
        StringBuilder sb = new StringBuilder(normalized.length());
        for (int i = 0; i < normalized.length(); i++) {
            char c = normalized.charAt(i);
            boolean alphanumeric = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');
            sb.append(alphanumeric ? c : '-');
        }
        return sb.toString();
    }

    /**
     * qwen-code {@code getProjectHash}: SHA-256 of the lowercased project path
     * (the {@code ~/.qwen/tmp/<hash>} identity). Exposed for diagnostics/tests.
     */
    public static String projectHash(String projectPath) {
        if (projectPath == null) {
            return "";
        }
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(
                    projectPath.toLowerCase(Locale.ROOT).getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(hash.length * 2);
            for (byte b : hash) {
                sb.append(Character.forDigit((b >> 4) & 0xF, 16)).append(Character.forDigit(b & 0xF, 16));
            }
            return sb.toString();
        } catch (NoSuchAlgorithmException e) {
            return "";
        }
    }

    /**
     * Turn-aligned page selection over converted messages. Package-private so the
     * pagination boundaries (first / middle / last / single page) stay unit-tested.
     *
     * <p>A turn starts at each human user message and spans until the next one;
     * messages before the first turn belong to no page (mirrors the reference turn
     * collector). {@code beforeTurn == null} (or a cursor past the end) selects the
     * last {@code pageSize} turns.</p>
     */
    static void paginate(QwenTranscriptParser.ParsedSession session, Integer beforeTurn, int pageSize, JsonObject page) {
        List<JsonObject> messages = session.messages;
        List<Integer> turnStartIndexes = new ArrayList<>();
        for (int i = 0; i < messages.size(); i++) {
            if (isHumanUserMessage(messages.get(i))) {
                turnStartIndexes.add(i);
            }
        }
        int totalTurns = turnStartIndexes.size();
        page.addProperty("totalTurns", totalTurns);
        page.addProperty("sessionTitle", session.title);

        boolean cursorReset = beforeTurn != null && beforeTurn > totalTurns;
        Integer requestedBeforeTurn = (beforeTurn == null || cursorReset) ? null : beforeTurn;
        int fromTurn = requestedBeforeTurn == null
                ? Math.max(0, totalTurns - pageSize)
                : Math.max(0, requestedBeforeTurn - pageSize);
        int toTurn = requestedBeforeTurn == null ? totalTurns : requestedBeforeTurn;

        int startMessage;
        int endMessage;
        if (totalTurns == 0 || fromTurn >= totalTurns) {
            startMessage = messages.size();
            endMessage = messages.size();
        } else {
            startMessage = turnStartIndexes.get(fromTurn);
            endMessage = toTurn >= totalTurns ? messages.size() : turnStartIndexes.get(toTurn);
        }

        JsonArray pageMessages = new JsonArray();
        for (int i = startMessage; i < endMessage && i < messages.size(); i++) {
            pageMessages.add(messages.get(i).deepCopy());
        }

        page.addProperty("fromTurn", fromTurn);
        page.addProperty("toTurn", toTurn);
        page.addProperty("hasMore", fromTurn > 0);
        page.addProperty("cursorReset", cursorReset);
        page.add("messages", pageMessages);
    }

    /**
     * Whether a converted message is a human user turn (text or image content —
     * tool-result rows do not start turns).
     */
    static boolean isHumanUserMessage(JsonObject message) {
        if (message == null || !"user".equals(asString(message.get("type")))) {
            return false;
        }
        JsonObject inner = message.has("message") && message.get("message").isJsonObject()
                ? message.getAsJsonObject("message")
                : message;
        if (!inner.has("content") || !inner.get("content").isJsonArray()) {
            return false;
        }
        for (JsonElement element : inner.getAsJsonArray("content")) {
            if (!element.isJsonObject()) {
                continue;
            }
            String blockType = asString(element.getAsJsonObject().get("type"));
            if ("text".equals(blockType) || "image".equals(blockType)) {
                return true;
            }
        }
        return false;
    }

    private static String asString(JsonElement element) {
        return element != null && element.isJsonPrimitive() ? element.getAsString() : null;
    }

    private static void deleteRecursively(Path dir) throws IOException {
        if (!Files.exists(dir)) {
            return;
        }
        Deque<Path> stack = new ArrayDeque<>();
        stack.push(dir);
        while (!stack.isEmpty()) {
            Path current = stack.pop();
            try (Stream<Path> children = Files.list(current)) {
                List<Path> entries = children.toList();
                for (Path entry : entries) {
                    if (Files.isDirectory(entry)) {
                        stack.push(entry);
                    } else {
                        Files.deleteIfExists(entry);
                    }
                }
            }
            Files.deleteIfExists(current);
        }
    }
}
