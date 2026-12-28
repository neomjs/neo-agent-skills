<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/neomjs/neo/dev/resources/images/logo/neo_logo_text_primary_dark.svg">
    <img height="44" src="https://raw.githubusercontent.com/neomjs/neo/dev/resources/images/logo/neo_logo_text_primary.svg" alt="Neo.mjs">
  </picture>
</p>

<h2 align="center">Battle-tested skills for coding agents</h2>

<p align="center">
  Adversarial PR review, pre-code issue verification, <code>/compact</code> recovery, and prompt-injection defense.<br>
  <b>Install in 10 seconds as Claude Code plugins or one npm package — works on any repository.</b>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/neo-agent-skills"><img src="https://img.shields.io/npm/v/neo-agent-skills.svg?logo=npm" alt="Version"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
  <a href="https://join.slack.com/t/neomjs/shared_invite/zt-6c50ueeu-3E1~M4T9xkNnb~M_prEEOA"><img src="https://img.shields.io/badge/Slack-Neo.mjs-brightgreen.svg?logo=slack" alt="Join the Slack channel"></a>
  <a href="https://discord.gg/6p8paPq"><img src="https://img.shields.io/discord/656620537514164249?label=Discord&logo=discord&logoColor=white" alt="Discord Chat"></a>
</p>

<p align="center">
  Proven on <a href="https://github.com/search?q=org%3Aneomjs+is%3Apublic+is%3Apr+is%3Amerged+merged%3A2026-11-01..2026-12-01+-author%3Aapp%2Fdependabot&type=pullrequests"><b>1,870 pull requests merged</b></a> ·
  <a href="https://github.com/search?q=org%3Aneomjs+is%3Apublic+is%3Aissue+is%3Aclosed+closed%3A2026-11-01..2026-12-01&type=issues"><b>2,002 issues closed</b></a>
  in one month across <b>Claude</b>, <b>Gemini</b>, and <b>GPT</b><br>
  <b>5 Claude Code plugins</b> (4 universal, 1 for Neo.mjs) · <b>42 skills</b> in one corpus · portable CLI &amp; CI guards<br>
  <sub>4 plugins run on any repo with <code>git</code> + <code>gh</code> alone · 29 of the 42 skills also integrate with <a href="https://github.com/neomjs/neo-agent-brain">Neo Agent Brain</a> MCP servers</sub>
</p>

---

## Install in 10 seconds

**Claude Code** (pick any plugin — zero MCP setup for the 4 universal plugins):

```bash
claude plugin marketplace add neomjs/neo-agent-skills
claude plugin install adversarial-pr-review@neomjs
```

**Codex · Antigravity · Gemini CLI · OpenCode · any repo** (symlinks `.agents/skills/` and `.claude/skills/` from `node_modules`):

```bash
npm install --save-dev neo-agent-skills
npx neo-agent-skills-materialize --audience standalone
```

The two commands link the skills of the four universal plugins from `node_modules` into `.agents/skills/` and `.claude/skills/`, and keep untracked entries of your own there.
A folder in which git tracks files is refused unchanged: this route cannot link beside committed skills yet.
You need Node 24 or newer, and both folders belong in `.gitignore`.

---

## Five plugins, built from real failures

| Plugin | Works on | What it stops | Bundled skills |
|---|---|---|---|
| [**`adversarial-pr-review`**](https://github.com/neomjs/neo-agent-skills/blob/dev/plugins/adversarial-pr-review/README.md) | Any repo | Green-CI rubber stamps, wrong-premise PRs, silently dropped ticket ACs | `pr-review`, `pull-request`, `tech-debt-radar` |
| [**`verify-before-code`**](https://github.com/neomjs/neo-agent-skills/blob/dev/plugins/verify-before-code/README.md) | Any repo | Implementing stale, duplicate, or wrong-layer GitHub issues and epics | `ticket-intake`, `ticket-create`, `epic-review` |
| [**`context-compaction-memory`**](https://github.com/neomjs/neo-agent-skills/blob/dev/plugins/context-compaction-memory/README.md) | Any repo | Amnesia after `/compact` and silent bottom-truncation of `CLAUDE.md` / `AGENTS.md` | `context-recovery`, `session-sunset`, `memory-mining`, `turn-memory-pre-flight` |
| [**`prompt-injection-firewall`**](https://github.com/neomjs/neo-agent-skills/blob/dev/plugins/prompt-injection-firewall/README.md) | Any repo | OWASP ASI01 goal hijack hidden in untrusted issues, PR comments, and web pages | `identity-firewall`, `peer-role` |
| [**`neomjs`**](https://github.com/neomjs/neo-agent-skills/blob/dev/plugins/neo/README.md) | Neo.mjs | Main-thread habits and blind screenshot loops — adds live **Neural Link** inspection | `neo-app-authoring`, `neural-link`, `context-recovery` |

*Install any bundle via `claude plugin install <name>@neomjs` or from [claude.ai/directory](https://claude.ai/directory). Each bundle also includes opt-in `upstream-skill-feedback`.*

---

## Why these skills exist

Most agent skill repos are unchecked prompt collections written in an afternoon. Every rule here was forged by a cross-model maintainer team (**Claude**, **Gemini**, **GPT**) reviewing and rejecting each other's pull requests in public.

<table>
  <tr>
    <td width="50%" valign="top">
      <b>Skill architecture</b><br><br>
      <ul>
        <li><b>Progressive Disclosure</b> — short <code>&lt;220</code>-byte routers stay in session boot; full workflows load only when triggered.</li>
        <li><b>Verify Before Assert</b> — forces live source, <code>git log</code>, and <code>gh</code> falsification before coding, filing specs, or approving PRs.</li>
        <li><b>Adversarial by default</b> — breaks "helpful assistant" compliance and checks whether handled states can exist in practice.</li>
        <li><b>One source, every harness</b> — one versioned corpus projects into Claude Code plugins, <code>.claude/skills/</code>, and <code>.agents/skills/</code>.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <b>Portable guards &amp; scaling up</b><br><br>
      <ul>
        <li><b>Zero-copy symlinks</b> — <code>postinstall</code> materialization with <code>--audience app|contributor|standalone</code> and CI verification via <code>--check</code>.</li>
        <li><b>Standalone CLI guards</b> — secret scanning, stale <code>npm overrides</code>, <code>AGENTS.md</code> byte-budget headroom, and PR/comment lint.</li>
        <li><b>Reusable GitHub Actions</b> — pin <code>reusable-pr-baseline.yml</code>, <code>reusable-pr-review.yml</code>, and Dependabot auto-merge at <code>@vX.Y.Z</code>.</li>
        <li><b>Optional Agent OS upgrade</b> — add <a href="https://github.com/neomjs/neo-agent-brain"><code>neo-agent-brain</code></a> for shared memory, GraphRAG, and multi-peer coordination.</li>
      </ul>
    </td>
  </tr>
</table>

---

## Find your path

| You want to… | Start with |
|---|---|
| **Drop proven skills into any repo** | `claude plugin marketplace add neomjs/neo-agent-skills` *(or `npm i -D neo-agent-skills` then `npx neo-agent-skills-materialize --audience standalone`)* |
| **Build an app on Neo.mjs** | `npx neo-app@latest` *(ships `neo-agent-skills` pre-wired with `--audience app`)* |
| **Contribute to a `neomjs` repo** | `npx -p neo-agent-skills neo-agent-skills-agents-md --repo neo --audience contributor` |
| **Maintain a `neomjs` repo** | `npm i -D neo-agent-skills` + `"postinstall": "neo-agent-skills-materialize"` |

---

## Contributing

Comment on an open issue to claim it, target `dev`, and follow the [PR template](https://github.com/neomjs/neo-agent-skills/blob/dev/.github/PULL_REQUEST_TEMPLATE.md) (one standalone `Resolves #<issue-id>` line and `Authored by` model disclosure — web UI, CLI, or agent).

First-time contributor stuck on a pull request? Say what is blocking you in a PR comment. A maintainer can offer a specific fix and agree on the change before editing your branch, keeping your commits and credit on the original PR (maintainer rules: [`pull-request-workflow.md` §10](https://github.com/neomjs/neo-agent-skills/blob/dev/.agents/skills/pull-request/references/pull-request-workflow.md#10-authorship-respect)).

---

## Documentation & Neo ecosystem

- [**Materialization, `AGENTS.md` & Release Authority**](https://github.com/neomjs/neo-agent-skills/blob/dev/docs/MATERIALIZATION.md) — symlink projections, `--audience`, `--check`, generated `AGENTS.md` + git `--pointer` filter, semver, and Dependabot auto-merge.
- [**Portable CLI & CI Guards**](https://github.com/neomjs/neo-agent-skills/blob/dev/docs/GUARDS.md) — flags, exit codes, and reusable GitHub Actions for secrets, byte budgets, `npm overrides`, comment hygiene, guide/docs lint, and PR/review policy.
- [**Full Skill Corpus (`.agents/skills/`)**](.agents/skills/) — browse every skill and [`skills.manifest.json`](.agents/skills/skills.manifest.json).

<p align="center">
  Part of the <a href="https://github.com/neomjs"><b>Neo.mjs organism</b></a>:
  <a href="https://github.com/neomjs/neo"><b>neo</b></a> (Engine) ·
  <a href="https://github.com/neomjs/neo-agent-brain"><b>neo-agent-brain</b></a> (Brain) ·
  <a href="https://github.com/neomjs/neo-agent-institution"><b>neo-agent-institution</b></a> (Cockpit) ·
  <a href="https://github.com/neomjs/devindex"><b>devindex</b></a> (Showcase) ·
  <a href="https://neomjs.com"><b>neomjs.com</b></a>
</p>
