package com.qwenmate.settings;

import com.qwenmate.util.FontConfigService;
import com.qwenmate.util.PlatformUtils;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.After;
import org.junit.Test;

import java.io.InputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class QwenMateSettingsServiceUiFontConfigTest {
    private String originalHomeDir;

    @After
    public void tearDown() throws Exception {
        if (originalHomeDir != null) {
            setCachedHomeDirectory(originalHomeDir);
            originalHomeDir = null;
        }
    }

    @Test
    public void shouldDefaultUiFontConfigToModernPreset() throws Exception {
        Path tempHome = Files.createTempDirectory("ui-font-default-home");
        useTemporaryHomeDirectory(tempHome);

        QwenMateSettingsService service = new QwenMateSettingsService();
        JsonObject config = invokeGetUiFontConfig(service);

        assertEquals("modernPreset", config.get("mode").getAsString());
        assertFalse(config.has("presetId"));
        assertFalse(config.has("customFontPath"));
    }

    @Test
    public void shouldPersistModernPresetFollowEditorAndCustomUiFontConfig() throws Exception {
        Path tempHome = Files.createTempDirectory("ui-font-roundtrip-home");
        useTemporaryHomeDirectory(tempHome);

        QwenMateSettingsService service = new QwenMateSettingsService();

        invokeSetUiFontConfig(service, "preset", null);
        JsonObject normalizedLegacyPresetConfig = invokeGetUiFontConfig(service);
        assertEquals("followEditor", normalizedLegacyPresetConfig.get("mode").getAsString());
        assertFalse(normalizedLegacyPresetConfig.has("presetId"));
        assertFalse(normalizedLegacyPresetConfig.has("customFontPath"));

        invokeSetUiFontConfig(service, "modernPreset", null);
        JsonObject modernConfig = invokeGetUiFontConfig(service);
        assertEquals("modernPreset", modernConfig.get("mode").getAsString());
        assertFalse(modernConfig.has("customFontPath"));

        invokeSetUiFontConfig(service, "followEditor", null);
        JsonObject followEditorConfig = invokeGetUiFontConfig(service);
        assertEquals("followEditor", followEditorConfig.get("mode").getAsString());
        assertFalse(followEditorConfig.has("customFontPath"));

        invokeSetUiFontConfig(service, "customFile", "/tmp/custom-font.woff2");
        JsonObject customConfig = invokeGetUiFontConfig(service);
        assertEquals("customFile", customConfig.get("mode").getAsString());
        assertEquals("/tmp/custom-font.woff2", customConfig.get("customFontPath").getAsString());
        assertFalse(customConfig.has("presetId"));
    }

    @Test
    public void shouldDefaultCodeFontConfigToModernPreset() throws Exception {
        Path tempHome = Files.createTempDirectory("code-font-default-home");
        useTemporaryHomeDirectory(tempHome);

        QwenMateSettingsService service = new QwenMateSettingsService();
        JsonObject config = invokeGetCodeFontConfig(service);

        assertEquals("modernPreset", config.get("mode").getAsString());
        assertFalse(config.has("presetId"));
        assertFalse(config.has("customFontPath"));
    }

    @Test
    public void shouldPersistModernPresetFollowEditorAndCustomCodeFontConfig() throws Exception {
        Path tempHome = Files.createTempDirectory("code-font-roundtrip-home");
        useTemporaryHomeDirectory(tempHome);

        QwenMateSettingsService service = new QwenMateSettingsService();

        invokeSetCodeFontConfig(service, "preset", null);
        JsonObject normalizedLegacyPresetConfig = invokeGetCodeFontConfig(service);
        assertEquals("followEditor", normalizedLegacyPresetConfig.get("mode").getAsString());
        assertFalse(normalizedLegacyPresetConfig.has("presetId"));
        assertFalse(normalizedLegacyPresetConfig.has("customFontPath"));

        invokeSetCodeFontConfig(service, "modernPreset", null);
        JsonObject modernConfig = invokeGetCodeFontConfig(service);
        assertEquals("modernPreset", modernConfig.get("mode").getAsString());
        assertFalse(modernConfig.has("customFontPath"));

        invokeSetCodeFontConfig(service, "followEditor", null);
        JsonObject followEditorConfig = invokeGetCodeFontConfig(service);
        assertEquals("followEditor", followEditorConfig.get("mode").getAsString());
        assertFalse(followEditorConfig.has("customFontPath"));

        invokeSetCodeFontConfig(service, "customFile", "/tmp/custom-code-font.woff2");
        JsonObject customConfig = invokeGetCodeFontConfig(service);
        assertEquals("customFile", customConfig.get("mode").getAsString());
        assertEquals("/tmp/custom-code-font.woff2", customConfig.get("customFontPath").getAsString());
        assertFalse(customConfig.has("presetId"));
    }

    @Test
    public void shouldMigrateLegacyFollowEditorFontsToModernPresetAndPersistSchemaVersion2() throws Exception {
        Path tempHome = Files.createTempDirectory("ui-typography-migration-legacy-home");
        useTemporaryHomeDirectory(tempHome);
        Path configFile = tempHome.resolve(".qwenmate").resolve("config.json");
        JsonObject legacy = new JsonObject();
        legacy.add("uiFont", fontEntry("followEditor", null));
        legacy.add("codeFont", fontEntry("followEditor", null));
        Files.writeString(configFile, legacy.toString());

        QwenMateSettingsService service = new QwenMateSettingsService();
        JsonObject uiConfig = invokeGetUiFontConfig(service);
        JsonObject codeConfig = invokeGetCodeFontConfig(service);

        assertEquals("modernPreset", uiConfig.get("mode").getAsString());
        assertFalse(uiConfig.has("presetId"));
        assertEquals("modernPreset", codeConfig.get("mode").getAsString());
        assertFalse(codeConfig.has("presetId"));

        JsonObject persisted = JsonParser.parseString(Files.readString(configFile)).getAsJsonObject();
        assertEquals(2, persisted.get("uiTypographySchemaVersion").getAsInt());
        assertEquals("modernPreset", persisted.getAsJsonObject("uiFont").get("mode").getAsString());
        assertEquals("modernPreset", persisted.getAsJsonObject("codeFont").get("mode").getAsString());

        JsonObject resolved = FontConfigService.resolveUiFontConfig(uiConfig, createUiSourceFontConfig());
        assertTrue(resolved.get("fontUrl").getAsString().startsWith("data:font/woff2;base64,d09GMg"));
    }

    @Test
    public void shouldKeepFollowEditorWhenSchemaVersionIsAlready2() throws Exception {
        Path tempHome = Files.createTempDirectory("ui-typography-migration-v2-home");
        useTemporaryHomeDirectory(tempHome);
        Path configFile = tempHome.resolve(".qwenmate").resolve("config.json");
        JsonObject current = new JsonObject();
        current.addProperty("uiTypographySchemaVersion", 2);
        current.add("uiFont", fontEntry("followEditor", null));
        current.add("codeFont", fontEntry("followEditor", null));
        Files.writeString(configFile, current.toString());

        QwenMateSettingsService service = new QwenMateSettingsService();
        JsonObject uiConfig = invokeGetUiFontConfig(service);
        JsonObject codeConfig = invokeGetCodeFontConfig(service);

        assertEquals("followEditor", uiConfig.get("mode").getAsString());
        assertEquals("followEditor", codeConfig.get("mode").getAsString());
        JsonObject persisted = JsonParser.parseString(Files.readString(configFile)).getAsJsonObject();
        assertEquals("followEditor", persisted.getAsJsonObject("uiFont").get("mode").getAsString());
        assertEquals("followEditor", persisted.getAsJsonObject("codeFont").get("mode").getAsString());
        assertEquals(2, persisted.get("uiTypographySchemaVersion").getAsInt());
    }

    @Test
    public void shouldPreserveValidLegacyCustomFileWhileMigratingOtherFontEntry() throws Exception {
        Path tempHome = Files.createTempDirectory("ui-typography-migration-custom-home");
        useTemporaryHomeDirectory(tempHome);
        Path customFont = tempHome.resolve("custom-ui-font.woff2");
        try (InputStream stream = getClass().getResourceAsStream("/fonts/Geist-Variable.woff2")) {
            assertNotNull("Built-in Geist font resource should exist", stream);
            Files.write(customFont, stream.readAllBytes());
        }
        Path configFile = tempHome.resolve(".qwenmate").resolve("config.json");
        JsonObject legacy = new JsonObject();
        legacy.add("uiFont", fontEntry("customFile", customFont.toString()));
        legacy.add("codeFont", fontEntry("followEditor", null));
        Files.writeString(configFile, legacy.toString());

        QwenMateSettingsService service = new QwenMateSettingsService();
        JsonObject uiConfig = invokeGetUiFontConfig(service);
        JsonObject codeConfig = invokeGetCodeFontConfig(service);

        assertEquals("customFile", uiConfig.get("mode").getAsString());
        assertEquals(customFont.toString(), uiConfig.get("customFontPath").getAsString());
        assertEquals("modernPreset", codeConfig.get("mode").getAsString());
        JsonObject persisted = JsonParser.parseString(Files.readString(configFile)).getAsJsonObject();
        assertEquals("customFile", persisted.getAsJsonObject("uiFont").get("mode").getAsString());
        assertEquals("modernPreset", persisted.getAsJsonObject("codeFont").get("mode").getAsString());
        assertEquals(2, persisted.get("uiTypographySchemaVersion").getAsInt());
    }

    @Test
    public void shouldDefaultAutoCollapseProcessEnabledToTrueAndPersistTopLevelToggle() throws Exception {
        Path tempHome = Files.createTempDirectory("auto-collapse-home");
        useTemporaryHomeDirectory(tempHome);

        QwenMateSettingsService service = new QwenMateSettingsService();
        assertTrue(service.getAutoCollapseProcessEnabled());

        service.setAutoCollapseProcessEnabled(false);
        assertFalse(service.getAutoCollapseProcessEnabled());
        JsonObject persisted = JsonParser.parseString(
                Files.readString(Paths.get(service.getConfigPath()))).getAsJsonObject();
        assertFalse(persisted.get("autoCollapseProcessEnabled").getAsBoolean());

        service.setAutoCollapseProcessEnabled(true);
        assertTrue(service.getAutoCollapseProcessEnabled());
        JsonObject persistedAgain = JsonParser.parseString(
                Files.readString(Paths.get(service.getConfigPath()))).getAsJsonObject();
        assertTrue(persistedAgain.get("autoCollapseProcessEnabled").getAsBoolean());
    }

    private static JsonObject fontEntry(String mode, String customFontPath) {
        JsonObject entry = new JsonObject();
        entry.addProperty("mode", mode);
        if (customFontPath != null) {
            entry.addProperty("customFontPath", customFontPath);
        }
        return entry;
    }

    private static JsonObject createUiSourceFontConfig() {
        JsonObject uiConfig = new JsonObject();
        uiConfig.addProperty("fontFamily", "Inter");
        uiConfig.addProperty("fontSize", 13);
        uiConfig.addProperty("lineSpacing", 1.0f);
        uiConfig.add("fallbackFonts", new JsonArray());
        return uiConfig;
    }

    private JsonObject invokeGetUiFontConfig(QwenMateSettingsService service) throws Exception {
        Method method;
        try {
            method = QwenMateSettingsService.class.getMethod("getUiFontConfig");
        } catch (NoSuchMethodException e) {
            fail("QwenMateSettingsService should expose getUiFontConfig()");
            throw e;
        }
        return (JsonObject) method.invoke(service);
    }

    private void invokeSetUiFontConfig(QwenMateSettingsService service, String mode, String customFontPath)
            throws Exception {
        Method method;
        try {
            method = QwenMateSettingsService.class.getMethod(
                    "setUiFontConfig",
                    String.class,
                    String.class
            );
        } catch (NoSuchMethodException e) {
            fail("QwenMateSettingsService should expose setUiFontConfig(mode, customFontPath)");
            throw e;
        }
        method.invoke(service, mode, customFontPath);
    }

    private JsonObject invokeGetCodeFontConfig(QwenMateSettingsService service) throws Exception {
        Method method;
        try {
            method = QwenMateSettingsService.class.getMethod("getCodeFontConfig");
        } catch (NoSuchMethodException e) {
            fail("QwenMateSettingsService should expose getCodeFontConfig()");
            throw e;
        }
        return (JsonObject) method.invoke(service);
    }

    private void invokeSetCodeFontConfig(QwenMateSettingsService service, String mode, String customFontPath)
            throws Exception {
        Method method;
        try {
            method = QwenMateSettingsService.class.getMethod(
                    "setCodeFontConfig",
                    String.class,
                    String.class
            );
        } catch (NoSuchMethodException e) {
            fail("QwenMateSettingsService should expose setCodeFontConfig(mode, customFontPath)");
            throw e;
        }
        method.invoke(service, mode, customFontPath);
    }

    private void useTemporaryHomeDirectory(Path tempHome) throws Exception {
        if (originalHomeDir == null) {
            originalHomeDir = getCachedHomeDirectory();
        }
        setCachedHomeDirectory(tempHome.toString());
        Files.createDirectories(tempHome.resolve(".qwenmate"));
    }

    private String getCachedHomeDirectory() throws Exception {
        Field field = PlatformUtils.class.getDeclaredField("cachedRealHomeDir");
        field.setAccessible(true);
        return (String) field.get(null);
    }

    private void setCachedHomeDirectory(String homeDir) throws Exception {
        Field field = PlatformUtils.class.getDeclaredField("cachedRealHomeDir");
        field.setAccessible(true);
        field.set(null, homeDir);
    }
}
