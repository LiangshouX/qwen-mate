package com.qwenmate.provider.qwen;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.intellij.openapi.diagnostic.Logger;

import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.file.attribute.FileTime;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Incremental tail reader for one Qwen Code session transcript.
 *
 * <p>Qwen Code appends JSONL records while a turn is running: each assistant segment
 * (including {@code tool_use} blocks) and each {@code tool_result} lands as a complete
 * record shortly after the CLI produces it. The cursor follows those appends without
 * re-reading the whole transcript, converts each new record with the same rules as
 * {@link QwenTranscriptParser}, and reports whether the trailing turn still looks
 * unfinished.</p>
 *
 * <p>Anything the linear-append assumption cannot handle (file rotation/truncation,
 * rewind to another branch, fragmented records sharing a uuid) sets
 * {@link PollResult#resetRequired}; the caller then reloads the latest history page
 * and opens a fresh cursor at the current end of the file.</p>
 */
public final class QwenTranscriptLiveCursor {

    private static final Logger LOG = Logger.getInstance(QwenTranscriptLiveCursor.class);
    private static final long MAX_POLL_BYTES = 8L * 1024 * 1024;
    private static final int TAIL_SCAN_BYTES = 256 * 1024;
    private static final int RECENT_UUID_LIMIT = 64;
    private static final String TURN_ATTEMPT = "turn_attempt";
    private static final String TURN_RESULT = "turn_result";

    /** Result of one poll: newly converted messages and the detected turn state. */
    public static final class PollResult {
        public final List<JsonObject> newMessages;
        public final boolean resetRequired;
        public final boolean turnRunning;

        PollResult(List<JsonObject> newMessages, boolean resetRequired, boolean turnRunning) {
            this.newMessages = newMessages;
            this.resetRequired = resetRequired;
            this.turnRunning = turnRunning;
        }
    }

    private final Path file;
    private final Map<String, Deque<String>> pendingToolCallIdsByName = new HashMap<>();
    private final Set<String> recentUuids = new LinkedHashSet<>();
    private long offset;
    private FileTime lastModified;
    private Object fileKey;
    private String lastRecordUuid;
    private String lastConversationRecordUuid;
    private boolean chainExpected;
    private boolean structuralIncomplete;
    private String lastMarkerEvent;
    private boolean markerAfterLastMessage;

    private QwenTranscriptLiveCursor(Path file) {
        this.file = file;
    }

    /**
     * Open a cursor positioned at the current complete end of {@code file}.
     *
     * @param trailingTurnIncompleteHint whether the already-loaded latest page ends
     *                                   mid-turn (from the history snapshot)
     */
    public static QwenTranscriptLiveCursor openAtEnd(Path file, boolean trailingTurnIncompleteHint) throws IOException {
        BasicFileAttributes attrs = Files.readAttributes(file, BasicFileAttributes.class);
        QwenTranscriptLiveCursor cursor = new QwenTranscriptLiveCursor(file);
        cursor.fileKey = attrs.fileKey();
        cursor.lastModified = attrs.lastModifiedTime();
        cursor.structuralIncomplete = trailingTurnIncompleteHint;
        long size = attrs.size();
        long completeEnd = cursor.completeEndOffset(size);
        cursor.offset = completeEnd;
        cursor.scanTailBaseline(Math.max(0L, completeEnd - TAIL_SCAN_BYTES), completeEnd, size > completeEnd);
        return cursor;
    }

    /** Last complete conversation record uuid observed by the baseline scan, or null. */
    public String getLastConversationRecordUuid() {
        return lastConversationRecordUuid;
    }

    /** Last record uuid (including system records) used for chain validation, or null. */
    public String getLastRecordUuid() {
        return lastRecordUuid;
    }

    /** Current file offset (byte position after the last complete consumed line). */
    public long getOffset() {
        return offset;
    }

    /** Whether the trailing turn currently appears unfinished. */
    public boolean isTurnRunning() {
        if (markerAfterLastMessage && lastMarkerEvent != null) {
            return TURN_ATTEMPT.equals(lastMarkerEvent);
        }
        return structuralIncomplete;
    }

    /** Read and convert any newly appended complete records. */
    public PollResult poll() {
        try {
            BasicFileAttributes attrs = Files.readAttributes(file, BasicFileAttributes.class);
            Object currentKey = attrs.fileKey();
            if (fileKey != null && currentKey != null && !fileKey.equals(currentKey)) {
                return resetResult();
            }
            long size = attrs.size();
            if (size < offset) {
                return resetResult();
            }
            if (size == offset) {
                lastModified = attrs.lastModifiedTime();
                return new PollResult(List.of(), false, isTurnRunning());
            }
            long delta = size - offset;
            if (delta > MAX_POLL_BYTES) {
                return resetResult();
            }
            byte[] chunk = new byte[(int) delta];
            try (RandomAccessFile raf = new RandomAccessFile(file.toFile(), "r")) {
                raf.seek(offset);
                raf.readFully(chunk);
            }
            int lastNewline = -1;
            for (int i = chunk.length - 1; i >= 0; i--) {
                if (chunk[i] == '\n') {
                    lastNewline = i;
                    break;
                }
            }
            if (lastNewline < 0) {
                // A record is still being written; leave the partial bytes for the next poll.
                return new PollResult(List.of(), false, isTurnRunning());
            }
            int consumed = lastNewline + 1;
            String text = new String(chunk, 0, consumed, StandardCharsets.UTF_8);
            offset += consumed;
            lastModified = attrs.lastModifiedTime();
            List<JsonObject> newMessages = new ArrayList<>();
            if (processLines(text, newMessages)) {
                return resetResult();
            }
            return new PollResult(newMessages, false, isTurnRunning());
        } catch (IOException e) {
            LOG.debug("[QwenTranscriptLiveCursor] Poll failed for " + file + ": " + e.getMessage());
            return resetResult();
        }
    }

    private PollResult resetResult() {
        return new PollResult(List.of(), true, false);
    }

    /**
     * Process complete lines. Returns true when the file no longer matches the
     * linear append chain this cursor was following.
     */
    private boolean processLines(String text, List<JsonObject> newMessages) {
        int start = 0;
        int length = text.length();
        while (start < length) {
            int end = text.indexOf('\n', start);
            if (end < 0) {
                end = length;
            }
            String line = text.substring(start, end);
            if (line.endsWith("\r")) {
                line = line.substring(0, line.length() - 1);
            }
            start = end + 1;
            if (line.isBlank()) {
                continue;
            }
            JsonObject record = QwenTranscriptParser.tryParseRecord(line);
            if (record == null || QwenTranscriptParser.isSidechain(record)) {
                continue;
            }
            String type = QwenTranscriptParser.getString(record, "type");
            String uuid = QwenTranscriptParser.getString(record, "uuid");
            if (uuid != null && !uuid.isBlank()) {
                if (recentUuids.contains(uuid)) {
                    return true;
                }
                if (chainExpected && lastRecordUuid != null) {
                    String parentUuid = QwenTranscriptParser.getString(record, "parentUuid");
                    if (parentUuid == null || !parentUuid.equals(lastRecordUuid)) {
                        return true;
                    }
                }
            }
            if ("system".equals(type)) {
                handleSystemRecord(record);
                rememberRecordUuid(uuid);
                continue;
            }
            String effectiveType = QwenTranscriptParser.effectiveRecordType(record);
            if (!"user".equals(effectiveType)
                    && !"assistant".equals(effectiveType)
                    && !"tool_result".equals(effectiveType)) {
                rememberRecordUuid(uuid);
                continue;
            }
            List<JsonObject> converted = QwenTranscriptParser.convertRecord(record, pendingToolCallIdsByName);
            if (!converted.isEmpty()) {
                newMessages.addAll(converted);
                markerAfterLastMessage = false;
                structuralIncomplete = !isFinalAssistantTextMessage(converted.get(converted.size() - 1));
            }
            if (uuid != null && !uuid.isBlank()) {
                lastConversationRecordUuid = uuid;
                if (QwenTranscriptParser.getString(record, "parentUuid") != null) {
                    chainExpected = true;
                }
            }
            rememberRecordUuid(uuid);
        }
        return false;
    }

    private void handleSystemRecord(JsonObject record) {
        String subtype = QwenTranscriptParser.getString(record, "subtype");
        if (TURN_ATTEMPT.equals(subtype) || TURN_RESULT.equals(subtype)) {
            lastMarkerEvent = subtype;
            markerAfterLastMessage = true;
        }
    }

    private void rememberRecordUuid(String uuid) {
        if (uuid == null || uuid.isBlank()) {
            return;
        }
        lastRecordUuid = uuid;
        recentUuids.add(uuid);
        if (recentUuids.size() > RECENT_UUID_LIMIT) {
            var iterator = recentUuids.iterator();
            if (iterator.hasNext()) {
                iterator.next();
                iterator.remove();
            }
        }
    }

    /**
     * Locate the byte offset after the last complete line. A trailing line without
     * a newline is only treated as complete when it already parses as JSON.
     */
    private long completeEndOffset(long size) throws IOException {
        if (size <= 0) {
            return 0;
        }
        try (RandomAccessFile raf = new RandomAccessFile(file.toFile(), "r")) {
            raf.seek(size - 1);
            if (raf.read() == '\n') {
                return size;
            }
            long scanStart = Math.max(0L, size - TAIL_SCAN_BYTES);
            int len = (int) (size - scanStart);
            byte[] tail = new byte[len];
            raf.seek(scanStart);
            raf.readFully(tail);
            int lastNewline = -1;
            for (int i = len - 1; i >= 0; i--) {
                if (tail[i] == '\n') {
                    lastNewline = i;
                    break;
                }
            }
            int lastLineStart = lastNewline + 1;
            if (lastLineStart < len) {
                String lastLine = new String(tail, lastLineStart, len - lastLineStart, StandardCharsets.UTF_8);
                if (lastLine.endsWith("\r")) {
                    lastLine = lastLine.substring(0, lastLine.length() - 1);
                }
                if (!lastLine.isBlank() && QwenTranscriptParser.tryParseRecord(lastLine) != null) {
                    return size;
                }
            }
            if (lastNewline >= 0) {
                return scanStart + lastNewline + 1;
            }
            // The tail window held no newline; scan back in chunks for the previous boundary.
            long cursor = scanStart;
            while (cursor > 0) {
                long chunkStart = Math.max(0L, cursor - TAIL_SCAN_BYTES);
                int chunkLen = (int) (cursor - chunkStart);
                byte[] bytes = new byte[chunkLen];
                raf.seek(chunkStart);
                raf.readFully(bytes);
                for (int i = chunkLen - 1; i >= 0; i--) {
                    if (bytes[i] == '\n') {
                        return chunkStart + i + 1;
                    }
                }
                cursor = chunkStart;
            }
            return 0;
        }
    }

    /**
     * Read the final complete records to seed chain validation, uuid dedup and
     * turn-marker state without loading the entire transcript.
     */
    private void scanTailBaseline(long scanStart, long endOffset, boolean fileHasPartialTail) throws IOException {
        if (endOffset <= scanStart) {
            return;
        }
        byte[] bytes = new byte[(int) (endOffset - scanStart)];
        try (RandomAccessFile raf = new RandomAccessFile(file.toFile(), "r")) {
            raf.seek(scanStart);
            raf.readFully(bytes);
        }
        String text = new String(bytes, StandardCharsets.UTF_8);
        int start = 0;
        if (scanStart > 0) {
            int firstNewline = text.indexOf('\n');
            if (firstNewline < 0) {
                return;
            }
            start = firstNewline + 1;
        }
        int length = text.length();
        while (start < length) {
            int end = text.indexOf('\n', start);
            if (end < 0) {
                end = length;
            }
            String line = text.substring(start, end);
            if (line.endsWith("\r")) {
                line = line.substring(0, line.length() - 1);
            }
            start = end + 1;
            if (line.isBlank()) {
                continue;
            }
            JsonObject record = QwenTranscriptParser.tryParseRecord(line);
            if (record == null || QwenTranscriptParser.isSidechain(record)) {
                continue;
            }
            String uuid = QwenTranscriptParser.getString(record, "uuid");
            String type = QwenTranscriptParser.getString(record, "type");
            if ("system".equals(type)) {
                handleSystemRecord(record);
                rememberRecordUuid(uuid);
                continue;
            }
            String effectiveType = QwenTranscriptParser.effectiveRecordType(record);
            if (!"user".equals(effectiveType)
                    && !"assistant".equals(effectiveType)
                    && !"tool_result".equals(effectiveType)) {
                rememberRecordUuid(uuid);
                continue;
            }
            markerAfterLastMessage = false;
            if (uuid != null && !uuid.isBlank()) {
                lastConversationRecordUuid = uuid;
                if (QwenTranscriptParser.getString(record, "parentUuid") != null) {
                    chainExpected = true;
                }
            }
            rememberRecordUuid(uuid);
        }
        if (fileHasPartialTail) {
            LOG.debug("[QwenTranscriptLiveCursor] Ignoring in-flight trailing line while opening cursor");
        }
    }

    /**
     * Whether a converted Claude-template message closes a turn: an assistant
     * message with visible text and no tool_use block.
     */
    public static boolean isFinalAssistantTextMessage(JsonObject message) {
        if (message == null || !"assistant".equals(QwenTranscriptParser.getString(message, "type"))) {
            return false;
        }
        JsonObject inner = QwenTranscriptParser.getObject(message, "message");
        if (inner == null) {
            inner = message;
        }
        JsonElement content = inner.get("content");
        if (content == null || !content.isJsonArray()) {
            return false;
        }
        boolean hasVisibleText = false;
        for (JsonElement element : content.getAsJsonArray()) {
            if (!element.isJsonObject()) {
                continue;
            }
            JsonObject block = element.getAsJsonObject();
            String blockType = QwenTranscriptParser.getString(block, "type");
            if ("tool_use".equals(blockType)) {
                return false;
            }
            if ("text".equals(blockType)) {
                String text = QwenTranscriptParser.getString(block, "text");
                if (text != null && !text.trim().isEmpty()) {
                    hasVisibleText = true;
                }
            }
        }
        return hasVisibleText;
    }

    /** Whether the given trailing converted message leaves its turn unfinished. */
    public static boolean isTrailingMessageIncomplete(JsonObject lastMessage) {
        if (lastMessage == null) {
            return false;
        }
        return !isFinalAssistantTextMessage(lastMessage);
    }
}
