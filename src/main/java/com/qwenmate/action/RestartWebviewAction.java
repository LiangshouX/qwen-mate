package com.qwenmate.action;

import com.qwenmate.i18n.QwenMateBundle;
import com.qwenmate.ui.toolwindow.QwenMateChatWindow;
import com.qwenmate.ui.toolwindow.QwenMateToolWindow;
import com.intellij.openapi.actionSystem.ActionUpdateThread;
import com.intellij.openapi.actionSystem.AnAction;
import com.intellij.openapi.actionSystem.AnActionEvent;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.wm.ToolWindow;
import com.intellij.openapi.wm.ToolWindowManager;
import com.intellij.ui.content.Content;
import java.util.function.Function;
import java.util.function.Predicate;
import org.jetbrains.annotations.NotNull;

/**
 * Rebuilds the selected tab's webview from the tool window title bar.
 * The title bar is plain Swing, so this stays clickable while the JCEF
 * page renders nothing — the only recovery path a white screen leaves
 * the user when the watchdog has exhausted its startup retry budget.
 */
public class RestartWebviewAction extends AnAction {

    private final Predicate<Project> retryInitializationHook;
    private final Function<Project, ToolWindow> toolWindowProvider;

    public RestartWebviewAction() {
        this(QwenMateToolWindow::retryInitialization, RestartWebviewAction::lookupToolWindow);
    }

    RestartWebviewAction(Predicate<Project> retryInitializationHook) {
        this(retryInitializationHook, RestartWebviewAction::lookupToolWindow);
    }

    RestartWebviewAction(
            Predicate<Project> retryInitializationHook,
            Function<Project, ToolWindow> toolWindowProvider
    ) {
        super(
                QwenMateBundle.message("action.restartWebview.text"),
                QwenMateBundle.message("action.restartWebview.description"),
                null
        );
        this.retryInitializationHook = retryInitializationHook;
        this.toolWindowProvider = toolWindowProvider;
    }

    private static ToolWindow lookupToolWindow(Project project) {
        ToolWindowManager toolWindowManager = ToolWindowManager.getInstance(project);
        return toolWindowManager != null
                ? toolWindowManager.getToolWindow(QwenMateToolWindow.TOOL_WINDOW_ID)
                : null;
    }

    @Override
    public @NotNull ActionUpdateThread getActionUpdateThread() {
        return ActionUpdateThread.BGT;
    }

    @Override
    public void update(@NotNull AnActionEvent e) {
        Project project = e.getProject();
        boolean enabled = false;
        if (project != null && !project.isDisposed()) {
            ToolWindow toolWindow = toolWindowProvider.apply(project);
            enabled = toolWindow != null;
        }
        e.getPresentation().setEnabled(enabled);
    }

    @Override
    public void actionPerformed(@NotNull AnActionEvent e) {
        Project project = e.getProject();
        if (project == null || project.isDisposed()) {
            return;
        }
        restartForProject(project);
    }

    boolean restartForProject(@NotNull Project project) {
        ToolWindow toolWindow = toolWindowProvider.apply(project);
        if (toolWindow == null) {
            return false;
        }
        Content selectedContent = toolWindow.getContentManager().getSelectedContent();
        QwenMateChatWindow window = QwenMateToolWindow.getChatWindowForContent(selectedContent);
        if (window == null) {
            window = QwenMateToolWindow.getChatWindow(project);
        }
        if (window == null || window.isDisposed()) {
            return retryInitializationHook.test(project);
        }
        window.restartWebview();
        return true;
    }
}
