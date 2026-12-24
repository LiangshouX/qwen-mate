package com.qwenmate.ui;

import org.junit.Assert;
import org.junit.Test;

import javax.swing.JButton;
import javax.swing.JPanel;
import java.awt.Component;
import java.awt.Container;
import java.util.concurrent.atomic.AtomicInteger;

public class ErrorPanelBuilderTest {

    @Test
    public void centeredPanelActionButtonInvokesCallback() {
        AtomicInteger invocations = new AtomicInteger();
        JPanel panel = ErrorPanelBuilder.buildCenteredPanel(
                "!",
                "JCEF disabled",
                "Enable it and restart",
                "Enable JCEF",
                invocations::incrementAndGet
        );

        JButton button = findButton(panel);
        Assert.assertNotNull(button);
        Assert.assertEquals("Enable JCEF", button.getText());

        button.doClick();

        Assert.assertEquals(1, invocations.get());
    }

    @Test
    public void errorPanelWithRetryOverloadRendersRetryAndCopyButtonsAndInvokesRetry() {
        AtomicInteger retries = new AtomicInteger();
        JPanel panel = ErrorPanelBuilder.build(
                "AI Bridge unavailable",
                "Bridge preparation failed",
                "C:\\nodejs\\node.exe",
                path -> { },
                retries::incrementAndGet,
                "diagnostic summary"
        );

        JButton retryButton = findButtonByText(panel, ErrorPanelBuilder.RETRY_BUTTON_TEXT);
        JButton copyButton = findButtonByText(panel, ErrorPanelBuilder.COPY_DIAGNOSTICS_BUTTON_TEXT);
        Assert.assertNotNull("Retry button must be rendered by the onRetry overload", retryButton);
        Assert.assertNotNull("Copy diagnostics button must be rendered", copyButton);
        Assert.assertTrue(retryButton.isEnabled());

        retryButton.doClick();

        Assert.assertEquals(1, retries.get());
    }

    @Test
    public void simpleErrorPanelWithRetryOverloadInvokesRetryCallback() {
        AtomicInteger retries = new AtomicInteger();
        JPanel panel = ErrorPanelBuilder.build(
                "AI Bridge unavailable",
                "Bridge preparation timed out",
                retries::incrementAndGet,
                "diagnostics"
        );

        JButton retryButton = findButtonByText(panel, ErrorPanelBuilder.RETRY_BUTTON_TEXT);
        Assert.assertNotNull(retryButton);
        Assert.assertNotNull(findButtonByText(panel, ErrorPanelBuilder.COPY_DIAGNOSTICS_BUTTON_TEXT));

        retryButton.doClick();

        Assert.assertEquals(1, retries.get());
    }

    private static JButton findButton(Container container) {
        for (Component component : container.getComponents()) {
            if (component instanceof JButton) {
                return (JButton) component;
            }
            if (component instanceof Container) {
                JButton nestedButton = findButton((Container) component);
                if (nestedButton != null) {
                    return nestedButton;
                }
            }
        }
        return null;
    }

    private static JButton findButtonByText(Container container, String text) {
        for (Component component : container.getComponents()) {
            if (component instanceof JButton && text.equals(((JButton) component).getText())) {
                return (JButton) component;
            }
            if (component instanceof Container) {
                JButton nestedButton = findButtonByText((Container) component, text);
                if (nestedButton != null) {
                    return nestedButton;
                }
            }
        }
        return null;
    }
}
