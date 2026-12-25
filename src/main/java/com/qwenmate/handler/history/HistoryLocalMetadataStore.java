package com.qwenmate.handler.history;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.intellij.openapi.diagnostic.Logger;
import com.qwenmate.bridge.NodeDetector;
import com.qwenmate.settings.LegacyDataDirMigrator;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.attribute.BasicFileAttributes;

/**
 * Read-only, pure-Java access to the local favorites and session-title stores.
 *
 * <p>Mirrors the on-disk contracts of {@code ai-bridge/services/favorites-service.cjs}
 * and {@code ai-bridge/services/session-titles-service.cjs}:
 * <ul>
 *   <li>{@code ~/.qwenmate/favorites.json} — {@code { "sessionId": { "favoritedAt": millis } }}</li>
 *   <li>{@code ~/.qwenmate/session-titles.json} — {@code { "sessionId": { "customTitle": "...", "aiTitle": "...", "updatedAt": millis } }}</li>
 * </ul>
 * The data directory follows {@link LegacyDataDirMigrator#migrateHomeOnce()} and
 * {@link NodeDetector#resolveHomeForFileOps()} so it matches the Node.js writers
 * (including the {@code .codemoss} → {@code .qwenmate} migration and WSL homes).
 *
 * <p>Each file is cached in memory keyed by {@code fileLastModified + fileSize}, so
 * unchanged metadata is served without re-reading or spawning any Node.js process.
 * Missing or corrupt files degrade to an empty object with a warning.
 */
public final class HistoryLocalMetadataStore {

    private static final Logger LOG = Logger.getInstance(HistoryLocalMetadataStore.class);

    static final String FAVORITES_FILE = "favorites.json";
    static final String TITLES_FILE = "session-titles.json";

    /** Immutable snapshot of one metadata file (signature + parsed object). */
    private static final class Snapshot {
        final Path file;
        final boolean exists;
        final long lastModified;
        final long size;
        final JsonObject data;

        Snapshot(Path file, boolean exists, long lastModified, long size, JsonObject data) {
            this.file = file;
            this.exists = exists;
            this.lastModified = lastModified;
            this.size = size;
            this.data = data;
        }
    }

    /** Test seam: explicit directory; null means resolve {@code ~/.qwenmate} per call. */
    private final Path fixedDir;
    private final Object cacheLock = new Object();
    private Snapshot favoritesSnapshot;
    private Snapshot titlesSnapshot;

    private static final class Holder {
        private static final HistoryLocalMetadataStore INSTANCE = new HistoryLocalMetadataStore(null);
    }

    /**
     * @param qwenMateDir explicit metadata directory (tests), or {@code null} to use the
     *                    resolved {@code ~/.qwenmate} directory
     */
    HistoryLocalMetadataStore(Path qwenMateDir) {
        this.fixedDir = qwenMateDir;
    }

    public static HistoryLocalMetadataStore getInstance() {
        return Holder.INSTANCE;
    }

    /** Resolves the directory the same way the Node services and Java cache do. */
    private Path resolveDir() {
        if (fixedDir != null) {
            return fixedDir;
        }
        LegacyDataDirMigrator.migrateHomeOnce();
        return Paths.get(NodeDetector.resolveHomeForFileOps(), LegacyDataDirMigrator.CURRENT_DIR_NAME);
    }

    /**
     * Loads {@code favorites.json} as a JSON object. Never returns null; a missing or
     * corrupt file yields an empty object.
     */
    public JsonObject loadFavorites() {
        return readMetadata(FAVORITES_FILE, true).deepCopy();
    }

    /**
     * Loads {@code session-titles.json} as a JSON object. Never returns null; a missing
     * or corrupt file yields an empty object.
     */
    public JsonObject loadTitles() {
        return readMetadata(TITLES_FILE, false).deepCopy();
    }

    /** Warms both metadata caches without spawning any subprocess. */
    public void prewarm() {
        try {
            readMetadata(FAVORITES_FILE, true);
            readMetadata(TITLES_FILE, false);
        } catch (RuntimeException e) {
            LOG.warn("[HistoryLocalMetadataStore] Metadata prewarm failed: " + e.getMessage());
        }
    }

    /**
     * Drops both cached snapshots. Called by {@link HistoryMetadataService} right after
     * a write so an update within the filesystem timestamp granularity is still visible
     * immediately (otherwise mtime+size already invalidates the cache).
     */
    public void invalidate() {
        synchronized (cacheLock) {
            favoritesSnapshot = null;
            titlesSnapshot = null;
        }
    }

    private JsonObject readMetadata(String fileName, boolean favorites) {
        Path file = resolveDir().resolve(fileName);
        Path normalizedFile = file.toAbsolutePath().normalize();
        boolean exists = false;
        long lastModified = -1L;
        long size = -1L;
        try {
            if (Files.isRegularFile(normalizedFile)) {
                BasicFileAttributes attrs = Files.readAttributes(normalizedFile, BasicFileAttributes.class);
                exists = true;
                lastModified = attrs.lastModifiedTime().toMillis();
                size = attrs.size();
            }
        } catch (IOException e) {
            LOG.warn("[HistoryLocalMetadataStore] Failed to stat " + fileName + ": " + e.getMessage());
        }

        synchronized (cacheLock) {
            Snapshot cached = favorites ? favoritesSnapshot : titlesSnapshot;
            if (cached != null
                    && cached.file.equals(normalizedFile)
                    && cached.exists == exists
                    && cached.lastModified == lastModified
                    && cached.size == size) {
                return cached.data;
            }
            JsonObject data = exists
                    ? parseMetadata(normalizedFile, fileName)
                    : new JsonObject();
            if (!exists) {
                LOG.warn("[HistoryLocalMetadataStore] " + fileName + " not found in "
                        + normalizedFile.getParent() + "; using empty metadata {}");
            }
            Snapshot snapshot = new Snapshot(normalizedFile, exists, lastModified, size, data);
            if (favorites) {
                favoritesSnapshot = snapshot;
            } else {
                titlesSnapshot = snapshot;
            }
            return data;
        }
    }

    private static JsonObject parseMetadata(Path file, String fileName) {
        try {
            String raw = Files.readString(file, StandardCharsets.UTF_8);
            if (!raw.isEmpty() && raw.charAt(0) == '\uFEFF') {
                raw = raw.substring(1);
            }
            JsonElement parsed = JsonParser.parseString(raw);
            if (parsed != null && parsed.isJsonObject()) {
                return parsed.getAsJsonObject();
            }
            LOG.warn("[HistoryLocalMetadataStore] " + fileName + " is not a JSON object; using empty metadata {}");
        } catch (IOException | RuntimeException e) {
            LOG.warn("[HistoryLocalMetadataStore] Failed to parse " + fileName + ": " + e.getMessage());
        }
        return new JsonObject();
    }
}
