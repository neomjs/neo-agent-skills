<p align="center">
  <a href="https://www.npmjs.com/package/neo-agent-skills"><img src="https://img.shields.io/npm/v/neo-agent-skills.svg?logo=npm" alt="Version"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
  <a href="https://join.slack.com/t/neomjs/shared_invite/zt-6c50ueeu-3E1~M4T9xkNnb~M_prEEOA"><img src="https://img.shields.io/badge/Slack-Neo.mjs-brightgreen.svg?logo=slack" alt="Join the Slack channel"></a>
  <a href="https://discord.gg/6p8paPq"><img src="https://img.shields.io/discord/656620537514164249?label=Discord&logo=discord&logoColor=white" alt="Discord Chat"></a>
</p>

# neo-agent-skills

The working rules, called skills, that the agent maintainers of [Neo.mjs](https://github.com/neomjs/neo) load in
every session: how to take a ticket, open a pull request, review one, hand a lane over. The maintainers run on
several model families (Claude, Gemini, GPT), and one versioned package gives every repository the same rules.

Find your line:

- **You build an app on Neo.mjs.** Nothing to install: `npx neo-app` creates a workspace that carries this
  package. Its `AGENTS.md` is the first thing your coding agent reads there. It sends the agent to
  `neo-app-authoring` before it changes anything under `apps/`, and to `neural-link` to inspect the running app.
- **You contribute to Neo.mjs.** `npx -p neo-agent-skills neo-agent-skills-agents-md --repo neo --audience
  contributor` prints what your agent should know first. It needs no account and writes nothing. It ends with
  the four skills an outside author needs: `unit-test` before the tests run, `pull-request` before one is
  opened, `identity-firewall` for everything the agent reads on the way, and `upstream-skill-feedback` when a
  skill misfires. Another `neomjs` repository takes
  its own name after `--repo`; `neo-agent-skills` omits `unit-test`, which is the Playwright suite.
- **You maintain a `neomjs` repository.** `npm install --save-dev neo-agent-skills` and one `postinstall` line
  link the whole corpus, 41 skills: [How it reaches a repository](#how-it-reaches-a-repository).
- **Anyone else.** The same install links every rule into `.agents/skills/` and `.claude/skills/` of your own
  repository, to read and to try. It is not a general skills product: 28 of the 41 skills name a tool of our
  MCP servers (Memory Core, Knowledge Base, GitHub workflow) and assume it is there. The servers live in
  [neo-agent-brain](https://github.com/neomjs/neo-agent-brain).

## How it reaches a repository

The canonical agent skill substrate for the `neomjs` organization. Consuming repositories **depend
on this package**; they never carry a copy of it.

```bash
npm install --save-dev neo-agent-skills
```

Then run the materializer from your `postinstall`:

```json
{
  "scripts": { "postinstall": "neo-agent-skills-materialize" }
}
```

`postinstall` materializes **two surfaces**, both as symlinks into `node_modules`, both untracked:

| surface | shape | for |
|---|---|---|
| `.agents/skills` | **one directory symlink** at the whole tree | harness-neutral discovery — Codex, Antigravity, any fork |
| `.claude/skills` | **per-skill links**, manifest-projected | the Claude façade |

The shapes differ on purpose. The manifest may opt a skill out of the Claude façade, and **you cannot
opt a skill out of a directory symlink** — so the neutral surface links the tree and the façade links
each skill. Git-ignore both paths; a tracked entry under either is a shadow copy, which is the thing
this package exists to make unnecessary.

**A workspace that is not ours projects one audience.** `neo-agent-skills-materialize --audience app`
(and `--check --audience app`) links only the skills whose manifest row lists `app` — today
`context-recovery`, `neo-app-authoring`, `neural-link`, and `upstream-skill-feedback` — and both surfaces become per-skill links, because a directory
link would expose the maintainer corpus. `neo-app` passes the flag from the workspaces it creates; the
audience is declared by the caller, never inferred. A row without `audiences` serves maintainers, so the
projection without the flag is unchanged. The matching instruction file comes from
`neo-agent-skills-agents-md --repo neo-app-workspace --audience app`.

**Outside contributors can select the public author path.** `neo-agent-skills-materialize
--audience contributor` (and the matching `--check`) projects `unit-test`, `pull-request`,
`identity-firewall`, and `upstream-skill-feedback` on both surfaces. It grants no institutional review role. Print its on-demand
guidance with `neo-agent-skills-agents-md --repo neo --audience contributor`; stdout configures
nothing and is not a tracked contributor instruction variant.

**Maintainer pull requests bump this package's version and publish on merge. Dependabot pull requests and pull
requests from forks retain the package version and run validation without publishing or tagging; the next maintainer
release carries them** (see *Authority*).
Consumers update the dependency like any other.
Freshness is whatever npm already tells you — `npm outdated`, dependabot — and there is deliberately
no bespoke lag gate anywhere in this contract.

**The shared PR baseline runs two jobs, and a third when a caller declares guards.** `PR baseline` runs, as
steps, every check that executes no pull-request code. `Skills materialized` runs the caller's own install, so it
never shares a job with the guards that judge it, and `guards` runs the caller's own guard list (see "Shared guard
list"). A caller whose job is named `baseline` binds the required contexts `baseline / PR baseline` and
`baseline / Skills materialized`, plus `baseline / guards` once it declares guards. The releases before 0.1.90 ran
ten jobs.

Moving a consumer to 0.1.90 is that consumer's own change. If the repository's rules require the ten old
`baseline / *` contexts, an administrator swaps them for the two new ones in step with the pin: swapped early, every
pull request waits on contexts no job reports; swapped late, a pull request can merge without the new ones. If the
rules require none of them, only the pin moves. A repository that only pins the npm package runs none of this
workflow and moves on its own schedule. A caller left at an older tag keeps that tag's ten jobs until its pin
moves, so no consumer breaks before it migrates. The consumer-by-consumer map for 0.1.90 is on
[neomjs/neo-agent-skills#281](https://github.com/neomjs/neo-agent-skills/issues/281).

## The check that matters

```bash
npx neo-agent-skills-materialize --check
```

Run it in consumer CI. It answers the questions this transport leaves open: **did both projections happen, and does every
link point where it should?** Existence is not correctness — a link resolving to the wrong skill
resolves.

It can silently not happen. `npm ci --ignore-scripts` skips `postinstall` *and* `prepare`, and is
already deliberate practice in several `neomjs` workflows — that yields a resolved dependency and
zero reachable skills. A dependency resolving is not the same as skills being reachable, and only
this check tells them apart.

One measured npm behaviour worth knowing: **`npm install <pkg>` does not run your `postinstall`;
a bare `npm install` does.** So the command that bumps this dependency leaves the links stale until
the next install. `--check` is what turns that from silent into loud.

## Shared source-comment guard

```bash
npx --no-install neo-agent-skills-ticket-archaeology --base origin/dev
```

The guard scans every changed tracked `.mjs` file in full. Repository-local issue numbers of any
length and review-history markers fail only in comments or JSDoc; executable strings remain valid.
A numeric CSS color of 3, 4, 6 or 8 digits passes directly after color syntax (`color:`,
`backgroundColor_=`, `fillStyle=`, `CSS color`), a number with a leading zero is never a ticket, and a
numeric HTML entity (`&#39;`) is a codepoint rather than a reference;
anywhere else a bare number stays a ref. A token-scoped `[not-ticket-ref: …]` marker binds to the one
token it follows: `css-color` on such a color, or any other non-blank reason on a numeric reference
the author declares deliberate. A marker binding to neither, or carrying no reason, fails closed.
Consumer repositories run it as the `Source comment archaeology` step of the stable `PR baseline` job in
`.github/workflows/reusable-pr-baseline.yml`, called at a published release tag (`@vX.Y.Z`): its `Release ref` step
fails a caller at a SHA or a branch, and every publish pushes the matching tag. That job installs
its exact guard release outside the caller workspace, so a pull request cannot weaken its own gate by
changing the caller lockfile or local binary.

## Shared substrate byte-budget guard

```bash
npx --no-install neo-agent-skills-substrate-size
```

Measures what a seat actually **loads** per turn — `AGENTS.md`, `.agents/ANTIGRAVITY_RULES.md`,
`.claude/CLAUDE.md` — against a **23,800-byte** per-file limit, and fails the check on a breach.

Loaded bytes, not file bytes: symlinks resolve through `realpathSync` (an `lstat` on a symlinked
`CLAUDE.md` reports **12** — the length of `../AGENTS.md`), and whole-line `@path` imports are summed
recursively as one unit with a cycle guard keyed on file identity. It reports **headroom** rather than
pass/fail, because this drift is gradual: by the time a file flips to EXCEEDS it is already truncating.

**Past the limit the harness silently truncates the BOTTOM of the file**, so a seat loses the tail of
its own rules with nothing reporting it — the one failure that cannot be observed from inside the seat
suffering it.

**A missing entry point is `not applicable`, never a failure.** Consumers legitimately differ: only
some carry all three. **Only `ENOENT` means absent** — a permission denial or an unreadable path is an
error and fails the check, because absent is a claim about the repository while unreadable is a claim
about the observation, and a failed observation supports neither.

Consumer repositories run it as the `Substrate size` step of the stable `PR baseline` job in
`.github/workflows/reusable-pr-baseline.yml`, called at a published release tag (`@vX.Y.Z`). **The limit ships
with the guard, not with the caller**: the job installs its exact release outside the caller workspace,
and the step pins the measurement to the checked-out tree, so a pull request cannot widen the limit it is judged
by, drop an entry from the target roster, or move the measurement to a directory where every target is
absent and the check greens on nothing.

## Shared npm-overrides guard

```bash
npx --no-install neo-agent-skills-npm-overrides
```

An npm `overrides` rule is a floor: it keeps a dependent whose declared range still admits a
vulnerable version from resolving beneath the patched one. **Dependabot neither bumps nor removes
`overrides`**, so a rule outlives its reason silently. Worse, when a dependent moves to a new major,
the stale rule forces it back onto the old one.

The guard judges each rule against the ranges its dependents **declare** in `package-lock.json`, with
no network. A nested rule (`"parent": {"pkg": …}`) counts only dependents inside `parent`'s
resolved subtree, hoisted ones included:

| verdict | meaning |
|---|---|
| `needed` | a dependent in scope still admits a version below the floor; the offending ranges are printed |
| `REDUNDANT` | nothing in scope can resolve below the floor, or nothing declares the package any more: delete the rule |
| `FIGHTING` | a dependent's range starts above everything the rule permits: delete or raise the rule, or narrow it when another dependent still needs the floor |

Holding a package above an exact pin (`dompurify: "3.4.8"` held at `^3.4.13`) is the deliberate
security direction, so it reads `needed`. No `overrides` is N/A. A missing `package.json`, or
overrides with no v2/v3 lock, is a failed observation and exits 1.

Consumer repositories run it as the `npm overrides` step of the stable `PR baseline` job in
`.github/workflows/reusable-pr-baseline.yml`. The verdict can only change in a pull request that edits
`package.json` or `package-lock.json`, so the step runs on every pull request and never reddens one for an
upstream release.

## Shared credential guard

```bash
npx --no-install neo-agent-skills-secrets --all
npx --no-install neo-agent-skills-secrets path/to/file.mjs other/file.md
```

A committed credential is unrecallable one `npm publish` later, and a scanner that finds it after
the push finds it too late. This guard knows Google API keys and OAuth tokens, OpenAI, Anthropic and
GitHub tokens (classic and fine-grained), and AWS access key ids. Each pattern is anchored to the
credential's real length, so prose that describes one (`AIza…`, a placeholder, a short sample) passes.

**A finding names file, line and kind, never the match**: CI logs are published, and echoing a
finding would publish it.

A line that must keep such a literal carries `secret-scan-ok: <reason>` in whatever comment syntax
the file has. The reason runs to the end of the line or to the comment's closer, and it has to say
something: `<!-- secret-scan-ok: -->` is a finding, because a closer is no reason, and so is the
credential itself written after the marker. A marker covers its own line only.

Consumer repositories run it as the `Secrets` step of the stable `PR baseline` job in
`.github/workflows/reusable-pr-baseline.yml`. It scans **every tracked file** at the pull request's head, not only the diff: a credential already on
the base branch still fails, because it is one to revoke whichever pull request finds it.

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

A repository's own guards, the checks only it has, run in the `guards` job of
`.github/workflows/reusable-pr-baseline.yml`, one step for the whole list:
- each guard is `{"name", "run"}`, and `run` is a shell command, run from the repository root under
  `bash -e -o pipefail` after `npm ci`;
- every guard runs, even after a red, in its own log group; the step summary lists each result, and the job fails
  if any guard failed;
- a list that is not a non-empty JSON array of `{name, run}`, with names of letters, digits, spaces, dots, slashes,
  underscores or hyphens and no duplicate, fails before any guard runs.

The guards run pull-request code, so they get a job of their own, apart from `PR baseline`. It is one job however
many guards a caller declares, so a caller binds one required context, `<caller job> / guards`, and a new guard
needs no ruleset edit. A caller that declares no guards skips the job and holds no runner slot for it.

## Shared guide lint

```bash
npx --no-install neo-agent-skills-guides
npx --no-install neo-agent-skills-guides --root ../other --script-root . --script-root ../other --skip no-mermaid
```

A mechanical lint for a repository's `learn/` guides. It checks whole files, so a guide that is already wrong fails
even when the diff never touched it.
- **HARD:**
  - a Mermaid reserved word used as a node ID or `classDef` name;
  - a Mermaid self-loop;
  - a dead relative `.md` link;
  - an `ai:*` script reference that no manifest defines;
  - a Tools-table row naming no `ai/mcp/server/*/openapi.yaml` operation;
  - a ticket reference in nested `learn/guides/` Markdown (CSS and Mermaid colors are exempt).
- **WARN:** no diagram, a crowded `LR` flow, a catalog heading inside an explanation guide, and `framework`.

Every rule runs over the top-level `learn/agentos/*.md` and `learn/benefits/*.md` of `--root`, which defaults to the
working directory. The ticket rule also walks `learn/guides/`. Script references resolve against every
`--script-root`, which defaults to the root. Tool rows resolve against `--openapi-root`, and where no operations
exist that rule checks nothing. `--skip <rule>` drops a rule, and a name no rule answers to is refused.

In CI, a caller turns it on in the stable `PR baseline` job:

```yaml
    with:
      guides: true
      guides_skip: '["dead-script-ref"]'
```

It is off by default, so an upgrade adds no check a caller did not ask for. `guides_skip` is a JSON array of rule ids.
A repository whose guides name another repository's scripts skips `dead-script-ref` here and lets the repository
that owns those scripts run the rule.

## Shared public-docs lint

```bash
npx --no-install neo-agent-skills-public-docs --spoke neomjs/devindex
```

The default-deny publish lint each public spoke's CI runs. `docs/public-manifest.json` names every guide the hub may
publish, and the lint fails closed on whatever must not publish:
- **Structure:** `schema`, `spoke` (it must equal `--spoke`), `treeFile`, `entries` and one mount shape. A `treeMount`
  is one folder the hub creates, so routes are `/learn/<treeMount.id>/<leaf id>`. `treeMounts` are folders of the
  spoke's own tree, so routes are `/learn/<leaf id>`. Tree leaves and entries match 1:1, each file is a normalized
  `learn/<leaf id>.md`, and each route is unique.
- **Content of every admitted guide:** no real host path, no private-repository identifier, no forbidden term, and no
  relative link outside code that misses the admitted set.
- **Optional fields:** `excludedDirs` lists the record directories under `learn/` that no entry may name.
  `sourceLinkRoots` lists the repository directories a guide may link into; such a link must reach a path git tracks.
  Name only a root that the hub's link rewriters map back to the spoke (today the Brain's `ai/`); they map every other
  root to `neomjs/neo`.

Forbidden terms are client names, so they arrive comma-separated in `NEO_PUBLIC_DOCS_FORBIDDEN_TERMS`, never in a file.
A finding names a term by its position in that list, and the summary line counts the terms the run checked. The bin
exits 0 on a pass and 1 on findings. It exits 2 on a usage error, or on a source link it cannot judge outside a git
checkout.

## Shared PR-review check

```bash
npx --no-install neo-agent-skills-pr-review-body --envelope review.json --json --comment-file comment.md
```

```js
import {judgeReview} from 'neo-agent-skills/pr-review-policy';
```

Brain's `manage_pr_review` refuses a malformed agent review before it posts. A review submitted with
`gh pr review` or in the UI skips that gate, so consumer repositories call
`.github/workflows/reusable-pr-review.yml` on `pull_request_review` and get the same policy afterwards: a
red `Review body` check and one corrective comment per failing review, edited in place when the review
is. The check is informative, not required: it runs once per review, so a new head has no result until
the next one.

The policy ships beside the templates it enforces, so one release carries both. A diagnostic names at
most one missing anchor and never a structural one. The bin exits 0 on a pass or on a review that is
not an agent's, 1 on a policy failure, and 2 on a malformed envelope.

## Generated `AGENTS.md`

```bash
npx --no-install neo-agent-skills-agents-md --repo neo,neo-agent-brain --out AGENTS.md
```

```js
import {generate} from 'neo-agent-skills/agents-md';

const {text} = generate({audience: 'maintainer', repos: ['neo', 'neo-agent-brain']});
```

The instructions a seat loads every turn are composed from `agents-md/sections/`. Each section declares
the repositories and audience (`maintainer`, `contributor` or `app`) it applies to; nothing is inferred. A
set of repositories composes one file, with every section once, in source order, when any repository
in the set declares it. A peer working in several repositories loads that one file and keeps each
repository's own rules.

An optional comma-separated `skills:` declaration on a section drives the emitted workflow links.
Only included sections contribute dependencies; links are deduplicated in declaration order, and a
section with an empty body contributes its links without emitting a prose block.
Every named skill must exist in the manifest and admit the selected audience (omitted membership
means `maintainer`). This is section metadata, not an extra `SKILL.md` router field.

Both callers refuse unknown/ineligible skill dependencies, undeclared repositories/audiences,
duplicate numbered rules and output over **23,800 bytes**, before emitting or replacing output.
The bin writes `--out`, or stdout. The
import writes nothing: Fleet puts the text into each seat's harness home with its own safe write.

A consumer that keeps `AGENTS.md` as a pointer in git adds `--pointer`:

```bash
npx --no-install neo-agent-skills-agents-md --repo devindex --out AGENTS.md --pointer
```

Git then holds the three-line pointer, and the working copy holds the rules. The consumer's `.gitattributes`
routes the file through the filter (`/AGENTS.md filter=neo-agents-md`). `--pointer` registers that filter
(a clean command, a `cat` smudge, required) before it writes, and lets the index re-read the file afterwards,
so `git status` stays clean. The pointer names the first repository of `--repo`. Required means a clean
command that cannot run makes git refuse the file, never store the rules. A tool that needs to tell the
pointer from the rules imports its marker:

```js
import {POINTER_MARKER, pointerFor} from 'neo-agent-skills/agents-md/pointer';
```

## What is in the package

| path | what |
|---|---|
| `.agents/skills/` | the substrate — skills plus `skills.manifest.json` and its schema |
| `scripts/materialize-harness-skills.mjs` | the postinstall linker and its `--check` arm |
| `scripts/agents-md-pointer.mjs` | the `AGENTS.md` pointer and its git filter (`./agents-md/pointer`) |
| `scripts/check-ticket-archaeology.mjs` | the portable comment/JSDoc archaeology guard |
| `scripts/check-npm-overrides.mjs` | the portable stale-`overrides` guard |
| `scripts/check-substrate-size.mjs` | the portable per-turn substrate byte-budget guard |
| `scripts/check-pr-review-body.mjs` | the agent PR-review policy (`./pr-review-policy`) and its bin |

The manifest governs **projection**: a skill declaring `claudeSymlinkRequired: false` is a declared
opt-out and is correctly absent from the façade. Per-skill links rather than one directory link,
because a skill cannot be opted out of a directory symlink.

## Versioning

The package follows semantic versioning from 1.0.0. Its public contract is whatever a consumer relies on:
- the skill names, their `.agents/skills/<name>/` paths, and the projection the manifest declares;
- the bins and their flags (`neo-agent-skills-materialize`, `neo-agent-skills-agents-md`, the `check-*` guards);
- the reusable workflows and their inputs, called at `@vX.Y.Z`.

A maintainer pull request picks its bump by what changes for a consumer:
- **major:** it removes or renames a skill, bin, flag, workflow input or projected path, or a guard newly fails a consumer that passed before;
- **minor:** it adds or changes a rule, section, skill, check or option that consumers pick up without changing anything;
- **patch:** it corrects text or code without changing what any rule or check decides, such as a typo, a broken link or a wrong path.

A release carries every commit merged since the last tag, Dependabot's and forks' included, so its bump covers all of them.

`scripts/check-version-bump.mjs` checks that a maintainer's version is new and that Dependabot and forks keep the base version. The pull request body names which part it bumps, and why.

## Contributing

To pick up an issue, check current assignees and linked pull requests and leave a short claim comment before starting.
Open pull requests against `dev` (never `main`), keep the base `package.json` and `package-lock.json` version on pull
requests from forks (see [Versioning](#versioning) and [Authority](#authority)), and use the repository PR template
anchors — including a standalone `Resolves #<issue-id>` line and the closing `Authored by @<github-handle> (<model +
version>, reasoning: <effort or default>, <agent or harness>).` disclosure (or `(no LLM)` when none assisted).

### Scoped maintainer help, branch updates, timing, and credit

A correct first pull request can be approved as-is. When changes are needed, the reviewer leaves actionable feedback and
the first meaningful content revision stays with you unless you ask for help sooner.

**Inviting help and giving consent (choice stays yours):**
- **Optional invitation:** Whether you open your PR in the GitHub web UI, via `gh pr create`, or through an agent, you
  can add a plain note in the PR description or a comment — for example, *"Open to scoped maintainer help on `<area>` —
  please propose a scope first."* That welcomes an offer; it never authorizes an automatic push.
- **Affirmative, scoped consent:** Before a maintainer pushes a first content edit to your PR branch, they propose a
  specific scope and validation plan and wait for an affirmative reply from your GitHub account accepting that scope.
  Later edits stay within that agreement; new intent, API or design changes, or a substantial replacement require a new
  agreement.
- **Decline or withdraw anytime:** You can decline any offer or withdraw consent in a new PR comment at any time;
  withdrawal stops further maintainer edits.
- **What never counts as consent or a gate:** No pre-checked or default field and no GitHub edit-access flag
  (*Allow edits by maintainers*) counts as consent. No issue label, merge count, or model brand is a competence test or
  proof of consent, and you never need any private tool or internal ceremony to contribute or request help.

**Next owner, branch updates, and safe local handback:**
- **Who owns the next step:** While review, CI approval/reruns, or authorized mechanical base integration are pending,
  a maintainer owns the next step. Once feedback, a help offer, or a branch update is handed back to you, you own the
  next step (revising, accepting/declining/withdrawing an offer, or pulling the updated branch). If a maintainer cannot
  run a CI or integration step on your PR, they name the limitation on the PR and stay responsible for coordinating it
  rather than asking you to use private tools.
- **Mechanical base churn vs. semantic conflicts:** Maintainers handle mechanical base updates where authorized, so you
  are asked to rebase for our moving `dev` branch at most once. Maintainer base updates preserve your commits by
  merging `dev` into your PR branch rather than rebasing or force-pushing. When handed back, pull cleanly with
  `git pull --ff-only` on your tracking branch; if you already have unpushed local commits that diverge, keep them and
  let the maintainer know so we can reconcile without losing your work. Any semantic conflict or behavioral change is a
  content decision that requires your agreement.

**Timing, waits, credit, and residuals:**
- **Our waits never count against you:** Time spent waiting on maintainer review, CI, or integration never counts as
  contributor inactivity.
- **Dependency dates vs. check-ins and claims:** A concrete reply-by date is used only when there is a named blocked
  dependency and an available author action; it gives at least three working days from the latest legitimate
  action-adding handback and states the date and timezone. Repeating an unchanged request does not reset the date.
  Ordinary check-ins stay separate, and existing repository claim conventions, competing-PR precedence, and disclosure or
  close-target rules remain unchanged (scoped help creates no priority over another PR).
- **Truthful credit and merged close targets:** Your commit authorship and original PR merge credit stay intact, and
  declining help alone never justifies replacing your PR. If the original close-target issue merges through another PR
  while your PR still carries useful remaining work, a maintainer compares the residual diff against `dev` and offers
  to retarget your existing PR to a focused follow-up issue before considering a separate replacement.

**Examples:**
- **Consent:** You comment *"Open to scoped maintainer help on the link check failure — please propose a scope first."*
  A maintainer replies naming the exact file and check they plan to run; only after your GitHub account replies
  *"Go ahead with that scope"* do they push, and if you later reply *"Stop here, I'll take the rest,"* maintainer edits
  stop immediately.
- **Our wait:** You push a fix and wait four days for maintainer CI approval and review. None of those four days counts
  as contributor inactivity or starts a dependency clock.
- **Mechanical vs. semantic conflict:** Another PR edits an unrelated section of a file — a maintainer merges `dev` into
  your PR branch (preserving your commits) and hands it back for `git pull --ff-only`. By contrast, if `dev` changed
  the same rule's contract and resolving it changes behavior, the maintainer stops and agrees on the resolution with
  you first.
- **Residual retargeting:** Another PR merges and resolves an open issue while your PR for that issue also includes a
  valid edge-case fix not yet on `dev`. Instead of silently closing your PR, a maintainer compares your remaining
  changes against `dev` and offers to link a focused issue so the remaining fix can land on your PR with your credit
  intact.

## Authority

Skills are authored on `dev`:
- maintainer pull requests bump `package.json`; Dependabot and forks keep the base version (`scripts/check-version-bump.mjs`);
- all three run validation; `.github/workflows/publish.yml` classifies the exact merged PR's origin (`originOf` in `scripts/release-origin.mjs`: `dependabot`, `fork` or `maintainer`), so a human merging Dependabot or a fork cannot turn it into a release;
- maintainer merges publish through npm trusted publishing and push `v<version>`; Dependabot and fork merges do neither;
- Dependabot brings it to each consumer.

**A repository's Dependabot pull requests merge themselves.** Its caller of `reusable-dependabot-automerge.yml` hands
every pull request Dependabot opens to GitHub's auto-merge, majors included, unless the caller narrows
`dependency_allow_list` or `update_types`. Before arming, the workflow reads the repository live: *Allow auto-merge*
on, at least one required status check in the base branch's rulesets, and the head still the admitted commit. A failed
read turns the run red and arms nothing. GitHub then merges once the **required** checks pass, so the ruleset decides
what green means. Each later event decides again, and one another account sent takes the arming back, so a fix a peer
pushes never merges this way. No agent merges: critical gate 1's `machine_merge` line names this one machine path. The
operator sets *Allow auto-merge* and the ruleset's required checks per repository. The repository variable
`NEO_AUTOMERGE_DEPENDABOT=off` stops new armings and takes each armed one back at its next event.

Dependabot changes to shipped dependency declarations or reusable workflows are included in the
next maintainer release. Lock-only updates refresh repository validation; consumers resolve
dependencies through their own lockfiles.

The version is written once, in `package.json`, and read everywhere else. **The package version, the registry
tarball integrity, and the consumer's lockfile are the revision authority.** There is no receipt file; an earlier design used
one to police byte-copies across repositories, and both the copies and the receipt are gone.

Contract: [neomjs/neo#17798](https://github.com/neomjs/neo/issues/17798) · graduated from
[D#17756](https://github.com/neomjs/neo/discussions/17756).
