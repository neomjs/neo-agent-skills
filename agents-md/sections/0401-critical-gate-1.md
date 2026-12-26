---
id: critical_gate_1
order: 401
listGroup: gates
listNumber: 1
repos: neo, neo-agent-brain, neo-agent-skills, neo-agent-institution, devindex
audiences: maintainer
---
**For `neomjs` only, an authorized non-author may merge an approved head.** Follow `.agents/skills/pull-request/references/pull-request-workflow.md` §6.1.2. Never bypass a denial.
    - **@tobiu alone:** all of `neomjs/neo-agent-skills`, `.agents/**`, any `AGENTS.md`, `CLAUDE.md` or `GEMINI.md`, Engine `learn/agentos/AGENTS_ATLAS.md`, release branches, settings, changes to merge permissions or code that performs merges. His stop always wins.
    - **Automation:** only the repo’s Dependabot workflow for its own Dependabot PRs on green required checks.
