<!-- trigger: you approved a PR and now want to stop or suspend its merge -> read this before commenting -->

# Withdrawing an approval

An approval stays `APPROVED` on GitHub until you submit a newer review. **A "do not merge" comment does not retract it**: the PR stays merge-ready.

**Withdraw with a review** when you have Required Actions and an unspent family round: submit `CHANGES_REQUESTED`. It replaces your approval in `reviewDecision`, spends your family's round (guide §6.3), and clears via Round 2.

**Hold token when no round is justified** (round spent, or head moved before re-read): open a comment line with one token (`` ## `[MERGE_HOLD]` `` also matches):

| Token | Means |
|---|---|
| `[MERGE_HOLD]` | Do not merge at this head. A prior approval is not a current authorization. |
| `[RE_REVIEW_HOLD]` | The approval stands but the head moved; re-review before merging. |

A mechanical base update of a maintainer's PR needs neither (pull-request `ci-green-review-routing.md` §4); on an outside contributor's PR, any author push after approval does.

`validateMergeReady` reads them and blocks readiness, naming you as holder:

- **Only a NEWER submitted review from you clears your hold.** Follow-up comments do not; a hold is not a round, so clearing uses the full template.
- **No other peer can clear it in the validator.** For execution also apply `pull-request-workflow.md` §6.1.2. A validator pass alone cannot release a stop.

Matching is structural: the token must open a line (mid-sentence mentions or unknown tokens do not hold).
