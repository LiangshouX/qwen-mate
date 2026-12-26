# FAQ & Troubleshooting

## Core Concepts: SDK, CLI & Model Setup

### Do I still need to install the global `qwen` CLI after installing the Qwen Code SDK?

**Not necessarily—it depends on how you authenticate and work:**

- **Using API keys inside the plugin (Global CLI NOT required)**: The official `@qwen-code/sdk` installed under `~/.qwenmate/dependencies/qwen-sdk/` **already bundles the Qwen Code CLI**. As long as you configure a provider (Alibaba ModelStudio, DeepSeek, or any compatible gateway) and an API key under **`Settings → Models & Runtime`**, every chat, tool, and MCP feature works out of the box without a global `qwen` command.
- **Using browser-based Qwen OAuth login or running `qwen` in standalone terminals (Global CLI required)**: Because the SDK-bundled CLI lives inside QwenMate's isolated dependency folder rather than your system `PATH`, install the standalone CLI globally (`npm install -g @qwen-code/qwen-code@latest`, see the [Qwen Code official documentation](https://qwenlm.github.io/qwen-code-docs/en/users/overview)) if you want to sign in via `qwen` OAuth in a terminal or use `qwen` outside the IDE. Both share `~/.qwen/settings.json` and your login state automatically.

### Where do I switch models or update API keys?

All three ways below read and write the exact same user-level `~/.qwen/settings.json`:

1. **Quick switch in chat**: Use the model selector below the composer for the current session, or run **`/model`** to open the local bottom-sheet picker for the global default model (`/model <id>` and `/model --global <id>` also work)
2. **Full provider studio**: Open **`Settings → Models & Runtime`** to connect providers, enter write-only API keys, or edit full `ModelConfig` entries (preserving JSONC comments and formatting)
3. **Terminal or direct file edit**: Change models in the Qwen Code CLI or edit `~/.qwen/settings.json` directly

### A third-party OpenAI-compatible or intranet gateway rejects `reasoning` or unknown fields?

Some custom gateways reject non-standard reasoning effort fields:

1. Open the reasoning-effort selector at the bottom-left of the composer and pick **`Default`** (follows CLI configuration without injecting extra `reasoning` parameters)
2. If the target model does not support thinking at all, turn off the **independent Thinking switch** next to the selector (disables reasoning via lowest-precedence system defaults without altering your `settings.json`)

## Startup, Blank Panel & Enterprise Intranets

### The QwenMate icon is missing from the right sidebar?

Open `View → Tool Windows → QwenMate` from the main menu. If it is absent there too, verify that **QwenMate** is enabled under `Settings → Plugins → Installed` and restart the IDE.

### The chat panel opens blank (white screen) or shows visual artifacts?

`v1.2.0` removes all modal `backdrop-filter: blur(...)` rules, adds `useOsrPortalRepaintGuard` across overlays, and gates OSR first-frame recovery cleanly. If you still encounter a blank webview under unusual GPU drivers or heavy load:

1. **Hot-rebuild without restarting the IDE**: Click the **Refresh** icon in the native tool window title bar (or **`Restart Interface`** under the `⋮` menu). Because the title bar is native Swing chrome, it always works even when the webview is blank
2. **Automatic recovery panel**: If first-frame initialization times out (staged retries in non-OSR mode, single controlled `25s` reload in OSR mode), QwenMate surfaces a native recovery panel with a one-click rebuild action
3. **Check known IDE / JCEF edge cases**:
   - **Android Studio**: Install the official **`Web Browser (JCEF)`** plugin from `Settings → Plugins → Marketplace` and restart; switching Boot Runtime alone does not install that IDE module
   - **IntelliJ IDEA 2025.2+ out-of-process JCEF bug (`JBR-9234`)**: Use the one-click action on the diagnostic panel or add `-Dide.browser.jcef.out-of-process.enabled=false` under `Help → Edit Custom VM Options`, then **quit and relaunch the IDE completely**
4. **Collect logs for bug reports**: Open `Help → Show Log in Explorer / Finder` and attach lines containing `WebviewWatchdog` or `BridgeDirectoryResolver` from `idea.log` along with `jcef_chromium_*.log`

### Corporate antivirus locks files and stalls `Preparing AI Bridge...`?

`v1.2.0` includes antivirus-lock backoff and automatically falls back to extracting `ai-bridge` under `~/.qwenmate/runtime/` with `20s / 30s` cold-start budgets when the default plugin folder is locked by endpoint security scanners. If startup still fails, verify that your OS user account has read/write access to `~/.qwenmate/` and permission to execute `node`.

### How do I deploy in a 100% offline air-gapped intranet?

1. Download `qwen-mate-<version>.zip` on an internet-connected machine, transfer it over, and install via `Settings → Plugins → ⚙️ → Install Plugin from Disk…`
2. Transfer the Qwen Code SDK offline bundle and run `install-offline.bat` (Windows) or `install-offline.sh` (macOS / Linux) to populate `~/.qwenmate/dependencies/qwen-sdk/`
3. Open **`Settings → Models & Runtime`**, create a Custom provider pointing to your internal LLM gateway's Base URL, enter your internal API key and model ID, and start coding offline

## Node.js & SDK Issues

### Starting a chat fails with `spawn EBUSY`?

This is typically caused by **Node.js 24** on Windows (upstream subprocess regression) or an incomplete SDK install:

1. Switch to **`Node.js 22 LTS`**, confirm the detected `node` path in the expanded runtime bar on **`Settings → Models & Runtime`**, and restart the IDE
2. Reinstall the SDK from **`Settings → Models & Runtime`** if the previous install was interrupted

### Online SDK install reports "missing native binary"?

This is a known sync delay on the Taobao npm mirror (`npmmirror`), where platform-specific binary packages lag behind a fresh release:

- **Option 1 (Recommended)**: Temporarily switch npm to `https://registry.npmjs.org`, reinstall the SDK under **`Settings → Models & Runtime`**, then switch back
- **Option 2**: Roll back to the previous synced SDK version in the version dropdown and restart the IDE

## Everyday Usage

### Why did older versions sometimes leave `Generate a concise title...` entries in Session History?

Earlier versions reused default chat recording for helper calls. Starting in **`v1.2.0`**:

1. Session titles and ghost follow-up suggestions run through a shared **in-process silent HTTP client** (`side-chat-client.js`) that never spawns recorded sessions or writes extra files
2. One-shot helpers (Commit AI and Prompt Enhancer) globally enforce `--no-chat-recording`
3. `QwenInternalSessionFilter` **automatically hides legacy internal one-shot sessions** from both Session History and Usage statistics—no manual cleanup required

### Scrolling feels laggy on macOS Retina displays?

Open `Help → Edit Custom VM Options`, add the flag below to disable JCEF GPU compositing, and restart the IDE:

```text
-Dide.browser.jcef.gpu.disable=true
```

### Can I stop confirming every single file edit?

Switch the permission selector at the bottom-left of the composer from `Ask Permission` to **`Auto-Edit`** (file edits apply automatically with full native Diff review while shell commands still prompt), or check **remember for this session** inside an approval dialog.

### Restoring a very old session says "Session resume failed"?

You can always browse and export the local transcript, but resuming live generation can be rejected if the upstream checkpoint or server-side thread has expired. Copy the key takeaways and continue in a fresh tab.

## Reporting Issues

Still stuck? Open a ticket on [GitHub Issues](https://github.com/LiangshouX/qwen-mate/issues) with your **IDE name and build number, OS, Node.js version, reproduction steps, and error logs**.
