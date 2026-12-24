package com.qwenmate.ui.toolwindow;

import com.intellij.openapi.actionSystem.ActionManager;
import com.intellij.openapi.actionSystem.AnAction;
import com.intellij.openapi.actionSystem.DefaultActionGroup;
import com.intellij.openapi.project.ProjectManager;
import com.intellij.openapi.project.ProjectManagerListener;
import com.intellij.openapi.ui.Messages;
import com.qwenmate.bridge.BridgeDirectoryResolver;
import com.qwenmate.i18n.QwenMateBundle;
import com.qwenmate.settings.TabStateService;
import com.qwenmate.startup.BridgePreloader;
import com.qwenmate.ui.ErrorPanelBuilder;
import com.qwenmate.ui.detached.DetachedWindowManager;
import com.qwenmate.util.PlatformUtils;
import com.intellij.openapi.application.Application;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.diagnostic.Logger;
import com.intellij.openapi.project.DumbAware;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.wm.ToolWindow;
import com.intellij.openapi.wm.ToolWindowFactory;
import com.intellij.openapi.wm.ToolWindowManager;
import com.intellij.ui.content.Content;
import com.intellij.ui.content.ContentFactory;
import com.intellij.ui.content.ContentManager;
import com.intellij.ui.content.ContentManagerEvent;
import com.intellij.ui.content.ContentManagerListener;
import com.qwenmate.util.ThemeConfigService;
import java.awt.Component;
import java.awt.GridBagLayout;
import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.swing.Box;
import javax.swing.BoxLayout;
import javax.swing.JLabel;
import javax.swing.JPanel;
import org.jetbrains.annotations.NotNull;

/**
 * Qwen Code SDK chat tool window.
 * Implements DumbAware to allow usage during index building.
 */
public class QwenMateToolWindow implements ToolWindowFactory, DumbAware {

    private static final Logger LOG = Logger.getInstance(QwenMateToolWindow.class);
    public static final String TOOL_WINDOW_ID = "QwenMate";
    public static final String TOOL_WINDOW_DISPLAY_NAME = "QwenMate";
    private static final Map<Project, QwenMateChatWindow> instances = new ConcurrentHashMap<>();
    private static final Map<Content, QwenMateChatWindow> contentToWindowMap = new ConcurrentHashMap<>();
    private static final Map<Project, PendingInitialization> pendingInitializations = new ConcurrentHashMap<>();
    private static final int BRIDGE_PREPARATION_TIMEOUT_SECONDS = 90;
    private static volatile boolean shutdownHookRegistered = false;
    private static final String TAB_NAME_PREFIX = "AI";

    private static final class PendingInitialization {
        private volatile JPanel loadingPanel;
        private final Content loadingContent;
        private final AtomicBoolean retryInProgress = new AtomicBoolean(false);

        private PendingInitialization(JPanel loadingPanel, Content loadingContent) {
            this.loadingPanel = loadingPanel;
            this.loadingContent = loadingContent;
        }
    }
    /** Matches tab names like "AI1", "AI1..." (answering) or "AI1 (completed)" — extracts the numeric part. */
    private static final Pattern TAB_NAME_PATTERN =
            Pattern.compile("^" + TAB_NAME_PREFIX + "(\\d+)");
    private static final Set<Content> detachingContents =
            Collections.newSetFromMap(new ConcurrentHashMap<>());

    public static QwenMateChatWindow getChatWindow(Project project) {
        return instances.get(project);
    }

    public static String getNextTabName(ToolWindow toolWindow) {
        if (toolWindow == null) {
            return TAB_NAME_PREFIX + "1";
        }

        ContentManager contentManager = toolWindow.getContentManager();
        int maxNumber = 0;

        for (Content content : contentManager.getContents()) {
            String displayName = content.getDisplayName();
            if (displayName == null) {
                continue;
            }
            // Extract the leading number after the "AI" prefix so status suffixes
            // like "AI1..." (answering) or "AI1 (completed)" still count.
            Matcher matcher = TAB_NAME_PATTERN.matcher(displayName);
            if (matcher.find()) {
                try {
                    int number = Integer.parseInt(matcher.group(1));
                    if (number > maxNumber) {
                        maxNumber = number;
                    }
                } catch (NumberFormatException ignored) {
                }
            }
        }

        return TAB_NAME_PREFIX + (maxNumber + 1);
    }

    static void registerWindow(Project project, QwenMateChatWindow window) {
        synchronized (instances) {
            QwenMateChatWindow oldInstance = instances.get(project);
            if (oldInstance != null && oldInstance != window) {
                LOG.warn("Window instance already exists for project " + project.getName() + ", replacing old instance");
                oldInstance.dispose();
            }
            instances.put(project, window);
        }
    }

    static void unregisterWindow(Project project, QwenMateChatWindow window) {
        synchronized (instances) {
            if (instances.get(project) == window) {
                instances.remove(project);
            }
        }
    }

    static void registerContentMapping(Content content, QwenMateChatWindow window) {
        contentToWindowMap.put(content, window);
    }

    static void unregisterContentMapping(Content content) {
        contentToWindowMap.remove(content);
    }

    private static Set<QwenMateChatWindow> collectProjectChatWindows(@NotNull Project project) {
        Set<QwenMateChatWindow> windows = Collections.newSetFromMap(new IdentityHashMap<>());
        QwenMateChatWindow mainWindow = instances.get(project);
        if (mainWindow != null) {
            windows.add(mainWindow);
        }
        for (QwenMateChatWindow window : contentToWindowMap.values()) {
            if (window != null && project.equals(window.getProject())) {
                windows.add(window);
            }
        }
        windows.addAll(DetachedWindowManager.getAllDetachedChatWindows(project));
        return windows;
    }

    /**
     * Public version of {@link #collectProjectChatWindows(Project)} for NodeProcessRegistry.
     * Returns all chat windows belonging to the given project, including tab windows
     * and detached floating windows.
     */
    public static Set<QwenMateChatWindow> getAllChatWindowsForProject(@NotNull Project project) {
        return collectProjectChatWindows(project);
    }

    private static Set<QwenMateChatWindow> collectAllChatWindows() {
        Set<QwenMateChatWindow> windows = Collections.newSetFromMap(new IdentityHashMap<>());
        windows.addAll(instances.values());
        windows.addAll(contentToWindowMap.values());
        windows.addAll(DetachedWindowManager.getAllDetachedChatWindows());
        return windows;
    }

    private static String resolveRestoredTabName(@NotNull TabStateService tabStateService, int index) {
        String savedName = tabStateService.getTabName(index);
        if (savedName != null && !savedName.isEmpty()) {
            LOG.info("[TabManager] Restored tab " + index + " name from storage: " + savedName);
            return savedName;
        }
        return TAB_NAME_PREFIX + (index + 1);
    }

    private static void cleanupWindowProcesses(@NotNull QwenMateChatWindow window) {
        try {
            if (window.getQwenSDKBridge() != null) {
                window.getQwenSDKBridge().cleanupAllProcesses();
            }
        } catch (Exception e) {
            LOG.error("[ShutdownHook] Error cleaning up processes: " + e.getMessage(), e);
        }
    }

    private static void disposeProjectChatWindows(@NotNull Project project) {
        Set<QwenMateChatWindow> windows = collectProjectChatWindows(project);
        if (windows.isEmpty()) {
            return;
        }
        LOG.info("[ToolWindow] Disposing " + windows.size() + " chat window(s) for project: " + project.getName());
        for (QwenMateChatWindow window : new HashSet<>(windows)) {
            if (window != null && !window.isDisposed()) {
                try {
                    window.dispose();
                } catch (Exception e) {
                    LOG.error("[ToolWindow] Failed to dispose chat window for project: " + project.getName(), e);
                }
            }
        }
    }

    /**
     * Mark a Content as being detached (moving to a floating window).
     * This prevents the contentRemoved listener from disposing the associated QwenMateChatWindow.
     */
    public static void markContentAsDetaching(Content content) {
        detachingContents.add(content);
    }

    public static void unmarkContentAsDetaching(Content content) {
        detachingContents.remove(content);
    }

    static boolean isContentDetaching(Content content) {
        return detachingContents.contains(content);
    }

    public static QwenMateChatWindow getChatWindowForContent(Content content) {
        return content != null ? contentToWindowMap.get(content) : null;
    }

    @Override
    public void init(@NotNull ToolWindow toolWindow) {
        toolWindow.setTitle(TOOL_WINDOW_DISPLAY_NAME);
        toolWindow.setStripeTitle(TOOL_WINDOW_DISPLAY_NAME);
    }

    @Override
    public void createToolWindowContent(@NotNull Project project, @NotNull ToolWindow toolWindow) {
        registerShutdownHook();

        ContentFactory contentFactory = ContentFactory.getInstance();
        ContentManager contentManager = toolWindow.getContentManager();

        if (BridgePreloader.isBridgeReady()) {
            LOG.info("[ToolWindow] ai-bridge ready, creating chat window directly");
            createChatWindowContent(project, contentFactory, contentManager);
        } else {
            LOG.info("[ToolWindow] ai-bridge not ready, showing loading panel");
            JPanel loadingPanel = createLoadingPanel();
            Content loadingContent = contentFactory.createContent(loadingPanel, TAB_NAME_PREFIX + "1", false);
            contentManager.addContent(loadingContent);
            PendingInitialization pending = new PendingInitialization(loadingPanel, loadingContent);
            pendingInitializations.put(project, pending);
            executeOnPooledThread(() -> awaitBridgeAndReplace(project, pending));
        }

        AnAction restartWebviewAction =
                ActionManager.getInstance()
                        .getAction("QwenMate.RestartWebviewAction");
        AnAction openDocumentationAction =
                ActionManager.getInstance()
                        .getAction("QwenMate.OpenDocumentationAction");

        // Keep the manual restart entry in the title bar unconditionally: the
        // title bar is plain Swing, so it stays clickable while the webview
        // itself renders nothing.
        List<AnAction> titleActions = new ArrayList<>();
        if (restartWebviewAction != null) {
            titleActions.add(restartWebviewAction);
        }
        if (openDocumentationAction != null) {
            titleActions.add(openDocumentationAction);
        }
        if (PlatformUtils.isPluginDevMode()) {
            AnAction devToolsAction =
                    ActionManager.getInstance()
                            .getAction("QwenMate.OpenDevToolsAction");
            if (devToolsAction != null) {
                titleActions.add(devToolsAction);
            }
        }
        if (!titleActions.isEmpty()) {
            toolWindow.setTitleActions(titleActions);
        }

        AnAction renameTabAction =
                ActionManager.getInstance()
                        .getAction("QwenMate.RenameTabAction");
        AnAction detachTabAction =
                ActionManager.getInstance()
                        .getAction("QwenMate.DetachTabAction");
        AnAction saveAsTemplateAction =
                ActionManager.getInstance()
                        .getAction("QwenMate.SaveAsTemplateAction");
        AnAction createFromTemplateAction =
                ActionManager.getInstance()
                        .getAction("QwenMate.CreateFromTemplateAction");

        DefaultActionGroup gearActions =
                new DefaultActionGroup();
        if (restartWebviewAction != null) {
            gearActions.add(restartWebviewAction);
        }
        if (openDocumentationAction != null) {
            gearActions.add(openDocumentationAction);
        }
        if (restartWebviewAction != null || openDocumentationAction != null) {
            gearActions.addSeparator();
        }
        if (renameTabAction != null) {
            gearActions.add(renameTabAction);
        }
        if (detachTabAction != null) {
            gearActions.add(detachTabAction);
        }
        if (saveAsTemplateAction != null) {
            gearActions.addSeparator();
            gearActions.add(saveAsTemplateAction);
        }
        if (createFromTemplateAction != null) {
            gearActions.add(createFromTemplateAction);
        }
        toolWindow.setAdditionalGearActions(gearActions);

        registerProjectCloseListener(project);

        contentManager.addContentManagerListener(new ContentManagerListener() {
            @Override
            public void contentAdded(@NotNull ContentManagerEvent event) {
                updateTabCloseableState(contentManager);
                TabStateService tabStateService = TabStateService.getInstance(project);
                tabStateService.saveTabCount(contentManager.getContentCount());
            }

            @Override
            public void selectionChanged(@NotNull ContentManagerEvent event) {
                if (contentManager.getSelectedContent() != event.getContent()) {
                    return;
                }
                QwenMateChatWindow window = contentToWindowMap.get(event.getContent());
                if (window != null) {
                    window.onTabActivated();
                    window.loadRestoredHistoryIfNeeded();
                }
            }

            @Override
            public void contentRemoved(@NotNull ContentManagerEvent event) {
                updateTabCloseableState(contentManager);

                Content removedContent = event.getContent();
                PendingInitialization pending = pendingInitializations.get(project);
                if (pending != null && pending.loadingContent == removedContent) {
                    pendingInitializations.remove(project, pending);
                }
                if (isContentDetaching(removedContent)) {
                    LOG.info("[TabManager] Tab detaching to floating window, skipping dispose: "
                        + removedContent.getDisplayName());
                    return;
                }

                int removedIndex = event.getIndex();
                TabStateService tabStateService = TabStateService.getInstance(project);
                tabStateService.onTabRemoved(removedIndex);

                QwenMateChatWindow window = contentToWindowMap.get(removedContent);
                if (window != null) {
                    LOG.info("[TabManager] Disposing QwenMateChatWindow for removed tab: "
                        + removedContent.getDisplayName());
                    window.dispose();
                }
            }

            @Override
            public void contentRemoveQuery(@NotNull ContentManagerEvent event) {
                Content content = event.getContent();
                if (isContentDetaching(content)) {
                    return;
                }

                String tabName = content.getDisplayName();
                int result = Messages.showYesNoDialog(
                    project,
                    QwenMateBundle.message("tab.close.confirm.message", tabName),
                    QwenMateBundle.message("tab.close.confirm.title"),
                    QwenMateBundle.message("tab.close.confirm.yes"),
                    QwenMateBundle.message("tab.close.confirm.no"),
                    Messages.getQuestionIcon()
                );

                if (result != Messages.YES) {
                    event.consume();
                }
            }
        });

        updateTabCloseableState(contentManager);
    }

    private static void updateTabCloseableState(ContentManager contentManager) {
        int tabCount = contentManager.getContentCount();
        boolean closeable = tabCount > 1;

        for (Content tab : contentManager.getContents()) {
            tab.setCloseable(closeable);
        }

        LOG.debug("[TabManager] Updated tab closeable state: count=" + tabCount + ", closeable=" + closeable);
    }

    private static JPanel createLoadingPanel() {
        JPanel panel = new JPanel(new GridBagLayout());
        panel.setBackground(ThemeConfigService.getBackgroundColor());

        JPanel centerPanel = new JPanel();
        centerPanel.setLayout(new BoxLayout(centerPanel, BoxLayout.Y_AXIS));
        centerPanel.setOpaque(false);

        JLabel iconLabel = new JLabel("⚙");
        iconLabel.setFont(iconLabel.getFont().deriveFont(48f));
        iconLabel.setAlignmentX(Component.CENTER_ALIGNMENT);
        centerPanel.add(iconLabel);

        centerPanel.add(Box.createVerticalStrut(16));

        JLabel textLabel = new JLabel(QwenMateBundle.message("toolwindow.preparingBridge"));
        textLabel.setFont(textLabel.getFont().deriveFont(14f));
        textLabel.setAlignmentX(Component.CENTER_ALIGNMENT);
        centerPanel.add(textLabel);

        panel.add(centerPanel);
        return panel;
    }

    /**
     * Retries QwenMate initialization for the given project.
     *
     * <p>When a chat window is mounted, delegates to its manual restart path.
     * When cold-start preparation has not created a chat window yet (loading
     * panel timed out or failed), re-runs bridge extraction/readiness on a
     * background thread and replaces the loading content on the EDT on success.</p>
     *
     * @return true when a mounted chat window restart or pending reinitialization was triggered
     */
    public static boolean retryInitialization(@NotNull Project project) {
        if (project.isDisposed()) {
            return false;
        }
        QwenMateChatWindow window = getChatWindow(project);
        if (window != null && !window.isDisposed()) {
            LOG.info("[ToolWindow] Retrying initialization through the mounted chat window");
            window.restartWebview();
            return true;
        }
        PendingInitialization pending = pendingInitializations.get(project);
        if (pending == null) {
            LOG.warn("[ToolWindow] Cannot retry initialization: no pending loading content for project");
            return false;
        }
        if (!pending.retryInProgress.compareAndSet(false, true)) {
            LOG.info("[ToolWindow] Initialization retry already in progress");
            return true;
        }
        LOG.info("[ToolWindow] Retrying bridge preparation after cold-start failure");
        runOnEdt(project, () -> {
            if (project.isDisposed() || pendingInitializations.get(project) != pending) {
                return;
            }
            pending.loadingPanel = createLoadingPanel();
            pending.loadingContent.setComponent(pending.loadingPanel);
        });
        executeOnPooledThread(() -> awaitBridgeAndReplace(project, pending));
        return true;
    }

    private static void awaitBridgeAndReplace(@NotNull Project project, PendingInitialization pending) {
        try {
            BridgeDirectoryResolver resolver = BridgePreloader.getSharedResolver();
            File sdkDir = resolver.findSdkDir();
            boolean ready;
            if (sdkDir != null) {
                ready = true;
            } else {
                CompletableFuture<Boolean> future = BridgePreloader.waitForBridgeAsync();
                Boolean value = future.get(BRIDGE_PREPARATION_TIMEOUT_SECONDS, TimeUnit.SECONDS);
                ready = Boolean.TRUE.equals(value);
            }

            if (project.isDisposed()) {
                pending.retryInProgress.set(false);
                return;
            }

            if (ready) {
                runOnEdt(project, () -> {
                    try {
                        if (project.isDisposed()) {
                            return;
                        }
                        LOG.info("[ToolWindow] ai-bridge ready, replacing loading panel with chat window");
                        replacePendingLoadingContent(project, pending);
                    } finally {
                        pending.retryInProgress.set(false);
                    }
                });
            } else {
                LOG.error("[ToolWindow] ai-bridge preparation failed");
                showPendingInitializationError(
                        project, pending, "AI Bridge preparation failed. Please retry or restart IDE.");
            }
        } catch (TimeoutException e) {
            LOG.error("[ToolWindow] ai-bridge preparation timeout");
            showPendingInitializationError(
                    project, pending, "AI Bridge preparation timeout. Please retry or restart IDE.");
        } catch (Exception e) {
            LOG.error("[ToolWindow] ai-bridge preparation error: " + e.getMessage());
            showPendingInitializationError(project, pending, "Error: " + e.getMessage());
        }
    }

    private static void replacePendingLoadingContent(@NotNull Project project, PendingInitialization pending) {
        if (pendingInitializations.get(project) != pending) {
            return;
        }
        ContentManager contentManager = pending.loadingContent.getManager();
        if (contentManager == null) {
            pendingInitializations.remove(project, pending);
            return;
        }
        ContentFactory contentFactory = ContentFactory.getInstance();
        replaceLoadingPanelWithChatWindow(project, contentFactory, contentManager, pending.loadingContent);
        pendingInitializations.remove(project, pending);
    }

    private static void showPendingInitializationError(
            @NotNull Project project,
            PendingInitialization pending,
            String errorMessage
    ) {
        if (project.isDisposed()) {
            pending.retryInProgress.set(false);
            return;
        }
        runOnEdt(project, () -> {
            pending.retryInProgress.set(false);
            if (project.isDisposed() || pendingInitializations.get(project) != pending) {
                return;
            }
            String diagnostics = buildInitializationDiagnostics(project, errorMessage);
            JPanel errorView = ErrorPanelBuilder.buildCenteredPanel(
                    "⚠",
                    "QwenMate AI Bridge",
                    errorMessage,
                    () -> retryInitialization(project),
                    diagnostics);
            pending.loadingPanel = errorView;
            pending.loadingContent.setComponent(errorView);
        });
    }

    private static String buildInitializationDiagnostics(@NotNull Project project, String errorMessage) {
        BridgeDirectoryResolver resolver = BridgePreloader.getSharedResolver();
        StringBuilder diagnostics = new StringBuilder();
        diagnostics.append("QwenMate initialization diagnostics\n");
        diagnostics.append("Project: ").append(project.getName()).append('\n');
        diagnostics.append("Error: ").append(errorMessage).append('\n');
        diagnostics.append("OS: ").append(System.getProperty("os.name", "unknown")).append('\n');
        diagnostics.append("Java: ").append(System.getProperty("java.version", "unknown")).append('\n');
        diagnostics.append("Bridge extraction in progress: ").append(resolver.isExtractionInProgress()).append('\n');
        diagnostics.append("Bridge extraction complete: ").append(resolver.isExtractionComplete()).append('\n');
        CompletableFuture<Boolean> readiness = resolver.getExtractionFuture();
        diagnostics.append("Bridge readiness future done: ").append(readiness.isDone()).append('\n');
        return diagnostics.toString();
    }

    private static void runOnEdt(@NotNull Project project, Runnable action) {
        if (project.isDisposed()) {
            return;
        }
        ToolWindowManager.getInstance(project).invokeLater(action);
    }

    private static void executeOnPooledThread(Runnable task) {
        Application application = ApplicationManager.getApplication();
        if (application != null) {
            application.executeOnPooledThread(task);
        } else {
            Thread thread = new Thread(task, "QwenMate-Init-Retry");
            thread.setDaemon(true);
            thread.start();
        }
    }

    private static void replaceLoadingPanelWithChatWindow(
            @NotNull Project project,
            ContentFactory contentFactory,
            ContentManager contentManager,
            Content loadingContent
    ) {
        TabStateService tabStateService = TabStateService.getInstance(project);
        int savedTabCount = tabStateService.getTabCount();
        LOG.info("[TabManager] Restoring " + savedTabCount + " tabs from storage");

        QwenMateChatWindow firstChatWindow = new QwenMateChatWindow(project, false);
        String firstTabName = resolveRestoredTabName(tabStateService, 0);
        TabStateService.TabSessionState firstSavedState = tabStateService.getTabSessionState(0);

        loadingContent.setComponent(firstChatWindow.getContent());
        loadingContent.setDisplayName(firstTabName);
        firstChatWindow.setParentContent(loadingContent);
        loadingContent.setDisposer(firstChatWindow::dispose);
        restoreTabSessionState(firstSavedState, 0, firstChatWindow, true);

        for (int i = 1; i < savedTabCount; i++) {
            QwenMateChatWindow chatWindow = new QwenMateChatWindow(project, true);
            String tabName = resolveRestoredTabName(tabStateService, i);
            TabStateService.TabSessionState savedState = tabStateService.getTabSessionState(i);

            Content content = contentFactory.createContent(chatWindow.getContent(), tabName, false);
            chatWindow.setParentContent(content);
            content.setDisposer(chatWindow::dispose);
            contentManager.addContent(content);
            restoreTabSessionState(savedState, i, chatWindow, false);
        }

        updateTabCloseableState(contentManager);
    }

    private void createChatWindowContent(
            @NotNull Project project,
            ContentFactory contentFactory,
            ContentManager contentManager
    ) {
        TabStateService tabStateService = TabStateService.getInstance(project);
        int savedTabCount = tabStateService.getTabCount();
        LOG.info("[TabManager] Restoring " + savedTabCount + " tabs from storage");

        for (int i = 0; i < savedTabCount; i++) {
            boolean isFirstTab = (i == 0);
            QwenMateChatWindow chatWindow = new QwenMateChatWindow(project, !isFirstTab);
            String tabName = resolveRestoredTabName(tabStateService, i);
            TabStateService.TabSessionState savedState = tabStateService.getTabSessionState(i);

            Content content = contentFactory.createContent(chatWindow.getContent(), tabName, false);
            chatWindow.setParentContent(content);
            chatWindow.setOriginalTabName(tabName);
            content.setDisposer(chatWindow::dispose);
            contentManager.addContent(content);
            restoreTabSessionState(savedState, i, chatWindow, isFirstTab);
        }

        updateTabCloseableState(contentManager);
    }

    private static void restoreTabSessionState(
            TabStateService.TabSessionState savedState,
            int tabIndex,
            QwenMateChatWindow chatWindow,
            boolean loadImmediately
    ) {
        if (savedState == null) {
            return;
        }
        chatWindow.restorePersistedTabSessionState(savedState, loadImmediately);
        LOG.info("[TabManager] Restored tab " + tabIndex + " session binding from storage");
    }

    private static synchronized void registerShutdownHook() {
        if (shutdownHookRegistered) {
            return;
        }
        shutdownHookRegistered = true;

        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            LOG.info("[ShutdownHook] IDEA is shutting down, cleaning up all Node.js processes...");

            ExecutorService executor = Executors.newSingleThreadExecutor();
            try {
                Future<?> future = executor.submit(() -> {
                    for (QwenMateChatWindow window : collectAllChatWindows()) {
                        if (window != null) {
                            cleanupWindowProcesses(window);
                        }
                    }
                });

                future.get(3, TimeUnit.SECONDS);
                LOG.info("[ShutdownHook] Node.js process cleanup completed");
            } catch (TimeoutException e) {
                LOG.warn("[ShutdownHook] Process cleanup timed out (3s), forcing exit");
            } catch (Exception e) {
                LOG.error("[ShutdownHook] Process cleanup failed: " + e.getMessage());
            } finally {
                executor.shutdownNow();
            }
        }, "QwenMate-Process-Cleanup-Hook"));

        LOG.info("[ShutdownHook] JVM Shutdown Hook registered");
    }

    private static final CodeSnippetManager codeSnippetManager = new CodeSnippetManager(instances, contentToWindowMap);

    public static void addSelectionFromExternal(Project project, String selectionInfo) {
        codeSnippetManager.addSelectionFromExternal(project, selectionInfo);
    }

    /**
     * Send project-tree file references to the selected chat tab as structured
     * paths, keeping spaces inside a path separate from multi-file routing.
     */
    public static void addFileReferencesFromExternal(Project project, List<String> filePaths) {
        codeSnippetManager.addFileReferencesFromExternal(project, filePaths);
    }

    /**
     * Register project closing listener to dispose all chat windows for the project.
     * This ensures proper cleanup when a project is closed.
     *
     * @param project The project to listen to
     */
    private void registerProjectCloseListener(@NotNull Project project) {
        ToolWindowLifecycleDisposableService lifecycleDisposable = ToolWindowLifecycleDisposableService.getInstance(project);
        if (!lifecycleDisposable.markProjectCloseListenerRegistered()) {
            return;
        }
        project.getMessageBus().connect(lifecycleDisposable).subscribe(
                ProjectManager.TOPIC,
                new ProjectManagerListener() {
                    @Override
                    public void projectClosing(@NotNull Project closingProject) {
                        if (closingProject.equals(project)) {
                            LOG.info("[ToolWindow] Project closing, disposing chat windows for: " + project.getName());
                            pendingInitializations.remove(closingProject);
                            disposeProjectChatWindows(project);
                        }
                    }
                }
        );
    }
}
