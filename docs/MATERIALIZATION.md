# Materialization, `AGENTS.md`, Versioning & Authority

Reference manual for consuming `neo-agent-skills` as a versioned npm dependency, generating `AGENTS.md`, and releasing updates across the `neomjs` organization.

---

## How it reaches a repository

Consuming repositories **depend on this package**; they never carry a copy of `.agents/skills/` or `.claude/skills/`.

```bash
npm install --save-dev neo-agent-skills
```

Run the materializer from `postinstall`:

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

The shapes differ on purpose. The manifest may opt a skill out of the Claude façade (`claudeSymlinkRequired: false`), and **you cannot opt a skill out of a directory symlink** — so the neutral surface links the tree and the façade links each skill. Git-ignore both paths; a tracked entry under either is a shadow copy, which is the thing this package exists to make unnecessary.

**Entries of your own stay.** The materializer removes and replaces only links that point into this package. An untracked file, directory or link of the consumer's own in either folder is kept, and the run names it. Where `.agents/skills` holds one, the tree is linked skill by skill beside it, because a directory link cannot stand beside other entries. Four cases are refused before anything is written: an own entry that carries the name of a projected skill, a folder that is itself a link to somewhere else, a folder in which git tracks files, and `.claude` linked to `.agents` under a projection that puts different skills on the two surfaces (one directory holds one set of links).

### Audience projections (`--audience`)

- **App workspaces (`--audience app`):** `neo-agent-skills-materialize --audience app` (and `--check --audience app`) links only the skills whose manifest row lists `app` (`context-recovery`, `neo-app-authoring`, `neural-link`, and `upstream-skill-feedback`). Both surfaces become per-skill links so a directory link never exposes the maintainer corpus. `neo-app` passes the flag from the workspaces it creates; the audience is declared by the caller, never inferred. A row without `audiences` serves maintainers, so the projection without the flag is unchanged. The matching instruction file comes from `neo-agent-skills-agents-md --repo neo-app-workspace --audience app`.
- **Outside contributors (`--audience contributor`):** `neo-agent-skills-materialize --audience contributor` (and the matching `--check`) projects `unit-test`, `pull-request`, `identity-firewall`, and `upstream-skill-feedback` on both surfaces. It grants no institutional review role. Print its on-demand guidance with `neo-agent-skills-agents-md --repo neo --audience contributor`; stdout configures nothing and is not a tracked contributor instruction variant.
- **Any repository (`--audience standalone`):** `neo-agent-skills-materialize --audience standalone` (and the matching `--check --audience standalone`) creates per-skill links on both surfaces for exactly the union of the four universal plugin bundles. It leaves Neo.mjs-specific and other maintainer-only skills outside the projection. Existing app and contributor audiences and the bare maintainer command are unchanged.

### Consumer updates

Maintainer pull requests bump this package's version and publish on merge. Dependabot pull requests and pull requests from forks retain the package version and run validation without publishing or tagging; the next maintainer release carries them (see [Authority](#authority)). Consumers update the dependency like any other — freshness is whatever npm already tells you (`npm outdated`, Dependabot), with no bespoke lag gate.

---

## The check that matters

```bash
npx neo-agent-skills-materialize --check
```

Run it in consumer CI. It answers the questions this transport leaves open: **did both projections happen, and does every link point where it should?** Existence is not correctness — a link resolving to the wrong skill resolves.

It can silently not happen:

- `npm ci --ignore-scripts` skips `postinstall` *and* `prepare`, and is deliberate practice in several `neomjs` workflows — that yields a resolved dependency and zero reachable skills.
- **`npm install <pkg>` does not run your `postinstall`; a bare `npm install` does.** So the command that bumps this dependency leaves the links stale until the next install. `--check` is what turns that from silent into loud.

---

## Generated `AGENTS.md`

```bash
npx --no-install neo-agent-skills-agents-md --repo neo,neo-agent-brain --out AGENTS.md
```

```js
import {generate} from 'neo-agent-skills/agents-md';

const {text} = generate({audience: 'maintainer', repos: ['neo', 'neo-agent-brain']});
```

The instructions a seat loads every turn are composed from `agents-md/sections/`. Each section declares the repositories and audience (`maintainer`, `contributor`, or `app`) it applies to; nothing is inferred. A set of repositories composes one file, with every section once, in source order, when any repository in the set declares it. A peer working in several repositories loads that one file and keeps each repository's own rules.

An optional comma-separated `skills:` declaration on a section drives the emitted workflow links. Only included sections contribute dependencies; links are deduplicated in declaration order, and a section with an empty body contributes its links without emitting a prose block. Every named skill must exist in the manifest and admit the selected audience (omitted membership means `maintainer`). This is section metadata, not an extra `SKILL.md` router field.

Both callers refuse unknown/ineligible skill dependencies, undeclared repositories/audiences, duplicate numbered rules, and output over **23,800 bytes**, before emitting or replacing output. The bin writes `--out`, or stdout. The import writes nothing: Fleet puts the text into each seat's harness home with its own safe write.

### Pointer mode (`--pointer`)

A consumer that keeps `AGENTS.md` as a pointer in git adds `--pointer`:

```bash
npx --no-install neo-agent-skills-agents-md --repo devindex --out AGENTS.md --pointer
```

Git then holds the three-line pointer, and the working copy holds the rules. The consumer's `.gitattributes` routes the file through the filter (`/AGENTS.md filter=neo-agents-md`). `--pointer` registers that filter (a clean command, a `cat` smudge, required) before it writes, and lets the index re-read the file afterwards, so `git status` stays clean. The pointer names the first repository of `--repo`. Required means a clean command that cannot run makes git refuse the file, never store the rules. A tool that needs to tell the pointer from the rules imports its marker:

```js
import {POINTER_MARKER, pointerFor} from 'neo-agent-skills/agents-md/pointer';
```

---

## What is in the package

| path | what |
|---|---|
| `.agents/skills/` | the substrate — skills plus `skills.manifest.json` and its schema |
| `agents-md/` | composable `AGENTS.md` sections |
| `scripts/materialize-harness-skills.mjs` | the `postinstall` linker and its `--check` arm |
| `scripts/generate-agents-md.mjs` | the `AGENTS.md` generator (`./agents-md`) and its bin |
| `scripts/agents-md-pointer.mjs` | the `AGENTS.md` pointer and its git filter (`./agents-md/pointer`) |
| `scripts/check-ticket-archaeology.mjs` | the portable comment/JSDoc archaeology guard |
| `scripts/check-npm-overrides.mjs` | the portable stale-`overrides` guard |
| `scripts/check-substrate-size.mjs` | the portable per-turn substrate byte-budget guard |
| `scripts/check-secrets.mjs` | the portable credential guard |
| `scripts/check-pr-body.mjs` | the PR-body hygiene guard (`./pr-body`) |
| `scripts/check-pr-review-body.mjs` | the agent PR-review policy (`./pr-review-policy`) and its bin |
| `scripts/check-ticket-body.mjs` | the issue design-authority guard |
| `scripts/check-guides.mjs` | the `learn/` guide lint |
| `scripts/check-public-docs.mjs` | the spoke public-docs publish lint |
| `scripts/check-commit-authorship.mjs` | the commit-authorship and closing-keyword guard |
| `scripts/check-discussion-fidelity.mjs` | the Discussion graduation inventory fidelity check |
| `scripts/check-workflow-concurrency.mjs` | the GitHub Actions workflow concurrency guard |

The manifest governs **projection**: a skill declaring `claudeSymlinkRequired: false` is a declared opt-out and is correctly absent from `.claude/skills/`. Per-skill links rather than one directory link, because a skill cannot be opted out of a directory symlink.

---

## Versioning

The package follows semantic versioning from 1.0.0. Its public contract is whatever a consumer relies on:

- the skill names, their `.agents/skills/<name>/` paths, and the projection the manifest declares;
- the bins and their flags (`neo-agent-skills-materialize`, `neo-agent-skills-agents-md`, the `check-*` guards);
- the reusable workflows and their inputs, called at `@vX.Y.Z`.

A maintainer pull request picks its bump by what changes for a consumer:

- **major:** it removes or renames a skill, bin, flag, workflow input, or projected path, or a guard newly fails a consumer that passed before;
- **minor:** it adds or changes a rule, section, skill, check, or option that consumers pick up without changing anything;
- **patch:** it corrects text or code without changing what any rule or check decides, such as a typo, a broken link, or a wrong path.

A release carries every commit merged since the last tag, Dependabot's and forks' included, so its bump covers all of them. `scripts/check-version-bump.mjs` checks that a maintainer's version is new and that Dependabot and forks keep the base version. The pull request body names which part it bumps, and why.

---

## Authority

Skills are authored on `dev`:

- maintainer pull requests bump `package.json`; Dependabot and forks keep the base version (`scripts/check-version-bump.mjs`);
- all three run validation; `.github/workflows/publish.yml` classifies the exact merged PR's origin (`originOf` in `scripts/release-origin.mjs`: `dependabot`, `fork`, or `maintainer`), so a human merging Dependabot or a fork cannot turn it into a release;
- maintainer merges publish through npm trusted publishing and push `v<version>`; Dependabot and fork merges do neither;
- Dependabot brings each new release to every consumer.

### Dependabot auto-merge

**A repository's Dependabot pull requests merge themselves.** Its caller of `.github/workflows/reusable-dependabot-automerge.yml` hands every pull request Dependabot opens to GitHub's auto-merge, majors included, unless the caller narrows `dependency_allow_list` or `update_types`.

Before arming, the workflow reads the repository live: *Allow auto-merge* on, at least one required status check in the base branch's rulesets, and the head still the admitted commit. A failed read turns the run red and arms nothing. GitHub then merges once the **required** checks pass, so the ruleset decides what green means. Each later event decides again, and a commit sent by another account takes the arming back, so a fix a peer pushes never merges this way. No agent merges: critical gate 1's `machine_merge` line names this one machine path. The operator sets *Allow auto-merge* and the ruleset's required checks per repository. Setting the repository variable `NEO_AUTOMERGE_DEPENDABOT=off` stops new armings and takes each armed one back at its next event.

Dependabot changes to shipped dependency declarations or reusable workflows are included in the next maintainer release. Lock-only updates refresh repository validation; consumers resolve dependencies through their own lockfiles.

The version is written once, in `package.json`, and read everywhere else. **The package version, the registry tarball integrity, and the consumer's lockfile are the revision authority.** There is no receipt file; an earlier design used one to police byte-copies across repositories, and both the copies and the receipt are gone.

Contract: [neomjs/neo#17798](https://github.com/neomjs/neo/issues/17798) · graduated from [D#17756](https://github.com/neomjs/neo/discussions/17756).
