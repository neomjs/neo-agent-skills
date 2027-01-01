# Post-Review Pickup Workflow

**Audience: maintainer** (default when undeclared). A declared contributor reports the public
PR/CI state to their operator and does not enter this private lifecycle queue.

## 1. The whole intent

After a lifecycle event, continue the current goal through its next unresolved
outcome. A merged PR retires its delivered leaf, not installed acceptance or
ownership of the parent outcome.

1. Use the shared outcome state (§6) to identify the blocker or acceptance gap
   the next action advances. Keep §3's lifecycle queue first.
2. Pull ready existing work serving that outcome. Adjacency breaks ties after
   goal impact; it never enlarges scope.
3. If ready work is missing, contribute bounded planning on the existing
   outcome: evidence, disposition and an owned next action. New implementation
   follows the established plan and intake authority; creating a ticket does
   not establish its priority. If worthwhile outcomes are exhausted or
   underscaled after existing queue/backlog checks, invoke
   [`goal-scoping §1`](../../goal-scoping/references/goal-scoping-workflow.md#1-define-or-originate-the-goal);
   operator silence is not a dependency. Originate a planning lane, not
   ungraduated implementation or maintenance-only drift.

**Scope boundary:** this skill covers lifecycle continuation. A blocker excludes
that action, not the goal; resolve or route it, then advance another ready step
within the accepted scope.

**Revalidation:** a ready acceptance action this rule makes ineligible, or a fresh
lane it admits with no accepted outcome, reopens D#19384.

## 2. Sibling payloads (read on trigger only)

<!-- trigger: accepted retirement or replacement (even mid-lane) with open artifacts → read ../../ticket-create/references/decision-substrate-sweeps.md#same-turn-reconciliation -->
- [`../../ticket-create/references/decision-substrate-sweeps.md#same-turn-reconciliation`](../../ticket-create/references/decision-substrate-sweeps.md#same-turn-reconciliation) —
  at an accepted retirement or replacement, even within the same lane, close or
  re-scope every artifact taking the retired thing as its base in the same turn
  against one decision record on the epic/ticket (tickets, epic rows, PRs,
  branches, claims, in-flight asks, handovers, memories).

<!-- trigger: before choosing a new internal lane, or fresh-session/watchdog review intake with no active author lane → read ./pre-review-intake-lane-gate.md -->
- [`./pre-review-intake-lane-gate.md`](./pre-review-intake-lane-gate.md) — when
  role payloads must be read before lane choice, and when review-first is
  legitimate.

<!-- trigger: watchdog/night-shift wake, operator driver command, or lane-driver handoff → read https://github.com/neomjs/neo-agent-brain/blob/dev/learn/agentos/wake-substrate/NightShiftLeasedDriver.md -->
- Brain-owned [night-shift leased-driver runbook](https://github.com/neomjs/neo-agent-brain/blob/dev/learn/agentos/wake-substrate/NightShiftLeasedDriver.md) — TTL, renewal, and
  direct-driver routing for autonomous windows. A lane-ownership contract, not a
  review-pickup variant.

<!-- trigger: lane-discovery moment → read ./author-concentration-detector.md -->
- [`./author-concentration-detector.md`](./author-concentration-detector.md) —
  authorship concentration is **telemetry, not policy**: no band, no scoreboard,
  no throttle. When it fires, route to making cold peers live; never slow a
  productive author.

<!-- trigger: a PR for your lane just merged or closed → read ../../free-disk-space/references/release.md -->
- [`../../free-disk-space/references/release.md`](../../free-disk-space/references/release.md) —
  when your lane's PR merges or closes, release this seat's outdated lane
  outputs (operator rulings, 17/19 Dec 2026: clean up own outdated items
  frequently, no ask); name any output kept for an active consumer or
  post-merge check in `lane-state:`. Retires once
  `neomjs/neo-agent-brain#2451`'s host probe and an automatic lane-end sweep
  both run.

## 3. Drain the lifecycle queue before opening a new lane

Order matters — it is what keeps peers unblocked:

1. own PR with `REQUEST_CHANGES` or an owed author-response;
2. a designated peer review / re-review request, unless (1) is active;
3. routing a reviewer to your own green PR;
4. only then a new lane.

Awareness wakes are live-state hints, not work. If the artifact is already
handled, merged, owned, or routed, acknowledge or mark it read rather than
duplicating (for your own merged/closed PR, run §2's disk-release pointer).
When reviewer scarcity is the bottleneck, prefer review and
coordination lanes over adding another PR to the queue.

## 4. Author-side: the RC-response is one atomic step

Fixup commits alone do NOT discharge it (#14735):

1. an author-response comment ON the PR — each RA addressed or contested, exact
   head hash;
2. the handback (`review-response-protocol.md` §14): GitHub's re-request at
   green, or the A2A that §14 names where no Fleet wake carries it;
3. only then is the lane free to move.

## 5. PR-state freshness gate

Before any report/A2A/lane declaration names PR review or merge status, read
live GitHub; wakes are hints:

```bash
gh pr view <N> --json state,mergedAt,baseRefName,reviewRequests
```

For every **other** PR the report names, `list_pull_requests({believedOpen: […]})`
falsifies terminal state in one call; it returns `state`/`mergedAt` only, so the
read above stays required wherever seats matter.

A non-empty `reviewRequests` blocks even at `APPROVED`; name each seat. For
stacked PRs name base readiness. Relay the review verdict, not the flattened
enum. `validateMergeReady.mjs` remains the predicate; canonical
`[merge-eligible]` additionally cites the current positive B-prime observation
marker. Without one use `[merge-readiness-uncertified][no-positive-observation]`;
cloud mode uses `[merge-readiness-uncertified][issuer-unavailable:cloud-mode]`.

## 6. Before claiming a lane

- Before choosing a new internal lane, check actionable outside contributions
  using [`./pre-review-intake-lane-gate.md`](./pre-review-intake-lane-gate.md).
- targeted reviews where you hold the live requested seat; exceptional 1h
  unclaimed pickup must pass `pre-review-intake-lane-gate.md` at review-start;
- assigned issues and your own PR follow-ups;
- recent `[lane-claim]` / `[lane-override]` A2A for collision state;
- the shared outcome state and your seat's usage reading at session start and
  before a new lane (an unavailable reading is unknown, never a stop or a quota).
  Absent an operator goal, that state is the **active mountain**: the one the
  repository's `ROADMAP.md` marks. Follow its native parent/blocker paths across
  repositories, not direct milestone membership alone, and pick its ready
  acceptance step or planned leaf first, then the oldest open work, weighing its
  expected cost against that reading; otherwise send the evidence-backed gap to
  its planning owner. A free hour never becomes a ticket of your own. A
  `[lane-claim]` off it names why: a live showstopper, the operator's word, or
  what it unblocks there (in both private and public repos). In public repos
  under [release-valve `E.1`](../../ticket-create/references/contributor-release-valve.md),
  a ready step needs one of the four `E.1` reasons, and oldest open work is read
  and brought to a state first (offered, decided, or closed) — built only under
  `E.1` (private repos keep direct build pickup);
- open unassigned lanes, excluding `-label:epic`; verify [claim custody](../../ticket-intake/references/ticket-intake-workflow.md#3a-claim-ownership-auto-assign) and `E.1` before self-claiming a public leaf;
- scan **comments and prior-PR closure**, not just the body — a not-ready state
  usually hides there. Record a `blocked_by` edge rather than re-surveying it; the
  lane re-opens when that blocker closes, and the edge stays as provenance.

## 7. Deferring a known lane

**A defer needs a named falsifier; a second defer of the same lane needs a
decision.**

- Legitimate defer: name the artifact to re-read, the check to run, the peer
  signal awaited, or the external unblock condition. "Do it fresh next turn" or
  "await steer" name nothing.
- A turn never ends into an unbounded wait. After every owned bounded lane, a
  wait a producer wakes on (Fleet open-work for CI, review or merge; an external
  comment; a 1:1 A2A; a subagent's completion) ends the turn naming it in
  `lane-state:`, with no self-timer. Only an uncovered wait (an `AGENT:*`
  broadcast, a forge outside open-work, a degraded wake route) ends with a
  self-timer inside the provider's cache TTL (≤ 50 min on Anthropic) or a
  subscription its message triggers. The plane defers wakes above its context
  gate (neo-agent-brain `ai/daemons/wake/contextGatePolicy.mjs`); "waits on X"
  alone is the hold state §L3 forbids.
- Deferring the same positive-ROI lane twice while busy elsewhere is drift:
  execute it, hand it to a named peer with the collision state, or downgrade it
  with evidence, surfaced where lifecycle decisions already surface; never in
  dedicated telemetry.

## 8. Emitting lane-state

Emit the human-readable prose line — peers and the operator read it, and it costs
one line:

```text
lane-state: next-lane (picking up ticket #NNNN)
lane-state: next-lane (claiming #NNNN as primary reviewer)
lane-state: next-lane (PR #NNNN handed off under pull-request §6.1.2, advancing the same outcome)
```

**Emit the fenced machine block only when `stopHook.laneContinuation` is on.**
Its sole reader is `parseLaneState()` in the turn-end hooks: with the leaf off
(the shipped default) it is waste and its absence no gap; with it on, prose
alone does not satisfy it:

```lane-state
{"laneContinuation":"next-lane","namedGates":[{"ref":"PR #NNNN","checkedAt":"YYYY-MM-DDTHH:mm:ssZ"}]}
```

Before an implementation `[lane-claim]`: `preBriefSession({ticket})` (plus a
`query_raw_memories` failure-mode sweep if un-graphed) → a one-line brief.

## 9. Broadcast-suppressed coordination

Operator suppression of `AGENT:*` broadcast is a coordination-shape constraint,
not a lack of work. Avoid the suppressed channel exactly as instructed, use the
authorized peer DM as the lane-claim substitute, and name the fallback in the A2A
body so future readers know why the canonical path was not used. If no safe
channel exists, route that as the blocker and take a lane that does not depend on
it.

## 10. Integration points

- `pr-review-guide.md §11` — reviewer-side map pointer into this skill.
- `pull-request-workflow.md §6.3` — author-side map pointer.
- `review-response-protocol.md §14` — author-side handback SSOT.
- `pr-review-guide.md §10` — reviewer-side hand-off SSOT.

## 11. Anti-patterns

| Anti-pattern | Why it harms |
|---|---|
| Naming a PR's merge state from a wake, a prior summary, or your own earlier sentence | Wakes and recollection are stale by construction; this is how false merge-ready claims reach the operator |
| Claiming a review you were not assigned | Collides with the assigned reviewer and distorts cross-family seat accounting |
| Fixup commits without the author-response comment + the handback | Leaves the reviewer unaware; the RC cycle silently stalls |
| Treating operator-suppressed broadcast as work-stop | Confuses coordination visibility with implementation authority |
| A self-timer (`ScheduleWakeup`, `schedule`, cron) on a wait a producer already wakes on | Each fire re-reads the whole session for news that arrives anyway |
| Duplicating this content into the PR lifecycle maps | Violates the Map vs Atlas split and raises routine context load |
