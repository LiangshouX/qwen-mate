# Getting Started

Once you complete the [Installation](./installation) steps, click the **QwenMate** icon on the right sidebar of your IDE to open the workspace. The tool window header gives quick access to **New Tab**, **Session History**, **Restart Interface (Refresh)**, **Documentation**, and **Settings (Gear)**.

![QwenMate 4-step local SDK workflow](/media/flow.en.svg)

## Pre-Flight Checklist

Before sending your first prompt, verify three items under **`Settings → Models & Runtime`**:

1. **Node.js & SDK Healthy**: Expand the top **Runtime Health** bar and confirm Node.js (22 LTS recommended) and `@qwen-code/sdk` show ready
2. **Active Model**: Ensure at least one provider below has an active model configured (or you have signed in via `qwen` OAuth in your terminal)
3. **Optional Global CLI Status**: The runtime bar also performs a read-only check for a global `qwen` binary; if you configure API keys directly in the plugin, a missing global `qwen` binary will not limit any feature

## Inside the Conversation Studio

### Four-State Bounded Process Pod & Persistent 3-Column Bar

- **Height-capped scrollable pod**: Thinking traces, tool invocations, and subagent runs stream inside a bounded viewport (`clamp(220px, 38vh, 340px)`) equipped with a sticky header, a "latest step" jump pill, and `Ctrl/Cmd+F` auto-expand so long tool chains never overwhelm your sidebar
- **Stable streaming & smooth settle**: Streaming turns never jump or collapse mid-reply. When a turn completes normally, the pod folds smoothly into a compact single-line summary bar (toggleable from the bottom-left quick switch or `Settings → General`); stopped or errored turns settle with clear terminal highlights so context is never lost
- **Persistent 3-column status bar & live context %**: Embedded along the bottom of the floating composer, **`Tasks | Subagents | Edits`** stay visible at a glance while the composer header tracks live context-window occupancy

### Empty-Input Ghost Follow-ups & Silent Parallel Titles

- **Ghost follow-up suggestions**: After each completed reply, an in-process HTTP fast lane or zero-token `Tip:` extractor renders a dimmed next-step suggestion inside an empty composer. Press **`Tab`** or **`→`** to adopt it into the editor without auto-submitting, or just start typing to dismiss it
- **First-frame parallel silent titles**: On a new session's first `session_init` frame, QwenMate generates a concise same-language title in parallel over an in-process silent channel—updating the header and history list within seconds without creating extra transcript files

### Reasoning Effort, Independent Thinking Toggle & Message Queue

- **Six effort tiers + independent thinking switch**: Open the reasoning selector at the bottom-left of the composer (or run `/effort`) to choose **`Default`** (follows CLI config without forcing non-standard `reasoning` parameters onto custom gateways) or **`Low / Medium / High / XHigh / Max`**. An independent **Thinking toggle** disables reasoning via lowest-precedence system defaults without modifying your `~/.qwen/settings.json`
- **Non-interrupting message queue (`Ctrl+Q`)**: Sending while the agent is busy queues your message instead of aborting the active turn (`Ctrl+Q` is the explicit queue shortcut matching the CLI). Queued items run sequentially after the turn finishes, and you can pull individual messages—or all of them at once—back into the composer without losing drafts or image attachments
- **Managed memory toggle**: Available in the composer settings popover (off by default; when enabled, turns wait for the CLI's background memory consolidation step)

## Structuring Context & Slash Commands

### Inline References & Image Paste

| Input | Syntax / Gesture | Behavior |
| --- | --- | --- |
| **File or folder reference** | `@filename` or `@path` | Searches project files/directories and attaches them to the prompt context |
| **Agent invocation** | `#agent-name` | Invokes a custom agent (managed under `Settings → Library → Agents`) |
| **Prompt snippet** | `!keyword` | Inserts a reusable prompt template (managed under `Settings → Library → Prompts`) |
| **Screenshots & image files** | `Ctrl+V` / `Cmd+V` or drag-drop | Both clipboard screenshots and copied image files render asynchronously as thumbnails and pass via `@path` without freezing the UI or double-sending |
| **Prompt Enhancer** | Composer enhance button / `⌘/` | Rewrites brief notes into structured instructions over a no-record one-shot lane (customizable under `Settings → AI Features`) |

### Local & CLI-Aligned Slash Commands

- **`/model`**: Running bare `/model` opens a local **bottom-sheet picker for the global default model** and writes atomically to `~/.qwen/settings.json`; `/model <model-id>` switches only the current session; `/model --global <model-id>` sets the global default directly
- **`/effort`**: Switches reasoning effort level inline
- **`/mcp` / `/skills` / `/clear`**: Aligned with the Qwen Code CLI command table; commands unsupported in the active permission mode are rejected locally with an immediate hint instead of wasting a round-trip

## Sending Context from Across the IDE

Hand off live IDE state without manual copy-pasting:

- **Editor code selection**: Right-click `Send Selection to QwenMate` or press **`Ctrl+Alt+K`** (**`Cmd+Alt+K`** on macOS)
- **Quick fix inquiry**: Press **`Ctrl+Shift+Q`** (**`Cmd+Shift+Q`** on macOS) on diagnostics or code under the caret
- **Copy AI code reference**: Right-click `Copy AI Reference` in the editor to paste exact file paths and line ranges into chat
- **Project tree & editor tabs**: Right-click any file in the Project tool window or on an editor tab to send it to QwenMate
- **Reworked & Classic Terminals + Console**: Select stack traces or command output in either the Classic or Reworked terminal (2023.3 – 2026.3) or Run/Debug consoles and send via context menu
- **Run / Debug output monitor**: Automatically captures failed run/debug output for one-click diagnosis
- **Commit AI**: Click **`AI Generate Commit Message`** in the IDE's Git Commit toolbar—QwenMate inspects staged diffs and generates a commit message over a `--no-chat-recording` lane that never pollutes your chat history

## Five Permission Modes & Native Diff Review

Switch permission posture anytime from the bottom-left mode selector:

| Mode | File Edits / Writes | Shell Commands | Best For |
| --- | --- | --- | --- |
| **Plan** | Blocked (read-only) | Blocked | Architecture exploration, code audits, design planning |
| **Ask Permission (Default)** | Prompt every change | Prompt every command | Controlled daily coding with explicit confirmation |
| **Auto-Edit** | Auto-approved (full Diff review) | Prompt every command | Multi-file refactoring, test generation, doc updates |
| **Auto** | Classifier auto-approves safe ops | Classifier blocks risky ops | High-flow coding with automated safety guardrails |
| **YOLO** | Auto-approve all | Auto-approve all | Isolated sandboxes and trusted experiments (use with care) |

Every file change can be opened directly in the **native JetBrains Diff viewer** from either the process pod or the bottom `Edits` bar for side-by-side inspection, line navigation, and one-click rollback.

## Instant History, Parallel Tabs & Detached Windows

- **Zero-Node instant history**: Opening the History panel reads favorites and titles directly in pure Java without spawning Node subprocesses, supporting search, favorites, Markdown export, batch deletion, and fast 15-turn paged loading on large sessions
- **Multi-tab & detached floating windows**: Run parallel tasks across tabs, rename tabs inline, or detach a tab into a standalone floating window for dual-monitor workflows and reattach anytime
- **Conversation templates**: Save recurring kickoff prompts as templates to spin up standardized sessions in one click

## Keyboard Shortcuts

| Action | Windows / Linux | macOS |
| --- | --- | --- |
| Send selected editor code to QwenMate | `Ctrl+Alt+K` | `Cmd+Alt+K` |
| Quick fix with QwenMate | `Ctrl+Shift+Q` | `Cmd+Shift+Q` |
| Send message / Insert newline | `Enter` / `Shift+Enter` | `Enter` / `Shift+Enter` |
| Adopt empty-input ghost follow-up | `Tab` or `→` | `Tab` or `→` |
| Queue message while agent is running | `Ctrl+Q` | `Ctrl+Q` |
| Search in chat & expanded process pod | `Ctrl+F` | `Cmd+F` |
| Hide QwenMate tool window | `Shift+Esc` | `Shift+Esc` |

To customize any shortcut, open `Settings / Preferences → Keymap` and search for `QwenMate`.

## Next Steps

Explore every option in the 6-section Settings Center in [Settings Reference](./settings), or jump to [FAQ & Troubleshooting](./faq) if you hit an environment snag.
