# Cycle-1 Premise Pre-Flight Audit

Run this catalog at the end of `pr-review-guide.md` §0, before the defect audit (§3–§8). A firing premise row ends the audit at one premise Required Action — Drop+Supersede by default (§9) — never a multi-item iteration list. Valid owner-local repairs and legitimate first vertical slices under a graduated epic pass cleanly.

## Trigger Catalog

| Trigger | Diagnostic question & outcome (default: **Drop+Supersede**) |
|---|---|
| Premise-invalid | Is the PR's stated premise false, such as claiming to resolve a ticket or implement a feature whose substrate has a different shape, or handling a state with no **In Practice** receipt? |
| Wrong owner / base-class distortion (all PRs) | Even if matching `## The Fix`, check how the base class handles this natively and separate callers that **need** the new contract from existing callers edited **only to escape it** before counting consumers. Does the PR alter a foundational base class (in Neo: `core`/`container`/`component`/`collection.Base`, `data.Store`) when local APIs suffice — OR force **any** existing caller/subclass to bypass reactive setters via private backing fields, add internal re-entrancy guards, or check prototype override identity (`method !== Base.prototype.method`) to survive the change? (**Drop+Supersede** — `ticket-prescription-off` / `implementation-off`; green CI never overrides) |
| Core / Architecture fit failure (all PRs) | Regardless of touched directory or inheritance: does the diff invent a gratuitous shared abstraction or speculative per-widget rollout with **no real app/example consumer** (not a first vertical slice of a committed user-facing roadmap/epic, e.g. Neo Mountain), contradict its own cited ADR's cost/simplicity premise in base/diff evidence (pause & return to ADR/IS owners), fight core contracts (in Neo: reactive config lifecycle, class/container ownership, VDOM boundaries), break callers, or fail the ordinary-workload test? |
| Unmeasured hot-path / lifecycle cost | Does a premise-valid diff add per-frame/scroll work, extra allocations, or deep traversal to a hot path (scrolling, VDOM diff, config `set()`, pooled row/cell recycling) without a matched base-vs-head measurement? (**One matched-measurement RA** — Request Changes, not automatic Drop+Supersede unless the cost invalidates the premise; audit continues (§3–§8)) |
| Upstream not graduated | Does the PR depend on a Discussion, parent ticket, or Epic that has not reached its required graduation or closure state? |
| Author bypassed | Did the author bypass a specific authority boundary, such as self-marking another peer's Discussion as graduated or crossing `peer-role` non-execution without handoff? |
| Anti-pattern instantiation | Does the change instantiate a pattern Neo doctrine forbids, such as named-maintainer orchestrator/worker mapping, framework-category drift, or banned shell editing? |
| Strategic-misalignment | Does the work conflict with active roadmap direction, reserved lane ownership, deprecated subsystem direction, or an operator halt? |
| Better-existing-substrate | Does existing code, Memory Core, or KB evidence already solve the problem natively, making the PR reinvention? |
| Wrong container | Does the change put content where the host view keeps another kind of information, such as Docs member hooks in the class header instead of `MembersList`? |
| Source-ticket stale/currency-risk | Is the linked ticket stale, `no auto close`, or plausibly superseded, and did the reviewer prove its authority is still current rather than assume it? Procedure: §Source-Ticket Currency Rule. |
| Graduated-decision reversal | Does the diff amend or reverse a graduated decision — an ADR election, a Discussion-ratified target, a merged authority model — without a reopened graduation or consensus record? Signals: `learn/agentos/decisions/` hunks inside an implementation PR; diff statements contradicting a `[GRADUATED_TO_TICKET]`-backed body; an ADR's own revalidation-trigger firing. |
| Engine update path without guides and ADR | Does the diff change VDOM update-path behavior (paths in `neo-agent-skills:neo-app-authoring/references/app-authoring-guide.md` §1(3)) without building on the engine guides (App worker, VDom worker, Main) and an accepted ADR stating the researched update model, measured hot-path cost, and a real app flow failing on `dev` — or the operator's explicit word that it needs none? (**Drop+Supersede** — stop in Round 1) |

Graduated-decision reversal checks for the **record**, not the change. An ADR or Discussion amendment carrying a reopened graduation or consensus record passes the row; elections are amendable through reopened authority, and this is not an ADR-edit ban.

Engine update path is the operator's rule of 2026-11-25 ([neo#22178](https://github.com/neomjs/neo/pull/22178#issuecomment-7157404019)): guides → ADR → code. Its paths are the files [the engine guides](https://github.com/neomjs/neo/tree/dev/learn/guides/vdomengine) walk from collection to sync-back.

## Source-Ticket Currency Rule

Age and exemption state are risk signals, not verdicts. For source-ticket stale/currency-risk, the reviewer must prove current authority before approval: newer tickets, newer or merged PRs without close keywords, active epics, recent Discussions, and current source/docs/tests can supersede a still-open ticket.

If currency is unverified or contradicted, request source-ticket refresh or Drop+Supersede/restart instead of iterating implementation details. This is the reviewer-side companion to #10758; do not duplicate #10758's intake-side age-band procedure here.

**Bias defended against:** salvaging work already done — green CI, partial correctness, review momentum — over a restart that is substrate-correct.

Provenance: PR #11083 (Cycle-1 Request Changes listed five iterative actions while RA1 needed an upstream graduation) and PR #16188 (ADR reversal merged on a green checklist). Disposition: `move`, loaded from guide §0 · `DISCIPLINE-ONLY`.
