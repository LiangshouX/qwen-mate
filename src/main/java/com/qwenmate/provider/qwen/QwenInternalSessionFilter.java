package com.qwenmate.provider.qwen;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Identifies legacy internal one-shot sessions written by {@code askOneShot}
 * (session titles, next-input suggestions, commit messages, prompt enhancement)
 * so they can be hidden from the history list and excluded from usage statistics.
 *
 * <p>The filter is deliberately conservative — every boundary below is required
 * before a session is treated as internal:</p>
 * <ul>
 *   <li>no manual/CLI {@code customTitle};</li>
 *   <li>at most one human user turn and at most two messages in total;</li>
 *   <li>zero tool calls ({@code tool_use}, {@code functionCall},
 *       {@code qwen-code.tool_call});</li>
 *   <li>the unique human prompt (or derived title) matches one of the four exact
 *       {@code askOneShot} wrapper signatures.</li>
 * </ul>
 *
 * <p>Anything ambiguous stays visible: a false negative only leaves one legacy
 * row in place, while a false positive would silently hide a user session.</p>
 */
public final class QwenInternalSessionFilter {

    /** Synthetic entrypoint persisted in the session index for hidden one-shot sessions. */
    public static final String INTERNAL_ONESHOT_ENTRYPOINT = "qwenmate-internal-oneshot";

    private static final String TITLE_PROMPT_PREFIX =
            "Generate a concise title (3-7 words) for this coding session.";
    private static final String TITLE_PROMPT_ALT_PREFIX = "Generate a concise";
    private static final String TITLE_PROMPT_ALT_CONTAINS =
            "Think of it as a git commit subject for the session.";
    private static final String SUGGESTION_PROMPT_PREFIX =
            "[SUGGESTION MODE: Predict what the user will naturally type next.]";
    private static final String COMMIT_PROMPT_SUFFIX =
            "Remember: output only the commit message, wrapped in <commit></commit>, "
                    + "with no explanation. Do not run tools.";
    private static final String OPTIMIZE_PROMPT_SUFFIX =
            "Remember: output only the optimized prompt text with no explanation. Do not run tools.";

    private static final String TOOL_CALL_TELEMETRY_EVENT = "qwen-code.tool_call";
    private static final String USER_PROMPT_CONTEXT_OPEN = "<qwen:user-prompt-submit-context>";
    private static final String USER_PROMPT_CONTEXT_CLOSE = "</qwen:user-prompt-submit-context>";

    private static final int MAX_INTERNAL_MESSAGES = 2;
    private static final int MAX_INTERNAL_HUMAN_TURNS = 1;
    private static final int MAX_TRANSCRIPT_CACHE_ENTRIES = 4096;

    /** {@code absPath + mtimeMs + size} -> internal one-shot verdict. */
    private static final ConcurrentHashMap<String, Boolean> TRANSCRIPT_CACHE = new ConcurrentHashMap<>();

    private QwenInternalSessionFilter() {
    }

    /**
     * Whether {@code text} carries one of the internal one-shot prompt wrappers.
     * The text is trimmed before matching; null and blank strings never match.
     */
    public static boolean isInternalOneShotPrompt(String text) {
        if (text == null) {
            return false;
        }
        String trimmed = text.trim();
        if (trimmed.isEmpty()) {
            return false;
        }
        if (trimmed.startsWith(TITLE_PROMPT_PREFIX)) {
            return true;
        }
        if (trimmed.startsWith(TITLE_PROMPT_ALT_PREFIX) && trimmed.contains(TITLE_PROMPT_ALT_CONTAINS)) {
            return true;
        }
        if (trimmed.startsWith(SUGGESTION_PROMPT_PREFIX)) {
            return true;
        }
        if (trimmed.endsWith(COMMIT_PROMPT_SUFFIX)) {
            return true;
        }
        return trimmed.endsWith(OPTIMIZE_PROMPT_SUFFIX);
    }

    /**
     * Whether an already parsed transcript is an internal one-shot session, applying
     * every anti-false-positive boundary described in the class documentation.
     */
    public static boolean isInternalOneShotSession(QwenTranscriptParser.ParsedSession session) {
        if (session == null || session.messages == null) {
            return false;
        }
        if (session.customTitle != null && !session.customTitle.isBlank()) {
            return false;
        }
        if (session.messages.size() > MAX_INTERNAL_MESSAGES) {
            return false;
        }
        int humanTurns = 0;
        String humanPrompt = null;
        for (JsonObject message : session.messages) {
            if (message == null) {
                continue;
            }
            if (containsToolCall(message)) {
                return false;
            }
            if (QwenTranscriptParser.isHumanUserMessage(message)) {
                humanTurns++;
                if (humanTurns > MAX_INTERNAL_HUMAN_TURNS) {
                    return false;
                }
                if (humanPrompt == null || humanPrompt.isBlank()) {
                    humanPrompt = extractMessageText(message);
                }
            }
        }
        if (isInternalOneShotPrompt(humanPrompt)) {
            return true;
        }
        return isInternalOneShotPrompt(session.title);
    }

    /**
     * Lightweight streaming verdict for one transcript file. The result is cached by
     * absolute path + mtime + size, so repeated history/usage refreshes never re-read
     * unchanged files, and ordinary large transcripts bail out after the first few
     * records that exceed the strict internal-session boundaries.
     */
    public static boolean isInternalOneShotTranscriptFile(Path chatFile, BasicFileAttributes attrs) {
        if (chatFile == null) {
            return false;
        }
        BasicFileAttributes effectiveAttrs = attrs;
        if (effectiveAttrs == null) {
            try {
                effectiveAttrs = Files.readAttributes(chatFile, BasicFileAttributes.class);
            } catch (IOException e) {
                return false;
            }
        }
        long mtimeMs = effectiveAttrs.lastModifiedTime().toMillis();
        long size = effectiveAttrs.size();
        String key = chatFile.toAbsolutePath() + "|" + mtimeMs + "|" + size;
        Boolean cached = TRANSCRIPT_CACHE.get(key);
        if (cached != null) {
            return cached;
        }
        boolean verdict;
        try {
            verdict = scanTranscriptFile(chatFile);
        } catch (IOException | RuntimeException e) {
            return false;
        }
        if (TRANSCRIPT_CACHE.size() >= MAX_TRANSCRIPT_CACHE_ENTRIES) {
            TRANSCRIPT_CACHE.clear();
        }
        TRANSCRIPT_CACHE.put(key, verdict);
        return verdict;
    }

    // ===== parsed-session boundary helpers =====

    private static boolean containsToolCall(JsonObject message) {
        if (message.has("toolUseResult")) {
            return true;
        }
        JsonObject inner = message.has("message") && message.get("message").isJsonObject()
                ? message.getAsJsonObject("message")
                : message;
        if (inner.has("toolUseResult")) {
            return true;
        }
        JsonArray content = inner.has("content") && inner.get("content").isJsonArray()
                ? inner.getAsJsonArray("content")
                : null;
        if (content == null) {
            return false;
        }
        for (JsonElement element : content) {
            if (!element.isJsonObject()) {
                continue;
            }
            JsonObject block = element.getAsJsonObject();
            String type = stringOrNull(block, "type");
            if ("tool_use".equals(type) || "tool_result".equals(type) || "functionCall".equals(type)) {
                return true;
            }
            if (block.has("functionCall") && block.get("functionCall").isJsonObject()) {
                return true;
            }
            if (block.has("functionResponse") && block.get("functionResponse").isJsonObject()) {
                return true;
            }
        }
        return false;
    }

    private static String extractMessageText(JsonObject message) {
        JsonObject inner = message.has("message") && message.get("message").isJsonObject()
                ? message.getAsJsonObject("message")
                : message;
        JsonArray content = inner.has("content") && inner.get("content").isJsonArray()
                ? inner.getAsJsonArray("content")
                : null;
        if (content == null) {
            return null;
        }
        StringBuilder text = new StringBuilder();
        for (JsonElement element : content) {
            if (!element.isJsonObject()) {
                continue;
            }
            JsonObject block = element.getAsJsonObject();
            if (!"text".equals(stringOrNull(block, "type"))) {
                continue;
            }
            appendText(text, stringOrNull(block, "text"));
        }
        return text.length() == 0 ? null : text.toString();
    }

    // ===== streaming transcript scan =====

    private static boolean scanTranscriptFile(Path chatFile) throws IOException {
        TranscriptScan scan = new TranscriptScan();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                Files.newInputStream(chatFile),
                StandardCharsets.UTF_8.newDecoder()
                        .onMalformedInput(CodingErrorAction.REPLACE)
                        .onUnmappableCharacter(CodingErrorAction.REPLACE)))) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (line.isBlank()) {
                    continue;
                }
                JsonObject record = parseLoose(line);
                if (record == null || isSidechain(record)) {
                    continue;
                }
                if (!scan.accept(record)) {
                    return false;
                }
            }
        }
        return scan.isInternalOneShot();
    }

    private static JsonObject parseLoose(String line) {
        try {
            JsonElement parsed = JsonParser.parseString(line);
            return parsed.isJsonObject() ? parsed.getAsJsonObject() : null;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** Accumulates the few facts needed to classify one transcript while streaming lines. */
    private static final class TranscriptScan {
        private boolean hasCustomTitle;
        private boolean hasToolCall;
        private int anonymousSequence;
        private int humanTurns;
        private int messageCount;
        private final Map<String, ConversationState> records = new LinkedHashMap<>();

        /** Applies one transcript record; false as soon as the session cannot be internal. */
        boolean accept(JsonObject record) {
            if (isToolCallTelemetry(record)) {
                hasToolCall = true;
                return false;
            }
            String type = stringOrNull(record, "type");
            if ("system".equals(type)) {
                if ("custom_title".equals(stringOrNull(record, "subtype"))) {
                    JsonObject payload = getObject(record, "systemPayload");
                    String customTitle = payload != null ? stringOrNull(payload, "customTitle") : null;
                    if (customTitle != null && !customTitle.isBlank()) {
                        hasCustomTitle = true;
                        return false;
                    }
                }
                return true;
            }
            String effectiveType = effectiveType(record, type);
            if (!"user".equals(effectiveType) && !"assistant".equals(effectiveType)
                    && !"tool_result".equals(effectiveType)) {
                return true;
            }
            String uuid = stringOrNull(record, "uuid");
            String key = uuid != null && !uuid.isBlank() ? "uuid:" + uuid : "anon:" + (anonymousSequence++);
            ConversationState state = records.get(key);
            boolean wasContributing = state != null && state.contributesMessage();
            boolean wasHumanTurn = state != null && state.isHumanTurn();
            if (state == null) {
                state = new ConversationState();
                records.put(key, state);
            }
            if (state.effectiveType == null) {
                state.effectiveType = effectiveType;
            }
            applyRecord(state, record, effectiveType);
            if (state.hasToolCall) {
                hasToolCall = true;
                return false;
            }
            if (!wasContributing && state.contributesMessage()) {
                messageCount++;
            }
            if (!wasHumanTurn && state.isHumanTurn()) {
                humanTurns++;
            }
            return messageCount <= MAX_INTERNAL_MESSAGES && humanTurns <= MAX_INTERNAL_HUMAN_TURNS;
        }

        boolean isInternalOneShot() {
            if (hasCustomTitle || hasToolCall) {
                return false;
            }
            if (messageCount > MAX_INTERNAL_MESSAGES || humanTurns > MAX_INTERNAL_HUMAN_TURNS) {
                return false;
            }
            if (records.isEmpty()) {
                return false;
            }
            for (ConversationState state : records.values()) {
                if (state.isHumanTurn() && isInternalOneShotPrompt(state.promptText())) {
                    return true;
                }
            }
            return false;
        }
    }

    private static final class ConversationState {
        private String effectiveType;
        private boolean hasAnyBlock;
        private boolean hasTextBlock;
        private boolean hasImageBlock;
        private boolean hasToolCall;
        private boolean hasUsage;
        private final StringBuilder text = new StringBuilder();

        boolean contributesMessage() {
            if (hasToolCall) {
                return true;
            }
            if ("assistant".equals(effectiveType)) {
                return hasAnyBlock || hasUsage;
            }
            return hasAnyBlock;
        }

        boolean isHumanTurn() {
            return "user".equals(effectiveType) && (hasTextBlock || hasImageBlock);
        }

        String promptText() {
            return text.length() == 0 ? null : text.toString();
        }
    }

    private static void applyRecord(ConversationState state, JsonObject record, String effectiveType) {
        if ("tool_result".equals(effectiveType)) {
            state.hasToolCall = true;
            state.hasAnyBlock = true;
            return;
        }
        boolean userLike = "user".equals(effectiveType);
        JsonObject message = getObject(record, "message");
        boolean hasParts = message != null && message.has("parts") && message.get("parts").isJsonArray();
        boolean producedBlock = false;
        if (hasParts) {
            JsonArray parts = message.getAsJsonArray("parts");
            JsonObject payload = getObject(record, "systemPayload");
            boolean hasFinalHookContextPart = userLike && parts.size() > 1
                    && isUserPromptSubmitContextPart(parts.get(parts.size() - 1));
            boolean userPromptPayload = userLike && payload != null
                    && (payload.has("hookContext") || hasFinalHookContextPart);
            String displayText = null;
            if (userPromptPayload && payload.has("displayText")
                    && payload.get("displayText").isJsonPrimitive()) {
                displayText = payload.get("displayText").getAsString();
            }
            if (userLike && displayText != null && !displayText.isBlank()) {
                // projectUserParts replaces the model-facing prompt with the display text.
                state.hasAnyBlock = true;
                state.hasTextBlock = true;
                appendText(state.text, displayText);
                for (JsonElement part : parts) {
                    if (isToolPart(part)) {
                        state.hasToolCall = true;
                    }
                }
                producedBlock = true;
            } else {
                int partCount = userLike && payload == null && hasFinalHookContextPart
                        ? parts.size() - 1
                        : parts.size();
                for (int i = 0; i < partCount; i++) {
                    if (applyPart(state, parts.get(i), userLike)) {
                        producedBlock = true;
                    }
                }
            }
        }
        if (!producedBlock) {
            applyContentFallback(state, record, message, userLike);
        }
        if ("assistant".equals(effectiveType) && record.has("usageMetadata")
                && record.get("usageMetadata").isJsonObject()) {
            state.hasUsage = true;
        }
    }

    private static void applyContentFallback(ConversationState state, JsonObject record,
                                             JsonObject message, boolean userLike) {
        JsonElement content = null;
        if (message != null && message.has("content") && !message.get("content").isJsonNull()) {
            content = message.get("content");
        } else if (record.has("content") && !record.get("content").isJsonNull()) {
            content = record.get("content");
        } else if (record.has("text") && !record.get("text").isJsonNull()) {
            content = record.get("text");
        }
        if (content == null) {
            return;
        }
        if (content.isJsonPrimitive()) {
            addTextBlock(state, content.getAsString(), userLike);
            return;
        }
        if (!content.isJsonArray()) {
            return;
        }
        for (JsonElement element : content.getAsJsonArray()) {
            if (element.isJsonObject()) {
                applyContentBlock(state, element.getAsJsonObject(), userLike);
            } else if (element.isJsonPrimitive() && element.getAsJsonPrimitive().isString()) {
                addTextBlock(state, element.getAsString(), userLike);
            }
        }
    }

    private static void applyContentBlock(ConversationState state, JsonObject block, boolean userLike) {
        state.hasAnyBlock = true;
        String blockType = stringOrNull(block, "type");
        if ("tool_use".equals(blockType) || "tool_result".equals(blockType)) {
            state.hasToolCall = true;
        } else if ("text".equals(blockType)) {
            state.hasTextBlock = true;
            if (userLike) {
                appendText(state.text, stringOrNull(block, "text"));
            }
        } else if ("image".equals(blockType)) {
            state.hasImageBlock = true;
        } else if (block.has("functionCall") && block.get("functionCall").isJsonObject()) {
            state.hasToolCall = true;
        }
    }

    private static boolean applyPart(ConversationState state, JsonElement partElement, boolean userLike) {
        if (partElement == null || partElement.isJsonNull()) {
            return false;
        }
        if (partElement.isJsonPrimitive()) {
            if (partElement.getAsJsonPrimitive().isString()) {
                addTextBlock(state, partElement.getAsString(), userLike);
                return true;
            }
            return false;
        }
        if (!partElement.isJsonObject()) {
            return false;
        }
        JsonObject part = partElement.getAsJsonObject();
        if (part.has("functionCall") && part.get("functionCall").isJsonObject()) {
            state.hasToolCall = true;
            state.hasAnyBlock = true;
            return true;
        }
        if (part.has("functionResponse") && part.get("functionResponse").isJsonObject()) {
            state.hasToolCall = true;
            state.hasAnyBlock = true;
            return true;
        }
        if (part.has("inlineData") && part.get("inlineData").isJsonObject()) {
            JsonObject inlineData = part.getAsJsonObject("inlineData");
            String data = stringOrNull(inlineData, "data");
            if (data != null && !data.isBlank()) {
                state.hasAnyBlock = true;
                state.hasImageBlock = true;
                return true;
            }
            return false;
        }
        if (part.has("text") && part.get("text").isJsonPrimitive()) {
            state.hasAnyBlock = true;
            if (isThought(part)) {
                return true;
            }
            addTextBlock(state, stringOrNull(part, "text"), userLike);
            return true;
        }
        return false;
    }

    private static void addTextBlock(ConversationState state, String text, boolean userLike) {
        state.hasAnyBlock = true;
        state.hasTextBlock = true;
        if (userLike) {
            appendText(state.text, text);
        }
    }

    private static void appendText(StringBuilder target, String text) {
        if (text == null) {
            return;
        }
        String trimmed = text.trim();
        if (trimmed.isEmpty()) {
            return;
        }
        if (target.length() > 0) {
            target.append(' ');
        }
        target.append(trimmed);
    }

    private static boolean isToolPart(JsonElement partElement) {
        if (partElement == null || !partElement.isJsonObject()) {
            return false;
        }
        JsonObject part = partElement.getAsJsonObject();
        return (part.has("functionCall") && part.get("functionCall").isJsonObject())
                || (part.has("functionResponse") && part.get("functionResponse").isJsonObject());
    }

    private static boolean isUserPromptSubmitContextPart(JsonElement part) {
        if (part == null || !part.isJsonObject()) {
            return false;
        }
        JsonObject object = part.getAsJsonObject();
        if (!object.has("text") || !object.get("text").isJsonPrimitive()) {
            return false;
        }
        String text = object.get("text").getAsString().trim();
        return text.startsWith(USER_PROMPT_CONTEXT_OPEN + "\n")
                && text.endsWith("\n" + USER_PROMPT_CONTEXT_CLOSE);
    }

    private static boolean isToolCallTelemetry(JsonObject record) {
        JsonObject payload = getObject(record, "systemPayload");
        if (payload == null || !payload.has("uiEvent") || !payload.get("uiEvent").isJsonObject()) {
            return false;
        }
        JsonObject event = payload.getAsJsonObject("uiEvent");
        return TOOL_CALL_TELEMETRY_EVENT.equals(stringOrNull(event, "event.name"));
    }

    private static String effectiveType(JsonObject record, String type) {
        if ("human".equals(type)) {
            return "user";
        }
        if (type != null && !type.isBlank()) {
            return type;
        }
        JsonObject message = getObject(record, "message");
        String role = message != null ? stringOrNull(message, "role") : null;
        if ("user".equals(role) || "human".equals(role)) {
            return "user";
        }
        if ("assistant".equals(role) || "model".equals(role)) {
            return "assistant";
        }
        return type;
    }

    private static boolean isThought(JsonObject part) {
        if (!part.has("thought") || part.get("thought").isJsonNull()) {
            return false;
        }
        try {
            return part.get("thought").getAsBoolean();
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private static boolean isSidechain(JsonObject record) {
        if (!record.has("isSidechain") || record.get("isSidechain").isJsonNull()) {
            return false;
        }
        try {
            return record.get("isSidechain").getAsBoolean();
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private static String stringOrNull(JsonObject object, String key) {
        if (object == null || !object.has(key) || object.get(key).isJsonNull()) {
            return null;
        }
        JsonElement element = object.get(key);
        return element.isJsonPrimitive() ? element.getAsString() : null;
    }

    private static JsonObject getObject(JsonObject object, String key) {
        if (object == null || !object.has(key) || !object.get(key).isJsonObject()) {
            return null;
        }
        return object.getAsJsonObject(key);
    }
}
