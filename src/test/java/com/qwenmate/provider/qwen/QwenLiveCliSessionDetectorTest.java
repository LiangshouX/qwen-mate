package com.qwenmate.provider.qwen;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Map;
import java.util.stream.Stream;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

/**
 * Live external CLI detection tests: runtime sidecar, process registry fallback,
 * dead PIDs, PID reuse rejection and unsafe session ids.
 */
public class QwenLiveCliSessionDetectorTest {

    private static final String SESSION_ID = "11111111-2222-3333-4444-555555555555";
    private static final String CWD = "D:\\workspace\\demo";
    private static final long STARTED_AT_MS = 1_798_293_256_000L;
    private static final long PID = 4242L;

    private Path qwenHome;
    private Path chatsDir;

    @Before
    public void setUp() throws IOException {
        qwenHome = Files.createTempDirectory("qwen-live-detect-");
        String key = QwenHistoryReader.projectKeyCandidates(CWD).get(0);
        chatsDir = qwenHome.resolve("projects").resolve(key).resolve("chats");
        Files.createDirectories(chatsDir);
        Files.writeString(chatsDir.resolve(SESSION_ID + ".jsonl"),
                "{\"uuid\":\"u0\",\"parentUuid\":null,\"type\":\"user\",\"message\":{\"role\":\"user\","
                        + "\"parts\":[{\"text\":\"hi\"}]}}\n",
                StandardCharsets.UTF_8);
    }

    @After
    public void tearDown() throws IOException {
        if (qwenHome == null || !Files.exists(qwenHome)) {
            return;
        }
        try (Stream<Path> walk = Files.walk(qwenHome)) {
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
    public void detectsLiveProcessFromRuntimeSidecar() throws IOException {
        writeRuntime(STARTED_AT_MS / 1000.0, PID, SESSION_ID);
        FakeProbe probe = new FakeProbe();
        probe.alive.put(PID, true);
        probe.startedAt.put(PID, STARTED_AT_MS - 2000);

        QwenLiveCliSessionDetector.LiveSession live =
                QwenLiveCliSessionDetector.findLiveSession(qwenHome, SESSION_ID, CWD, probe);

        assertNotNull(live);
        assertEquals(PID, live.pid);
        assertEquals("runtime", live.source);
        assertEquals(chatsDir.resolve(SESSION_ID + ".jsonl"), live.transcriptFile);
    }

    @Test
    public void ignoresDeadProcessEvenWithStaleSidecar() throws IOException {
        writeRuntime(STARTED_AT_MS / 1000.0, PID, SESSION_ID);
        FakeProbe probe = new FakeProbe();
        probe.alive.put(PID, false);

        assertNull(QwenLiveCliSessionDetector.findLiveSession(qwenHome, SESSION_ID, CWD, probe));
    }

    @Test
    public void rejectsPidReuseWhenProcessStartedAfterSession() throws IOException {
        writeRuntime(STARTED_AT_MS / 1000.0, PID, SESSION_ID);
        FakeProbe probe = new FakeProbe();
        probe.alive.put(PID, true);
        probe.startedAt.put(PID, STARTED_AT_MS + 60_000);

        assertNull(QwenLiveCliSessionDetector.findLiveSession(qwenHome, SESSION_ID, CWD, probe));
    }

    @Test
    public void fallsBackToSessionRegistryWhenRuntimeSidecarMissing() throws IOException {
        Path sessionsDir = Files.createDirectories(qwenHome.resolve("sessions"));
        String cwdJson = CWD.replace("\\", "\\\\");
        Files.writeString(sessionsDir.resolve(PID + ".json"),
                "{\"schemaVersion\":1,\"pid\":" + PID + ",\"procStart\":null,\"pidNs\":null,"
                        + "\"sessionId\":\"" + SESSION_ID + "\",\"cwd\":\"" + cwdJson + "\","
                        + "\"name\":\"demo\",\"startedAt\":" + STARTED_AT_MS + ","
                        + "\"qwenVersion\":\"0.29.7\",\"kind\":\"tui\"}",
                StandardCharsets.UTF_8);
        FakeProbe probe = new FakeProbe();
        probe.alive.put(PID, true);
        probe.startedAt.put(PID, STARTED_AT_MS - 1000);

        QwenLiveCliSessionDetector.LiveSession live =
                QwenLiveCliSessionDetector.findLiveSession(qwenHome, SESSION_ID, CWD, probe);

        assertNotNull(live);
        assertEquals("registry", live.source);
        assertEquals("tui", live.kind);
        assertEquals(chatsDir.resolve(SESSION_ID + ".jsonl"), live.transcriptFile);
    }

    @Test
    public void runtimeSidecarWithMismatchedSessionIdIsIgnored() throws IOException {
        writeRuntime(STARTED_AT_MS / 1000.0, PID, "other-session");
        FakeProbe probe = new FakeProbe();
        probe.alive.put(PID, true);
        probe.startedAt.put(PID, STARTED_AT_MS - 1000);

        assertNull(QwenLiveCliSessionDetector.findLiveSession(qwenHome, SESSION_ID, CWD, probe));
    }

    @Test
    public void rejectsUnsafeSessionIds() {
        FakeProbe probe = new FakeProbe();
        probe.alive.put(PID, true);
        assertNull(QwenLiveCliSessionDetector.findLiveSession(qwenHome, "../../evil", CWD, probe));
        assertNull(QwenLiveCliSessionDetector.findLiveSession(qwenHome, "a/b", CWD, probe));
        assertNull(QwenLiveCliSessionDetector.findLiveSession(qwenHome, "  ", CWD, probe));
    }

    private void writeRuntime(double startedAtSeconds, long pid, String sessionId) throws IOException {
        Files.writeString(chatsDir.resolve(SESSION_ID + ".runtime.json"),
                "{\"schema_version\":1,\"pid\":" + pid + ",\"proc_start\":null,\"pid_ns\":null,"
                        + "\"session_id\":\"" + sessionId + "\",\"work_dir\":\""
                        + CWD.replace("\\", "\\\\") + "\",\"started_at\":" + startedAtSeconds + ","
                        + "\"qwen_version\":\"0.29.7\"}",
                StandardCharsets.UTF_8);
    }

    private static final class FakeProbe implements QwenLiveCliSessionDetector.ProcessProbe {
        private final Map<Long, Boolean> alive = new HashMap<>();
        private final Map<Long, Long> startedAt = new HashMap<>();

        @Override
        public boolean isAlive(long pid) {
            return Boolean.TRUE.equals(alive.get(pid));
        }

        @Override
        public Long startedAtMillis(long pid) {
            return startedAt.get(pid);
        }
    }
}
