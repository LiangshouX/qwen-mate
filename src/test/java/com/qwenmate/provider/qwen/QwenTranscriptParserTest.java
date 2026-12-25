package com.qwenmate.provider.qwen;

import com.qwenmate.provider.common.DaemonBridge;
import com.qwenmate.provider.common.MessageCallback;
import com.qwenmate.provider.common.SDKResult;
import com.qwenmate.session.CallbackHandler;
import com.qwenmate.session.QwenMateSession;
import com.qwenmate.session.QwenMessageHandler;
import com.qwenmate.session.SessionState;
import com.qwenmate.util.UsageCostCalculator;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.Test;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.function.Consumer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * Unit tests for the qwen transcript parser: format variants, tolerant parsing
 * and the message shape used by the live QwenMessageHandler.
 */
public class QwenTranscriptParserTest {

    private static final String USER_RECORD =
            "{\"uuid\":\"u0\",\"parentUuid\":null,\"sessionId\":\"s1\","
                    + "\"timestamp\":\"2026-09-28T09:20:00.684Z\",\"type\":\"user\",\"provenance\":\"real_user\","
                    + "\"cwd\":\"D:/proj\",\"version\":\"0.24.3\","
                    + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"hello\"}]}}";

    private static final String ASSISTANT_RECORD =
            "{\"uuid\":\"u1\",\"parentUuid\":\"u0\",\"sessionId\":\"s1\","
                    + "\"timestamp\":\"2026-09-28T09:20:03.723Z\",\"type\":\"assistant\",\"provenance\":\"assistant_output\","
                    + "\"cwd\":\"D:/proj\",\"version\":\"0.24.3\",\"model\":\"test-model\","
                    + "\"message\":{\"role\":\"model\",\"parts\":["
                    + "{\"text\":\"think hard\",\"thought\":true},"
                    + "{\"text\":\"the answer\"},"
                    + "{\"functionCall\":{\"id\":\"call_1\",\"name\":\"Read\",\"args\":{\"path\":\"a.txt\"}}}]},"
                    + "\"usageMetadata\":{\"promptTokenCount\":100,\"candidatesTokenCount\":10,"
                    + "\"thoughtsTokenCount\":5,\"cachedContentTokenCount\":7,\"totalTokenCount\":115},"
                    + "\"contextWindowSize\":1000000}";

    private static final String TOOL_RESULT_RECORD =
            "{\"uuid\":\"u2\",\"parentUuid\":\"u1\",\"sessionId\":\"s1\","
                    + "\"timestamp\":\"2026-09-28T09:20:04.000Z\",\"type\":\"tool_result\",\"provenance\":\"tool_result\","
                    + "\"message\":{\"role\":\"user\",\"parts\":["
                    + "{\"functionResponse\":{\"id\":\"call_1\",\"name\":\"Read\",\"response\":{\"output\":\"file text\"}}}]},"
                    + "\"toolCallResult\":{\"status\":\"success\",\"result\":\"file text\"}}";

    private static QwenTranscriptParser.ParsedSession parse(String... lines) {
        return QwenTranscriptParser.parseLines(Arrays.asList(lines));
    }

    private static JsonObject messageAt(QwenTranscriptParser.ParsedSession session, int index) {
        return session.messages.get(index);
    }

    @Test
    public void convertsUserAssistantAndToolResultRecordsToLiveShapes() {
        QwenTranscriptParser.ParsedSession session = parse(USER_RECORD, ASSISTANT_RECORD, TOOL_RESULT_RECORD);

        assertEquals(3, session.messages.size());

        JsonObject expectedUser = JsonParser.parseString(
                "{\"type\":\"user\",\"uuid\":\"u0\",\"timestamp\":\"2026-09-28T09:20:00.684Z\","
                        + "\"session_id\":\"s1\",\"parent_tool_use_id\":null,\"turnIndex\":0,"
                        + "\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"hello\"}]}}"
        ).getAsJsonObject();
        assertEquals(expectedUser, messageAt(session, 0));

        JsonObject expectedAssistant = JsonParser.parseString(
                "{\"type\":\"assistant\",\"uuid\":\"u1\",\"timestamp\":\"2026-09-28T09:20:03.723Z\",\"turnIndex\":0,"
                        + "\"message\":{\"role\":\"assistant\",\"content\":["
                        + "{\"type\":\"thinking\",\"thinking\":\"think hard\"},"
                        + "{\"type\":\"text\",\"text\":\"the answer\"},"
                        + "{\"type\":\"tool_use\",\"id\":\"call_1\",\"name\":\"Read\",\"input\":{\"path\":\"a.txt\"}}],"
                        + "\"usage\":{\"input_tokens\":100,\"output_tokens\":10,\"thought_tokens\":5,"
                        + "\"cached_read_tokens\":7,\"total_tokens\":115}},"
                        + "\"turnUsage\":{\"input_tokens\":100,\"output_tokens\":10,\"thought_tokens\":5,"
                        + "\"cached_read_tokens\":7,\"total_tokens\":115}}"
        ).getAsJsonObject();
        JsonObject actualAssistant = messageAt(session, 1).deepCopy();
        assertTrue("history assistant must carry a per-turn cost", actualAssistant.has("turnCostUsd"));
        double actualCost = actualAssistant.get("turnCostUsd").getAsDouble();
        actualAssistant.remove("turnCostUsd");
        assertEquals(expectedAssistant, actualAssistant);
        assertEquals(
                UsageCostCalculator.calculateTurnCostUsd(
                        "qwen", expectedAssistant.getAsJsonObject("turnUsage"), "test-model"),
                actualCost,
                1e-9);

        JsonObject expectedToolResult = JsonParser.parseString(
                "{\"type\":\"user\",\"uuid\":\"u2\",\"timestamp\":\"2026-09-28T09:20:04.000Z\",\"turnIndex\":0,"
                        + "\"message\":{\"content\":["
                        + "{\"type\":\"tool_result\",\"tool_use_id\":\"call_1\","
                        + "\"content\":\"{\\\"output\\\":\\\"file text\\\"}\",\"is_error\":false}]},"
                        + "\"toolUseResult\":{\"status\":\"success\",\"result\":\"file text\"}}"
        ).getAsJsonObject();
        assertEquals(expectedToolResult, messageAt(session, 2));
    }

    @Test
    public void normalizesUsageMetadataToCanonicalSnakeCase() {
        JsonObject record = JsonParser.parseString(ASSISTANT_RECORD).getAsJsonObject();

        JsonObject usage = QwenTranscriptParser.normalizeUsage(record);

        assertEquals(100, usage.get("input_tokens").getAsInt());
        assertEquals(10, usage.get("output_tokens").getAsInt());
        assertEquals(5, usage.get("thought_tokens").getAsInt());
        assertEquals(7, usage.get("cached_read_tokens").getAsInt());
        assertEquals(115, usage.get("total_tokens").getAsInt());
    }

    @Test
    public void thoughtFlagProducesThinkingBlock() {
        QwenTranscriptParser.ParsedSession session = parse(ASSISTANT_RECORD);

        JsonArray blocks = messageAt(session, 0).getAsJsonObject("message").getAsJsonArray("content");
        assertEquals("thinking", blocks.get(0).getAsJsonObject().get("type").getAsString());
        assertEquals("think hard", blocks.get(0).getAsJsonObject().get("thinking").getAsString());
    }

    @Test
    public void derivesTitleFromFirstUserPrompt() {
        QwenTranscriptParser.ParsedSession session = parse(USER_RECORD, ASSISTANT_RECORD);

        assertEquals("hello", session.title);
        assertNull(session.customTitle);
        assertEquals("test-model", session.model);
    }

    @Test
    public void truncatesLongTitlesToTwoHundredChars() {
        String longPrompt = "x".repeat(260);
        String record = "{\"uuid\":\"u0\",\"parentUuid\":null,\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:00.684Z\",\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"" + longPrompt + "\"}]}}";

        QwenTranscriptParser.ParsedSession session = parse(record);

        assertEquals(201, session.title.length());
        assertTrue(session.title.endsWith("…"));
    }

    @Test
    public void prefersLastCustomTitleRecord() {
        String customTitle = "{\"uuid\":\"t1\",\"parentUuid\":\"u1\",\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:21:00.000Z\",\"type\":\"system\",\"subtype\":\"custom_title\","
                + "\"systemPayload\":{\"customTitle\":\"我的会话\",\"titleSource\":\"manual\"}}";

        QwenTranscriptParser.ParsedSession session = parse(USER_RECORD, customTitle);

        assertEquals("我的会话", session.title);
        assertEquals("我的会话", session.customTitle);
    }

    @Test
    public void harvestsModelAndEntrypointFromSystemRecords() {
        String sessionModel = "{\"uuid\":\"m1\",\"parentUuid\":null,\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:00.000Z\",\"type\":\"system\",\"subtype\":\"session_model\","
                + "\"systemPayload\":{\"modelId\":\"qwen3-coder-plus\",\"authType\":\"qwen-oauth\"}}";
        String sessionSource = "{\"uuid\":\"src1\",\"parentUuid\":null,\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:00.000Z\",\"type\":\"system\",\"subtype\":\"session_source\","
                + "\"systemPayload\":{\"sourceType\":\"sdk-cli\",\"sourceId\":\"plugin\"}}";

        QwenTranscriptParser.ParsedSession session = parse(sessionModel, sessionSource, USER_RECORD);

        assertEquals("qwen3-coder-plus", session.model);
        assertEquals("sdk-cli", session.entrypoint);
    }

    @Test
    public void skipsSystemRecordsAndMalformedLines() {
        String telemetry = "{\"uuid\":\"x1\",\"parentUuid\":\"u1\",\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:05.000Z\",\"type\":\"system\",\"subtype\":\"ui_telemetry\","
                + "\"systemPayload\":{\"uiEvent\":{\"event.name\":\"qwen-code.api_response\"}}}";
        String tornTail = "{\"uuid\":\"u3\",\"parentUuid\":\"u2\",\"sessionId\":\"s1\",\"type\":\"user\",\"messa";

        QwenTranscriptParser.ParsedSession session =
                parse(USER_RECORD, telemetry, tornTail, "", "not json at all", ASSISTANT_RECORD);

        assertEquals(2, session.messages.size());
        assertEquals("user", messageAt(session, 0).get("type").getAsString());
        assertEquals("assistant", messageAt(session, 1).get("type").getAsString());
    }

    @Test
    public void emptyInputYieldsEmptySession() {
        QwenTranscriptParser.ParsedSession session = QwenTranscriptParser.parseLines(new ArrayList<>());

        assertTrue(session.messages.isEmpty());
        assertNull(session.title);
        assertEquals("", session.entrypoint);
        assertEquals(0L, session.firstTimestamp);
        assertEquals(0L, session.lastTimestamp);
    }

    @Test
    public void aggregatesFragmentedRecordsSharingUuid() {
        String fragmentA = "{\"uuid\":\"f1\",\"parentUuid\":null,\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:00.000Z\",\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"hel\"}]}}";
        String fragmentB = "{\"uuid\":\"f1\",\"parentUuid\":null,\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:00.500Z\",\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"lo\"}]}}";

        QwenTranscriptParser.ParsedSession session = parse(fragmentA, fragmentB);

        assertEquals(1, session.messages.size());
        JsonArray blocks = messageAt(session, 0).getAsJsonObject("message").getAsJsonArray("content");
        assertEquals(2, blocks.size());
        assertEquals("hel", blocks.get(0).getAsJsonObject().get("text").getAsString());
        assertEquals("lo", blocks.get(1).getAsJsonObject().get("text").getAsString());
    }

    @Test
    public void followsParentChainThroughSystemRecords() {
        // Real transcripts thread attribution/telemetry system rows into the chain.
        String user = "{\"uuid\":\"u0\",\"parentUuid\":null,\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:00.000Z\",\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"hello\"}]}}";
        String systemRow = "{\"uuid\":\"sys1\",\"parentUuid\":\"u0\",\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:00.100Z\",\"type\":\"system\",\"subtype\":\"ui_telemetry\","
                + "\"systemPayload\":{\"uiEvent\":{\"event.name\":\"qwen-code.api_response\"}}}";
        String assistant = "{\"uuid\":\"u1\",\"parentUuid\":\"sys1\",\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:03.000Z\",\"type\":\"assistant\","
                + "\"message\":{\"role\":\"model\",\"parts\":[{\"text\":\"hi\"}]}}";

        QwenTranscriptParser.ParsedSession session = parse(user, systemRow, assistant);

        assertEquals(2, session.messages.size());
        assertEquals("user", messageAt(session, 0).get("type").getAsString());
        assertEquals("assistant", messageAt(session, 1).get("type").getAsString());
    }

    @Test
    public void followsParentChainAndDropsRewoundBranches() {
        String first = USER_RECORD;
        String reply = ASSISTANT_RECORD;
        String rewoundTurn = "{\"uuid\":\"u2\",\"parentUuid\":\"u1\",\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:21:00.000Z\",\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"second\"}]}}";
        String rewoundReply = "{\"uuid\":\"u3\",\"parentUuid\":\"u2\",\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:21:05.000Z\",\"type\":\"assistant\","
                + "\"message\":{\"role\":\"model\",\"parts\":[{\"text\":\"reply-2\"}]}}";
        String rewoundLeaf = "{\"uuid\":\"u4\",\"parentUuid\":\"u0\",\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:22:00.000Z\",\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"second-again\"}]}}";

        QwenTranscriptParser.ParsedSession session =
                parse(first, reply, rewoundTurn, rewoundReply, rewoundLeaf);

        assertEquals(2, session.messages.size());
        assertEquals("hello", messageAt(session, 0).getAsJsonObject("message")
                .getAsJsonArray("content").get(0).getAsJsonObject().get("text").getAsString());
        assertEquals("second-again", messageAt(session, 1).getAsJsonObject("message")
                .getAsJsonArray("content").get(0).getAsJsonObject().get("text").getAsString());
    }

    @Test
    public void fallsBackToFileOrderWhenRecordsLackUuid() {
        String legacy = "{\"type\":\"user\",\"timestamp\":\"2026-09-28T09:20:00.000Z\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"legacy prompt\"}]}}";

        QwenTranscriptParser.ParsedSession session = parse(legacy, USER_RECORD);

        assertEquals(2, session.messages.size());
    }

    @Test
    public void projectsHookProvenanceToDisplayText() {
        String record = "{\"uuid\":\"h1\",\"parentUuid\":null,\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:00.000Z\",\"type\":\"user\","
                + "\"systemPayload\":{\"hookContext\":\"UserPromptSubmit\",\"displayText\":\"visible text\"},"
                + "\"message\":{\"role\":\"user\",\"parts\":["
                + "{\"text\":\"model facing context\"},"
                + "{\"text\":\"<qwen:user-prompt-submit-context>\\nCTX\\n</qwen:user-prompt-submit-context>\"}]}}";

        QwenTranscriptParser.ParsedSession session = parse(record);

        assertEquals(1, session.messages.size());
        JsonArray blocks = messageAt(session, 0).getAsJsonObject("message").getAsJsonArray("content");
        assertEquals(1, blocks.size());
        assertEquals("visible text", blocks.get(0).getAsJsonObject().get("text").getAsString());
    }

    @Test
    public void dropsTrailingHookContextWrapperWithoutProvenance() {
        String record = "{\"uuid\":\"h2\",\"parentUuid\":null,\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:00.000Z\",\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"parts\":["
                + "{\"text\":\"the real question\"},"
                + "{\"text\":\"<qwen:user-prompt-submit-context>\\nCTX\\n</qwen:user-prompt-submit-context>\"}]}}";

        QwenTranscriptParser.ParsedSession session = parse(record);

        JsonArray blocks = messageAt(session, 0).getAsJsonObject("message").getAsJsonArray("content");
        assertEquals(1, blocks.size());
        assertEquals("the real question", blocks.get(0).getAsJsonObject().get("text").getAsString());
    }

    @Test
    public void convertsInlineDataToImageBlock() {
        String record = "{\"uuid\":\"i1\",\"parentUuid\":null,\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:00.000Z\",\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"parts\":["
                + "{\"inlineData\":{\"mimeType\":\"image/png\",\"data\":\"AAAA\"}}]}}";

        QwenTranscriptParser.ParsedSession session = parse(record);

        JsonArray blocks = messageAt(session, 0).getAsJsonObject("message").getAsJsonArray("content");
        JsonObject image = blocks.get(0).getAsJsonObject();
        assertEquals("image", image.get("type").getAsString());
        assertEquals("data:image/png;base64,AAAA", image.get("src").getAsString());
        assertEquals("image/png", image.get("mediaType").getAsString());
    }

    @Test
    public void supportsClaudeShapedContentBlocksFormatVariant() {
        String record = "{\"uuid\":\"c1\",\"parentUuid\":null,\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:00.000Z\",\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"hi there\"}]}}";

        QwenTranscriptParser.ParsedSession session = parse(record);

        JsonArray blocks = messageAt(session, 0).getAsJsonObject("message").getAsJsonArray("content");
        assertEquals("hi there", blocks.get(0).getAsJsonObject().get("text").getAsString());
    }

    @Test
    public void toolResultErrorStatusMapsToIsError() {
        String record = "{\"uuid\":\"e1\",\"parentUuid\":\"u1\",\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:04.000Z\",\"type\":\"tool_result\","
                + "\"message\":{\"role\":\"user\",\"parts\":["
                + "{\"functionResponse\":{\"id\":\"call_9\",\"name\":\"Bash\",\"response\":\"boom\"}}]},"
                + "\"toolCallResult\":{\"status\":\"error\"}}";

        QwenTranscriptParser.ParsedSession session = parse(record);

        JsonObject block = messageAt(session, 0).getAsJsonObject("message")
                .getAsJsonArray("content").get(0).getAsJsonObject();
        assertEquals("tool_result", block.get("type").getAsString());
        assertEquals("call_9", block.get("tool_use_id").getAsString());
        assertEquals("boom", block.get("content").getAsString());
        assertTrue(block.get("is_error").getAsBoolean());
    }

    @Test
    public void emitsOneToolResultMessagePerFunctionResponse() {
        String record = "{\"uuid\":\"m1\",\"parentUuid\":\"u1\",\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:04.000Z\",\"type\":\"tool_result\","
                + "\"message\":{\"role\":\"user\",\"parts\":["
                + "{\"functionResponse\":{\"id\":\"call_a\",\"name\":\"Read\",\"response\":\"a\"}},"
                + "{\"functionResponse\":{\"id\":\"call_b\",\"name\":\"Read\",\"response\":\"b\"}}]}}";

        QwenTranscriptParser.ParsedSession session = parse(record);

        assertEquals(2, session.messages.size());
        assertEquals("call_a", messageAt(session, 0).getAsJsonObject("message")
                .getAsJsonArray("content").get(0).getAsJsonObject().get("tool_use_id").getAsString());
        assertEquals("call_b", messageAt(session, 1).getAsJsonObject("message")
                .getAsJsonArray("content").get(0).getAsJsonObject().get("tool_use_id").getAsString());
    }

    @Test
    public void keepsSidechainRecordsOnlyWhenRequested() {
        String sidechain = "{\"uuid\":\"sc1\",\"parentUuid\":null,\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-09-28T09:20:00.000Z\",\"type\":\"user\",\"isSidechain\":true,"
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"subagent prompt\"}]}}";

        QwenTranscriptParser.ParsedSession dropped = parse(sidechain);
        QwenTranscriptParser.ParsedSession kept = QwenTranscriptParser.parseLines(List.of(sidechain), true);

        assertTrue(dropped.messages.isEmpty());
        assertEquals(1, kept.messages.size());
    }

    @Test
    public void dirtyRecordsNeverThrow() {
        String badUsage = "{\"uuid\":\"b1\",\"parentUuid\":null,\"sessionId\":\"s1\",\"type\":\"assistant\","
                + "\"message\":{\"role\":\"model\",\"parts\":[{\"text\":\"ok\"}]},"
                + "\"usageMetadata\":{\"promptTokenCount\":\"NaN\"},\"isSidechain\":\"maybe\"}";
        String weirdParts = "{\"uuid\":\"b2\",\"parentUuid\":\"b1\",\"sessionId\":\"s1\",\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"parts\":[42,true,{\"unknown\":{\"x\":1}}]}}";

        QwenTranscriptParser.ParsedSession session = parse(badUsage, weirdParts);

        assertEquals(1, session.messages.size());
        assertFalse(messageAt(session, 0).has("turnUsage"));
    }

    @Test
    public void projectKeyCandidatesMatchQwenSanitizeCwd() {
        List<String> keys = QwenHistoryReader.projectKeyCandidates("D:\\Code\\Java\\jetbrains-qc-gui");

        assertTrue(keys.contains("d--code-java-jetbrains-qc-gui"));
        // Case-preserving variant keeps transcripts written on case-sensitive hosts reachable.
        assertTrue(keys.contains("D--Code-Java-jetbrains-qc-gui"));
    }

    @Test
    public void projectHashMatchesSha256OfLowercasedPath() {
        // Verified against the real ~/.qwen/tmp layout written by qwen-code on this machine.
        assertEquals(
                "a568800a410b14456088b56be93a5c48ed8467775ff9627a9b8ce722f6e906e9",
                QwenHistoryReader.projectHash("D:\\Code\\Java\\jetbrains-qc-gui"));
    }

    @Test
    public void stripsAtExpansionWrapperFromHistoryBubbles() {
        // Real shape from session 88468: prompt part, expansion header, "Content
        // from", inlineData image, end marker.
        String record = "{\"uuid\":\"x1\",\"parentUuid\":null,\"sessionId\":\"s1\","
                + "\"timestamp\":\"2026-10-14T11:10:56.000Z\",\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"parts\":["
                + "{\"text\":\"@C:\\\\Users\\\\u\\\\.qwen\\\\tmp\\\\qwen-mate-attachments\\\\att-1.png\\n\\n\\u8bc6\\u56fe\\u6d4b\\u8bd5\"},"
                + "{\"text\":\"\\n--- Content from referenced files ---\"},"
                + "{\"text\":\"\\nContent from C:\\\\x\\\\att-1.png:\\n\"},"
                + "{\"inlineData\":{\"mimeType\":\"image/png\",\"data\":\"AAAA\"}},"
                + "{\"text\":\"\\n--- End of content ---\"}]}}";

        QwenTranscriptParser.ParsedSession session = parse(record);

        JsonArray blocks = messageAt(session, 0).getAsJsonObject("message").getAsJsonArray("content");
        assertEquals(1, blocks.size());
        String text = blocks.get(0).getAsJsonObject().get("text").getAsString();
        assertTrue(text.startsWith("@C:\\Users\\u\\.qwen\\tmp\\qwen-mate-attachments\\att-1.png"));
        assertFalse(text.contains("Content from referenced files"));
    }

    @Test
    public void stripsExpansionKeepsOriginalWhenMarkerSplitsOwnPart() {
        JsonArray blocks = new JsonArray();
        JsonObject prompt = new JsonObject();
        prompt.addProperty("type", "text");
        prompt.addProperty("text", "typed text only");
        blocks.add(prompt);
        JsonObject marker = new JsonObject();
        marker.addProperty("type", "text");
        marker.addProperty("text", "\n--- Content from referenced files ---");
        blocks.add(marker);
        JsonObject footer = new JsonObject();
        footer.addProperty("type", "text");
        footer.addProperty("text", "\n--- End of content ---");
        blocks.add(footer);

        JsonArray stripped = QwenTranscriptParser.stripAtExpansion(blocks);

        assertEquals(1, stripped.size());
        assertEquals("typed text only", stripped.get(0).getAsJsonObject().get("text").getAsString());
    }

    @Test
    public void stripAtExpansionKeepsBlocksWhenNoMarkerFound() {
        JsonArray blocks = new JsonArray();
        JsonObject prompt = new JsonObject();
        prompt.addProperty("type", "text");
        prompt.addProperty("text", "plain question");
        blocks.add(prompt);

        assertEquals(1, QwenTranscriptParser.stripAtExpansion(blocks).size());
    }

    @Test
    public void keepsImageWhenMessageHasNoVisibleText() {
        JsonArray blocks = new JsonArray();
        JsonObject image = new JsonObject();
        image.addProperty("type", "image");
        image.addProperty("src", "data:image/png;base64,AAAA");
        blocks.add(image);

        assertEquals(1, QwenTranscriptParser.dropImagesWithVisibleText(blocks).size());
    }

    @Test
    public void dropsImageWhenVisibleTextRemains() {
        JsonArray blocks = new JsonArray();
        JsonObject image = new JsonObject();
        image.addProperty("type", "image");
        image.addProperty("src", "data:image/png;base64,AAAA");
        blocks.add(image);
        JsonObject text = new JsonObject();
        text.addProperty("type", "text");
        text.addProperty("text", "hello");
        blocks.add(text);

        JsonArray kept = QwenTranscriptParser.dropImagesWithVisibleText(blocks);

        assertEquals(1, kept.size());
        assertEquals("hello", kept.get(0).getAsJsonObject().get("text").getAsString());
    }

    @Test
    public void stripsTempRefWhenOriginalPathRefAlsoPresent() {
        JsonArray blocks = new JsonArray();
        JsonObject text = new JsonObject();
        text.addProperty("type", "text");
        text.addProperty("text",
                "@C:\\Users\\u\\.qwen\\tmp\\qwen-mate-attachments\\att-1.png @D:\\Pics\\a.png\n\nbody");
        blocks.add(text);

        JsonArray kept = QwenTranscriptParser.stripRedundantTempRefs(blocks);

        String rendered = kept.get(0).getAsJsonObject().get("text").getAsString();
        assertFalse(rendered.contains("qwen-mate-attachments"));
        assertTrue(rendered.contains("@D:\\Pics\\a.png"));
        assertTrue(rendered.contains("body"));
    }

    @Test
    public void keepsTempRefForScreenshotOnlyMessages() {
        JsonArray blocks = new JsonArray();
        JsonObject text = new JsonObject();
        text.addProperty("type", "text");
        text.addProperty("text",
                "@C:\\Users\\u\\.qwen\\tmp\\qwen-mate-attachments\\att-1.png\n\nbody");
        blocks.add(text);

        JsonArray kept = QwenTranscriptParser.stripRedundantTempRefs(blocks);

        assertTrue(kept.get(0).getAsJsonObject().get("text").getAsString().contains("qwen-mate-attachments"));
    }

    @Test
    public void matchesOuterToolCallResultCallIdWhenFunctionResponseHasNoId() {
        String assistant = "{\"uuid\":\"a1\",\"parentUuid\":null,\"type\":\"assistant\","
                + "\"message\":{\"role\":\"model\",\"parts\":[{\"functionCall\":{"
                + "\"id\":\"call_01\",\"name\":\"run_shell_command\",\"args\":{\"command\":\"echo hi\"}}}]}}";
        String toolResult = "{\"uuid\":\"r1\",\"parentUuid\":\"a1\",\"type\":\"tool_result\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"functionResponse\":{"
                + "\"name\":\"run_shell_command\",\"response\":{\"output\":\"hi\"}}}]},"
                + "\"toolCallResult\":{\"callId\":\"call_01\",\"status\":\"success\",\"result\":\"hi\"}}";

        QwenTranscriptParser.ParsedSession session = parse(assistant, toolResult);

        assertEquals(2, session.messages.size());
        JsonArray assistantBlocks = messageAt(session, 0).getAsJsonObject("message")
                .getAsJsonArray("content");
        JsonObject toolUse = assistantBlocks.get(0).getAsJsonObject();
        assertEquals("tool_use", toolUse.get("type").getAsString());
        assertEquals("call_01", toolUse.get("id").getAsString());

        JsonArray resultBlocks = messageAt(session, 1).getAsJsonObject("message")
                .getAsJsonArray("content");
        JsonObject result = resultBlocks.get(0).getAsJsonObject();
        assertEquals("tool_result", result.get("type").getAsString());
        assertEquals(toolUse.get("id").getAsString(), result.get("tool_use_id").getAsString());
    }

    @Test
    public void pairsSyntheticToolCallIdsFifoForRepeatedToolNamesWithoutExplicitIds() {
        String assistant = "{\"uuid\":\"a1\",\"parentUuid\":null,\"type\":\"assistant\","
                + "\"message\":{\"role\":\"model\",\"parts\":["
                + "{\"functionCall\":{\"name\":\"run_shell_command\",\"args\":{\"command\":\"echo first\"}}},"
                + "{\"functionCall\":{\"name\":\"run_shell_command\",\"args\":{\"command\":\"echo second\"}}}]}}";
        String toolResult = "{\"uuid\":\"r1\",\"parentUuid\":\"a1\",\"type\":\"tool_result\","
                + "\"message\":{\"role\":\"user\",\"parts\":["
                + "{\"functionResponse\":{\"name\":\"run_shell_command\",\"response\":{\"output\":\"first\"}}},"
                + "{\"functionResponse\":{\"name\":\"run_shell_command\",\"response\":{\"output\":\"second\"}}}]},"
                + "\"toolCallResult\":{\"status\":\"success\"}}";

        QwenTranscriptParser.ParsedSession session = parse(assistant, toolResult);

        assertEquals(3, session.messages.size());
        JsonArray assistantBlocks = messageAt(session, 0).getAsJsonObject("message")
                .getAsJsonArray("content");
        assertEquals(2, assistantBlocks.size());
        String firstId = assistantBlocks.get(0).getAsJsonObject().get("id").getAsString();
        String secondId = assistantBlocks.get(1).getAsJsonObject().get("id").getAsString();
        assertEquals("qwen-replay-tool:a1:0", firstId);
        assertEquals("qwen-replay-tool:a1:1", secondId);

        JsonObject firstResult = messageAt(session, 1).getAsJsonObject("message")
                .getAsJsonArray("content").get(0).getAsJsonObject();
        JsonObject secondResult = messageAt(session, 2).getAsJsonObject("message")
                .getAsJsonArray("content").get(0).getAsJsonObject();
        assertEquals(firstId, firstResult.get("tool_use_id").getAsString());
        assertEquals(secondId, secondResult.get("tool_use_id").getAsString());
    }

    // ===== R2 Wave 1: III-2 zero-loss history hardening =====

    @Test
    public void blankDisplayTextWithHookContextKeepsOriginalUserParts() {
        // Structure sampled read-only from legacy ~/.qwen transcripts: a user record carrying
        // hookContext provenance with an EMPTY displayText must NOT erase message.parts.
        String record = "{\"uuid\":\"h0\",\"parentUuid\":null,\"sessionId\":\"s-hook\","
                + "\"timestamp\":\"2026-10-01T08:00:00.000Z\",\"type\":\"user\",\"cwd\":\"D:/proj\","
                + "\"systemPayload\":{\"hookContext\":{\"hookProvider\":\"UserPromptSubmit\"},\"displayText\":\"\"},"
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"真实的人类提问：请修复构建脚本\"}]}}";

        QwenTranscriptParser.ParsedSession session = parse(record);

        assertEquals(1, session.messages.size());
        JsonArray blocks = messageAt(session, 0).getAsJsonObject("message").getAsJsonArray("content");
        assertEquals(1, blocks.size());
        assertEquals("真实的人类提问：请修复构建脚本",
                blocks.get(0).getAsJsonObject().get("text").getAsString());
        assertEquals(0, messageAt(session, 0).get("turnIndex").getAsInt());
    }

    @Test
    public void nonBlankDisplayTextStillProjectsHookProvenance() {
        String record = "{\"uuid\":\"h1\",\"sessionId\":\"s-hook\","
                + "\"type\":\"user\",\"cwd\":\"D:/proj\","
                + "\"systemPayload\":{\"hookContext\":{},\"displayText\":\"displayed question\"},"
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"raw model-facing text\"}]}}";

        QwenTranscriptParser.ParsedSession session = parse(record);

        JsonArray blocks = messageAt(session, 0).getAsJsonObject("message").getAsJsonArray("content");
        assertEquals("displayed question", blocks.get(0).getAsJsonObject().get("text").getAsString());
    }

    @Test
    public void emptyPartsFallsBackToMessageContentRecordContentAndRecordText() {
        String messageContent = "{\"uuid\":\"f1\",\"parentUuid\":null,\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"parts\":[],\"content\":\"from message.content\"}}";
        String recordContent = "{\"uuid\":\"f2\",\"parentUuid\":\"f1\",\"type\":\"user\","
                + "\"content\":\"from record.content\","
                + "\"message\":{\"role\":\"user\",\"parts\":[]}}";
        String recordText = "{\"uuid\":\"f3\",\"parentUuid\":\"f2\",\"type\":\"human\","
                + "\"text\":\"from record.text\","
                + "\"message\":{\"role\":\"user\",\"parts\":[]}}";

        QwenTranscriptParser.ParsedSession session = parse(messageContent, recordContent, recordText);

        assertEquals(3, session.messages.size());
        assertEquals("from message.content", firstText(messageAt(session, 0)));
        assertEquals("from record.content", firstText(messageAt(session, 1)));
        assertEquals("from record.text", firstText(messageAt(session, 2)));
    }

    @Test
    public void acceptsHumanTypeAndOmittedTypeWithUserRole() {
        String human = "{\"uuid\":\"t1\",\"parentUuid\":null,\"type\":\"human\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"typed as human\"}]}}";
        String noType = "{\"uuid\":\"t2\",\"parentUuid\":\"t1\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"omitted type, role user\"}]}}";

        QwenTranscriptParser.ParsedSession session = parse(human, noType);

        assertEquals(2, session.messages.size());
        assertEquals("typed as human", firstText(messageAt(session, 0)));
        assertEquals("omitted type, role user", firstText(messageAt(session, 1)));
        assertEquals(0, messageAt(session, 0).get("turnIndex").getAsInt());
        assertEquals(1, messageAt(session, 1).get("turnIndex").getAsInt());
    }

    @Test
    public void stampsTurnIndexAcrossFourConsecutiveTurns() {
        String u0 = "{\"uuid\":\"q0\",\"parentUuid\":null,\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"turn zero\"}]}}";
        String a0 = "{\"uuid\":\"p0\",\"parentUuid\":\"q0\",\"type\":\"assistant\","
                + "\"message\":{\"role\":\"model\",\"parts\":[{\"functionCall\":{\"id\":\"c0\",\"name\":\"Read\",\"args\":{}}}]}}";
        String r0 = "{\"uuid\":\"r0\",\"parentUuid\":\"p0\",\"type\":\"tool_result\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"functionResponse\":{\"id\":\"c0\",\"name\":\"Read\",\"response\":\"ok\"}}]}}";
        String u1 = "{\"uuid\":\"q1\",\"parentUuid\":\"r0\",\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"turn one\"}]}}";
        String a1 = "{\"uuid\":\"p1\",\"parentUuid\":\"q1\",\"type\":\"assistant\","
                + "\"message\":{\"role\":\"model\",\"parts\":[{\"text\":\"answer one\"}]}}";
        String u2 = "{\"uuid\":\"q2\",\"parentUuid\":\"p1\",\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"turn two\"}]}}";
        String a2 = "{\"uuid\":\"p2\",\"parentUuid\":\"q2\",\"type\":\"assistant\","
                + "\"message\":{\"role\":\"model\",\"parts\":[{\"text\":\"answer two\"}]}}";
        String u3 = "{\"uuid\":\"q3\",\"parentUuid\":\"p2\",\"type\":\"user\","
                + "\"message\":{\"role\":\"user\",\"parts\":[{\"text\":\"turn three\"}]}}";
        String a3 = "{\"uuid\":\"p3\",\"parentUuid\":\"q3\",\"type\":\"assistant\","
                + "\"message\":{\"role\":\"model\",\"parts\":[{\"text\":\"answer three\"}]}}";

        QwenTranscriptParser.ParsedSession session = parse(u0, a0, r0, u1, a1, u2, a2, u3, a3);

        assertEquals(9, session.messages.size());
        int[] expected = {0, 0, 0, 1, 1, 2, 2, 3, 3};
        for (int i = 0; i < expected.length; i++) {
            assertEquals("message " + i + " turnIndex", expected[i],
                    messageAt(session, i).get("turnIndex").getAsInt());
        }
    }

    private static String firstText(JsonObject message) {
        return message.getAsJsonObject("message").getAsJsonArray("content")
                .get(0).getAsJsonObject().get("text").getAsString();
    }

    // ===== Ghost follow-up suggestion contract (P1-R2W1-01 / P1-R2W1-02) =====

    private static final String FOLLOWUP_PAYLOAD =
            "{\"sessionId\":\"s1\",\"suggestion\":\"npm test\",\"promptId\":\"p1\"}";

    @Test
    public void followupBridgeUsesContractCommandAndDeduplicatesMarkerPlusJsonTail() throws Exception {
        RecordingDaemonBridge daemon = new RecordingDaemonBridge();
        FollowupTestBridge bridge = new FollowupTestBridge(true);
        installDaemonBridge(bridge, daemon);
        RecordingMessageCallback callback = new RecordingMessageCallback();

        bridge.requestFollowupSuggestion("s1", "D:/proj", "test-model",
                "run the tests", "All green.", callback);

        assertEquals(1, daemon.sendCount);
        assertEquals("qwen.generate_followup_suggestion", daemon.lastMethod);
        assertEquals("s1", daemon.lastParams.get("sessionId").getAsString());
        assertEquals("D:/proj", daemon.lastParams.get("cwd").getAsString());
        assertEquals("test-model", daemon.lastParams.get("model").getAsString());
        assertEquals("run the tests", daemon.lastParams.get("lastUserPrompt").getAsString());
        assertEquals("All green.", daemon.lastParams.get("lastAssistantText").getAsString());

        // qwen-channel.js may emit both the marker line and the JSON result envelope.
        daemon.lastCallback.onLine("[FOLLOWUP_SUGGESTION] " + FOLLOWUP_PAYLOAD);
        daemon.lastCallback.onLine(FOLLOWUP_PAYLOAD);
        daemon.lastCallback.onComplete(true);

        assertEquals(1, callback.events.size());
        assertEquals("followup_suggestion", callback.events.get(0)[0]);
        assertEquals(FOLLOWUP_PAYLOAD, callback.events.get(0)[1]);
    }

    @Test
    public void followupBridgeJsonResultPathStillDeliversAndLegacyOverloadOmitsContext() throws Exception {
        RecordingDaemonBridge daemon = new RecordingDaemonBridge();
        FollowupTestBridge bridge = new FollowupTestBridge(true);
        installDaemonBridge(bridge, daemon);
        RecordingMessageCallback callback = new RecordingMessageCallback();

        bridge.requestFollowupSuggestion("s1", "D:/proj", "test-model", callback);

        assertEquals(1, daemon.sendCount);
        assertEquals("qwen.generate_followup_suggestion", daemon.lastMethod);
        assertFalse(daemon.lastParams.has("lastUserPrompt"));
        assertFalse(daemon.lastParams.has("lastAssistantText"));

        daemon.lastCallback.onLine("{\"suggestion\":\"npm test\",\"promptId\":\"p1\"}");
        daemon.lastCallback.onComplete(true);

        assertEquals(1, callback.events.size());
        assertEquals("followup_suggestion", callback.events.get(0)[0]);
        JsonObject delivered = JsonParser.parseString(callback.events.get(0)[1]).getAsJsonObject();
        assertEquals("s1", delivered.get("sessionId").getAsString());
        assertEquals("npm test", delivered.get("suggestion").getAsString());
        assertEquals("p1", delivered.get("promptId").getAsString());
    }

    @Test
    public void handlerTurnEndRequestsFollowupWithContextAndListenerReceivesAsyncPayloadOnce() throws Exception {
        SessionState state = new SessionState();
        state.setSessionId("s1");
        state.setCwd("D:/proj");
        state.setModel("test-model");
        state.addMessage(new QwenMateSession.Message(QwenMateSession.Message.Type.USER, "run the tests"));
        state.addMessage(new QwenMateSession.Message(QwenMateSession.Message.Type.ASSISTANT, "All green."));

        RecordingDaemonBridge daemon = new RecordingDaemonBridge();
        FollowupTestBridge bridge = new FollowupTestBridge(true);
        installDaemonBridge(bridge, daemon);
        QwenMessageHandler handler = new QwenMessageHandler(state, new CallbackHandler(), bridge);

        List<String> delivered = new ArrayList<>();
        Consumer<String> listener = delivered::add;
        QwenMessageHandler.addFollowupSuggestionListener(listener);
        try {
            handler.onMessage("message_start", "");
            handler.onMessage("stream_start", "");
            handler.onMessage("stream_end", "");
            handler.onComplete(SDKResult.success("done"));

            assertEquals(1, daemon.sendCount);
            assertEquals("qwen.generate_followup_suggestion", daemon.lastMethod);
            assertNotNull(daemon.lastCallback);
            assertEquals("s1", daemon.lastParams.get("sessionId").getAsString());
            assertEquals("run the tests", daemon.lastParams.get("lastUserPrompt").getAsString());
            assertEquals("All green.", daemon.lastParams.get("lastAssistantText").getAsString());

            // A duplicate onComplete in the same turn must not fire a second request.
            handler.onComplete(SDKResult.success("done"));
            assertEquals(1, daemon.sendCount);

            // The async answer arrives after onComplete; the listener must see it once.
            daemon.lastCallback.onLine("[FOLLOWUP_SUGGESTION] " + FOLLOWUP_PAYLOAD);
            daemon.lastCallback.onLine(FOLLOWUP_PAYLOAD);
            daemon.lastCallback.onComplete(true);
            handler.onMessage("followup_suggestion", FOLLOWUP_PAYLOAD);

            assertEquals(1, delivered.size());
            assertEquals(FOLLOWUP_PAYLOAD, delivered.get(0));

            // The next turn resets both gates and may request again.
            handler.onMessage("message_start", "");
            handler.onMessage("stream_start", "");
            handler.onMessage("stream_end", "");
            handler.onComplete(SDKResult.success("done"));
            assertEquals(2, daemon.sendCount);
        } finally {
            QwenMessageHandler.removeFollowupSuggestionListener(listener);
        }
    }

    private static void installDaemonBridge(QwenSDKBridge bridge, DaemonBridge daemon) throws Exception {
        Field field = QwenSDKBridge.class.getDeclaredField("daemonBridge");
        field.setAccessible(true);
        field.set(bridge, daemon);
    }

    private static final class FollowupTestBridge extends QwenSDKBridge {
        private final boolean suggestionEnabled;

        private FollowupTestBridge(boolean suggestionEnabled) {
            this.suggestionEnabled = suggestionEnabled;
        }

        @Override
        public boolean isFollowupSuggestionEnabled() {
            return suggestionEnabled;
        }

        @Override
        public CompletableFuture<JsonObject> getContextUsage(String sessionId, String cwd, String model) {
            return CompletableFuture.completedFuture(new JsonObject());
        }
    }

    private static final class RecordingDaemonBridge extends DaemonBridge {
        private int sendCount;
        private String lastMethod;
        private JsonObject lastParams;
        private DaemonBridge.DaemonOutputCallback lastCallback;

        private RecordingDaemonBridge() {
            super(null, null, null);
        }

        @Override
        public boolean isAlive() {
            return true;
        }

        @Override
        public CompletableFuture<Boolean> sendCommand(String method, JsonObject params,
                                                      DaemonBridge.DaemonOutputCallback callback) {
            sendCount++;
            lastMethod = method;
            lastParams = params;
            lastCallback = callback;
            return CompletableFuture.completedFuture(true);
        }
    }

    private static final class RecordingMessageCallback implements MessageCallback {
        private final List<String[]> events = new ArrayList<>();

        @Override
        public void onMessage(String type, String content) {
            events.add(new String[] {type, content});
        }

        @Override
        public void onError(String error) {
            events.add(new String[] {"error", error});
        }

        @Override
        public void onComplete(SDKResult result) {
            // not under test
        }
    }
}
