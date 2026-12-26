package com.qwenmate.settings;

/**
 * Strips JSONC-only constructs so Gson can parse hand-edited Qwen settings.
 *
 * String literals (including escaped quotes and URLs containing {@code //})
 * are preserved verbatim; only the UTF-8 BOM, line comments, block comments
 * and trailing commas in objects/arrays are removed.
 */
public final class JsoncSanitizer {

    private JsoncSanitizer() {
    }

    public static String sanitize(String raw) {
        if (raw == null || raw.isEmpty()) {
            return "";
        }
        int start = raw.charAt(0) == '\uFEFF' ? 1 : 0;
        StringBuilder withoutComments = new StringBuilder(raw.length() - start);
        boolean inString = false;
        boolean escaped = false;
        for (int i = start; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (inString) {
                withoutComments.append(c);
                if (escaped) {
                    escaped = false;
                } else if (c == '\\') {
                    escaped = true;
                } else if (c == '"') {
                    inString = false;
                }
                continue;
            }
            if (c == '"') {
                inString = true;
                withoutComments.append(c);
                continue;
            }
            if (c == '/' && i + 1 < raw.length()) {
                char next = raw.charAt(i + 1);
                if (next == '/') {
                    i += 2;
                    while (i < raw.length() && raw.charAt(i) != '\n' && raw.charAt(i) != '\r') {
                        i++;
                    }
                    if (i < raw.length()) {
                        withoutComments.append(raw.charAt(i));
                    }
                    continue;
                }
                if (next == '*') {
                    i += 2;
                    while (i + 1 < raw.length()
                            && !(raw.charAt(i) == '*' && raw.charAt(i + 1) == '/')) {
                        i++;
                    }
                    if (i + 1 < raw.length()) {
                        i++;
                    }
                    withoutComments.append(' ');
                    continue;
                }
            }
            withoutComments.append(c);
        }
        return stripTrailingCommas(withoutComments.toString());
    }

    private static String stripTrailingCommas(String input) {
        StringBuilder out = new StringBuilder(input.length());
        boolean inString = false;
        boolean escaped = false;
        for (int i = 0; i < input.length(); i++) {
            char c = input.charAt(i);
            if (inString) {
                out.append(c);
                if (escaped) {
                    escaped = false;
                } else if (c == '\\') {
                    escaped = true;
                } else if (c == '"') {
                    inString = false;
                }
                continue;
            }
            if (c == '"') {
                inString = true;
                out.append(c);
                continue;
            }
            if (c == ',') {
                int j = i + 1;
                while (j < input.length() && Character.isWhitespace(input.charAt(j))) {
                    j++;
                }
                if (j < input.length() && (input.charAt(j) == '}' || input.charAt(j) == ']')) {
                    continue;
                }
            }
            out.append(c);
        }
        return out.toString();
    }
}
