package com.qwenmate.util;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.nio.file.StandardOpenOption;
import org.junit.Test;

import java.io.InputStream;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class FontConfigServiceUiFontResolutionTest {

    @Test
    public void shouldResolveCodeFollowEditorModeUsingEditorTypography() throws Exception {
        JsonObject persisted = new JsonObject();
        persisted.addProperty("mode", "followEditor");

        JsonObject resolved = invokeResolveCodeFontConfig(persisted, createEditorFontConfig());

        assertEquals("followEditor", resolved.get("mode").getAsString());
        assertEquals("followEditor", resolved.get("effectiveMode").getAsString());
        assertEquals("Monaco", resolved.get("fontFamily").getAsString());
        assertEquals(14, resolved.get("fontSize").getAsInt());
        assertFalse(resolved.has("warning"));
    }

    @Test
    public void shouldResolveUiFollowEditorModeUsingIdeaUiTypography() throws Exception {
        JsonObject persisted = new JsonObject();
        persisted.addProperty("mode", "followEditor");

        JsonObject resolved = invokeResolveUiFontConfig(persisted, createUiFontConfig());

        assertEquals("followEditor", resolved.get("mode").getAsString());
        assertEquals("followEditor", resolved.get("effectiveMode").getAsString());
        assertEquals("Inter", resolved.get("fontFamily").getAsString());
        assertEquals(13, resolved.get("fontSize").getAsInt());
        assertFalse(resolved.has("warning"));
    }

    @Test
    public void shouldFallBackToEditorForLegacyPresetMode() throws Exception {
        JsonObject persisted = new JsonObject();
        persisted.addProperty("mode", "preset");
        persisted.addProperty("presetId", "jetbrains-mono");

        JsonObject resolved = invokeResolveCodeFontConfig(persisted, createEditorFontConfig());

        assertEquals("followEditor", resolved.get("mode").getAsString());
        assertEquals("followEditor", resolved.get("effectiveMode").getAsString());
        assertEquals("Monaco", resolved.get("fontFamily").getAsString());
        assertFalse(resolved.has("presetId"));
        assertFalse(resolved.has("fontBase64"));
        assertFalse(resolved.has("warning"));
    }

    @Test
    public void shouldFallBackToEditorWhenSavedCustomFontIsUnavailable() throws Exception {
        JsonObject persisted = new JsonObject();
        persisted.addProperty("mode", "customFile");
        persisted.addProperty("customFontPath", "/tmp/does-not-exist.ttf");

        JsonObject resolved = invokeResolveCodeFontConfig(persisted, createEditorFontConfig());

        assertEquals("customFile", resolved.get("mode").getAsString());
        assertEquals("followEditor", resolved.get("effectiveMode").getAsString());
        assertEquals("Monaco", resolved.get("fontFamily").getAsString());
        assertEquals("/tmp/does-not-exist.ttf", resolved.get("customFontPath").getAsString());
        assertNotNull(resolved.get("warning"));
        assertEquals("fontUnavailable", resolved.get("warningCode").getAsString());
    }

    @Test
    public void shouldRejectUnsupportedCustomFontExtensions() throws Exception {
        Method method;
        try {
            method = FontConfigService.class.getMethod("validateCustomUiFontFile", String.class);
        } catch (NoSuchMethodException e) {
            fail("FontConfigService should expose validateCustomUiFontFile(path)");
            throw e;
        }

        Object result = method.invoke(null, "/tmp/not-a-font.txt");
        Method validMethod = result.getClass().getMethod("valid");
        Method messageMethod = result.getClass().getMethod("errorMessage");

        assertFalse((Boolean) validMethod.invoke(result));
        assertTrue(((String) messageMethod.invoke(result)).toLowerCase().contains("ttf"));
    }

    @Test
    public void shouldAllowReadableCustomFontFilesLargerThanLegacyFiveMbLimit() throws Exception {
        Path largeFont = createLargeFontLikeFile();

        FontConfigService.ValidationResult result =
            FontConfigService.validateCustomUiFontFile(largeFont.toString());

        assertTrue(result.errorMessage(), result.valid());
    }

    @Test
    public void shouldResolveCustomFontUsingStreamedUrlWithoutEmbeddingBase64() throws Exception {
        Path largeFont = createLargeFontLikeFile();
        JsonObject persisted = new JsonObject();
        persisted.addProperty("mode", "customFile");
        persisted.addProperty("customFontPath", largeFont.toString());

        JsonObject resolved = invokeResolveCodeFontConfig(persisted, createEditorFontConfig());

        assertEquals("customFile", resolved.get("mode").getAsString());
        assertEquals("customFile", resolved.get("effectiveMode").getAsString());
        assertEquals("QwenMate Code Custom", resolved.get("fontFamily").getAsString());
        assertTrue(resolved.get("fontUrl").getAsString().startsWith("https://qwen-mate-font.local/"));
        assertEquals("truetype", resolved.get("fontFormat").getAsString());
        assertFalse(resolved.has("fontBase64"));
        assertFalse(resolved.has("warning"));
    }

    @Test
    public void shouldResolveUiAndCodeFollowEditorFromIndependentSources() throws Exception {
        JsonObject persisted = new JsonObject();
        persisted.addProperty("mode", "followEditor");

        JsonObject resolvedUi = invokeResolveUiFontConfig(persisted, createUiFontConfig());
        JsonObject resolvedCode = invokeResolveCodeFontConfig(persisted, createEditorFontConfig());

        // Core contract of #1240: the very same persisted "followEditor" config must resolve
        // the UI font from the IDEA UI typography and the code font from the editor typography,
        // i.e. the two sources are independent and must not collapse back into one.
        assertEquals("Inter", resolvedUi.get("fontFamily").getAsString());
        assertEquals("Monaco", resolvedCode.get("fontFamily").getAsString());
        assertNotEquals(
                resolvedUi.get("fontFamily").getAsString(),
                resolvedCode.get("fontFamily").getAsString());
    }

    @Test
    public void shouldResolveUiCustomFileUsingUiCustomFamilyName() throws Exception {
        Path customFont = createLargeFontLikeFile();
        JsonObject persisted = new JsonObject();
        persisted.addProperty("mode", "customFile");
        persisted.addProperty("customFontPath", customFont.toString());

        JsonObject resolved = invokeResolveUiFontConfig(persisted, createUiFontConfig());

        // UI custom fonts must use the UI-specific family name so they never collide with the
        // code custom font family ("QwenMate Code Custom").
        assertEquals("customFile", resolved.get("effectiveMode").getAsString());
        assertEquals("QwenMate UI Custom", resolved.get("fontFamily").getAsString());
    }

    @Test
    public void shouldRejectNonExistentCustomFontFile() {
        FontConfigService.ValidationResult result =
                FontConfigService.validateCustomUiFontFile("/tmp/qwen-mate-definitely-missing-font.ttf");

        assertFalse(result.errorMessage(), result.valid());
    }

    @Test
    public void shouldResolveDefaultModernPresetForUiAndCodeFonts() throws Exception {
        JsonObject resolvedUi = invokeResolveUiFontConfig(null, createUiFontConfig());

        assertEquals("modernPreset", resolvedUi.get("mode").getAsString());
        assertEquals("modernPreset", resolvedUi.get("effectiveMode").getAsString());
        assertEquals("QwenMate Geist Sans", resolvedUi.get("fontFamily").getAsString());
        assertEquals("Geist Sans", resolvedUi.get("displayName").getAsString());
        assertEquals(
                "https://qwen-mate-font.local/builtin/Geist-Variable.woff2?v=1.10.0",
                resolvedUi.get("fontUrl").getAsString());
        assertEquals("woff2", resolvedUi.get("fontFormat").getAsString());
        assertEquals(13, resolvedUi.get("fontSize").getAsInt());
        assertFalse(resolvedUi.has("warning"));
        UiFontResourceService.FontResource uiResource =
                UiFontResourceService.resolveFontUrl(resolvedUi.get("fontUrl").getAsString());
        assertNotNull(uiResource);
        try (InputStream stream = uiResource.openStream()) {
            assertEquals(69764, stream.readAllBytes().length);
        }

        JsonObject resolvedCode = invokeResolveCodeFontConfig(new JsonObject(), createEditorFontConfig());

        assertEquals("modernPreset", resolvedCode.get("mode").getAsString());
        assertEquals("modernPreset", resolvedCode.get("effectiveMode").getAsString());
        assertEquals("QwenMate Geist Mono", resolvedCode.get("fontFamily").getAsString());
        assertEquals("Geist Mono", resolvedCode.get("displayName").getAsString());
        assertEquals(
                "https://qwen-mate-font.local/builtin/GeistMono-Variable.woff2?v=1.10.0",
                resolvedCode.get("fontUrl").getAsString());
        assertEquals("woff2", resolvedCode.get("fontFormat").getAsString());
        assertEquals(14, resolvedCode.get("fontSize").getAsInt());
        assertFalse(resolvedCode.has("warning"));
        UiFontResourceService.FontResource codeResource =
                UiFontResourceService.resolveFontUrl(resolvedCode.get("fontUrl").getAsString());
        assertNotNull(codeResource);
        try (InputStream stream = codeResource.openStream()) {
            assertEquals(71196, stream.readAllBytes().length);
        }
    }

    @Test
    public void shouldValidateCustomWoff2MagicAndRejectFakeTextRenamedToWoff2() throws Exception {
        Path woff2Font = createWoff2FontLikeFile();

        FontConfigService.ValidationResult valid =
                FontConfigService.validateCustomUiFontFile(woff2Font.toString());
        assertTrue(valid.errorMessage(), valid.valid());

        JsonObject persisted = new JsonObject();
        persisted.addProperty("mode", "customFile");
        persisted.addProperty("customFontPath", woff2Font.toString());
        JsonObject resolved = invokeResolveCodeFontConfig(persisted, createEditorFontConfig());
        assertEquals("customFile", resolved.get("effectiveMode").getAsString());
        assertEquals("woff2", resolved.get("fontFormat").getAsString());
        assertTrue(resolved.get("fontUrl").getAsString().contains(".woff2?v="));
        assertTrue(resolved.get("fontUrl").getAsString().endsWith("-" + woff2Font.toFile().length()));
        assertFalse(resolved.has("warning"));

        Path fakeFont = Files.createTempFile("fake-woff2-font", ".woff2");
        Files.write(fakeFont, new byte[] {0x6e, 0x6f, 0x74, 0x20, 0x61, 0x20, 0x66, 0x6f, 0x6e, 0x74});
        fakeFont.toFile().deleteOnExit();
        FontConfigService.ValidationResult rejected =
                FontConfigService.validateCustomUiFontFile(fakeFont.toString());
        assertFalse(rejected.valid());
    }

    private JsonObject invokeResolveUiFontConfig(JsonObject persistedConfig, JsonObject uiFontConfig) throws Exception {
        Method method;
        try {
            method = FontConfigService.class.getMethod("resolveUiFontConfig", JsonObject.class, JsonObject.class);
        } catch (NoSuchMethodException e) {
            fail("FontConfigService should expose resolveUiFontConfig(persistedConfig, uiFontConfig)");
            throw e;
        }
        return (JsonObject) method.invoke(null, persistedConfig, uiFontConfig);
    }

    private JsonObject invokeResolveCodeFontConfig(JsonObject persistedConfig, JsonObject editorFontConfig) throws Exception {
        Method method;
        try {
            method = FontConfigService.class.getMethod("resolveCodeFontConfig", JsonObject.class, JsonObject.class);
        } catch (NoSuchMethodException e) {
            fail("FontConfigService should expose resolveCodeFontConfig(persistedConfig, editorFontConfig)");
            throw e;
        }
        return (JsonObject) method.invoke(null, persistedConfig, editorFontConfig);
    }

    private JsonObject createEditorFontConfig() {
        JsonObject editorConfig = new JsonObject();
        editorConfig.addProperty("fontFamily", "Monaco");
        editorConfig.addProperty("fontSize", 14);
        editorConfig.addProperty("lineSpacing", 1.35f);

        JsonArray fallbackFonts = new JsonArray();
        fallbackFonts.add("PingFang SC");
        editorConfig.add("fallbackFonts", fallbackFonts);
        return editorConfig;
    }

    private JsonObject createUiFontConfig() {
        JsonObject uiConfig = new JsonObject();
        uiConfig.addProperty("fontFamily", "Inter");
        uiConfig.addProperty("fontSize", 13);
        uiConfig.addProperty("lineSpacing", 1.0f);
        uiConfig.add("fallbackFonts", new JsonArray());
        return uiConfig;
    }

    private Path createWoff2FontLikeFile() throws Exception {
        Path fontFile = Files.createTempFile("geist-ui-font", ".woff2");
        try (InputStream inputStream = getClass().getResourceAsStream("/fonts/Geist-Variable.woff2")) {
            assertNotNull("Built-in Geist font resource should exist", inputStream);
            Files.write(fontFile, inputStream.readAllBytes());
        }
        fontFile.toFile().deleteOnExit();
        return fontFile;
    }

    private Path createLargeFontLikeFile() throws Exception {
        Path fontFile = Files.createTempFile("large-ui-font", ".ttf");
        try (InputStream inputStream = getClass().getResourceAsStream("/libs/codicon.ttf")) {
            assertNotNull("Test font resource should exist", inputStream);
            Files.write(fontFile, inputStream.readAllBytes());
        }

        byte[] padding = new byte[6 * 1024 * 1024];
        Files.write(fontFile, padding, StandardOpenOption.APPEND);
        fontFile.toFile().deleteOnExit();
        return fontFile;
    }
}
