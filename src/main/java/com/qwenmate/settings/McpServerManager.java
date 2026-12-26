package com.qwenmate.settings;

import com.qwenmate.bridge.NodeDetector;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.intellij.openapi.diagnostic.Logger;

import java.io.File;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.regex.Pattern;

/**
 * MCP Server Manager.
 * Manages MCP server configurations.
 * <p>
 * Configuration sources are resolved in this order (graceful degradation):
 * <ol>
 *   <li>Qwen Code settings — {@code ~/.qwen/settings.json} ({@code mcpServers}
 *       field) merged with {@code <project>/.qwen/settings.json}. Enable/disable
 *       state lives in {@code mcp.excluded} (Qwen Code's own toggle field) with
 *       the legacy {@code disabledMcpServers} array still honored.</li>
 *   <li>{@code ~/.qwenmate/config.json} (array format, injected reader/writer).</li>
 * </ol>
 * Writes go back to Qwen Code's settings file through ai-bridge's JSONC
 * writer, preserving every unrelated field and comment. Unparseable or
 * read-only config files surface explicit errors instead of silently writing
 * a conflicting legacy file.
 */
public class McpServerManager {
    private static final Logger LOG = Logger.getInstance(McpServerManager.class);

    /** Seam for tests/production: executes one settings-writer op and returns its JSON. */
    interface SettingsWriter {
        String run(String settingsPath, String projectSettingsPath, String payloadJson) throws Exception;
    }

    private final Gson gson;
    private final Function<Void, JsonObject> configReader;
    private final Supplier<String> homeDirSupplier;
    private final SettingsWriter settingsWriter;

    public McpServerManager(
            Gson gson,
            Function<Void, JsonObject> configReader,
            Consumer<JsonObject> configWriter) {
        this(gson, configReader, configWriter, NodeDetector::resolveHomeForFileOps,
                QwenSettingsNodeWriter::run);
    }

    /**
     * Constructor with an injectable home-directory supplier (used by tests to
     * point the manager at a temporary home).
     */
    McpServerManager(
            Gson gson,
            Function<Void, JsonObject> configReader,
            Consumer<JsonObject> configWriter,
            Supplier<String> homeDirSupplier) {
        this(gson, configReader, configWriter, homeDirSupplier, QwenSettingsNodeWriter::run);
    }

    McpServerManager(
            Gson gson,
            Function<Void, JsonObject> configReader,
            Consumer<JsonObject> configWriter,
            Supplier<String> homeDirSupplier,
            SettingsWriter settingsWriter) {
        this.gson = gson;
        this.configReader = configReader;
        this.homeDirSupplier = homeDirSupplier;
        this.settingsWriter = settingsWriter;
    }

    // ============================================================================
    // Paths
    // ============================================================================

    private Path qwenSettingsPath() {
        return Paths.get(homeDirSupplier.get(), ".qwen", "settings.json");
    }

    private static Path qwenProjectSettingsPath(String projectPath) {
        return Paths.get(projectPath, ".qwen", "settings.json");
    }

    // ============================================================================
    // Tolerant JSON file IO
    // ============================================================================

    /**
     * Read a JSON object from a file. Returns null when the file is missing,
     * not a JSON object, or unparseable (logged at warn level). Never throws.
     */
    private static JsonObject readJsonObjectSafe(Path path, String label) {
        File file = path.toFile();
        if (!file.exists()) {
            return null;
        }
        try {
            String raw = Files.readString(path, StandardCharsets.UTF_8);
            JsonElement parsed = JsonParser.parseString(JsoncSanitizer.sanitize(raw));
            if (parsed != null && parsed.isJsonObject()) {
                return parsed.getAsJsonObject();
            }
            LOG.warn("[McpServerManager] " + label + " is not a JSON object, ignoring");
            return null;
        } catch (Exception e) {
            LOG.warn("[McpServerManager] Failed to parse " + label + ": " + e.getMessage());
            return null;
        }
    }

    // ============================================================================
    // Qwen settings helpers
    // ============================================================================

    /**
     * Returns the {@code mcpServers} object of a settings-shaped root, or null
     * when absent or not a JSON object.
     */
    private static JsonObject getMcpServersObject(JsonObject root) {
        if (root == null || !root.has("mcpServers") || !root.get("mcpServers").isJsonObject()) {
            return null;
        }
        return root.getAsJsonObject("mcpServers");
    }

    /**
     * Collect disabled-server entries from a settings-shaped root: Qwen Code's
     * {@code mcp.excluded} (supports {@code *} wildcard patterns) plus the
     * legacy {@code disabledMcpServers} array.
     */
    private static void collectDisabledEntries(JsonObject root, Set<String> into) {
        if (root == null) {
            return;
        }
        if (root.has("mcp") && root.get("mcp").isJsonObject()) {
            JsonObject mcp = root.getAsJsonObject("mcp");
            if (mcp.has("excluded") && mcp.get("excluded").isJsonArray()) {
                for (JsonElement elem : mcp.getAsJsonArray("excluded")) {
                    if (elem.isJsonPrimitive() && !elem.getAsString().isEmpty()) {
                        into.add(elem.getAsString());
                    }
                }
            }
        }
        if (root.has("disabledMcpServers") && root.get("disabledMcpServers").isJsonArray()) {
            for (JsonElement elem : root.getAsJsonArray("disabledMcpServers")) {
                if (elem.isJsonPrimitive() && !elem.getAsString().isEmpty()) {
                    into.add(elem.getAsString());
                }
            }
        }
    }

    /**
     * Whether a server id is disabled by an exclusion entry (exact name or
     * {@code *} wildcard pattern). Mirrors Qwen Code's matchesServerPattern.
     */
    static boolean isExcluded(String serverId, Set<String> excludedEntries) {
        if (excludedEntries.contains(serverId)) {
            return true;
        }
        for (String entry : excludedEntries) {
            if (entry.indexOf('*') >= 0 && wildcardMatches(serverId, entry)) {
                return true;
            }
        }
        return false;
    }

    private static boolean wildcardMatches(String name, String pattern) {
        StringBuilder regex = new StringBuilder();
        for (char c : pattern.toCharArray()) {
            if (c == '*') {
                regex.append(".*");
            } else if (".+?^${}()|[]\\".indexOf(c) >= 0) {
                regex.append('\\').append(c);
            } else {
                regex.append(c);
            }
        }
        return Pattern.compile("^" + regex + "$").matcher(name).matches();
    }

    /** Executes settings-writer-service and turns transport/op failures into IOException. */
    private JsonObject runSettingsWriter(
            String op,
            JsonObject payload,
            String projectPath
    ) throws IOException {
        Path userFile = qwenSettingsPath();
        String projectSettingsPath = projectPath != null
                ? qwenProjectSettingsPath(projectPath).toString()
                : "";
        payload.addProperty("op", op);
        if (projectPath != null) {
            payload.addProperty("projectPath", projectPath);
        }
        String raw;
        try {
            raw = settingsWriter.run(userFile.toString(), projectSettingsPath, gson.toJson(payload));
        } catch (Exception e) {
            throw new IOException("Failed to write Qwen settings: " + e.getMessage(), e);
        }
        JsonObject result;
        try {
            result = JsonParser.parseString(raw).getAsJsonObject();
        } catch (RuntimeException e) {
            throw new IOException("settings writer returned an invalid result: " + raw, e);
        }
        return result;
    }

    private static String writerErrorMessage(JsonObject result, String fallback) {
        String code = result.has("code") && !result.get("code").isJsonNull()
                ? result.get("code").getAsString()
                : "";
        String message = result.has("message") && !result.get("message").isJsonNull()
                ? result.get("message").getAsString()
                : "";
        if (!message.isEmpty()) {
            return code.isEmpty() ? message : code + ": " + message;
        }
        return code.isEmpty() ? fallback : code;
    }

    /**
     * Wrap a raw qwen/claude-style server entry into the GUI shape
     * (id/name/server spec/enabled) used by the webview.
     */
    private static JsonObject toGuiServer(String serverId, JsonObject rawSpec, boolean enabled) {
        JsonObject server = rawSpec.deepCopy();

        // Ensure id and name fields exist
        if (!server.has("id")) {
            server.addProperty("id", serverId);
        }
        if (!server.has("name")) {
            server.addProperty("name", serverId);
        }

        // Wrap type, command, args, env, etc. into the server field
        if (!server.has("server")) {
            JsonObject serverSpec = new JsonObject();

            // Copy all fields to the server spec (except special fields)
            Set<String> excludedFields = new HashSet<>();
            excludedFields.add("id");
            excludedFields.add("name");
            excludedFields.add("enabled");
            excludedFields.add("apps");
            excludedFields.add("server");

            for (String key : server.keySet()) {
                if (!excludedFields.contains(key)) {
                    serverSpec.add(key, server.get(key));
                }
            }

            server.add("server", serverSpec);
        }

        server.addProperty("enabled", enabled);
        return server;
    }

    /**
     * Read all MCP servers from the Qwen Code settings layout
     * (~/.qwen/settings.json + <project>/.qwen/settings.json).
     *
     * @return the GUI-shaped server list, or null when the qwen source is
     *         unavailable/invalid so callers can fall back to legacy sources.
     */
    private List<JsonObject> readQwenSettingsServers(String projectPath) {
        Path userFile = qwenSettingsPath();
        JsonObject userRoot = readJsonObjectSafe(userFile, "~/.qwen/settings.json");
        JsonObject projectRoot = projectPath != null
                ? readJsonObjectSafe(qwenProjectSettingsPath(projectPath), "<project>/.qwen/settings.json")
                : null;

        if (userRoot == null && projectRoot == null) {
            return null;
        }

        JsonObject userServers = getMcpServersObject(userRoot);
        JsonObject projectServers = getMcpServersObject(projectRoot);
        if (userServers == null && projectServers == null) {
            // Settings exist but carry no usable mcpServers block — let the
            // caller try the legacy source before showing an empty list.
            return null;
        }

        // Project entries override user entries with the same name.
        JsonObject mergedServers = new JsonObject();
        if (userServers != null) {
            for (String key : userServers.keySet()) {
                mergedServers.add(key, userServers.get(key));
            }
        }
        if (projectServers != null) {
            for (String key : projectServers.keySet()) {
                mergedServers.add(key, projectServers.get(key));
            }
        }

        Set<String> disabledEntries = new HashSet<>();
        collectDisabledEntries(userRoot, disabledEntries);
        collectDisabledEntries(projectRoot, disabledEntries);

        List<JsonObject> result = new ArrayList<>();
        for (String serverId : mergedServers.keySet()) {
            JsonElement serverElem = mergedServers.get(serverId);
            if (serverElem.isJsonObject()) {
                boolean enabled = !isExcluded(serverId, disabledEntries);
                result.add(toGuiServer(serverId, serverElem.getAsJsonObject(), enabled));
            }
        }

        LOG.info("[McpServerManager] Loaded " + result.size()
                + " MCP servers from qwen settings (excluded: " + disabledEntries.size() + ")");
        return result;
    }

    // ============================================================================
    // Public API
    // ============================================================================

    /**
     * Get all MCP servers.
     * Reads from ~/.qwen/settings.json first (Qwen Code settings), falling back
     * to ~/.qwenmate/config.json.
     * <p>
     * Note: global and project-level disabled lists are merged.
     */
    public List<JsonObject> getMcpServers() throws IOException {
        return getMcpServersWithProjectPath(null);
    }

    /**
     * Get all MCP servers (with project path support).
     * Merges global and project-level mcpServers; project-level servers override global ones with the same name.
     *
     * @param projectPath the project path, used to read project-level MCP configuration
     */
    public List<JsonObject> getMcpServersWithProjectPath(String projectPath) throws IOException {
        // 1. Qwen Code settings (~/.qwen/settings.json + <project>/.qwen/settings.json)
        List<JsonObject> qwenResult = readQwenSettingsServers(projectPath);
        if (qwenResult != null) {
            return qwenResult;
        }

        List<JsonObject> result = new ArrayList<>();

        // 2. Fall back to ~/.qwenmate/config.json (array format)
        JsonObject config = configReader.apply(null);
        if (config.has("mcpServers")) {
            JsonArray servers = config.getAsJsonArray("mcpServers");
            for (JsonElement elem : servers) {
                if (elem.isJsonObject()) {
                    result.add(elem.getAsJsonObject());
                }
            }
        }

        LOG.info("[McpServerManager] Loaded " + result.size() + " MCP servers from ~/.qwenmate/config.json");
        return result;
    }

    /**
     * Upsert (update or insert) an MCP server.
     * Prefers updating ~/.qwen/settings.json (Qwen Code settings), falling
     * back to ~/.qwenmate/config.json.
     */
    public void upsertMcpServer(JsonObject server) throws IOException {
        upsertMcpServer(server, null);
    }

    /**
     * Upsert (update or insert) an MCP server (with project path support).
     *
     * @param projectPath the project path, used to update project-level exclusion state
     *                    (global and project-level disabled lists are merged by readers)
     */
    public void upsertMcpServer(JsonObject server, String projectPath) throws IOException {
        if (!server.has("id")) {
            throw new IllegalArgumentException("Server must have an id");
        }

        String serverId = server.get("id").getAsString();
        JsonObject payload = new JsonObject();
        payload.add("server", server.deepCopy());
        JsonObject result = runSettingsWriter("upsertMcpServer", payload, projectPath);
        if (!result.has("ok") || !result.get("ok").getAsBoolean()) {
            throw new IOException(writerErrorMessage(result, "Failed to save MCP server"));
        }
        LOG.info("[McpServerManager] Upserted MCP server: " + serverId
                + " (projectPath: " + (projectPath != null ? projectPath : "(global)") + ")");
    }

    /**
     * Delete an MCP server from Qwen Code settings.
     *
     * @return true when a server was removed, false when it did not exist
     * @throws IOException when the settings file is unreadable, corrupt or read-only
     */
    public boolean deleteMcpServer(String serverId) throws IOException {
        JsonObject payload = new JsonObject();
        payload.addProperty("id", serverId);
        JsonObject result = runSettingsWriter("deleteMcpServer", payload, null);
        if (!result.has("ok") || !result.get("ok").getAsBoolean()) {
            if (result.has("code") && !result.get("code").isJsonNull()
                    && "server_not_found".equals(result.get("code").getAsString())) {
                return false;
            }
            throw new IOException(writerErrorMessage(result, "Failed to delete MCP server"));
        }
        boolean removed = result.has("removed") && result.get("removed").getAsBoolean();
        if (removed) {
            LOG.info("[McpServerManager] Deleted MCP server: " + serverId);
        }
        return removed;
    }

    /**
     * Validate MCP server configuration.
     */
    public Map<String, Object> validateMcpServer(JsonObject server) {
        List<String> errors = new ArrayList<>();

        if (!server.has("name") || server.get("name").getAsString().isEmpty()) {
            errors.add("Server name must not be empty");
        }

        if (server.has("server")) {
            JsonObject serverSpec = server.getAsJsonObject("server");
            String type = serverSpec.has("type") ? serverSpec.get("type").getAsString() : "stdio";

            if ("stdio".equals(type)) {
                if (!serverSpec.has("command") || serverSpec.get("command").getAsString().isEmpty()) {
                    errors.add("Command must not be empty");
                }
            } else if ("http".equals(type) || "sse".equals(type)) {
                if (!serverSpec.has("url") || serverSpec.get("url").getAsString().isEmpty()) {
                    errors.add("URL must not be empty");
                } else {
                    String url = serverSpec.get("url").getAsString();
                    try {
                        new URI(url).toURL();
                    } catch (Exception e) {
                        errors.add("Invalid URL format");
                    }
                }
            } else {
                errors.add("Unsupported connection type: " + type);
            }
        } else {
            errors.add("Missing server configuration details");
        }

        Map<String, Object> result = new HashMap<>();
        result.put("valid", errors.isEmpty());
        result.put("errors", errors);
        return result;
    }
}
