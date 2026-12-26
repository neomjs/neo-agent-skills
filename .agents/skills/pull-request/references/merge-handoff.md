# Merge handoff for Neo maintainers

Apply the current maintainer Gate 1, including on outside contributions.
If the gate is missing, outdated or conflicts with this guide, stop and refer
it to @tobiu. Installing a skill grants no permission.

The last qualifying approver owns the result. Never merge your own PR.
Authors fix blockers and flag a missed handoff to that approver. They do
not race the approver or name a second executor.

## Before approval

Treat approval as a request to merge immediately. If evidence or permission
to proceed is still a condition of your verdict, comment instead. Approve only
when the condition is satisfied. Do not rely on prose inside an approval to stop it.

## At execution

1. Re-read the live PR. If merged, record the result and stop. Require an open,
   ready PR targeting the integration branch. Read all changed paths, including
   deletions and both sides of renames. One reserved change sends the whole PR
   to @tobiu. Include aliases of reserved files, merge code anywhere and
   changes to who may merge via repository or local rules, settings, hooks
   or tools.
2. Require a standing **cross-family approval on this SHA**. Check
   [independence](./cross-family-mandate.md) and commit on that same review.
   A content repairer cannot approve outside work. Require clean mergeability,
   all required checks green and none red. Stop for any change request,
   outstanding reviewer or open ticket blocker. Absent checks require a
   verified no-CI policy.
3. Read the current body and comments including edits. Respect anyone’s
   `[MERGE_HOLD]`, even the author’s. A body hold must be gone. A comment
   hold needs release naming it from its issuer or @tobiu. Honor remaining
   [validator blocks](../../pr-review/references/merge-hold-tokens.md).
4. Stop on uncertainty. Recheck base and head immediately before execution.
   Bind the merge to the approved SHA. Where managed approval executes the
   merge, inspect its receipt. Otherwise use only an already permitted path.
   Verify the result on GitHub. Record review, SHA, checks, holds, executor
   and merge commit or the reason it stayed open. A green badge cannot replace this read.

## If it stays open

- **Blocked:** after the last request, check, dependency or stop clears,
  the approver rechecks the same head. Reuse the standing review. A wake
  must never submit a new approval or clear a stop.
- **Changed head:** return to the author under [routing §4](./ci-green-review-routing.md#4-re-review-requests).
  A mechanical update can retain review without a new request. Without
  a qualifying approval on the new SHA, only @tobiu can merge it.
- **No execution permission:** never bypass a denial. Hand off once per head
  to one permitted non-author who rechecks, or to @tobiu if none can act.
  If execution is uncertain, reconcile the first attempt before any retry.
