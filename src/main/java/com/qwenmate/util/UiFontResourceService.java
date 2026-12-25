package com.qwenmate.util;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/**
 * Registers custom UI font files behind opaque JCEF-served URLs.
 */
public final class UiFontResourceService {

    public static final String FONT_RESOURCE_ORIGIN = "https://qwen-mate-font.local";
    public static final String BUILTIN_FONT_VERSION = "1.10.0";
    public static final String BUILTIN_GEIST_SANS_URL =
            FONT_RESOURCE_ORIGIN + "/builtin/Geist-Variable.woff2?v=" + BUILTIN_FONT_VERSION;
    public static final String BUILTIN_GEIST_MONO_URL =
            FONT_RESOURCE_ORIGIN + "/builtin/GeistMono-Variable.woff2?v=" + BUILTIN_FONT_VERSION;

    private static final String FONT_RESOURCE_HOST = "qwen-mate-font.local";
    private static final String BUILTIN_FONT_PATH_PREFIX = "/builtin/";
    private static final ConcurrentMap<String, FontResource> FONT_RESOURCES = new ConcurrentHashMap<>();

    /**
     * Inline data-URI cache for built-in and custom fonts. Encoding a font to Base64 is
     * done once per process (keyed by classpath resource or canonical path + mtime + size)
     * and the resulting {@code data:font/...;base64,...} string is served directly as
     * {@code fontUrl}. This decouples remote-mode JCEF (where request handlers attached
     * through {@code JBCefClient.addRequestHandler(..., cefBrowser)} are silently dropped
     * by the RPC proxy key mismatch) from the font delivery path.
     */
    private static final ConcurrentMap<String, String> DATA_URI_CACHE = new ConcurrentHashMap<>();
    private static final int DATA_URI_CACHE_MAX_ENTRIES = 64;

    static {
        registerBuiltinFont("Geist-Variable.woff2", "/fonts/Geist-Variable.woff2", 69764L);
        registerBuiltinFont("GeistMono-Variable.woff2", "/fonts/GeistMono-Variable.woff2", 71196L);
    }

    private UiFontResourceService() {
    }

    public static FontResource registerFontFile(File fontFile) throws IOException {
        File canonicalFile = fontFile.getCanonicalFile();
        long length = canonicalFile.length();
        long lastModified = canonicalFile.lastModified();
        String canonicalPath = canonicalFile.getPath();
        String extension = extensionForPath(canonicalPath);
        String token = tokenFor(canonicalPath, lastModified, length);
        String version = lastModified + "-" + length;
        String url = FONT_RESOURCE_ORIGIN + "/" + token + extension + "?v=" + version;
        FontResource resource = new FontResource(
                canonicalFile.toPath(),
                length,
                lastModified,
                mimeTypeForExtension(extension),
                fontFormatForExtension(extension),
                url,
                null
        );
        FONT_RESOURCES.put(token, resource);
        return resource;
    }

    /**
     * Register a font bundled in the plugin JAR behind a stable built-in URL.
     *
     * @param token           file name served under {@code /builtin/}
     * @param classpathPath   absolute classpath resource path (e.g. {@code /fonts/Geist-Variable.woff2})
     * @param byteLength      exact resource byte length advertised to JCEF
     * @return the registered built-in resource
     */
    public static FontResource registerBuiltinFont(String token, String classpathPath, long byteLength) {
        String fileName = token != null ? token.trim() : "";
        String extension = extensionForPath(fileName);
        String url = FONT_RESOURCE_ORIGIN + BUILTIN_FONT_PATH_PREFIX + fileName
                + "?v=" + BUILTIN_FONT_VERSION;
        FontResource resource = new FontResource(
                null,
                byteLength,
                0L,
                mimeTypeForExtension(extension),
                fontFormatForExtension(extension),
                url,
                classpathPath
        );
        FONT_RESOURCES.put(BUILTIN_FONT_PATH_PREFIX + fileName, resource);
        return resource;
    }

    /**
     * Build an inline {@code data:<mime>;base64,...} URI for a classpath-bundled font,
     * caching the encoded string for the lifetime of the process.
     *
     * @param classpathPath absolute classpath resource path (e.g. {@code /fonts/Geist-Variable.woff2})
     * @param mimeType      font MIME type (e.g. {@code font/woff2})
     * @return the data URI, or {@code null} when the resource is missing or unreadable
     */
    public static String builtinFontDataUri(String classpathPath, String mimeType) {
        if (classpathPath == null || classpathPath.isBlank()) {
            return null;
        }
        String key = "classpath:" + classpathPath;
        String cached = DATA_URI_CACHE.get(key);
        if (cached != null) {
            return cached.isEmpty() ? null : cached;
        }
        try (InputStream stream = UiFontResourceService.class.getResourceAsStream(classpathPath)) {
            if (stream == null) {
                DATA_URI_CACHE.put(key, "");
                return null;
            }
            String dataUri = toDataUri(stream.readAllBytes(), mimeType);
            DATA_URI_CACHE.put(key, dataUri);
            return dataUri;
        } catch (IOException e) {
            DATA_URI_CACHE.put(key, "");
            return null;
        }
    }

    /**
     * Build an inline {@code data:<mime>;base64,...} URI for a validated custom font file
     * ({@code <= 15 MB}). The encoded string is cached per canonical path + mtime + size.
     *
     * @param fontFile custom font file (.woff2 / .ttf / .otf)
     * @return the data URI, or {@code null} when the file cannot be read
     * @throws IOException when the file cannot be read
     */
    public static String fontFileDataUri(File fontFile) throws IOException {
        if (fontFile == null) {
            return null;
        }
        File canonicalFile = fontFile.getCanonicalFile();
        String extension = extensionForPath(canonicalFile.getPath());
        String mimeType = mimeTypeForExtension(extension);
        String key = "file:" + canonicalFile.getPath() + "|" + canonicalFile.lastModified() + "|"
                + canonicalFile.length();
        String cached = DATA_URI_CACHE.get(key);
        if (cached != null) {
            return cached;
        }
        byte[] bytes = Files.readAllBytes(canonicalFile.toPath());
        String dataUri = toDataUri(bytes, mimeType);
        if (DATA_URI_CACHE.size() >= DATA_URI_CACHE_MAX_ENTRIES) {
            DATA_URI_CACHE.clear();
        }
        DATA_URI_CACHE.put(key, dataUri);
        return dataUri;
    }

    /** Encode raw font bytes as a CSS-consumable {@code data:<mime>;base64,...} URI. */
    public static String toDataUri(byte[] fontBytes, String mimeType) {
        String effectiveMime = mimeType != null && !mimeType.isBlank() ? mimeType : "font/woff2";
        return "data:" + effectiveMime + ";base64," + Base64.getEncoder().encodeToString(fontBytes);
    }

    /** Clears the process-level inline data-URI cache (test seam). */
    static void clearDataUriCacheForTests() {
        DATA_URI_CACHE.clear();
    }

    public static boolean isUiFontUrl(String url) {
        URI uri = parseUri(url);
        return uri != null
                && "https".equalsIgnoreCase(uri.getScheme())
                && FONT_RESOURCE_HOST.equalsIgnoreCase(uri.getHost());
    }

    public static FontResource resolveFontUrl(String url) {
        if (!isUiFontUrl(url)) {
            return null;
        }

        URI uri = parseUri(url);
        if (uri == null) {
            return null;
        }

        String path = uri.getPath();
        if (path == null || path.length() <= 1) {
            return null;
        }

        if (path.startsWith(BUILTIN_FONT_PATH_PREFIX)) {
            FontResource builtin = FONT_RESOURCES.get(path);
            if (builtin == null || !builtin.isCurrent()) {
                return null;
            }
            return builtin;
        }

        String fileName = path.substring(path.lastIndexOf('/') + 1);
        int extensionStart = fileName.indexOf('.');
        String token = extensionStart > 0 ? fileName.substring(0, extensionStart) : fileName;
        FontResource resource = FONT_RESOURCES.get(token);
        if (resource == null || !resource.isCurrent()) {
            FONT_RESOURCES.remove(token);
            return null;
        }

        return resource;
    }

    private static URI parseUri(String url) {
        if (url == null || url.isEmpty()) {
            return null;
        }

        try {
            return URI.create(url);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static String tokenFor(String canonicalPath, long lastModified, long length) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            String source = canonicalPath + '\n' + lastModified + '\n' + length;
            byte[] hash = digest.digest(source.getBytes(StandardCharsets.UTF_8));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(hash).substring(0, 32);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 digest is unavailable", e);
        }
    }

    private static String extensionForPath(String path) {
        String lowerPath = path.toLowerCase(Locale.ROOT);
        if (lowerPath.endsWith(".woff2")) {
            return ".woff2";
        }
        return lowerPath.endsWith(".otf") ? ".otf" : ".ttf";
    }

    private static String mimeTypeForExtension(String extension) {
        if (".otf".equals(extension)) {
            return "font/opentype";
        }
        if (".woff2".equals(extension)) {
            return "font/woff2";
        }
        return "font/truetype";
    }

    private static String fontFormatForExtension(String extension) {
        if (".otf".equals(extension)) {
            return "opentype";
        }
        if (".woff2".equals(extension)) {
            return "woff2";
        }
        return "truetype";
    }

    public record FontResource(
            Path path,
            long length,
            long lastModified,
            String mimeType,
            String fontFormat,
            String url,
            String classpathResource
    ) {
        boolean isCurrent() {
            if (classpathResource != null) {
                return true;
            }
            if (path == null) {
                return false;
            }
            File file = path.toFile();
            // Tolerate up to 2s of mtime drift to absorb cross-FS precision differences
            // (e.g., FAT/exFAT 2s granularity, network filesystem rounding).
            return file.isFile()
                    && file.canRead()
                    && file.length() == length
                    && Math.abs(file.lastModified() - lastModified) < 2000L;
        }

        public InputStream openStream() throws IOException {
            if (classpathResource != null) {
                InputStream stream = UiFontResourceService.class.getResourceAsStream(classpathResource);
                if (stream == null) {
                    throw new IOException("Built-in font resource not found: " + classpathResource);
                }
                return stream;
            }
            if (path == null) {
                throw new IOException("Font resource file is unavailable");
            }
            return Files.newInputStream(path);
        }
    }
}
