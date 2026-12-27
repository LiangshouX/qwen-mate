package com.qwenmate.provider.qwen;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.intellij.openapi.diagnostic.Logger;
import com.qwenmate.bridge.NodeDetector;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Detects whether an external Qwen Code CLI process still owns a session.
 *
 * <p>Qwen Code writes two liveness hints next to a session: a per-session
 * {@code <sessionId>.runtime.json} sidecar and a process registry under
 * {@code ~/.qwen/sessions/<pid>.json}. Both can go stale when the CLI exits
 * abruptly, so every hit is verified against the live OS process and against the
 * recorded start time to reject PID reuse.</p>
 */
public final class QwenLiveCliSessionDetector {

    private static final Logger LOG = Logger.getInstance(QwenLiveCliSessionDetector.class);
    private static final long MAX_RECORD_BYTES = 1024L * 1024L;
    private static final long PROCESS_START_SLACK_MS = 5_000L;

    /** A live external CLI process holding one session transcript. */
    public static final class LiveSession {
        public final long pid;
        public final Path transcriptFile;
        public final Path chatsDir;
        public final String source;
        public final String kind;

        LiveSession(long pid, Path transcriptFile, Path chatsDir, String source, String kind) {
            this.pid = pid;
            this.transcriptFile = transcriptFile;
            this.chatsDir = chatsDir;
            this.source = source;
            this.kind = kind;
        }
    }

    /** Test seam around OS process liveness / start-time probing. */
    interface ProcessProbe {
        boolean isAlive(long pid);

        Long startedAtMillis(long pid);
    }

    private static final ProcessProbe DEFAULT_PROBE = new ProcessProbe() {
        @Override
        public boolean isAlive(long pid) {
            try {
                return ProcessHandle.of(pid).map(ProcessHandle::isAlive).orElse(false);
            } catch (RuntimeException e) {
                return false;
            }
        }

        @Override
        public Long startedAtMillis(long pid) {
            try {
                return ProcessHandle.of(pid)
                        .flatMap(handle -> handle.info().startInstant())
                        .map(Instant::toEpochMilli)
                        .orElse(null);
            } catch (RuntimeException e) {
                return null;
            }
        }
    };

    private static final class RegistryCandidate {
        final long pid;
        final String cwd;
        final String kind;
        final String source;

        RegistryCandidate(long pid, String cwd, String kind, String source) {
            this.pid = pid;
            this.cwd = cwd;
            this.kind = kind;
            this.source = source;
        }
    }

    private QwenLiveCliSessionDetector() {
    }

    /**
     * Find a live external CLI process for {@code sessionId}, preferring a process
     * whose recorded working directory matches {@code cwd}.
     */
    public static LiveSession findLiveSession(String sessionId, String cwd) {
        try {
            return findLiveSession(defaultQwenHome(), sessionId, cwd, DEFAULT_PROBE);
        } catch (Exception e) {
            LOG.debug("[QwenLiveCliSessionDetector] Lookup failed: " + e.getMessage());
            return null;
        }
    }

    static Path defaultQwenHome() {
        return Paths.get(NodeDetector.resolveHomeForFileOps(), QwenHistoryReader.QWEN_DIR);
    }

    static LiveSession findLiveSession(Path qwenHome, String sessionId, String cwd, ProcessProbe probe) {
        if (qwenHome == null || !isSafeSessionId(sessionId)) {
            return null;
        }
        String sid = sessionId.trim();
        // Fast path: the session's own runtime sidecar lives beside its transcript,
        // so the steady-state one-second poll only touches a couple of files.
        if (cwd != null && !cwd.isBlank()) {
            for (Path chatsDir : chatsDirCandidates(qwenHome, cwd)) {
                LiveSession fromRuntime = checkRuntimeSidecar(chatsDir, sid, probe);
                if (fromRuntime != null) {
                    return fromRuntime;
                }
            }
        }

        List<RegistryCandidate> registry = readLiveRegistryCandidates(qwenHome, sid, cwd, probe);
        if (registry.isEmpty()) {
            return null;
        }
        List<String> cwds = new ArrayList<>();
        addCwd(cwds, cwd);
        for (RegistryCandidate candidate : registry) {
            addCwd(cwds, candidate.cwd);
        }
        for (String candidateCwd : cwds) {
            for (Path chatsDir : chatsDirCandidates(qwenHome, candidateCwd)) {
                LiveSession fromRuntime = checkRuntimeSidecar(chatsDir, sid, probe);
                if (fromRuntime != null) {
                    return fromRuntime;
                }
            }
        }

        for (RegistryCandidate candidate : registry) {
            List<String> candidateCwds = new ArrayList<>();
            addCwd(candidateCwds, candidate.cwd);
            addCwd(candidateCwds, cwd);
            for (String candidateCwd : candidateCwds) {
                for (Path chatsDir : chatsDirCandidates(qwenHome, candidateCwd)) {
                    Path transcript = chatsDir.resolve(sid + ".jsonl").normalize();
                    if (transcript.startsWith(chatsDir.normalize()) && Files.isRegularFile(transcript)) {
                        return new LiveSession(candidate.pid, transcript, chatsDir, candidate.source, candidate.kind);
                    }
                }
            }
        }
        return null;
    }

    private static LiveSession checkRuntimeSidecar(Path chatsDir, String sessionId, ProcessProbe probe) {
        Path runtimeFile = chatsDir.resolve(sessionId + ".runtime.json").normalize();
        if (!runtimeFile.startsWith(chatsDir.normalize()) || !Files.isRegularFile(runtimeFile)) {
            return null;
        }
        JsonObject record = readJsonObject(runtimeFile);
        if (record == null) {
            return null;
        }
        String recordedSessionId = QwenTranscriptParser.getString(record, "session_id");
        if (recordedSessionId != null && !recordedSessionId.isBlank() && !recordedSessionId.equals(sessionId)) {
            return null;
        }
        long pid = longValue(record.get("pid"));
        if (pid <= 0 || !probe.isAlive(pid)) {
            return null;
        }
        long startedAt = epochMillis(record.get("started_at"));
        if (pidReused(startedAt, probe.startedAtMillis(pid))) {
            return null;
        }
        Path transcript = chatsDir.resolve(sessionId + ".jsonl").normalize();
        if (!transcript.startsWith(chatsDir.normalize()) || !Files.isRegularFile(transcript)) {
            return null;
        }
        return new LiveSession(pid, transcript, chatsDir, "runtime", "tui");
    }

    private static List<RegistryCandidate> readLiveRegistryCandidates(
            Path qwenHome,
            String sessionId,
            String requestedCwd,
            ProcessProbe probe
    ) {
        List<RegistryCandidate> result = new ArrayList<>();
        Path sessionsDir = qwenHome.resolve("sessions");
        if (!Files.isDirectory(sessionsDir)) {
            return result;
        }
        String normalizedRequestedCwd = normalizeCwd(requestedCwd);
        try (DirectoryStream<Path> stream = Files.newDirectoryStream(sessionsDir, "*.json")) {
            for (Path file : stream) {
                JsonObject record = readJsonObject(file);
                if (record == null) {
                    continue;
                }
                if (!sessionId.equals(QwenTranscriptParser.getString(record, "sessionId"))) {
                    continue;
                }
                long pid = longValue(record.get("pid"));
                if (pid <= 0 || !probe.isAlive(pid)) {
                    continue;
                }
                long startedAt = epochMillis(record.get("startedAt"));
                if (pidReused(startedAt, probe.startedAtMillis(pid))) {
                    continue;
                }
                String kind = QwenTranscriptParser.getString(record, "kind");
                String cwd = QwenTranscriptParser.getString(record, "cwd");
                result.add(new RegistryCandidate(pid, cwd, kind != null ? kind : "tui", "registry"));
            }
        } catch (IOException e) {
            LOG.debug("[QwenLiveCliSessionDetector] Failed to scan session registry: " + e.getMessage());
        }
        if (result.size() > 1) {
            result.sort((a, b) -> {
                boolean aMatches = normalizedRequestedCwd != null
                        && normalizedRequestedCwd.equals(normalizeCwd(a.cwd));
                boolean bMatches = normalizedRequestedCwd != null
                        && normalizedRequestedCwd.equals(normalizeCwd(b.cwd));
                if (aMatches != bMatches) {
                    return aMatches ? -1 : 1;
                }
                boolean aTui = "tui".equalsIgnoreCase(a.kind);
                boolean bTui = "tui".equalsIgnoreCase(b.kind);
                return Boolean.compare(bTui, aTui);
            });
        }
        return result;
    }

    private static List<Path> chatsDirCandidates(Path qwenHome, String cwd) {
        List<Path> result = new ArrayList<>();
        if (cwd == null || cwd.isBlank()) {
            return result;
        }
        Set<Path> seen = new LinkedHashSet<>();
        for (String key : QwenHistoryReader.projectKeyCandidates(cwd)) {
            Path dir = qwenHome.resolve(QwenHistoryReader.PROJECTS_DIR)
                    .resolve(key)
                    .resolve(QwenHistoryReader.CHATS_DIR)
                    .normalize();
            if (seen.add(dir)) {
                result.add(dir);
            }
        }
        return result;
    }

    private static void addCwd(List<String> cwds, String cwd) {
        if (cwd == null || cwd.isBlank()) {
            return;
        }
        String normalized = normalizeCwd(cwd);
        for (String existing : cwds) {
            if (normalizeCwd(existing).equals(normalized)) {
                return;
            }
        }
        cwds.add(cwd);
    }

    private static String normalizeCwd(String cwd) {
        if (cwd == null) {
            return null;
        }
        return cwd.trim().replace('\\', '/').replaceAll("/+$", "").toLowerCase(Locale.ROOT);
    }

    private static boolean isSafeSessionId(String sessionId) {
        if (sessionId == null) {
            return false;
        }
        String sid = sessionId.trim();
        if (sid.isEmpty() || sid.length() > 128 || sid.equals(".") || sid.equals("..")) {
            return false;
        }
        return sid.indexOf('/') < 0 && sid.indexOf('\\') < 0 && sid.indexOf(':') < 0;
    }

    private static boolean pidReused(long recordedStartedAtMillis, Long processStartedAtMillis) {
        return processStartedAtMillis != null
                && recordedStartedAtMillis > 0
                && processStartedAtMillis > recordedStartedAtMillis + PROCESS_START_SLACK_MS;
    }

    private static JsonObject readJsonObject(Path file) {
        try {
            BasicFileAttributes attrs = Files.readAttributes(file, BasicFileAttributes.class);
            if (!attrs.isRegularFile() || attrs.size() <= 0 || attrs.size() > MAX_RECORD_BYTES) {
                return null;
            }
            String json = Files.readString(file, StandardCharsets.UTF_8);
            JsonElement parsed = JsonParser.parseString(json);
            return parsed.isJsonObject() ? parsed.getAsJsonObject() : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static long longValue(JsonElement element) {
        if (element == null || element.isJsonNull() || !element.isJsonPrimitive()) {
            return -1L;
        }
        try {
            return element.getAsLong();
        } catch (RuntimeException e) {
            try {
                return Math.round(element.getAsDouble());
            } catch (RuntimeException ignored) {
                return -1L;
            }
        }
    }

    /** Epoch millis from either a millisecond timestamp or a float second timestamp. */
    private static long epochMillis(JsonElement element) {
        if (element == null || element.isJsonNull() || !element.isJsonPrimitive()) {
            return 0L;
        }
        try {
            double value = element.getAsDouble();
            if (value <= 0) {
                return 0L;
            }
            return value > 1.0e11 ? Math.round(value) : Math.round(value * 1000.0);
        } catch (RuntimeException e) {
            return 0L;
        }
    }
}
