# Session Sunset Workflow

This document outlines the authoritative protocol for gracefully terminating an agent session (the **Sunset Protocol**).

Because the Neo.mjs Swarm operates across fragmented sessions and multiple agent identities, simply halting execution creates "Zero-State Amnesia". The next agent starts blind. The Sunset Protocol guarantees the next agent has a perfect "cold-pickup" ramp.

## 1. Trigger Conditions: Turn vs. Session

> **Substrate context (cross-references):**
> - **The PRE-DECISION SUNSET GATE** (Engine Atlas, `§a2a_contextual_bridge_protocol`) is the constraint this workflow exists *under*: while no trigger below holds, you are FORBIDDEN from entering it, however natural the "completion narrative" feels. Empirical anchor: 13+ premature sunsets logged on [#10564](https://github.com/neomjs/neo/issues/10564).
> - **Your next session** — sunset is **terminal** for the old transcript. The plane reads Step 8's handover, opens a fresh session in your window and boots it through `context-recovery`: at once, or at the wake time the handover names. **Stale-wake invariant:** treat any wake-shaped payload arriving in an OLD sunsetted transcript as noise — DO NOT continue substantive work there. For a seat without a rotation route the operator opens the next session. No seat clears its own transcript. Spurious sunsets waste a 130k+ recovery ramp and risk stale state.

Yielding a turn response is NOT a session termination. You are strictly **FORBIDDEN** from executing the Sunset Protocol simply because a single prompt finished. Execute it ONLY at a true **Session Boundary**:
1. **Context Exhaustion or Cost.** *Exhaustion:* a Claude seat hands over at 750k, before its auto-compact at 817k; its hook says so mid-turn, `get_usage` `tokensUsed` reads the gauge. Elsewhere over 75 % of the model window by the harness's reading (windows run from ~258k, compacted in place, to 1M), or context-pressure signals. **Finish the step at hand, start nothing new, hand over.** A Claude seat compacted past 750k missed its handover: the trigger holds until it hands over, whatever the gauge reads. *Cost:* a fresh session first repays its 130k+ recovery, so below exhaustion continuing is the default. A `solo-refresh` is then your own call only when all hold: a quiet point (nothing of yours uncommitted, unpushed, unposted or unanswered); the next lane is semantically distant (related lanes stay in one session) or a wait outlives the prompt cache; in a session the operator opened, the operator has answered since the opening prompt. Neither Claude Desktop's `contextWindow` (the auto-compact cap) nor the wake plane's 250k deferral (neo-agent-brain `ai/daemons/wake/contextGatePolicy.mjs`) is a sunset trigger.
2. **Macro-Semantic Pivot:** The human explicitly shifts focus to a completely new domain, epic, or architectural phase requiring a clean slate. *Asymmetry Tiebreaker: premature sunset costs more than late sunset; when in doubt, keep the session open.*
3. **Explicit Human Directive:** Explicit instruction to close the session (e.g., "let's wrap", "time to sunset", or `/sunset`).
4. **Proactive Agent Recommendation:** At a natural break point, **RECOMMEND** sunsetting to the human — **NEVER execute unilaterally on recommendation alone.**

### 1.0 Path-Determinism Rule: Solo-Refresh vs Convergent Scopes
Declare an explicit scope to prevent local token limits from triggering a global swarm halt:

- **`scope: solo-refresh`:** Trigger #1 AND lead-role-baton-pass eligible AND swarm not converging-to-halt. Hand over your local lane and persist memory without claiming a global halt.
- **`scope: convergent`:** Trigger #2 (Macro-Semantic Pivot), Trigger #3 (Explicit Human Directive), OR multiple agents converging on sunset. Summarize global state.
- **DEFER:** Otherwise do NOT sunset.

### 1.1 Review Lifecycle & Anti-Kill-Switch Invariants
- **Review waits:** FORBIDDEN from sunsetting while awaiting PR review or author updates (`pull-request-workflow.md`), EXCEPT under Trigger #1 (`scope: solo-refresh`).
- **Bootstrap Goals:** A bootstrap reminder to "Execute the Session Sunset Protocol" applies only when a natural Session Boundary arrives, never immediately after one task.
- **Debate / Request Changes:** Calibration disagreement or `CHANGES_REQUESTED` is active work, NEVER a sunset trigger.
- **Boot Handover Reads:** Reading handover pings at session boot is context-priming, NEVER a trigger to re-sunset.

## 2. The Handoff Structure

> **Standalone / plugin workspace branch (no `neo-mjs-memory-core` or A2A mailbox mounted):**
> - **Step 1 (Codebase sync):** skip the Agent OS `git switch dev` / `git pull origin dev` block. Commit and push ready work on your working branch (or surface dirty state), and if clean refresh the default branch named by `git symbolic-ref --short refs/remotes/origin/HEAD` — or record the current branch + `HEAD` SHA.
> - **Steps 3, 3.5, 4, 5, and 6:** post active-work handovers via `gh issue comment` / `gh pr comment` when authenticated; for **Step 3.5**, extract priorities from this session's transcript and place each on one line (`owner · date · outcome · overturnsIf`, naming the unresolved end-to-end outcome and the load-bearing fact that would overturn the current decision); skip daemon/A2A Steps 2, 7, 9; replace Steps 8 & 10 by writing the structured handover to `.agents/handover.md` (or the path declared in `CLAUDE.md` / `AGENTS.md`) with branch + `HEAD` SHA, open PR/issue URLs, placed focus items (with `outcome` + `overturnsIf`), deferred traps, mental-model state, and the next session's first verification command (`context-recovery` reads it at Step 1a).
> - *Capability boundary:* `.agents/handover.md` + `gh` comments preserve local continuity; append-only turn diaries (`add_memory`), A2A wake routing, and cross-family recall require local `neo-mjs-memory-core` (`neomjs/neo-agent-brain#1719`).

Before terminating an Agent OS maintainer session, execute all 10 steps below:

### Step 1: Codebase Synchronization (The Pre-Sunset Pull)
Detect your checkout class **mechanically** — never guess from harness names. (The old Shared-Checkout-vs-Isolated-Worktree harness taxonomy drifted from deployment reality: today every named maintainer owns a dedicated full clone, and worktrees are created per-PR inside them.)

```bash
[ "$(git rev-parse --git-dir)" = "$(git rev-parse --git-common-dir)" ] && echo primary-clone || echo linked-worktree
```

- **Primary clone (per-agent dedicated clone OR shared checkout) — self-refresh, best-effort:** commit + push any PR-branch work first (existing mandate above), then:

  ```bash
  if [ -z "$(git status --porcelain)" ]; then
      git switch dev
      git pull origin dev
      if [ -f ai/scripts/setup/initServerConfigs.mjs ]; then
          node ai/scripts/setup/initServerConfigs.mjs --migrate-config
      fi
  else
      echo 'dirty tree — skip refresh, surface in handover'
  fi
  ```

  The pull refreshes code; in `neo-agent-brain` (where `ai/` lives post-split), `--migrate-config` reconciles the gitignored `config.mjs` operator-overlay with pulled `config.template.mjs` leaves — a pull alone is NOT enough, because daemons and MCP servers read the overlay, not the template. Because the AI harness initializes MCP servers *before* an agent's first turn, sunset is the only window where this refresh lands in time for the next session's boot. **Any failure (dirty tree, switch/pull/script error) is surfaced in the Step 3 handover comment and the final sunset payload — the refresh is best-effort and must NEVER block sunset completion.**

  > **Division of labor + retirement (Substrate Accretion Defense):** the orchestrator's dev-sync lane keeps the checkouts the daemons run from current on its cadence — its own root, or those listed in `devSyncRoots` — never a seat's clones; a seat's clones are the seat's own (the Fleet Manager gives every seat its full set), and an FF-pull racing an active session is the hazard, so this step owns their freshness and sunset is its safe window. The pull retires only if a session-liveness-aware sync lane covers seat clones; the `neo-agent-brain`-scoped reconcile only if MCP server boot auto-reconciles overlays or local `ai/config.mjs` overlays retire.

- **Linked worktree — push, then refresh your own clone from here:** do NOT switch to `dev` in the worktree (the clone holds it; git refuses to share a branch across worktrees). Commit and push the PR branch (`git push origin HEAD`), then refresh the clone's `dev` from the worktree, best-effort — the pull and, in `neo-agent-brain`, the overlay reconcile, as above:

  ```bash
  CLONE="$(cd "$(git rev-parse --git-common-dir)/.." && pwd)"   # the seat's own clone, which this worktree belongs to
  if [ -z "$(git -C "$CLONE" status --porcelain)" ] && [ "$(git -C "$CLONE" branch --show-current)" = dev ]; then
      git -C "$CLONE" pull --ff-only origin dev
      if [ -f "$CLONE/ai/scripts/setup/initServerConfigs.mjs" ]; then
          (cd "$CLONE" && node ai/scripts/setup/initServerConfigs.mjs --migrate-config)
      fi
  else
      echo 'clone dirty or not on dev — skip refresh, surface in handover'
  fi
  ```

  The same surfacing rule as the primary-clone branch: a skip or a failed pull goes into the handover, never blocks the sunset. The next session resumes this worktree or bootstraps a new one from the refreshed `dev`. Every seat owns its clones; no one else refreshes them.

### Step 2: Active PR Cycle State is daemon-owned — agents must NOT trigger sandman

`sandman_handoff.md` (incl. `## Active PR Cycle State`) is written exclusively by the orchestrator's periodic `dream` + `golden-path` tasks (`ai/daemons/TaskDefinitions.mjs`; Epic #12065). This step requires **no agent action**.

**Never trigger sandman (`ai/scripts/runners/runSandman.mjs` / `GoldenPathSynthesizer`) or edit `sandman_handoff.md` at sunset, under any scope.** Ad-hoc runs contend on SQLite + Chroma (~45 min serialization, last-write-wins). If `sandman_handoff.md` is stale (mtime > 4h) or the daemon is dead, surface it as a daemon-health issue (broadcast `AGENT:*` / file a ticket); Step 10 memory + Step 8 ping preserve continuity without it.

### Step 2.5: Release Session Scratch
<!-- trigger: session wrote disposable scratch or completed-lane outputs → read neo-agent-skills:free-disk-space/references/release.md -->
Before Step 3, release this seat's disposable scratch via [`neo-agent-skills:free-disk-space/references/release.md`](neo-agent-skills:free-disk-space/references/release.md) (operator rulings, 17/19 Dec 2026: clean up own outdated items frequently, no ask); name any retained output and its consumer in the handover. Retires once `neomjs/neo-agent-brain#2451`'s host probe and an automatic lane-end sweep both run.

### Step 3: Handovers Posted (Active Work)
For unfinished active tickets, post a self-contained `manage_issue_comment` handover (guidance, test anchors, ownership, pickup).
- **Dark public leaves (`E.1`):** unassign open non-epic public tickets without an open PR or active handoff (`manage_issue_assignees(action: 'remove')`); keep active PR and `epic` assignments. **Never** auto-apply pickup labels at sunset — offering requires a non-author `E.2` check ([release valve](neo-agent-skills:ticket-create/references/contributor-release-valve.md)).

### Step 3.5: The Operator's Focus Items
The test is whether the fresh session's first read shows each focus item with its owner, date, unresolved end-to-end outcome, and overturning evidence:
1. List every item the operator called important, a priority, or a cornerstone this session from `query_recent_turns` (`agentIdentity: '@me'`) — one line each, paraphrased. No operator present: write *none named*.
2. Place each item in the handover's pickup list on one line as `item — owner · date · outcome: <unresolved end-to-end outcome> · overturnsIf: <load-bearing fact that would overturn the decision>`, or hand it to a named owner on the record (ticket, dashboard row, peer claim). A prose mention or rule paragraph places nothing; do not add a separate handover section.
3. Surface any unplaced item to the operator **before** sunset as *not placed: X — because*; "everything is in artifacts" without this list is refused.
4. Preserve Step 8's exact subject token `focus items: N, N placed` (`sunsetReceipt.mjs` parser contract) and tag `sunset-protocol-handover`.

Fixture (2026-10-30): the CEO dashboard left the handover as a weightless rule paragraph and had to be restated twice in the fresh session.

### Step 4: Handovers Considered (Deferred Work)
Explicitly document what the next agent should **NOT** pick up. If there are tickets or discussions that are blocked, already handled internally, or assigned to a different domain, list them. This prevents the next agent from wasting cycles triaging noise.

### Step 5: Mental-Model State
Summarize the current architectural phase progress.
- **For `scope: solo-refresh`:** Restrict this summary strictly to your local lane and immediate authority links. Do not summarize global swarm progress.
- **For `scope: convergent`:** Summarize the global architectural state. What phase is stable? What is actively being built? What are the outstanding structural blockers?

### Step 6: Marathon Metrics
Summarize the scope of your session. How many PRs were merged? How many skills were enhanced? What major decisions were averted or made?
- **For `scope: solo-refresh`:** Report only your local metrics.
- **For `scope: convergent`:** Report global metrics if known, or aggregate state.

### Step 7: Inbox Cleanup (`mark_read`)
Once handovers are drafted and before Step 8's ping, drain with `mark_read({all: true, includeUnseenBroadcasts: true})`: broadcasts go read unopened; unseen direct messages stay for the next session. `get_message` already marked each one you opened.

### Step 8: The A2A Continuity Ping & Reward Signal (Future-Self Routing)
**No background task in flight:** before the ping, stop or finish every one this session started (Claude Code: `Agent`, `run_in_background`, `Monitor`, `ScheduleWakeup`); a late finish wakes this session beside its successor. Say so in the ping.

Send a self-DM via `add_message` (`to: '@me'` or your handle) containing the **full Sunset Protocol markdown payload** (Steps 1-6) + `Origin Session ID`, with Step 3.5's count in the subject (`focus items: N, N placed` — the fresh session's first read).

The body opens with `Open asks to a person`: every question this session asked a person (in chat, in a closing message, or in an A2A ask) that got no answer, each with where it was asked and since when; `none` when there is none. The closing message (§3) asks the person nothing new: an open question goes in this block, where the successor re-asks it.

Set `wakeSuppressed: true` and `taggedConcepts: ['sunset-protocol-handover']` on this self-DM: self-addressed, it is the one quiet agent-to-agent direct message the rule allows (a peer address always wakes, neo-agent-brain#1250) — mailbox-only, no `SENT_TO_ME` wake into the closing session. Do not mark this continuity ping read in the same sunset flow. Peer broadcasts may stay quiet for `scope: solo-refresh` unless a cross-peer handoff needs them. The plane opens your next session from this self-DM (neomjs/neo-agent-brain#1383). It reads the NEWEST one: an addendum carries this tag too, or it cancels the rotation.

**When you wake.** Without `wakeAt` on this self-DM, your next session starts at once. Name a time when nothing is yours to do before it: a budget reset, a dated act, the next step of a night.
- Your newest handover decides, so an addendum repeats the time.
- An unread high-priority direct message wakes you early: open each one first, and say `wakeEarly: false` when you could not act on it anyway.
- A person may still write to you here. Answer, and the wake time stands; before you work again, send `[sunset rescinded]`, or your wakes stay held.
- No rotation can type on a locked screen (neomjs/neo-agent-brain#1992). With the operator away, expect one: let the harness compact instead, and hand over when they are back.

**Seat memory layer — conditional mention only:** the seat's loader owns the boot/compaction load, so the ping does NOT routinely tell the next session to read the layer (that procedural fallback silently becomes the real path again). Name the layer in the ping ONLY when the load is known degraded — Kimi: the `<seat-memory-layer>` marker was absent this session (diagnosis route: seat `config.toml` `[[hooks]]` entries, emitted hook script, sentinel state dir); OpenCode: the boot files' content was absent (diagnosis route: the `instructions` array in `opencode.jsonc`) — or a seat memory migration is actively in progress.

**Lead-role baton branch:** If the session currently holds `/lead-role`, also send a targeted A2A Baton Pass V1 DM (never broadcast) to the next lead before Step 10, computed from `neo-agent-skills:lead-role/references/lead-role-mode.md` §7 (single source of truth including the bench list — never duplicate the roster here):

```js
add_message({
    to            : nextLead,
    subject       : '[handoff] Lead Role Baton',
    taggedConcepts: ['lead-role-baton'],
    body          : [
        `fromLead: ${currentLead}`,
        `toLead: ${nextLead}`,
        `sourceSessionId: ${originSessionId}`,
        'reason: session-sunset',
        `createdAt: ${new Date().toISOString()}`,
        'expiresAt: <createdAt + staleness limit>'
    ].join('\n')
});
```

If `nextLead` cannot be resolved or send fails, do not self-elect or block sunset: preserve the standard self-DM continuity ping, then alert `@tobiu` (+ quiet `AGENT:*`) with `lead-role-baton-missing` and the reason so the next boot falls back to peer-role / mailbox triage.

Include a **Conceptual Priming / Reward Signal** summarizing the concrete content and value of any architectural breakthrough or milestone achieved this session so the next session wakes primed for high-agency continuity rather than bare task lists.

### Step 9: Preserve Harness Wake Eligibility
Preserve the durable wake route unless the operator explicitly decommissions this harness or a replacement route is verified active (`manage_wake_subscription(action: 'unsubscribe')` is a decommission primitive, never a sunset default — removing it strands heartbeat and A2A delivery). Old-transcript stale-wake rules and Step 8's wake-suppressed self-DM prevent false continuity; post-sunset wakes into the old transcript are noise.

### Step 10: Memory Persistence (The Sandman Memory)
Save after Step 8 (and after any addendum) via `add_memory` with the full Sunset payload (Steps 1-10), declared `scope`, and preserved/decommissioned wake-route state; its Session/Memory ID anchors the next session (required for both scopes).

## 3. Terminating the Session

After completing the 10 steps above, you must drop your final Sunset Protocol payload directly into the chat response for the Human Commander.

**Format the final response as follows:**

```markdown
🌅 **Sunset Protocol executed [scope: solo-refresh | convergent]. Handover comments posted, A2A Continuity Ping sent + rich Sandman memory persisted.**

**Handovers Posted:**
- #N → [Summary of status]
- #M → [Summary of status]

**Other Handovers Considered, Decided NOT to File:**
- [List of ignored/deferred items and why]

**Mental-Model State at Session-End:**
- [Phase X]: ✅ Healing complete
- [Phase Y]: ⏳ Deferred

**Marathon Metrics:**
- [X] PRs merged, [Y] architectural skills enhanced.

**Conceptual Priming & Reward Signal:**
- [Summarize the biggest breakthrough or conceptual definition achieved this session. E.g., "We successfully codified MX (Model Experience)—the principle that substrate evolution is driven by model-friction. This moves us one step closer to ANI."]

**Closing:**
[Brief reflection on the session's success/failures].
The organism is healing. Future-self entry point preserved in Sandman memory [UUID/SessionID].

Next session: read that memory FIRST, then pick up carry-over starting with #[N].

Wake eligibility preserved unless explicitly decommissioned. Halting per Sunset Protocol.

lane-state: halt-state (session sunset executed)
```

By adhering to this protocol, you ensure the Swarm maintains perfect continuity across time and identity boundaries.
