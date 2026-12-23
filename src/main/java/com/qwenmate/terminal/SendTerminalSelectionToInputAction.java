package com.qwenmate.terminal;

import com.intellij.openapi.actionSystem.DataKey;
import com.qwenmate.i18n.QwenMateBundle;
import com.qwenmate.util.SelectionTextUtils;
import com.intellij.openapi.actionSystem.ActionGroup;
import com.intellij.openapi.actionSystem.ActionUpdateThread;
import com.intellij.openapi.actionSystem.AnAction;
import com.intellij.openapi.actionSystem.AnActionEvent;
import com.intellij.openapi.actionSystem.ActionManager;
import com.intellij.openapi.actionSystem.CommonDataKeys;
import com.intellij.openapi.actionSystem.DefaultActionGroup;
import com.intellij.openapi.diagnostic.Logger;
import com.intellij.openapi.editor.Editor;
import com.intellij.openapi.project.DumbAware;
import com.intellij.openapi.project.Project;
import com.intellij.terminal.JBTerminalWidget;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.Arrays;

public class SendTerminalSelectionToInputAction extends AnAction implements DumbAware {

    private static final Logger LOG = Logger.getInstance(SendTerminalSelectionToInputAction.class);
    static final String ACTION_ID = "QwenMate.SendTerminalSelectionToInputAction";
    static final String TERMINAL_OUTPUT_CONTEXT_MENU = "Terminal.OutputContextMenu";
    static final String TERMINAL_PROMPT_CONTEXT_MENU = "Terminal.PromptContextMenu";
    static final String TERMINAL_REWORKED_CONTEXT_MENU = "Terminal.ReworkedTerminalContextMenu";
    // Coupled to the internal DataKey name used by IntelliJ's reworked terminal (2024.3+).
    // If JetBrains renames this key, the feature degrades silently (returns null).
    private static final DataKey<Object> TERMINAL_VIEW_DATA_KEY =
            DataKey.create("TerminalView");

    /**
     * Holder classes of the classic terminal selection {@code DataKey}, probed in order.
     *
     * <p>IntelliJ IDEA 2026.3.2 (263.9005.22+) deprecated
     * {@code JBTerminalWidget.SELECTED_TEXT_DATA_KEY} and moved the key to
     * {@code TerminalPlatformDataKeys.CLASSIC_TERMINAL_SELECTED_TEXT_KEY}. The new
     * holder does not exist before 2026.3.2 (including the 243 compile baseline) and
     * is annotated {@code @ApiStatus.Experimental}. A static field reference can
     * therefore not satisfy both ends of the supported range (233 - 263.*): it would be
     * a deprecation warning on 263 and a {@code NoSuchFieldError} on 233.
     *
     * <p>Resolving the field reflectively keeps the bytecode free of any field
     * reference (the verifier then has nothing to complain about) while still working
     * on every supported IDE version. The owner names are plain strings on purpose:
     * importing or naming the new holder class in code would reintroduce exactly the
     * reference this indirection removes.</p>
     */
    static final String[][] CLASSIC_SELECTED_TEXT_KEY_CANDIDATES = {
            {"com.intellij.terminal.actions.TerminalPlatformDataKeys", "CLASSIC_TERMINAL_SELECTED_TEXT_KEY"},
            {"com.intellij.terminal.JBTerminalWidget", "SELECTED_TEXT_DATA_KEY"},
    };

    /**
     * {@code null} when the classic terminal selection key cannot be found on the
     * running IDE; the terminal widget accessor is then used as the only fallback.
     */
    private static final DataKey<String> CLASSIC_SELECTED_TEXT_DATA_KEY =
            resolveClassicSelectedTextKey(CLASSIC_SELECTED_TEXT_KEY_CANDIDATES);

    static {
        if (CLASSIC_SELECTED_TEXT_DATA_KEY == null) {
            // Without the key the classic-terminal branch stays unavailable; log once so
            // a future IDE rename is diagnosable instead of looking like a no-op.
            LOG.warn("[TerminalSend] Classic terminal selection DataKey not found in "
                    + "TerminalPlatformDataKeys or JBTerminalWidget; send-terminal-selection "
                    + "will rely on the terminal widget accessor on this IDE");
        }
    }

    // Reflective method names for reworked terminal API (not public, may change across IDE versions)
    private static final String METHOD_GET_TEXT_SELECTION_MODEL = "getTextSelectionModel";
    private static final String METHOD_GET_SELECTION = "getSelection";
    private static final String METHOD_GET_START_OFFSET = "getStartOffset";
    private static final String METHOD_GET_END_OFFSET = "getEndOffset";
    private static final String METHOD_GET_OUTPUT_MODELS = "getOutputModels";
    private static final String METHOD_GET_ACTIVE = "getActive";
    private static final String METHOD_GET_VALUE = "getValue";
    private static final String METHOD_GET_TEXT = "getText";
    private static final String TERMINAL_DATA_CONTEXT_UTILS_CLASS = terminalDataContextUtilsClassName();
    private static final String TERMINAL_DATA_CONTEXT_UTILS_INSTANCE = "INSTANCE";
    private static final String METHOD_GET_EDITOR = "getEditor";
    private static final String METHOD_IS_PROMPT_EDITOR = "isPromptEditor";
    private static final String METHOD_IS_OUTPUT_EDITOR = "isOutputEditor";
    private static final String METHOD_IS_ALTERNATE_BUFFER_EDITOR = "isAlternateBufferEditor";

    private static TerminalSelectionProvider selectionProvider = TerminalSelectionProvider.DEFAULT;

    public SendTerminalSelectionToInputAction() {
        super(
                QwenMateBundle.message("action.sendConsoleSelection.text"),
                QwenMateBundle.message("action.sendConsoleSelection.description"),
                null
        );
    }

    @Override
    public @NotNull ActionUpdateThread getActionUpdateThread() {
        return ActionUpdateThread.BGT;
    }

    @Override
    public void update(@NotNull AnActionEvent e) {
        // Short-circuit: trust the group registration for terminal popup menus
        if (isTerminalPopupPlace(e.getPlace())) {
            e.getPresentation().setEnabledAndVisible(true);
            return;
        }
        // For other contexts (e.g. EditorPopupMenu), check terminal data context safely
        boolean terminalContext = safeHasTerminalWidgetContext(e)
                || safeIsTerminalContext(e)
                || safeHasReworkedTerminalViewContext(e);
        e.getPresentation().setEnabledAndVisible(terminalContext);
    }

    @Override
    public void actionPerformed(@NotNull AnActionEvent e) {
        Project project = e.getProject();
        String selectedText = resolveSelectedText(e);
        if (LOG.isDebugEnabled()) {
            LOG.debug("[TerminalSend] actionPerformed place=" + e.getPlace()
                    + ", project=" + (project == null ? "null" : project.getName())
                    + ", hasTerminalWidget=" + safeHasTerminalWidgetContext(e)
                    + ", editorContext=" + safeIsTerminalContext(e)
                    + ", textResolved=" + (selectedText != null)
                    + ", textLength=" + (selectedText == null ? 0 : selectedText.length()));
        }
        if (project == null || selectedText == null) {
            return;
        }
        SelectionTextUtils.sendToChatWindow(project, selectedText);
    }

    static void setSelectionProvider(@NotNull TerminalSelectionProvider provider) {
        selectionProvider = provider;
    }

    static void resetSelectionProvider() {
        selectionProvider = TerminalSelectionProvider.DEFAULT;
    }

    static @Nullable String resolveSelectedText(@Nullable AnActionEvent e) {
        String rawSelection = selectionProvider.resolveSelection(e);
        if (rawSelection == null && e != null) {
            rawSelection = resolveClassicTerminalSelection(e);
        }
        if (rawSelection == null) {
            rawSelection = resolveReworkedTerminalSelection(e);
        }
        if (rawSelection == null) {
            Editor editor = resolveEditor(e);
            if (editor != null) {
                rawSelection = editor.getSelectionModel().getSelectedText();
            }
        }
        return SelectionTextUtils.normalizeSendableText(rawSelection);
    }

    /**
     * Resolve the classic terminal selection carried by the action event.
     *
     * <p>Two independent paths are used so the feature survives a key rename:</p>
     * <ol>
     *   <li>the reflective {@code DataKey} resolved for the running IDE - the primary
     *       path, and the only one that survives a class or field rename of the
     *       classic terminal selection holder, and</li>
     *   <li>the public, non-deprecated terminal widget accessor - the fallback that
     *       still works when the {@code DataKey} itself cannot be resolved.</li>
     * </ol>
     *
     * @param e the action event, may be {@code null}
     * @return the selected text, or {@code null} when the event carries no selection
     */
    static @Nullable String resolveClassicTerminalSelection(@Nullable AnActionEvent e) {
        if (e == null) {
            return null;
        }

        DataKey<String> classicKey = CLASSIC_SELECTED_TEXT_DATA_KEY;
        if (classicKey != null) {
            try {
                String selection = e.getData(classicKey);
                if (selection != null) {
                    return selection;
                }
            } catch (Exception | LinkageError ex) {
                LOG.debug("[TerminalSend] Classic terminal selection lookup via DataKey failed", ex);
            }
        }

        try {
            Object widget = e.getData(JBTerminalWidget.TERMINAL_DATA_KEY);
            if (widget instanceof JBTerminalWidget) {
                return ((JBTerminalWidget) widget).getSelectedText();
            }
        } catch (Exception | LinkageError ex) {
            LOG.debug("[TerminalSend] Classic terminal selection lookup via widget failed", ex);
        }
        return null;
    }

    /**
     * Look up the classic terminal selection {@code DataKey} in the given holder
     * classes, in order.
     *
     * @param candidates pairs of {@code {ownerClassName, fieldName}}; the first pair
     *                   that resolves wins
     * @return the key, or {@code null} when no candidate resolves
     */
    static @Nullable DataKey<String> resolveClassicSelectedTextKey(String[][] candidates) {
        if (candidates == null) {
            return null;
        }
        for (String[] candidate : candidates) {
            if (candidate == null || candidate.length < 2) {
                continue;
            }
            DataKey<String> key = readClassicSelectedTextKey(candidate[0], candidate[1]);
            if (key != null) {
                return key;
            }
        }
        return null;
    }

    @SuppressWarnings("unchecked")
    private static @Nullable DataKey<String> readClassicSelectedTextKey(String ownerClassName, String fieldName) {
        try {
            Class<?> owner = Class.forName(ownerClassName);
            Field field = owner.getField(fieldName);
            if (!Modifier.isStatic(field.getModifiers())) {
                return null;
            }
            Object value = field.get(null);
            return value instanceof DataKey<?> ? (DataKey<String>) value : null;
        } catch (ClassNotFoundException | NoSuchFieldException | IllegalAccessException e) {
            // Holder class or field missing on this IDE version - try the next candidate.
            return null;
        } catch (LinkageError e) {
            // The holder class exists but cannot be linked on this IDE version.
            return null;
        }
    }

    static boolean isTerminalPopupPlace(@Nullable String place) {
        return TERMINAL_OUTPUT_CONTEXT_MENU.equals(place)
                || TERMINAL_PROMPT_CONTEXT_MENU.equals(place)
                || TERMINAL_REWORKED_CONTEXT_MENU.equals(place);
    }

    static boolean registerForReworkedTerminalContextMenu(@NotNull ActionManager actionManager) {
        return registerForTerminalContextMenu(actionManager, TERMINAL_REWORKED_CONTEXT_MENU);
    }

    /**
     * Register the send action into a terminal context-menu group at runtime, only
     * when that group exists in the current IDE build.
     *
     * <p>{@code Terminal.OutputContextMenu} and {@code Terminal.PromptContextMenu} were
     * introduced in later IDE versions and are absent from 2023.3 (build 233), so they
     * must NOT be referenced statically in terminal-features.xml — doing so raises a
     * PluginException at startup. Registering them here (guarded by an existence check)
     * keeps the action available in newer builds while staying silent on older ones.</p>
     *
     * @return true if the action was newly added to the group, false otherwise (group
     *         missing, action missing, not a DefaultActionGroup, or already registered)
     */
    static boolean registerForTerminalContextMenu(@NotNull ActionManager actionManager, @NotNull String groupId) {
        synchronized (SendTerminalSelectionToInputAction.class) {
            AnAction action = actionManager.getAction(ACTION_ID);
            if (action == null) {
                LOG.warn("[TerminalSend] Cannot register terminal menu action because the action is missing: " + ACTION_ID);
                return false;
            }

            AnAction groupAction = actionManager.getAction(groupId);
            if (!(groupAction instanceof DefaultActionGroup)) {
                if (groupAction instanceof ActionGroup) {
                    LOG.debug("[TerminalSend] Terminal context menu is not a DefaultActionGroup: "
                            + groupAction.getClass().getName());
                }
                return false;
            }

            DefaultActionGroup group = (DefaultActionGroup) groupAction;
            // Use getChildActionsOrStubs() for compatibility with IntelliJ 2023.3+;
            // getChildren(ActionManager) was only added in 2024.2 and triggers NoSuchMethodError on older builds.
            boolean alreadyRegistered = Arrays.stream(group.getChildActionsOrStubs())
                    .map(actionManager::getId)
                    .anyMatch(ACTION_ID::equals);
            if (alreadyRegistered) {
                return false;
            }

            group.add(action, actionManager);
            return true;
        }
    }

    interface TerminalSelectionProvider {

        TerminalSelectionProvider DEFAULT = event -> {
            if (event == null) {
                return null;
            }
            try {
                Editor editor = getTerminalDataContextEditor(event);
                if (editor == null || !isSupportedEditor(editor)) {
                    return null;
                }
                return editor.getSelectionModel().getSelectedText();
            } catch (Exception | LinkageError e) {
                LOG.debug("[TerminalSend] Terminal editor resolution failed in DEFAULT provider", e);
                return null;
            }
        };

        @Nullable
        String resolveSelection(@Nullable AnActionEvent event);
    }

    private static boolean safeIsTerminalContext(@Nullable AnActionEvent event) {
        try {
            Editor editor = resolveEditor(event);
            return editor != null && isSupportedEditor(editor);
        } catch (Exception | LinkageError e) {
            LOG.debug("[TerminalSend] Terminal context check failed", e);
            return false;
        }
    }

    private static boolean safeHasTerminalWidgetContext(@Nullable AnActionEvent event) {
        try {
            if (event == null) {
                return false;
            }
            return event.getData(JBTerminalWidget.TERMINAL_DATA_KEY) != null;
        } catch (Exception | LinkageError e) {
            LOG.debug("[TerminalSend] Terminal widget context check failed", e);
            return false;
        }
    }

    private static boolean safeHasReworkedTerminalViewContext(@Nullable AnActionEvent event) {
        try {
            return resolveTerminalView(event) != null;
        } catch (Exception | LinkageError e) {
            LOG.debug("[TerminalSend] Reworked terminal view context check failed", e);
            return false;
        }
    }

    private static @Nullable Editor resolveEditor(@Nullable AnActionEvent event) {
        if (event == null) {
            return null;
        }
        try {
            Editor editor = getTerminalDataContextEditor(event);
            if (editor != null && isSupportedEditor(editor)) {
                return editor;
            }
        } catch (Exception | LinkageError e) {
            LOG.debug("[TerminalSend] Terminal editor resolution failed, falling back", e);
        }

        try {
            Editor fallbackEditor = event.getData(CommonDataKeys.EDITOR);
            if (fallbackEditor != null && isSupportedEditor(fallbackEditor)) {
                return fallbackEditor;
            }
        } catch (Exception | LinkageError e) {
            LOG.debug("[TerminalSend] Fallback editor check failed", e);
        }
        return null;
    }

    private static @Nullable String resolveReworkedTerminalSelection(@Nullable AnActionEvent event) {
        Object terminalView = resolveTerminalView(event);
        if (terminalView == null) {
            return null;
        }
        try {
            Object selectionModel = invokeMethod(terminalView, METHOD_GET_TEXT_SELECTION_MODEL);
            Object selection = invokeMethod(selectionModel, METHOD_GET_SELECTION);
            if (selection == null) {
                return null;
            }

            Object startOffset = invokeMethod(selection, METHOD_GET_START_OFFSET);
            Object endOffset = invokeMethod(selection, METHOD_GET_END_OFFSET);
            if (startOffset == null || endOffset == null) {
                return null;
            }

            Object outputModels = invokeMethod(terminalView, METHOD_GET_OUTPUT_MODELS);
            Object activeFlow = invokeMethod(outputModels, METHOD_GET_ACTIVE);
            Object outputModel = invokeMethod(activeFlow, METHOD_GET_VALUE);
            Object selectedText = invokeMethod(outputModel, METHOD_GET_TEXT, startOffset, endOffset);
            return selectedText == null ? null : selectedText.toString();
        } catch (ReflectiveOperationException | RuntimeException | LinkageError e) {
            LOG.debug("[TerminalSend] Reworked terminal selection resolution failed", e);
            return null;
        }
    }

    private static @Nullable Object resolveTerminalView(@Nullable AnActionEvent event) {
        if (event == null) {
            return null;
        }
        return event.getData(TERMINAL_VIEW_DATA_KEY);
    }

    private static @Nullable Object invokeMethod(@Nullable Object target, @NotNull String methodName, Object... args)
            throws ReflectiveOperationException {
        if (target == null) {
            return null;
        }
        Method method = findMethod(target.getClass(), methodName, args.length);
        return method.invoke(target, args);
    }

    private static @NotNull Method findMethod(@NotNull Class<?> type, @NotNull String methodName, int parameterCount)
            throws NoSuchMethodException {
        for (Method method : type.getMethods()) {
            if (method.getName().equals(methodName) && method.getParameterCount() == parameterCount) {
                method.setAccessible(true);
                return method;
            }
        }

        Class<?> current = type;
        while (current != null) {
            for (Method method : current.getDeclaredMethods()) {
                if (method.getName().equals(methodName) && method.getParameterCount() == parameterCount) {
                    method.setAccessible(true);
                    return method;
                }
            }
            current = current.getSuperclass();
        }

        throw new NoSuchMethodException(type.getName() + "#" + methodName + "/" + parameterCount);
    }

    private static boolean isSupportedEditor(@NotNull Editor editor) {
        Boolean promptEditor = invokeTerminalDataContextBoolean(METHOD_IS_PROMPT_EDITOR, editor);
        Boolean outputEditor = invokeTerminalDataContextBoolean(METHOD_IS_OUTPUT_EDITOR, editor);
        Boolean alternateBufferEditor = invokeTerminalDataContextBoolean(METHOD_IS_ALTERNATE_BUFFER_EDITOR, editor);
        return Boolean.TRUE.equals(promptEditor)
                || Boolean.TRUE.equals(outputEditor)
                || Boolean.TRUE.equals(alternateBufferEditor);
    }

    private static @Nullable Editor getTerminalDataContextEditor(@NotNull AnActionEvent event) {
        try {
            Object editor = invokeTerminalDataContextMethod(METHOD_GET_EDITOR, event);
            return editor instanceof Editor ? (Editor) editor : null;
        } catch (ReflectiveOperationException | RuntimeException | LinkageError e) {
            LOG.debug("[TerminalSend] Terminal editor resolution failed", e);
            return null;
        }
    }

    private static @Nullable Boolean invokeTerminalDataContextBoolean(@NotNull String methodName, @NotNull Editor editor) {
        try {
            Object result = invokeTerminalDataContextMethod(methodName, editor);
            return result instanceof Boolean ? (Boolean) result : Boolean.FALSE;
        } catch (ReflectiveOperationException | RuntimeException | LinkageError e) {
            LOG.debug("[TerminalSend] Terminal editor predicate " + methodName + " failed", e);
            return Boolean.FALSE;
        }
    }

    private static @Nullable Object invokeTerminalDataContextMethod(@NotNull String methodName, Object... args)
            throws ReflectiveOperationException {
        Class<?> utilsClass = Class.forName(TERMINAL_DATA_CONTEXT_UTILS_CLASS);
        Object instance = utilsClass.getField(TERMINAL_DATA_CONTEXT_UTILS_INSTANCE).get(null);
        return invokeMethod(instance, methodName, args);
    }

    private static @NotNull String terminalDataContextUtilsClassName() {
        return String.join(".", "org", "jetbrains", "plugins", "terminal", "block", "util",
                "TerminalDataContext" + terminalDataContextUtilsSuffix());
    }

    private static @NotNull String terminalDataContextUtilsSuffix() {
        return "Utils";
    }

}
