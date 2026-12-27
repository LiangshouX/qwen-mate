# Roadmap & Technical Notes

## Current Release Baseline: `v1.2.0`

The latest stable release of QwenMate is **`1.2.0`** (2026-12-26), distributed identically across [GitHub Releases](https://github.com/LiangshouX/qwen-mate/releases) and the [JetBrains Marketplace (Plugin ID `34842`)](https://plugins.jetbrains.com/plugin/34842).

Capabilities shipping today:

- **Precision Studio Workspace**: Dual-slot WCAG 2.1 adaptive themes, offline Base64-inlined Geist Sans / Geist Mono variable fonts, a four-state height-capped process pod, persistent `Tasks | Subagents | Edits` composer bar, empty-input `Tab` ghost follow-up suggestions, and first-frame parallel silent session titles
- **Reasoning & Context Controls**: Six effort tiers (`Default` plus `Low` – `Max`) with an independent thinking switch, local `/model` bottom-sheet default picker, CLI-aligned slash commands, `Ctrl+Q` message queueing, `@ / # / !` references, and async image thumbnail attachments
- **Full-Spectrum IDE Integration**: Editor selection (`Ctrl+Alt+K`), quick fix (`Ctrl+Shift+Q`), reflective compatibility across Reworked and Classic terminals (`2023.3 – 2026.3`), Run/Debug output monitoring, five permission modes with native JetBrains Diff review/rollback, multi-tab sessions, and detached floating windows
- **6-Section Settings Center & Ecosystem**: `General`, `Models & Runtime` (runtime health capsule + visual provider/model studio + lossless JSONC write-back to `~/.qwen/settings.json`), `AI Features` (`--no-chat-recording` Commit AI and Prompt Enhancer), `MCP` marketplace and health diagnostics, `Library` (`Agents | Skills & Custom Commands | Prompts`), and 366-day local `Usage` analytics
- **Resilience & Zero-Deprecation Compatibility**: Pure-Java `HistoryLocalMetadataStore` for zero-Node instant history, 15-turn paged cold start on large chats, zero `backdrop-filter: blur(...)` rules paired with `useOsrPortalRepaintGuard`, corporate antivirus-lock backoff with `~/.qwenmate/runtime` fallback, and a compiled bytecode gate enforcing **zero deprecated, experimental, internal, or override-only platform APIs** across builds `233.0 – 263.*`

For complete release notes, see [CHANGELOG.en.md](https://github.com/LiangshouX/qwen-mate/blob/main/CHANGELOG.en.md) and [CHANGELOG.md](https://github.com/LiangshouX/qwen-mate/blob/main/CHANGELOG.md) (Chinese).

## Architecture Overview & Local Data Boundary

![QwenMate architecture and local data boundary](/media/architecture.en.svg)

QwenMate follows a strict local-first, three-tier architecture built around two invariants—**never fork upstream agent semantics** and **never route user traffic through middleman servers**:

1. **JCEF Webview Studio (React 19 + TypeScript)**: Compiled into a lean single-file bundle communicating over `JBCefJSQuery`; drives the four-state process pod state machine, double-layer Keep-Alive Settings Center, and OSR portal repaint guards
2. **JetBrains IDE Host Layer (Java 17)**: Orchestrates editor, terminal, and Git4Idea actions, native `DiffManager` side-by-side reviews, `HistoryLocalMetadataStore` zero-Node metadata merging and cancellable 3s background prewarm, plus mode-aware non-OSR / OSR first-frame watchdogs
3. **Node.js Bridge & Silent Side Lanes (`ai-bridge`)**:
   - **Persistent SDK Session Lane**: Java talks to the resident `ai-bridge` daemon over NDJSON + Marker lines (paired with file IPC for `canUseTool` approvals), while `ai-bridge` invokes `@qwen-code/sdk` `query()`—which drives the bundled Qwen Code CLI over bidirectional `stream-json` stdio rather than the standard `--acp` cross-vendor subset. This is what preserves full thinking deltas, 6 effort tiers, and live context occupancy; visual provider/MCP editing and 366-day local usage analytics are powered directly by local `~/.qwen` file aggregation
   - **In-Process Silent & No-Record Lanes**: `side-chat-client.js` calls `/chat/completions` directly in-process for parallel session titles and empty-input ghost follow-ups, while `askOneShot` enforces `--no-chat-recording` and isolated `oneshot-*` system defaults globally for Commit AI and Prompt Enhancer

For deeper protocol analysis, see the repository's [ACP Capability Matrix](https://github.com/LiangshouX/qwen-mate/blob/main/docs/ACP-capability-matrix.en.md).

## Future Direction: Official Java SDK Evaluation

Upstream `QwenLM/qwen-code` is developing official Java SDK packages. We are evaluating whether `Java ⇄ ai-bridge (Node) ⇄ SDK` can eventually simplify into `Java ⇄ Official Java SDK ⇄ Qwen CLI child process`:

### Upstream Module Assessment

- **`acp-sdk` (Java 8 generic ACP client)**: Currently lacks coverage for Qwen-specific extensions such as streaming thinking deltas, live per-turn token occupancy, environment variable injection, MCP health probing, and model switching
- **`qwencode-sdk` (Java 11, currently Alpha)**:
  - *Legacy stdio API*: Closely mirrors `@qwen-code/sdk` message families, permission modes, and session resume—our primary candidate once multimodal image attachments and MCP status probing reach parity
  - *Daemon API (`qwen serve` REST + SSE)*: Rich callback model, though per-session model selection and dynamic permission switching are still maturing in alpha

### Migration Principles

- **Zero UX regression**: Any slice migration must pass 100% of the existing `ai-bridge` test suite across thinking streams, live context usage, image attachments, local slash commands, dynamic permission modes, and lossless JSONC writes
- **Shared `~/.qwen` state stays permanent**: Regardless of bridge internals, the official Qwen Code engine remains an isolated local process sharing `~/.qwen/settings.json` and `~/.qwen/projects/` with the terminal CLI

## Quality Gates & Release Pipeline

- **Four-gate verification**: Every release clears `ai-bridge` unit tests, `webview` unit tests + single-file production bundling, Java unit tests + Checkstyle, and a compiled bytecode constant-pool check verified against IntelliJ Platform `233.15619.7` through `263.9005.84` (2026.3.2 GA)
- **Single-artifact dual publishing**: Pushing a `v*` tag triggers GitHub Actions to build one reproducible ZIP published to GitHub Releases and uploaded verbatim to the JetBrains Marketplace
- **Automated docs deployment**: Changes under `docs-site/` on `main` build with VitePress, run `smoke.mjs` across all 12 pages (verifying expected `<h1>` headings, navigation chrome, sitemap count, and HTTP `200` on every internal link and SVG/media asset), and deploy to GitHub Pages

## Credits & Disclaimer

QwenMate is an independent open-source community project and is not affiliated with, endorsed by, or sponsored by Alibaba Cloud or JetBrains. Initially derived from [CC GUI](https://github.com/zhukunpenglinyutong/jetbrains-cc-gui) (MIT) and released under the MIT License.
