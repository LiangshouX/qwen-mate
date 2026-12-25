package com.qwenmate.session;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class MessageParserCommandFilterTest {

    @Test
    public void keepsLongHumanPromptContainingCliCommandTagsInProse() {
        MessageParser parser = new MessageParser();
        String prompt = "请帮我排查历史消息被吞的问题：为什么正文里出现 "
                + "<command-args> 或者 <local-command-stdout> 这样的标签片段时，"
                + "整个提问会被 shouldFilterCommandMessage 当作 CLI 合成命令回显过滤掉？"
                + "我希望保留包含 <command-name> 讨论内容的真实用户提问。";

        QwenMateSession.Message parsed = parser.parseServerMessage(
                userMessageWithTextContent(prompt));

        assertNotNull(parsed);
        assertEquals(QwenMateSession.Message.Type.USER, parsed.type);
        assertEquals(prompt, parsed.content);
    }

    @Test
    public void keepsHumanPromptStartingWithQuotedCliTagFollowedByProse() {
        MessageParser parser = new MessageParser();
        String prompt = "<command-args> 后面跟着的是我自己的问题，不是命令行回显，请务必保留这段文本。";

        QwenMateSession.Message parsed = parser.parseServerMessage(
                userMessageWithTextContent(prompt));

        assertNotNull(parsed);
        assertEquals(prompt, parsed.content);
    }

    @Test
    public void keepsHumanPromptWithUnclosedCommandTagMention() {
        MessageParser parser = new MessageParser();
        String prompt = "如何解析 <local-command-stdout> 这种没有闭合标签的流式文本？";

        QwenMateSession.Message parsed = parser.parseServerMessage(
                userMessageWithTextContent(prompt));

        assertNotNull(parsed);
        assertEquals(prompt, parsed.content);
    }

    @Test
    public void filtersPureCliSyntheticCommandFrame() {
        MessageParser parser = new MessageParser();

        assertNull(parser.parseServerMessage(
                userMessageWithTextContent("<command-name>/clear</command-name>")));
        assertNull(parser.parseServerMessage(
                userMessageWithTextContent("  <local-command-stdout>Cleared conversation</local-command-stdout>\n")));
        assertNull(parser.parseServerMessage(
                userMessageWithTextContent("<command-name>/compact</command-name>"
                        + "<command-args></command-args>")));
    }

    @Test
    public void filtersConcatenatedMultiFrameCliSyntheticOutput() {
        MessageParser parser = new MessageParser();
        String multiFrame = "<command-name>/model</command-name>\n"
                + "<local-command-stdout>Switched to model m</local-command-stdout>\n"
                + "<local-command-caveat>Caveat: synthesized output</local-command-caveat>";

        assertNull(parser.parseServerMessage(userMessageWithTextContent(multiFrame)));
    }

    @Test
    public void filtersCliFrameWrappedInArrayContentBlocks() {
        MessageParser parser = new MessageParser();

        JsonObject message = new JsonObject();
        JsonArray content = new JsonArray();
        JsonObject block = new JsonObject();
        block.addProperty("type", "text");
        block.addProperty("text", "<local-command-stderr>command failed</local-command-stderr>");
        content.add(block);
        message.add("content", content);
        JsonObject raw = new JsonObject();
        raw.addProperty("type", "user");
        raw.add("message", message);

        assertNull(parser.parseServerMessage(raw));
    }

    @Test
    public void keepsAssistantMessageMentioningCliCommandTags() {
        MessageParser parser = new MessageParser();
        String content = "示例：<command-name>/clear</command-name> 是 CLI 合成帧，不是人类提问。";

        JsonObject message = new JsonObject();
        message.addProperty("content", content);
        JsonObject raw = new JsonObject();
        raw.addProperty("type", "assistant");
        raw.add("message", message);

        QwenMateSession.Message parsed = parser.parseServerMessage(raw);

        assertNotNull(parsed);
        assertEquals(QwenMateSession.Message.Type.ASSISTANT, parsed.type);
        assertTrue(parsed.content.contains("<command-name>/clear</command-name>"));
    }

    @Test
    public void exposesExactFrameBoundaryHelperForRegressionCases() {
        assertTrue(MessageParser.isCliSyntheticCommandFrame("<command-name>/clear</command-name>"));
        assertTrue(MessageParser.isCliSyntheticCommandFrame(
                "<command-name>/x</command-name><local-command-stdout>ok</local-command-stdout>"));
        assertEquals(false, MessageParser.isCliSyntheticCommandFrame(
                "检查 <command-args> 解析逻辑"));
        assertEquals(false, MessageParser.isCliSyntheticCommandFrame(
                "<command-name>/clear</command-name> 这是一段追加的人类说明"));
        assertEquals(false, MessageParser.isCliSyntheticCommandFrame(
                "<command-args>未闭合的标签"));
    }

    private static JsonObject userMessageWithTextContent(String content) {
        JsonObject message = new JsonObject();
        message.addProperty("content", content);
        JsonObject raw = new JsonObject();
        raw.addProperty("type", "user");
        raw.add("message", message);
        return raw;
    }
}
