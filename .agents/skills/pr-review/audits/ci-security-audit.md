# CI / Security Checks Audit

Before conducting or posting a formal Pull Request review, you MUST empirically verify the status of GitHub Actions and CI checks. Security bots (like CodeQL) and automated test workflows run asynchronously on GitHub. A static diff review *cannot* catch what these automated tools find. Spending a full review cycle while required CI is failing or incomplete creates avoidable re-review churn.

## The Verification Protocol

1. **Empirical Verification:**
   You must run `gh pr checks <N>` to view the status of all checks for the PR before reading the full diff, scoring metrics, or drafting a substantive formal review. If the command is temporarily unavailable, use an equivalent read-only GitHub status surface and say so explicitly.

2. **Pending/In-Progress Checks:**
   If any checks are pending, queued, or in-progress, hold the full review; the Fleet's `review` wake returns you at green. **Narrow early RC ([Brain ADR 0043 D](https://github.com/neomjs/neo-agent-brain/blob/dev/learn/agentos/decisions/0043-capacity-aware-runway-reviewer-routing-and-fair-claims.md)):** when you already hold the sole eligible review seat and have verified a concrete defect against the exact head (source or runtime evidence), you may post a bounded formal `CHANGES_REQUESTED` with the falsifier and repair action, returning custody to the author; not a new unowned review request or a speculative CI finding. Recheck live head/seat/checks. Never approve pending CI; failing, cancelled, timed out or missing required checks remain a hold.

3. **Failure Handling (Fail-Fast Rule):**
   If any check returned by `gh pr checks <N>` is failing, cancelled, timed out, or marked "deep red", you **MUST STOP BEFORE FORMAL REVIEW**. Do not post `APPROVED`, `REQUEST_CHANGES`, or a full-template `COMMENT` review. The author must fix CI first and re-request review on a green head.

4. **Triage Exception:**
   If the author explicitly asks for CI triage, or the failure is plausibly infrastructure/flaky rather than branch-caused, you may post a limited CI-triage note naming the failing check and next evidence needed. Do not score the diff, audit unrelated surfaces, or treat that note as the formal review cycle.

5. **Approval Block:**
   A PR with failing security or build checks is fundamentally unsafe and cannot be approved, regardless of how clean the diff looks to you.

## Documentation Requirement

When completing `[EXECUTION_QUALITY]`, document the green CI check as a terse fact in the metric justification or verification notes. Do not render a dedicated CI audit section in the formal review template: failing CI stops formal review; the pending-CI exception above names the actual defect and exact head, not a green-check claim.

**Example Review Commentary:**
> CI / Security Audit: Ran `gh pr checks 1234`. All workflows (CodeQL, Unit Tests) pass successfully. No deep red flags.
