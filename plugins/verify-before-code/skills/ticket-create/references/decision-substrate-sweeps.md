# Decision-substrate sweeps — arms `(iii)`, `(iv)` and `(v)` of §1a

Declined predecessors carry decisions; read their reasons.

## (iii) Memory Core rationale sweep

Before `create_issue`, run `query_raw_memories` on the **problem's nouns** (repo, package, file/symbol, failed symptom) — never the proposed solution:

| | example | finds |
|---|---|---|
| ❌ solution's nouns (mechanism to build) | *"MC gate for ticket-create"* | only prior art choosing the same fix |
| ❌ structural / boilerplate phrasing | *"should we add a gate for…"* | boilerplate noise |
| ✅ problem's nouns (observed symptom) | *"vast amounts of additional tickets"*, *"different casualty each run"* | prior art solving the problem **differently** |

> **2026-08-31 anchors:** `neo-agent-skills#32` missed `neomjs/neo#16212` and `neomjs/neo#18000` missed `neomjs/neo#17796` by querying solution/suite nouns instead of symptoms.

Widen with `query_summaries` and `explore_lane_landscape` when the first call returns noise.

## (iv) Own-assignment sweep

```bash
gh issue list --repo <r> --state open --assignee @me --json number,title
```

Read the **bodies** (including tables and deferred clauses) of same-surface hits; old self-assignments escape `(i)`'s recency window and noun searches.

## (v) Epic-layer outcome-authority sweep

Fires only on **epic-labeled** filings:

```bash
gh issue list --repo <r> --label epic --state open --json number,title
gh issue list --repo <r> --label epic --state closed --search "<outcome nouns>" --limit 15
```

Compare **terminal predicates**, not titles (*what world state does this Epic finish?*): read every open epic's `Terminal predicate:` line (`epic-create` puts it first) plus closed `--search` openings, then run semantic overlap queries selectively on plausible matches rather than all-body reads (29 Engine epics on 2026-09-02 ≈ 290k chars).

> **Anchor — `neomjs/neo-agent-brain#38` vs `#54`, 2026-08-13:** two roots with identical terminal predicates passed §1a until caught in epic review.

## Attestation

Record what ran, in the body, beside the live-open + closed attestation:

```
MC sweep: <queries>, <n> results, no prior decision found
Own-assignment sweep: <n> open, none overlapping
Epic sweep: <n> open predicates + closed search (<outcome nouns>) read, no shared terminal predicate    # epic-labeled filings only
```

Prose discipline that leaves no artifact cannot be checked; these arms exist because prose discipline failed.

## Same-turn reconciliation

An accepted retirement, direction-changing fold, graduation, or successor publication reconciles every artifact it replaces **in the same turn** — even mid-lane, with no ticket creation or sunset event. A new exploratory option alone retires nothing; a bare "do not pick up" warning in a handover binds nothing and is replaced by closing or re-scoping each artifact against one recorded decision.

**The intent check (every not-planned close, issues and PRs alike):** an artifact's intent (desired outcome) outlives its prescription (proposed method). Name each still-valid intent and its surviving owner or re-scoped artifact; only a wrong intent closes with the artifact, with reason. Closing your own artifact takes this check; closing another author's takes two agreeing peers (you + author, or a cross-family peer if unreachable; operator, 2026-10-28).

**Sweep by retired base, not just name:** read what each live artifact takes as its **base** across affected tickets, epic rows, open PRs (draft or ready), branches, active `[lane-claim]`s, in-flight A2A asks, research recommendations, handovers, and Memory Core turns still recommending the dead approach:

1. **One decision record on the epic/ticket, never in-tree tombstones:** record the retirement rationale once on the owning epic or ticket and link every closed or re-scoped artifact to it. Never write closed-trail tombstones into repository trees.
2. **Accepted survivor & salvage proof:** name a survivor **only if it was accepted** (never crown an unaccepted older artifact). A part transfers out of a dead trail only on **salvage proof** — it combines with the accepted base and remains valuable; otherwise close whole. Move unique obligations, evidence, and dissent to a named surviving owner first.
3. **In-flight asks (plain message and structured Task):** answer every open ask on its **own message ID** so a late delivery meets a closed or re-scoped ask instead of reviving the dead base (late arrival, `Completed`, or a prior review approval never authorizes adopting a retired base):
   - **`[ask-withdrawn]`** when its sole purpose died; **`[ask-rescoped]`** when one ask serves `A` and `B` and only `A` retires — `B` stays live, and its late result advances `B` without reviving `A`.
   - For structured Tasks, cancel from `Submitted` when authorized; for a `Working` Task (originator cannot cancel), send the `[ask-withdrawn]` / `[ask-rescoped]` reply on its ID, link the supersession from the surviving entry, and report any unresolved recipient state separately rather than claiming it closed.
4. **Tickets, epic rows, PRs, branches, claims & handovers:** retire obsolete `[lane-claim]`s, close superseded PRs (after the intent check) and delete dead branches, close finally rejected narrow tickets `not_planned` (`ticket-intake` §4; epics use `epic-resolution`), and update epic rows and active handovers to cite the decision record. For foreign bodies/ACs, propose exact text (`ticket-create` §11) and report pending owner actions separately. For immutable entries, map exact superseded IDs → current authority on the surviving owner's current entry and active handover; read back mutable heads to confirm disposition is visible at point of use.

## Empirical anchor

- **`neomjs/neo#17997`, 2026-08-31:** Re-filed **row 3** of `#17868` — open, older than `(i)`'s window, and assigned to the filer — four hours after that filer's own `#17961` closing comment recorded row 3's blocker belonged **on `#17868`**.
- **Why sweeps run LAST (`#12856`, 2026-06-10):** four agents raced one prompt into three duplicates; the one who re-checked immediately before `create_issue` produced none.

## Sunset

When `ticket-create` gains a mechanical pre-flight runner, arms `(i)`–`(iv)` collapse into it and this payload retires. `(v)` survives as a prompt: a runner can list open Epics and closed `--search` hits, but *"do these two finish the same sentence?"* is a reader's judgment.
