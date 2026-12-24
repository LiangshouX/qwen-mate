package com.qwenmate.util;

import org.junit.Test;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

public class UiFontResourceServiceTest {

    @Test
    public void shouldResolveOnlyRegisteredFontResourceUrls() throws Exception {
        Path fontFile = Files.createTempFile("registered-ui-font", ".otf");
        Files.write(fontFile, new byte[] {1, 2, 3});
        fontFile.toFile().deleteOnExit();

        UiFontResourceService.FontResource resource =
            UiFontResourceService.registerFontFile(fontFile.toFile());

        UiFontResourceService.FontResource resolved =
            UiFontResourceService.resolveFontUrl(resource.url());

        assertEquals(fontFile.toFile().getCanonicalFile().toPath(), resolved.path());
        assertEquals("font/opentype", resolved.mimeType());
        assertEquals("opentype", resolved.fontFormat());
        assertNull(UiFontResourceService.resolveFontUrl(null));
        assertNull(UiFontResourceService.resolveFontUrl("https://example.com/font.otf"));
    }

    @Test
    public void shouldResolveRegisteredWoff2FontWithWoff2MimeAndFormat() throws Exception {
        Path fontFile = Files.createTempFile("registered-ui-font", ".woff2");
        Files.write(fontFile, "wOF2".getBytes(StandardCharsets.US_ASCII));
        fontFile.toFile().deleteOnExit();

        UiFontResourceService.FontResource resource =
            UiFontResourceService.registerFontFile(fontFile.toFile());
        UiFontResourceService.FontResource resolved =
            UiFontResourceService.resolveFontUrl(resource.url());

        assertNotNull(resolved);
        assertEquals(fontFile.toFile().getCanonicalFile().toPath(), resolved.path());
        assertEquals("font/woff2", resolved.mimeType());
        assertEquals("woff2", resolved.fontFormat());
        try (InputStream stream = resolved.openStream()) {
            assertEquals(4, stream.readAllBytes().length);
        }
    }

    @Test
    public void shouldResolveBuiltinGeistSansAndStreamExactBytes() throws Exception {
        UiFontResourceService.FontResource resource =
            UiFontResourceService.resolveFontUrl(
                "https://qwen-mate-font.local/builtin/Geist-Variable.woff2?v=1.10.0");

        assertNotNull(resource);
        assertEquals("https://qwen-mate-font.local/builtin/Geist-Variable.woff2?v=1.10.0", resource.url());
        assertEquals(69764L, resource.length());
        assertEquals("font/woff2", resource.mimeType());
        assertEquals("woff2", resource.fontFormat());
        try (InputStream stream = resource.openStream()) {
            assertEquals(69764, stream.readAllBytes().length);
        }
    }

    @Test
    public void shouldResolveBuiltinGeistMonoAndStreamExactBytes() throws Exception {
        UiFontResourceService.FontResource resource =
            UiFontResourceService.resolveFontUrl(
                "https://qwen-mate-font.local/builtin/GeistMono-Variable.woff2?v=1.10.0");

        assertNotNull(resource);
        assertEquals("https://qwen-mate-font.local/builtin/GeistMono-Variable.woff2?v=1.10.0", resource.url());
        assertEquals(71196L, resource.length());
        assertEquals("font/woff2", resource.mimeType());
        assertEquals("woff2", resource.fontFormat());
        try (InputStream stream = resource.openStream()) {
            assertEquals(71196, stream.readAllBytes().length);
        }
    }
}
