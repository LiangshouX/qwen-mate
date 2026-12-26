package com.qwenmate.ui.toolwindow;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * Tests for {@link OsrFirstFrameRetryPolicy}: 300ms / 800ms / 1500ms backoff,
 * 3-attempt exhaustion, eligibility gating, and generation cancellation.
 */
public class OsrFirstFrameRetryPolicyTest {

    @Test
    public void backoffSequenceIs300Then800Then1500() {
        OsrFirstFrameRetryPolicy policy = new OsrFirstFrameRetryPolicy();
        long[] expectedDelays = {300L, 800L, 1500L};

        for (int i = 0; i < expectedDelays.length; i++) {
            OsrFirstFrameRetryPolicy.Decision decision = policy.nextRetry(true);
            assertTrue("retry " + (i + 1) + " must be scheduled", decision.isScheduled());
            assertFalse(decision.isExhausted());
            OsrFirstFrameRetryPolicy.Retry retry = decision.retry();
            assertNotNull(retry);
            assertEquals(i, retry.retryIndex());
            assertEquals(i + 1, retry.retryNumber());
            assertEquals(expectedDelays.length, retry.totalRetries());
            assertEquals(expectedDelays[i], retry.delayMs());
            assertEquals(i + 1, policy.attemptsUsed());
        }
    }

    @Test
    public void fourthRequestIsExhaustedWithoutOverflowingTheBudget() {
        OsrFirstFrameRetryPolicy policy = new OsrFirstFrameRetryPolicy();
        for (int i = 0; i < OsrFirstFrameRetryPolicy.MAX_ATTEMPTS; i++) {
            assertTrue(policy.nextRetry(true).isScheduled());
        }

        OsrFirstFrameRetryPolicy.Decision exhausted = policy.nextRetry(true);

        assertTrue(exhausted.isExhausted());
        assertFalse(exhausted.isScheduled());
        assertEquals(OsrFirstFrameRetryPolicy.Outcome.EXHAUSTED, exhausted.outcome());
        assertNull(exhausted.retry());
        assertEquals(3, policy.attemptsUsed());
        // Exhaustion is sticky until the next generation starts.
        assertTrue(policy.nextRetry(true).isExhausted());
        assertEquals(3, policy.attemptsUsed());
    }

    @Test
    public void ineligibleAttemptIsSkippedWithoutConsumingBudget() {
        OsrFirstFrameRetryPolicy policy = new OsrFirstFrameRetryPolicy();

        OsrFirstFrameRetryPolicy.Decision skipped = policy.nextRetry(false);

        assertFalse(skipped.isScheduled());
        assertFalse(skipped.isExhausted());
        assertEquals(OsrFirstFrameRetryPolicy.Outcome.SKIPPED, skipped.outcome());
        assertNull(skipped.retry());
        assertEquals(0, policy.attemptsUsed());

        // The full 300 -> 800 -> 1500 budget is still available.
        assertEquals(300L, policy.nextRetry(true).retry().delayMs());
        assertEquals(800L, policy.nextRetry(true).retry().delayMs());
        assertEquals(1500L, policy.nextRetry(true).retry().delayMs());
    }

    @Test
    public void retryIsCurrentOnlyWhileGenerationFrontendAndAttemptStayEligible() {
        OsrFirstFrameRetryPolicy policy = new OsrFirstFrameRetryPolicy();
        policy.reset();
        OsrFirstFrameRetryPolicy.Retry retry = policy.nextRetry(true).retry();
        assertNotNull(retry);

        assertTrue(policy.isRetryCurrent(retry, true, true));
        assertFalse("frontend not ready must cancel the retry", policy.isRetryCurrent(retry, false, true));
        assertFalse("ineligible attempt must cancel the retry", policy.isRetryCurrent(retry, true, false));
        assertFalse(policy.isRetryCurrent(retry, false, false));
        assertFalse(policy.isRetryCurrent(null, true, true));
    }

    @Test
    public void resetCancelsPendingRetryFromOlderGeneration() {
        OsrFirstFrameRetryPolicy policy = new OsrFirstFrameRetryPolicy();
        long firstGeneration = policy.reset();
        OsrFirstFrameRetryPolicy.Retry staleRetry = policy.nextRetry(true).retry();

        long secondGeneration = policy.reset();

        assertTrue(secondGeneration > firstGeneration);
        assertEquals(secondGeneration, policy.generation());
        assertEquals(0, policy.attemptsUsed());
        assertFalse("a retry granted before reset must never fire",
                policy.isRetryCurrent(staleRetry, true, true));

        OsrFirstFrameRetryPolicy.Retry freshRetry = policy.nextRetry(true).retry();
        assertEquals(300L, freshRetry.delayMs());
        assertTrue(policy.isRetryCurrent(freshRetry, true, true));
        assertFalse(policy.isRetryCurrent(staleRetry, true, true));
    }

    @Test
    public void resetRestoresFullBudgetAfterExhaustion() {
        OsrFirstFrameRetryPolicy policy = new OsrFirstFrameRetryPolicy();
        assertTrue(policy.nextRetry(true).isScheduled());
        assertTrue(policy.nextRetry(true).isScheduled());
        assertTrue(policy.nextRetry(true).isScheduled());
        assertTrue(policy.nextRetry(true).isExhausted());

        policy.reset();

        assertEquals(0, policy.attemptsUsed());
        assertEquals(300L, policy.nextRetry(true).retry().delayMs());
        assertEquals(800L, policy.nextRetry(true).retry().delayMs());
        assertEquals(1500L, policy.nextRetry(true).retry().delayMs());
        assertTrue(policy.nextRetry(true).isExhausted());
    }

    @Test
    public void concurrentSchedulingNeverGrantsMoreThanThreeRetries() throws Exception {
        OsrFirstFrameRetryPolicy policy = new OsrFirstFrameRetryPolicy();
        int threads = 8;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<OsrFirstFrameRetryPolicy.Decision>> futures = new ArrayList<>();
        try {
            for (int i = 0; i < threads; i++) {
                futures.add(pool.submit(() -> {
                    start.await(5, TimeUnit.SECONDS);
                    return policy.nextRetry(true);
                }));
            }
            start.countDown();
            int scheduled = 0;
            int skipped = 0;
            int exhausted = 0;
            for (Future<OsrFirstFrameRetryPolicy.Decision> future : futures) {
                OsrFirstFrameRetryPolicy.Decision decision = future.get(5, TimeUnit.SECONDS);
                if (decision.isScheduled()) {
                    scheduled++;
                } else if (decision.isExhausted()) {
                    exhausted++;
                } else {
                    skipped++;
                }
            }
            assertEquals(3, scheduled);
            assertEquals(3, policy.attemptsUsed());
            assertEquals(threads, scheduled + skipped + exhausted);
        } finally {
            pool.shutdownNow();
        }
    }
}
