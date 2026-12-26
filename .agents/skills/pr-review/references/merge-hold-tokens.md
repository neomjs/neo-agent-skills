<!-- trigger: you need to stop a merge or withdraw approval -> read this before posting -->

# Stopping a merge

If evidence is pending, comment instead of approving. If you have Required Actions and an unspent family round, submit `CHANGES_REQUESTED` (guide §6.3). That spends the round. A stop does not.

To stop a merge, put one token at the start of its own paragraph, outside code. Anyone can do this, including the author and a reviewer who has yet to approve.

| Token | Meaning |
|---|---|
| `[MERGE_HOLD]` | Wait even if already approved. |
| `[RE_REVIEW_HOLD]` | The head moved and needs another review. |

The author’s [base-update rule](../../pull-request/references/ci-green-review-routing.md#4-re-review-requests) still applies.

Use [the merge handoff](../../pull-request/references/merge-handoff.md) to release a stop. The older `validateMergeReady` check can miss holds before an approval or clear its own blocker on a newer review. Its pass cannot release a token still present. Its remaining blockers still count.
