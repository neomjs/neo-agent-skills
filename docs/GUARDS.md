# Portable CLI & CI Guards

Reference manual for the standalone CLI guards and reusable GitHub Actions workflows shipped by `neo-agent-skills`.

---

## Reusable PR baseline

`.github/workflows/reusable-pr-baseline.yml` runs **two jobs**, and a **third** when a caller declares custom guards:

- **`PR baseline`** runs, as steps, every check that executes no pull-request code.
- **`Skills materialized`** runs the caller's own install (`neo-agent-skills-materialize --check`), isolated from the guards that judge it.
- **`guards`** runs the caller's own guard list (see [Shared guard list](#shared-guard-list)).

A caller whose job is named `baseline` binds the required contexts `baseline / PR baseline` and `baseline / Skills materialized`, plus `baseline / guards` once it declares guards. Releases before `0.1.90` ran ten separate jobs.

Moving a consumer to `0.1.90+` is that consumer's own change: if repository rules require the ten old `baseline / *` contexts, swap them for the new ones in step with the pin (swapped early, PRs wait on contexts no job reports; swapped late, a PR can merge without the new checks). A repository that only pins the npm package runs none of this workflow. The consumer-by-consumer map for `0.1.90` is on [neomjs/neo-agent-skills#281](https://github.com/neomjs/neo-agent-skills/issues/281).

Always pin reusable workflows to a published release tag (`@vX.Y.Z`): the `Release ref` step fails a caller at a SHA or branch, and every publish pushes the matching tag. The baseline job installs its exact guard release outside the caller workspace so a pull request cannot weaken its own gate by changing the caller lockfile or local binary.

---

## Shared source-comment guard

```bash
npx --no-install neo-agent-skills-ticket-archaeology --base origin/dev
```

Scans every changed tracked `.mjs` file in full. Repository-local issue numbers of any length and review-history markers fail only in comments or JSDoc; executable strings remain valid.

- A numeric CSS color of 3, 4, 6, or 8 digits passes directly after color syntax (`color:`, `backgroundColor_=`, `fillStyle=`, `CSS color`).
- A number with a leading zero is never a ticket, and a numeric HTML entity (`&#39;`) is a codepoint rather than a reference; anywhere else a bare number stays a ref.
- A token-scoped `[not-ticket-ref: …]` marker binds to the one token it follows: `css-color` on such a color, or any other non-blank reason on a numeric reference the author declares deliberate. A marker binding to neither, or carrying no reason, fails closed.

In CI, runs as the `Source comment archaeology` step of `PR baseline` in `.github/workflows/reusable-pr-baseline.yml`.

---

## Shared substrate byte-budget guard

```bash
npx --no-install neo-agent-skills-substrate-size
```

Measures what a seat actually **loads** per turn — `AGENTS.md`, `.agents/ANTIGRAVITY_RULES.md`, `.claude/CLAUDE.md` — against a **23,800-byte** per-file limit, and fails on a breach.

- **Loaded bytes, not file bytes:** symlinks resolve through `realpathSync` (an `lstat` on a symlinked `CLAUDE.md` reports `12` — the length of `../AGENTS.md`), and whole-line `@path` imports are summed recursively as one unit with a cycle guard keyed on file identity.
- **Headroom reporting:** prints remaining headroom rather than bare pass/fail because drift is gradual; past the limit, harnesses silently truncate the **bottom** of the file with nothing reporting it.
- **Absent vs. unreadable:** a missing entry point (`ENOENT`) is `not applicable`, never a failure, because consumers legitimately differ. Any other error (such as permission denied) fails closed because absent is a claim about the repository while unreadable is a failed observation.

In CI, runs as the `Substrate size` step of `PR baseline` in `.github/workflows/reusable-pr-baseline.yml`. The limit ships with the guard, not the caller, and the step pins measurement to the checked-out tree so a PR cannot widen its own budget or drop targets.

---

## Shared npm-overrides guard

```bash
npx --no-install neo-agent-skills-npm-overrides
```

An npm `overrides` rule is a floor: it keeps a dependent whose declared range still admits a vulnerable version from resolving beneath the patched one. **Dependabot neither bumps nor removes `overrides`**, so stale rules silently outlive their reason or force new majors back onto old ones.

The guard judges each rule against the ranges its dependents **declare** in `package-lock.json`, offline. A nested rule (`"parent": {"pkg": …}`) counts only dependents inside `parent`'s resolved subtree, hoisted ones included:

| verdict | meaning |
|---|---|
| `needed` | a dependent in scope still admits a version below the floor; offending ranges are printed |
| `REDUNDANT` | nothing in scope can resolve below the floor, or nothing declares the package anymore: delete the rule |
| `FIGHTING` | a dependent's range starts above everything the rule permits: delete or raise the rule, or narrow it when another dependent still needs the floor |

Holding a package above an exact pin (`dompurify: "3.4.8"` held at `^3.4.13`) is the deliberate security direction, so it reads `needed`. No `overrides` is N/A. A missing `package.json`, or overrides with no v2/v3 lockfile, is a failed observation and exits `1`.

In CI, runs as the `npm overrides` step of `PR baseline`. The verdict can only change in a PR editing `package.json` or `package-lock.json`.

---

## Shared credential guard

```bash
npx --no-install neo-agent-skills-secrets --all
npx --no-install neo-agent-skills-secrets path/to/file.mjs other/file.md
```

Scans for Google API keys and OAuth tokens, OpenAI, Anthropic, and GitHub tokens (classic and fine-grained), and AWS access key IDs. Each pattern is anchored to the credential's real length so prose examples (`AIza…`, placeholders, short samples) pass.

- **Never echoes secrets:** findings report file, line, and kind — never the matched value — so CI logs never leak credentials.
- **Line-scoped escape hatch:** a line that must keep a matching literal carries `secret-scan-ok: <reason>` in whatever comment syntax the file uses. The reason runs to the end of the line or comment closer and must be non-empty (`<!-- secret-scan-ok: -->` fails, as does writing the credential after the marker). Covers its own line only.

In CI, runs as the `Secrets` step of `PR baseline`. It scans **every tracked file** at the PR head, not only the diff: a credential already on the base branch still fails so it gets revoked.

---

## Shared guard list

```yaml
jobs:
  baseline:
    uses: neomjs/neo-agent-skills/.github/workflows/reusable-pr-baseline.yml@vX.Y.Z
    with:
      guards: >-
        [{"name": "lint", "run": "npm run lint"},
         {"name": "types", "run": "npm run check-types"}]
```

A repository's own checks run in the `guards` job of `.github/workflows/reusable-pr-baseline.yml`, one step for the whole list:

- each guard is `{"name", "run"}`, executed from the repository root under `bash -e -o pipefail` after `npm ci`;
- every guard runs even after a red, each in its own log group; the step summary lists each result, and the job fails if any guard failed;
- a red guard's annotation and the step summary repeat the last 20 lines it printed, so a guard that ends with the affected line and the command to run tells the author both on the pull request;
- a list that is not a non-empty JSON array of `{name, run}` with unique names (letters, digits, spaces, dots, slashes, underscores, or hyphens) fails before any guard runs.

Because custom guards execute pull-request code, they run in their own job separate from `PR baseline`. It is always one job regardless of guard count, binding a single required context (`<caller job> / guards`) so adding a guard requires no ruleset edit. Callers declaring no guards skip the job and hold no runner slot.

---

## Shared guide lint

```bash
npx --no-install neo-agent-skills-guides
npx --no-install neo-agent-skills-guides --root ../other --script-root . --script-root ../other --skip no-mermaid
```

Mechanical lint for a repository's `learn/` guides. Checks whole files so pre-existing defects fail even outside the diff:

- **HARD:**
  - Mermaid reserved word used as a node ID or `classDef` name;
  - Mermaid self-loop;
  - dead relative `.md` link;
  - `ai:*` script reference not defined in any manifest;
  - Tools-table row naming no `ai/mcp/server/*/openapi.yaml` operation;
  - ticket reference in nested `learn/guides/` Markdown (CSS and Mermaid colors are exempt).
- **WARN:** no diagram, a crowded `LR` flow, a catalog heading inside an explanation guide, and `framework`.

Checks top-level `learn/agentos/*.md` and `learn/benefits/*.md` under `--root` (default: cwd); the ticket rule also walks `learn/guides/`. Script references resolve against every `--script-root` (default: root); tool rows resolve against `--openapi-root` (no-op when no OpenAPI operations exist). `--skip <rule>` drops a rule and refuses unknown rule names.

The decided wording in `scripts/front-door-phrases.mjs` is checked in `README.md`, `.github/VISION.md` and every `*.md` below `learn/benefits/`.
A HARD row fails the run, a WARN row only warns.
A row arrives by pull request, with the record that decided it in `authority`.

Enable in CI via `reusable-pr-baseline.yml` (off by default):

```yaml
    with:
      guides: true
      guides_skip: '["dead-script-ref"]'
```

A repository whose guides reference another repository's scripts skips `dead-script-ref` and lets the owning repository enforce it.

---

## Shared public-docs lint

```bash
npx --no-install neo-agent-skills-public-docs --spoke neomjs/devindex
```

Default-deny publish lint for public spokes. `docs/public-manifest.json` names every guide the hub may publish, failing closed on anything that must not publish:

- **Structure:** `schema`, `spoke` (must equal `--spoke`), `treeFile`, `entries`, and one mount shape (`treeMount` creates `/learn/<treeMount.id>/<leaf id>`; `treeMounts` mounts spoke folders at `/learn/<leaf id>`). Tree leaves and entries match 1:1, each file is a normalized `learn/<leaf id>.md`, and each route is unique.
- **Content of every admitted guide:** no real host path, no private-repository identifier, no forbidden term, and no relative link outside code missing the admitted set.
- **Optional fields:** `excludedDirs` lists record directories under `learn/` that no entry may name. `sourceLinkRoots` lists repository directories a guide may link into (targets must be git-tracked; name only roots the hub's link rewriters map back to the spoke — today the Brain's `ai/`, with all other roots mapped to `neomjs/neo`).

Forbidden terms (client names) pass comma-separated via `NEO_PUBLIC_DOCS_FORBIDDEN_TERMS`, never in a committed file. Findings report only the term's list index, and the summary prints how many terms were checked. Exits `0` on pass, `1` on findings, and `2` on usage errors or source links that cannot be checked outside a git checkout.

---

## Shared PR-review check

```bash
npx --no-install neo-agent-skills-pr-review-body --envelope review.json --json --comment-file comment.md
```

```js
import {judgeReview} from 'neo-agent-skills/pr-review-policy';
```

Brain's `manage_pr_review` checks agent reviews before posting. Its deployed checks can lag this package. The `.github/workflows/reusable-pr-review.yml` workflow checks submitted and edited reviews, including those posted through the GitHub UI or CLI. A failure produces a red `Review body` check and one corrective comment, updated in place. The check is advisory because a new head has no result until the next review.

The policy ships beside the templates it enforces, so one release carries both. Diagnostics name at most one missing anchor and never a structural one. Exits `0` on pass or on a non-agent review, `1` on a policy failure, and `2` on a malformed envelope.

In a full class audit, trace one real change on the host-file line (`clean: selection → setData → bound label`). For a fix required in this PR, name the matching action (`RA-1`) in a request for changes. A non-class review may mark the audit N/A on its own or in the collapsed group.

For verified debt that survives the repair, put evidence and `escalated: #81 @neo-maintainer` on the same finding, substituting the real issue and responsible maintainer. Use the class audit's host-file line or Findings. A route elsewhere (micro debt line, Challenge or ARCH_ALIGNMENT) is checked too. A note alone cannot carry it. Mark speculative ideas as hypotheses. A score alone triggers no check.

For these explicit routes the read-only job checks up to 20 distinct issues in the PR repository and the PR's closing references in one query. A closed issue, a PR or a ticket that closes with the change fails. Missing or partial observations are unverified. A local replay needs the same `debtRepository` result in its envelope. The reviewer checks that the issue actually covers the finding and the named maintainer owns the follow-up.

---

## Shared approval-freshness guard

```bash
npx --no-install neo-agent-skills-approval-freshness \
  --head <head-sha> --base <base-sha> --reviews-file reviews.json \
  --author-login <login> --author-association <assoc> [--roster roster.mjs] \
  [--generated-paths '[]'] [--cwd <dir>] \
  [--json] [--advisory] [--summary-file summary.md]
```

```js
import {judgeApprovalFreshness} from 'neo-agent-skills/approval-freshness';
```

GitHub keeps an earlier `APPROVED` review green after subsequent pushes invalidate it. This guard resolves formal reviews (`APPROVED`, `CHANGES_REQUESTED`, `DISMISSED`; `COMMENTED` never supersedes) per reviewer by `(submitted_at, id)`, counts only approvals from eligible repository-team reviewers (`OWNER`, `MEMBER`, `COLLABORATOR`), and passes when **any** active eligible approval covers `--head` (`--base` is the base branch's live tip, never `pull_request.base.sha`):

| code | outcome / Check Run | meaning |
|---|---|---|
| `NO_ACTIVE_APPROVAL` | `pass` / `success` | no eligible reviewer (`OWNER`, `MEMBER`, `COLLABORATOR`) currently holds an active approval |
| `APPROVED_CURRENT` | `pass` / `success` | an active eligible approval matches `--head` directly (same-head PR body edits stay valid) |
| `APPROVED_MECHANICAL_BASE_UPDATE` | `pass` / `success` | the unique `merge-base(base, approved)` is an ancestor of, or equal to, the unique `merge-base(base, head)` (`git merge-base --all` yields one commit for each and `git merge-base --is-ancestor` holds), and `git merge-tree --write-tree` of `merge-base(base, head)` and an active eligible approved commit matches `--head` with zero differing files (covering rebase, base merge, squash, amend on the same or newer fork point, binary files, and clean merges regardless of who pushed); `--generated-paths` exemptions apply to team authors only |
| `STALE_APPROVAL_CONTENT_CHANGED` | `stale` / `neutral` | no active eligible approval matches `--head` or merges cleanly to it from the same or newer fork point (head forked from an older or diverged base commit, content or docs edits, moved lines, binary edits, merge-commit edits, non-exempt merge conflicts, or outsider edits to `--generated-paths`) |
| `STALE_APPROVAL_UNVERIFIABLE_DELTA` | `stale` / `neutral` | approved, base, or head commit is missing or unreachable (including a failed live base-tip fetch), `merge-base --all` yields more than one fork point for either `--head` or the approved commit, fork-point ancestry is undecidable, or `merge-base` / `merge-tree` / `diff` failed |
| `REVIEWS_TRUNCATED` | `error` / exit `2` | review pagination was truncated; fails closed |

**Recorded non-code disposition:** same-head PR body edits (`commit_id === headSha`) stay `APPROVED_CURRENT`; docs-only commit pushes (`README.md`, `*.md`) invalidate as `STALE_APPROVAL_CONTENT_CHANGED` because commits carry unreviewed repo content. `--generated-paths` applies to team authors only (`OWNER`, `MEMBER`, `COLLABORATOR`, or `--roster`), because an outsider's lockfile is content.

**Exit codes:** `0` on `pass` (or `stale` with `--advisory`), `1` on `stale` in strict mode, `2` on invalid CLI args, invalid SHAs, malformed JSON, or `REVIEWS_TRUNCATED`. Stale summaries always include the withdrawal reminder (`Re-review the new head, submit CHANGES_REQUESTED, or open a PR comment line with [MERGE_HOLD] / [RE_REVIEW_HOLD]`).

**Two CI layers (zero deadlocks, zero consumer permission cliff):**

1. **Layer 1 — Advisory baseline step (`.github/workflows/reusable-pr-baseline.yml`):** runs inside `PR baseline` under existing read-only grants (`contents: read`, `pull-requests: read`; no new jobs), resolves `--base` from the base branch's live tip (`refs/heads/<base.ref>`, failing closed as `STALE_APPROVAL_UNVERIFIABLE_DELTA` on fetch failure), fetches every unique eligible approved commit SHA read-only, emits `::warning title=Approval freshness::…`, and appends the summary when stale without turning `PR baseline` red.
2. **Layer 2 — Self-clearing Check Run (`.github/workflows/reusable-pr-approval-freshness.yml`):** opt-in reusable workflow callable from `pull_request_target`, `pull_request`, and `pull_request_review` (`contents: read`, `pull-requests: read`, `checks: write`). Never runs `actions/checkout` — reads git history solely inside a bare repository under `runner.temp` (resolving `--base` from `refs/heads/<base.ref>`, failing closed as `STALE_APPROVAL_UNVERIFIABLE_DELTA` on fetch failure, and fetching every unique eligible approved commit SHA), making it safe under `pull_request_target`. Publishes Check Run `Approval freshness` with `neutral` on stale and `success` on fresh/mechanical/no-approval (clearing immediately on re-review with no push), falling back to `$GITHUB_STEP_SUMMARY` on HTTP 403 read-only events.
