# Free disk space

Start with the producer and its readers. A finished PR can still supply an active job. A large directory can share nearly all its blocks.

## Establish scope

- **Manual request.** An audit stays read-only. Report within the requested scope. For cleanup, use existing authority over this seat's disposable outputs. Refer another seat's files to its owner. Shared or operator storage requires separate explicit authority.
- **Host pressure.** Verify current space locally. An assigned alert covers completed work on this seat only. Treat reported names as inspection hints. A summary grants no authority to clean other seats or shared storage.
- **PR merged or closed, or session ending.** Revisit this seat's outputs for that work. Preserve outstanding verification, handoffs and rollback inputs.

Record available bytes on the affected volume and any requested target. For example, on macOS use `df -k` on the actual directory before and after the operation. Respect active resource holds. Prefer a producer's bounded cleanup. Stop a pressure sweep when the target is met.

## Decide per item

1. **Identify the output.** Require evidence that this seat created it, its producer has finished and the item is disposable. Check the owned root, each path component and the target without following links. Skip symlinks, hard links, mount crossings and ambiguous paths. Age, directory size and a negative search cannot establish ownership.
2. **Check consumers.** Look for jobs, locks, plans, open reviews, promised links, comparisons, recovery inputs and handoffs. A directory lock protects the entire subtree. In an unlocked mixed directory consider only individually proven independent leaves. Keep locks, sources, credentials, history, memory stores, tracked files, dirty worktrees, unique evidence and anything whose use is unclear.
3. **Release only stable targets.** Recheck scope, readers, locks and identity immediately before action. Compare device, inode, size and modification time where available. If a replacement or new reader can race the operation, use an exclusive producer operation or skip the item. Never purge a parent or empty shared Trash. For an extra worktree, verify the live branch outcome, clean Git status, no untracked or ignored work to preserve, and repository policy before using Git’s own removal checks. Pruning stale Git metadata leaves working files in place. Never force removal.
4. **Verify.** Check that the selected outputs are gone and retained inputs still work. Missing items on a retry need no action. Report failures separately and continue with independent safe items.

## Account for the result

Report the scope, released items, estimated bytes and accounting basis, observed change in available space on that same volume, remaining shortfall and any continuing readers. Name the next condition for revisiting each retained group. Keep private paths out of public reports.

On APFS, directory totals may count shared blocks repeatedly. Prefer private allocation when available. Label unknown sharing and estimates explicitly. Concurrent writes can hide a saving or inflate it. Report both measurements even when free space falls.

For an assigned pressure task, use `transition_task` to mark it `Working`, then `Completed` after the scoped check and report. Verify both transitions and report any failure. Completion records the seat’s response. Report whether the volume reached its target separately. If nothing is safe to release, report zero and current headroom without widening scope. A summary or direct request alone creates no task.

Retire duplicate instructions when a producer covers the lifecycle event. Keep this entry while a bare manual request still needs a route to the same safeguards.
