package com.qwenmate.ui.toolwindow;

import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Backoff, exhaustion and generation policy for auto re-arming the OSR full-frame
 * fence before the first frame has been published.
 *
 * <p>Before the first OSR full frame lands, a fence timeout may auto re-arm the fence
 * up to {@link #MAX_ATTEMPTS} times with a 300ms / 800ms / 1500ms backoff so a slow
 * cold start (large history hydration, JCEF first-paint warmup) recovers without user
 * action. Each granted retry belongs to the frontend-ready generation that was current
 * when it was scheduled: {@link #reset()} starts a new generation with a fresh budget
 * and makes every earlier retry stale, so a callback from an obsolete page generation
 * can never re-arm the fence.</p>
 *
 * <p>This class is pure state: it performs no logging and touches no Swing/alarm
 * machinery, so the {@link QwenMateChatWindow} keeps ownership of the existing
 * {@code [WebviewSurface]} log lines and the actual alarm scheduling.</p>
 */
final class OsrFirstFrameRetryPolicy {

    /** Backoff delays (ms) for auto re-arming the OSR fence before the first frame lands. */
    static final long[] RETRY_BACKOFF_MS = {300L, 800L, 1500L};

    static final int MAX_ATTEMPTS = RETRY_BACKOFF_MS.length;

    /** Outcome of asking the policy whether another retry may be scheduled. */
    enum Outcome {
        /** A retry slot was granted for the current generation. */
        SCHEDULED,
        /** All retries for the current generation have been consumed. */
        EXHAUSTED,
        /** No retry: the attempt was ineligible or another caller already claimed the slot. */
        SKIPPED
    }

    /** One granted retry slot, bound to the generation that granted it. */
    static final class Retry {
        private final long generation;
        private final int retryIndex;
        private final int retryNumber;
        private final int totalRetries;
        private final long delayMs;

        private Retry(long generation, int retryIndex, int totalRetries, long delayMs) {
            this.generation = generation;
            this.retryIndex = retryIndex;
            this.retryNumber = retryIndex + 1;
            this.totalRetries = totalRetries;
            this.delayMs = delayMs;
        }

        long generation() {
            return generation;
        }

        int retryIndex() {
            return retryIndex;
        }

        /** 1-based retry number used in the {@code [WebviewSurface]} log lines and trigger. */
        int retryNumber() {
            return retryNumber;
        }

        int totalRetries() {
            return totalRetries;
        }

        long delayMs() {
            return delayMs;
        }
    }

    /** Result of {@link #nextRetry(boolean)}: outcome plus the granted retry when scheduled. */
    static final class Decision {
        private final Outcome outcome;
        private final Retry retry;

        private Decision(Outcome outcome, Retry retry) {
            this.outcome = outcome;
            this.retry = retry;
        }

        Outcome outcome() {
            return outcome;
        }

        boolean isScheduled() {
            return outcome == Outcome.SCHEDULED;
        }

        boolean isExhausted() {
            return outcome == Outcome.EXHAUSTED;
        }

        Retry retry() {
            return retry;
        }
    }

    private final AtomicInteger retryCount = new AtomicInteger();
    private final AtomicLong generation = new AtomicLong();

    /**
     * Starts a new frontend-ready generation with a fresh retry budget. Callers holding
     * previously granted {@link Retry} slots from an older generation must treat them as
     * cancelled.
     *
     * @return the new generation number
     */
    long reset() {
        long nextGeneration = generation.incrementAndGet();
        retryCount.set(0);
        return nextGeneration;
    }

    long generation() {
        return generation.get();
    }

    /** Number of retry slots consumed in the current generation. */
    int attemptsUsed() {
        return retryCount.get();
    }

    /**
     * Grants the next retry slot when {@code eligible} is true. Ineligible attempts never
     * consume budget; once {@link #MAX_ATTEMPTS} slots were granted the outcome stays
     * {@link Outcome#EXHAUSTED} until {@link #reset()} starts a new generation.
     */
    Decision nextRetry(boolean eligible) {
        if (!eligible) {
            return new Decision(Outcome.SKIPPED, null);
        }
        int retryIndex = retryCount.get();
        if (retryIndex >= MAX_ATTEMPTS) {
            return new Decision(Outcome.EXHAUSTED, null);
        }
        if (!retryCount.compareAndSet(retryIndex, retryIndex + 1)) {
            return new Decision(Outcome.SKIPPED, null);
        }
        return new Decision(Outcome.SCHEDULED,
                new Retry(generation.get(), retryIndex, MAX_ATTEMPTS, RETRY_BACKOFF_MS[retryIndex]));
    }

    /**
     * Whether an already scheduled retry may still fire: it must belong to the current
     * generation, the frontend must still be ready, and the attempt must still be
     * eligible (window not disposed, first frame unpublished, browser unchanged).
     */
    boolean isRetryCurrent(Retry retry, boolean frontendReady, boolean attemptStillEligible) {
        return retry != null
                && retry.generation() == generation.get()
                && frontendReady
                && attemptStillEligible;
    }
}
