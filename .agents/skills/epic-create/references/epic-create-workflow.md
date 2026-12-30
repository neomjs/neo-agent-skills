# Epic Creation Workflow

Authoritative protocol for authoring an **Epic** body — the creation-side dual of `ticket-create`, and the entry partner of `epic-review` (pre-work review) + `epic-resolution` (closeout). An Epic is a parent issue (label `epic`) that coordinates multiple sub-tickets toward one shared outcome.

## The Core Rule: an Epic body describes the PROBLEM, not the plan

An Epic body is **problem-scope + intended-solution** — the durable "why + what-shape." It is NOT a container for the sub-decomposition or the acceptance criteria.

- **ACs live in the SUB tickets, never the Epic body.** Each sub owns its own acceptance criteria + Contract Ledger (per `ticket-create`).
- **Subs are LINKED, not listed.** Attach each sub to the Epic via `update_issue_relationship` (parent-child). The live sub-set is the linked relationship graph, queried on demand — NOT prose in the body.
- **The Epic body MUST NOT hardcode a sub-list or sub-content.** A body that enumerates "Sub 1 / Sub 2 / …" or bakes their ACs goes stale the moment a sub is added, split, renamed, or dropped → the body contradicts the relationship graph → **FAIL**. Subs are added incrementally at any time; the body must stay valid across that churn.

**Empirical anti-pattern (why this skill exists):** epics #12440 + #12442 baked full AC lists + a sub-decomposition into the body, then created the subs separately — the body now duplicates (and will out-stale) the linked subs. `epic-review`/`epic-resolution` (the entry/exit duals) existed, but no creation-side discipline did.

## What an Epic body SHOULD contain

Epic creation uses the same importance order as ticket and PR review: the problem/premise and intended placement dominate the verdict. Sub AC detail belongs in leaf tickets; an Epic with exhaustive sub mechanics but a weak premise or wrong owning substrate is not ready.

0. **`Terminal predicate:` — one line, the body's first line, mandatory.** The state of the world this Epic declares finished, in the outcome's own vocabulary: *what sentence does closing this Epic let us write?* This is not a summary of the problem — it is the condition that ends it. It exists to be **addressable**: `ticket-create` §1a arm `(v)` compares predicates, and with this field a filer compares N one-line fields instead of reading N full bodies. A gate priced at the second number is a gate that gets skipped, and a skipped gate still gets its attestation line written.
1. **Problem scope & signed ROI** — the friction / antipattern-cluster / goal with empirical anchors, why multi-sub coordination is needed over a single ticket, Neo core/architecture fit (for Engine Epics — every Engine class builds on the core), and a signed qualitative value/ROI decision affirming user/consumer outcome vs current baseline, genuine need, expected total cost (architecture, hot path, maintenance, contributor/review time, displaced Mountain), and an explicit **`Build nothing new`** row (*When right: today's code already does it | Evidence / falsifier: a script or spec, and where it falls short*). **The decision can be negative:** even with a graduated IS link, do not file a negative-ROI Epic.
2. **Intended solution shape** — the architectural direction (the "what-shape"), NOT the per-sub task breakdown. Exact binding trees, schemas, API/wire inventories (`<!-- binding-inventory: <id> -->`), ownership maps, exclusions, and cross-repository sequencing selected by a source Discussion belong here (and/or in owning leaves) as **intended-solution architecture** — they are NOT the forbidden sub-ticket registry.
3. **Source IS + §6.6 Signal Ledger & Source-Discussion Reconciliation** — the graduation consensus record and typed (`enumerable` | `judged`) criteria reconciliation per `ideation-sandbox-workflow.md §6` and [`../../epic-resolution/audits/source-discussion-reconciliation-audit.md`](../../epic-resolution/audits/source-discussion-reconciliation-audit.md).
4. **Out of scope** — sibling efforts + explicitly-deferred directions.
5. **Avoided traps / rejected shapes** — the divergence preserved from the source IS.

## What an Epic body MUST NOT contain

- A `## Acceptance Criteria` checklist — those are per-sub.
- A `## Sub-tickets` registry that enumerates subs with content. The body MAY reference a sub by `#N` in prose where load-bearing, but must not be the canonical sub registry (that is the `update_issue_relationship` graph).
- **Pseudo-subs** — placeholder sub descriptions the body pretends to own before the real subs exist.

## Sub-decomposition: the leaf-sub close-target contract

Each sub the decomposition creates MUST be a **leaf that a single PR can FULLY deliver and `Resolves`** — a hard contract, because the `lint-pr-body` CI requires every PR body to carry a `Resolves #N` where N is a fully-delivered leaf.

- **Each sub = one-PR-deliverable leaf.** Never bundle separable deliverables (e.g. "declarative reshape" + "lint guard", or "fix" + "observability") into one sub. A bundled sub cannot be cleanly `Resolves`'d by either PR → it forces mid-review leaf-splitting churn.
- **The Epic is the umbrella, never a PR close-target.** It carries the `epic` label, is `Refs`'d (never `Resolves`/`Closes`) by its subs' PRs, and must NEVER be a PR close-target — the `pr-review` close-target audit forbids closing an `epic`-labeled issue (an epic auto-closed while subs are still open is the canonical close-target sabotage). The Epic closes via `epic-resolution` once its leaf subs are done.
- **Multi-cause symptom tickets** → one leaf per cause; each PR `Resolves` its own leaf and `Refs` the symptom.

## Lifecycle position

| Skill | Phase | Owns |
|---|---|---|
| **`goal-scoping`** | Front-end (upstream) | Scope a GOAL → the set of owned LANES this skill then authors (one epic per lane); peers self-select their lane |
| **`epic-create`** (here) | Creation | Problem-scope + intended-solution body; `epic` label; title hygiene |
| `epic-review` | Pre-work entry | Roadmap fit, approach elegance, source-Discussion mapping, sub-structure coherence; seeds the Stage 3.1 closeout matrix |
| `epic-resolution` | Closeout exit | Reconciles delivered subs against the parent ACs (which live in the subs) |

## Procedure

1. **Confirm Epic-shape, then run §1a arm `(v)` ([`decision-substrate-sweeps.md`](../../ticket-create/references/decision-substrate-sweeps.md#v-epic-layer-outcome-authority-sweep)).** The work needs ≥2 coordinated subs; a single bounded artifact (≈1 PR's worth) is a standalone ticket (`ticket-create`), not an Epic.
   - **Size:** Around 25 subs is the working size; an epic is a checkable outcome, and past that count the leaves no longer share one (GitHub's native sub-issue cap of 100 per parent on `POST /issues/{n}/sub_issues` is the hard wall, not the target). Count the parent's subs before filing under it (`gh api repos/<r>/issues/N/sub_issues --paginate --jq length`); past ~25, file a successor epic with its own `Terminal predicate:` and link the new leaf there. A saturated epic gets the closeout treatment: cluster its open subs into outcomes, file the successors, re-parent, and resolve the old one via `epic-resolution`.
2. **Run the Agent OS structure map.** Before authoring the body, run `npm run ai:structure-map -- --root <owning folder> --files --loc` (whole tree only for a new top-level folder); use it for Agent OS / architecture placement claims or record N/A. Brain-hosted, so absent elsewhere — never add `--silent`, which hides npm's `Missing script` and leaves an empty exit-1 that reads as a pass.
3. **Mandatory source IS & signed-ROI gate.** New/successor Epics MUST cite source IS graduation approval for the exact terminal predicate AND pass a signed qualitative ROI check including a **`Build nothing new`** option-row backed by falsifying evidence (a valid IS link alone never proves positive ROI; decline or rework negative-ROI proposals). Missing origin, approval, outcome, or `"Build nothing new"` falsifier ⇒ STOP before filing; never substitute outcomes. High-blast requires §6.2 family-keyed quorum + §5.1 divergence matrix before filing (`ideation-sandbox-workflow.md` + `ideation-sandbox/audits/double-diamond-divergence-guard.md`). Complete divergence; audit Neo idioms for code-bearing Epics only; release-notes requires approval covering notes/cut. Before recording `[GRADUATED_TO_TICKET]`, run [`../../epic-resolution/audits/source-discussion-reconciliation-audit.md`](../../epic-resolution/audits/source-discussion-reconciliation-audit.md): carry `Signal Ledger`, dissent, liveness and typed (`enumerable` | `judged`) criteria into Epic/leaves; verify `node scripts/check-discussion-fidelity.mjs` passes for source + Epic/leaves.
4. **Author the body** = the `Terminal predicate:` line, then problem-scope + intended-solution (+ source IS and ledger). NO ACs, NO sub-list.
5. **Label `epic`** + apply title hygiene (per `ticket-create`).
6. **Create subs separately** (via `ticket-create` — each with its own ACs + Contract Ledger) and **link each via `update_issue_relationship`** (parent = the Epic). Add subs incrementally as decomposition clarifies; that governs Epic life. Goal-scoping graduation is stricter: full v1 leaves are filed/native-linked, while the Epic body stays sub-list-free.
   - If this replaces an older plan, apply [same-turn reconciliation](../../ticket-create/references/decision-substrate-sweeps.md#same-turn-reconciliation) after successor IDs exist; preserve or transfer remaining obligations before retiring old work.
7. **Verify** (pre-flight, before `create_issue`):
   - [ ] Body contains **no** `## Acceptance Criteria` block.
   - [ ] Body contains **no** hardcoded sub-registry (subs discoverable via parent-child relationship instead).
   - [ ] Body answers "why an Epic (multi-sub coordination), not a single ticket?".
   - [ ] Structure-map gate executed or N/A recorded.
   - [ ] Source IS linked, `Signal Ledger` + quorum met, and signed ROI + `Build nothing new` falsifier verified before filing.
   - [ ] Each planned sub is a one-PR-deliverable **leaf** (no bundled separable deliverables); the Epic is `Refs`'d by subs, never a PR close-target.
