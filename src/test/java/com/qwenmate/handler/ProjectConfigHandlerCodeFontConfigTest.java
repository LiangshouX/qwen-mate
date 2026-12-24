package com.qwenmate.handler;

import com.qwenmate.handler.core.HandlerContext;
import com.qwenmate.settings.QwenMateSettingsService;
import com.google.gson.JsonObject;
import org.junit.Test;

import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * Guards the security wiring of the code-font handler: an invalid custom font request must be
 * rejected by {@code validateCustomUiFontFile} BEFORE anything is persisted. The underlying
 * validator itself is covered by {@code FontConfigServiceUiFontResolutionTest}; here we verify
 * the handler actually honours the validation result instead of persisting blindly.
 */
public class ProjectConfigHandlerCodeFontConfigTest {

    @Test
    public void handleSetCodeFontConfigRejectsNonExistentCustomFontWithoutPersisting() {
        RecordingSettingsService settingsService = new RecordingSettingsService();
        ProjectConfigHandler handler = new ProjectConfigHandler(contextWith(settingsService));

        invokeToleratingMissingPlatform(() -> handler.handleSetCodeFontConfig(
                "{\"mode\":\"customFile\",\"customFontPath\":\"/tmp/qwen-mate-missing-font.ttf\"}"));

        assertFalse(
                "A custom-file request pointing at a non-existent font must not be persisted",
                settingsService.setCodeFontConfigCalled);
    }

    @Test
    public void handleSetCodeFontConfigRejectsUnsupportedExtensionWithoutPersisting() {
        RecordingSettingsService settingsService = new RecordingSettingsService();
        ProjectConfigHandler handler = new ProjectConfigHandler(contextWith(settingsService));

        invokeToleratingMissingPlatform(() -> handler.handleSetCodeFontConfig(
                "{\"mode\":\"customFile\",\"customFontPath\":\"/tmp/not-a-font.txt\"}"));

        assertFalse(
                "An unsupported font extension must not be persisted",
                settingsService.setCodeFontConfigCalled);
    }

    @Test
    public void handleSetCodeFontConfigRejectsFakeTextRenamedToWoff2WithoutPersisting() throws Exception {
        Path fakeFont = Files.createTempFile("fake-code-font", ".woff2");
        Files.write(fakeFont, new byte[] {0x6e, 0x6f, 0x74, 0x20, 0x61, 0x20, 0x66, 0x6f, 0x6e, 0x74});
        fakeFont.toFile().deleteOnExit();
        RecordingSettingsService settingsService = new RecordingSettingsService();
        ProjectConfigHandler handler = new ProjectConfigHandler(contextWith(settingsService));

        invokeToleratingMissingPlatform(() -> handler.handleSetCodeFontConfig(
                customFileJson(fakeFont)));

        assertFalse(
                "A fake .woff2 file without the wOF2 magic must not be persisted",
                settingsService.setCodeFontConfigCalled);
    }

    @Test
    public void handleSetCodeFontConfigAcceptsValidWoff2AndPersists() throws Exception {
        Path woff2Font = Files.createTempFile("valid-code-font", ".woff2");
        try (InputStream inputStream = getClass().getResourceAsStream("/fonts/GeistMono-Variable.woff2")) {
            assertNotNull("Built-in Geist Mono font resource should exist", inputStream);
            Files.write(woff2Font, inputStream.readAllBytes());
        }
        woff2Font.toFile().deleteOnExit();
        RecordingSettingsService settingsService = new RecordingSettingsService();
        ProjectConfigHandler handler = new ProjectConfigHandler(contextWith(settingsService));

        invokeToleratingMissingPlatform(() -> handler.handleSetCodeFontConfig(
                customFileJson(woff2Font)));

        assertTrue("A valid .woff2 font must be persisted", settingsService.setCodeFontConfigCalled);
        assertEquals("customFile", settingsService.persistedMode);
        assertEquals(woff2Font.toString(), settingsService.persistedCustomFontPath);
    }

    private static String customFileJson(Path path) {
        String escapedPath = path.toString().replace("\\", "\\\\");
        return "{\"mode\":\"customFile\",\"customFontPath\":\"" + escapedPath + "\"}";
    }

    /**
     * The rejection branch calls {@code showError()}, which routes through
     * {@code ApplicationManager.getApplication().invokeLater()} — null in this lightweight unit
     * test (no IntelliJ Application booted) — and the resulting failure is then re-raised by
     * IntelliJ's {@code DefaultLogger.error()} as an {@link AssertionError} (its documented
     * test-mode behaviour). Neither is a {@link RuntimeException}, so we tolerate any
     * {@link Throwable}; the security invariant we actually assert is that the invalid request
     * never reached {@code setCodeFontConfig}.
     */
    private void invokeToleratingMissingPlatform(Runnable action) {
        try {
            action.run();
        } catch (Throwable ignored) {
            // Expected without a booted IntelliJ platform — see method javadoc.
        }
    }

    private HandlerContext contextWith(QwenMateSettingsService settingsService) {
        return new HandlerContext(
                null,
                null,
                settingsService,
                new HandlerContext.JsCallback() {
                    @Override
                    public void callJavaScript(String functionName, String... args) {
                    }

                    @Override
                    public String escapeJs(String str) {
                        return str;
                    }
                }
        );
    }

    private static class RecordingSettingsService extends QwenMateSettingsService {
        private boolean setCodeFontConfigCalled = false;
        private String persistedMode;
        private String persistedCustomFontPath;

        @Override
        public void setCodeFontConfig(String mode, String customFontPath) {
            setCodeFontConfigCalled = true;
            persistedMode = mode;
            persistedCustomFontPath = customFontPath;
        }

        @Override
        public JsonObject getCodeFontConfig() {
            JsonObject config = new JsonObject();
            config.addProperty("mode", "modernPreset");
            return config;
        }
    }
}
