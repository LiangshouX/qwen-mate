---
layout: home

hero:
  name: QwenMate
  text: Visual Workspace for Qwen Code in JetBrains IDEs
  tagline: Precision Studio Themes · 4-State Bounded Pod · Zero-Node Instant History · Native IDE Diff · Shared ~/.qwen State (v1.2.0)
  image:
    src: /logo.svg
    alt: QwenMate
  actions:
    - theme: brand
      text: Getting Started
      link: /en/guide/getting-started
    - theme: alt
      text: Installation
      link: /en/guide/installation
    - theme: alt
      text: Settings Reference
      link: /en/guide/settings

features:
  - title: 4-State Bounded Pod & Ghost Follow-ups
    details: Thinking, tool calls, and subagents stream inside a height-capped viewport without mid-turn layout jumps and fold into a 1-line summary on completion. Press Tab to adopt empty-input ghost suggestions while parallel silent titles update on first frame.
  - title: 6 Effort Tiers & Message Queue
    details: Pick Default (respects CLI config without injecting non-standard fields) or Low through Max, paired with an independent thinking toggle. Queue follow-ups with Ctrl+Q while the agent works and pull items back anytime.
  - title: Deep IDE Context & Native Diff
    details: Send editor selections (Ctrl+Alt+K), quick fixes (Ctrl+Shift+Q), Reworked & Classic terminal selections (2023.3–2026.3), and Run/Debug failures. Five permission modes pair with native JetBrains Diff review and rollback.
  - title: 6-Section Settings & Lossless JSONC
    details: Unified General, Models & Runtime, AI Features, MCP, Library (Agents | Skills & Commands | Prompts), and Usage tabs. Provider and MCP edits write back atomically to ~/.qwen/settings.json with comments and BOM preserved.
  - title: Zero-Node History & 366-Day Analytics
    details: Pure-Java local metadata merging opens session history instantaneously without spawning Node subprocesses, paging large chats to the latest 15 turns and aggregating 366 days of local transcripts across 3 dimensions.
  - title: OSR Zero-Ghosting & Intranet Ready
    details: Offline Base64 Geist variable fonts, dual-slot WCAG 2.1 palettes, zero backdrop-blur overlays with OSR portal repaint guards, air-gapped offline SDK bundles, antivirus-lock backoff, and zero telemetry.
---

<div class="qm-home-showcase">

## Four-Step Local SDK Workflow

<p class="qm-lead">QwenMate never proxies your traffic or forks a proprietary agent runtime. Every prompt, file edit, shell command, and MCP tool call runs locally through the official <code>@qwen-code/sdk</code> (bundling the Qwen Code CLI) straight to your configured model endpoint.</p>

<div class="qm-diagram-frame">

![QwenMate 4-step local SDK workflow](/media/flow.en.svg)

</div>

## Three-Tier Architecture & Local Data Boundary

<p class="qm-lead">Configuration (<code>~/.qwen/settings.json</code>) and transcripts (<code>~/.qwen/projects/</code>) stay bidirectionally synced with the terminal CLI. API keys are write-only via local stdin, and helper lanes like Commit AI and Prompt Enhancer enforce <code>--no-chat-recording</code> globally.</p>

<div class="qm-diagram-frame">

![QwenMate architecture and local data boundary](/media/architecture.en.svg)

</div>

</div>
