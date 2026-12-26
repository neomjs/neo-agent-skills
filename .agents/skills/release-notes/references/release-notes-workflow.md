# Release Notes Workflow — epic-scale, memory-mined, iterated to the bar

Authoritative protocol for authoring Neo.mjs release notes (formalized from v13.0/v13.1, `#14483`). Humans read the narrative; the KB/graph ingests the chunked mirror (`ReleaseNotesSyncer` / `ReleaseNotesSource`). Both punish a changelog dump.

## §1 The iteration model (the core rule) — `DISCIPLINE-ONLY`

**Release notes are an EPIC with multiple iterations BY DESIGN — never a single-pass PR** (operator directive 2026-07-02; single-pass drafts carry environment drift, one-lens narration, and downplaying).

1. File the notes epic per `/epic-create` (problem + intended solution; leaves link incrementally). The authoring leaf, the cut-mechanics leaf, and refinement leaves are separate one-PR deliverables.
2. **Iteration 1 merges deliberately early** with an explicit in-document banner: `> **Status: iteration 1 of N — a deliberately-early draft.** …` — the draft is a living staging document on dev.
3. Mining-driven refinement leaves (one per arc/chapter, §3) iterate until the §7 cut-readiness checklist passes. The final iteration removes the banner.
4. **Do NOT downplay the release.** A window's headline arc is not its extent; scope framing that shrinks the release ("X is just a Y release") fails review. When the true magnitude is fuzzy (unfiled work, §2), say so honestly rather than rounding down.

## §2 Scope derivation — the tracker lags reality — `DISCIPLINE-ONLY`

Derive the window from **multiple sources, trusting none alone**:

- **Scope from live GitHub, never a stale corpus mirror.** Count merged PRs via `gh api -X GET search/issues -f q='repo:neomjs/neo is:pr is:merged base:dev -author:app/dependabot merged:<prev>..<cut>' --jq .total_count` (and again with `author:app/dependabot`, phrased *"merged X pull requests, excluding the Y from Dependabot"*), plus `gh search issues` / GraphQL for closed-issue and `org:neomjs` splits. Count PRs and tickets, never commits; re-run at cut head. Keep `analyzeClosedSinceRelease.mjs` only for synced-corpus author/epic tables.
- Release project boards — **board state ≠ shipped reality either way**: unfiled work makes boards look done (v13.1: 300–500 unfiled changes), and done-columns can hold deferred work.
- Milestone views and **the operator's magnitude estimate** — the human carries the unfiled-work picture; whether to mention unfiled mass is an editorial call, but it must inform scope framing.

**Order the story before writing it.** In the existing notes epic, make a small scope-to-story matrix: each shipped roadmap/milestone cornerstone, explicitly named release-defining priority or blocker, deduplicated ticket/PR scope, reader impact and representative proof. Rank candidate leads by the primary question: **what would the community care about most?** Identify who gains a new capability, how broadly and frequently it matters to developers, learners and users, and why they would try or share it. The roadmap, explicit priorities, actual shipped scope and investment are evidence, not the ranking rule; a designated cornerstone still deserves substantive treatment even when another arc has a stronger community-impact case. Do not equate visual spectacle, LOC, ticket count or depth of recalled memories with impact. At final cut reconcile the matrix to what actually shipped; if a priority changes, record the reason, not a second operator permission gate.

## §3 Heavy Memory-Core mining per arc — `DISCIPLINE-ONLY`

Ticket titles do not tell stories; sessions do. Per candidate hero chapter, run a 3–10-call mining sweep **before drafting the chapter** (`/memory-mining` discipline):

- `query_summaries` / `query_raw_memories` on the arc's vocabulary (the incident name, the subsystem, the epic number) — surface the turning points, dead ends, and corrections the chapter must narrate.
- `get_all_summaries` / session rollups bounded to the window for chronology.
- A chapter without mining behind it is a candidate, not a chapter. Mine the defining arc from §2 first, and mine supporting arcs for their real friction, reversals and numbers. Depth of recalled stories enriches the chapter; it does not outrank shipped release intent. If Memory Core is unavailable, state that and ground the arc in pinned primary sources rather than silently demoting it or fabricating a memory receipt.
- War-Story chapters additionally mine the incident's forensics tickets end-to-end (Symptom → Investigation → Culprit → Fix-the-class, §5).

## §4 Truth is the floor: anchors while drafting, one fact check at the end — `MACHINE-ENFORCEABLE-CANDIDATE` (review-side)

Every factual claim carries a verifiable primary source (ticket, PR, commit, measurement) copied while drafting, never from memory. Because notes are pitch text, V-B-A class (3) applies: a non-authoring seat runs one consolidated fact check at the final version (`blog-authoring-guide.md` §2), never per revision (#438). Common slip classes from v13.1:

- **Environment claims:** state deployment scope from primary tickets (`#13999` was local, cloud-motivated not cloud-limited).
- **Scope claims:** "X is an `<subsystem>` release" / "Y unchanged" require a window-wide check, not one epic (§2).
- **Designation claims:** `Release Type` / `Stability` are operator-confirmed, never inferred.
- Reviewer side: cross-family review (§5) spot-verifies claims against anchors; an unanchored claim is a Required Action.

## §5 The quality bar — impact first, then the precedent SET — `DISCIPLINE-ONLY`

**Impact is the bar, and truth its floor (§4).** Before any structure, the draft answers the operator's questions (2026-11-23): does it sell us well; does it excite human and model readers; does it generate traction; which industry friction does it resolve; what do we stand for? The deciding one: **would a reader share it?** The whole-note verdict (`CONVERTS`, `ACCURATE_BUT_DEAD`, `OFF_AUDIENCE`), the cold read with its share question and the undersell flavors come from the blog bar (`blog-authoring-guide.md` §3–§4), applied to the note as a whole; a minor passes the same read at its scoped size.

The measurable precedent is a **set, never one file** — majors AND minors both carry the bar (operator, 2026-07-02: the minors are "really really good quality too… I would not limit the bar to just one example"). Read them in the corpus (`neomjs/github-content-sync`, `neo/release-notes/chunk-N/`):

- `v13.0.0.md` — the major: five hero chapters, institution-scale narrative.
- `v12.1.0.md` — TL;DR with an **honest velocity qualifier in the unflattering direction** (a lower tickets/day number contextualized by scope-depth, not hidden); `> [!NOTE]` alert-block sidebars carrying verbatim human-AI moments (the "Cyborg Guardrail" recovery-prompt, quoted).
- `v11.24.0.md` — **named-paradox velocity case studies with actual clock-time** ("Stephanie++"; "architected, implemented, and polished in 3 hours, 33 minutes"), before/after Mermaid sequence diagrams, "Code in Action" snippets.
- `v11.23.0.md` / `v11.22.0.md` — case-study-led and principle-led minor shapes; both close with a **Full Changelog** tail.

**Minor releases are NOT lean changelogs** — same hero-piece discipline at scoped size: one named case study or principle may lead instead of five chapters, but the narrative, sourcing, and honesty contract is identical. Structural contract (shared across the set):

- **Header block:** `# Neo.mjs vX.Y.Z Release Notes` (H1 = GitHub release title, §6), followed immediately by an italic lead hook (≤160 chars, unique to the release, naming what it ships — populates `meta description`, `og:description`, and GitHub's release description, as in `v14.0.0`), then the attribution line (*Written and reviewed by the maintainers who built the release. Tobias Uhlig challenged the drafts and merged it.*), then `Release Type` / `Stability` / `Upgrade Path`. Never lead with attribution or metadata.
- **TL;DR blockquote** — the release in one breath, positioned against what came before.
- **"vX.Y in 2 Minutes"** — the one line, the stat, the gates/proofs, the honest bound.
- **Hero chapters** — the mined arcs (§3) in the order selected in §2; v13.0 carried five. Each narrates change, evidence, and numbers; each stands alone. The defining cornerstone owns the lead hook/SEO description, TL;DR opening, first meaningful hero and representative visual/code proof. A substantial multi-surface feature needs enough distinct genuine views to explain its actual value; do not equate its mention in the list or a single screenshot with adequate treatment.
- **War Story** (when the window carries one): Symptom → Investigation → Culprit → **Fix-the-class** (never the point-fix), with numbers.
- **Honest bounds** — what is proven vs what is the standing watch; test-borne vs production-borne evidence, stated in-document. Velocity/scale numbers qualified in BOTH directions (`v12.1.0.md` contextualizes a *lower* number; silence is the failure mode).
- **Named case studies with real timelines** — bug names as narrative hooks, actual clock-time, verbatim human moments in `> [!NOTE]` sidebars; Mermaid before/afters (render-verified before merge — `guide-authoring-bar` §3; a staging note renders at `#/news/releases/<id>` once a local `releases.json` lists it) and code-in-action where the story is architectural.
- **Continuity / upgrade path** — what existing users do, what defers to the next release (minors use the drop-in-replacement idiom where true, per `v11.24.0.md`).
- **Full Changelog tail** — written from `gh pr list --state merged --base dev --limit 1000 --search "merged:<prev>..<cut>"`, grouped in `<details>` blocks as in `v14.0.0`, and regenerated at cut head (never replacing the narrative). Credit every outside contributor and active team member in the narrative and/or changelog. **The GitHub Contributors widget is external-only:** use bare `@handle` tokens only for verified eligible outside contributors, never internal owners/maintainers/agent seats or bots. Credit internal work by name and normal PR/profile links (not bare handles); preserve every genuine outside credit, including an archived byline/commit link if its account is gone. From the cut census, record a case-insensitive, deduplicated set of eligible live external logins, excluded internal/bot roles, and unresolved identities; do not infer authority from a username prefix or equate feedback-only recognition with a merged PR. Audit mention tokens across the entire outgoing body, not just the credits block; compare the actual post-publication GitHub widget to the eligible set, distinguish any evidenced platform-inherent entry, and correct discrepancies without dropping legitimate PR attribution. GitHub's widget is triggered by mentions, not an authorship ledger.
- **Bans:** changelog-dump structure (grouped appendices support the story, never replace it); a link ledger woven through the chapters (anchors gather in the Full Changelog tail; a chapter links what a reader would open); caveats scattered across chapters (they sit in Honest bounds); unsourced superlatives; scope-shrinking framings (§1, rule 4).
- **Cross-family review before every iteration merges** — same rule as blog posts: it opens with the whole-note verdict, read beside the previous major, and answers the impact questions; authority-adjacent claims reviewed LAST per the blog bar. Independently answer “What would the community care about most in this release?” and name the defining shipped arc from §2 *before* reading the draft's hook. Then inspect the actual hook, TL;DR, first hero, screenshot sequence, links, upgrade path and book outline against that order. A displaced defining arc is a Required Action even with accurate claims and green CI. The reviewer also audits external-only widget admission against the census; do not just ask whether the text converts.

**Regression specimen (Engine 14.3.0):** [the release conditions](https://github.com/neomjs/neo/issues/24030) explicitly name the native Docs parser/cutover ([#24181](https://github.com/neomjs/neo/issues/24181)) and flagship interactive API reference ([#24466](https://github.com/neomjs/neo/issues/24466)). A polished Tidewatch-first hook and hero, then a late short Docs chapter with one screenshot, fails the hierarchy read despite passing fact checks; Docs wins here not just because two epics were large, but because a modern API reference changes discovery, learning and daily development for nearly every Neo user. The Docs-first hero should show parser and reader continuity, discovery, member metadata/deep links, live configuration/events and native popout with genuine release-pinned evidence. Tidewatch remains valuable supporting proof. The actual release footer also included internal accounts because the old workflow explicitly required their bare mentions. A corrected outgoing body keeps the team's names/PR links and all outside credits, but bars internal bare mentions. See [Skills #608](https://github.com/neomjs/neo-agent-skills/issues/608).

## Illustrated release books — Engine 14.2.0 onward — `DISCIPLINE-ONLY`

Every Engine release from 14.2.0, including patches, gets its **own original illustrated GalleryBook**, with version-specific narrative, images, cover and edition manifest. Other repositories retain their own release processes. Set the manifest `releaseVersion` to the exact full release version. Use `engine-14-2` for 14.2.0 and `engine-14-2-1` for 14.2.1; follow the Engine release validator for prerelease slugs.

Author the edition and its assets alongside the staging note. Place `<!-- neo-gallery-book: <edition-slug> -->` immediately before `[![<descriptive alt text>](<cover URL>)](<standalone reader URL>)`. The cover URL must use the full Git commit containing that edition’s cover, whose bytes must match the candidate; the reader URL targets that edition. GitHub displays the linked cover, and the same release body reaches the Portal through the content corpus, where the marker upgrades it to the native reader. Keep the fallback useful if enhancement fails.

The Engine release validator (once landed) checks the marker, expected slug and exact manifest version, linked-cover shape and destination, asset availability and pinned cover object. It cannot judge originality or editorial quality, or replace browser readbacks. Before the cut, render the outgoing GitHub body and inspect the cover; verify the correct edition, original content, images and navigation on a release candidate at the equivalent reader path if the public link does not exist until deployment. After publication and corpus/Pages deployment, follow the public cover link and open the actual Portal release route; verify the correct native edition, spread navigation, fullscreen entry and exit/return. Record the deployed corpus and Pages revisions. Track deployed readback as an open release residual until it passes.

## §6 Publish-flow mechanics — the staging-file lifecycle — `MACHINE-ENFORCEABLE-CANDIDATE`

The authoring surface is **`.github/RELEASE_NOTES/v{version}.md`** in the engine, one flat file per version — a hard `buildScripts/release/publish.mjs` contract, not a convention:

1. **Pre-flight requires it** (`publish.mjs` §1): the release ERRORS if the file is absent. The version comes from `prepare --version <semver>`, set in the release commit.
2. The file is **committed and iterated on dev** ahead of the cut (§1). **Never author YAML frontmatter:** `publish.mjs` (`stampReleaseNote`) stamps `tagName`, `name`, `publishedAt`, `isPrerelease`, and `isDraft` only when absent (`matter.test` leaves an authored header frozen), and `prepare.mjs` adds `seoSourcePaths`.
3. `publish.mjs finish` releases the merged note (frontmatter stripped, first H1 = title) with the **atomic-changelog-hash line** in the release body, via `gh release create` on the merge commit (cascades to npm).
4. **The note is kept through its own release**; the next `prepare` removes it (`dropReleasedNotes`). The SECOND runbook command, `npm run ai:post-release-sync` (fail-closed preflight; publish prints it), uploads the Knowledge Base and writes nothing into the engine. The corpus picks the release up from GitHub Releases.
5. **Its guards:** `PublishReleaseNoteOrphan.spec.mjs` pins the authored path, the kept file and the flat layout; the release-note link scan in `Generate.spec.mjs` refuses mutable GitHub links.
6. `buildScripts/docs/index/release.mjs` lists a staging note in `releases.json` without a date (no `publishedAt` means unreleased), so it renders at its Portal route before the cut (§7).
7. **The cut's one human step is merging the release PR** (`§critical_gates`): agents run `publish.mjs prepare --version <semver> --ticket <prep leaf> --body-file <body>` to open it, then `finish`. Re-runs resume; the cut record stays open until npm and the Portal verify.

A post-publication editorial correction uses the existing notes/review and release readback path: retain the released code/tag and npm packages, land the reviewed archive correction, align the GitHub release body, content corpus/Portal/SEO and applicable book assets, then inspect the actual rendered note and contributor widget. No tag rewrite or package republish merely to repair prose; record the corrected body revision and readback separately from binary provenance.

## §7 Cut-readiness checklist — `MACHINE-ENFORCEABLE-CANDIDATE`

The notes epic's final iteration passes when:

- [ ] The operator read the TL;DR and chapter titles at iteration 1, while direction was cheap to change
- [ ] Iteration banner removed; content reviewed cross-family at final head, the review opening with `CONVERTS` read beside the previous major (§5); reviewer independently names the defining arc and checks the rendered hierarchy and evidence against the reconciled §2 matrix.
- [ ] `Release Type` / `Stability` designations operator-confirmed (§4)
- [ ] Scope numbers and Full Changelog regenerated from live GitHub (§2, §5); audit the whole outgoing body against the eligible external mention inventory, no internal or bot bare mentions, all PR authors still credited. Verify rendered GitHub Contributors after publication as an open readback residual.
- [ ] Every claim anchored (§4); the one consolidated fact check, the numbers-verify sweep included (the `#14327` class, "sequence LAST"), has run once against the final text
- [ ] Read at `#/news/releases/<id>` beside the previous note: it renders and keeps that note's sections; a dropped one is a decision on the notes epic (13.4.0 lost `What you can try`)
- [ ] For Engine 14.2.0 and later, the version-specific illustrated book and linked-cover fallback pass the pre-cut readback; deployed Portal native-reader/fullscreen readback remains tracked through completion (Illustrated release books)
- [ ] The staging note is `.github/RELEASE_NOTES/v{version}.md` for the version passed to `--version`
- [ ] Search-description check — the printed description equals the note's italic lead line, character for character (fails on attribution, metadata, or `...` truncation): `node --input-type=module -e "import fs from 'node:fs'; import {extractMarkdownSeoMetadata} from './buildScripts/docs/seo/seoJson.mjs'; console.log(extractMarkdownSeoMetadata(fs.readFileSync('.github/RELEASE_NOTES/v<semver>.md','utf8')).description)"`
- [ ] `publish.mjs prepare --version <semver> --rehearse --ticket <prep leaf> --body-file <body>` passes

## Lifecycle position

| Sibling | Boundary |
|---|---|
| `/epic-create` | files the notes epic; this skill fills its leaves |
| `/memory-mining` | the §3 grounding engine |
| `/blog-post` | narrative posts; shares the sourcing bar, different artifact + venue |
| `/update-roadmap` | the POST-release beat (celebrate → next cornerstones); fires after the cut this skill prepares |
| `/pull-request` | every iteration leaf ships through it (lint anchors, cross-family routing) |
