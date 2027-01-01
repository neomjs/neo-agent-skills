# Pre-Review Intake Lane Gate

This gate governs first review/re-review intake after boot, recovery, or wake
when no author/implementation lane is active. It prioritizes actionable outside
contributions before a new internal lane, without quotas or forced assignment.

## Trigger

Use before choosing a new internal lane, or when review/re-review is available
and no author lane/branch/self-assigned ticket is active. Human-directed urgent
work overrides discovery.

If the agent already has an open PR waiting on CI, use
`pull-request/references/ci-green-review-routing.md`; re-check its head after.

## Protocol

1. **Mailbox + authority check:** read unread A2A, then verify the live PR /
   issue state before asserting urgency or ownership.
2. **Role-context check:** if `/lead-role` or `/peer-role` is active or
   explicitly invoked, read that role payload before choosing the lane. Do not
   synthesize role state when no real trigger exists.
3. **Outside contributions:** before a new internal lane, inspect routed wakes
   and live outside PRs across the organization, including those without a review
   request. Check the [24-hour Engine first-timer repair](../../pull-request/references/first-timer-repair.md)
   when an actionable author handback has stalled. Advance older maintainer work: an eligible review, safe
   maintenance or a merge handoff under `pull-request` §6.1.2. Separate CI, author, reviewer and operator
   holds; a wake is not delivery. Follow `pull-request-workflow.md` §10 for scoped
   help, independent approval, the one-rebase-request ceiling and merge-method
   `--ff-only` handback. A refused fork/CI route stays with a named maintainer until
   an alternate accepts and execution is verified; it is not another author rebase
   request. Use existing lifecycle communication.

   When a curated Engine issue has concurrent closing PRs from different outside
   authors, coordinate at first detection. Check the issue's native linked PRs
   (`closedByPullRequestsReferences`); assignees can omit an outside author. If
   that lookup is incomplete, record unknown rather than assuming no sibling.
   The first maintainer who confirms a genuine overlap coordinates until an
   explicit handoff, ordinarily the maintainer triaging the later PR; name that
   person once. Apply [claim-first custody](../../ticket-intake/references/ticket-intake-workflow.md#3a-claim-ownership-auto-assign):
   identify the earliest valid effective claim and timely substantive linked
   non-draft delivery. Its protected priority survives project-owned CI, review
   and merge waits; a speculative PR cannot supersede it by reviewer speed or
   patch comparison. Read the actual request, head, qualifying response, body
   updates and run/review state. An author action still owed is distinct from
   an author response returned for inspection or a same-head handback awaiting
   maintainers. Only after withdrawal or unprotected expiry may the canonical
   Engine claim contract coordinate the oldest eligible substantive same-scope
   PR for review custody. Unknown history: clarify, no takeover.

   On both PR threads, reuse a sufficient existing neutral notice or add the
   missing one: link the sibling, name the coordinator, state the claim/expiry
   evidence, what each author can do next (including waiting), and a check-back.
   If custody changes, give both authors the reason; account for promised repair
   and residual distinct scope. Each PR keeps its independent eligible review,
   budget and CI checks; coordination adds no approval or automatic merge/close.
   Ask both authors' agreement before moving complementary work. Record the
   coordinator, both notices, check-back and disposition.

4. **Lane discovery:** check assigned-to-me, operator focus, and unassigned
   positive-ROI tickets. Under [Neo admission](../../ticket-create/references/ticket-create-workflow.md#1a-the-content-sweep-duplicate-detection) pressure, drain existing work; else prefer an eligible lane (`E.1` build or `E.2` pre-offer check) after actionable outside PRs.
5. **Decision:** claim an eligible author lane (`ticket-intake`; on public non-epic issues only under a [release-valve `E.1` reason](../../ticket-create/references/contributor-release-valve.md)), or check and offer ready public leaves (`E.2`/`A.3` — read, never quota-filled); record review-first rationale if loading `/pr-review`.

## Review-Seat Gate

Read live `state,isDraft`, requests, reviews, and comments first; review open,
ready PRs only (skip drafts; wakes are pointers). Outside PRs: honor admission
and pauses (manual rule until cutover; keep prior promises) — held PRs and
paused accounts get no review or merge until admitted. Eligible routes: sole
request, operator direction, self-request on an unengaged PR, or 1-for-1
replacement after ≥1h stale (record timeout). Recheck after mutation, act only
as sole reviewer, and yield to prior engagement unless the operator overrides.
Outside author families include disclosures and verified content-repair authorship;
a content-repairing seat cannot approve. Use `cross-family-mandate.md` §Outside
authors before handing the review to an eligible seat.
Eligibility precedes ordering. Reserved Fable seats neither auto-route nor self-request routine reviews; a maintainer may explicitly name one for a purposeful second read on the PR, with a sentence explaining why. The seat may decline; preserve begun/written reviews or visibly hand custody back. Do not create two ordinary primary owners. Use the existing [Brain reviewer router](https://github.com/neomjs/neo-agent-brain/blob/dev/ai/services/fleet/openWorkHolder.mjs) for eligible outside work; Dorothy's initial weight is 2x, adjusted by live load, not a quota. See `pull-request-workflow.md §6.2`.

## Legitimate Review-First Rationale

Review-first is allowed when one of these is true:

- Operator explicitly asked now.
- An older outside PR has an actionable maintainer-held review step.
- Urgent/security review blocks a peer's active author lane.
- The named survey found no claimable positive-ROI author lane this turn.
- Your own PR is open with CI pending; review uses that wait.

Use explicit wording:

```text
review-first rationale: <why review precedes author-lane pickup>
```

## Terminal Boundary

Do not stop merely because no operator assigned a lane. Per `§no_hold_state`,
a gated, blocked, or absent current lane excludes only that lane; it does not
create a turn terminal. If the author/review surface is empty, continue through
the claim survey in `post-review-pickup-workflow.md §6` and choose the next
named lane.

## Anti-Patterns

| Anti-pattern | Why it harms |
|---|---|
| Entering `/pr-review` from fresh boot without checking for an author lane | Recreates reviewer-only cycles before post-review author-lane pickup can fire |
| Treating the author-concentration detector as a scoreboard or throttle | Replaces liveness telemetry with quota pressure — the exact FAIR-band-as-policy failure mode that was retired |
| Loading `/lead-role` or `/peer-role` without a real trigger | Creates fake hierarchy or fake convergence work |
| Blocking all reviews until a PR exists | Breaks urgent peer-unblock and human-directed review paths |
