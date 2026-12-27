# Changelog

##### 1.2.1 (2026-12-26)

Maintenance release fixing font-scale rendering artifacts, narrow-window input layouts, settings-file safety, session history navigation, live CLI session sync, CLI title sync, usage statistics, and compatibility with IDEs that do not include the Java, Python, or Terminal plugins.

Fixed:

- Fixed ghost dropdown/dialog artifacts in OSR mode and after changing the interface font size: generic repaints no longer apply CSS zoom to the app root and now request a native browser surface invalidation
- Fixed the bundled Geist modern preset hint appearing twice under each font selector in Settings
- Fixed completion and selector dropdowns overflowing very narrow tool windows, and prevented attachment, message-queue, and editor areas from pushing the input box or send button out of short windows
- Fixed inline input-history completion suffixes lingering beside the placeholder after submitting or clearing the chat input
- Fixed unsent chat-input attachments leaking between side-by-side chat tabs; attachment drafts are now isolated per tab
- Fixed MCP server save/delete and follow-up-suggestion writes corrupting JSONC comments or formatting, failing to create a missing `~/.qwen` directory on first save, or silently writing a stale legacy config when `settings.json` is malformed or read-only; write failures are now reported to the user
- Fixed the stored API key being sent back to the webview in the Qwen configuration payload; the UI now only receives whether a key is configured
- Fixed hung Node.js helper processes ignoring their timeout and lingering daemon child process trees after shutdown
- Fixed the session history view covering the app header with no visible back/exit button; history now provides a back button and `Esc` to return, and clicking a session that is still running in another chat tab switches to that live tab instead of showing a static snapshot
- Sessions still running in an external Qwen Code CLI now keep syncing into the chat view after each assistant/tool step (about 1-second polling) instead of rendering as a stopped or interrupted snapshot, and remain marked as running while the CLI process is alive
- Auto-generated session titles are now written back to the CLI session transcript and title sidecar so CLI session lists and `--resume` show the summary title, without overwriting manual `/rename` titles
- Fixed undercounted usage statistics under Qwen Code 0.31.x by accumulating run-scoped usage segments and merging telemetry sidecar and inline sources
- Fixed provider configuration and Skills requests blocking the IDE UI thread
- Eliminated direct bytecode references to optional Java, Python, and Terminal plugin classes so static compatibility verification passes cleanly in non-Java IDEs (such as PyCharm and WebStorm) and disabling the Terminal plugin no longer triggers class-loading errors

##### 1.2.0 (2026-12-26)

Major release delivering the **Precision Studio UI & four-state bounded process pod**, **first-frame parallel silent session titles & zero-Node instant history**, **JCEF OSR artifact-free rendering & enterprise intranet cold-start resilience**, and **zero deprecated / experimental / internal / override-only platform API usages across IntelliJ IDEA 2023.3 – 2026.3.2 (`233.0 – 263.*`)**.

Added:

- **Precision Studio visual system & bundled variable fonts**: dual-slot WCAG 2.1 adaptive light/dark palettes (independent per-theme accent slots with one-click reset to theme defaults), `28px` frameless Ghost Timeline tool rows, and tabular numerals; bundled SIL OFL variable fonts Geist Sans and Geist Mono (`Geist-Variable.woff2` / `GeistMono-Variable.woff2`) plus custom `.woff2` / `.ttf` / `.otf` fonts (up to 15 MB) inlined offline as `data:font/...;base64,...` for full remote-mode JCEF compatibility
- **Four-state bounded process pod & persistent 3-column composer bar**: expanded thinking, tool, and subagent timelines now run inside a height-capped scroll viewport (`max-height: clamp(220px, 38vh, 340px)`) with a sticky header, smart follow-latest jump pill, and `Ctrl/Cmd+F` auto-expand; streaming turns stay stable without mid-turn collapse jumps, settle smoothly into a single-line summary bar on completion (`220ms` CSS Grid transition with scroll-anchor compensation, bottom-left quick toggle, and `autoCollapseProcessEnabled` setting), and highlight stopped or errored terminal states; the integrated floating composer keeps a persistent `Tasks | Subagents | Edits` status bar
- **Empty-input ghost follow-up suggestions**: after each completed reply, an in-process direct HTTP(S) fast lane (`8s` ceiling, thinking disabled) or zero-token `Tip:` extractor surfaces a single-line next-step prompt as a real DOM ghost overlay (`followup-ghost-overlay`) inside an empty composer; press `Tab` or `→` to adopt without auto-submitting, with a dedicated toggle in Settings
- **First-frame parallel silent session titles & global no-record one-shot lanes**: new sessions trigger short title generation in parallel on the first `session_init` frame via a shared in-process `/chat/completions` client (`side-chat-client.js`) with prompt-example echo rejection and out-of-band `_originalStdoutWrite` updates; `askOneShot` (powering Commit AI and Prompt Enhancer) globally enforces `--no-chat-recording` and isolated `oneshot-*` system-default overrides so helper calls never pollute session history, while `QwenInternalSessionFilter` silently hides legacy internal one-shot transcripts from history and usage analytics
- **6-section Settings Center**: reorganized Settings into `General`, `Models & Runtime`, `AI Features`, `MCP`, `Library (Agents | Skills | Prompts)`, and `Usage` with double-layer Keep-Alive caching and 100% legacy deep-link compatibility; `Models & Runtime` adds a top-bar runtime health capsule toggle and configured / total / in-use provider group badges, while `Usage` restores 366-day pure-local session transcript analytics
- **`Default` reasoning effort tier & independent thinking toggle**: added a `Default` effort level that respects CLI configuration without forcing non-standard `reasoning` fields onto custom OpenAI-compatible gateways, paired with an end-to-end bottom-left thinking toggle that disables reasoning via lowest-precedence system defaults without mutating `~/.qwen/settings.json`

Improvements:

- **Zero-Node instant history, paged cold start & bundle slimming**: session history favorites and titles are merged in-process by pure Java `HistoryLocalMetadataStore` (`mtime + size` cached, zero Node.js subprocesses), durable session indexes are reused across candidate `chats` directories and prewarmed 3s after first frame on a managed cancellable executor, and large transcripts load the latest 15 turns first; local input history stores up to 100 full prompts in `localStorage` without spawning Node per message; removing 157 retired dashboard/editor files shrinks single-file `dist/index.html` by `-13.69%` (`-1,235.71 kB`)
- **JCEF OSR zero-ghosting & intranet cold-start resilience**: removed all `backdrop-filter: blur(...)` rules across modals and overlays and added `useOsrPortalRepaintGuard` covering modals, dialogs, dropdowns, and popovers; gated first-frame monitoring by non-OSR vs. OSR mode with a single controlled `25s` OSR reload policy (`OsrFirstFrameRetryPolicy`); fixed `BridgeDirectoryResolver` retry future deadlocks and unmounted `Restart Interface` no-ops, adding antivirus-lock backoff, `~/.qwenmate/runtime` extraction fallback, and `20s / 30s` cold-start budgets
- **Zero-deprecation platform API compatibility (2023.3 – 2026.3.2)**: migrated terminal selection (`TerminalPlatformDataKeys` / `JBTerminalWidget` reflective lookup for Reworked & Classic terminals) and console selection (`ExecutionDataKeys` / `LangDataKeys`), replaced deprecated editor navigation with `OpenFileDescriptor.navigate(true)`, updated `QwenMateBundle` to composition delegation (`DynamicBundle(Class, String)`), migrated class navigation to `OpenSourceUtil.navigate` and URLs to `URI.create(...).toURL()`, and enforced a compiled bytecode constant-pool gate across `233.15619.7` – `263.9005.84`
- **10-language UI localization**: updated all 10 UI locales for the bounded process pod, ghost follow-ups, dual-slot themes, and 6-section Settings Center

Fixed:

- Fixed AI session titles failing to generate on third-party providers (DeepSeek, MiMo, etc.) by forwarding the active session model, preserving `cwd`, disabling thinking, and stripping `@path` tokens
- Fixed legacy session user prompts collapsing into a single process block by preventing blank `displayText` overwrites, supporting legacy `human` / `user` record variants, and tightening synthetic CLI command frame matching
- Fixed restored historical tool blocks spinning indefinitely, corrected `callId` result pairing, and deduplicated streamed thinking snapshots
- Fixed the reasoning-effort submenu closing prematurely on hover when overlapping the model list in narrow tool windows (`#1`)
- Fixed file-open navigation with inverted line ranges (e.g., `Main.java:60-40`) failing as file-not-found instead of placing the caret at the start line
- Fixed `McpMarketplaceHttpClient.toUrl` throwing an unchecked `NullPointerException` on blank URLs so stale local marketplace cache fallback remains reliable
- Fixed `Settings → Usage` mounting a retired placeholder component instead of Qwen's local usage analytics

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
