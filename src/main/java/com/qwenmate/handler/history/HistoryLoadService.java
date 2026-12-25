package com.qwenmate.handler.history;

import com.qwenmate.bridge.NodeDetector;
import com.qwenmate.handler.NodeJsServiceCaller;
import com.qwenmate.handler.core.HandlerContext;

import com.qwenmate.cache.SessionIndexCache;
import com.qwenmate.cache.SessionIndexManager;
import com.qwenmate.provider.qwen.QwenHistoryReader;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.diagnostic.Logger;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.concurrent.CompletableFuture;

/**
 * Service for loading and enhancing history data.
 * Handles loading history records, deep search (cache clear + reload),
 * and enriching data with favorites and custom titles.
 */
class HistoryLoadService {

    private static final Logger LOG = Logger.getInstance(HistoryLoadService.class);

    private final HandlerContext context;
    private final HistoryLocalMetadataStore metadataStore;

    HistoryLoadService(HandlerContext context, NodeJsServiceCaller nodeJsServiceCaller) {
        this(context, nodeJsServiceCaller, HistoryLocalMetadataStore.getInstance());
    }

    /** Test seam: injects an isolated metadata store; no Node.js caller is retained. */
    HistoryLoadService(HandlerContext context, NodeJsServiceCaller nodeJsServiceCaller,
                       HistoryLocalMetadataStore metadataStore) {
        this.context = context;
        // nodeJsServiceCaller is kept only for constructor compatibility with HistoryHandler;
        // history loading merges favorites/titles in-process without spawning Node.js.
        this.metadataStore = metadataStore;
    }

    /**
     * Load and inject history data into the frontend (including favorite info).
     *
     * @param provider the provider identifier ("qwen")
     */
    void handleLoadHistoryData(String provider) {
        CompletableFuture.runAsync(() -> {
            LOG.info("[HistoryHandler] ========== 开始加载历史数据 ========== provider=" + provider);

            try {
                String historyJson;

                // Get current project path
                String rawPath = context.resolveEffectiveWorkingDirectory();
                String nodePath = NodeDetector.getInstance().getCachedNodePath();
                String projectPath = NodeDetector.isWslPath(nodePath) ? NodeDetector.convertToWslPath(rawPath) : rawPath;
                if (projectPath == null) {
                    LOG.warn("[HistoryHandler] Project base path is null");
                    return;
                }

                // Read the on-disk qwen transcripts for the effective working directory
                LOG.info("[HistoryHandler] 使用 QwenHistoryReader 读取 qwen 会话 (项目: " + projectPath + ")");
                historyJson = new QwenHistoryReader().getSessionsForProjectAsJson(projectPath);
                LOG.info("[HistoryHandler] QwenHistoryReader 返回的 JSON 长度: " + historyJson.length());

                // Load favorite data and merge into history data
                String enhancedJson = enhanceHistoryWithFavorites(historyJson, provider);
                LOG.info("[HistoryHandler] enhanceHistoryWithFavorites 完成，JSON 长度: " + enhancedJson.length());

                // Load custom titles and merge into history data
                String finalJson = enhanceHistoryWithTitles(enhancedJson);
                LOG.info("[HistoryHandler] enhanceHistoryWithTitles 完成，JSON 长度: " + finalJson.length());

                // Use Base64 encoding to avoid JavaScript string escaping issues
                String base64Json = Base64.getEncoder().encodeToString(finalJson.getBytes(StandardCharsets.UTF_8));
                LOG.info("[HistoryHandler] Base64 编码完成，长度: " + base64Json.length());

                ApplicationManager.getApplication().invokeLater(() -> {
                    String jsCode = "console.log('[Backend->Frontend] Starting to inject history data');" +
                                            "if (window.setHistoryData) { " +
                                            "  try { " +
                                            "    var base64Str = '" + base64Json + "'; " +
                                            "    console.log('[Backend->Frontend] Base64 length:', base64Str.length); " +
                                            // Use TextDecoder to properly decode UTF-8 Base64 strings (avoid garbled non-ASCII characters)
                                            "    var binaryStr = atob(base64Str); " +
                                            "    var bytes = new Uint8Array(binaryStr.length); " +
                                            "    for (var i = 0; i < binaryStr.length; i++) { bytes[i] = binaryStr.charCodeAt(i); } " +
                                            "    var jsonStr = new TextDecoder('utf-8').decode(bytes); " +
                                            "    console.log('[Backend->Frontend] Decoded JSON length:', jsonStr.length); " +
                                            "    var data = JSON.parse(jsonStr); " +
                                            "    console.log('[Backend->Frontend] Parsed data, sessions:', data.sessions ? data.sessions.length : 0); " +
                                            "    window.setHistoryData(data); " +
                                            "    console.log('[Backend->Frontend] setHistoryData called successfully'); " +
                                            "  } catch(e) { " +
                                            "    console.error('[Backend->Frontend] Failed to parse/set history data:', e); " +
                                            "    window.setHistoryData({ success: false, error: '解析历史数据失败: ' + e.message }); " +
                                            "  } " +
                                            "} else { " +
                                            "  console.error('[Backend->Frontend] setHistoryData not available!'); " +
                                            "}";

                    context.executeJavaScriptQueued(jsCode);
                    LOG.info("[HistoryHandler] JavaScript 代码已注入");
                });

            } catch (Exception e) {
                LOG.error("[HistoryHandler] 加载历史数据失败: " + e.getMessage(), e);

                ApplicationManager.getApplication().invokeLater(() -> {
                    String errorMsg = context.escapeJs(e.getMessage() != null ? e.getMessage() : "未知错误");
                    String jsCode = "if (window.setHistoryData) { " +
                                            "  window.setHistoryData({ success: false, error: '" + errorMsg + "' }); " +
                                            "}";
                    context.executeJavaScriptQueued(jsCode);
                });
            }
        });
    }

    /**
     * Deep search history records.
     * Clears cache and reloads complete history from the file system.
     *
     * @param provider the provider identifier ("qwen")
     */
    void handleDeepSearchHistory(String provider) {
        String rawPath = context.resolveEffectiveWorkingDirectory();
        String nodePath = NodeDetector.getInstance().getCachedNodePath();
        String projectPath = NodeDetector.isWslPath(nodePath) ? NodeDetector.convertToWslPath(rawPath) : rawPath;
        LOG.info("[HistoryHandler] ========== 开始深度搜索 ========== provider=" + provider);

        try {
            if (projectPath != null) {
                // Drop both the in-memory cache and the durable qwen session index so
                // the reload below re-parses transcripts from disk.
                SessionIndexCache.getInstance().clearProject(projectPath);
                SessionIndexManager.getInstance().clearProjectIndex(provider, projectPath);
            }

            LOG.info("[HistoryHandler] 缓存清理完成，开始重新加载历史数据...");

        } catch (Exception e) {
            LOG.warn("[HistoryHandler] 清理缓存时出错（继续加载）: " + e.getMessage());
        }

        // 3. Reload history data (using existing method)
        handleLoadHistoryData(provider);
    }

    /**
     * Enhance history data: add favorite info to each session.
     * Favorites are read in-process through {@link HistoryLocalMetadataStore}
     * (mtime+size cached), never through a Node.js subprocess.
     */
    String enhanceHistoryWithFavorites(String historyJson, String currentProvider) {
        try {
            // Load favorite data (pure Java, zero subprocesses)
            JsonObject favorites = metadataStore.loadFavorites();

            // Parse history data
            JsonObject history = new Gson().fromJson(historyJson, JsonObject.class);
            if (history == null) {
                return historyJson;
            }

            // Add favorite info and provider info to each session
            if (history.has("sessions") && history.get("sessions").isJsonArray()) {
                JsonArray sessions = history.getAsJsonArray("sessions");
                for (int i = 0; i < sessions.size(); i++) {
                    JsonElement sessionElement = sessions.get(i);
                    if (!sessionElement.isJsonObject()) {
                        continue;
                    }
                    JsonObject session = sessionElement.getAsJsonObject();
                    String sessionId = stringMember(session, "sessionId");

                    // Add provider info
                    session.addProperty("provider", currentProvider);

                    JsonElement favoriteElement = sessionId != null ? favorites.get(sessionId) : null;
                    if (favoriteElement != null && !favoriteElement.isJsonNull()) {
                        session.addProperty("isFavorited", true);
                        if (favoriteElement.isJsonObject()) {
                            Long favoritedAt = longMember(favoriteElement.getAsJsonObject(), "favoritedAt");
                            if (favoritedAt != null) {
                                session.addProperty("favoritedAt", favoritedAt);
                            }
                        }
                    } else {
                        session.addProperty("isFavorited", false);
                    }
                }
            }

            // Also expose the whole favorites map at the top level (legacy contract)
            history.add("favorites", favorites);

            return new Gson().toJson(history);

        } catch (Exception e) {
            LOG.warn("[HistoryHandler] 增强历史数据失败，返回原始数据: " + e.getMessage());
            return historyJson;
        }
    }

    /**
     * Enhance history data: backfill session titles from the local title store with
     * priority {@code customTitle > aiTitle > original title}. Only a non-blank
     * {@code customTitle} marks the session as {@code hasCustomTitle = true}.
     */
    String enhanceHistoryWithTitles(String historyJson) {
        try {
            // Load title data (pure Java, zero subprocesses)
            JsonObject titles = metadataStore.loadTitles();

            // Parse history data
            JsonObject history = new Gson().fromJson(historyJson, JsonObject.class);
            if (history == null) {
                return historyJson;
            }

            if (history.has("sessions") && history.get("sessions").isJsonArray()) {
                JsonArray sessions = history.getAsJsonArray("sessions");
                for (int i = 0; i < sessions.size(); i++) {
                    JsonElement sessionElement = sessions.get(i);
                    if (!sessionElement.isJsonObject()) {
                        continue;
                    }
                    JsonObject session = sessionElement.getAsJsonObject();
                    String sessionId = stringMember(session, "sessionId");
                    JsonElement titleElement = sessionId != null ? titles.get(sessionId) : null;
                    if (titleElement == null || !titleElement.isJsonObject()) {
                        continue;
                    }
                    JsonObject titleInfo = titleElement.getAsJsonObject();
                    String customTitle = nonBlankStringMember(titleInfo, "customTitle");
                    if (customTitle != null) {
                        session.addProperty("title", customTitle);
                        session.addProperty("hasCustomTitle", true);
                        continue;
                    }
                    String aiTitle = nonBlankStringMember(titleInfo, "aiTitle");
                    if (aiTitle != null) {
                        session.addProperty("title", aiTitle);
                    }
                }
            }

            return new Gson().toJson(history);

        } catch (Exception e) {
            LOG.warn("[HistoryHandler] 增强标题数据失败，返回原始数据: " + e.getMessage());
            return historyJson;
        }
    }

    private static String stringMember(JsonObject object, String key) {
        JsonElement element = object.get(key);
        if (element != null && element.isJsonPrimitive()) {
            return element.getAsString();
        }
        return null;
    }

    private static String nonBlankStringMember(JsonObject object, String key) {
        String value = stringMember(object, key);
        return value != null && !value.isBlank() ? value : null;
    }

    private static Long longMember(JsonObject object, String key) {
        JsonElement element = object.get(key);
        if (element != null && element.isJsonPrimitive()) {
            try {
                return element.getAsLong();
            } catch (RuntimeException ignored) {
                return null;
            }
        }
        return null;
    }
}
