# Helper Delegation: Per-Class Defaults

*(Graduated from neomjs/neo#23467, ticket neomjs/neo-agent-skills#517.)*

AGENTS.md §swarm_topology_anchor sets the helper rule. This file sets the default per task class and model.

## 1. Task-Class Table

| Class | Sonnet | haiku | flash | Codex |
|---|---|---|---|---|
| `read-map` | delegate: questions with anchors, not conclusions | | | |
| `cold-read` | delegate: two readers, unlabelled frames, two orders | | | |
| `blueprint-write` | delegate: the root fixes files, symbols, what not to touch and negative style or metric guardrails; the seat audits, commits and signs | | | |
| `sweep-census` | delegate: counts with anchors, never verdicts; every published line re-read at its source | | | |
| `test-ci-run` | hold: one unambiguous row short | | | |
| `seat-drives` | seat: unscoped write or design, verdicts, publication and permission calls | | | |

A default holds only inside its condition. Outside it, in an empty cell and under `hold`, the seat judges ad hoc. A class may enter another model's column with five verdicts from at least two seats, at most one of them `wrong`, `redone` or `empty`.

## 2. Boundary

Verdict, escalation and boundary breach stay apart: each is judged and recorded on its own.
- **Verdict:** grades the whole report. A correct lookup that carries an unsupported conclusion is `fixed`.
- **Escalation:** a stop-loss, not the net. The blueprint is the net; its brief names a guard, and a helper that trips it stops and returns the fork.
- **Boundary breach:** a write outside its blueprint, a publication or a permission call. It holds its class for a decision, whatever its success count.

A blueprint write's brief names the files, the symbols, what not to touch, and negative guardrails on style and metrics, such as a line count the helper must not game.

## 3. Census and Sweep Briefs

Ask for counts with anchors (a link or line for every number), never verdicts. The seat re-reads every line it publishes at its source, in the same turn.

## 4. Capture Line

One line per helper attempt, in the turn's `add_memory` save:

`helper: general-purpose/sonnet · task: blueprint-write · blueprint: yes · escalated: no · verdict: as-is · tokens: 150k · calls: 45 · wall: 8 min`

`verdict` is one of `as-is`, `fixed`, `redone`, `wrong`, `empty` (nothing usable came back). `blueprint` says whether the root fixed the shape first, so a failed write separates "the model failed" from "the task was underspecified". `escalated` marks a stop at the guard. `tokens`, `calls` and `wall` count the helper's own tokens, tool calls and wall time.
