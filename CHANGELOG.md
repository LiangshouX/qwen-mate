# Changelog

##### 1.2.0 (2026-12-23)

Compatibility and stability release achieving zero deprecated, experimental, internal, or override-only platform API usages across IntelliJ IDEA 2023.3 – 2026.3.2 (builds 233.0 – 263.*).

Improvements:

- Eliminated the IntelliJ IDEA 2026.3.2 classic terminal selection DataKey deprecation (`JBTerminalWidget.SELECTED_TEXT_DATA_KEY`) via runtime reflective lookup across `TerminalPlatformDataKeys` and `JBTerminalWidget` with a `JBTerminalWidget.TERMINAL_DATA_KEY` widget fallback, preserving Send Selection to QwenMate in both Reworked and Classic terminals without introducing `@Experimental` bytecode references
- Migrated file opening and line/range navigation from deprecated `FileEditorManager.openFile` and `openTextEditor` to `OpenFileDescriptor.navigate(true)` with explicit range selection and clamping
- Migrated `QwenMateBundle` from deprecated `DynamicBundle(String)` inheritance to composition delegation (`DynamicBundle(Class, String)`), console selection lookup from deprecated `LangDataKeys.CONSOLE_VIEW` to runtime reflective resolution (`ExecutionDataKeys` with `LangDataKeys` fallback), Java class navigation from override-only `Navigatable.navigate(boolean)` to `OpenSourceUtil.navigate`, and MCP marketplace URL construction from deprecated `URL(String)` to `URI.create(...).toURL()`
- Expanded the automated compatibility verification matrix (`233.15619.7` through `263.9005.84` / 2026.3.2 GA) and compiled bytecode constant-pool gate to fail builds on any deprecated or override-only API regression
- Webview smoothness and visual interaction upgrade: intermediate thinking/tool blocks now auto-collapse into a compact process summary bar as soon as the final answer starts streaming (`220ms` CSS Grid animation with scroll-anchor compensation), historical turns collapse by default, and a bottom-left quick toggle plus the `autoCollapseProcessEnabled` setting (default on, persisted in `~/.qwenmate/config.json`) control the behavior
- Built-in SIL OFL variable fonts Geist Sans and Geist Mono (`Geist-Variable.woff2` / `GeistMono-Variable.woff2`) streamed offline from the plugin JAR, with a new default `modernPreset` font mode and `.woff2` support for custom fonts
- Precision Studio light/dark dual palette (three elevation levels, hairline borders, Electric Indigo capsule selection, low-aggression user cards, tabular numerals), an integrated floating composer with the status panel embedded in the input frame, and `28px` frameless Ghost Timeline tool rows
- Settings restructured into 6 high-cohesion sections (General & Appearance, Models & Runtime, AI Features, MCP, Library (Agents | Skills | Prompts), Usage) with Lucide `1.75px` icons; the Agents and Prompts orphaned pages are now promoted with 100% legacy deep-link compatibility
- Double-layer Keep-Alive page caching eliminates ghosting and flicker when switching pages
- Intranet cold-start resilience: fixed the `Restart Interface` no-op when the chat tool window is not mounted, fixed the `BridgeDirectoryResolver` retry future deadlock, added antivirus-lock backoff and `~/.qwenmate/runtime` fallback, merged duplicate `node --version` probes, and relaxed cold-start timeouts (`20s` / `30s`)
- Four-state streaming process pod: expanded thinking/tool processes are now bounded by a height-capped scroll viewport (`max-height: clamp(220px, 38vh, 340px)`) with a sticky header, smart follow-latest with a "latest step" jump pill, `Ctrl/Cmd+F` scroll-into-view, and a bottom collapse bar when scrollable; streaming turns no longer auto-collapse on interim text, completed turns settle smoothly once, and stopped or errored turns settle into a collapsed/error-highlighted bounded pod instead of leaving the process unbounded
- Qwen Code-compatible empty-input ghost follow-up suggestions: a new `ai-bridge` `followup-suggestion-service` performs zero-token `Tip:` extraction and `disableThinking` single-line prediction with quality filters; suggestions render as dimmed ghost text inside an empty composer and are accepted with `Tab` or `→` without auto-submitting, with a simple settings toggle; local input history now stores up to 100 complete prompts in `localStorage` instead of spawning a Node child process per message
- Dual-slot WCAG 2.1 adaptive palette: separate dark and light appearance color slots, relative-luminance-based foreground contrast selection, a native default preset and one-click reset for the current theme, inline code capsules and Indigo switch styling
- Remote-mode JCEF font fix: built-in Geist Sans / Geist Mono fonts and custom fonts (up to 15 MB) are now inlined as `data:font/...;base64,...` URLs, with a one-time `uiTypographySchemaVersion: 2` migration that promotes stock configurations to the `modernPreset` font mode
- Persistent three-column status panel: the composer status panel keeps a quiet `Tasks | Subagents | Edits` skeleton visible for new or empty sessions and toggles smoothly from the context tools button; shell header, selectors and settings icons now use the linear `AppIcon` set
- Session titles and legacy history restore: session title generation now forwards the active session model, `cwd` and `disableThinking`, strips `@path` references and parses fenced JSON; reopened sessions backfill titles by manual > `customTitle` > AI title > cleaned first-message precedence, and legacy `human` / `user` records are restored without losing user prompts
- Large-history cold start (`3B-4`): first screen loads the latest 15 turns with page info, the OSR first-frame fence waits `2500ms` and automatically re-arms with `300ms / 800ms / 1500ms` backoff (up to 3 retries), and the watchdog self-heals when no first frame is published within `8s`
- Autonomous usage statistics restored: Settings → Usage renders the built-in `<UsageStatsSection />` again, shows a live-only transcript source notice, rebuilds live sessions across 366 days, overrides stale persisted rows when resumed transcripts are newer, and reports `supported` when either a data file or usage records exist
- Single-file webview bundle slimming: physically removed the retired `TokenTracker` dashboard and legacy input-history editor/preview files (157 files), shrinking `dist/index.html` by `-1,235.71 kB` (`-13.69%`) to speed up JCEF first-screen hydration
- Added 10-locale i18n copy for the bounded process pod, ghost follow-up suggestions, dual-slot palette and settings states
- Eliminated modal-scrim gaussian blur across the entire webview (removed all `backdrop-filter: blur(...)` / `-webkit-backdrop-filter: blur(...)` rules) and added a JCEF OSR portal repaint guard (`useOsrPortalRepaintGuard`) that detects removed overlay/dialog/modal subtrees and triggers a coalesced `overlay-unmount` repaint pulse to prevent stale framebuffer ghosting after overlays close
- Zero-Node history list loading: session history favorites and titles are now merged in-process by pure Java `HistoryLocalMetadataStore` (mtime+size cached, no Node.js subprocess), the persistent session index is reused across all candidate `chats` directories, and the first webview frame schedules a silent 3s background prewarm of the project session index and local metadata cache
- Provider studio polish: the Models & Runtime top bar adds an explicit capsule toggle with folder context and `SlidersHorizontal` icon for the runtime health details, while provider management groups render compact configured / total / in-use stat pills in a refined merged group card
- Ghost follow-up fast lane and real DOM overlay: `followup-suggestion-service` adds an in-process direct HTTP `fetch` lane (`direct_http`, 8s ceiling, thinking off) ahead of the CLI daemon fallback, and empty-input ghost follow-ups render as a real DOM overlay (`followup-ghost-overlay`) with an acceptance pill and coalesced repaint on visibility change
- Session titles now start in parallel on the first `session_init` frame and flush out-of-band through `_originalStdoutWrite` without disturbing the streaming protocol; a shared in-process `/chat/completions` silent direct client (`side-chat-client.js`) serves both titles and follow-up suggestions with prompt-example echo rejection, and `askOneShot` globally disables chat recording via `--no-chat-recording` plus isolated `oneshot-*` system-defaults fragments
- Legacy internal one-shot sessions are silently hidden from session history and the usage dashboard (`QwenInternalSessionFilter`) without rescanning the durable index; first-frame monitoring is gated to non-OSR/OSR modes with a single controlled `25s` OSR reload escalation (`OsrFirstFrameRetryPolicy`), history prewarm runs on the managed executor with window-level cancellation, and the OSR overlay repaint guard is widened to dropdown and popover layers

Fixed:

- Historical session commands no longer spin forever: the settled-state guard keeps tool blocks in their terminal state, including interrupted status rendering when a command does not end successfully
- Fixed the historical tool-result `callId` pairing and deduplicated streamed thinking snapshots so restored sessions render the correct tool status

- Opening a file reference with an inverted or zero-ended line range (such as `Main.java:60-40`) now normalizes to opening the file with the caret placed at the start line without selection instead of reporting file not found
- Passing a `null` or blank URL to `McpMarketplaceHttpClient.toUrl` now consistently throws a checked `IOException` so stale marketplace cache fallback continues to work without an uncaught `NullPointerException`
- Added a default thinking-effort level `Default` that follows the CLI configuration instead of forcing a non-standard `reasoning` parameter onto custom OpenAI-compatible gateways by default
- Wired the bottom-left thinking toggle end to end: when turned off, `effort` is suppressed and reasoning is disabled through a lowest-precedence system-default override without touching the user's `~/.qwen/settings.json`
- Fixed the thinking-effort submenu being closed on hover when it overlaps the model list in a narrow tool window (`#1`)
- Fixed AI session titles never generating for third-party providers (DeepSeek / MiMo and others) due to the active session model not being forwarded, a dropped `cwd`, a hard-coded `auto` title model and title generation blocking on thinking timeouts
- Fixed legacy session user prompts disappearing into a single collapsed process block: blank `displayText` no longer overwrites message parts, non-`user` legacy record variants are accepted, and the command filter now matches exact CLI synthetic frames instead of `<command-args>` substrings in normal prose
- Fixed the "Usage" settings page being wired to the retired third-party TokenTracker placeholder instead of Qwen's own usage statistics

##### 1.1.1 (2026-10-27)

Maintenance release focused on slash-command UX and Skills: `/model` is now handled by the GUI with a global-default picker, and the Skills page manages custom commands as well as skills.

Added:

- `/model` is handled locally instead of being forwarded to the CLI (which only replied with usage text): the bare command opens a bottom-sheet single select for the CLI's global default model, built from the `modelProviders` catalog in `~/.qwen/settings.json` with the current default checked; picking a model writes it immediately and closes the sheet, with a hint that session-only switching stays in the model selector below the input box
- `/model <model-id>` switches the current session model locally; `/model --global <model-id>` persists the default (`model.name` / `model.baseUrl`, with the auth protocol kept in sync); `--fast` / `--project` are rejected locally with a hint and never forwarded; all forms also work while a turn is loading
- Settings → Skills now has Skills/Commands tabs: custom commands are scanned from `~/.qwen/commands` and `.qwen/commands`, with all/global/project counts, search, expanded frontmatter, and one-click editing in the IDE

Improvements:

- Default-model writes go through the same JSONC-preserving settings writer as the Providers page: comments, indentation, line endings, and BOM survive, and the model catalog refreshes so the selector's "current" badge follows the new default without a restart
- The typed `/model --global <id>` form resolves the provider bucket from the cached catalog, so ids shared across buckets still write the right endpoint
- Added copy for all 10 UI languages plus unit tests for command routing, the dialog, the settings-writer op, and Java dispatch

Fixed:

- `/model` no longer burns a full turn on the raw "Current model: …" reply; the command never reaches the backend

##### 1.1.0 (2026-10-17)

Second stable release. The headline addition is a fully visual provider and model configuration for the Qwen Code CLI; the message-queue and usage-dimension work from 1.1.0-beta1 ships in the same release.

Added:

- Providers page upgraded from a read-only view to full visual configuration: connect, reconnect, and remove the 13 CLI-preset providers (Alibaba ModelStudio, third-party services, and Custom), and configure protocol (OpenAI / Anthropic / Gemini compatible), Wire API, endpoint, API key, model IDs (searchable preset list or custom), and advanced options (thinking, context window, max_tokens, modalities)
- Model entries can be added, edited, and removed across the full ModelConfig field set (identity, route and credentials, generation config, extra_body, custom headers); custom provider buckets and standalone models are listed and editable at model level
- API key status badges (configured / env variable reference / from shell environment / not set) with an explicit two-step "clear key" action; saved keys are never echoed back and the input is a password field
- Provider groups can be collapsed, model configuration syncs automatically, and a MiMo Token Plan preset is included
- Configuration is written to the user-level `~/.qwen/settings.json` through a port of the CLI's own algorithm, preserving comments, indentation, line endings, and BOM; writes are validated and published atomically with a recovery copy kept on failure, and deletions cascade like the CLI (active selection cleared, auxiliary models and fallbacks cleaned up, keys still referenced elsewhere kept)
- Message queue UX: queued messages can be put back into the input box one by one or all at once (existing drafts and image attachments are kept); the queue header shows the queued count and "sends when the current task finishes"; new Ctrl+Q queue shortcut (parity with the Qwen Code CLI)
- Usage statistics dimensions: switch between All / By project / By session, with time windows and charts following the dimension (the session dimension shows the selected session for the whole page, and the trend line only for sessions spanning multiple days)
- New "Documentation" entry in the tool window title bar that opens the help site; the open-source banner button is "View on GitHub" again

Fixed:

- Pasting an image file with Ctrl+V in the chat window did nothing (image files now render as thumbnail attachments, see Improvements below)
- Pasting a screenshot turned the message into a long JSON blob that filled the context window: images are now saved to a temp file and referenced via @path, and the CLI reads the image into the message on send (same mechanism as the Qwen Code CLI); bubbles show the @image path instead of rendering the image, and the first message no longer duplicates after sending an image
- Pasting an image did not show the thumbnail immediately and could freeze or hang the UI: image reading and preview generation moved off the UI thread, and only a small preview is transferred
- Sending an image file made the model recognize the same image twice and duplicate its content
- The first image message in a new session rendered two bubbles
- The first bubble after sending an image lacked the @image path reference and only appeared after clicking "Load earlier messages" (which then looked duplicated): the @image path now shows at send time
- The context usage percentage stopped updating while a task was running: usage is now pushed per turn with a CLI snapshot fallback, so it refreshes live
- The context percentage read too high under a warm cache: the metric now uses a single input value and no longer double-counts cache reads

Improvements:

- Unified the two image channels (screenshot paste vs. Explorer file copy): copied image files now render as thumbnails in the input box (same as screenshots, carrying the original file name and path) instead of inserting an @file reference; bubbles consistently show @path + text and no longer render inline images or the CLI-expanded "Content from referenced files" wrapper
- @path references to images outside the workspace (e.g. an external image path pasted into chat) are copied to temp files and inlined before sending, so the model sees the image directly without an extra file-read round trip
- Provider writes refuse to touch a broken or read-only settings.json, reject reserved keys, and keep the rest of the file byte-for-byte intact; API keys are passed to the local Node service over stdin and never logged

##### 1.1.0-beta1 (2026-10-16)

Added:

- Message queue UX: queued messages can be put back into the input box one by one or all at once (existing drafts and image attachments are kept); the queue header shows the queued count and "sends when the current task finishes"; new Ctrl+Q queue shortcut (parity with the Qwen Code CLI)
- Usage statistics dimensions: switch between All / By project / By session, with time windows and charts following the dimension (the session dimension shows the selected session for the whole page, and the trend line only for sessions spanning multiple days)
- New "Documentation" entry in the tool window title bar that opens the help site; the open-source banner button is "View on GitHub" again

Fixed:

- Pasting an image file with Ctrl+V in the chat window did nothing (image files now render as thumbnail attachments, see Improvements below)
- Pasting a screenshot turned the message into a long JSON blob that filled the context window: images are now saved to a temp file and referenced via @path, and the CLI reads the image into the message on send (same mechanism as the Qwen Code CLI); bubbles show the @image path instead of rendering the image, and the first message no longer duplicates after sending an image
- Pasting an image did not show the thumbnail immediately and could freeze or hang the UI: image reading and preview generation moved off the UI thread, and only a small preview is transferred
- Sending an image file made the model recognize the same image twice and duplicate its content
- The first image message in a new session rendered two bubbles
- The first bubble after sending an image lacked the @image path reference and only appeared after clicking "Load earlier messages" (which then looked duplicated): the @image path now shows at send time
- The context usage percentage stopped updating while a task was running: usage is now pushed per turn with a CLI snapshot fallback, so it refreshes live
- The context percentage read too high under a warm cache: the metric now uses a single input value and no longer double-counts cache reads

Improvements:
- Unified the two image channels (screenshot paste vs. Explorer file copy): copied image files now render as thumbnails in the input box (same as screenshots, carrying the original file name and path) instead of inserting an @file reference; bubbles consistently show @path + text and no longer render inline images or the CLI-expanded "Content from referenced files" wrapper
- @path references to images outside the workspace (e.g. an external image path pasted into chat) are copied to temp files and inlined before sending, so the model sees the image directly without an extra file-read round trip

##### 1.0.0 (2026-10-13)

First stable release. Visual GUI for Qwen Code, a JetBrains IDE plugin, MIT licensed.

Features:

- Intelligent conversation: streaming output with thinking display; @ file references, # agent invocation, ! prompt insertion; image attachments; prompt enhancer
- Reasoning effort: five tiers (low / medium / high / xhigh / max) from the input box menu or the `/effort` command, with an interactive selector on Enter
- Usage statistics: local token consumption, sessions/requests/tool calls, lines of code changed, model share, skill ranking, daily trend and heatmap, switchable across today / 7 days / 30 days
- Code Diff: visual comparison of changes with navigation into the editor
- Session management: history, restore, favorites, search, export, AI-generated session titles
- IDE integration: editor popup actions to send selected code (Ctrl+Alt+K / Cmd+Alt+K), quick fix (Ctrl+Shift+Q), file tree and console sending, run/debug output monitoring
- Commit AI: one-click Git commit messages in the commit panel
- MCP servers: built-in marketplace browsing, add/edit/remove, connection status and tool lists
- Skills: browse and manage Qwen Code skills
- Slash commands: aligned with the full Qwen Code command set, calibrated by the runtime list; unsupported commands are reported locally
- Managed memory: toggle in the input box settings popover (off by default), fixing the long wait after a turn ends
- Approval dialogs before the AI edits files or performs sensitive actions
- Appearance and i18n: light/dark themes, IDE font sync, 10 UI languages, Chinese by default
- SDK dependency management: online install, update, and rollback of the Qwen Code SDK, offline packages supported
- CLI detection: read-only detection of the locally installed qwen CLI
- Qwen config (read-only): reads ~/.qwen/settings.json to show the model catalog and current model; authentication stays with the Qwen Code CLI and cannot be edited in the plugin

Fixed:

- Fixed a completely blank chat panel after rebooting the machine (restarting the IDE did not help): the tool window title bar now has a refresh button (same entry in the gear menu and the startup-failure panel) that rebuilds the interface in one click, and failed startup retries are no longer silent
- Fixed the reasoning effort selected in the input box not taking effect; it now applies to that turn and the rest of the conversation
- Fixed a long spinner after a turn ends; the first response also arrives faster
- Fixed the same error message being shown multiple times after a failure
- Fixed slash commands unsupported in the current mode only failing after a full turn
- Fixed the UI becoming unresponsive when pasting an image as a message
- Fixed errors when typing `/mcp` and `/skills` (they now jump to the matching settings page) and a crash when resuming a session that starts with a slash command
- Fixed offline packaging picking a stale package instead of the newest by modification time

Improvements:

- Various UX improvements

##### 1.0.0-beta3 (2026-10-11)

Added:

- Click-to-select slash commands: typing `/effort` and pressing Enter opens the reasoning-effort selector (mirroring the CLI's interactive picker), linked to the input box "reasoning effort" menu across five tiers (low / medium / high / xhigh / max)

Fixed:

- Fixed the reasoning effort selected in the input box not taking effect; it now applies to that turn and the rest of the conversation
- Fixed the same error message being shown multiple times after a failure; only one is shown now
- Fixed sending unsupported commands like `/rename` only failing after a full turn; they are now rejected locally with a list of available commands
- Fixed the UI becoming unresponsive when pasting an image as a message
- Fixed errors when typing `/mcp` and `/skills` (they now jump to the matching settings page) and a crash when resuming a session that starts with a slash command

Improvements:

- Various UX improvements

##### 1.0.0-beta2 (2026-10-10)

Added:

- Usage statistics: a new [Usage Stats] settings page parsing local Qwen Code usage data, showing token consumption, sessions/requests/tool calls, lines of code changed, model share, skill ranking, daily trend line and heatmap, switchable across today / 7 days / 30 days with manual refresh; shows a version notice when Qwen Code is older than 0.18.0 (which records no usage data)
- Managed memory toggle: a quick toggle in the chat input settings popover, injected via the system-defaults layer (off by default), fixing the long wait after a turn ends
- Slash commands: aligned with the full Qwen Code command set and calibrated against the runtime list, so the actually available commands win

Fixed:

- Fixed the status bar staying in "waiting" after a turn ends; the daemon and SDK are prewarmed as soon as the frontend is ready, so the first response arrives faster
- Fixed offline packaging picking a stale package instead of the newest by modification time

Improvements:

- Various UX improvements

##### 1.0.0-beta1 (2026-10-07)

First release. Visual GUI for Qwen Code, a JetBrains IDE plugin, MIT licensed.

Features:

- Intelligent conversation: streaming output with thinking display; @ file references, # agent invocation, ! prompt insertion; image attachments; prompt enhancer
- Code Diff: visual comparison of changes with navigation into the editor
- Session management: history, restore, favorites, search, export, AI-generated session titles
- IDE integration: editor popup actions to send selected code (Ctrl+Alt+K / Cmd+Alt+K), quick fix (Ctrl+Shift+Q), file tree and console sending, run/debug output monitoring
- Commit AI: one-click Git commit messages in the commit panel
- MCP servers: built-in marketplace browsing, add/edit/remove, connection status and tool lists
- Skills: browse and manage Qwen Code skills
- Approval dialogs before the AI edits files or performs sensitive actions
- Appearance and i18n: light/dark themes, IDE font sync, 10 UI languages, Chinese by default
- SDK dependency management: online install, update, and rollback of the Qwen Code SDK, offline packages supported
- CLI detection: read-only detection of the locally installed qwen CLI
- Qwen config (read-only): reads ~/.qwen/settings.json to show the model catalog and current model; authentication stays with the Qwen Code CLI and cannot be edited in the plugin
