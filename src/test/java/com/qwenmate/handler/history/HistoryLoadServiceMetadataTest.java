package com.qwenmate.handler.history;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.qwenmate.handler.NodeJsServiceCaller;
import com.qwenmate.handler.core.HandlerContext;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * Pure-Java history enhancement (no Node.js subprocess): favorites merge and
 * customTitle &gt; aiTitle &gt; original title priority.
 */
public class HistoryLoadServiceMetadataTest {

    @Rule
    public final TemporaryFolder tmp = new TemporaryFolder();

    private static final class FailingNodeCaller extends NodeJsServiceCaller {
        private int invocations;

        private FailingNodeCaller() {
            super(new HandlerContext(null, null, null, null));
        }

        @Override
        public String callNodeJsFavoritesService(String functionName, String sessionId) {
            invocations++;
            throw new AssertionError("history load must not spawn node.exe: " + functionName);
        }

        @Override
        public String callNodeJsTitlesService(String functionName) {
            invocations++;
            throw new AssertionError("history load must not spawn node.exe: " + functionName);
        }
    }

    private HistoryLoadService serviceFor(Path dir) {
        return new HistoryLoadService(
                new HandlerContext(null, null, null, null),
                new FailingNodeCaller(),
                new HistoryLocalMetadataStore(dir));
    }

    private static String historyJson() {
        return "{\"success\":true,\"sessions\":["
                + "{\"sessionId\":\"s1\",\"title\":\"原标题一\",\"messageCount\":2},"
                + "{\"sessionId\":\"s2\",\"title\":\"原标题二\",\"messageCount\":4},"
                + "{\"sessionId\":\"s3\",\"title\":\"原标题三\",\"messageCount\":1},"
                + "{\"sessionId\":\"s4\",\"title\":\"原标题四\",\"messageCount\":1}"
                + "],\"total\":8,\"sessionCount\":4}";
    }

    @Test
    public void favoritesAreMergedFromLocalStoreWithoutNodeSubprocess() throws IOException {
        Path dir = tmp.newFolder("load-favorites").toPath();
        Files.writeString(dir.resolve("favorites.json"),
                "{\"s1\":{\"favoritedAt\":1700000000123},\"s4\":{\"favoritedAt\":1700000000999}}",
                StandardCharsets.UTF_8);
        HistoryLoadService service = serviceFor(dir);

        JsonObject enhanced = JsonParser.parseString(service.enhanceHistoryWithFavorites(historyJson(), "qwen"))
                .getAsJsonObject();
        JsonArray sessions = enhanced.getAsJsonArray("sessions");

        JsonObject s1 = sessions.get(0).getAsJsonObject();
        assertEquals("qwen", s1.get("provider").getAsString());
        assertTrue(s1.get("isFavorited").getAsBoolean());
        assertEquals(1700000000123L, s1.get("favoritedAt").getAsLong());

        JsonObject s2 = sessions.get(1).getAsJsonObject();
        assertEquals("qwen", s2.get("provider").getAsString());
        assertFalse(s2.get("isFavorited").getAsBoolean());
        assertFalse(s2.has("favoritedAt"));

        JsonObject favorites = enhanced.getAsJsonObject("favorites");
        assertEquals(2, favorites.size());
        assertEquals(1700000000999L,
                favorites.getAsJsonObject("s4").get("favoritedAt").getAsLong());
    }

    @Test
    public void titlesFollowCustomThenAiThenOriginalWithNonBlankCustomFlag() throws IOException {
        Path dir = tmp.newFolder("load-titles").toPath();
        Files.writeString(dir.resolve("session-titles.json"),
                "{"
                        + "\"s1\":{\"customTitle\":\"手动标题一\",\"aiTitle\":\"AI 标题一\"},"
                        + "\"s2\":{\"aiTitle\":\"AI 标题二\"},"
                        + "\"s3\":{\"customTitle\":\"   \",\"aiTitle\":\"AI 标题三\"},"
                        + "\"s4\":{\"customTitle\":\"\"}"
                        + "}",
                StandardCharsets.UTF_8);
        HistoryLoadService service = serviceFor(dir);

        JsonObject enhanced = JsonParser.parseString(service.enhanceHistoryWithTitles(historyJson()))
                .getAsJsonObject();
        JsonArray sessions = enhanced.getAsJsonArray("sessions");

        JsonObject s1 = sessions.get(0).getAsJsonObject();
        assertEquals("手动标题一", s1.get("title").getAsString());
        assertTrue(s1.get("hasCustomTitle").getAsBoolean());

        JsonObject s2 = sessions.get(1).getAsJsonObject();
        assertEquals("AI 标题二", s2.get("title").getAsString());
        assertFalse(s2.has("hasCustomTitle"));

        JsonObject s3 = sessions.get(2).getAsJsonObject();
        assertEquals("AI 标题三", s3.get("title").getAsString());
        assertFalse("blank customTitle must not set hasCustomTitle", s3.has("hasCustomTitle"));

        JsonObject s4 = sessions.get(3).getAsJsonObject();
        assertEquals("原标题四", s4.get("title").getAsString());
        assertFalse(s4.has("hasCustomTitle"));
    }
}
