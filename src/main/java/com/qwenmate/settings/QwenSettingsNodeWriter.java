package com.qwenmate.settings;

import com.qwenmate.bridge.BridgeDirectoryResolver;
import com.qwenmate.bridge.NodeDetector;
import com.qwenmate.startup.BridgePreloader;
import com.qwenmate.util.ChildProcessUtils;

import java.io.File;
import java.io.IOException;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * Executes the JSONC-preserving settings writer in ai-bridge. All writes to
 * {@code ~/.qwen/settings.json} go through
 * {@code services/settings-writer-service.cjs} so Java never maintains a second
 * JSONC formatting engine.
 */
final class QwenSettingsNodeWriter {

    private static final int TIMEOUT_SECONDS = 30;

    private QwenSettingsNodeWriter() {
    }

    static String run(String settingsPath, String projectSettingsPath, String payloadJson) throws Exception {
        String nodePath = NodeDetector.getInstance().findNodeExecutable();
        if (nodePath == null || nodePath.isEmpty()) {
            throw new IOException("Node.js executable not found; cannot update Qwen settings");
        }
        BridgeDirectoryResolver resolver = BridgePreloader.getSharedResolver();
        File bridgeDir = resolver == null ? null : resolver.findSdkDir();
        if (bridgeDir == null || !bridgeDir.isDirectory()) {
            throw new IOException("ai-bridge directory not found; cannot update Qwen settings");
        }
        return runWithService(nodePath, bridgeDir, settingsPath, projectSettingsPath, payloadJson);
    }

    static String runWithService(
            String nodePath,
            File bridgeDir,
            String settingsPath,
            String projectSettingsPath,
            String payloadJson
    ) throws Exception {
        String servicePath = bridgeDir.getAbsolutePath() + "/services/settings-writer-service.cjs";
        if (!new File(servicePath).isFile()) {
            throw new IOException("settings-writer-service.cjs not found: " + servicePath);
        }
        String effectiveSettingsPath = settingsPath == null ? "" : settingsPath;
        String effectiveProjectPath = projectSettingsPath == null ? "" : projectSettingsPath;
        if (NodeDetector.isWslPath(nodePath)) {
            servicePath = NodeDetector.convertToWslPath(servicePath);
            if (!effectiveSettingsPath.isEmpty()) {
                effectiveSettingsPath = NodeDetector.convertToWslPath(effectiveSettingsPath);
            }
            if (!effectiveProjectPath.isEmpty()) {
                effectiveProjectPath = NodeDetector.convertToWslPath(effectiveProjectPath);
            }
        }
        String nodeScript =
                "let d = '';" +
                "process.stdin.setEncoding('utf8');" +
                "process.stdin.on('data', c => d += c);" +
                "process.stdin.on('end', () => {" +
                "  let r;" +
                "  try {" +
                "    const s = require(process.argv[1]);" +
                "    r = s.runProviderConfigOp(process.env.QWM_SETTINGS_PATH || '', " +
                "        process.env.QWM_PROJECT_SETTINGS_PATH || '', d);" +
                "  } catch (e) {" +
                "    r = { ok: false, code: 'internal_error', message: String((e && e.message) || e) };" +
                "  }" +
                "  process.stdout.write('\\n' + JSON.stringify(r));" +
                "});";

        List<String> command = NodeDetector.buildNodeInlineCommand(nodePath, nodeScript);
        command.add(servicePath);
        ProcessBuilder pb = new ProcessBuilder(command);
        pb.redirectErrorStream(true);
        pb.environment().put("QWM_SETTINGS_PATH", effectiveSettingsPath);
        pb.environment().put("QWM_PROJECT_SETTINGS_PATH", effectiveProjectPath);

        Process process = pb.start();
        ChildProcessUtils.Result result = ChildProcessUtils.waitAndCollect(
                process, payloadJson == null ? "" : payloadJson, TIMEOUT_SECONDS, TimeUnit.SECONDS);
        if (!result.isFinished()) {
            throw new IOException("settings-writer-service timed out after " + TIMEOUT_SECONDS + " seconds");
        }
        if (result.getExitCode() != 0) {
            throw new IOException("settings-writer-service exited with code " + result.getExitCode()
                    + ": " + result.getStdout().trim());
        }
        String line = lastNonEmptyLine(result.getStdout());
        if (!line.startsWith("{")) {
            throw new IOException("settings-writer-service returned no JSON result: " + result.getStdout().trim());
        }
        return line;
    }

    private static String lastNonEmptyLine(String output) {
        String trimmed = output == null ? "" : output.trim();
        if (trimmed.isEmpty()) {
            return "";
        }
        int lastNewline = trimmed.lastIndexOf('\n');
        return (lastNewline >= 0 ? trimmed.substring(lastNewline + 1) : trimmed).trim();
    }
}
