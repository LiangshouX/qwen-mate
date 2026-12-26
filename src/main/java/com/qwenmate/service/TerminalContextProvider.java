package com.qwenmate.service;

import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.project.Project;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.util.List;

/**
 * Core-facing bridge to the optional Terminal plugin. Registered only by
 * terminal-features.xml, so callers in non-terminal packages can depend on this
 * interface without referencing Terminal/JediTerm classes.
 */
public interface TerminalContextProvider {

    /** Snapshot of one terminal tab; content is read lazily. */
    interface TerminalContext {
        @NotNull
        String getTitle();

        @NotNull
        String getContent();
    }

    @NotNull
    List<TerminalContext> getTerminals(@NotNull Project project);

    @Nullable
    static TerminalContextProvider tryGet() {
        try {
            return ApplicationManager.getApplication().getService(TerminalContextProvider.class);
        } catch (Throwable t) {
            return null;
        }
    }
}
