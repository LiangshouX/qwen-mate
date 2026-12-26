# Installation

QwenMate consists of two pieces: the **JetBrains IDE plugin** and the local **Qwen Code SDK** (`@qwen-code/sdk`) that drives the agent runtime on your machine. Both online workstations and air-gapped corporate intranets are supported first-class.

## System Requirements

| Component | Supported Range | Notes |
| --- | --- | --- |
| **JetBrains IDE** | `2023.3` – `2026.3.*` (builds `233` – `263.*`) | IntelliJ IDEA (Ultimate / Community), PyCharm, WebStorm, GoLand, CLion, PhpStorm, Rider, RubyMine, DataGrip, RustRover, and Android Studio (with the `Web Browser (JCEF)` plugin enabled) |
| **IDE Runtime** | **JCEF-enabled** JetBrains Runtime (JDK 17+) | Bundled by default in standard JetBrains IDE distributions; see [FAQ](./faq) if your runtime lacks JCEF |
| **Node.js** | Plugin check accepts `>= 18`; current `@qwen-code/sdk` requires `>= 22` (**`22 LTS` recommended**) | Runs local `ai-bridge` and `@qwen-code/sdk`; **avoid Node.js 24** on Windows due to upstream `spawn EBUSY` subprocess issues |
| **Qwen Code SDK** | `@qwen-code/sdk` | Installed once in-plugin or from an offline package under `~/.qwenmate/dependencies/qwen-sdk/` |
| **Qwen Code CLI** | *Optional* (global `qwen` binary) | `@qwen-code/sdk` **already bundles the Qwen Code CLI**. Global `qwen` installation is optional when configuring API keys in the plugin; install it only for browser-based Qwen OAuth login or standalone terminal usage |

## Step 1: Install the Plugin

### Option 1: JetBrains Marketplace (Recommended)

1. Open `Settings / Preferences → Plugins → Marketplace`
2. Search for **QwenMate** (Plugin ID `34842`) and click **Install**
3. Restart the IDE when prompted

### Option 2: Offline ZIP (Air-Gapped Intranets)

1. On a machine with internet access, download `qwen-mate-<version>.zip` from [GitHub Releases](https://github.com/LiangshouX/qwen-mate/releases) (do **not** unzip the archive)
2. In your target IDE, open `Settings / Preferences → Plugins`, click the gear icon `⚙️ → Install Plugin from Disk…`
3. Select the downloaded `.zip` archive and restart the IDE

## Step 2: Install the Qwen Code SDK

Open the **QwenMate** tool window on the right sidebar, click the gear icon in the panel header to open **Settings**, navigate to **`Models & Runtime`**, and click the **`Runtime Health`** capsule in the top bar to expand runtime controls.

### Online Install, Upgrade & Rollback

1. Under **`Settings → Models & Runtime`** (expanded runtime health panel), verify that Node.js is detected automatically (or specify a custom `node` binary path if needed)
2. Pick a version in the **SDK Dependency** card and click Install. Upgrades, rollbacks, and clean reinstalls all happen in the same card and stay isolated inside `~/.qwenmate/dependencies/qwen-sdk/` without touching global npm

::: tip Known Taobao npm Mirror Sync Delay
If installing via the Taobao npm mirror (`npmmirror`) shows an "SDK installation incomplete — native binary missing" diagnostic card, the mirror has not finished syncing platform-specific binaries yet. Switch temporarily to the official npm registry and reinstall, or roll back to an earlier synced SDK version—see [FAQ](./faq) for details.
:::

### Offline Install (No Internet Access)

1. Copy the prepared Qwen Code SDK offline package to your intranet workstation
2. Run `install-offline.bat` (Windows) or `install-offline.sh` (macOS / Linux) from the offline bundle to deploy the SDK into `~/.qwenmate/dependencies/qwen-sdk/`
3. Refresh **`Settings → Models & Runtime`** in QwenMate and confirm the SDK status reads ready

## Step 3: Configure Providers & Credentials

QwenMate shares the user-level `~/.qwen/settings.json` configuration file with the Qwen Code CLI and supports two authentication paths:

### Path A: Configure an API Key Visually (No Global CLI Needed)

1. Scroll to the provider groups on **`Settings → Models & Runtime`** (**Alibaba ModelStudio**, **Third-Party Providers**, **Custom Gateways**, and **Standalone Models**)
2. Connect a preset provider or create a custom gateway, choose the protocol (`OpenAI`, `Anthropic`, or `Gemini` compatible), set the Base URL, paste your API key into the password field, and enable or add model IDs
3. Save your changes—QwenMate writes atomically to `~/.qwen/settings.json` using the CLI's lossless JSONC writer (comments, indentation, and BOM preserved; saved keys are never echoed back or logged), and you can start chatting right away without installing a global `qwen` command

### Path B: Reuse Terminal Qwen OAuth Login

If you prefer official browser-based Qwen OAuth sign-in:

1. Install the standalone CLI globally (`npm install -g @qwen-code/qwen-code@latest`) following the [Qwen Code official documentation](https://qwenlm.github.io/qwen-code-docs/en/users/overview)
2. Run `qwen` in a terminal and complete the browser login flow
3. Return to QwenMate in the IDE—the plugin automatically shares the same credentials

## Verify Your Setup

1. Open the **QwenMate** tool window from the right sidebar (or via `View → Tool Windows → QwenMate` if hidden)
2. Confirm on **`Settings → Models & Runtime`** that both **Node.js** and **Qwen Code SDK** report healthy and at least one provider/model is active
3. Send a quick test prompt in chat (for example, `Summarize the top-level modules of this repository`) and verify that streaming output and the bounded process pod appear

## Upgrades & Uninstallation

- **Upgrade the plugin**: Update via JetBrains Marketplace or install a newer `.zip` from disk (outdated `ai-bridge` runtime caches are cleaned automatically on version bump)
- **Upgrade / roll back the SDK**: Expand the runtime health bar on **`Settings → Models & Runtime`**
- **Uninstall & clean up**: Uninstall from `Settings → Plugins → QwenMate`. Both `~/.qwenmate/` (plugin preferences, SDK dependencies, local title metadata) and `~/.qwen/` (shared CLI config and transcripts) are preserved across uninstalls; delete them manually after closing the IDE if you want a complete reset (back up important transcripts under `~/.qwen/projects/` first)

## Next Steps

Continue to [Getting Started](./getting-started) for a practical walkthrough of the four-state process pod, editor and terminal shortcuts, local slash commands, and native Diff review.
