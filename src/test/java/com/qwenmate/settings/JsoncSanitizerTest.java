package com.qwenmate.settings;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class JsoncSanitizerTest {

    @Test
    public void stripsBomCommentsAndTrailingCommasWithoutTouchingStrings() {
        String raw = "\uFEFF{\n"
                + "  // docs: https://example.com/a//b\n"
                + "  \"url\": \"https://api.example.com/v1?next=//keep\",\n"
                + "  /* block comment with \"quotes\" and https://example.com */\n"
                + "  \"escaped\": \"say \\\"hello // not a comment\\\"\",\n"
                + "  \"items\": [1, 2,],\n"
                + "}\n";

        String sanitized = JsoncSanitizer.sanitize(raw);
        assertFalse(sanitized.startsWith("\uFEFF"));
        JsonObject parsed = JsonParser.parseString(sanitized).getAsJsonObject();
        assertEquals("https://api.example.com/v1?next=//keep", parsed.get("url").getAsString());
        assertEquals("say \"hello // not a comment\"", parsed.get("escaped").getAsString());
        assertEquals(2, parsed.getAsJsonArray("items").size());
        assertTrue(!sanitized.contains("docs:"));
        assertTrue(!sanitized.contains("block comment"));
    }

    @Test
    public void handlesEmptyAndNullInputs() {
        assertEquals("", JsoncSanitizer.sanitize(null));
        assertEquals("", JsoncSanitizer.sanitize(""));
        assertEquals("{}", JsoncSanitizer.sanitize("{}"));
    }
}
