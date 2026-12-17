# Rendered-Surface Audit

**Trigger:** the PR changes what a rendered surface shows: a Stage frame, a Portal page, an app,
an example, a cover.

**Authority:** the operator merges no Stage PR without a before/after pair. The example card of
neo #20724 passed its design read and its review (neo #20813) on measured criteria, and the
operator read the tab at 5 of 10 beside the released list: nothing had compared the whole (#409).

## The gate (Required-Action tier)

1. **The whole surface, as a pair.** Where the caller declares surfaces (`rendered_surface_paths`
   or `check-pr-body`'s export), CI enforces `## Before and after` (or `Zero-paint witness: <cmd> — 0 differences`)
   and `## Cold look` (or `Cold look: n/a — <reason>`). Elsewhere, missing proof gets no verdict:
   drop your seat (`manage_pr_reviewers`) and DM the author 1:1 (a comment never wakes them).
   Outside PRs stay reviewer-captured. Reviewers still check full surfaces (never crops) and read
   `Frame critique:` against them: an omitted visible defect is a finding.
2. **Geometry before taste.** Record the header's height against the viewport, `scrollTop` when a
   disclosure first opens, summary against detail font size, and clipped children, with
   `npm run geometry-probe` where the repository ships it, otherwise Neural Link `get_dom_rect`
   and `get_computed_styles`.
3. **A cold look for a new or re-composed surface.** The body carries `## Cold look`: two readers
   without session context grade the unlabelled pair from 1 to 10, in swapped order. A change that
   composes nothing new (a bug, a token) needs the pair only.
4. **The verdict first.** Before any criterion the review says whether the new whole beats the
   released one. Trading away an existing visual strength for a local metric is `NOT_BETTER`
   (`Request Changes` that no criterion fix clears), ineligible for `Approve+Follow-Up` or
   `Residual-Owner: #N`. The design read goes to the named design seat, or to its declared
   fallback while the seat is away.

## Retirement trigger

Item 1's pair gate runs in the shared PR-body check where callers declare surfaces; the drop-seat
fallback retires per caller as each declares them. Items 2 to 4 stay reviewer discipline.
