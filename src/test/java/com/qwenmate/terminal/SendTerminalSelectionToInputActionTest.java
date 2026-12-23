package com.qwenmate.terminal;

import com.intellij.openapi.Disposable;
import com.intellij.openapi.actionSystem.AnActionEvent;
import com.intellij.openapi.actionSystem.ActionUpdateThread;
import com.intellij.openapi.actionSystem.ActionManager;
import com.intellij.openapi.actionSystem.ActionPopupMenu;
import com.intellij.openapi.actionSystem.ActionToolbar;
import com.intellij.openapi.actionSystem.ActionGroup;
import com.intellij.openapi.actionSystem.AnAction;
import com.intellij.openapi.actionSystem.DataContext;
import com.intellij.openapi.actionSystem.DataKey;
import com.intellij.openapi.actionSystem.DefaultActionGroup;
import com.intellij.openapi.actionSystem.KeyboardShortcut;
import com.intellij.openapi.actionSystem.Presentation;
import com.intellij.openapi.actionSystem.TimerListener;
import com.intellij.openapi.actionSystem.ex.AnActionListener;
import com.intellij.openapi.extensions.PluginId;
import com.intellij.openapi.util.ActionCallback;
import org.junit.After;
import org.junit.Assert;
import org.junit.Test;

import java.awt.Component;
import java.awt.event.InputEvent;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

public class SendTerminalSelectionToInputActionTest {
    @After
    public void tearDown() {
        SendTerminalSelectionToInputAction.resetSelectionProvider();
    }

    @Test
    public void updateRunsOnBackgroundThread() {
        SendTerminalSelectionToInputAction action = new SendTerminalSelectionToInputAction();

        Assert.assertEquals(ActionUpdateThread.BGT, action.getActionUpdateThread());
    }

    @Test
    public void validSelectionIsReturned() {
        SendTerminalSelectionToInputAction.setSelectionProvider(event -> "payload");
        Assert.assertEquals("payload", SendTerminalSelectionToInputAction.resolveSelectedText(null));
    }

    @Test
    public void terminalPromptPopupPlaceShouldBeVisible() {
        Assert.assertTrue(SendTerminalSelectionToInputAction.isTerminalPopupPlace("Terminal.PromptContextMenu"));
    }

    @Test
    public void terminalOutputPopupPlaceShouldBeVisible() {
        Assert.assertTrue(SendTerminalSelectionToInputAction.isTerminalPopupPlace("Terminal.OutputContextMenu"));
    }

    @Test
    public void reworkedTerminalPopupPlaceShouldBeVisible() {
        Assert.assertTrue(SendTerminalSelectionToInputAction.isTerminalPopupPlace("Terminal.ReworkedTerminalContextMenu"));
    }

    @Test
    public void reworkedTerminalViewContextShouldMakeActionVisible() {
        SendTerminalSelectionToInputAction action = new SendTerminalSelectionToInputAction();
        AnActionEvent event = createEvent(createTerminalViewContext(new FakeTerminalView("payload")));

        action.update(event);

        Assert.assertTrue(event.getPresentation().isVisible());
        Assert.assertTrue(event.getPresentation().isEnabled());
    }

    @Test
    public void unrelatedPopupPlaceShouldNotBeTreatedAsTerminalPopup() {
        Assert.assertFalse(SendTerminalSelectionToInputAction.isTerminalPopupPlace("EditorPopupMenu"));
    }

    @Test
    public void blankSelectionIsFiltered() {
        SendTerminalSelectionToInputAction.setSelectionProvider(event -> "   ");
        Assert.assertNull(SendTerminalSelectionToInputAction.resolveSelectedText(null));
    }

    @Test
    public void unsupportedEditorReturnsNull() {
        SendTerminalSelectionToInputAction.setSelectionProvider(event -> null);
        Assert.assertNull(SendTerminalSelectionToInputAction.resolveSelectedText(null));
    }

    @Test
    public void reworkedTerminalSelectionIsResolvedReflectively() {
        SendTerminalSelectionToInputAction.setSelectionProvider(event -> null);

        AnActionEvent event = createEvent(createTerminalViewContext(new FakeTerminalView("payload")));

        Assert.assertEquals("payload", SendTerminalSelectionToInputAction.resolveSelectedText(event));
    }

    @Test
    public void classicSelectedTextKeyPrefersFirstAvailableCandidate() {
        String[][] candidates = {
                {EmptyKeyHolder.class.getName(), "CLASSIC_TERMINAL_SELECTED_TEXT_KEY"},
                {NewKeyHolder.class.getName(), "CLASSIC_TERMINAL_SELECTED_TEXT_KEY"},
                {LegacyKeyHolder.class.getName(), "SELECTED_TEXT_DATA_KEY"},
        };

        Assert.assertSame(NewKeyHolder.CLASSIC_TERMINAL_SELECTED_TEXT_KEY,
                SendTerminalSelectionToInputAction.resolveClassicSelectedTextKey(candidates));
    }

    @Test
    public void classicSelectedTextKeyFallsBackToLegacyHolder() {
        String[][] candidates = {
                {"com.qwenmate.terminal.NonExistentTerminalPlatformDataKeys", "CLASSIC_TERMINAL_SELECTED_TEXT_KEY"},
                {LegacyKeyHolder.class.getName(), "SELECTED_TEXT_DATA_KEY"},
        };

        Assert.assertSame(LegacyKeyHolder.SELECTED_TEXT_DATA_KEY,
                SendTerminalSelectionToInputAction.resolveClassicSelectedTextKey(candidates));
    }

    @Test
    public void classicSelectedTextKeyReturnsNullWhenNoCandidateMatches() {
        String[][] candidates = {
                {EmptyKeyHolder.class.getName(), "CLASSIC_TERMINAL_SELECTED_TEXT_KEY"},
                {NonStaticKeyHolder.class.getName(), "INSTANCE_KEY"},
                {"com.qwenmate.terminal.NonExistentTerminalPlatformDataKeys", "SELECTED_TEXT_DATA_KEY"},
        };

        Assert.assertNull(SendTerminalSelectionToInputAction.resolveClassicSelectedTextKey(candidates));
    }

    @Test
    public void classicSelectedTextKeyResolvesOnRunningIdeSdk() {
        DataKey<String> key = SendTerminalSelectionToInputAction.resolveClassicSelectedTextKey(
                SendTerminalSelectionToInputAction.CLASSIC_SELECTED_TEXT_KEY_CANDIDATES);

        Assert.assertNotNull("classic terminal selection key must resolve on the running IDE", key);
    }

    @Test
    public void classicTerminalSelectionIsResolvedViaReflectiveKey() {
        SendTerminalSelectionToInputAction.setSelectionProvider(event -> null);
        DataKey<String> classicKey = SendTerminalSelectionToInputAction.resolveClassicSelectedTextKey(
                SendTerminalSelectionToInputAction.CLASSIC_SELECTED_TEXT_KEY_CANDIDATES);
        Assert.assertNotNull(classicKey);

        AnActionEvent event = createEvent(createClassicSelectionContext(classicKey, "classic-payload"));

        Assert.assertEquals("classic-payload", SendTerminalSelectionToInputAction.resolveSelectedText(event));
    }

    @Test
    public void terminalFeaturesDoNotRegisterVersionSpecificContextMenusStatically() throws IOException {
        try (InputStream stream = getClass().getClassLoader().getResourceAsStream("META-INF/terminal-features.xml")) {
            Assert.assertNotNull("terminal-features.xml should be on the test classpath", stream);
            String xml = new String(stream.readAllBytes(), StandardCharsets.UTF_8);
            // These groups only exist in newer IDE builds (2024.1+/2024.3+); static
            // registration would raise PluginException on 2023.3 (build 233).
            Assert.assertFalse(xml.contains("group-id=\"Terminal.OutputContextMenu\""));
            Assert.assertFalse(xml.contains("group-id=\"Terminal.PromptContextMenu\""));
            Assert.assertFalse(xml.contains("group-id=\"Terminal.ReworkedTerminalContextMenu\""));
        }
    }

    @Test
    public void outputContextMenuIsRegisteredOnlyWhenGroupExists() {
        TestActionManager actionManager = new TestActionManager();
        DefaultActionGroup group = new DefaultActionGroup();
        actionManager.registerAction(SendTerminalSelectionToInputAction.ACTION_ID, new SendTerminalSelectionToInputAction());
        actionManager.registerAction(SendTerminalSelectionToInputAction.TERMINAL_OUTPUT_CONTEXT_MENU, group);

        Assert.assertTrue(SendTerminalSelectionToInputAction.registerForTerminalContextMenu(
                actionManager, SendTerminalSelectionToInputAction.TERMINAL_OUTPUT_CONTEXT_MENU));
        Assert.assertEquals(
                Collections.singletonList(SendTerminalSelectionToInputAction.ACTION_ID),
                childIds(actionManager, group)
        );
    }

    @Test
    public void outputContextMenuRegistrationIsSkippedWhenGroupIsMissing() {
        TestActionManager actionManager = new TestActionManager();
        actionManager.registerAction(SendTerminalSelectionToInputAction.ACTION_ID, new SendTerminalSelectionToInputAction());

        Assert.assertFalse(SendTerminalSelectionToInputAction.registerForTerminalContextMenu(
                actionManager, SendTerminalSelectionToInputAction.TERMINAL_OUTPUT_CONTEXT_MENU));
    }

    @Test
    public void reworkedTerminalContextMenuIsRegisteredOnlyWhenGroupExists() {
        TestActionManager actionManager = new TestActionManager();
        DefaultActionGroup group = new DefaultActionGroup();
        actionManager.registerAction(SendTerminalSelectionToInputAction.ACTION_ID, new SendTerminalSelectionToInputAction());
        actionManager.registerAction(SendTerminalSelectionToInputAction.TERMINAL_REWORKED_CONTEXT_MENU, group);

        Assert.assertTrue(SendTerminalSelectionToInputAction.registerForReworkedTerminalContextMenu(actionManager));
        Assert.assertEquals(
                Collections.singletonList(SendTerminalSelectionToInputAction.ACTION_ID),
                childIds(actionManager, group)
        );
    }

    @Test
    public void reworkedTerminalContextMenuRegistrationIsSkippedWhenGroupIsMissing() {
        TestActionManager actionManager = new TestActionManager();
        actionManager.registerAction(SendTerminalSelectionToInputAction.ACTION_ID, new SendTerminalSelectionToInputAction());

        Assert.assertFalse(SendTerminalSelectionToInputAction.registerForReworkedTerminalContextMenu(actionManager));
    }

    @Test
    public void reworkedTerminalContextMenuRegistrationAvoidsDuplicates() {
        TestActionManager actionManager = new TestActionManager();
        DefaultActionGroup group = new DefaultActionGroup();
        AnAction action = new SendTerminalSelectionToInputAction();
        actionManager.registerAction(SendTerminalSelectionToInputAction.ACTION_ID, action);
        actionManager.registerAction(SendTerminalSelectionToInputAction.TERMINAL_REWORKED_CONTEXT_MENU, group);

        Assert.assertTrue(SendTerminalSelectionToInputAction.registerForReworkedTerminalContextMenu(actionManager));
        Assert.assertFalse(SendTerminalSelectionToInputAction.registerForReworkedTerminalContextMenu(actionManager));
        Assert.assertEquals(Collections.singletonList(SendTerminalSelectionToInputAction.ACTION_ID), childIds(actionManager, group));
    }

    @SuppressWarnings("removal")
    private static AnActionEvent createEvent(DataContext dataContext) {
        return new AnActionEvent(null, dataContext, "TestPlace", new Presentation(), new TestActionManager(), 0);
    }

    private static DataContext createTerminalViewContext(Object terminalView) {
        DataKey<Object> terminalViewKey = DataKey.create("TerminalView");
        return dataId -> terminalViewKey.getName().equals(dataId) ? terminalView : null;
    }

    private static DataContext createClassicSelectionContext(DataKey<String> classicKey, String text) {
        return dataId -> classicKey.getName().equals(dataId) ? text : null;
    }

    private static List<String> childIds(TestActionManager actionManager, DefaultActionGroup group) {
        return Arrays.stream(group.getChildActionsOrStubs())
                .map(actionManager::getId)
                .collect(Collectors.toList());
    }

    /**
     * Stands in for the 2026.3.2+ holder class
     * {@code TerminalPlatformDataKeys.CLASSIC_TERMINAL_SELECTED_TEXT_KEY}.
     */
    public static final class NewKeyHolder {
        public static final DataKey<String> CLASSIC_TERMINAL_SELECTED_TEXT_KEY =
                DataKey.create("qwenmate.test.classic.new");
    }

    /**
     * Stands in for the 233.0 - 2026.3.1 holder class
     * {@code JBTerminalWidget.SELECTED_TEXT_DATA_KEY}.
     */
    public static final class LegacyKeyHolder {
        public static final DataKey<String> SELECTED_TEXT_DATA_KEY =
                DataKey.create("qwenmate.test.classic.legacy");
    }

    /** Holder class without any selection key field. */
    public static final class EmptyKeyHolder {
    }

    /** Holder class whose selection key field is not static. */
    public static final class NonStaticKeyHolder {
        public final DataKey<String> INSTANCE_KEY = DataKey.create("qwenmate.test.classic.instance");
    }

    private static final class FakeTerminalView {
        private final FakeSelectionModel selectionModel = new FakeSelectionModel();
        private final FakeOutputModels outputModels;

        private FakeTerminalView(String selectedText) {
            outputModels = new FakeOutputModels(new FakeStateFlow(new FakeOutputModel(selectedText)));
        }

        public FakeSelectionModel getTextSelectionModel() {
            return selectionModel;
        }

        public FakeOutputModels getOutputModels() {
            return outputModels;
        }
    }

    private static final class FakeSelectionModel {
        public FakeSelection getSelection() {
            return new FakeSelection();
        }
    }

    private static final class FakeSelection {
        public Object getStartOffset() {
            return new Object();
        }

        public Object getEndOffset() {
            return new Object();
        }
    }

    private static final class FakeOutputModels {
        private final FakeStateFlow active;

        private FakeOutputModels(FakeStateFlow active) {
            this.active = active;
        }

        public FakeStateFlow getActive() {
            return active;
        }
    }

    private static final class FakeStateFlow {
        private final FakeOutputModel value;

        private FakeStateFlow(FakeOutputModel value) {
            this.value = value;
        }

        public FakeOutputModel getValue() {
            return value;
        }
    }

    private static final class FakeOutputModel {
        private final String selectedText;

        private FakeOutputModel(String selectedText) {
            this.selectedText = selectedText;
        }

        public CharSequence getText(Object startOffset, Object endOffset) {
            return selectedText;
        }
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
        public ActionCallback tryToExecute(AnAction action,
                                                                     InputEvent inputEvent,
                                                                     Component contextComponent,
                                                                     String place,
                                                                     boolean now) {
            return ActionCallback.DONE;
        }

        @SuppressWarnings("removal")
        @Override
        public void addAnActionListener(AnActionListener listener,
                                        Disposable parentDisposable) {
        }

        @Override
        public KeyboardShortcut getKeyboardShortcut(String actionId) {
            return null;
        }
    }
}
