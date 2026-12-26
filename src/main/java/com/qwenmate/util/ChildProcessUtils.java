package com.qwenmate.util;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;

/**
 * Runs a child process to completion while draining stdout/stderr on daemon
 * threads and enforcing a hard timeout. Reading pipes before {@code waitFor}
 * is what allowed a hung child that keeps stdout open to block callers forever;
 * here the timeout is always reachable.
 */
public final class ChildProcessUtils {

    private ChildProcessUtils() {
    }

    public static final class Result {
        private final boolean finished;
        private final int exitCode;
        private final String stdout;
        private final String stderr;

        private Result(boolean finished, int exitCode, String stdout, String stderr) {
            this.finished = finished;
            this.exitCode = exitCode;
            this.stdout = stdout;
            this.stderr = stderr;
        }

        public boolean isFinished() {
            return finished;
        }

        public int getExitCode() {
            return exitCode;
        }

        public String getStdout() {
            return stdout;
        }

        public String getStderr() {
            return stderr;
        }
    }

    public static Result waitAndCollect(Process process, long timeout, TimeUnit unit)
            throws InterruptedException {
        return waitAndCollect(process, null, timeout, unit);
    }

    /**
     * Wait for {@code process}, optionally feeding UTF-8 {@code stdinPayload}
     * from a daemon thread. When the timeout elapses the process tree is
     * terminated via {@link PlatformUtils#terminateProcess(Process)}.
     */
    public static Result waitAndCollect(
            Process process,
            String stdinPayload,
            long timeout,
            TimeUnit unit
    ) throws InterruptedException {
        ByteArrayOutputStream stdout = new ByteArrayOutputStream();
        ByteArrayOutputStream stderr = new ByteArrayOutputStream();
        Thread stdoutDrainer = drainThread(process.getInputStream(), stdout, "qwen-process-stdout");
        Thread stderrDrainer = drainThread(process.getErrorStream(), stderr, "qwen-process-stderr");
        stdoutDrainer.start();
        stderrDrainer.start();

        Thread stdinWriter = null;
        if (stdinPayload != null) {
            stdinWriter = new Thread(() -> {
                try (OutputStream stdin = process.getOutputStream()) {
                    stdin.write(stdinPayload.getBytes(StandardCharsets.UTF_8));
                    stdin.flush();
                } catch (IOException ignored) {
                    // The child may exit before consuming stdin; its exit code reports the failure.
                }
            }, "qwen-process-stdin");
            stdinWriter.setDaemon(true);
            stdinWriter.start();
        }

        boolean finished = process.waitFor(timeout, unit);
        if (!finished) {
            PlatformUtils.terminateProcess(process);
            if (!process.waitFor(2, TimeUnit.SECONDS)) {
                process.destroyForcibly();
            }
        }

        closeQuietly(process.getInputStream());
        closeQuietly(process.getErrorStream());
        closeQuietly(process.getOutputStream());
        joinQuietly(stdoutDrainer);
        joinQuietly(stderrDrainer);
        if (stdinWriter != null) {
            stdinWriter.interrupt();
        }

        int exitCode = -1;
        if (finished) {
            try {
                exitCode = process.exitValue();
            } catch (IllegalThreadStateException ignored) {
                finished = false;
            }
        }
        return new Result(
                finished,
                exitCode,
                stdout.toString(StandardCharsets.UTF_8),
                stderr.toString(StandardCharsets.UTF_8)
        );
    }

    private static Thread drainThread(InputStream stream, ByteArrayOutputStream sink, String name) {
        Thread thread = new Thread(() -> {
            byte[] buffer = new byte[4096];
            try (InputStream in = stream) {
                int read;
                while ((read = in.read(buffer)) != -1) {
                    sink.write(buffer, 0, read);
                }
            } catch (IOException ignored) {
                // Stream closed during termination; whatever was drained is kept.
            }
        }, name);
        thread.setDaemon(true);
        return thread;
    }

    private static void joinQuietly(Thread thread) throws InterruptedException {
        thread.join(TimeUnit.SECONDS.toMillis(2));
        if (thread.isAlive()) {
            thread.interrupt();
        }
    }

    private static void closeQuietly(AutoCloseable closeable) {
        if (closeable == null) {
            return;
        }
        try {
            closeable.close();
        } catch (Exception ignored) {
            // Best-effort cleanup.
        }
    }
}
