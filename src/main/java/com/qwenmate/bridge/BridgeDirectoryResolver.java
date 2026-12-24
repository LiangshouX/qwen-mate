package com.qwenmate.bridge;

import com.intellij.openapi.application.Application;
import com.intellij.openapi.application.ApplicationManager;
import com.intellij.openapi.diagnostic.Logger;
import com.intellij.openapi.progress.ProgressIndicator;
import com.intellij.openapi.progress.ProgressManager;
import com.intellij.openapi.progress.Task;
import com.qwenmate.util.PlatformUtils;
import org.jetbrains.annotations.NotNull;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AccessDeniedException;
import java.nio.file.FileSystemException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Bridge directory resolver.
 * Responsible for locating and managing the ai-bridge directory (bridge for the Qwen Code SDK).
 *
 * <p>This class is the public facade. Path discovery, archive extraction, and
 * signature verification are delegated to package-private helpers
 * ({@link BridgePathLocator}, {@link BridgeArchiveExtractor},
 * {@link BridgeSignatureVerifier}).
 */
public class BridgeDirectoryResolver {

    private static final Logger LOG = Logger.getInstance(BridgeDirectoryResolver.class);
    private static final String SDK_DIR_NAME = BridgePathLocator.SDK_DIR_NAME;
    private static final String BRIDGE_VERSION_FILE = ".bridge-version";
    private static final long[] EXTRACTION_RETRY_DELAYS_MS = {200L, 500L, 1000L};
    private static final int FALLBACK_HASH_PREFIX_LENGTH = 16;

    private volatile File cachedSdkDir = null;
    /**
     * Directory path manually set via setSdkDir(), with the highest priority.
     * Difference from cachedSdkDir:
     * - manuallySdkDir: Explicitly set by the user via setSdkDir(), never overridden by auto-discovery
     * - cachedSdkDir: Cached directory found through any means (manual or automatic)
     */
    private volatile File manuallySdkDir = null;
    private final Object bridgeExtractionLock = new Object();

    // Extraction state management
    private enum ExtractionState {
        NOT_STARTED,    // Initial state
        IN_PROGRESS,    // Extraction is running
        COMPLETED,      // Extraction finished successfully
        FAILED          // Extraction failed
    }

    private final AtomicReference<ExtractionState> extractionState = new AtomicReference<>(ExtractionState.NOT_STARTED);
    private final AtomicReference<CompletableFuture<File>> extractionFutureRef = new AtomicReference<>();
    private final AtomicReference<CompletableFuture<Boolean>> extractionReadyFutureRef =
            new AtomicReference<>(new CompletableFuture<>());

    /**
     * Find the claude-bridge directory.
     * Priority: manually set path > configured path > embedded path > cached path > fallback
     */
    public File findSdkDir() {
        // Priority 0: Manually set path (via setSdkDir(), highest priority)
        if (this.manuallySdkDir != null && isValidBridgeDir(this.manuallySdkDir)) {
            LOG.debug("[BridgeResolver] Using manually set path: " + this.manuallySdkDir.getAbsolutePath());
            this.cachedSdkDir = this.manuallySdkDir;
            return this.cachedSdkDir;
        }

        // Priority 1: Configured path
        File configuredDir = BridgePathLocator.resolveConfiguredBridgeDir();
        if (configuredDir != null) {
            LOG.debug("[BridgeResolver] Using configured path: " + configuredDir.getAbsolutePath());
            this.cachedSdkDir = configuredDir;
            return this.cachedSdkDir;
        }

        // Check if extraction is already in progress (avoid triggering it again)
        if (this.extractionState.get() == ExtractionState.IN_PROGRESS) {
            LOG.debug("[BridgeResolver] Extraction in progress, returning null");
            return null;
        }

        // Priority 2: Embedded ai-bridge.zip (preferred in production)
        File embeddedDir = ensureEmbeddedBridgeExtracted();
        if (embeddedDir != null) {
            LOG.info("[BridgeResolver] Using embedded path: " + embeddedDir.getAbsolutePath());
            // Verify that node_modules exists
            File nodeModules = new File(embeddedDir, "node_modules");
            LOG.debug("[BridgeResolver] node_modules exists: " + nodeModules.exists());
            this.cachedSdkDir = embeddedDir;
            return this.cachedSdkDir;
        }

        // Re-check: if ensureEmbeddedBridgeExtracted() triggered background extraction (EDT thread scenario),
        // the state will be IN_PROGRESS, and we should return null instead of using a fallback path
        if (this.extractionState.get() == ExtractionState.IN_PROGRESS) {
            LOG.debug("[BridgeResolver] Background extraction started, returning null to avoid incorrect fallback path");
            return null;
        }

        // Priority 3: Use cached path (if it exists and is valid)
        if (this.cachedSdkDir != null && isValidBridgeDir(this.cachedSdkDir)) {
            LOG.debug("[BridgeResolver] Using cached path: " + this.cachedSdkDir.getAbsolutePath());
            return this.cachedSdkDir;
        }

        LOG.debug("[BridgeResolver] Embedded path not found, trying fallback search...");

        // Priority 4: Fallback (development environment)
        // List of possible locations
        List<File> possibleDirs = new ArrayList<>();

        // 1. Current working directory
        File currentDir = new File(System.getProperty("user.dir"));
        BridgePathLocator.addCandidate(possibleDirs, new File(currentDir, SDK_DIR_NAME));

        // 2. Project root directory (the current directory may be in a subdirectory)
        File parent = currentDir.getParentFile();
        while (parent != null && parent.exists()) {
            boolean hasIdeaDir = new File(parent, ".idea").exists();
            boolean hasBridgeDir = new File(parent, SDK_DIR_NAME).exists();
            if (hasIdeaDir || hasBridgeDir) {
                BridgePathLocator.addCandidate(possibleDirs, new File(parent, SDK_DIR_NAME));
                if (hasIdeaDir) {
                    break;
                }
            }
            if (BridgePathLocator.isRootDirectory(parent)) {
                break;
            }
            parent = parent.getParentFile();
        }

        // 3. Plugin directory and sandbox
        BridgePathLocator.addPluginCandidates(possibleDirs);

        // 4. Infer from classpath
        BridgePathLocator.addClasspathCandidates(possibleDirs);

        // Find the first valid directory
        for (File dir : possibleDirs) {
            if (isValidBridgeDir(dir)) {
                this.cachedSdkDir = dir;
                LOG.info("[BridgeResolver] Using fallback path: " + this.cachedSdkDir.getAbsolutePath());
                File nodeModules = new File(this.cachedSdkDir, "node_modules");
                LOG.debug("[BridgeResolver] node_modules exists: " + nodeModules.exists());
                return this.cachedSdkDir;
            }
        }

        // If none found, check if extraction is in progress before logging error
        if (this.extractionState.get() == ExtractionState.IN_PROGRESS) {
            // Extraction is in progress, this is expected - no need to log error
            LOG.debug("[BridgeResolver] Bridge not yet available - extraction in progress");
            return null;
        }

        // If extraction is not in progress, this is a real error
        LOG.warn("[BridgeResolver] Cannot find ai-bridge directory, tried locations:");
        for (File dir : possibleDirs) {
            LOG.warn("  - " + dir.getAbsolutePath() + " (exists: " + dir.exists() + ")");
        }

        // Do not return a non-existent default path, as it would cause ProcessBuilder to use an incorrect working directory.
        // For example, when user.dir is "/", it would produce the invalid path "/ai-bridge".
        LOG.error("[BridgeResolver] Failed to find valid ai-bridge directory. " +
                "Please ensure the plugin is properly installed or set QWEN_MATE_BRIDGE_PATH environment variable.");

        // Check if this is a development environment (source directory missing node_modules)
        for (File dir : possibleDirs) {
            if (dir.exists() && dir.isDirectory()) {
                File nodeModules = new File(dir, "node_modules");
                File packageJson = new File(dir, "package.json");
                if (packageJson.exists() && !nodeModules.exists()) {
                    LOG.warn("[BridgeResolver] Found ai-bridge directory at: " + dir.getAbsolutePath());
                    LOG.warn("[BridgeResolver] But node_modules is missing. This is a development environment issue.");
                    LOG.warn("[BridgeResolver] Please run: cd \"" + dir.getAbsolutePath() + "\" && npm install");
                    break;
                }
            }
        }

        return null;
    }

    /**
     * Validate whether a directory is a valid bridge directory.
     * Delegates to {@link BridgePathLocator#isValidBridgeDir(File)} but kept on
     * the facade because callers depend on this public method.
     */
    public boolean isValidBridgeDir(File dir) {
        return BridgePathLocator.isValidBridgeDir(dir);
    }

    private File ensureEmbeddedBridgeExtracted() {
        try {
            LOG.info("[BridgeResolver] === Starting embedded bridge extraction check ===");
            LOG.info("[BridgeResolver] Current thread: " + Thread.currentThread().getName());
            LOG.info("[BridgeResolver] Is EDT: " + isDispatchThread());

            BridgeArchiveLocator.PluginLocation pluginLocation = resolvePluginLocation();
            if (pluginLocation == null) {
                return null;
            }

            File pluginDir = pluginLocation.pluginDir;
            LOG.info("[BridgeResolver] Plugin directory: " + pluginDir.getAbsolutePath());
            LOG.info("[BridgeResolver] Plugin directory exists: " + pluginDir.exists());

            File archiveFile = locateArchive(pluginDir);
            if (archiveFile == null) {
                return null;
            }

            File primaryDir = new File(pluginDir, SDK_DIR_NAME);
            LOG.info("[BridgeResolver] Extracted dir path: " + primaryDir.getAbsolutePath());
            LOG.info("[BridgeResolver] Extracted dir exists: " + primaryDir.exists());

            String signature = computeSignature(pluginLocation, archiveFile);
            LOG.info("[BridgeResolver] Expected signature: " + signature);
            File fallbackDir = resolveRuntimeFallbackDir(signature);
            LOG.info("[BridgeResolver] Runtime fallback dir path: " + fallbackDir.getAbsolutePath());

            File versionFile = new File(primaryDir, BRIDGE_VERSION_FILE);
            LOG.info("[BridgeResolver] Version file path: " + versionFile.getAbsolutePath());
            LOG.info("[BridgeResolver] Version file exists: " + versionFile.exists());

            boolean isValid = isValidBridgeDir(primaryDir);
            boolean signatureMatches = BridgeSignatureVerifier.bridgeSignatureMatches(versionFile, signature);
            LOG.info("[BridgeResolver] isValidBridgeDir: " + isValid);
            LOG.info("[BridgeResolver] signatureMatches: " + signatureMatches);

            File validExisting = findValidExtractedDir(primaryDir, fallbackDir, signature);
            if (validExisting != null) {
                return useExistingValidExtraction(validExisting);
            }

            synchronized (this.bridgeExtractionLock) {
                validExisting = findValidExtractedDir(primaryDir, fallbackDir, signature);
                if (validExisting != null) {
                    return useExistingValidExtraction(validExisting);
                }

                // Check current extraction state
                ExtractionState currentState = this.extractionState.get();

                if (currentState == ExtractionState.IN_PROGRESS) {
                    // Another thread is already extracting, wait for it
                    LOG.debug("[BridgeResolver] Extraction in progress, waiting for completion...");
                    return waitForExtraction();
                }

                // Start extraction
                LOG.info("[BridgeResolver] No extracted ai-bridge found, starting extraction: " + archiveFile.getAbsolutePath());

                // Mark as in progress BEFORE checking EDT thread.
                // COMPLETED is allowed here because we only reach this point when the extracted
                // directory is no longer valid (e.g. the plugin was updated under a running IDE
                // and the old extracted dir was removed), so we must re-extract.
                ExtractionState previousState;
                if (this.extractionState.compareAndSet(ExtractionState.NOT_STARTED, ExtractionState.IN_PROGRESS)) {
                    previousState = ExtractionState.NOT_STARTED;
                } else if (this.extractionState.compareAndSet(ExtractionState.FAILED, ExtractionState.IN_PROGRESS)) {
                    previousState = ExtractionState.FAILED;
                } else if (this.extractionState.compareAndSet(ExtractionState.COMPLETED, ExtractionState.IN_PROGRESS)) {
                    previousState = ExtractionState.COMPLETED;
                } else {
                    // Another thread just started extraction, wait for it
                    LOG.debug("[BridgeResolver] Another thread just started extraction, waiting...");
                    return waitForExtraction();
                }

                // A failed round leaves the previous readiness future completed with false.
                // Replace it synchronously before the new round starts so retries never observe
                // the stale failed future (fixes the permanent false / deadlock on retry).
                CompletableFuture<Boolean> currentReadyFuture = this.extractionReadyFutureRef.get();
                CompletableFuture<Boolean> roundReadyFuture;
                if (previousState == ExtractionState.FAILED || currentReadyFuture.isDone()) {
                    roundReadyFuture = new CompletableFuture<>();
                    this.extractionReadyFutureRef.set(roundReadyFuture);
                } else {
                    roundReadyFuture = currentReadyFuture;
                }
                if (previousState == ExtractionState.FAILED) {
                    LOG.info("[BridgeResolver] Retrying extraction after failure with a fresh readiness future");
                }
                CompletableFuture<File> roundFileFuture = new CompletableFuture<>();
                this.extractionFutureRef.set(roundFileFuture);

                // Check if running on EDT thread
                if (isDispatchThread()) {
                    // Extract on background thread with progress indicator to avoid EDT freeze
                    LOG.debug("[BridgeResolver] EDT thread detected, using background task to avoid UI freeze");
                    extractOnBackgroundThreadAsync(
                            archiveFile,
                            primaryDir,
                            fallbackDir,
                            signature,
                            roundReadyFuture,
                            roundFileFuture);
                    // DO NOT wait here - return null and let caller handle async initialization
                    // The readiness future will be completed when extraction finishes
                    LOG.debug("[BridgeResolver] EDT thread not blocking, returning null. Use getExtractionFuture() to wait asynchronously");
                    return null;
                }

                // Direct extraction on non-EDT thread
                LOG.info("[BridgeResolver] Starting synchronous extraction on non-EDT thread");
                try {
                    File validatedDir = resolveAndExtract(
                            archiveFile, primaryDir, fallbackDir, signature, null);
                    completeExtractionRound(roundReadyFuture, roundFileFuture, validatedDir, null);
                    LOG.info("[BridgeResolver] ai-bridge extraction completed: " + validatedDir.getAbsolutePath());
                    return validatedDir;
                } catch (Exception e) {
                    completeExtractionRound(roundReadyFuture, roundFileFuture, null, e);
                    LOG.error("[BridgeResolver] Extraction failed: " + e.getMessage(), e);
                    throw e;
                }
            }
            // Note: All branches within synchronized block have explicit return statements,
            // so this code path is only reachable if an exception is caught below
        } catch (Exception e) {
            LOG.error("[BridgeResolver] Auto-extraction of ai-bridge failed: " + e.getMessage());
        }
        return null;
    }

    private File useExistingValidExtraction(File validDir) {
        this.cachedSdkDir = validDir;
        ExtractionState state = this.extractionState.get();
        if (state == ExtractionState.NOT_STARTED || state == ExtractionState.FAILED) {
            this.extractionState.compareAndSet(state, ExtractionState.COMPLETED);
        }
        CompletableFuture<Boolean> readyFuture = this.extractionReadyFutureRef.get();
        if (!readyFuture.isDone()) {
            readyFuture.complete(true);
        }
        return validDir;
    }

    private File findValidExtractedDir(File primaryDir, File fallbackDir, String signature) {
        if (isValidBridgeDir(primaryDir) && BridgeSignatureVerifier.bridgeSignatureMatches(
                new File(primaryDir, BRIDGE_VERSION_FILE), signature)) {
            return primaryDir;
        }
        if (isValidBridgeDir(fallbackDir) && BridgeSignatureVerifier.bridgeSignatureMatches(
                new File(fallbackDir, BRIDGE_VERSION_FILE), signature)) {
            return fallbackDir;
        }
        return null;
    }

    private File resolveAndExtract(
            File archiveFile,
            File primaryDir,
            File fallbackDir,
            String signature,
            ProgressIndicator indicator
    ) throws IOException {
        File primaryParent = primaryDir.getParentFile();
        if (isPluginDirectoryWritable(primaryParent)) {
            try {
                File extracted = extractToTargetWithRetries(archiveFile, primaryDir, signature, indicator);
                LOG.info("[BridgeResolver] ai-bridge extracted to plugin directory: " + extracted.getAbsolutePath());
                return extracted;
            } catch (FileSystemException e) {
                LOG.warn("[BridgeResolver] Primary bridge directory unavailable after retries ("
                        + describeFileSystemFailure(e) + "); falling back to runtime directory: "
                        + fallbackDir.getAbsolutePath(), e);
            }
        } else {
            LOG.warn("[BridgeResolver] Plugin directory is not writable: "
                    + (primaryParent != null ? primaryParent.getAbsolutePath() : "null")
                    + "; falling back to runtime directory: " + fallbackDir.getAbsolutePath());
        }

        File extracted = extractToTargetWithRetries(archiveFile, fallbackDir, signature, indicator);
        LOG.info("[BridgeResolver] ai-bridge extracted to runtime fallback directory: " + extracted.getAbsolutePath());
        return extracted;
    }

    private File extractToTargetWithRetries(
            File archiveFile,
            File targetDir,
            String signature,
            ProgressIndicator indicator
    ) throws IOException {
        FileSystemException lastFailure = null;
        for (int attempt = 0; attempt <= EXTRACTION_RETRY_DELAYS_MS.length; attempt++) {
            try {
                return extractToTargetOnce(archiveFile, targetDir, signature, indicator);
            } catch (FileSystemException e) {
                lastFailure = e;
                if (attempt >= EXTRACTION_RETRY_DELAYS_MS.length) {
                    break;
                }
                long delayMs = EXTRACTION_RETRY_DELAYS_MS[attempt];
                LOG.warn("[BridgeResolver] Extraction target locked or denied ("
                        + describeFileSystemFailure(e) + ") at " + targetDir.getAbsolutePath()
                        + ", retrying in " + delayMs + "ms (retry " + (attempt + 1) + "/"
                        + EXTRACTION_RETRY_DELAYS_MS.length + ")");
                try {
                    sleepBeforeRetry(delayMs);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    throw new IOException("Interrupted while waiting to retry bridge extraction", ie);
                }
            }
        }
        throw lastFailure != null ? lastFailure : new IOException("Bridge extraction failed");
    }

    private File extractToTargetOnce(
            File archiveFile,
            File targetDir,
            String signature,
            ProgressIndicator indicator
    ) throws IOException {
        File versionFile = new File(targetDir, BRIDGE_VERSION_FILE);

        // Skip deletion if the directory already passes validation with the
        // expected signature. This prevents two IDEA instances from deleting
        // each other's extracted files during concurrent startup.
        if (isValidBridgeDir(targetDir) && BridgeSignatureVerifier.bridgeSignatureMatches(versionFile, signature)) {
            LOG.info("[BridgeResolver] Existing extraction is valid, skipping delete+extract: " + targetDir.getAbsolutePath());
            if (indicator != null) {
                indicator.setFraction(1.0);
                indicator.setText("Using existing extraction");
            }
            return targetDir;
        }

        if (indicator != null) {
            indicator.setFraction(0.1);
            indicator.setText("Cleaning old files...");
        }
        LOG.info("[BridgeResolver] Step 1: Deleting old directory if exists: " + targetDir.getAbsolutePath());
        deleteDirectory(targetDir);

        if (indicator != null) {
            indicator.setFraction(0.2);
            indicator.setText("Extracting archive...");
        }
        LOG.info("[BridgeResolver] Step 2: Unzipping archive into " + targetDir.getAbsolutePath());
        extractArchive(archiveFile, targetDir, indicator);
        LOG.info("[BridgeResolver] Unzip completed, extractedDir exists: " + targetDir.exists());

        if (indicator != null) {
            indicator.setFraction(0.9);
            indicator.setText("Finalizing...");
        }
        Files.createDirectories(targetDir.toPath());
        LOG.info("[BridgeResolver] Step 3: Writing version file");
        Files.writeString(versionFile.toPath(), signature, StandardCharsets.UTF_8);
        LOG.info("[BridgeResolver] Version file written");

        // Wait for filesystem to sync and validate with retry
        // This fixes race condition where unzip returns before files are fully synced
        if (indicator != null) {
            indicator.setText("Validating extraction...");
        }
        LOG.info("[BridgeResolver] Step 4: Validating extracted directory");
        File validatedDir = waitForValidBridgeDir(targetDir, 3, 100);
        if (validatedDir == null) {
            throw new IOException("Bridge validation failed after extraction: " + targetDir.getAbsolutePath());
        }
        if (indicator != null) {
            indicator.setFraction(1.0);
        }
        return validatedDir;
    }

    private static String describeFileSystemFailure(FileSystemException e) {
        String prefix = e instanceof AccessDeniedException ? "access denied: " : "";
        return prefix + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
    }

    private void completeExtractionRound(
            CompletableFuture<Boolean> roundReadyFuture,
            CompletableFuture<File> roundFileFuture,
            File extractedDir,
            Throwable error
    ) {
        boolean currentRound = this.extractionReadyFutureRef.get() == roundReadyFuture;
        if (currentRound) {
            if (extractedDir != null) {
                this.cachedSdkDir = extractedDir;
                this.extractionState.set(ExtractionState.COMPLETED);
            } else {
                this.extractionState.set(ExtractionState.FAILED);
            }
        } else {
            LOG.debug("[BridgeResolver] Ignoring completion of a superseded extraction round");
        }

        if (extractedDir != null) {
            roundFileFuture.complete(extractedDir);
            roundReadyFuture.complete(true);
        } else {
            Throwable failure = error != null ? error : new IOException("Bridge extraction failed");
            roundFileFuture.completeExceptionally(failure);
            roundReadyFuture.complete(false);
        }
    }

    /**
     * Wait for bridge directory to become valid with retry mechanism.
     * This fixes race condition where filesystem hasn't fully synced after extraction.
     *
     * @param dir The directory to validate
     * @param maxRetries Maximum number of retry attempts
     * @param initialDelayMs Initial delay in milliseconds (doubles with each retry)
     * @return The validated directory, or null if validation fails after all retries
     */
    private File waitForValidBridgeDir(File dir, int maxRetries, int initialDelayMs) {
        int delayMs = initialDelayMs;
        for (int i = 0; i <= maxRetries; i++) {
            if (isValidBridgeDir(dir)) {
                if (i > 0) {
                    LOG.info("[BridgeResolver] Bridge validation succeeded after " + i + " retries");
                }
                return dir;
            }
            if (i < maxRetries) {
                LOG.debug("[BridgeResolver] Bridge validation failed, retrying in " + delayMs + "ms (attempt " + (i + 1) + "/" + (maxRetries + 1) + ")");
                try {
                    Thread.sleep(delayMs);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    LOG.warn("[BridgeResolver] Validation retry interrupted");
                    return null;
                }
                delayMs *= 2; // Exponential backoff
            }
        }
        LOG.warn("[BridgeResolver] Bridge validation failed after " + (maxRetries + 1) + " attempts");
        return null;
    }

    /**
     * Wait for ongoing extraction to complete.
     * Returns the extracted directory or null if failed.
     */
    private File waitForExtraction() {
        CompletableFuture<File> future = this.extractionFutureRef.get();
        if (future == null) {
            LOG.warn("[BridgeResolver] No extraction future available");
            return null;
        }

        try {
            LOG.info("[BridgeResolver] Waiting for extraction to complete...");
            File result = future.join(); // Block until completion
            LOG.info("[BridgeResolver] Extraction completed, result: " + (result != null ? result.getAbsolutePath() : "null"));
            if (result != null) {
                this.cachedSdkDir = result;
            }
            return result;
        } catch (Exception e) {
            LOG.error("[BridgeResolver] Failed to wait for extraction: " + e.getMessage(), e);
            if (this.extractionState.get() == ExtractionState.IN_PROGRESS) {
                this.extractionState.set(ExtractionState.FAILED);
            }
            return null;
        }
    }

    /**
     * Extract ai-bridge on background thread with progress indicator (async).
     * This method uses Task.Backgroundable to avoid EDT freeze.
     * Returns immediately, extraction runs in background.
     */
    private void extractOnBackgroundThreadAsync(
            File archiveFile,
            File primaryDir,
            File fallbackDir,
            String signature,
            CompletableFuture<Boolean> roundReadyFuture,
            CompletableFuture<File> roundFileFuture
    ) {
        try {
            ProgressManager.getInstance().run(new Task.Backgroundable(null, "Extracting AI Bridge", true) {
                @Override
                public void run(@NotNull ProgressIndicator indicator) {
                    indicator.setIndeterminate(false);
                    indicator.setText("Extracting ai-bridge.zip...");

                    try {
                        File validatedDir = resolveAndExtract(
                                archiveFile, primaryDir, fallbackDir, signature, indicator);
                        completeExtractionRound(roundReadyFuture, roundFileFuture, validatedDir, null);
                        LOG.info("[BridgeResolver] Background extraction completed successfully: "
                                + validatedDir.getAbsolutePath());
                    } catch (Exception e) {
                        LOG.error("[BridgeResolver] Background extraction failed: " + e.getMessage(), e);
                        completeExtractionRound(roundReadyFuture, roundFileFuture, null, e);
                    }
                }

                @Override
                public void onCancel() {
                    LOG.warn("[BridgeResolver] Extraction cancelled by user");
                    completeExtractionRound(
                            roundReadyFuture,
                            roundFileFuture,
                            null,
                            new InterruptedException("Extraction cancelled"));
                }

                @Override
                public void onThrowable(@NotNull Throwable error) {
                    LOG.error("[BridgeResolver] Extraction task threw error: " + error.getMessage(), error);
                    completeExtractionRound(roundReadyFuture, roundFileFuture, null, error);
                }
            });
        } catch (Exception e) {
            LOG.error("[BridgeResolver] Failed to start background extraction task: " + e.getMessage(), e);
            completeExtractionRound(roundReadyFuture, roundFileFuture, null, e);
        }
    }

    /**
     * Manually sets the claude-bridge directory path.
     * This path has the highest priority and overrides configured and embedded paths.
     * Once set, findSdkDir() will preferentially return this path.
     *
     * @param path the directory path
     */
    public void setSdkDir(String path) {
        this.manuallySdkDir = new File(path);
        this.cachedSdkDir = this.manuallySdkDir;
        LOG.debug("[BridgeResolver] Manually set SDK directory to: " + path);
    }

    /**
     * Gets the currently used claude-bridge directory.
     */
    public File getSdkDir() {
        if (this.cachedSdkDir == null) {
            return this.findSdkDir();
        }
        return this.cachedSdkDir;
    }

    /**
     * Clears all caches, including manually set paths and auto-discovered caches.
     * After calling this, the next findSdkDir() will re-execute the full path discovery logic.
     */
    public void clearCache() {
        this.cachedSdkDir = null;
        this.manuallySdkDir = null;
        this.extractionState.set(ExtractionState.NOT_STARTED);
        this.extractionFutureRef.set(null);
        this.extractionReadyFutureRef.set(new CompletableFuture<>());
    }

    /**
     * Check if extraction is complete (non-blocking).
     * Returns true if extraction finished successfully and bridge is valid.
     */
    public boolean isExtractionComplete() {
        ExtractionState state = extractionState.get();
        if (state == ExtractionState.COMPLETED && cachedSdkDir != null) {
            return isValidBridgeDir(cachedSdkDir);
        }
        // Also check if we have a valid configured or cached dir without extraction
        if (cachedSdkDir != null && isValidBridgeDir(cachedSdkDir)) {
            return true;
        }
        return false;
    }

    /**
     * Get a future that completes when extraction is ready.
     * This allows callers to wait asynchronously without blocking EDT.
     *
     * @return CompletableFuture that completes with true if bridge is ready, false otherwise
     */
    public CompletableFuture<Boolean> getExtractionFuture() {
        // If already completed, return a completed future
        if (isExtractionComplete()) {
            return CompletableFuture.completedFuture(true);
        }
        return extractionReadyFutureRef.get();
    }

    /**
     * Check if extraction is currently in progress.
     */
    public boolean isExtractionInProgress() {
        return this.extractionState.get() == ExtractionState.IN_PROGRESS;
    }

    // ============================================================================
    // Package-private seams used by production helpers and unit tests
    // ============================================================================

    BridgeArchiveLocator.PluginLocation resolvePluginLocation() {
        return BridgeArchiveLocator.resolvePluginLocation();
    }

    File locateArchive(File pluginDir) {
        return BridgeArchiveLocator.locateArchive(pluginDir);
    }

    String computeSignature(BridgeArchiveLocator.PluginLocation pluginLocation, File archiveFile) {
        return BridgeArchiveLocator.computeSignature(pluginLocation, archiveFile);
    }

    boolean isDispatchThread() {
        Application application = ApplicationManager.getApplication();
        return application != null && application.isDispatchThread();
    }

    boolean isPluginDirectoryWritable(File pluginDir) {
        if (pluginDir == null || !pluginDir.exists() || !pluginDir.isDirectory()) {
            return false;
        }
        Path probe = null;
        try {
            if (!Files.isWritable(pluginDir.toPath())) {
                return false;
            }
            probe = Files.createTempFile(pluginDir.toPath(), ".qwenmate-write-probe-", ".tmp");
            return true;
        } catch (IOException | SecurityException e) {
            LOG.debug("[BridgeResolver] Directory write probe failed for " + pluginDir.getAbsolutePath()
                    + ": " + e.getMessage());
            return false;
        } finally {
            if (probe != null) {
                try {
                    Files.deleteIfExists(probe);
                } catch (IOException ignored) {
                    // Best-effort probe cleanup.
                }
            }
        }
    }

    Path runtimeFallbackBaseDir() {
        return Paths.get(PlatformUtils.getHomeDirectory(), ".qwenmate", "runtime", "ai-bridge");
    }

    private File resolveRuntimeFallbackDir(String signature) {
        return runtimeFallbackBaseDir().resolve(expectedHashPrefix(signature)).toFile();
    }

    static String expectedHashPrefix(String signature) {
        if (signature == null || signature.isEmpty()) {
            return "unknown";
        }
        int separator = signature.lastIndexOf(':');
        String hash = separator >= 0 && separator + 1 < signature.length()
                ? signature.substring(separator + 1)
                : signature;
        StringBuilder sanitized = new StringBuilder();
        for (int i = 0; i < hash.length(); i++) {
            char c = hash.charAt(i);
            if (Character.isLetterOrDigit(c) || c == '.' || c == '-' || c == '_') {
                sanitized.append(c);
            }
        }
        if (sanitized.length() == 0) {
            return "unknown";
        }
        return sanitized.length() <= FALLBACK_HASH_PREFIX_LENGTH
                ? sanitized.toString()
                : sanitized.substring(0, FALLBACK_HASH_PREFIX_LENGTH);
    }

    void deleteDirectory(File dir) {
        BridgeArchiveExtractor.deleteDirectory(dir);
    }

    void extractArchive(File archiveFile, File targetDir, ProgressIndicator indicator) throws IOException {
        if (indicator != null) {
            BridgeArchiveExtractor.unzipArchiveWithProgress(archiveFile, targetDir, indicator);
        } else {
            BridgeArchiveExtractor.unzipArchive(archiveFile, targetDir);
        }
    }

    void sleepBeforeRetry(long delayMs) throws InterruptedException {
        Thread.sleep(delayMs);
    }
}
