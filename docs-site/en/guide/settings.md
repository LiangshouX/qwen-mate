# Settings Reference

Click the gear icon in the top-right corner of the QwenMate tool window to open the **Settings Center**. In `v1.2.0`, Settings is organized into **six high-cohesion sections** backed by double-layer Keep-Alive caching for zero-flicker switching and 100% backward compatibility with legacy deep links.

## 1. General

Controls Precision Studio appearance, typography, localization, and conversation interaction behavior.

### Appearance & Typography

- **Theme**: Choose **Follow IDE**, **Dark**, or **Light**
- **Dual-slot WCAG 2.1 adaptive palettes**: Dark and Light modes maintain **independent** accent and user-bubble color slots, automatically computing high-contrast foreground text via WCAG 2.1 relative luminance. Pick from curated presets, enter any hex color, or reset the active theme's default in one click
- **Three typography modes**:
  - **Modern Preset (Default, `modernPreset`)**: Bundles SIL OFL variable fonts **Geist Sans** and **Geist Mono** (`Geist-Variable.woff2` / `GeistMono-Variable.woff2`), inlined offline from the plugin JAR as `data:font/...;base64,...` URIs so both standard and remote-mode JCEF render crisp UI and code type with zero network requests
  - **Follow IDE**: Synchronizes font families and sizes with your JetBrains IDE UI and editor settings
  - **Custom Font**: Load local `.woff2`, `.woff`, `.ttf`, or `.otf` font files (files up to 15 MB are automatically Base64-inlined)
- **Diff Theme**: Four options—follow panel theme, follow IDE editor, light, or soft dark
- **Language**: Ten built-in UI locales (English, Simplified Chinese, Traditional Chinese, Japanese, Korean, Spanish, French, Brazilian Portuguese, Russian, and Hindi), set manually or synced with the IDE

### Interaction & Notifications

- **Streaming & auto-collapse process steps**: Toggle live streaming and whether completed process pods fold smoothly into a single-line summary bar (`autoCollapseProcessEnabled`, mirrored by the quick switch at the bottom-left of the composer)
- **Smart follow-up suggestions**: Enable or disable empty-input ghost follow-up overlays (`Tab` / `→` to adopt)
- **Managed memory**: Toggle CLI background memory consolidation at turn end (off by default to avoid post-turn wait time)
- **Send shortcut & local input history**: Configure send keybindings and clear the local prompt history (`localStorage` stores your latest 100 full prompts with zero Node subprocess overhead)
- **Notifications & approval timeout**: Configure task-completion audio cues (custom sound supported), `AskUserQuestion` balloon alerts, and tool-approval timeout windows

## 2. Models & Runtime

Brings underlying Node.js / SDK health management and visual model-provider configuration together in one studio view.

### Top Bar: Runtime Health Capsule

Click the **Runtime Health** capsule toggle in the top bar to inspect or manage local execution dependencies:

- **Node.js Runtime**: Auto-detects your `node` binary and version (plugin check accepts `>= 18`, while the current `@qwen-code/sdk` requires `>= 22`; **`22 LTS` recommended**), with optional manual binary path and working-directory overrides
- **Qwen Code SDK Dependency**: Displays the active `@qwen-code/sdk` version and integrity status under `~/.qwenmate/dependencies/qwen-sdk/`, supporting one-click online install, upgrade, rollback, reinstall, and offline bundle instructions
- **Read-only `qwen` CLI Detection**: Probes your `PATH` for a global `qwen` binary and version (remember: the SDK already bundles the CLI, so a global `qwen` binary is only needed for browser OAuth sign-in or standalone terminal usage)

### Main Studio: Visual Model Provider Configuration

Collapsible provider group cards display **`Configured / Total / In-Use`** summary pills across **Alibaba ModelStudio**, **Third-Party Providers**, **Custom Gateways**, and **Standalone Models**:

- **Connect, edit & remove providers**: Configure 13+ CLI-preset providers or custom endpoints across `OpenAI`, `Anthropic`, and `Gemini` compatible protocols, Wire API modes, Base URLs, API keys, and model catalogs, with cascading cleanup and confirmation on delete
- **Full `ModelConfig` editing**: Add, edit, or delete individual model entries covering model ID, display name, route/credential overrides, thinking/reasoning capability, `contextWindow`, `max_tokens`, modalities, `extra_body`, and custom HTTP headers
- **Write-only API key security**: API keys use password inputs, pass over local `stdin`, and **saved keys are never echoed back to the UI or written to logs**. Status badges indicate `Configured`, `Env Reference`, `From Shell Env`, or `Not Set`, paired with a two-step **Clear Key** action
- **Lossless CLI-compatible JSONC write-back**: Edits write atomically to the **user-level** `~/.qwen/settings.json` via a port of the CLI's JSONC writer—**preserving comments, indentation, line endings, and BOM byte-for-byte** with pre-write validation and failure recovery backups. If a project-level `.qwen/settings.json` overrides `modelProviders`, an explicit banner warns you at the top of the page

## 3. AI Features

Configures QwenMate's built-in one-shot AI helpers. Both helpers run through `askOneShot` with global `--no-chat-recording` and isolated `oneshot-*` system defaults, so **helper calls never create ghost entries in your session history or usage transcripts**:

- **Commit AI (Commit Message Generation)**: Pick a dedicated provider/model and customize the system prompt used by the Git Commit toolbar button, with one-click reset to defaults
- **Prompt Enhancer**: Configure the model, mode (auto/manual), and rewrite instructions used when expanding drafts in the chat composer

## 4. MCP

Manage Model Context Protocol servers bidirectionally with the `mcpServers` block in `~/.qwen/settings.json`:

- **Built-in MCP Marketplace**: Discover and add popular community and official MCP servers in seconds (with graceful local cache fallback when offline)
- **Server CRUD & toggles**: Add, edit, enable/disable, or remove `stdio`, `sse`, and `http` servers with custom arguments and environment variables
- **Live health & tool inventory**: Inspect real-time connection status and browse the exact tools exposed by each server

## 5. Library

A segmented asset hub for your reusable customization building blocks:

- **Agents**: Create, edit, import, and export specialized personas (invoked in chat with `#name`)
- **Skills & Custom Commands**: Switch between Qwen Code Skills and Custom Slash Commands scanned from user-level `~/.qwen/commands` and project-level `.qwen/commands`, complete with `All / Global / Project` counters, search, expandable YAML frontmatter, and **one-click open in the IDE editor**
- **Prompts**: Curate reusable prompt templates (inserted in chat with `!keyword`)

## 6. Usage

Pure-local, zero-telemetry token and coding activity analytics:

- **366-day live transcript aggregation**: Aggregates local session transcripts directly from `~/.qwen/projects/` across the past 366 days (silently filtering out legacy internal one-shot helper transcripts and refreshing automatically when resumed sessions grow)
- **Three dimensions & time windows**: Slice by **All / By Project / By Session** across **Today / 7 Days / 30 Days** (session view focuses the entire dashboard on the chosen session and plots trend lines for multi-day sessions)
- **Visual breakdown**: Input / output / cached token splits, session and tool-call counts, lines of code added/removed, model share, skill rankings, daily trend charts, and a **12-month activity heatmap**

## Local Configuration Files & Data Boundaries

| Path | Contents | Managed By |
| --- | --- | --- |
| `~/.qwen/settings.json` | Model providers (`modelProviders`), default model, MCP servers (`mcpServers`), and CLI settings | Shared bidirectionally between Qwen Code CLI and QwenMate (`Models & Runtime`, `MCP`, `/model`), preserving JSONC comments |
| `<project>/.qwen/settings.json` | Optional project-scoped CLI overrides | Read-only detection in QwenMate (displays an override notice; never mutated by the plugin) |
| `~/.qwen/projects/` | Per-project JSONL session transcripts | Shared between CLI and plugin; powers session history restore and 366-day local usage analytics |
| `~/.qwen/commands/` & `<project>/.qwen/commands/` | Global and project custom slash commands (Markdown + frontmatter) | Scanned in `Library → Skills` with one-click editing in the IDE |
| `~/.qwenmate/config.json` | UI theme, dual-slot colors, font mode, auto-collapse, and ghost follow-up preferences | QwenMate plugin |
| `~/.qwenmate/dependencies/qwen-sdk/` | Isolated `@qwen-code/sdk` installation (including its bundled CLI) | `Models & Runtime` SDK manager or offline installer script |
| `~/.qwenmate/runtime/` | Fallback `ai-bridge` extraction directory when corporate antivirus locks standard plugin temp paths | QwenMate startup resolver |
