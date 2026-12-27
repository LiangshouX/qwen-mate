![QwenMate — Visual Workspace for Qwen Code in JetBrains IDEs](./docs/media/poster.jpg)

<h1 align="center">
  <img src="./src/main/resources/META-INF/pluginIcon.svg" width="44" height="44" alt="QwenMate" style="vertical-align: middle;">
  QwenMate
</h1>

<p align="center">
  <strong>A native-feeling visual workspace built for the open-source Qwen Code agent in JetBrains IDEs</strong>
</p>

<p align="center">
  Precision Studio Themes · 4-State Bounded Process Pod · Zero-Node Instant History · Native IDE Diff · Shared <code>~/.qwen</code> State
</p>

<p align="center">
  <a href="https://plugins.jetbrains.com/plugin/34842"><img src="./docs/media/badges.en.svg" alt="QwenMate v1.2.0 metadata badges" width="768"></a>
</p>

<p align="center">
  <a href="./README.md">English</a> · <a href="./README.zh-CN.md">简体中文</a> · <a href="https://liangshoux.github.io/qwen-mate/en/">Documentation</a> · <a href="https://plugins.jetbrains.com/plugin/34842">JetBrains Marketplace</a> · <a href="./CHANGELOG.en.md">Changelog</a>
</p>

QwenMate neither forks a closed agent engine nor routes traffic through a proxy server. All planning, file reads and edits, shell commands, and MCP tool calls are executed on your machine by the official `@qwen-code/sdk` via its `query()` API—the SDK bundles the Qwen Code CLI and drives it over bidirectional `stream-json` stdio rather than a narrow generic ACP subset.

QwenMate focuses on bridging that terminal agent cleanly into JetBrains IDEs: an artifact-free Precision Studio workspace in the right tool window, a four-state bounded process pod, one-keystroke context handoff from the editor and terminal, native IDE diff review, zero-Node instant session history, and lossless visual editing over `~/.qwen/settings.json`. Anything you already configured in the terminal (models, OAuth login, MCP servers, Skills, custom commands) works immediately—and if you configure an API key directly in the plugin, you do not even need a separate global `qwen` CLI installation.

<p align="center">
  <img src="./docs/media/flow.en.svg" alt="QwenMate 4-step local SDK workflow" width="880">
</p>
<p align="center">
  <sub>End-to-end local loop: capture IDE context, dispatch through the local SDK, review inside the four-state bounded pod, and inspect native IDE diffs.</sub>
</p>

---

## Installation

1. **Install the Plugin**
   - **JetBrains Marketplace (Recommended)**: Open `Settings / Preferences → Plugins → Marketplace`, search for **QwenMate** ([Plugin ID `34842`](https://plugins.jetbrains.com/plugin/34842)), install, and restart the IDE.
   - **Offline ZIP**: Download `qwen-mate-<version>.zip` from [GitHub Releases](https://github.com/LiangshouX/qwen-mate/releases) and choose `Plugins → ⚙️ → Install Plugin from Disk...`.

2. **Install the Qwen Code SDK**
   - Open the **QwenMate** tool window on the right sidebar, go to `Settings → Models & Runtime`, and expand the runtime health bar at the top to install, update, or roll back `@qwen-code/sdk` (isolated under `~/.qwenmate/dependencies/qwen-sdk/` without touching global npm).
   - **Air-Gapped Intranets**: Extract the offline SDK bundle by running `install-offline.bat` (Windows) or `install-offline.sh` (macOS / Linux) to deploy into `~/.qwenmate/dependencies/qwen-sdk/`.

3. **Connect a Model Provider**
   - **Visual API Key Setup**: Under `Settings → Models & Runtime`, connect Alibaba ModelStudio (DashScope), third-party providers, or any custom OpenAI / Anthropic / Gemini-compatible gateway.
   - **Reuse Qwen OAuth Login**: To use official browser-based Qwen OAuth credentials, install and run `qwen` once in your terminal to sign in; QwenMate shares that login session automatically.

---

## What It Does

- **Four-state bounded process pod & persistent 3-column status bar.** Thinking traces, tool calls, and subagent runs stream inside a height-capped viewport (`clamp(220px, 38vh, 340px)`) with a sticky header, "latest step" jump pill, and `Ctrl/Cmd+F` auto-expand. Streaming turns never jump or collapse mid-reply, completed turns fold smoothly into a single-line summary bar, and stopped or errored turns settle with clear terminal highlights. Beneath the composer, a persistent `Tasks | Subagents | Edits` bar and live context-window percentage stay at a glance.
- **Empty-input ghost follow-ups & silent first-frame titles.** After each reply, an in-process HTTP fast lane (`8s` ceiling, thinking disabled) or zero-token `Tip:` extractor renders a dimmed next-step prompt inside an empty input box—press `Tab` or `→` to adopt without auto-submitting. For new chats, short same-language session titles start generating in parallel on the first `session_init` frame and flush out-of-band without creating extra transcript files.
- **Six reasoning-effort tiers, independent thinking toggle & message queue.** Choose `Default` (follows CLI config without injecting non-standard `reasoning` fields into custom gateways) or `Low / Medium / High / XHigh / Max` via the composer menu or `/effort`. Flip the independent thinking switch to disable reasoning via lowest-precedence system defaults without mutating `~/.qwen/settings.json`. While the agent works, press `Ctrl+Q` to queue follow-up messages and pull individual or all queued items back into the editor anytime.
- **Local slash commands & rich inline references.** `/model` opens a local bottom-sheet picker for the global default model (or use `/model <id>` for the current session and `/model --global <id>` to persist), while `/mcp`, `/skills`, `/clear`, and `/effort` mirror the CLI command table and reject unavailable mode commands locally. Reference files or folders with `@`, invoke agents with `#`, insert prompts with `!`, and paste screenshots or copied image files directly as thumbnails.
- **Deep IDE integration & five-tier permission gates.** Send editor selections with `Ctrl+Alt+K` (`Cmd+Alt+K` on macOS) or trigger quick fixes with `Ctrl+Shift+Q`; send selections from both Reworked and Classic terminals (2023.3 – 2026.3), consoles, and Run/Debug output monitors. Switch across `Plan (Read-Only) / Ask Permission / Auto-Edit / Auto / YOLO` modes, and inspect or roll back every file modification in the native JetBrains Diff viewer.
- **Zero-Node instant history & 366-day local usage analytics.** Session history favorites and titles are merged in-process by pure Java `HistoryLocalMetadataStore` (zero Node.js subprocess spawns), prewarmed 3s after first frame, and paged to the latest 15 turns on cold start. `Settings → Usage` aggregates local `~/.qwen/projects/` transcripts across 366 days by `All / By Project / By Session` with token breakdowns, model share, skill rankings, daily trends, and a 12-month activity heatmap.
- **Six-section Settings Center & lossless JSONC sync.** Organized into `General`, `Models & Runtime`, `AI Features`, `MCP`, `Library (Agents | Skills & Commands | Prompts)`, and `Usage` with double-layer Keep-Alive tab caching. Provider and MCP edits write back atomically to `~/.qwen/settings.json` using the CLI's JSONC-preserving writer (comments, indentation, line endings, and BOM intact). Commit AI and Prompt Enhancer run globally with `--no-chat-recording` so helper calls never pollute chat history.
- **JCEF OSR artifact-free rendering & intranet resilience.** Bundles offline SIL OFL variable fonts Geist Sans and Geist Mono as Base64 data URIs (compatible with remote-mode JCEF), dual-slot WCAG 2.1 adaptive light/dark palettes, 4 diff themes, and 10 UI languages. Eliminates all `backdrop-filter: blur(...)` rules and pairs `useOsrPortalRepaintGuard` across modals, dropdowns, and popovers to prevent OSR framebuffer ghosting, while adding antivirus-lock backoff and `~/.qwenmate/runtime` extraction fallback for locked corporate desktops.

---

## Architecture & Data Boundaries

<p align="center">
  <img src="./docs/media/architecture.en.svg" alt="QwenMate architecture and local data boundary" width="880">
</p>

- **Direct-to-endpoint, zero proxy**: Every LLM request travels straight from the local `ai-bridge` Node.js process and `@qwen-code/sdk` to the endpoint you configured (Alibaba ModelStudio, OpenAI / Anthropic / Gemini-compatible gateways, or private intranet endpoints). QwenMate operates no backend servers, collects zero telemetry, and reports no usage data.
- **Write-only API key handling**: API keys entered in `Settings → Models & Runtime` use password inputs, pass over local `stdin` into `~/.qwen/settings.json`, and are never echoed back to the UI or written to logs. The plugin never scans your disk for other credentials.
- **Explicit local file boundaries**:
  - `~/.qwen/settings.json`: Model providers, default model, and MCP server definitions (shared bidirectionally with the Qwen Code CLI; comments and formatting preserved).
  - `~/.qwen/projects/`: Per-project JSONL session transcripts (read locally for session restore and 366-day usage analytics; internal one-shot helper calls are never recorded).
  - `~/.qwen/commands/` & `<project>/.qwen/commands/`: User-level and project-level custom slash commands.
  - `~/.qwenmate/`: Plugin preferences (`config.json`), isolated SDK install (`dependencies/qwen-sdk/`), fallback runtime extraction (`runtime/`), and local session title metadata cache.

---

## Requirements

- **JetBrains IDE**: `2023.3` – `2026.3.*` (builds `233` – `263.*`, including IntelliJ IDEA Ultimate / Community, PyCharm, WebStorm, GoLand, CLion, PhpStorm, Rider, RubyMine, DataGrip, RustRover, and Android Studio with the `Web Browser (JCEF)` plugin) running on a **JCEF-enabled** JetBrains Runtime (JDK 17+).
- **Node.js**: Plugin startup check accepts `>= 18`, while the current `@qwen-code/sdk` requires `>= 22`; **`22 LTS` is recommended** (avoid Node.js 24 on Windows due to upstream `spawn EBUSY` subprocess issues).
- **Qwen Code SDK**: `@qwen-code/sdk` (installed in one click or imported offline via `Settings → Models & Runtime`; bundles the Qwen Code CLI).
- **Qwen Code CLI (Optional)**: Only needed globally if you want to run browser-based Qwen OAuth login (`qwen`) or use the standalone CLI in your terminal (see the [Qwen Code official documentation](https://qwenlm.github.io/qwen-code-docs/en/users/overview)).
- **macOS Retina Scrolling Tip (Optional)**: If scrolling feels sluggish on macOS Retina displays, open `Help → Edit Custom VM Options`, add `-Dide.browser.jcef.gpu.disable=true`, and restart the IDE.

---

## Documentation

Online Help Site: **[https://liangshoux.github.io/qwen-mate/en/](https://liangshoux.github.io/qwen-mate/en/)** (bilingual with built-in local search).

| Document | Audience | Contents |
| :--- | :--- | :--- |
| [Installation Guide](https://liangshoux.github.io/qwen-mate/en/guide/installation) | New & intranet users | Marketplace & offline ZIP setup, online/air-gapped SDK deployment, JCEF checks |
| [Getting Started](https://liangshoux.github.io/qwen-mate/en/guide/getting-started) | Everyday users | First chat, 4-state process pod, editor/terminal shortcuts, slash commands, Diff review |
| [Settings Reference](https://liangshoux.github.io/qwen-mate/en/guide/settings) | Power users | 6-tab Settings Center breakdown, provider/model fields, themes/fonts, local config paths |
| [FAQ & Troubleshooting](https://liangshoux.github.io/qwen-mate/en/guide/faq) | Troubleshooting | SDK vs. CLI relationship, OAuth & custom gateways, Windows Node 24 / AV / JCEF fixes |
| [Technical Design (ZH)](./docs/技术设计文档.md) | Contributors | Three-tier Java / React Webview / `ai-bridge` architecture, threading, startup state machine |
| [ACP Capability Matrix](./docs/ACP-capability-matrix.en.md) | Contributors | Evidence-backed comparison of standard ACP vs. QwenMate's direct SDK path |
| [Compatibility Verification](./docs/compatibility/README.md) | Maintainers | 2023.3 – 2026.3.2 reflective API strategy, verification matrix, bytecode zero-deprecation gate |
| [Changelog](./CHANGELOG.en.md) | All users | Release history of features, improvements, and bug fixes |

---

## Build from Source & Quality Gates

The repository spans three runtime layers: the root **Java 17 IntelliJ Platform plugin** (Gradle 8.14.4), `webview/` (**React 19 + TypeScript + Vite single-file bundle**), and `ai-bridge/` (**Node.js ESM SDK & settings bridge**), alongside `docs-site/` (**VitePress documentation site**).

```bash
# 1. Launch a sandboxed IDE with QwenMate preloaded (auto-builds webview and stages ai-bridge)
./gradlew runIde

# 2. Package the distributable plugin archive (output: build/distributions/qwen-mate-<version>.zip)
./gradlew buildPlugin
```

Before opening a pull request or cutting a release, run the four automated verification gates plus the docs smoke suite:

```bash
# Gate 1: ai-bridge protocol, JSONC writer, and silent side-car unit tests
cd ai-bridge && node --test

# Gate 2: Webview unit tests and single-file production bundle
cd ../webview && npm test && npm run build

# Gate 3 & 4: Java unit tests, Checkstyle, and 233–263 bytecode zero-deprecation gate
cd .. && ./gradlew test checkstyleMain --no-daemon
python docs/compatibility/scripts/check_compiled_refs.py

# Docs Site: VitePress build and 12-page link & layout smoke verification
cd docs-site && npm run build && npm test
```

---

## License, Credits & Disclaimer

- **License**: [MIT License](./LICENSE). Bug reports and pull requests are welcome via [GitHub Issues](https://github.com/LiangshouX/qwen-mate/issues).
- **Credits**: Initially derived from [CC GUI](https://github.com/zhukunpenglinyutong/jetbrains-cc-gui) (MIT) and deeply re-engineered for the Qwen Code SDK (`query()` streaming lane), shared `~/.qwen` state, and Precision Studio experience.
- **Community Project Notice**: QwenMate is an independent open-source community project and is not affiliated with, endorsed by, or sponsored by Alibaba Cloud or JetBrains.
