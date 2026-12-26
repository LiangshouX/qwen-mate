package com.qwenmate.ui;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.diagnostic.Logger;
import com.intellij.ui.jcef.JBCefBrowser;
import com.intellij.util.concurrency.AppExecutorUtil;

import javax.swing.JPanel;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

/**
 * Webview render watchdog for JCEF stall/black-screen recovery.
 * Monitors heartbeat signals from the webview and triggers reload or recreate
 * when the webview becomes unresponsive.
 */
public class WebviewWatchdog {

    private static final Logger LOG = Logger.getInstance(WebviewWatchdog.class);

    private static final long HEARTBEAT_TIMEOUT_MS = 45_000L;
    private static final long WATCHDOG_INTERVAL_MS = 10_000L;
    private static final long RECOVERY_COOLDOWN_MS = 60_000L;
    private static final long STARTUP_READY_TIMEOUT_MS = 30_000L;
    private static final long STARTUP_RECOVERY_COOLDOWN_MS = 15_000L;
    private static final int MAX_STARTUP_RECOVERY_ATTEMPTS = 2;
    /**
     * Grace period after {@code frontendReady == true} while the window stays visible
     * before a still-unpublished first OSR frame is treated as stalled and self-healed.
     */
    static final long FIRST_FRAME_READY_VISIBLE_TIMEOUT_MS = 8_000L;
    /**
     * Second-stage escalation threshold: when the 8s self-heal did not land a first OSR
     * frame either, a visible, non-streaming, still-unpublished OSR page is reloaded once
     * per page lifecycle.
     */
    static final long FIRST_FRAME_ESCALATION_RELOAD_TIMEOUT_MS = 25_000L;

    private volatile boolean hasPublishedFirstFrame = false;
    private volatile long frontendReadyAtMs = 0L;
    private final AtomicBoolean firstFrameSelfHealTriggered = new AtomicBoolean();
    // Deliberately NOT reset by markFrontendReady(): an automatic reload re-announces
    // readiness, so resetting here would loop the escalation forever. Only a published
    // first frame or an explicit manual restart restores the escalation budget.
    private final AtomicBoolean firstFrameReloadEscalated = new AtomicBoolean();
    private volatile Runnable onFirstFrameSelfHeal = () -> { };
    /** Whether the active browser renders off-screen (OSR). Defaults to true for legacy tests. */
    private volatile BooleanSupplier osrModeCheck = () -> true;

    private volatile long lastHeartbeatAtMs;
    private volatile long lastRafAtMs;
    private volatile String lastVisibility = null;
    private volatile Boolean lastHasFocus = null;
    private volatile int stallCount = 0;
    private volatile long lastRecoveryAtMs = 0L;
    private volatile ScheduledFuture<?> watchdogFuture = null;
    private final AtomicBoolean recoveryPending = new AtomicBoolean();
    private final AtomicInteger startupRecoveryAttempts = new AtomicInteger();

    private final JPanel mainPanel;
    private final BooleanSupplier browserAvailableCheck;
    private final Runnable onReloadWebview;
    private final Runnable onRecreateWebview;
    private final DisposedCheck disposedCheck;

    /**
     * Provides access to the current browser instance.
     */
    public interface BrowserProvider {
        JBCefBrowser getBrowser();
    }

    /**
     * Checks if the parent component has been disposed.
     */
    public interface DisposedCheck {
        boolean isDisposed();
    }

    /**
     * Checks if the backend is currently streaming.
     * During active streaming, JCEF IPC saturation is expected and reloading
     * the webview would destroy React state while the backend continues working.
     */
    public interface StreamActiveCheck {
        boolean isStreamActive();
    }

    public interface ReadyCheck {
        boolean isFrontendReady();
    }

    // Extended timeout during active streaming — IPC saturation is expected
    // when pushing large message payloads.  Reloading would destroy React state
    // and the backend would continue pushing to a blank page.
    private static final long STREAMING_HEARTBEAT_TIMEOUT_MS = 180_000L; // 3 minutes

    private final StreamActiveCheck streamActiveCheck;
    private final ReadyCheck readyCheck;
    private final LongSupplier currentTimeMillis;
    private final Consumer<Runnable> recoveryExecutor;
    private final Runnable onStartupRecoveryExhausted;
    private final AtomicBoolean startupRecoveryExhaustedNotified = new AtomicBoolean();

    public WebviewWatchdog(
            JPanel mainPanel,
            BrowserProvider browserProvider,
            Runnable onReloadWebview,
            Runnable onRecreateWebview,
            DisposedCheck disposedCheck,
            StreamActiveCheck streamActiveCheck,
            ReadyCheck readyCheck,
            Runnable onStartupRecoveryExhausted
    ) {
        this(
                mainPanel,
                () -> browserProvider.getBrowser() != null,
                onReloadWebview,
                onRecreateWebview,
                disposedCheck,
                streamActiveCheck,
                readyCheck,
                System::currentTimeMillis,
                runnable -> ApplicationManager.getApplication().invokeLater(runnable),
                onStartupRecoveryExhausted
        );
    }

    WebviewWatchdog(
            JPanel mainPanel,
            BooleanSupplier browserAvailableCheck,
            Runnable onReloadWebview,
            Runnable onRecreateWebview,
            DisposedCheck disposedCheck,
            StreamActiveCheck streamActiveCheck,
            ReadyCheck readyCheck,
            LongSupplier currentTimeMillis,
            Consumer<Runnable> recoveryExecutor,
            Runnable onStartupRecoveryExhausted
    ) {
        this.mainPanel = mainPanel;
        this.browserAvailableCheck = browserAvailableCheck;
        this.onReloadWebview = onReloadWebview;
        this.onRecreateWebview = onRecreateWebview;
        this.disposedCheck = disposedCheck;
        this.streamActiveCheck = streamActiveCheck;
        this.readyCheck = readyCheck;
        this.currentTimeMillis = currentTimeMillis;
        this.recoveryExecutor = recoveryExecutor;
        this.onStartupRecoveryExhausted = onStartupRecoveryExhausted;
        long now = currentTimeMillis.getAsLong();
        this.lastHeartbeatAtMs = now;
        this.lastRafAtMs = now;
    }

    /**
     * Start the watchdog scheduler.
     */
    public void start() {
        if (watchdogFuture != null) {
            return;
        }

        watchdogFuture = AppExecutorUtil.getAppScheduledExecutorService().scheduleWithFixedDelay(() -> {
            try {
                checkHealth();
            } catch (Exception e) {
                LOG.debug("[WebviewWatchdog] Unexpected error: " + e.getMessage(), e);
            }
        }, WATCHDOG_INTERVAL_MS, WATCHDOG_INTERVAL_MS, TimeUnit.MILLISECONDS);
    }

    /**
     * Stop the watchdog scheduler.
     */
    public void stop() {
        if (watchdogFuture != null) {
            watchdogFuture.cancel(true);
            watchdogFuture = null;
        }
    }

    /**
     * Handle a heartbeat message from the webview.
     */
    public void handleHeartbeat(String content) {
        long now = currentTimeMillis.getAsLong();
        lastHeartbeatAtMs = now;

        if (content == null || content.isEmpty()) {
            lastRafAtMs = now;
            lastVisibility = null;
            lastHasFocus = null;
            return;
        }

        try {
            JsonObject json = new Gson().fromJson(content, JsonObject.class);
            if (json != null) {
                if (json.has("raf")) {
                    lastRafAtMs = json.get("raf").getAsLong();
                } else {
                    lastRafAtMs = now;
                }
                if (json.has("visibility")) {
                    lastVisibility = json.get("visibility").getAsString();
                }
                if (json.has("focus")) {
                    lastHasFocus = json.get("focus").getAsBoolean();
                }
            }
        } catch (Exception ignored) {
            // Non-JSON heartbeat payload (backward compatibility)
            lastRafAtMs = now;
        }
    }

    /**
     * Reset heartbeat timestamps (e.g., after a recovery action).
     */
    public void resetTimestamps() {
        long now = currentTimeMillis.getAsLong();
        lastHeartbeatAtMs = now;
        lastRafAtMs = now;
        lastVisibility = null;
        lastHasFocus = null;
    }

    public void markFrontendReady() {
        hasPublishedFirstFrame = false;
        frontendReadyAtMs = currentTimeMillis.getAsLong();
        firstFrameSelfHealTriggered.set(false);
        resetTimestamps();
        resetRecoveryState();
    }

    /** Record that the first full OSR frame has been published for the current page. */
    public void markFirstFramePublished() {
        hasPublishedFirstFrame = true;
        firstFrameSelfHealTriggered.set(false);
        firstFrameReloadEscalated.set(false);
    }

    /** Whether the current frontend page has published at least one full first frame. */
    public boolean hasPublishedFirstFrame() {
        return hasPublishedFirstFrame;
    }

    /** Install the one-shot surface refresh used when the first frame is overdue. */
    public void setFirstFrameSelfHeal(Runnable onFirstFrameSelfHeal) {
        this.onFirstFrameSelfHeal = onFirstFrameSelfHeal != null ? onFirstFrameSelfHeal : () -> { };
    }

    /**
     * Gate the OSR first-frame monitor (8s self-heal and 25s single reload escalation).
     * Windowed (non-OSR) JCEF never publishes an OSR frame, so callers inject a check
     * that reports whether the current browser is off-screen rendered. A null supplier
     * restores the default (monitor enabled) used by standalone watchdog tests.
     */
    public void setOsrModeCheck(BooleanSupplier osrModeCheck) {
        this.osrModeCheck = osrModeCheck != null ? osrModeCheck : () -> true;
    }

    /** Visible-duration threshold used by the first-frame self-heal monitor (test seam). */
    static long firstFrameReadyVisibleTimeoutMs() {
        return FIRST_FRAME_READY_VISIBLE_TIMEOUT_MS;
    }

    /** Reload-escalation threshold used by the OSR first-frame monitor (test seam). */
    static long firstFrameEscalationReloadTimeoutMs() {
        return FIRST_FRAME_ESCALATION_RELOAD_TIMEOUT_MS;
    }

    /** Give an activated tab one heartbeat window before evaluating stale metadata. */
    public void markTabActivated() {
        resetTimestamps();
        resetRecoveryState();
    }

    /**
     * Re-arm startup monitoring after a user-initiated restart: fresh heartbeat
     * window plus a restored startup retry budget. Browser mounting already
     * resets timestamps and (re)starts the scheduler, but a budget exhausted by
     * earlier automatic recoveries stays exhausted — without this reset a manual
     * restart would fall straight back into an unmonitored white page.
     */
    public void resetForManualRestart() {
        hasPublishedFirstFrame = false;
        firstFrameSelfHealTriggered.set(false);
        firstFrameReloadEscalated.set(false);
        resetRecoveryState();
        resetTimestamps();
    }

    private boolean osrModeEnabled() {
        try {
            return osrModeCheck.getAsBoolean();
        } catch (RuntimeException | LinkageError e) {
            return true;
        }
    }

    void checkHealth() {
        if (disposedCheck.isDisposed()) { return; }
        boolean frontendReady = readyCheck.isFrontendReady();

        long now = currentTimeMillis.getAsLong();
        long heartbeatAgeMs = now - lastHeartbeatAtMs;
        long rafAgeMs = now - lastRafAtMs;

        boolean visible = lastVisibility == null || "visible".equals(lastVisibility);
        boolean focused = lastHasFocus == null || lastHasFocus;
        if (!shouldMonitor(frontendReady, mainPanel.isShowing(), visible, focused)) {
            return;
        }

        // First-frame monitor: frontend is ready and the window has been visible for 8s
        // without any published OSR frame -> log a WARN and trigger one surface refresh.
        // Windowed (non-OSR) browsers are gated out here: they publish through the
        // windowed surface refresh path and would only produce false first-frame alarms.
        if (osrModeEnabled() && frontendReady && !hasPublishedFirstFrame && frontendReadyAtMs > 0) {
            long readyAgeMs = now - frontendReadyAtMs;
            if (readyAgeMs >= FIRST_FRAME_READY_VISIBLE_TIMEOUT_MS
                    && firstFrameSelfHealTriggered.compareAndSet(false, true)) {
                LOG.warn("[WebviewWatchdog] frontendReady for " + readyAgeMs
                        + "ms (visible=" + mainPanel.isShowing()
                        + ") but no first frame has been published; triggering one surface refresh self-heal");
                try {
                    onFirstFrameSelfHeal.run();
                } catch (RuntimeException e) {
                    LOG.debug("[WebviewWatchdog] First-frame self-heal trigger failed: " + e.getMessage(), e);
                }
            }
            // Second stage: the surface-refresh self-heal did not land a first OSR frame
            // either. After 25s of visible readiness without active streaming, escalate
            // ONCE per page lifecycle to reloadWebview. The escalation lock survives
            // markFrontendReady() so the automatic reload cannot re-arm this branch.
            if (readyAgeMs >= FIRST_FRAME_ESCALATION_RELOAD_TIMEOUT_MS
                    && !streamActiveCheck.isStreamActive()
                    && firstFrameReloadEscalated.compareAndSet(false, true)) {
                LOG.warn("[WebviewWatchdog] First OSR frame still unpublished after " + readyAgeMs
                        + "ms; escalating once to reloadWebview");
                lastRecoveryAtMs = now;
                recoveryExecutor.accept(onReloadWebview);
            }
        }

        long recoveryCooldownMs = recoveryCooldownMs(frontendReady);
        if (now - lastRecoveryAtMs < recoveryCooldownMs) {
            return;
        }

        // During active streaming, JCEF IPC saturation is expected with large payloads.
        // Use a much longer timeout to avoid destroying React state unnecessarily.
        // Reloading during streaming causes "fake death": backend continues working
        // but the webview shows empty content because streaming state is lost.
        boolean streaming = streamActiveCheck.isStreamActive();
        long effectiveTimeoutMs = heartbeatTimeoutMs(frontendReady, streaming);

        boolean stalled = heartbeatAgeMs > effectiveTimeoutMs || rafAgeMs > effectiveTimeoutMs;
        if (!stalled) {
            stallCount = 0;
            return;
        }

        scheduleRecoveryCheck();
    }

    boolean tryAcquireRecoveryPermit(boolean frontendReady) {
        if (frontendReady) {
            return true;
        }

        while (true) {
            int attempts = startupRecoveryAttempts.get();
            if (attempts >= MAX_STARTUP_RECOVERY_ATTEMPTS) {
                return false;
            }
            if (startupRecoveryAttempts.compareAndSet(attempts, attempts + 1)) {
                return true;
            }
        }
    }

    private void resetRecoveryState() {
        stallCount = 0;
        lastRecoveryAtMs = 0L;
        startupRecoveryAttempts.set(0);
        startupRecoveryExhaustedNotified.set(false);
    }

    static long heartbeatTimeoutMs(boolean frontendReady, boolean streaming) {
        if (!frontendReady) {
            return STARTUP_READY_TIMEOUT_MS;
        }
        return streaming ? STREAMING_HEARTBEAT_TIMEOUT_MS : HEARTBEAT_TIMEOUT_MS;
    }

    static long recoveryCooldownMs(boolean frontendReady) {
        return frontendReady ? RECOVERY_COOLDOWN_MS : STARTUP_RECOVERY_COOLDOWN_MS;
    }

    static boolean shouldMonitor(boolean frontendReady,
                                 boolean panelShowing,
                                 boolean pageVisible,
                                 boolean pageFocused) {
        // A hidden JCEF page cannot advance requestAnimationFrame or complete
        // frontend startup reliably. Treat visibility as a lifecycle gate for
        // both startup and runtime health checks; tab activation resets the
        // timestamps before monitoring resumes.
        // Editor focus is independent from webview render health.
        return panelShowing && pageVisible;
    }

    private void scheduleRecoveryCheck() {
        if (!recoveryPending.compareAndSet(false, true)) {
            return;
        }
        try {
            recoveryExecutor.accept(() -> {
                try {
                    executeRecoveryIfStillRequired();
                } finally {
                    recoveryPending.set(false);
                }
            });
        } catch (RuntimeException e) {
            recoveryPending.set(false);
            throw e;
        }
    }

    private void executeRecoveryIfStillRequired() {
        if (disposedCheck.isDisposed()) { return; }
        boolean frontendReady = readyCheck.isFrontendReady();
        boolean visible = lastVisibility == null || "visible".equals(lastVisibility);
        boolean focused = lastHasFocus == null || lastHasFocus;
        if (!shouldMonitor(frontendReady, mainPanel.isShowing(), visible, focused)) {
            return;
        }

        long now = currentTimeMillis.getAsLong();
        if (now - lastRecoveryAtMs < recoveryCooldownMs(frontendReady)) {
            return;
        }
        long heartbeatAgeMs = now - lastHeartbeatAtMs;
        long rafAgeMs = now - lastRafAtMs;
        long effectiveTimeoutMs = heartbeatTimeoutMs(
                frontendReady, streamActiveCheck.isStreamActive());
        if (heartbeatAgeMs <= effectiveTimeoutMs && rafAgeMs <= effectiveTimeoutMs) {
            stallCount = 0;
            return;
        }
        if (!tryAcquireRecoveryPermit(frontendReady)) {
            // Permit denial only happens while frontend is not ready and the
            // bounded startup budget is spent. Surface it once instead of
            // failing silently — a white page with no UI leaves the user
            // with no way to recover.
            if (startupRecoveryExhaustedNotified.compareAndSet(false, true)) {
                LOG.warn("[WebviewWatchdog] Startup recovery budget exhausted; "
                        + "switching to the manual-restart panel");
                onStartupRecoveryExhausted.run();
            }
            return;
        }

        stallCount += 1;
        String reason = "frontendReady=" + frontendReady
                + ", heartbeatAgeMs=" + heartbeatAgeMs + ", rafAgeMs=" + rafAgeMs;
        LOG.warn("[WebviewWatchdog] Webview appears stalled (" + stallCount
                + "), attempting recovery. " + reason);

        lastRecoveryAtMs = now;
        lastHeartbeatAtMs = now;
        lastRafAtMs = now;

        if (stallCount <= 1 && browserAvailableCheck.getAsBoolean()) {
            onReloadWebview.run();
        } else {
            onRecreateWebview.run();
            stallCount = 0;
        }

        if (!frontendReady && startupRecoveryAttempts.get() == MAX_STARTUP_RECOVERY_ATTEMPTS) {
            LOG.warn("[WebviewWatchdog] Startup recovery limit reached; "
                    + "waiting for frontend readiness or tab activation before retrying");
        }
    }
}
