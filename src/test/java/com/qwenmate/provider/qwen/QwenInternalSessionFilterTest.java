package com.qwenmate.provider.qwen;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.qwenmate.cache.SessionIndexCache;
import com.qwenmate.cache.SessionIndexManager;
import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.file.attribute.FileTime;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * Tests for the internal one-shot session filter: prompt signatures, strict
 * anti-false-positive boundaries, streaming transcript classification with its
 * mtime+size cache, and the zero-rescan history index hiding path.
 */
public class QwenInternalSessionFilterTest {

    private static final String TITLE_PROMPT =
            "Generate a concise title (3-7 words) for this coding session. "
                    + "The title must be in the SAME LANGUAGE as the user's message.";
    private static final String SUGGESTION_PROMPT =
            "[SUGGESTION MODE: Predict what the user will naturally type next.]\n\n"
                    + "Read the recent user message and predict ONE short next message.";
    private static final String COMMIT_PROMPT =
            "Generate a concise git commit message for the staged changes.\n\n"
                    + "diff --git a/App.java b/App.java\n+added line\n\n"
                    + "Think of it as a git commit subject for the session.\n\n"
                    + "Remember: output only the commit message, wrapped in <commit></commit>, "
                    + "with no explanation. Do not run tools.";
    private static final String OPTIMIZE_PROMPT =
            "Rewrite the following request into a precise coding prompt:\nfix the login button\n\n"
                    + "Remember: output only the optimized prompt text with no explanation. "
                    + "Do not run tools.";

    // ===== prompt signature =====

    @Test
    public void recognizesAllFourInternalPromptSignatures() {
        assertTrue(QwenInternalSessionFilter.isInternalOneShotPrompt(TITLE_PROMPT));
        assertTrue(QwenInternalSessionFilter.isInternalOneShotPrompt(COMMIT_PROMPT));
        assertTrue(QwenInternalSessionFilter.isInternalOneShotPrompt(SUGGESTION_PROMPT));
        assertTrue(QwenInternalSessionFilter.isInternalOneShotPrompt(OPTIMIZE_PROMPT));
        // Leading/trailing whitespace is tolerated (trim before matching).
        assertTrue(QwenInternalSessionFilter.isInternalOneShotPrompt("  \n" + TITLE_PROMPT + "\n "));
        assertTrue(QwenInternalSessionFilter.isInternalOneShotPrompt(COMMIT_PROMPT + "\n\n"));
    }

    @Test
    public void rejectsOrdinaryAndNearMissPrompts() {
        assertFalse(QwenInternalSessionFilter.isInternalOneShotPrompt(null));
        assertFalse(QwenInternalSessionFilter.isInternalOneShotPrompt(""));
        assertFalse(QwenInternalSessionFilter.isInternalOneShotPrompt("   "));
        assertFalse(QwenInternalSessionFilter.isInternalOneShotPrompt("Explain the history panel"));
        assertFalse(QwenInternalSessionFilter.isInternalOneShotPrompt(
                "Generate a concise summary of this module without the git commit subject sentence."));
        assertFalse(QwenInternalSessionFilter.isInternalOneShotPrompt(
                "Please remember: output only the optimized prompt text with no explanation."));
        assertFalse(QwenInternalSessionFilter.isInternalOneShotPrompt(
                "Remember: output only the commit message, wrapped in <commit></commit>, "
                        + "with no explanation. Do not run tools. Thanks"));
    }

    // ===== parsed session boundaries =====

    @Test
    public void parsedTwoMessageTitleSessionIsInternal() {
        QwenTranscriptParser.ParsedSession session = parseTwoMessages(TITLE_PROMPT, "{\"title\":\"Fix login\"}");

        assertTrue(QwenInternalSessionFilter.isInternalOneShotSession(session));
    }

    @Test
    public void parsedSessionRejectsCustomTitle() {
        JsonObject customTitle = systemRecord("custom_title");
        JsonObject payload = new JsonObject();
        payload.addProperty("customTitle", "Renamed by user");
        customTitle.add("systemPayload", payload);

        QwenTranscriptParser.ParsedSession session = QwenTranscriptParser.parseLines(List.of(
                customTitle.toString(),
                userRecord("u1", null, "s1", TITLE_PROMPT),
                assistantRecord("a1", "u1", "s1", "{\"title\":\"Fix login\"}")));

        assertFalse(QwenInternalSessionFilter.isInternalOneShotSession(session));
    }

    @Test
    public void parsedSessionRejectsMoreThanOneHumanTurnOrMoreThanTwoMessages() {
        String reply = "{\"title\":\"Fix login\"}";
        // Two messages, but both are human user messages -> two human turns.
        QwenTranscriptParser.ParsedSession twoHumanTurns = QwenTranscriptParser.parseLines(List.of(
                userRecord("u1", null, "s1", TITLE_PROMPT),
                userRecord("u2", "u1", "s1", "follow up")));
        assertFalse(QwenInternalSessionFilter.isInternalOneShotSession(twoHumanTurns));

        // One human turn, but three messages -> exceeds the 2-message bound.
        QwenTranscriptParser.ParsedSession threeMessages = QwenTranscriptParser.parseLines(List.of(
                userRecord("u1", null, "s1", TITLE_PROMPT),
                assistantRecord("a1", "u1", "s1", reply),
                assistantRecord("a2", "a1", "s1", "second reply")));
        assertFalse(QwenInternalSessionFilter.isInternalOneShotSession(threeMessages));
    }

    @Test
    public void parsedSessionRejectsToolCallsEvenWhenPromptMatches() {
        String toolCallAssistant = "{\"uuid\":\"a1\",\"parentUuid\":\"u1\",\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:30.000Z\",\"type\":\"assistant\",\"model\":\"qwen3-coder-plus\","
                + "\"message\":{\"role\":\"model\",\"parts\":[{\"functionCall\":"
                + "{\"name\":\"read_file\",\"args\":{\"path\":\"README.md\"}}}]}}";
        QwenTranscriptParser.ParsedSession session = QwenTranscriptParser.parseLines(List.of(
                userRecord("u1", null, "s1", TITLE_PROMPT),
                toolCallAssistant));

        assertFalse(QwenInternalSessionFilter.isInternalOneShotSession(session));
    }

    @Test
    public void parsedSessionRejectsOrdinaryPrompt() {
        QwenTranscriptParser.ParsedSession session = parseTwoMessages("Explain this repository", "Sure, here it is.");

        assertFalse(QwenInternalSessionFilter.isInternalOneShotSession(session));
        assertFalse(QwenInternalSessionFilter.isInternalOneShotSession(null));
    }

    // ===== streaming transcript file =====

    @Test
    public void transcriptFileMatchesAllFourPromptSignatures() throws IOException {
        Path root = Files.createTempDirectory("internal-filter-prompts");
        try {
            assertTrue(transcriptMatches(root.resolve("title.jsonl"), List.of(
                    userRecord("u1", null, "s1", TITLE_PROMPT),
                    assistantRecord("a1", "u1", "s1", "{\"title\":\"Fix login\"}"))));
            assertTrue(transcriptMatches(root.resolve("suggest.jsonl"), List.of(
                    userRecord("u1", null, "s1", SUGGESTION_PROMPT),
                    assistantRecord("a1", "u1", "s1", "run the tests"))));
            assertTrue(transcriptMatches(root.resolve("commit.jsonl"), List.of(
                    userRecord("u1", null, "s1", COMMIT_PROMPT),
                    assistantRecord("a1", "u1", "s1", "<commit>fix: login</commit>"))));
            assertTrue(transcriptMatches(root.resolve("optimize.jsonl"), List.of(
                    userRecord("u1", null, "s1", OPTIMIZE_PROMPT),
                    assistantRecord("a1", "u1", "s1", "Fix the login button."))));
        } finally {
            deleteRecursively(root);
        }
    }

    @Test
    public void transcriptFileEnforcesEveryAntiFalsePositiveBoundary() throws IOException {
        Path root = Files.createTempDirectory("internal-filter-boundaries");
        try {
            // Custom title recorded in the transcript blocks hiding.
            JsonObject customTitle = systemRecord("custom_title");
            JsonObject titlePayload = new JsonObject();
            titlePayload.addProperty("customTitle", "Keep me");
            customTitle.add("systemPayload", titlePayload);
            assertFalse(transcriptMatches(root.resolve("custom-title.jsonl"), List.of(
                    customTitle.toString(),
                    userRecord("u1", null, "s1", TITLE_PROMPT),
                    assistantRecord("a1", "u1", "s1", "ok"))));

            // More than two messages blocks hiding.
            assertFalse(transcriptMatches(root.resolve("three-messages.jsonl"), List.of(
                    userRecord("u1", null, "s1", TITLE_PROMPT),
                    assistantRecord("a1", "u1", "s1", "ok"),
                    assistantRecord("a2", "a1", "s1", "again"))));

            // Two human turns block hiding even when the message count is <= 2.
            assertFalse(transcriptMatches(root.resolve("two-humans.jsonl"), List.of(
                    userRecord("u1", null, "s1", TITLE_PROMPT),
                    userRecord("u2", "u1", "s1", "second question"))));

            // A tool_call telemetry row blocks hiding.
            JsonObject telemetry = systemRecord("ui_telemetry");
            JsonObject telemetryPayload = new JsonObject();
            JsonObject uiEvent = new JsonObject();
            uiEvent.addProperty("event.name", "qwen-code.tool_call");
            telemetryPayload.add("uiEvent", uiEvent);
            telemetry.add("systemPayload", telemetryPayload);
            assertFalse(transcriptMatches(root.resolve("tool-telemetry.jsonl"), List.of(
                    userRecord("u1", null, "s1", TITLE_PROMPT),
                    assistantRecord("a1", "u1", "s1", "ok"),
                    telemetry.toString())));

            // A functionCall part blocks hiding.
            String functionCall = "{\"uuid\":\"a1\",\"parentUuid\":\"u1\",\"sessionId\":\"s1\","
                    + "\"timestamp\":\"2026-09-28T09:20:30.000Z\",\"type\":\"assistant\","
                    + "\"message\":{\"role\":\"model\",\"parts\":[{\"functionCall\":"
                    + "{\"name\":\"run_shell\",\"args\":{\"command\":\"ls\"}}}]}}";
            assertFalse(transcriptMatches(root.resolve("function-call.jsonl"), List.of(
                    userRecord("u1", null, "s1", TITLE_PROMPT),
                    functionCall)));

            // A functionResponse part blocks hiding.
            String functionResponse = "{\"uuid\":\"r1\",\"parentUuid\":\"u1\",\"sessionId\":\"s1\","
                    + "\"timestamp\":\"2026-09-28T09:20:30.000Z\",\"type\":\"user\","
                    + "\"message\":{\"role\":\"user\",\"parts\":[{\"functionResponse\":"
                    + "{\"name\":\"run_shell\",\"response\":{\"output\":\"ok\"}}}]}}";
            assertFalse(transcriptMatches(root.resolve("function-response.jsonl"), List.of(
                    userRecord("u1", null, "s1", TITLE_PROMPT),
                    functionResponse)));

            // An ordinary conversation is never hidden.
            assertFalse(transcriptMatches(root.resolve("ordinary.jsonl"), List.of(
                    userRecord("u1", null, "s1", "Explain this repository"),
                    assistantRecord("a1", "u1", "s1", "Here is the overview"))));
        } finally {
            deleteRecursively(root);
        }
    }

    @Test
    public void transcriptFileMergesFragmentsSharingOneUuid() throws IOException {
        Path root = Files.createTempDirectory("internal-filter-fragments");
        try {
            // Two fragments of the same user record (shared uuid) count as ONE message.
            boolean verdict = transcriptMatches(root.resolve("fragments.jsonl"), List.of(
                    userRecord("u1", null, "s1", "Generate a concise title (3-7 words) for this coding session."),
                    userRecord("u1", null, "s1", "The title must be in the SAME LANGUAGE as the user's message."),
                    assistantRecord("a1", "u1", "s1", "{\"title\":\"Fix login\"}")));
            assertTrue(verdict);
        } finally {
            deleteRecursively(root);
        }
    }

    @Test
    public void transcriptFileVerdictIsCachedByPathMtimeAndSize() throws IOException {
        Path root = Files.createTempDirectory("internal-filter-cache");
        try {
            Path file = root.resolve("cached.jsonl");
            writeLines(file, List.of(
                    userRecord("u1", null, "s1", TITLE_PROMPT),
                    assistantRecord("a1", "u1", "s1", "ok")));
            long fixedMtime = 1_760_000_000_000L;
            Files.setLastModifiedTime(file, FileTime.fromMillis(fixedMtime));
            BasicFileAttributes attrs = Files.readAttributes(file, BasicFileAttributes.class);
            assertTrue(QwenInternalSessionFilter.isInternalOneShotTranscriptFile(file, attrs));
            // Null attrs falls back to reading the file attributes itself.
            assertTrue(QwenInternalSessionFilter.isInternalOneShotTranscriptFile(file, null));

            // Same size, new mtime, different (ordinary) content -> cache key changes -> false.
            String ordinaryPrompt = "x".repeat(TITLE_PROMPT.length());
            writeLines(file, List.of(
                    userRecord("u1", null, "s1", ordinaryPrompt),
                    assistantRecord("a1", "u1", "s1", "ok")));
            Files.setLastModifiedTime(file, FileTime.fromMillis(fixedMtime + 1_000L));
            assertEquals(Files.size(file), attrs.size());
            assertFalse(QwenInternalSessionFilter.isInternalOneShotTranscriptFile(
                    file, Files.readAttributes(file, BasicFileAttributes.class)));
        } finally {
            deleteRecursively(root);
        }
    }

    // ===== history index hiding =====

    @Test
    public void historyIndexHidesInternalSessionZeroRescanAndPersistsSyntheticEntrypoint() throws IOException {
        Path root = Files.createTempDirectory("internal-filter-index");
        String projectPath = root.resolve("project").toString();
        Files.createDirectories(root.resolve("project"));
        String projectKey = QwenHistoryReader.projectKeyCandidates(projectPath).get(0);
        Path chatsDir = root.resolve(".qwen").resolve("projects").resolve(projectKey).resolve("chats");
        Files.createDirectories(chatsDir);
        String internalId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        String normalId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
        writeLines(chatsDir.resolve(internalId + ".jsonl"), List.of(
                userRecord("u1", null, internalId, TITLE_PROMPT + " Fix the login button"),
                assistantRecord("a1", "u1", internalId, "{\"title\":\"Fix login\"}")));
        writeLines(chatsDir.resolve(normalId + ".jsonl"), List.of(
                userRecord("u1", null, normalId, "Explain this repository"),
                assistantRecord("a1", "u1", normalId, "Here is the overview")));
        SessionIndexManager indexManager = new SessionIndexManager(root.resolve("index-cache"));
        QwenHistoryReader reader = new QwenHistoryReader(root.resolve(".qwen"), indexManager);
        try {
            JsonObject payload = new Gson().fromJson(
                    reader.getSessionsForProjectAsJson(projectPath), JsonObject.class);
            JsonArray sessions = payload.getAsJsonArray("sessions");
            assertEquals(1, sessions.size());
            assertEquals(normalId, sessions.get(0).getAsJsonObject().get("sessionId").getAsString());

            SessionIndexManager.ProjectIndex saved =
                    indexManager.readSessionIndex().projects.get(projectPath);
            assertNotNull(saved);
            assertEquals(2, saved.sessions.size());
            SessionIndexManager.SessionIndexEntry internalEntry = saved.sessions.stream()
                    .filter(entry -> internalId.equals(entry.sessionId))
                    .findFirst()
                    .orElse(null);
            assertNotNull("internal session must stay alive in the durable index", internalEntry);
            assertEquals(QwenInternalSessionFilter.INTERNAL_ONESHOT_ENTRYPOINT, internalEntry.entrypoint);

            // Removing the in-memory cache must still serve the hidden index with UpdateType.NONE
            // (no re-scan / re-parse of the internal transcript).
            SessionIndexCache.getInstance().clearProject(projectPath);
            SessionIndexManager.ProjectIndex reloaded =
                    indexManager.readSessionIndex().projects.get(projectPath);
            assertEquals(SessionIndexManager.UpdateType.NONE, indexManager.getUpdateType(reloaded, chatsDir));
            JsonObject second = new Gson().fromJson(
                    reader.getSessionsForProjectAsJson(projectPath), JsonObject.class);
            assertEquals(1, second.getAsJsonArray("sessions").size());
            assertEquals(normalId, second.getAsJsonArray("sessions").get(0)
                    .getAsJsonObject().get("sessionId").getAsString());
        } finally {
            SessionIndexCache.getInstance().clearProject(projectPath);
            deleteRecursively(root);
        }
    }

    @Test
    public void historyIndexAlsoHidesLegacyRc5CachedEntryWithoutRewritingIndex() throws IOException {
        Path root = Files.createTempDirectory("internal-filter-legacy-index");
        String projectPath = root.resolve("project").toString();
        Files.createDirectories(root.resolve("project"));
        String projectKey = QwenHistoryReader.projectKeyCandidates(projectPath).get(0);
        Path chatsDir = root.resolve(".qwen").resolve("projects").resolve(projectKey).resolve("chats");
        Files.createDirectories(chatsDir);
        String legacyId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
        Path file = chatsDir.resolve(legacyId + ".jsonl");
        writeLines(file, List.of(
                userRecord("u1", null, legacyId, COMMIT_PROMPT),
                assistantRecord("a1", "u1", legacyId, "<commit>fix: login</commit>")));
        long mtime = 1_760_000_000_000L;
        Files.setLastModifiedTime(file, FileTime.fromMillis(mtime));
        Files.setLastModifiedTime(chatsDir, FileTime.fromMillis(mtime - 60_000L));
        long size = Files.size(file);

        SessionIndexManager indexManager = new SessionIndexManager(root.resolve("index-cache"));
        SessionIndexManager.ProjectIndex legacyIndex = new SessionIndexManager.ProjectIndex();
        legacyIndex.fileCount = 1;
        legacyIndex.lastDirScanTime = System.currentTimeMillis() + 60_000L;
        // RC5 cached an entry whose truncated title matches none of the prompt signatures
        // (neither prefix nor suffix) and whose entrypoint is the plain "cli" value written
        // before the filter existed — only the transcript file check can hide it.
        SessionIndexManager.SessionIndexEntry legacyEntry = SessionIndexManager.createEntry(
                legacyId,
                "Generate a concise git commit message for the staged changes.…",
                2,
                mtime,
                mtime - 1_000L,
                size,
                mtime,
                "fixture",
                "cli");
        legacyEntry.model = "qwen3-coder-plus";
        legacyIndex.sessions.add(legacyEntry);
        indexManager.saveProjectIndex(projectPath, legacyIndex);

        QwenHistoryReader reader = new QwenHistoryReader(root.resolve(".qwen"), indexManager);
        try {
            JsonObject payload = new Gson().fromJson(
                    reader.getSessionsForProjectAsJson(projectPath), JsonObject.class);
            assertEquals(0, payload.getAsJsonArray("sessions").size());

            // Index untouched: no directory dirtiness, legacy entry still persisted as-is.
            SessionIndexManager.ProjectIndex after =
                    indexManager.readSessionIndex().projects.get(projectPath);
            assertEquals(SessionIndexManager.UpdateType.NONE, indexManager.getUpdateType(after, chatsDir));
            assertEquals(1, after.sessions.size());
            assertEquals("cli", after.sessions.get(0).entrypoint);
        } finally {
            SessionIndexCache.getInstance().clearProject(projectPath);
            deleteRecursively(root);
        }
    }

    // ===== fixtures =====

    private static QwenTranscriptParser.ParsedSession parseTwoMessages(String userText, String assistantText) {
        return QwenTranscriptParser.parseLines(List.of(
                userRecord("u1", null, "s1", userText),
                assistantRecord("a1", "u1", "s1", assistantText)));
    }

    private static boolean transcriptMatches(Path file, List<String> lines) throws IOException {
        writeLines(file, lines);
        return QwenInternalSessionFilter.isInternalOneShotTranscriptFile(
                file, Files.readAttributes(file, BasicFileAttributes.class));
    }

    private static void writeLines(Path file, List<String> lines) throws IOException {
        Files.write(file, lines, StandardCharsets.UTF_8);
    }

    private static String userRecord(String uuid, String parentUuid, String sessionId, String text) {
        JsonObject record = new JsonObject();
        record.addProperty("uuid", uuid);
        if (parentUuid == null) {
            record.add("parentUuid", JsonNull.INSTANCE);
        } else {
            record.addProperty("parentUuid", parentUuid);
        }
        record.addProperty("sessionId", sessionId);
        record.addProperty("timestamp", "2026-09-28T09:20:00.000Z");
        record.addProperty("type", "user");
        record.addProperty("cwd", "fixture");
        JsonObject message = new JsonObject();
        message.addProperty("role", "user");
        JsonArray parts = new JsonArray();
        JsonObject part = new JsonObject();
        part.addProperty("text", text);
        parts.add(part);
        message.add("parts", parts);
        record.add("message", message);
        return record.toString();
    }

    private static String assistantRecord(String uuid, String parentUuid, String sessionId, String text) {
        JsonObject record = new JsonObject();
        record.addProperty("uuid", uuid);
        if (parentUuid == null) {
            record.add("parentUuid", JsonNull.INSTANCE);
        } else {
            record.addProperty("parentUuid", parentUuid);
        }
        record.addProperty("sessionId", sessionId);
        record.addProperty("timestamp", "2026-09-28T09:20:30.000Z");
        record.addProperty("type", "assistant");
        record.addProperty("cwd", "fixture");
        record.addProperty("model", "qwen3-coder-plus");
        JsonObject message = new JsonObject();
        message.addProperty("role", "model");
        JsonArray parts = new JsonArray();
        JsonObject part = new JsonObject();
        part.addProperty("text", text);
        parts.add(part);
        message.add("parts", parts);
        record.add("message", message);
        return record.toString();
    }

    private static JsonObject systemRecord(String subtype) {
        JsonObject record = new JsonObject();
        record.addProperty("uuid", "sys-" + subtype);
        record.addProperty("type", "system");
        record.addProperty("subtype", subtype);
        record.addProperty("timestamp", "2026-09-28T09:19:59.000Z");
        return record;
    }

    private static void deleteRecursively(Path root) throws IOException {
        if (root == null || !Files.exists(root)) {
            return;
        }
        try (Stream<Path> walk = Files.walk(root)) {
            walk.sorted(Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (IOException ignored) {
                    // best effort cleanup
                }
            });
        }
    }
}
