---
name: ticket-create
description: "Use before drafting or filing a GitHub issue, bug report, or feature spec (via gh issue create or create_issue): sweeps open/closed duplicates, challenges wrong-layer prescriptions, and structures ACs."
---
# Ticket Create Skill

Before drafting, verify existing native capabilities, Decision Witness ROI, and consumers (§2). Sweep for duplicates and define verifiable acceptance criteria.

- **Standalone / plugin workspace (`gh` + `git`):** read `.agents/skills/ticket-create/references/ticket-create-workflow.md` (`Standalone` block + §1a, §2, §5), follow the repository's own issue conventions, and draft in chat before running `gh issue create` only when asked.
- **Agent OS maintainer (`neo-mjs-memory-core`):** read `.agents/skills/ticket-create/references/ticket-create-workflow.md` (verify parent Epic graduation for non-bug maintainer work in §0, A2A claim + `ask_knowledge_base`/`query_raw_memories` sweeps, Fat-Ticket + Contract-Ledger labels, targeted Playwright configs — never default `npx playwright test`), and file via `create_issue`.
