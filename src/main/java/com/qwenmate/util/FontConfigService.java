package com.qwenmate.util;

import com.qwenmate.settings.QwenMateSettingsService;
import com.intellij.ide.ui.UISettings;
import com.intellij.openapi.editor.colors.EditorColorsManager;
import com.intellij.openapi.editor.colors.EditorColorsScheme;
import com.intellij.openapi.editor.colors.FontPreferences;
import com.intellij.openapi.diagnostic.Logger;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import java.awt.Font;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import javax.swing.UIManager;
import java.util.List;

/**
 * Font configuration service.
 * Retrieves the editor font configuration from IDEA and provides it to the Webview.
 */
public class FontConfigService {

    private static final Logger LOG = Logger.getInstance(FontConfigService.class);
    public static final String UI_FONT_MODE_MODERN_PRESET = "modernPreset";
    public static final String UI_FONT_MODE_FOLLOW_EDITOR = "followEditor";
    public static final String UI_FONT_MODE_CUSTOM_FILE = "customFile";
    public static final String UI_FONT_WARNING_CUSTOM_UNAVAILABLE = "fontUnavailable";

    private static final String UI_FONT_CUSTOM_FAMILY = "QwenMate UI Custom";
    private static final String CODE_FONT_CUSTOM_FAMILY = "QwenMate Code Custom";
    private static final String MODERN_UI_FONT_FAMILY = "QwenMate Geist Sans";
    private static final String MODERN_UI_FONT_DISPLAY_NAME = "Geist Sans";
    private static final String MODERN_CODE_FONT_FAMILY = "QwenMate Geist Mono";
    private static final String MODERN_CODE_FONT_DISPLAY_NAME = "Geist Mono";
    private static final String BUILTIN_GEIST_SANS_CLASSPATH = "/fonts/Geist-Variable.woff2";
    private static final String BUILTIN_GEIST_MONO_CLASSPATH = "/fonts/GeistMono-Variable.woff2";
    /** Largest custom font file served inline as a Base64 data URI. */
    public static final long MAX_CUSTOM_FONT_FILE_BYTES = 15L * 1024 * 1024;

    /**
     * Get the IDEA editor font configuration.
     *
     * @return a JsonObject containing the font configuration
     */
    public static JsonObject getEditorFontConfig() {
        JsonObject config = new JsonObject();

        try {
            EditorColorsScheme scheme = EditorColorsManager.getInstance().getGlobalScheme();

            if (scheme != null) {
                // Get font preferences, including the primary font and fallback fonts
                FontPreferences fontPreferences = scheme.getFontPreferences();

                // Primary font name
                String fontName = scheme.getEditorFontName();
                int rawFontSize = scheme.getEditorFontSize();
                int fontSize = toLogicalFontSize(rawFontSize);
                float lineSpacing = scheme.getLineSpacing();

                config.addProperty("fontFamily", fontName);
                config.addProperty("fontSize", fontSize);
                config.addProperty("lineSpacing", lineSpacing);

                // Get the fallback font list
                List<String> effectiveFontFamilies = fontPreferences.getEffectiveFontFamilies();
                JsonArray fallbackFonts = new JsonArray();

                // Skip the first entry (primary font), add the remaining fallback fonts
                for (int i = 1; i < effectiveFontFamilies.size(); i++) {
                    fallbackFonts.add(effectiveFontFamilies.get(i));
                }
                config.add("fallbackFonts", fallbackFonts);

                LOG.info("[FontConfig] Retrieved IDEA font config: fontFamily=" + fontName
                        + ", fontSize=" + fontSize
                        + (fontSize != rawFontSize ? " (raw=" + rawFontSize + ")" : "")
                        + ", lineSpacing=" + lineSpacing
                        + ", fallbackFonts=" + fallbackFonts);
            } else {
                // Use default values
                config.addProperty("fontFamily", "JetBrains Mono");
                config.addProperty("fontSize", 14);
                config.addProperty("lineSpacing", 1.2f);
                config.add("fallbackFonts", new JsonArray());
                LOG.warn("[FontConfig] Could not get EditorColorsScheme, using defaults");
            }
        } catch (Exception e) {
            // Fall back to default values on exception
            config.addProperty("fontFamily", "JetBrains Mono");
            config.addProperty("fontSize", 14);
            config.addProperty("lineSpacing", 1.2f);
            config.add("fallbackFonts", new JsonArray());
            LOG.error("[FontConfig] Failed to get font config: " + e.getMessage(), e);
        }

        return config;
    }

    /**
     * Get the IDEA UI font configuration.
     *
     * @return a JsonObject containing the UI font configuration
     */
    public static JsonObject getUiSourceFontConfig() {
        JsonObject config = new JsonObject();

        try {
            // Read the UI font statically (no Swing component construction) so this stays
            // safe to call off the EDT. UIManager.getFont returning null is virtually
            // impossible in a running IDE; the ternaries below fall back to a sane default
            // if it ever does.
            Font uiFont = UIManager.getFont("Label.font");

            String fontName = uiFont != null ? uiFont.getFamily() : "Dialog";
            int fontSize = uiFont != null ? toLogicalFontSize(uiFont.getSize()) : 13;

            config.addProperty("fontFamily", fontName);
            config.addProperty("fontSize", fontSize);
            config.addProperty("lineSpacing", 1.0f);
            config.add("fallbackFonts", new JsonArray());

            LOG.info("[FontConfig] Retrieved IDEA UI font config: fontFamily=" + fontName
                    + ", fontSize=" + fontSize);
        } catch (Exception e) {
            config.addProperty("fontFamily", "Inter");
            config.addProperty("fontSize", 13);
            config.addProperty("lineSpacing", 1.0f);
            config.add("fallbackFonts", new JsonArray());
            LOG.warn("[FontConfig] Failed to get UI font config, using defaults: " + e.getMessage());
        }

        return config;
    }

    /**
     * Resolve the effective UI font config using persisted user preference and current editor typography.
     *
     * @param persistedConfig persisted UI font configuration
     * @param uiFontConfig raw IDEA UI typography
     * @return effective UI font payload for frontend application
     */
    public static JsonObject resolveUiFontConfig(JsonObject persistedConfig, JsonObject uiFontConfig) {
        return resolveFontConfig(
                persistedConfig,
                uiFontConfig,
                UI_FONT_CUSTOM_FAMILY,
                "IDEA UI font",
                MODERN_UI_FONT_FAMILY,
                MODERN_UI_FONT_DISPLAY_NAME,
                BUILTIN_GEIST_SANS_CLASSPATH
        );
    }

    /**
     * Resolve the effective code font config using persisted user preference and current editor typography.
     *
     * @param persistedConfig persisted code font configuration
     * @param editorFontConfig raw IDEA editor typography
     * @return effective code font payload for frontend application
     */
    public static JsonObject resolveCodeFontConfig(JsonObject persistedConfig, JsonObject editorFontConfig) {
        return resolveFontConfig(
                persistedConfig,
                editorFontConfig,
                CODE_FONT_CUSTOM_FAMILY,
                "editor font",
                MODERN_CODE_FONT_FAMILY,
                MODERN_CODE_FONT_DISPLAY_NAME,
                BUILTIN_GEIST_MONO_CLASSPATH
        );
    }

    /**
     * Resolve the effective UI font config using persisted settings and live editor typography.
     *
     * @param settingsService settings facade
     * @return effective UI font payload
     */
    public static JsonObject getResolvedUiFontConfig(QwenMateSettingsService settingsService) {
        try {
            JsonObject persistedConfig = settingsService.getUiFontConfig();
            return resolveUiFontConfig(persistedConfig, getUiSourceFontConfig());
        } catch (Exception e) {
            LOG.error("[FontConfig] Failed to resolve UI font config: " + e.getMessage(), e);
            return resolveUiFontConfig(null, getUiSourceFontConfig());
        }
    }

    /**
     * Resolve the effective code font config and serialize it for the frontend.
     *
     * @param settingsService settings facade
     * @return effective code font payload
     */
    public static JsonObject getResolvedCodeFontConfig(QwenMateSettingsService settingsService) {
        try {
            JsonObject persistedConfig = settingsService.getCodeFontConfig();
            return resolveCodeFontConfig(persistedConfig, getEditorFontConfig());
        } catch (Exception e) {
            LOG.error("[FontConfig] Failed to resolve code font config: " + e.getMessage(), e);
            return resolveCodeFontConfig(null, getEditorFontConfig());
        }
    }

    /**
     * Resolve the effective UI font config and serialize it for JavaScript injection.
     *
     * @param settingsService settings facade
     * @return serialized effective UI font payload
     */
    public static String getResolvedUiFontConfigJson(QwenMateSettingsService settingsService) {
        return getResolvedUiFontConfig(settingsService).toString();
    }

    /**
     * Resolve the effective code font config and serialize it for JavaScript injection.
     *
     * @param settingsService settings facade
     * @return serialized effective code font payload
     */
    public static String getResolvedCodeFontConfigJson(QwenMateSettingsService settingsService) {
        return getResolvedCodeFontConfig(settingsService).toString();
    }

    /**
     * Validate a custom UI font file path.
     *
     * @param path custom font path
     * @return validation result
     */
    public static ValidationResult validateCustomUiFontFile(String path) {
        if (path == null || path.trim().isEmpty()) {
            return new ValidationResult(false, "Font path is empty", null);
        }

        String normalizedPath = path.trim();
        String lowerPath = normalizedPath.toLowerCase();
        if (!lowerPath.endsWith(".ttf") && !lowerPath.endsWith(".otf") && !lowerPath.endsWith(".woff2")) {
            return new ValidationResult(false, "Only TTF, OTF and WOFF2 font files are supported", null);
        }

        File file = new File(normalizedPath);
        if (!file.exists() || !file.isFile()) {
            return new ValidationResult(false, "Font file does not exist", null);
        }

        // Resolve symlinks and relative segments to prevent path traversal
        String canonicalPath;
        try {
            canonicalPath = file.getCanonicalPath();
        } catch (Exception e) {
            return new ValidationResult(false, "Cannot resolve font file path", null);
        }
        String canonicalLower = canonicalPath.toLowerCase();
        if (!canonicalLower.endsWith(".ttf") && !canonicalLower.endsWith(".otf")
                && !canonicalLower.endsWith(".woff2")) {
            return new ValidationResult(false, "Only TTF, OTF and WOFF2 font files are supported", null);
        }

        File canonicalFile = new File(canonicalPath);
        if (!canonicalFile.canRead()) {
            return new ValidationResult(false, "Font file is not readable", null);
        }
        if (canonicalFile.length() <= 0) {
            return new ValidationResult(false, "Font file is empty", null);
        }
        if (canonicalFile.length() > MAX_CUSTOM_FONT_FILE_BYTES) {
            return new ValidationResult(false, "Font file exceeds the 15 MB inline limit", null);
        }
        if (!looksLikeFontFile(canonicalFile)) {
            return new ValidationResult(false, "File does not appear to be a valid font file", null);
        }

        return new ValidationResult(true, null, null);
    }

    /**
     * Lightweight magic-number sniff for common font formats.
     * Avoids the cost of {@code Font.createFont} full parsing while still rejecting
     * obviously bogus files (random binaries, text files renamed to .ttf, etc.).
     */
    private static boolean looksLikeFontFile(File file) {
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] header = new byte[4];
            if (fis.read(header) < 4) {
                return false;
            }
            int magic = ((header[0] & 0xFF) << 24)
                      | ((header[1] & 0xFF) << 16)
                      | ((header[2] & 0xFF) << 8)
                      | (header[3] & 0xFF);
            return magic == 0x00010000  // TTF (TrueType)
                || magic == 0x4F54544F  // 'OTTO' (OpenType with CFF)
                || magic == 0x774F4646  // 'wOFF' (WOFF)
                || magic == 0x774F4632  // 'wOF2' (WOFF2)
                || magic == 0x74746366  // 'ttcf' (TrueType Collection)
                || magic == 0x74727565; // 'true' (legacy Apple TrueType)
        } catch (IOException e) {
            return false;
        }
    }

    /**
     * Get the font configuration as a JSON string.
     *
     * @return the JSON string
     */
    public static String getEditorFontConfigJson() {
        return getEditorFontConfig().toString();
    }

    /**
     * Get the editor font name.
     *
     * @return the font name
     */
    public static String getEditorFontName() {
        try {
            EditorColorsScheme scheme = EditorColorsManager.getInstance().getGlobalScheme();
            if (scheme != null) {
                return scheme.getEditorFontName();
            }
        } catch (Exception e) {
            LOG.error("[FontConfig] Failed to get font name: " + e.getMessage());
        }
        return "JetBrains Mono";
    }

    /**
     * Get the editor font size.
     *
     * @return the font size
     */
    public static int getEditorFontSize() {
        try {
            EditorColorsScheme scheme = EditorColorsManager.getInstance().getGlobalScheme();
            if (scheme != null) {
                return scheme.getEditorFontSize();
            }
        } catch (Exception e) {
            LOG.error("[FontConfig] Failed to get font size: " + e.getMessage());
        }
        return 14;
    }

    /**
     * Get the editor line spacing.
     *
     * @return the line spacing
     */
    public static float getEditorLineSpacing() {
        try {
            EditorColorsScheme scheme = EditorColorsManager.getInstance().getGlobalScheme();
            if (scheme != null) {
                return scheme.getLineSpacing();
            }
        } catch (Exception e) {
            LOG.error("[FontConfig] Failed to get line spacing: " + e.getMessage());
        }
        return 1.2f;
    }

    /**
     * Convert an IDE-reported font size to logical (CSS) pixels.
     * In the IDE-managed HiDPI mode (e.g. Linux with JRE HiDPI scaling disabled) font
     * sizes are expressed in dpi-dependent points and Swing renders them unscaled, while
     * the Webview works in CSS pixels that JCEF multiplies by devicePixelRatio; injecting
     * the raw value therefore double-scales the text. Dividing by the default font scale
     * restores the logical size; the scale is 1.0 (no-op) in the JRE-managed mode.
     *
     * @param rawFontSize size as reported by the IDE
     * @return size in logical (CSS) pixels
     */
    private static int toLogicalFontSize(int rawFontSize) {
        float defFontScale = UISettings.getDefFontScale();
        if (defFontScale > 0.0f && defFontScale != 1.0f) {
            return Math.round(rawFontSize / defFontScale);
        }
        return rawFontSize;
    }

    private static JsonObject resolveFontConfig(
            JsonObject persistedConfig,
            JsonObject sourceFontConfig,
            String customFamily,
            String unavailableSourceLabel,
            String modernPresetFamily,
            String modernPresetDisplayName,
            String modernPresetClasspath
    ) {
        // Defensive only: both callers (resolveUiFontConfig / resolveCodeFontConfig) always pass a
        // non-null source, so this editor-font fallback is never hit in practice. It is kept as a
        // last-resort default rather than the UI source to avoid an NPE if a future caller passes null.
        JsonObject normalizedSourceConfig = sourceFontConfig != null ? sourceFontConfig.deepCopy() : getEditorFontConfig();
        JsonObject normalizedPersistedConfig = normalizePersistedFontConfig(persistedConfig);

        String requestedMode = normalizedPersistedConfig.get("mode").getAsString();
        String sourceFontFamily = normalizedSourceConfig.get("fontFamily").getAsString();

        JsonObject resolvedConfig = new JsonObject();
        resolvedConfig.addProperty("mode", requestedMode);
        if (normalizedPersistedConfig.has("customFontPath")) {
            resolvedConfig.addProperty("customFontPath", normalizedPersistedConfig.get("customFontPath").getAsString());
        }
        resolvedConfig.addProperty("fontSize", normalizedSourceConfig.get("fontSize").getAsInt());
        resolvedConfig.addProperty("lineSpacing", normalizedSourceConfig.get("lineSpacing").getAsFloat());
        resolvedConfig.add("fallbackFonts", normalizedSourceConfig.getAsJsonArray("fallbackFonts"));

        String effectiveMode = UI_FONT_MODE_FOLLOW_EDITOR;
        String resolvedFontFamily = sourceFontFamily;
        String resolvedDisplayName = sourceFontFamily;
        String fontUrl = null;
        String fontFormat = null;
        String warning = null;
        String warningCode = null;

        if (UI_FONT_MODE_CUSTOM_FILE.equals(requestedMode)) {
            String customFontPath = normalizedPersistedConfig.has("customFontPath")
                    ? normalizedPersistedConfig.get("customFontPath").getAsString()
                    : null;
            ValidationResult validation = validateCustomUiFontFile(customFontPath);
            if (validation.valid()) {
                try {
                    String customMimeType = mimeTypeForFontPath(customFontPath);
                    fontUrl = UiFontResourceService.fontFileDataUri(new File(customFontPath));
                    if (fontUrl == null) {
                        throw new IOException("Custom font data URI could not be built");
                    }
                    resolvedFontFamily = customFamily;
                    resolvedDisplayName = validation.familyName() != null
                            ? validation.familyName()
                            : extractFileName(customFontPath);
                    fontFormat = fontFormatForMimeType(customMimeType);
                    effectiveMode = UI_FONT_MODE_CUSTOM_FILE;
                } catch (Exception e) {
                    warning = "Font unavailable, currently using " + unavailableSourceLabel;
                    warningCode = UI_FONT_WARNING_CUSTOM_UNAVAILABLE;
                    LOG.warn("[FontConfig] Failed to read custom font " + customFontPath + ": " + e.getMessage(), e);
                }
            } else {
                warning = "Font unavailable, currently using " + unavailableSourceLabel;
                warningCode = UI_FONT_WARNING_CUSTOM_UNAVAILABLE;
            }
        } else if (UI_FONT_MODE_MODERN_PRESET.equals(requestedMode)) {
            // Inline data-URI delivery: remote-mode JCEF drops custom-scheme font requests
            // registered via JBCefClient.addRequestHandler(..., cefBrowser), so the built-in
            // Geist fonts are embedded directly as Base64 data URIs (cached once per process).
            String presetDataUri = UiFontResourceService.builtinFontDataUri(
                    modernPresetClasspath, "font/woff2");
            if (presetDataUri != null) {
                resolvedFontFamily = modernPresetFamily;
                resolvedDisplayName = modernPresetDisplayName;
                fontUrl = presetDataUri;
                fontFormat = "woff2";
                effectiveMode = UI_FONT_MODE_MODERN_PRESET;
            }
        }

        resolvedConfig.addProperty("effectiveMode", effectiveMode);
        resolvedConfig.addProperty("fontFamily", resolvedFontFamily);
        resolvedConfig.addProperty("displayName", resolvedDisplayName);
        if (fontUrl != null) {
            resolvedConfig.addProperty("fontUrl", fontUrl);
            resolvedConfig.addProperty("fontFormat", fontFormat);
        }
        if (warning != null) {
            resolvedConfig.addProperty("warning", warning);
        }
        if (warningCode != null) {
            resolvedConfig.addProperty("warningCode", warningCode);
        }

        return resolvedConfig;
    }

    private static JsonObject normalizePersistedFontConfig(JsonObject persistedConfig) {
        JsonObject normalized = new JsonObject();
        String mode = persistedConfig != null
                && persistedConfig.has("mode")
                && !persistedConfig.get("mode").isJsonNull()
                ? persistedConfig.get("mode").getAsString()
                : UI_FONT_MODE_MODERN_PRESET;
        if (!UI_FONT_MODE_MODERN_PRESET.equals(mode)
                && !UI_FONT_MODE_FOLLOW_EDITOR.equals(mode)
                && !UI_FONT_MODE_CUSTOM_FILE.equals(mode)) {
            mode = UI_FONT_MODE_FOLLOW_EDITOR;
        }

        normalized.addProperty("mode", mode);
        if (UI_FONT_MODE_CUSTOM_FILE.equals(mode)
                && persistedConfig != null
                && persistedConfig.has("customFontPath")
                && !persistedConfig.get("customFontPath").isJsonNull()
                && !persistedConfig.get("customFontPath").getAsString().trim().isEmpty()) {
            normalized.addProperty("customFontPath", persistedConfig.get("customFontPath").getAsString().trim());
        }
        return normalized;
    }

    private static String extractFileName(String path) {
        return new File(path).getName();
    }

    private static String mimeTypeForFontPath(String path) {
        String lower = path != null ? path.trim().toLowerCase(java.util.Locale.ROOT) : "";
        if (lower.endsWith(".woff2")) {
            return "font/woff2";
        }
        if (lower.endsWith(".otf")) {
            return "font/opentype";
        }
        return "font/truetype";
    }

    private static String fontFormatForMimeType(String mimeType) {
        if ("font/woff2".equals(mimeType)) {
            return "woff2";
        }
        if ("font/opentype".equals(mimeType)) {
            return "opentype";
        }
        return "truetype";
    }

    public record ValidationResult(boolean valid, String errorMessage, String familyName) {}
}
