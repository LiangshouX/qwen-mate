package com.qwenmate.handler;

import com.qwenmate.bridge.NodeDetector;
import com.qwenmate.bridge.ProcessManager;
import com.qwenmate.handler.core.HandlerContext;
import com.qwenmate.provider.qwen.QwenSDKBridge;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.Assume;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.Assert.assertEquals;

public class NodeJsServiceCallerPathTest {

    @Rule
    public final TemporaryFolder temporaryFolder = new TemporaryFolder();

    private TestQwenSDKBridge bridge;
    private HandlerContext context;

    @Before
    public void setUp() throws Exception {
        Path bridgeDir = temporaryFolder.newFolder("bridge'quoted").toPath();
        Path servicesDir = Files.createDirectories(bridgeDir.resolve("services"));
        writeService(servicesDir.resolve("session-titles-service.cjs"),
                "module.exports = {"
                        + " loadTitles: () => ({}),"
                        + " updateTitle: (sessionId, title) => ({ sessionId, title }),"
                        + " deleteTitle: () => true"
                        + " };\n");
        writeService(servicesDir.resolve("favorites-service.cjs"),
                "module.exports = {"
                        + " loadFavorites: sessionId => ({ sessionId }),"
                        + " toggleFavorite: sessionId => ({ sessionId })"
                        + " };\n");
        writeService(servicesDir.resolve("input-history-service.cjs"),
                "module.exports = {"
                        + " getAllHistoryData: () => ({ items: ['ok'], counts: {} })"
                        + " };\n");

        bridge = new TestQwenSDKBridge(bridgeDir.toFile());
        context = new HandlerContext(null, bridge, null, new HandlerContext.JsCallback() {
            @Override
            public void callJavaScript(String functionName, String... args) {
            }

            @Override
            public String escapeJs(String str) {
                return str;
            }
        });
    }

    @Test
    public void titleServiceLoadsFromPathContainingSingleQuote() throws Exception {
        String result = new NodeJsServiceCaller(context)
                .callNodeJsTitlesServiceWithParams("updateTitle", "session-1", "Quoted title");

        JsonObject json = JsonParser.parseString(result).getAsJsonObject();
        assertEquals("session-1", json.get("sessionId").getAsString());
        assertEquals("Quoted title", json.get("title").getAsString());
        assertEquals(0, bridge.getProcessManager().getActiveProcessCount());
    }

    @Test
    public void favoritesServiceLoadsFromPathContainingSingleQuote() throws Exception {
        String result = new NodeJsServiceCaller(context)
                .callNodeJsFavoritesService("loadFavorites", "session-2");

        JsonObject json = JsonParser.parseString(result).getAsJsonObject();
        assertEquals("session-2", json.get("sessionId").getAsString());
        assertEquals(0, bridge.getProcessManager().getActiveProcessCount());
    }

    @Test
    public void hungNodeChildWithOpenStdoutIsKilledAtTimeout() throws Exception {
        // Child keeps stdout open and never produces a full line: the old
        // readLine-before-waitFor code hung forever instead of timing out.
        writeService(
                temporaryFolder.getRoot().toPath().resolve("bridge'quoted").resolve("services")
                        .resolve("session-titles-service.cjs"),
                "module.exports = { loadTitles: () => {"
                        + " process.stdout.write('partial-output-without-newline');"
                        + " setInterval(() => {}, 1000);"
                        + " return { hung: true };"
                        + " } };\n");

        long startNanos = System.nanoTime();
        Exception error = null;
        try {
            new NodeJsServiceCaller(context, 1).callNodeJsTitlesService("loadTitles");
        } catch (Exception e) {
            error = e;
        }
        long elapsedMs = java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(
                System.nanoTime() - startNanos);

        org.junit.Assert.assertNotNull("expected timeout exception", error);
        org.junit.Assert.assertTrue("expected timeout message but got: " + error.getMessage(),
                error.getMessage().contains("timed out"));
        org.junit.Assert.assertTrue("timeout should fire promptly, took " + elapsedMs + "ms",
                elapsedMs < 5000);
        assertEquals(0, bridge.getProcessManager().getActiveProcessCount());
    }

    @Test
    public void inputHistoryHandlerIsSideEffectFreeStubWithoutNodeProcess() throws Exception {
        // R2-D7=A: InputHistoryHandler no longer cold-starts input-history-service.cjs.
        // It must answer legacy messages with an empty well-formed payload and never
        // spawn a Node child process (even when a service file exists on disk).
        InputHistoryHandler handler = new InputHistoryHandler(context);
        String result = handler.callInputHistoryService("getAllHistoryData", null);

        JsonObject json = JsonParser.parseString(result).getAsJsonObject();
        assertEquals(0, json.getAsJsonArray("items").size());
        assertEquals(0, bridge.getProcessManager().getActiveProcessCount());
        JsonObject recorded = JsonParser.parseString(
                handler.callInputHistoryServiceWithArray("recordHistory", "[]")).getAsJsonObject();
        assertEquals(true, recorded.get("success").getAsBoolean());
        assertEquals(0, bridge.getProcessManager().getActiveProcessCount());
    }

    @Test
    public void servicePathIsConvertedForWslNode() {
        Assume.assumeTrue(NodeDetector.isWslPath("/usr/bin/node"));

        assertEquals(
                "/mnt/c/Users/g'f'd/bridge/services/session-titles-service.cjs",
                NodeJsServiceCaller.resolveServicePath(
                        "/usr/bin/node", "C:\\Users\\g'f'd\\bridge", "session-titles-service.cjs"));
    }

    private static void writeService(Path path, String content) throws IOException {
        Files.writeString(path, content, StandardCharsets.UTF_8);
    }

    private static final class TestQwenSDKBridge extends QwenSDKBridge {
        private final File sdkDir;
        private final ProcessManager processManager = new ProcessManager();

        private TestQwenSDKBridge(File sdkDir) {
            this.sdkDir = sdkDir;
        }

        @Override
        public File getSdkTestDir() {
            return sdkDir;
        }

        @Override
        public String getNodeExecutable() {
            return "node";
        }

        @Override
        public ProcessManager getProcessManager() {
            return processManager;
        }
    }
}
