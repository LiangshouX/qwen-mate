package com.qwenmate.bridge;

import com.intellij.openapi.progress.ProgressIndicator;
import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileSystemException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * Regression tests for the BridgeDirectoryResolver recovery path:
 * a failed extraction round must publish a fresh readiness future on retry,
 * and an unwritable plugin directory must fall back to the runtime directory.
 */
public class BridgeDirectoryResolverRetryTest {

    @Test
    public void failedExtractionRetryCreatesFreshFutureAndRecovers() throws Exception {
        Path root = Files.createTempDirectory("qm-bridge-retry");
        File pluginDir = Files.createDirectory(root.resolve("plugin")).toFile();
        File archive = Files.createFile(pluginDir.toPath().resolve("ai-bridge.zip")).toFile();
        String signature = "1.2.0:0123456789abcdef0123456789abcdef";
        RecordingResolver resolver = new RecordingResolver(pluginDir, archive, signature,
                root.resolve("runtime/ai-bridge"), true);
        resolver.failFallbackExtraction = true;

        // First round: every primary attempt hits an antivirus-style file lock and
        // the fallback target is also unavailable, so the round fails with false.
        // IntelliJ's DefaultLogger.error() throws AssertionError in lightweight test
        // mode after the failed round has already published its false readiness future.
        resolver.lockFailuresRemaining = 4;
        File failed = null;
        try {
            failed = resolver.findSdkDir();
        } catch (AssertionError expected) {
            // Expected: the resolver logs the extraction failure through LOG.error().
        }

        assertNull(failed);
        assertFalse(resolver.isExtractionComplete());
        assertFalse(resolver.isExtractionInProgress());
        CompletableFuture<Boolean> failedFuture = resolver.getExtractionFuture();
        assertTrue(failedFuture.isDone());
        assertFalse(failedFuture.get(1, TimeUnit.SECONDS));
        assertEquals(Arrays.asList(200L, 500L, 1000L), resolver.sleepDelaysMs);

        // Second round: the lock clears; retry must start a brand-new future and complete true.
        resolver.lockFailuresRemaining = 0;
        File recovered = resolver.findSdkDir();

        assertNotNull(recovered);
        assertEquals(new File(pluginDir, "ai-bridge").getCanonicalFile(), recovered.getCanonicalFile());
        assertTrue(resolver.isExtractionComplete());
        CompletableFuture<Boolean> retryFuture = resolver.getExtractionFuture();
        assertNotSame("Retry must replace the old failed readiness future", failedFuture, retryFuture);
        assertTrue(retryFuture.isDone());
        assertTrue(retryFuture.get(1, TimeUnit.SECONDS));
        assertTrue(new File(recovered, "channel-manager.js").isFile());
        assertEquals(signature, Files.readString(new File(recovered, ".bridge-version").toPath(), StandardCharsets.UTF_8));
    }

    @Test
    public void unwritablePluginDirectoryFallsBackToRuntimeDirectory() throws Exception {
        Path root = Files.createTempDirectory("qm-bridge-fallback");
        File pluginDir = Files.createDirectory(root.resolve("plugin")).toFile();
        File archive = Files.createFile(pluginDir.toPath().resolve("ai-bridge.zip")).toFile();
        Path runtimeBase = root.resolve("runtime/ai-bridge");
        String signature = "1.2.0:fedcba9876543210fedcba9876543210";
        RecordingResolver resolver = new RecordingResolver(pluginDir, archive, signature, runtimeBase, false);

        File extracted = resolver.findSdkDir();

        assertNotNull(extracted);
        String expectedHashPrefix = BridgeDirectoryResolver.expectedHashPrefix(signature);
        Path expectedDir = runtimeBase.resolve(expectedHashPrefix).toAbsolutePath().normalize();
        assertEquals(expectedDir, extracted.toPath().toAbsolutePath().normalize());
        assertTrue(new File(extracted, "channel-manager.js").isFile());
        assertEquals(signature, Files.readString(
                new File(extracted, ".bridge-version").toPath(), StandardCharsets.UTF_8));
        assertFalse("Primary plugin dir must not receive extracted files",
                new File(pluginDir, "ai-bridge/channel-manager.js").exists());
        assertTrue(resolver.sleepDelaysMs.isEmpty());
        CompletableFuture<Boolean> readyFuture = resolver.getExtractionFuture();
        assertTrue(readyFuture.isDone());
        assertTrue(readyFuture.get(1, TimeUnit.SECONDS));
    }

    private static final class RecordingResolver extends BridgeDirectoryResolver {
        private final File pluginDir;
        private final File archiveFile;
        private final String signature;
        private final Path runtimeBaseDir;
        private final boolean primaryWritable;
        private final List<Long> sleepDelaysMs = new ArrayList<>();
        private int lockFailuresRemaining;
        private boolean failFallbackExtraction;

        private RecordingResolver(
                File pluginDir,
                File archiveFile,
                String signature,
                Path runtimeBaseDir,
                boolean primaryWritable
        ) {
            this.pluginDir = pluginDir;
            this.archiveFile = archiveFile;
            this.signature = signature;
            this.runtimeBaseDir = runtimeBaseDir;
            this.primaryWritable = primaryWritable;
        }

        @Override
        BridgeArchiveLocator.PluginLocation resolvePluginLocation() {
            return new BridgeArchiveLocator.PluginLocation(pluginDir, "1.2.0");
        }

        @Override
        File locateArchive(File ignoredPluginDir) {
            return archiveFile;
        }

        @Override
        String computeSignature(BridgeArchiveLocator.PluginLocation location, File archive) {
            return signature;
        }

        @Override
        boolean isDispatchThread() {
            return false;
        }

        @Override
        boolean isPluginDirectoryWritable(File directory) {
            return primaryWritable;
        }

        @Override
        Path runtimeFallbackBaseDir() {
            return runtimeBaseDir;
        }

        @Override
        void sleepBeforeRetry(long delayMs) {
            sleepDelaysMs.add(delayMs);
        }

        @Override
        void extractArchive(File archive, File targetDir, ProgressIndicator indicator) throws IOException {
            if (failFallbackExtraction && targetDir.toPath().startsWith(runtimeBaseDir)) {
                throw new IOException("simulated runtime fallback unavailability");
            }
            if (lockFailuresRemaining > 0) {
                lockFailuresRemaining--;
                throw new FileSystemException(
                        targetDir.getAbsolutePath(), null, "simulated antivirus file lock");
            }
            Files.createDirectories(targetDir.toPath());
            Files.writeString(
                    targetDir.toPath().resolve("channel-manager.js"),
                    "// test bridge\n",
                    StandardCharsets.UTF_8);
        }
    }
}
