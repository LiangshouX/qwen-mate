package com.qwenmate.handler.history;

import com.google.gson.JsonObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * Pure-Java favorites/titles metadata store: schema parity with the Node
 * services, graceful degradation and mtime+size cache invalidation.
 */
public class HistoryLocalMetadataStoreTest {

    @Rule
    public final TemporaryFolder tmp = new TemporaryFolder();

    @Test
    public void loadFavoritesParsesNodeSchemaAndReturnsDefensiveCopy() throws IOException {
        Path dir = tmp.newFolder("qwenmate-meta").toPath();
        Files.writeString(dir.resolve("favorites.json"),
                "{\"s1\":{\"favoritedAt\":1700000000123},\"s2\":{\"favoritedAt\":1700000000456}}",
                StandardCharsets.UTF_8);
        HistoryLocalMetadataStore store = new HistoryLocalMetadataStore(dir);

        JsonObject favorites = store.loadFavorites();
        assertTrue(favorites.getAsJsonObject("s1").get("favoritedAt").getAsLong() == 1700000000123L);
        assertTrue(favorites.getAsJsonObject("s2").get("favoritedAt").getAsLong() == 1700000000456L);

        // Mutating the returned object must not poison the cache.
        favorites.remove("s1");
        assertEquals(2, store.loadFavorites().size());
    }

    @Test
    public void loadTitlesParsesCustomAndAiTitles() throws IOException {
        Path dir = tmp.newFolder("qwenmate-meta-titles").toPath();
        Files.writeString(dir.resolve("session-titles.json"),
                "{\"s1\":{\"customTitle\":\"手动标题\",\"updatedAt\":1},\"s2\":{\"aiTitle\":\"AI 标题\",\"updatedAt\":2}}",
                StandardCharsets.UTF_8);
        HistoryLocalMetadataStore store = new HistoryLocalMetadataStore(dir);

        JsonObject titles = store.loadTitles();
        assertEquals("手动标题", titles.getAsJsonObject("s1").get("customTitle").getAsString());
        assertEquals("AI 标题", titles.getAsJsonObject("s2").get("aiTitle").getAsString());
    }

    @Test
    public void missingFilesDegradeToEmptyObjects() throws IOException {
        Path dir = tmp.newFolder("qwenmate-meta-missing").toPath();
        HistoryLocalMetadataStore store = new HistoryLocalMetadataStore(dir);

        assertTrue(store.loadFavorites().entrySet().isEmpty());
        assertTrue(store.loadTitles().entrySet().isEmpty());
        // Second call uses the cached absent state and still returns {}.
        assertTrue(store.loadFavorites().entrySet().isEmpty());
    }

    @Test
    public void corruptJsonDegradesToEmptyObjectAndRecoversWhenRewritten() throws IOException {
        Path dir = tmp.newFolder("qwenmate-meta-corrupt").toPath();
        Path favoritesFile = dir.resolve("favorites.json");
        Files.writeString(favoritesFile, "{not-valid-json", StandardCharsets.UTF_8);
        HistoryLocalMetadataStore store = new HistoryLocalMetadataStore(dir);
        assertTrue(store.loadFavorites().entrySet().isEmpty());

        Files.writeString(favoritesFile, "{\"s1\":{\"favoritedAt\":99}}", StandardCharsets.UTF_8);
        Files.setLastModifiedTime(favoritesFile, FileTime.fromMillis(System.currentTimeMillis() + 5000));
        JsonObject reloaded = store.loadFavorites();
        assertEquals(99L, reloaded.getAsJsonObject("s1").get("favoritedAt").getAsLong());
    }

    @Test
    public void cacheIsKeyedByMtimeAndSizeAndInvalidateForcesReload() throws IOException {
        Path dir = tmp.newFolder("qwenmate-meta-cache").toPath();
        Path favoritesFile = dir.resolve("favorites.json");
        Files.writeString(favoritesFile, "{\"s1\":{\"favoritedAt\":1}}", StandardCharsets.UTF_8);
        long fixedMtime = 1_700_000_000_000L;
        Files.setLastModifiedTime(favoritesFile, FileTime.fromMillis(fixedMtime));
        HistoryLocalMetadataStore store = new HistoryLocalMetadataStore(dir);

        assertEquals(1L, store.loadFavorites().getAsJsonObject("s1").get("favoritedAt").getAsLong());

        // Same size + same mtime → cached snapshot is served even though bytes differ.
        String replacement = "{\"s1\":{\"favoritedAt\":2}}";
        assertEquals(Files.size(favoritesFile), replacement.length());
        Files.writeString(favoritesFile, replacement, StandardCharsets.UTF_8);
        Files.setLastModifiedTime(favoritesFile, FileTime.fromMillis(fixedMtime));
        assertEquals(1L, store.loadFavorites().getAsJsonObject("s1").get("favoritedAt").getAsLong());

        // Explicit invalidation (used after HistoryMetadataService writes) sees the new value.
        store.invalidate();
        assertEquals(2L, store.loadFavorites().getAsJsonObject("s1").get("favoritedAt").getAsLong());
    }

    @Test
    public void changedSizeOrMtimeInvalidatesCache() throws IOException {
        Path dir = tmp.newFolder("qwenmate-meta-signature").toPath();
        Path favoritesFile = dir.resolve("favorites.json");
        Files.writeString(favoritesFile, "{\"s1\":{\"favoritedAt\":1}}", StandardCharsets.UTF_8);
        HistoryLocalMetadataStore store = new HistoryLocalMetadataStore(dir);
        assertFalse(store.loadFavorites().has("s2"));

        Files.writeString(favoritesFile, "{\"s1\":{\"favoritedAt\":1},\"s2\":{\"favoritedAt\":2}}", StandardCharsets.UTF_8);
        Files.setLastModifiedTime(favoritesFile, FileTime.fromMillis(System.currentTimeMillis() + 10_000));
        assertTrue(store.loadFavorites().has("s2"));
    }
}
