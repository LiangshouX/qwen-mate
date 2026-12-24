package com.qwenmate.action;

import com.intellij.openapi.Disposable;
import com.intellij.openapi.actionSystem.ActionGroup;
import com.intellij.openapi.actionSystem.ActionManager;
import com.intellij.openapi.actionSystem.ActionPopupMenu;
import com.intellij.openapi.actionSystem.ActionToolbar;
import com.intellij.openapi.actionSystem.AnAction;
import com.intellij.openapi.actionSystem.AnActionEvent;
import com.intellij.openapi.actionSystem.CommonDataKeys;
import com.intellij.openapi.actionSystem.DataContext;
import com.intellij.openapi.actionSystem.KeyboardShortcut;
import com.intellij.openapi.actionSystem.Presentation;
import com.intellij.openapi.actionSystem.TimerListener;
import com.intellij.openapi.actionSystem.ex.AnActionListener;
import com.intellij.openapi.extensions.PluginId;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.util.ActionCallback;
import com.intellij.openapi.wm.ToolWindow;
import com.intellij.ui.content.ContentManager;
import java.awt.Component;
import java.awt.event.InputEvent;
import java.lang.reflect.Proxy;
import java.util.Collections;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.Assert;
import org.junit.Test;

/**
 * Regression tests for the cold-start Restart Interface recovery path.
 */
public class RestartWebviewActionTest {

    @Test
    public void actionPerformedWithoutChatWindowHitsRetryInitializationHook() {
        AtomicInteger retries = new AtomicInteger();
        ToolWindow toolWindow = createToolWindow();
        RestartWebviewAction action = new RestartWebviewAction(project -> {
            retries.incrementAndGet();
            return true;
        }, project -> toolWindow);
        Project project = createProject(new AtomicBoolean(false));

        action.actionPerformed(createEvent(project));

        Assert.assertEquals(
                "Restart Interface must invoke the reinitialization hook instead of returning as a no-op",
                1,
                retries.get());
    }

    @Test
    public void restartForProjectReturnsTrueWhenRetryHookHandlesMissingWindow() {
        AtomicInteger retries = new AtomicInteger();
        ToolWindow toolWindow = createToolWindow();
        RestartWebviewAction action = new RestartWebviewAction(project -> {
            retries.incrementAndGet();
            return true;
        }, project -> toolWindow);
        Project project = createProject(new AtomicBoolean(false));

        Assert.assertTrue(action.restartForProject(project));
        Assert.assertEquals(1, retries.get());
    }

    @Test
    public void updateKeepsActionEnabledWhileProjectAliveAndToolWindowExists() {
        AtomicBoolean disposed = new AtomicBoolean(false);
        ToolWindow toolWindow = createToolWindow();
        RestartWebviewAction action = new RestartWebviewAction(project -> true, project -> toolWindow);
        Project project = createProject(disposed);

        AnActionEvent aliveEvent = createEvent(project);
        action.update(aliveEvent);
        Assert.assertTrue(aliveEvent.getPresentation().isEnabled());

        disposed.set(true);
        AnActionEvent disposedEvent = createEvent(project);
        action.update(disposedEvent);
        Assert.assertFalse(disposedEvent.getPresentation().isEnabled());
    }

    private static AnActionEvent createEvent(Project project) {
        String projectKey = CommonDataKeys.PROJECT.getName();
        DataContext dataContext = dataId ->
                projectKey.equals(dataId) ? project : null;
        return new AnActionEvent(
                null,
                dataContext,
                "TestPlace",
                new Presentation(),
                new TestActionManager(),
                0
        );
    }

    private static Project createProject(AtomicBoolean disposed) {
        return (Project) Proxy.newProxyInstance(
                Project.class.getClassLoader(),
                new Class<?>[]{Project.class},
                (proxy, method, args) -> {
                    String name = method.getName();
                    if ("isDisposed".equals(name)) {
                        return disposed.get();
                    }
                    if ("getName".equals(name) || "toString".equals(name)) {
                        return "test-project";
                    }
                    if ("hashCode".equals(name)) {
                        return System.identityHashCode(proxy);
                    }
                    if ("equals".equals(name)) {
                        return proxy == (args != null ? args[0] : null);
                    }
                    return defaultValue(method.getReturnType());
                });
    }

    private static ToolWindow createToolWindow() {
        ContentManager contentManager = (ContentManager) Proxy.newProxyInstance(
                ContentManager.class.getClassLoader(),
                new Class<?>[]{ContentManager.class},
                (proxy, method, args) -> {
                    if ("getSelectedContent".equals(method.getName())) {
                        return null;
                    }
                    return defaultValue(method.getReturnType());
                });
        return (ToolWindow) Proxy.newProxyInstance(
                ToolWindow.class.getClassLoader(),
                new Class<?>[]{ToolWindow.class},
                (proxy, method, args) -> {
                    if ("getContentManager".equals(method.getName())) {
                        return contentManager;
                    }
                    return defaultValue(method.getReturnType());
                });
    }

    private static Object defaultValue(Class<?> returnType) {
        if (returnType == boolean.class) {
            return false;
        }
        if (returnType == int.class) {
            return 0;
        }
        if (returnType == long.class) {
            return 0L;
        }
        return null;
    }

    private static final class TestActionManager extends ActionManager {
        private final Map<String, AnAction> actionsById = new HashMap<>();
        private final Map<AnAction, String> idsByAction = new IdentityHashMap<>();

        @Override
        public ActionPopupMenu createActionPopupMenu(String place, ActionGroup group) {
            return null;
        }

        @Override
        public ActionToolbar createActionToolbar(String place, ActionGroup group, boolean horizontal) {
            return null;
        }

        @Override
        public AnAction getAction(String id) {
            return actionsById.get(id);
        }

        @Override
        public String getId(AnAction action) {
            return idsByAction.get(action);
        }

        @Override
        public void registerAction(String actionId, AnAction action) {
            actionsById.put(actionId, action);
            idsByAction.put(action, actionId);
        }

        @Override
        public void registerAction(String actionId, AnAction action, PluginId pluginId) {
            registerAction(actionId, action);
        }

        @Override
        public void unregisterAction(String actionId) {
        }

        @Override
        public void replaceAction(String actionId, AnAction newAction) {
        }

        @Override
        public String[] getActionIds(String idPrefix) {
            return new String[0];
        }

        @Override
        public List<String> getActionIdList(String idPrefix) {
            return Collections.emptyList();
        }

        @Override
        public boolean isGroup(String actionId) {
            return actionsById.get(actionId) instanceof ActionGroup;
        }

        @Override
        public AnAction getActionOrStub(String id) {
            return getAction(id);
        }

        @Override
        public void addTimerListener(TimerListener listener) {
        }

        @Override
        public void removeTimerListener(TimerListener listener) {
        }

        @SuppressWarnings("removal")
        @Override
        public void addAnActionListener(AnActionListener listener) {
        }

        @Override
        public ActionCallback tryToExecute(
                AnAction action,
                InputEvent inputEvent,
                Component contextComponent,
                String place,
                boolean now
        ) {
            return ActionCallback.DONE;
        }

        @SuppressWarnings("removal")
        @Override
        public void addAnActionListener(AnActionListener listener, Disposable parentDisposable) {
        }

        @Override
        public KeyboardShortcut getKeyboardShortcut(String actionId) {
            return null;
        }
    }
}
