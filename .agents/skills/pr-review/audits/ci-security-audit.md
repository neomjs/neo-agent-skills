# CI / Security Checks Audit

## The Verification Protocol

1. **Check coverage.** Before full review, scoring or drafting, run `gh pr checks <N>` on the current head. If unavailable, identify the equivalent read-only source used. Verify the expected checks for the base and changed paths. Mergeability alone can be green before a test job exists.

2. **Outside contributions using GitHub Actions.** Even if all visible checks passed, look for held tests with `gh run list -R OWNER/REPO --commit HEAD_SHA --event pull_request --status action_required` in the base repository. Confirm each run belongs to this PR and head. A reviewer’s `pull_request_review` run, another head or an unrelated skipped job cannot establish coverage or authorize a run.
   - Follow [§1](../references/pr-review-guide.md#1-core-philosophy) before approving held runs. Inspect changes the workflows would execute. Recheck the head before acting. Verify each expected run started or was legitimately skipped, then read the checks again. A maintainer owns any refusal or unreadable status. Hold the verdict until coverage is known.
   - Repeat on every author push. Prior runs only cover the revision they tested.

3. **Pending / in progress.** Hold the full review. Fleet’s `review` wake returns the seat at green. [Brain ADR 0043 D](https://github.com/neomjs/neo-agent-brain/blob/dev/learn/agentos/decisions/0043-capacity-aware-runway-reviewer-routing-and-fair-claims.md) permits a narrow early RC only for the sole eligible reviewer with a concrete defect verified on that exact head. Recheck head, seat and checks. Give the falsifier and bounded repair in `CHANGES_REQUESTED`, returning custody to the author. Never approve pending CI or use this exception for missing required checks.

4. **Failure or missing checks.** A failed, cancelled, timed-out, deep-red or missing expected check stops formal review, including a full-template `COMMENT`. No `APPROVED` or `REQUEST_CHANGES`. Confirm green on the current head before resuming.
   - For requested CI triage or a suspected infrastructure failure or flaky test, a short note may name the failing check and evidence needed. Omit scores and unrelated findings.

## Documentation Requirement

Record green CI briefly under `[EXECUTION_QUALITY]` or verification notes. An early RC names the actual defect and exact head. No separate CI section.
