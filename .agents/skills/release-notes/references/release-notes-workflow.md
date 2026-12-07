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

- **Scope from the corpus, never the engine mirror.** `analyzeClosedSinceRelease.mjs` counts merged PRs, resolved tickets and epic closures, with author, title-scope, label and parent-epic tables. It reads the `resources/content` beside itself, and the engine's copy froze on 2026-08-26 and undercounts silently (13.2: 1,365 of 1,953 PRs). Until neomjs/neo#17416 gives it a declared root, run a copy over a sparse corpus checkout, from an engine checkout (for `gray-matter`):
  ```bash
  T=$(mktemp -d)
  git clone -q --depth 1 --filter=blob:none --sparse https://github.com/neomjs/github-content-sync "$T/c"
  git -C "$T/c" sparse-checkout set neo/issues neo/pulls
  mkdir -p "$T/r/buildScripts/release" "$T/r/resources/content"
  cp buildScripts/release/analyzeClosedSinceRelease.mjs "$T/r/buildScripts/release/"
  ln -s "$T/c/neo/issues" "$T/c/neo/pulls" "$T/r/resources/content/"
  ln -s "$PWD/node_modules" "$T/r/"
  node "$T/r/buildScripts/release/analyzeClosedSinceRelease.mjs" "$(gh release view 13.1.0 -R neomjs/neo --json publishedAt -q .publishedAt)" --format markdown
  ```
  For another release line, swap `neo` for its repository and `13.1.0` for its previous release. After the split, a window spans several lines: count PRs and tickets, never commits, and split lines by title scope and parent epic. Re-run at the cut against a live GitHub count.
- Release project boards — **board state ≠ shipped reality either way**: unfiled work makes boards look done (v13.1: 300–500 unfiled changes), and done-columns can hold deferred work.
- Milestone views and **the operator's magnitude estimate** — the human carries the unfiled-work picture; whether to mention unfiled mass is an editorial call, but it must inform scope framing.

## §3 Heavy Memory-Core mining per arc — `DISCIPLINE-ONLY`

Ticket titles do not tell stories; sessions do. Per candidate hero chapter, run a 3–10-call mining sweep **before drafting the chapter** (`/memory-mining` discipline):

- `query_summaries` / `query_raw_memories` on the arc's vocabulary (the incident name, the subsystem, the epic number) — surface the turning points, dead ends, and corrections the chapter must narrate.
- `get_all_summaries` / session rollups bounded to the window for chronology.
- A chapter without mining behind it is a candidate, not a chapter. The hero chapters are the arcs where the mining came back DEEP (real friction, real reversals, numbers) — not the arcs that sound impressive.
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
- **Hero chapters** — the mined arcs (§3); v13.0 carried five. Each narrates change, evidence, and numbers; each stands alone.
- **War Story** (when the window carries one): Symptom → Investigation → Culprit → **Fix-the-class** (never the point-fix), with numbers.
- **Honest bounds** — what is proven vs what is the standing watch; test-borne vs production-borne evidence, stated in-document. Velocity/scale numbers qualified in BOTH directions (`v12.1.0.md` contextualizes a *lower* number; silence is the failure mode).
- **Named case studies with real timelines** — bug names as narrative hooks, actual clock-time, verbatim human moments in `> [!NOTE]` sidebars; Mermaid before/afters (render-verified before merge — `guide-authoring-bar` §3; a staging note renders at `#/news/releases/<id>` once a local `releases.json` lists it) and code-in-action where the story is architectural.
- **Continuity / upgrade path** — what existing users do, what defers to the next release (minors use the drop-in-replacement idiom where true, per `v11.24.0.md`).
- **Full Changelog tail** — the grouped enumeration closes the document (regenerated at cut boundary, §2), after the narrative, never instead of it.
- **Bans:** changelog-dump structure (grouped appendices SUPPORT the story via the §2 script, never replace it); a link ledger woven through the chapters (anchors gather in the Full Changelog tail; a chapter links what a reader would open); caveats scattered across chapters (they sit in Honest bounds); unsourced superlatives; scope-shrinking framings (§1, rule 4).
- **Cross-family review before every iteration merges** — same rule as blog posts: it opens with the whole-note verdict, read beside the previous major, and answers the impact questions; authority-adjacent claims reviewed LAST per the blog bar.

## Illustrated release books — Engine 14.2.0 onward — `DISCIPLINE-ONLY`

Every Engine release from 14.2.0, including patches, gets its **own original illustrated GalleryBook**, with version-specific narrative, images, cover and edition manifest. Other repositories retain their own release processes. Set the manifest `releaseVersion` to the exact full release version. Use `engine-14-2` for 14.2.0 and `engine-14-2-1` for 14.2.1; follow the Engine release validator for prerelease slugs.

Author the edition and its assets alongside the staging note. Place `<!-- neo-gallery-book: <edition-slug> -->` immediately before `[![<descriptive alt text>](<cover URL>)](<standalone reader URL>)`. The cover URL must use the full Git commit containing that edition’s cover, whose bytes must match the candidate; the reader URL targets that edition. GitHub displays the linked cover, and the same release body reaches the Portal through the content corpus, where the marker upgrades it to the native reader. Keep the fallback useful if enhancement fails.

The Engine release validator (once landed) checks the marker, expected slug and exact manifest version, linked-cover shape and destination, asset availability and pinned cover object. It cannot judge originality or editorial quality, or replace browser readbacks. Before the cut, render the outgoing GitHub body and inspect the cover; verify the correct edition, original content, images and navigation on a release candidate at the equivalent reader path if the public link does not exist until deployment. After publication and corpus/Pages deployment, follow the public cover link and open the actual Portal release route; verify the correct native edition, spread navigation, fullscreen entry and exit/return. Record the deployed corpus and Pages revisions. Track deployed readback as an open release residual until it passes.

## §6 Publish-flow mechanics — the staging-file lifecycle — `MACHINE-ENFORCEABLE-CANDIDATE`

The authoring surface is **`.github/RELEASE_NOTES/v{version}.md`** in the engine, one flat file per version — a hard `buildScripts/release/publish.mjs` contract, not a convention:

1. **Pre-flight requires it** (`publish.mjs` §1): the release ERRORS if the file is absent. The version comes from `prepare --version <semver>`, set in the release commit.
2. The file is **committed and iterated on dev** ahead of the cut (§1) — the v13.0 lineage precedent, formalized.
3. `publish.mjs finish` releases the merged note (frontmatter stripped, first H1 = title) with the **atomic-changelog-hash line** in the release body, via `gh release create` on the merge commit (cascades to npm).
4. **The note is kept through its own release**; the next `prepare` removes it (`dropReleasedNotes`). The SECOND runbook command, `npm run ai:post-release-sync` (fail-closed preflight; publish prints it), uploads the Knowledge Base and writes nothing into the engine. The corpus picks the release up from GitHub Releases.
5. **Its guards:** `PublishReleaseNoteOrphan.spec.mjs` pins the authored path, the kept file and the flat layout; the release-note link scan in `Generate.spec.mjs` refuses mutable GitHub links.
6. `buildScripts/docs/index/release.mjs` lists a staging note in `releases.json` without a date (no `publishedAt` means unreleased), so it renders at its Portal route before the cut (§7).
7. **The cut's one human step is merging the release PR** (`§critical_gates`): agents run `publish.mjs prepare --version <semver> --ticket <prep leaf> --body-file <body>` to open it, then `finish`. Re-runs resume; the cut record stays open until npm and the Portal verify.

## §7 Cut-readiness checklist — `MACHINE-ENFORCEABLE-CANDIDATE`

The notes epic's final iteration passes when:

- [ ] The operator read the TL;DR and chapter titles at iteration 1, while direction was cheap to change
- [ ] Iteration banner removed; content reviewed cross-family at final head, the review opening with `CONVERTS` read beside the previous major (§5)
- [ ] `Release Type` / `Stability` designations operator-confirmed (§4)
- [ ] Scope numbers regenerated at the cut boundary (§2 re-run) and reconciled in-document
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
