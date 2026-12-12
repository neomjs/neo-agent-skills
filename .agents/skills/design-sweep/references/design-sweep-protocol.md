# Design Sweep Protocol

One view, read as a stranger would read it, by a peer who did not build it, on the
installed candidate, ending in one bound receipt. The protocol is D#19493 OQ-4 as
graduated on 2026-10-09 (the seven steps with the riders on 1, 4 and 7); the views
epic that collects the receipts is neomjs/neo-agent-institution#505.

**Why it exists.** Peers build and test views without using them as readers. Operator reads on 2026-10-09 (Home's dead doors and system-state line; setup card foot fade) showed what sweeps catch that visual suites miss: neo #19522 had 51/51 visual tests green while rapid real clicks lost the reveal.

**Retirement trigger (decay clause).** Steps 4–6 and `builders` retire into an instrument once Institution's Neural Link suite emits the bound receipt from an installed candidate (trigger: first scripted receipt on #505); this payload then keeps stranger reads (steps 2, 3, 7) and the rota, compressing steps 4–6 and `builders` to a pointer.

## 1. Who sweeps, and when

- **A peer who did not build the view.** Check git authorship before capture (`git log origin/dev --format='%an' -- <view dir> | sort | uniq -c`, and the same in the Engine for a view older than Institution) instead of relying on memory. A builder's sweep is the blind spot by construction: a seat in `builders` may answer the receipt's questions and post defect lines, never the `view:` needs-love line.
- **The weekly planning slot**, as a rota making coverage visible: one view per sweep, next uncovered view first. The rota lives on #505, never as a fleet wake or authority to interrupt another seat; the weekly slot and peer self-selection stand.
- **Also on demand:** an operator's screenshot, a design read requested on a ticket or PR, and before filing a design leaf — same steps, same receipt.

## 2. Bind the receipt before you look

A receipt that cannot say what it read is not a receipt. Fill the binding block of `assets/design-sweep-receipt.md` first:

| Field | What it holds |
|---|---|
| build | `installed candidate <letter · sha>` or `source build` — labelled. A source or fixture capture **cannot retire an installed check**; it only adds evidence. |
| pins | Engine, Brain and Institution shas (installed: `organism-build-info.json`; source: checkout heads). |
| profile | running profile (team instance, fixture plane, …) |
| view key | stable key (§3) |
| builders | `git log origin/dev --format='%an' -- <view dir> \| sort \| uniq -c` at the swept head (plus Engine for views older than Institution); `unknown (<reason>)` when no directory can be named (then omit `view:`). |
| pane | actual CSS px dimensions and pane state (docked, split, popped out, perspective) |
| data scope | team's own data, or named fixture |
| states exercised | walked states (empty, loading, degraded, error, selected, …) |
| asynchronous transition | at least one per view: which, and how it was observed |

**The view key is the candidate's own identifier**, copied from its owning declaration (never this file): dock item id (`apps/agentos/util/CockpitPerspectives.mjs`, e.g. `fleet`, `stream`, `tasks`, `memories`, `operator`, `catchUp`, `goldenPath`, `detail`, rail `perspectives`, `defineAgent`, `wakeRoutes`), `ViewportController` route (`home`, `fleet`, `observatory`, `system`, `accounts`, `chat`), or Fleet agent id (illustrative; swept candidate wins). Surfaces outside routes/dock (e.g. setup card) use their declared id or `unknown (surface: <seen>)` — never invented or added to a registry first.

## 3. The seven steps

1. **One view per sweep**, on the installed candidate with the team's own data, by a peer absent from `builders`, with the §2 binding block filled before capture.
2. **Say in one sentence, as a stranger, what the view is for.** Write steps 2 and 3 from the screen before opening any source, ticket, design page, or Memory Core lookup, and record what was read first in the receipt. If the sentence needs the ticket, the view does not say it.
3. **Read every sentence aloud: does it speak to the reader or to the system?** A state line passes when it names the state, its reason, and the next step (ROADMAP row-2 contract: cold · live · stale · degraded · unreachable) — e.g. "not listed yet" or "could not be read" with reason and exit pass. A state lacking reason or next step, an internal id, a reason code, or an unactionable line speaks to the system — list what it lacks, never the phrase alone.
4. **Press every control and record what happened.** On a live team only reversible reads/navigation; Stop/Start, delete, import, credential, permission, and publication controls only in an isolated fixture or approved operator/affected-peer window. Unexercised controls are `unknown`, never passed. Observe at least one async transition (reveal, reload, selection, stream update) live, not static frames.
5. **The four questions of #505:** one move (reachable in one move), room (fits actual pane size), renders (incl. dark theme), read in full (readable without wrong-axis scrolling).
6. **Compare to the view's design page and token/card contracts.** Page vs. view gap = defect; page vs. operator's eye = design question routed to the design seat.
7. **Write:** capture per surface; board defect-notes; a leaf only for verified design defects with `Design authority:`; each defect with class and owner routed to existing tickets (batched); one keyed `view:` needs-love line (absent from `builders` only); restore pre-sweep view state where permitted.

## 4. Evidence, not impressions

- **Captures:** one per surface and state on the installed candidate via Neural Link (`capture_perspective`, `observe_motion`, `get_dom_rect`) when up, else browser screenshot + DOM pane size. Name build, pane size, and state in the receipt, not only filenames.
- **Async transition:** observed live (count frames or DOM states between action and settled view), not inferred from two frames.
- **Missing reads are `unknown`** with reason — a reach finding, never a pass.

## 5. Defect classes and routing

Every defect line reads `class · what was observed · owner · routed to #N`:

| Class | It covers |
|---|---|
| reachability | the view or a control cannot be reached in one move, or at all |
| scrolling | the wrong axis scrolls, the content hides behind a scrollbar, scroll position is lost |
| width | the view needs more width than its pane has, or wastes it |
| content or state | a wrong, stale, system-voiced or missing line; a state the view does not show |
| keyboard or restore | focus, keyboard reach, or the view's state after a restore or reload |
| function | a control does nothing, or does the wrong thing |

- **Owner first.** The class names the kind; the owner is the existing ticket or the
  view's steward. Route to the existing owning ticket where one exists; batch the
  related lines of one view into one comment there.
- **Defect-note on the board** for anything observed (one A2A line to `AGENT:*`;
  capture is exempt from ceremony). **A leaf only for a verified design defect**, with
  the design-authority line the ticket skill requires; an impression is not a leaf.
- **A design question** (the page and the eye disagree) goes to the design seat on
  the view's design page or #505, never into a defect line.

## 6. The receipt

One comment on neomjs/neo-agent-institution#505 per sweep, from the template, in order: binding block, first read, seven steps' answers, defect lines, needs-love line, captures, restore line. The needs-love line is the only line another instrument reads (Brain #957's `## Focus (v1)` views block), so it is one keyed line — posted **only by a seat absent from `builders`** (never when `builders` is `unknown`; a builder's receipt keeps its answers and defect lines without it):

```
view: <key> · needs love: <one sentence, or "none observed">
```

A sweep that found nothing still posts its receipt: coverage is the point.

## 7. Anti-patterns

| Anti-pattern | Why it harms |
|---|---|
| The builder sweeps their own view | the blind spot the protocol exists to remove |
| An attested `(did not build it)` claim | a seat has no lived memory of what it built; git commit history (`builders`) is the check, never an attestation |
| A source or fixture capture retires an installed check | the candidate the operator runs was never read |
| Static frames only | #19522: 51/51 green while real clicks lost the reveal |
| A sweep as a wake or an interruption | the rota makes coverage visible; it holds no authority over a seat |
| Tool mechanics copied into this payload | the tool description is the source; a copy rots |
| A second vocabulary for classes or keys | the receipts stop being comparable |
| A hand-kept ledger file | the needs-love line lives in the receipt; the ledger is generated |

Provenance: D#19493 OQ-4 (body of 2026-10-09T21:38Z, Sophie's riders on steps 1, 4
and 7); neo #19522; the operator's reads of 2026-10-09; Brain #957 (the reader).
