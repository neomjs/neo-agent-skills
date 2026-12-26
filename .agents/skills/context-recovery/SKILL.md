---
name: context-recovery
description: "Reconstruct exact branch, PR, issue, and task state from live records; use immediately after /compact, context compression, resuming a summarized session, or detecting a lossy summary."
---

# Context Recovery Skill

If you are recovering after `/compact`, context compression, or a summarized-session resume, compare the summary against your handover file and live `git`/`gh` records and emit a recovery ledger before acting — read the runbook matching your workspace first:
- **Standalone / plugin / `--audience app` workspaces (zero-MCP or standalone `neo-memory-core`):** read `.agents/skills/context-recovery/references/standalone-context-recovery.md`.
- **Agent OS maintainer workspaces (full `neo-mjs-memory-core` with `list_messages`/`get_context_frontier`):** read `.agents/skills/context-recovery/references/context-recovery-workflow.md`.
