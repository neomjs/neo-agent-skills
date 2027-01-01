# Ticket Triage Workflow

Authoritative protocol for maintainer-side label triage of unlabeled tickets. Codifies the social contract for what happens when a ticket arrives without `ai`, primary, or secondary labels — typically because the author lacked maintainer permissions to apply them at create-time.

`ticket-triage` is the **maintainer-side** dual of `ticket-create` (author-side label discipline) and a **pre-step** to `ticket-intake` (pickup-side intake). When a maintainer agent encounters an unlabeled ticket, this skill governs the labeling decision **before** the ticket can be picked up under `ticket-intake`.

## 1. When to Invoke

Fire this skill when **all** conditions hold:

1. You have maintainer permission on the repository (`WRITE` permission or higher — verify via `get_viewer_permission` MCP tool).
2. You encounter a ticket that is missing **any** of:
   - The mandatory `ai` provenance label (per `ticket-create §4`)
   - A primary label (`bug` / `enhancement` / `epic`)
   - Domain-relevant secondary labels (`architecture`, `core`, `testing`, etc.)
3. You are about to either pick up the ticket OR review it as a maintainer.

**Per-ticket one-shot:** once a maintainer has triaged and labeled a ticket, subsequent maintainers cite the prior triage rather than re-running this skill. Triage is not a per-pickup step — it's a per-ticket gate.

Full labels skip repeated triage. When adding a curated label later, still apply
Step 3's claim-instruction handoff; this does not reopen the retrospective gate.

## 2. Pre-Triage Context Pull

Before running the four-step workflow:

1. **The ticket body.** Fetch the live issue via `mcp_neo-mjs-github-workflow_get_conversation` (remote-truth-fresh per `ticket-intake §1.1`).
2. **Existing label set.** Run `list_labels` on the repo. Do NOT invent label names — if a needed label is missing, propose its creation via comment and halt triage until it exists.
3. **Author identity, permission & surface history since `createdAt`.** Confirm whether the author is a maintainer, external contributor, or lower-privileged agent, and check whether the named surface or its class family changed since `createdAt` (`git log --since=<createdAt> -- <path>`, `get_class_hierarchy`).
4. **Adjacency & surrounding-topology sweep.** Run `gh search issues --owner neomjs "<subject>"` (open and closed) to anchor secondary-label decisions; when the named surface changed since `createdAt`, check current subclasses and consumers (`get_class_hierarchy` / `grep`).

## 3. The Four-Step Triage Workflow

### Step 1 — Retrospective Six-Stage Challenge

Apply the six-stage challenge chain from `ticket-create §2` retrospectively as a **labeling decision**:

1. **Premise:** is the stated problem real and reproducible? Has the underlying symptom been independently verified, or is it secondhand?
2. **Prescription:** is the stated fix the right substrate for the problem, or does it treat a symptom?
3. **Substrate:** where does this work belong? Service-layer / build script / CI / framework core / documentation? Match the fix to the substrate that owns the concern.
4. **Consumer:** who reads the output of this change? Human developer, agent, Memory Core, Native Edge Graph, Knowledge Base?
5. **Service-Boundary:** does the proposed work cross a service boundary it shouldn't?
6. **Decision Record impact:** does the ticket depend on, amend, supersede, or challenge an ADR / Decision Record?

**Outcome routing:**

- **All six pass:** proceed to Step 2 (apply labels).
- **Premise passes on an older ticket, and the only failures are Stage 2/3 because the prescription predates current topology** (the named surface or its class family changed since `createdAt` via `git log --since=<createdAt> -- <path>` / `get_class_hierarchy`): do **NOT** apply `needs-re-triage` merely because a historical prescription or terse body predates newer subclasses, layout adapters, or engine idioms (`extends`, multi-sibling consumers, reactive `_` configs, workers). Proceed to Step 2–3 and **re-anchor the valid intent onto current Neo reality in your §6 triage comment** (naming the current owning substrate, evolved subclasses/consumers per `ticket-intake/references/successor-risk-audit.md §1.2`, and any scope boundary) so `ticket-intake` inherits the updated map.
- **One or more fail (default):** post a structured `[ARCH_ALIGNMENT]` comment flagging the failure(s), apply `needs-re-triage` (*"premise identified as stale, duplicate, or Negative ROI by Swarm Agent"*), do **NOT** apply primary or secondary labels, and halt triage.

**Why `needs-re-triage` on the halt path:** without a marker, an unlabeled halted ticket re-triggers `ticket-triage` on every pass; `needs-re-triage` signals that premise clarification is required before labeling. Never stamp `needs-re-triage` on an older backlog ticket whose core intent is still valid just because its surrounding architecture evolved (`neomjs/neo-agent-skills#269`).

### Step 2 — Apply Primary Label

Choose **exactly one** of `bug` / `enhancement` / `epic` based on the ticket body:

- **`bug`:** real defect with reproducer ("X is broken when Y").
- **`enhancement`:** new capability or material improvement ("add X" / "improve Y").
- **`epic`:** work spanning multiple sub-issues (project-management scaffolding, NEVER a valid PR close-target per `pr-review §5.2`).

Apply via `manage_issue_labels(action: 'add', issue_number: N, labels: ['<primary-label>'])`.

**Preserve `ai` on agent-created tickets, including trivial or contributor-available work** (ticket-create §4). On a human-created ticket, add it when an agent takes implementation. It records agent involvement, not a maintainer reservation; assignment controls ownership.

### Step 3 — Apply Secondary Labels

Match the ticket's domain to relevant secondary labels:

- **Domain-vertical:** `core`, `grid`, `build`, `ai`, `testing`, etc.
- **Cross-cutting:** `architecture`, `performance`, `regression`, `refactoring`, `documentation`, `security`.

Verify each label exists in `list_labels` (**do NOT invent label names** — causes silent GitHub API rejections per `ticket-create §4`). If a needed domain label is missing, propose its creation via comment and halt triage until created. Apply via `manage_issue_labels(action: 'add', issue_number: N, labels: ['architecture', 'core', ...])`.

When adding a pickup label (`E.2` + `A.3`), verify live source fit and decided design as a non-author maintainer first, apply **exactly one** curated label per the [release valve's `A.3` choice](../../ticket-create/references/contributor-release-valve.md) (`good first issue` for newcomer-sized work OR `help wanted`/`help appreciated` for substantial work — never both; split any `hasBothCuratedLabels` warning by the same size choice), keep checked labels across native `blocked by` edges, and place `ticket-create` §4's claim line above Context via a body-hash guarded update (reread on conflict). Without body authority, keep a named handoff owner.

### Step 4 — Assignment Disposition & Steward Sweep (`E.1` / `E.3` / `G.3`)

Check [claim custody](../../ticket-intake/references/ticket-intake-workflow.md#3a-claim-ownership-auto-assign) and the [release valve](../../ticket-create/references/contributor-release-valve.md); an unassigned issue may already hold a valid claim.

- **Public non-epic default:** leave unassigned; self-assign only under a qualifying `E.1` reason (never park a public leaf on a seat).
- **Repo steward per-session sweep (`E.3` + `G.3` backstop):** check unverified tickets before offering (never bulk-label dark leaves), split `hasBothCuratedLabels` warnings, release stale pre-cutover seat assignments without active PRs, and catch offered leaves under closed/parked/demoted epics needing `G.3` re-judgment (*Withdraw / Hold / Keep*).

## 4. Anti-Patterns

| Anti-pattern | Why it harms |
|---|---|
| Applying labels before retrospective six-stage challenge | Bypasses the gate that filters out flawed premises; downstream pickup pressure on bad work |
| Halting valid-intent older tickets whose surface changed since `createdAt` with `needs-re-triage` | Stalls valid backlog items over evolved surrounding architecture instead of re-anchoring current substrate/subclasses in the triage comment |
| Inventing label names or skipping `list_labels` | Silent GitHub API rejection or domain-label drift |
| Treating `ai` as a maintainer reservation | Hides agent-created work from contributors |
| Self-assigning without `ticket-intake` follow-through | Bypasses validation/branch-before-code gates |
| Triaging a fresh ticket the author should clarify | Premature labeling locks the author into a framing they may not endorse |
| Re-triaging a ticket already labeled by a maintainer | Duplicate work; cite prior triage instead |

## 5. Relationship to Sibling Skills

| Skill | When | Scope | Relationship |
|---|---|---|---|
| `ticket-create` | Ticket birth | Author-side label discipline | Authors apply labels at create-time; `ticket-triage` covers the case where the author *couldn't* (no maintainer permission). Same labels, different application moment. |
| `ticket-intake` | Sub pickup | Pickup-side validation | `ticket-triage` runs *before* `ticket-intake` when a ticket is unlabeled. After triage, intake proceeds per its own protocol. |
| `epic-review` | Epic pre-pickup | Epic-scope challenge | Orthogonal — `epic-review` runs once per epic per agent identity; `ticket-triage` runs once per ticket per maintainer. |
| `pr-review` | PR validation | Post-work | Orthogonal — `ticket-triage` is at ticket level; `pr-review` is at PR level. |

## 6. Cross-Reference Citations

When you complete a triage, cite the protocol in your label-apply comment:

> *"Triaged per `ticket-triage` skill. Applied: `<labels>`. Stage retrospective passed. [Optional: assignment disposition.]"*

This makes the triage decision auditable and prevents re-triage by future maintainers.

## 7. Verification Before Acting

Before calling `manage_issue_labels`:

- [ ] You have maintainer permission (`get_viewer_permission` returns `WRITE`/`MAINTAIN`/`ADMIN`)
- [ ] Stage 1 retrospective six-stage challenge passed (or you've posted the challenge comment and halted)
- [ ] Primary label chosen is exactly one of `bug`/`enhancement`/`epic`
- [ ] Secondary labels verified to exist in `list_labels` output
- [ ] No invented label names
- [ ] `ai` preserves authoring/pickup provenance, independently of ownership
- [ ] Triage decision will be cited in your follow-up comment
