package com.qwenmate.provider.qwen;

import com.qwenmate.cache.SessionIndexCache;
import com.qwenmate.cache.SessionIndexManager;
import com.intellij.openapi.diagnostic.Logger;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * Session index management for qwen transcripts.
 *
 * <p>Mirrors the reference implementation's history index service: a per-project scan
 * backed by {@link SessionIndexManager} (durable index, mtime/size freshness) plus
 * {@link SessionIndexCache} (in-memory TTL cache) so the history panel does not
 * re-parse unchanged transcripts.</p>
 *
 * <p>Unlike the reference implementation's lite reader, metadata always comes from a full transcript
 * parse (the same {@link QwenTranscriptParser} used for restore), so title, message
 * count and timestamps are exact — qwen transcripts carry many non-message
 * telemetry rows that make line counting unreliable.</p>
 */
class QwenHistoryIndexService {

    private static final Logger LOG = Logger.getInstance(QwenHistoryIndexService.class);

    /** Session files are UUID-named; anything else in the chats dir is skipped. */
    private static final Pattern SESSION_FILE_PATTERN = Pattern.compile(
            "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\\.jsonl$");

    private final Path qwenHome;
    private final SessionIndexManager indexManager;

    QwenHistoryIndexService(Path qwenHome) {
        this(qwenHome, SessionIndexManager.getInstance());
    }

    /** Test seam: lets fixtures run against an isolated index directory. */
    QwenHistoryIndexService(Path qwenHome, SessionIndexManager indexManager) {
        this.qwenHome = qwenHome;
        this.indexManager = indexManager;
    }

    Path qwenHome() {
        return qwenHome;
    }

    /**
     * Read the session list of one project, using the durable index and the
     * in-memory cache whenever the transcripts are unchanged.
     *
     * @param projectPath the project working directory
     * @return session summaries sorted by newest activity first
     */
    List<QwenHistoryReader.SessionInfo> readProjectSessions(String projectPath) {
        if (projectPath == null || projectPath.isBlank()) {
            return List.of();
        }
        List<Path> chatsDirs = new ArrayList<>();
        for (String key : QwenHistoryReader.projectKeyCandidates(projectPath)) {
            Path chatsDir = qwenHome.resolve(QwenHistoryReader.PROJECTS_DIR).resolve(key).resolve(QwenHistoryReader.CHATS_DIR);
            if (Files.isDirectory(chatsDir) && !chatsDirs.contains(chatsDir)) {
                chatsDirs.add(chatsDir);
            }
        }
        if (chatsDirs.isEmpty()) {
            return List.of();
        }

        Path primaryChatsDir = chatsDirs.get(0);
        List<QwenHistoryReader.SessionInfo> cached =
                SessionIndexCache.getInstance().getQwenMateSessions(projectPath, primaryChatsDir);
        if (cached != null) {
            return cached;
        }

        Map<String, QwenHistoryReader.SessionInfo> bySessionId = new LinkedHashMap<>();
        SessionIndexManager.ProjectIndex rootIndex = indexManager.readSessionIndex().projects.get(projectPath);
        Map<String, SessionIndexManager.ProjectIndex> previousSecondaries = secondaryCandidatesOf(rootIndex);

        SessionIndexManager.ProjectIndex refreshedPrimary = null;
        boolean primaryDirty = false;
        boolean anyDirty = false;
        Map<String, SessionIndexManager.ProjectIndex> refreshedSecondaries = new LinkedHashMap<>();
        StringBuilder updateTypes = new StringBuilder();

        for (int dirIndex = 0; dirIndex < chatsDirs.size(); dirIndex++) {
            Path chatsDir = chatsDirs.get(dirIndex);
            boolean primary = dirIndex == 0;
            String secondaryKey = primary ? null : secondaryDirKey(chatsDir);
            SessionIndexManager.ProjectIndex dirIndexEntry =
                    primary ? rootIndex : previousSecondaries.get(secondaryKey);
            SessionIndexManager.UpdateType updateType = indexManager.getUpdateType(dirIndexEntry, chatsDir);
            Map<String, SessionIndexManager.SessionIndexEntry> existingById =
                    dirIndexEntry != null ? indexEntriesById(dirIndexEntry) : Map.of();
            List<SessionIndexManager.SessionIndexEntry> refreshedEntries = new ArrayList<>();
            boolean dirDirty = updateType != SessionIndexManager.UpdateType.NONE;

            for (Path file : listSessionFiles(chatsDir)) {
                String sessionId = sessionIdOf(file);
                if (sessionId == null) {
                    continue;
                }
                BasicFileAttributes attrs = readAttributes(file);
                SessionIndexManager.SessionIndexEntry existing = existingById.get(sessionId);
                boolean reusable = updateType != SessionIndexManager.UpdateType.FULL
                        && existing != null
                        && attrs != null
                        && existing.fileLastModified == attrs.lastModifiedTime().toMillis()
                        && existing.fileSize == attrs.size()
                        && existing.entrypoint != null
                        && existing.model != null;
                if (reusable) {
                    refreshedEntries.add(existing);
                    // Internal one-shot sessions stay alive in the durable index (so the next
                    // scan is still UpdateType.NONE) but are never surfaced to the panel.
                    if (!isInternalOneShotEntry(existing, file, attrs)) {
                        bySessionId.putIfAbsent(sessionId, toSessionInfo(existing, attrs));
                    }
                    continue;
                }
                dirDirty = true;
                SessionIndexManager.SessionIndexEntry entry = indexSession(file, sessionId, attrs);
                if (entry != null) {
                    refreshedEntries.add(entry);
                    if (!isInternalOneShotEntry(entry, file, attrs)) {
                        bySessionId.putIfAbsent(sessionId, toSessionInfo(entry, attrs));
                    }
                }
            }

            if (dirDirty) {
                SessionIndexManager.ProjectIndex refreshed = new SessionIndexManager.ProjectIndex();
                // Match SessionIndexManager.getUpdateType's own file count (all *.jsonl,
                // including non-session files) so unchanged dirs report UpdateType.NONE.
                refreshed.fileCount = countJsonlFiles(chatsDir);
                refreshed.lastDirScanTime = System.currentTimeMillis();
                refreshed.sessions = refreshedEntries;
                if (primary) {
                    primaryDirty = true;
                    refreshedPrimary = refreshed;
                } else {
                    refreshedSecondaries.put(secondaryKey, refreshed);
                }
                anyDirty = true;
            } else if (!primary && dirIndexEntry != null) {
                refreshedSecondaries.put(secondaryKey, dirIndexEntry);
            }
            if (dirIndex > 0) {
                updateTypes.append(',');
            }
            updateTypes.append(updateType);
        }
        if (!previousSecondaries.isEmpty()
                && !previousSecondaries.keySet().equals(refreshedSecondaries.keySet())) {
            // A candidate dir disappeared: drop its persisted entries on the next save.
            anyDirty = true;
        }

        if (anyDirty) {
            SessionIndexManager.ProjectIndex saved;
            if (primaryDirty) {
                saved = refreshedPrimary;
            } else {
                saved = new SessionIndexManager.ProjectIndex();
                saved.fileCount = rootIndex.fileCount;
                saved.lastDirScanTime = rootIndex.lastDirScanTime;
                saved.sessions = rootIndex.sessions;
            }
            if (!refreshedSecondaries.isEmpty()) {
                saved.secondaryCandidates = refreshedSecondaries;
            }
            indexManager.saveProjectIndex(projectPath, saved);
        }

        List<QwenHistoryReader.SessionInfo> sessions = new ArrayList<>(bySessionId.values());
        sessions.sort(Comparator.comparingLong((QwenHistoryReader.SessionInfo info) -> info.lastTimestamp).reversed());
        SessionIndexCache.getInstance().updateSessionCache(projectPath, primaryChatsDir, sessions);
        LOG.info("[QwenHistoryIndexService] Project " + projectPath + ": " + sessions.size()
                + " sessions (updateType=" + updateTypes + ")");
        return sessions;
    }

    private static Map<String, SessionIndexManager.ProjectIndex> secondaryCandidatesOf(
            SessionIndexManager.ProjectIndex rootIndex
    ) {
        if (rootIndex == null || rootIndex.secondaryCandidates == null) {
            return Map.of();
        }
        return rootIndex.secondaryCandidates;
    }

    /** Stable key for a secondary candidate chats dir: its sanitized project dir name. */
    private static String secondaryDirKey(Path chatsDir) {
        Path projectDir = chatsDir != null ? chatsDir.getParent() : null;
        Path name = projectDir != null ? projectDir.getFileName() : null;
        return name != null ? name.toString() : String.valueOf(chatsDir);
    }

    /**
     * Parse one transcript into an index entry. Returns null (and logs) for
     * unreadable files so a single corrupt session cannot break the panel;
     * sessions without any renderable message are skipped entirely.
     */
    private SessionIndexManager.SessionIndexEntry indexSession(Path file, String sessionId, BasicFileAttributes attrs) {
        try {
            QwenTranscriptParser.ParsedSession session = QwenTranscriptParser.parse(file);
            if (session.messages.isEmpty()) {
                return null;
            }
            long fileSize = attrs != null ? attrs.size() : fileSizeOf(file);
            long fileLastModified = attrs != null ? attrs.lastModifiedTime().toMillis() : 0L;
            long lastTimestamp = session.lastTimestamp > 0 ? session.lastTimestamp : fileLastModified;
            SessionIndexManager.SessionIndexEntry entry = SessionIndexManager.createEntry(
                    sessionId,
                    session.title,
                    session.messages.size(),
                    lastTimestamp,
                    session.firstTimestamp,
                    fileSize,
                    fileLastModified,
                    session.cwd,
                    session.entrypoint);
            // "" records "extracted but absent" (same convention as entrypoint) so the
            // incremental scan does not re-parse model-less transcripts forever.
            entry.model = session.model != null ? session.model : "";
            if (QwenInternalSessionFilter.isInternalOneShotSession(session)) {
                // Keep the entry in the durable index so later reads reuse it without
                // re-parsing; the read path hides it from the returned session list.
                entry.entrypoint = QwenInternalSessionFilter.INTERNAL_ONESHOT_ENTRYPOINT;
            }
            return entry;
        } catch (Exception e) {
            LOG.warn("[QwenHistoryIndexService] Failed to index session " + sessionId + ": " + e.getMessage());
            return null;
        }
    }

    /**
     * Whether an index entry describes a hidden internal one-shot session: either a
     * freshly indexed entry carrying the synthetic entrypoint, or an RC5-era cached
     * entry whose title/transcript matches the strict one-shot signature.
     */
    private static boolean isInternalOneShotEntry(
            SessionIndexManager.SessionIndexEntry entry,
            Path file,
            BasicFileAttributes attrs
    ) {
        if (entry == null) {
            return false;
        }
        if (QwenInternalSessionFilter.INTERNAL_ONESHOT_ENTRYPOINT.equals(entry.entrypoint)) {
            return true;
        }
        return entry.messageCount <= 2
                && (QwenInternalSessionFilter.isInternalOneShotPrompt(entry.title)
                || QwenInternalSessionFilter.isInternalOneShotTranscriptFile(file, attrs));
    }

    private static QwenHistoryReader.SessionInfo toSessionInfo(
            SessionIndexManager.SessionIndexEntry entry,
            BasicFileAttributes attrs
    ) {
        QwenHistoryReader.SessionInfo info = new QwenHistoryReader.SessionInfo();
        info.sessionId = entry.sessionId;
        info.title = entry.title;
        info.messageCount = entry.messageCount;
        info.lastTimestamp = entry.lastTimestamp;
        info.firstTimestamp = entry.firstTimestamp;
        info.cwd = entry.cwd;
        info.fileSize = entry.fileSize > 0
                ? entry.fileSize
                : (attrs != null ? attrs.size() : 0L);
        info.model = entry.model == null || entry.model.isEmpty() ? null : entry.model;
        info.entrypoint = entry.entrypoint != null ? entry.entrypoint : "";
        return info;
    }

    private static Map<String, SessionIndexManager.SessionIndexEntry> indexEntriesById(
            SessionIndexManager.ProjectIndex projectIndex
    ) {
        Map<String, SessionIndexManager.SessionIndexEntry> byId = new HashMap<>();
        if (projectIndex == null || projectIndex.sessions == null) {
            return byId;
        }
        for (SessionIndexManager.SessionIndexEntry entry : projectIndex.sessions) {
            if (entry != null && entry.sessionId != null) {
                byId.put(entry.sessionId, entry);
            }
        }
        return byId;
    }

    private static List<Path> listSessionFiles(Path chatsDir) {
        List<Path> files = new ArrayList<>();
        if (chatsDir == null || !Files.isDirectory(chatsDir)) {
            return files;
        }
        try (Stream<Path> stream = Files.list(chatsDir)) {
            stream.filter(Files::isRegularFile)
                    .filter(path -> SESSION_FILE_PATTERN.matcher(fileName(path)).matches())
                    .forEach(files::add);
        } catch (IOException e) {
            LOG.warn("[QwenHistoryIndexService] Failed to list " + chatsDir + ": " + e.getMessage());
        }
        files.sort(Comparator.comparingLong(QwenHistoryIndexService::lastModifiedOf).reversed());
        return files;
    }

    /** Every regular *.jsonl file in the chats dir (including non-session files). */
    private static int countJsonlFiles(Path chatsDir) {
        if (chatsDir == null || !Files.isDirectory(chatsDir)) {
            return 0;
        }
        try (Stream<Path> stream = Files.list(chatsDir)) {
            return (int) stream.filter(Files::isRegularFile)
                    .filter(path -> fileName(path).endsWith(".jsonl"))
                    .count();
        } catch (IOException e) {
            LOG.warn("[QwenHistoryIndexService] Failed to count " + chatsDir + ": " + e.getMessage());
            return 0;
        }
    }

    private static String sessionIdOf(Path file) {
        String name = fileName(file);
        if (!SESSION_FILE_PATTERN.matcher(name).matches()) {
            return null;
        }
        return name.substring(0, name.length() - ".jsonl".length());
    }

    private static String fileName(Path path) {
        Path name = path.getFileName();
        return name != null ? name.toString() : "";
    }

    private static BasicFileAttributes readAttributes(Path file) {
        try {
            return Files.readAttributes(file, BasicFileAttributes.class);
        } catch (IOException e) {
            return null;
        }
    }

    private static long lastModifiedOf(Path file) {
        try {
            return Files.getLastModifiedTime(file).toMillis();
        } catch (IOException e) {
            return 0L;
        }
    }

    private static long fileSizeOf(Path file) {
        try {
            return Files.size(file);
        } catch (IOException e) {
            return 0L;
        }
    }
}
