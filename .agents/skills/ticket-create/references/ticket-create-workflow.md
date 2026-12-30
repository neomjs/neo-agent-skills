# Ticket Create Workflow

Apply before drafting or filing. Preserve the evidence the next maintainer needs to decide whether to build.

> **Standalone / plugin workspace (no Agent OS MCPs):** run §1a sweeps via `gh issue list --state open --limit 20`, `gh issue/pr list --state all --search "<nouns>"`, `git grep`, and `git log -S "<symbol>" -n 20` (committed history/public threads only, not RAG or A2A). Apply §2's chain and §5's structure, but **labels and format follow the host repo** (`gh label list`, `.github/ISSUE_TEMPLATE/`): §0's parent-Epic gate, §4 defaults (`ai`, curated pickup labels + claim line), and §5 `neomjs`-only fields (sweep attestation, `Retrieval Hint`, `Origin Session ID`) apply **only in `neomjs` repos**. Draft in chat; run `gh issue create` **only** on explicit user request (skip `ai:structure-map` and `create_issue`).

## §0 — Understand intent, parent Epic authority, and outside-reporter boundary

Does the work fit the architecture and active roadmap outcome? For Brain and Skills, use the Engine roadmap’s line table. Recover intent from the owner, consumers, JSDoc and prior decisions (`memory-mining` / `ask_knowledge_base`). Missing intent can be a documentation gap.

**Literal parent-Epic gate (maintainer filings, forward-only from `2026-12-30`):** **No new maintainer tickets without an open Epic graduated from an IS (`epic-create §3`), except verified bugs.** A verified bug requires a **demonstrated failure of an existing shipped contract** — small size, deadlines, or documentation labels alone do not qualify (operator-authorized urgent release blockers carry explicit attribution; existing open unparented enhancements are homed incrementally, never mass-closed). **Verify the parent twice:** confirm an open graduated Epic owns this outcome *before* `create_issue`, then verify the native `update_issue_relationship` parent edge *after* `create_issue` and *before* releasing the ticket for pickup/claims.

**Outside contributors (`#97`):** outside reporters remain welcome to report bugs or propose features without knowing internal architecture. Maintainers own triage, core-fit/native-attempt proof, and IS routing, and never blame a contributor when a maintainer-offered ticket's premise is later retired.

A ticket that calls an existing behavior wrong carries its `Design authority:` line before The Fix exists — the rule: [`design-authority.md`](design-authority.md).

## 1. Pre-Authoring Adjacency Sweeps (Gate 0)

Execute all applicable sweeps immediately before `create_issue` (lane-start reads go stale; `§mailbox_check_protocol` coordinates but is not the duplicate gate):

### 1a. The Content Sweep (Duplicate Detection)

**(i) GitHub live freshness + noun sweep (mandatory) — catches already-FILED duplicates, older open owners and closed rulings:** read at least the latest 20 open GitHub issues (number, title, author, labels, URL), then query open and closed state on the problem's nouns:

```bash
gh issue list --state open --limit 20 --json number,title,author,labels,url
gh issue list --state open --search "<problem nouns>" --limit 15
gh issue list --state closed --search "<problem nouns>" --limit 15
```

Read `Out of Scope` and `Avoided Traps` on same-surface closed hits; titles omit adjacent rulings, and closed hits establish decisions, not premise validity (`neomjs/neo#18308`/`#18537` compatibility, `#18399` exclusion, `#16391`/PR #16403 shipped `hasLandedInPlace`). An MCP call may stand in for the open page only when live and created-descending (`list_issues`, `sort: 'created'`): updated-descending buries untouched fresh filings (`#15603`). All three runs are required even when KB and local searches return no hits.

If live GitHub state cannot be fetched, retry through the approved path; if still unreachable, stop before `create_issue` and report the blocker rather than filing from stale evidence.

Attest in the body: `Live latest-open + closed sweep: latest 20 open; open/closed search (<nouns>, scope/exclusions read) at <timestamp>; no equivalent/prior exclusion` (or link existing owner).

**Neo admission:** attest fresh separate issue/PR totals (drafts included; no mixed REST totals). Issues <25 green, 25–50 orange. Stop discretionary tickets if projected issues >50 or PRs >25; hold new PR locally if projected PRs >25 or seat already owns 3 unapproved PRs (changed-head stale approvals count). Recent full Engine run median to green >30min (record sample/window): hold pushes no merge needs. Unknown/stale: hold admission. Drain reviews/CI; use §4’s capture/promotion route. Continue outside reports, existing corrections and named urgent repairs (reason/owner). Recheck each write.

**(ii) A2A in-flight claim sweep (mandatory) — catches IN-FLIGHT duplicates not yet on GitHub:** scan recent claims across all read-states immediately before `create_issue`:

```js
list_messages({ status: 'all', projection: 'compact', limit: 30 })  // ALL read-states
```

Filter by recency (~30–60 min) and overlapping `[lane-claim]`/`[lane-intent]` subject (never `status: 'unread'`, which hides read active claims; `taggedConcepts: ['lane-claim']` is optional). **Earliest claim/file timestamp wins** (an earlier unfiled claim outranks a later filed ticket): later party stands down or closes its duplicate and ports unique substance onto the earlier survivor; contested-lane resolutions MUST set `wakeSuppressed: false` (#15987).

**(iii) Memory Core rationale sweep + (iv) own-assignment sweep (both mandatory):** run one `query_raw_memories` keyed on the **problem's** nouns (observed symptom, never proposed mechanism) and `gh issue list --state open --assignee @me` reading bodies of same-surface hits; attest both beside `(i)`.

**(v) Epic-layer sweep (epic-labeled filings only, mandatory):** read every open `label:epic` issue's `Terminal predicate:` line, run `gh issue list --label epic --state closed --search "<outcome nouns>"` to read same-outcome closed predicates/openings, body-read ranked outcome overlaps, and attest beside `(i)`.

<!-- trigger: filing a ticket, filing an EPIC, or a defect found while measuring something else -> read ./decision-substrate-sweeps.md (query shape, the epic sweep, attestation lines, same-turn porting, the #17997 / #12856 anchors) -->
<!-- trigger: load-bearing population count or absence claim justifying premise, scope, or acceptance -> read ../../pr-review/references/reviewer-instrument-audit.md (role-triggered publish-safe instrument receipt; routine receipts and CI totals exempt) -->

Also run `ask_knowledge_base(query='...', type='ticket')` and `query_documents` / `gh search issues --owner neomjs "<keyword>"`. If an equivalent ticket or prior decision exists, do NOT duplicate — comment on or extend the existing owner (same-turn on a parent).

### 1b. The Meta-Skill Sweep (Progressive Disclosure)
If the proposed ticket involves modifying any agent skill (i.e., any file within `.agents/skills/`), you MUST explicitly consult `.agents/skills/create-skill/SKILL.md` before finalizing the ticket body.
**Pre-flight check:** *Have I verified this proposal adheres to the Progressive Disclosure routing pattern and does not bloat the top-level SKILL.md router?*

**Content artifacts:** a ticket whose deliverable is release notes (`.github/RELEASE_NOTES/**`) or a blog, outbound or pitch text (`learn/blog/**`, social posts, `funding/**`) reads `.agents/skills/release-notes/SKILL.md` or `.agents/skills/blog-post/SKILL.md` before drafting. The body names that skill on its first screen, and its first ACs state the impact the artifact must have (release-notes §5's questions; blog-post §1's reader, want and action), so every later seat meets the skill in the ticket itself.

### 1c. Agent OS Structure Map Gate (Architecture-Creation Mandatory)

Before creating any Epic, architecture/substrate ticket, or ticket touching `ai/`, Agent OS, MCP, Memory Core, orchestration, `.agents/skills`, or placement, run `npm run ai:structure-map -- --root <owning folder> --files --loc` (whole tree only for a new top-level folder); cite the owning folder/sibling precedent or record N/A. Brain-hosted; never `--silent` (empty exit-1 ≠ pass).

### 1d. The Ungraduated-Discussion Cross-Check (High-Blast-Radius Mandatory)

New/successor Neo epics follow `epic-create` §3; other tickets citing a Discussion below §6.2 quorum and matching `ideation-sandbox-workflow.md §5.2` are **BLOCKED** until quorum (file `#N` at quorum, then record `[GRADUATED_TO_TICKET: #N]`, then start work / open PR).

Non-epic pre-quorum reservations carry `[PROVISIONAL_UNGRADUATED: D#N]`, link the Discussion, omit final ACs, are never assigned/claimed/started, and MUST state: (1) attributed cite-able substantive rationale (identity alone is insufficient); (2) inline divergence matrix (recommendation + 2 alternatives with falsifiers); (3) sections to refresh post-graduation. Promote and strip the provisional marker at quorum before opening any PR. Details & anchors (`#11078`–`#11084`, `D#11091`): [`../../ideation-sandbox/audits/double-diamond-divergence-guard.md`](../../ideation-sandbox/audits/double-diamond-divergence-guard.md).

### 1e. The Zero-Ceremony Defect Channel (capture exemption)

Defect CAPTURE is permanently exempt from §1a and §2. On broken or wrong substrate (production or local), post one A2A line to `AGENT:*`:

```
defect-note: <surface> <broke | is wrong> <observed symptom>
```

- **Capture ≠ admission:** folds by surface/symptom (`defectObservationFold.mjs`; inspect via `node ai/scripts/diagnostics/defectObservations.mjs`). **Promotion runs this full workflow** (only on production-down, second independent occurrence, operator escalation, or triage).
- **Close/update notes:** `defect-note: [recovered] <verbatim>`, `defect-note: [promoted #N] <verbatim>` (any seat), or `defect-note: [dismissed] <verbatim>` (operator only).
- **Anti-pattern:** a workaround or scope boundary without a filed `defect-note` (D#17136).

## 2. Six-Stage Challenge Chain & Decision Witness

Apply PR-review importance weights at creation time (30% premise / right work; 30% owning substrate; 30% deliverable correctness; 10% AC/evidence sanity). Every stage must pass before drafting:

1. **Premise & Decision Witness (Signed ROI)** — is the problem real, reproducible, and independently verified? Against the approved core and actual consuming workflow, explicitly choose: **(a) no change**, **(b) smallest native owner-local change**, or **(c) generalized mechanism**. Name the concrete outcome, governing primitive/owner, and maintenance/runtime/hot-path cost (for a bug report, validate the prescription/priority without burdening outside reporters). **The decision can be negative:** drop or reshape any negative-ROI ticket before release.
2. **Prescription, Unconditional Core Fluency, Caller Sweep & Pre-Filing Native Attempt** — **core fluency is a condition of being a maintainer, not a reading receipt.** Applies to **ALL** Neo Engine, example, and Learn tickets (feature subs, enhancements, AND bug prescriptions — **regardless of directory or whether the class inherits `core.Base`**, since core contracts like `Config` operate both ways):
   1. **Try the native approach before drafting:** check the Engine’s [Structural Inventory](https://github.com/neomjs/neo/blob/dev/learn/benefits/ArchitectureOverview.md#structural-inventory), query the KB (standalone: search `src/`, `examples/`, `learn/`), and run the smallest native attempt/control against `dev` **before filing** (re-verify before offering).
   2. **Trace core, hierarchy, and callers both ways:** study core foundations, coding guidelines, owning hierarchy, and real consumers — tracing the public API/config through its owner and a shipped consumer, including inheritance, composition, or global CSS — and **`git grep` every caller/writer of any shared config, setter, or hook you plan to change** before prescribing a base-class change.
   3. **Exercise distinguishing behavior and a working case to preserve:** explain what already works natively, what working case stays intact, and where today's Engine falls short. If you cannot, study and exercise it rather than filing or reviewing (docs/test-only tickets give a short grounded explanation, still subject to judgment).
   4. **Keep scope and templates honest:** leave unverified prescriptions open. Audit any template sibling against core idioms and write `Precedent: <path> — take <layout/API>; do not copy <deviations>`. When a narrow bug or contributor ticket touches an unidiomatic host, keep the bug narrow and open a separate refactoring issue (`defect-note` captures only).
3. **Substrate** — service layer, build script, CI workflow, core, or docs? When introducing or relocating a `.mjs` file, validate placement via `.agents/skills/structural-pre-flight/` first (Stage 0/1 fast-path or full Pre-Flight; anchors: PR `#11008`, `ai/daemons/wake/daemon.mjs`).
4. **Consumer & Owner-Local Incubation** — match the form (guide, metadata, tool, or code) to its real consumer. Incubate new capability at the owning consumer layer first; promote to a shared primitive only when an owner-local version cannot preserve identity/lifecycle/performance under an **ordinary workload** (swapping any bespoke demo for an existing workload must keep the same premise verdict). For reusable Engine work, show the import or declarative config another app will use with its own data or actions, putting shared behavior behind that public entry and domain wiring in the demo. When existing composition works, teach it in a guide or example if a reader gap remains; drop the ticket if already covered.
5. **Service-Boundary** — avoid crossing service boundaries or placing config in a non-owning service.
6. **Decision Record impact** — for architecture/substrate tickets, declare `none`, `aligned-with`, `depends-on`, `amends`, `supersedes`, or `challenges` an ADR; run [`../../ticket-intake/references/adr-successor-risk-audit.md`](../../ticket-intake/references/adr-successor-risk-audit.md) before challenging or superseding an accepted ADR.

Reshape or drop any ticket that fails a stage.

## 3. Title Hygiene

**Titles describe the subject, never `[enhancement]` / `[bug]` / `[epic]` prefixes** (category belongs in labels) and stay under ~70 characters (`Add config for X`, `Y fails when Z`, `Modernize W`).

## 4. Label Rules

**Default for non-critical, well-bounded standalone/leaf work: `good first issue` + the repo's verified contributor-help label (e.g., `help wanted` in Engine) + `ai`.**
Meaningful maintainer-grade work with public context/checks (§5/§12), never filler; **never apply any pickup label (`good first issue`, `help wanted`, `help appreciated`) to tickets changing core/shared-owner contracts** or to urgent, unresolved, private, or owned work — state why. **Pre-offer second-eye gate:** before applying pickup labels to offer a maintainer-authored ticket, one **non-author maintainer** independently checks core/native fit and caller impact and writes whether the fix is right and in the right place on the ticket ([`self-authored-carve.md`](../../ticket-intake/references/self-authored-carve.md) — a second login proves nothing; the written judgment does).

Before self-claim/promotion, check the [release valve](contributor-release-valve.md) (~10 free Engine, ~5 elsewhere).

With any pickup label, place this above Context on the first screen:
“Please comment `/claim` before starting; check current assignees and linked PRs.” Apply `ticket-intake` §3a.

- **`ai` — required on agent-created tickets** (provenance, not difficulty or ownership).
- **Primary — exactly one:** `epic`, `enhancement`, or `bug`. Standalone/leaf issues must be one-PR-resolvable (one `Resolves #N`); non-bug maintainer tickets require an open graduated parent Epic (§0); Epics → `epic-create`.
- **Secondary — as applicable:** `architecture`, `performance`, `regression`, `refactoring`, `documentation`, `testing`, plus domain labels (`core`, `grid`, `build`, etc.).
- Verify every label exists via `list_labels` (or `gh label list` standalone) before filing; never invent names.

## 5. Fat Ticket Body Structure

Skeleton tickets are forbidden — so are world atlases: sections complete, each fact once, derivations linked (#16528). Every ticket body MUST contain:

- **Context** — why this exists and its evidence (incident tickets name the observed operation, mark unknowns, separate observation from inference; quotations are leads, not causes).
- **The Problem** — background, Memory Core findings, and reproducer if applicable.
- **The Architectural Reality** — owning layer, core/lifecycle/reactivity mechanisms governing the target and its subclasses, what existing consumers/primitives already do, the Decision Witness / pre-claim native attempt & observed gap (§2).
- **The Fix** — concrete prescription: files, symbols, architectural primitives touched.
- **Contract Ledger Matrix** *(when applicable)* — for any added/changed/deprecated public or consumed surface (methods, configs, MCP tools), include the Contract Ledger table (Target Surface, Source of Authority, Proposed Behavior, Fallback, Docs, Evidence) satisfying Surface-Anchor V-B-A per the [Contract Ledger protocol](https://github.com/neomjs/neo-agent-brain/blob/dev/learn/agentos/process/contract-ledger.md).
- **Decision Record impact** *(architecture/substrate tickets)* — §2 step-6 declaration (`none` … `challenges <org>/<repo>#adr:<slug>`).
- **Decision Record** *(Discussion-origin tickets)* — preserve the source Discussion's ADR classification when present: `Not needed`, `Optional: <ADR/ticket/discussion anchor>`, or `Required: <org>/<repo>#adr:<slug> / PR #N / ticket #N`.
- **Discussion Criteria Mapping & Leaf Slice** *(when graduating from a Discussion)* — carry the leaf's exact `binding-inventory` slice, Contract Ledger rows, and `[RESOLVED_TO_AC]` criteria per [`../../epic-resolution/audits/source-discussion-reconciliation-audit.md`](../../epic-resolution/audits/source-discussion-reconciliation-audit.md) so implementation and review never reopen the Discussion.
- **Acceptance Criteria** — independently verifiable checklist (post-merge-only items flagged). Code-bearing tickets name the idioms they must meet (core-idiom audit; passing `check-coding-guidelines` is the floor, not the AC). **Epic exception:** `epic` ACs live in linked SUB tickets (`epic-create`).
- **Out of Scope** — what this ticket deliberately does NOT do.
- **Avoided Traps** / **Gold Standards Rejected** *(when applicable)* — rejected alternatives with rationale (especially generic patterns incompatible with the target architecture).
- **Related** — sibling tickets, superseded tickets, dependencies, PRs.
- **Origin Session ID** — `Origin Session ID: <uuid>` near the end of the body.
- **Handoff Retrieval Hints** — `Retrieval Hint: "..."` query patterns or commit-range anchors (REQUIRED for architecturally substantive or multi-session tickets).

### 5.1 Reference Hygiene: Backtick-Escape for Descriptive `#N`

Read the [reference-hygiene guide](https://github.com/neomjs/neo-agent-brain/blob/dev/learn/agentos/process/reference-hygiene.md): structural issue references stay bare; descriptive prose references use backticks.

## 6. Linkage

Link Epic ↔ sub-issue and blocking edges natively via `update_issue_relationship` (never inline `- [ ] #N` checkboxes — see §10).

## 7. Pre-Execution Gates

Ensure the body carries enough context for downstream commits to satisfy `AGENTS.md §pre_commit_gates` (Gate 2 JSDoc / `@summary`) without a second pass.

## 8. Anti-Patterns (Non-Exhaustive)

| Anti-pattern | Why it harms |
|---|---|
| Skeleton body (1-2 sentences) | Breaks A2A — next agent has no context to act on |
| Missing Origin Session ID | Breaks A2A Contextual Bridge; no provenance trail |
| Skipping duplicate sweep | Pollutes Knowledge Base; splits swarm attention |
| Quotation as root cause | Text search tests attribution, not the event |
| Over-fragmentation | One-PR work split into micro-tickets; bundle by default — a split replaces scope, not adds |
| Orphan maintainer feature / unverified core ticket | Ships negative-ROI sprawl outside graduated Epics or puts shared-core risk onto contributors |

## 9. When to Escalate to Discussion Instead

Route architectural brainstorming or exploratory questions to a GitHub Discussion (`ideation-sandbox`), not an Issue.

## 10. After Creation (Chained MCP Tool Usage)

The `create_issue` tool returns the new issue number; decide ownership **at** that call:

- **Ownership at creation:** self-assign, name `handoff: @handle`, or state `unowned-rationale:` (for eligible non-core work awaiting the §4 non-author pre-offer check, state `unowned-rationale: Pending non-author pre-offer check before contributor pickup labels.`; switch to `unowned-rationale: Ready for a contributor; maintainers provide planning and review.` only once that written judgment lands). **Self-assign via guarded `manage_issue_assignees` before any tracked edit** (AGENTS.md critical gate 7).
- **`manage_issue_labels(action: 'add', ...)`** — only if labels were incomplete at creation.
- **`update_issue_relationship(parent_id: N, child_id: M, type: 'SUB_ISSUE')`** — required for every non-bug maintainer child under its graduated Epic; **verify the native edge exists before exposing/releasing the ticket for claims** (§0). Count parent subs first (`gh api repos/<r>/issues/N/sub_issues --paginate --jq length`); past ~25, file or link to a successor epic (`epic-create` Procedure 1).
- **Ticket body edits:** `update_issue_body` (or `gh issue edit N --body-file <path>`); GitHub remains canonical.
- **Replacement work:** run [same-turn reconciliation](decision-substrate-sweeps.md#same-turn-reconciliation) on predecessors found by §1a; preserve surviving outcomes before retiring old prescriptions.
- **Immediate pickup:** run `ticket-intake` next.

## 11. Authorship Respect

**Update your own authored artifacts in place; never override another author's.**
- **Your own:** correct the BODY (incl. ACs) — comments do not supersede body ACs.
- **Someone else's:** propose via comment; never mutate their body or ACs (prevents attribution collapse and graph drift).
- **Reviewer-RA restatements:** read `../../pull-request/references/foreign-ticket-restatement.md` (comment-proposal default; claimer-authored in-body ledgers stay claimer-updatable).

## 12. Substrate Awareness ("Assume No Private Memory")

Publish all needed reasoning; Memory Core IDs are provenance, not required private lookups.
- **Fair-game citations:** committed repo paths (`learn/...`, `.agents/skills/...`), GitHub resources (`#N`, PR URLs, commit SHAs), Memory Core session IDs (`Origin Session ID: <uuid>`).
- **FORBIDDEN load-bearing citations:** harness-private filenames (`feedback_*.md`, private stores), local filesystem paths outside the repo, machine-specific identifiers.
