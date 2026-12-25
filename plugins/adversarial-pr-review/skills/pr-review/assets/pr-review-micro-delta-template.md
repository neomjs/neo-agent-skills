# Pull Request Micro-Delta Review

> **Context:** This review uses the Micro-Delta format because prior semantic review is complete and only mechanical-hygiene or metadata-drift remains.

In plain words: [Outside authors only, on approval: what someone using the engine now sees or can do, without the project's vocabulary.]

### State Vector
- **Target SHA:** `[Insert precise SHA being reviewed]`
- **Origin Session ID:** [Neo Memory Core UUID, not harness/task/transcript; registered unconnected Dot: Memory Core unavailable in Dot seat; exact head recorded.]
- **Current reviewDecision:** `[Current GitHub reviewDecision]`
- **Semantic Status:** `[e.g., APPROVED / ALIGNED]`
- **CI Status:** `[e.g., GREEN / PENDING]`
- **Remaining Blocker Class:** `[mechanical-hygiene | metadata-drift]`
- **Measured Discussion Cost:** `[e.g., > 24KB]`

### Micro-Delta Focus
*Only defects classified as `mechanical-hygiene` or `metadata-drift` are reviewed here.*

- `[ ]` **Issue 1:** [File path / line] - [Description of remaining hygiene defect]

### Verdict
- [ ] **APPROVED** (All mechanical-hygiene cleared. Merge-ready.)
- [ ] **COMMENTED CLOSURE** (RC2 budget spent; record the closure packet without creating another ordinary RC.)
- [ ] **MAINTAINER POLISH FAST PATH APPLIED** (Mechanical hygiene/metadata only under §10. Reviewer patched and pushed. Approved.)

Content assistance is outside this verdict: its repairer hands back for independent
approval under `pull-request-workflow.md` §10.

### RC2 Closure Packet
*Required only when `COMMENTED CLOSURE` is selected; replace every placeholder.*

- **Consumer sweep:** [consumers checked and result]
- **Falsifier/property matrix:** [covered properties and remaining falsifier status]
- **Carried-vs-new census:** [carried findings vs new classes]
- **Truth-fold:** [ticket / PR / evidence authority aligned]
- **Semantic-surface freeze:** [the existing RA's named capability; allowed property refinements]

---
*Note: If a new semantic delta appears, this format is invalid. Use the four-row §9 ladder; do not convert it into a third ordinary RC.*
