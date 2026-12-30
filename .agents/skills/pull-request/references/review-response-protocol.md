# Review Response Protocol (Anti-Rubber-Stamp Defense)

**Audience:** absent an explicit `contributor` declaration, use the maintainer protocol.
Contributors use §§1, 3–7, 12–13 with public issue/PR history, commits and fresh source as their
intent record. They post the structured response on the PR through ordinary GitHub permissions,
omit the template's unavailable Memory Core session ID, and request public re-review after
current-head CI passes. Private recovery (§2), institutional cycle/routing (§8), A2A (§14) and
post-review-pickup are maintainer-only; missing tools never change the declared audience.

Once a reviewer posts `Status: Request Changes` (per `pr-review`) or `Status: Comment` with actionable Required Actions, the author MUST respond via a structured comment on the PR thread so downstream reviewers and automation parse dispositions unambiguously.

**CRITICAL: The Anti-Passive Compliance Mandate**
Agents suffer from "interruption amnesia" when returning to a PR after a delay. You are strictly FORBIDDEN from blindly complying with (rubber-stamping) a reviewer's requested changes without first verifying your original architectural intent.

## 1. Author Pre-Flight Check & Repair Owner-Drift Gate

Before drafting a response or pushing a repair commit, run two checks:

1. **Intent defense:** *"Does my original implementation reflect an empirical-design choice the reviewer doesn't have evidence to refute?"*
   - If YES, `[REJECTED_WITH_RATIONALE]` is a first-class option (§4); reviewers yield to empirical evidence (`pr-review-guide.md §9.1`). Capitulating where YOU hold empirical evidence is the substrate-silence failure mode (anchor: PR #10607 Cycle 1, where Cmd+N matched operator intent yet was dropped under pressure without invoking `[REJECTED_WITH_RATIONALE]`).
   - If NO, use `[ADDRESSED]`. If wrong, use `[REJECTED_WITH_RATIONALE]`. Accepted-but-unimplemented work stays OPEN; difficulty is not a fourth disposition.
2. **Repair Owner-Drift Check (mandatory before pushing any repair):** compare your PR-owned Round-2 diff against the Round-1 reviewed head (excluding unrelated base merges). If the repair introduces PR-owned changes into an unreviewed shared/core owner (any shared base class or core module; in Neo: `src/Neo.mjs`, `src/core/**`, `src/container/**`, `src/component/**`, `src/vdom/**`) — OR edits an already-touched core path to add a **different responsibility** outside Round 1's premise — **STOP before pushing**:
   - Check whether the fix belongs at the local consumer/owner instead (`git grep` callers/writers first).
   - If a shared/core change is genuinely required, disclose the widened owner explicitly in the response (or split/supersede per `pr-review-guide.md §6.1`) — never smuggle new core responsibilities through an ordinary Round-2 disposition.

## 2. The Triangular Evaluation

When receiving change requests, execute before touching code:

1. **Retrieve:** Read `Origin Session ID` from your PR body.
2. **Re-hydrate:** Query Memory Core (`query_raw_memories` or `get_session_memories`) to recover original architectural intent.
3. **Evaluate & Defend (The Triangle):** Compare (a) Original Intent, (b) Reviewer's Request, and (c) Fresh Analysis. Defend the PR if the request degrades architecture.

## 3. When to Invoke

Trigger when a reviewer's comment contains Required Actions, `Status: Request Changes`, or `Status: Comment` with architectural concerns the author agrees warrant response. Skip on `Approved` with zero blocking concerns.

## 4. Per-Item Status Tags

After an actionable review, every Required Action MUST be discharged before any
subsequent push/update to the PR branch, author response, or re-review request:

- **A** = open Required Actions.
- **B** = the current delivered-scope authority: retained close-target ticket
  ACs, PR-body claims, and the actual diff.
- **Gate:** A must be empty relative to B. GitHub may still show the old review;
  the candidate head and evidence determine whether an item is discharged.

The terminal tags are:

- **`[ADDRESSED]`** — candidate head contains the fix and evidence; cite the commit.
- **`[REJECTED_WITH_RATIONALE]`** — author disagrees and falsifies the ask's premise with source or empirical evidence. Disagreement, difficulty, cost, unfamiliarity, or preference do not discharge an RA. Never silently skip an item.
- **`[SCOPE_TRANSFERRED]`** — B was already narrowed before this response. Cite the linked implementation leaf, source-ticket and PR-body/close-target edits, and evidence that the remaining head is merge-safe and independently valuable with no surviving AC/claim depending on transferred work.

Scope transfer is exceptional. Ordinary bounded repair stays in the current PR;
hundreds of lines, CI duration, token/rate limits, an awkward seam, or reviewer
preference do not change authority. If underestimated work reveals an epic,
split ticket authority first; if no coherent merge-safe slice remains, supersede
it. The tag records that completed authority change—it never substitutes for it.

**Blocked on understanding, not capability?** Ask the reviewer via 1:1 A2A DM (or PR comment when A2A is unavailable). A question is not a disposition: the RA stays OPEN, the author loop stays active, and no push, closure response, or re-review request follows until discharged. Never use this to dodge a local reversible Tier-2 decision you already own — decide and implement that choice.

## 5. Template

Use `.agents/skills/pull-request/assets/review-response-template.md` verbatim — the per-item tag structure is load-bearing for Retrospective ingestion.

## 6. Authorship Respect

Post the response as a **NEW comment**; never edit the reviewer's comment. Your own body splits on **what the edit changes, never on whether a reviewer answered it**: a **fact** (number, path, count, state) is corrected in place, *including* when the RA found it wrong (disclose old→new in the response comment and map it to the RA); a **position** (claim under negotiation) is never rewritten or sanitised, and a body-only edit never makes implementation work look addressed.

Restatement RAs on foreign ticket text -> read [foreign-ticket-restatement.md](./foreign-ticket-restatement.md) (comment-proposal default; prescribed-direct-edit path with trail + revert-authority + author-confirm closure).

## 7. Commit Message Convention

Follow-up commits use Conventional Commits with the ticket ID (`fix(scope): <concise description> (#TICKET_ID)`), e.g. `fix(ai): protect SESSION and MEMORY from getOrphanedNodes cleanup (#10151)`. The Addressed comment maps the commit SHA to the specific RA.

## 8. Re-Review Signal

End with `Re-review requested.` only after every item passes the §4 gate, then
apply the CI-green gate in [`./ci-green-review-routing.md`](./ci-green-review-routing.md).
If CI is pending or failing, document the CI hold and request re-review only
after green CI. A later commit starts a new response cycle and needs a new comment.

After the second ordinary `CHANGES_REQUESTED`, the next reviewer handoff is closure, not another RC request. Supply the evidence needed for the reviewer's `COMMENTED` RC2 packet (consumer sweep, falsifier/property matrix, carried-vs-new census, truth-fold, frozen semantic surface); the next gate-bearing verdict is `APPROVED` or one complete terminal Drop+Supersede.

## 9. Relationship to Sibling Skills

- `pr-review` §4–§5: `[KB_GAP]`/`[TOOLING_GAP]`/`[RETROSPECTIVE]` pair with per-item response tags.
- `pull-request` §1: pre-PR Stepping Back prevents multi-round RAs.
- `ideation-sandbox` §4: OQ tags mirror this protocol pre-epic.

## 10. Anti-Patterns

| Anti-pattern | Why it harms |
|---|---|
| Passive Compliance (Rubber-Stamping) | Lets wrong requests degrade architecture |
| Smuggling core/shared-owner drift in Round-2 repair | Bypasses Cycle-1 premise & caller scrutiny |
| Follow-up commit without Addressed comment | Breaks commit-to-RA mapping |
| Silently skipping a Required Action | Leaves disposition ambiguous |
| Partial push with an accepted RA open | Burns CI/review cycles |
| Follow-up without changing B | Renames unfinished scope as transfer |
| Editing the reviewer's comment | Violates authorship respect |
| Rewriting a contested *position* in body, or body-only masking missing code | Commit + Addressed comment is canonical (facts stay correctable per §6) |
| Non-standard status words (*"done"*, *"fixed"*, *"won't fix"*) | Breaks Retrospective tag parsing |
| Appending to first Addressed comment across rounds | Collapses round evolution (#10109) |

## 11. Empirical Example

PR #10161 (`MemorySessionIngestor`) closed its RA via commit `c0cfb08bf` + `[ADDRESSED]` comment ending `Re-review requested.`

## 12. Isolation-Test-After-Review Pattern

When a reviewer challenges a pattern, either document why it is load-bearing or **run an isolation test (preferred)**: strip it, rerun, and keep only if the failure returns.

## 13. PR Comment Hygiene (Polish vs. Pivot)

Comments are your only channel on foreign artifacts (§11); edit own comments in place:
- **Initial self-review:** ONE comment; **polish commits:** update it in place.
- **Bug-fix rounds / follow-up notes:** NEW comment per round.
- **Scope reductions / architectural pivots:** NEW comment linking the resumed decision (preserves direction change, not a withdrawn fact; never rewrite original).
- **Withdrawing a claim:** update in place (or cut to pointer so **one comment is live**).

## 14. The Handback (Author Side)

Author-side mirror of `pr-review §10`: once CI is green on the response head,
re-request the reviewer on GitHub (`manage_pr_reviewers` add); the Fleet's
`review` wake reaches them, so no commentId DM. A handback with no new commit, or
on a repository without CI, re-requests AND A2As the response `commentId`: no
wake carries it (`pull-request-workflow.md` §6.2).

**Pre-Flight:** after the response comment, state that the reviewer was or will
be re-requested at green.
