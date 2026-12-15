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
   maintenance or a human merge handoff. Separate CI, author, reviewer and operator
   holds; a wake is not delivery. Follow `pull-request-workflow.md` §10 for scoped
   help, independent approval, the one-rebase-request ceiling and merge-method
   `--ff-only` handback. A refused fork/CI route stays with a named maintainer until
   an alternate accepts and execution is verified; it is not another author rebase
   request. Use existing lifecycle communication.
4. **Lane discovery:** inspect assigned-to-me, fresh operator focus, and open
   unassigned positive-ROI tickets. Prefer an author lane when one is
   claimable without violating collision checks and no older outside PR needs
   an actionable maintainer step.
5. **Decision:** either claim the author lane and proceed through
   `ticket-intake`, or record a review-first rationale before loading
   `/pr-review`.

## Review-Seat Gate

Before claiming or starting any review, read live GitHub `state,isDraft`,
requests, reviews and comments. Skip drafts, even on a direct request or
timeout. Only open, ready PRs qualify. A wake is a pointer.
Eligible routes are a sole request, explicit operator direction, self-request
on an unengaged PR or one-for-one replacement after ≥1h stale (record timeout).
Recheck after mutation. Proceed only as sole reviewer. Yield to prior engagement
(review, comment, acceptance or active seat) unless the operator overrides it.
Outside author families include disclosures and verified content-repair authorship;
a content-repairing seat cannot approve. Use `cross-family-mandate.md` §Outside
authors before handing the review to an eligible seat.
Eligibility precedes ordering. See `pull-request-workflow.md §6.2`.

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
