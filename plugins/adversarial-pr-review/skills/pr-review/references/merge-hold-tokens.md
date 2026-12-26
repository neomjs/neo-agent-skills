<!-- trigger: you need to stop a merge or withdraw approval -> read this before posting -->

# Stopping a merge

If evidence is pending, comment instead of approving. If you have Required Actions and an unspent family round, submit `CHANGES_REQUESTED` (guide §6.3). That spends the round. A stop does not.

Anyone can stop a merge, even before approval. Start a paragraph with one token outside a code block in the description, a PR comment or the review body. Line comments do not count. Inline backticks do not hide a token.

| Token | Meaning |
|---|---|
| `[MERGE_HOLD]` | Wait even if already approved. |
| `[RE_REVIEW_HOLD]` | The head moved and needs another review. |

The author’s [base-update rule](../../pull-request/references/ci-green-review-routing.md#4-re-review-requests) still applies.

Follow [the merge handoff](../../pull-request/references/merge-handoff.md) to release a stop. Keep the token out of the announcement. Opening with `[MERGE_HOLD] lifted` creates a new stop.

The older `validateMergeReady` check can miss an early stop or clear its own blocker after a review. A live token still holds. Other blockers still count.
