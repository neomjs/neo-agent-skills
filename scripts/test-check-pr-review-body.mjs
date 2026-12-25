#!/usr/bin/env node
/**
 * @summary Mutation-sensitive contract checks for the packaged PR-review policy.
 *
 * Every policy branch has a passing fixture and a mutation that must turn it red with its own code. The
 * passing fixtures are the shipped templates themselves, filled in only where a template prints a
 * placeholder, so the suite also proves the templates satisfy the policy that ships beside them.
 *
 * Run: `node scripts/test-check-pr-review-body.mjs`
 */

import assert                                                  from 'node:assert/strict';
import {spawnSync}                                             from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir}                                                from 'node:os';
import {dirname, join}                                         from 'node:path';
import {fileURLToPath}                                         from 'node:url';
import {
    BLOCKER_CLASS, BUDGET_BYPASS, BUDGET_MANAGED, BUDGET_OVERRIDE, CLOSURE_PACKET_FIELDS, COMMENTED_CLOSURE,
    DROP_SUPERSEDE_FIELDS, DROP_SUPERSEDE_KINDS, EFFORT_PROFILES, INVISIBLE_STRUCTURE_ANCHORS, MICRO_CLASS,
    NUMERIC_METRIC_ANCHORS, ORIGIN_SESSION, PLAIN_WORDS_ANCHOR, PREMISE_ANCHORS, REMEDIES, REVIEW_TEMPLATES,
    ROUND_2_FINAL_METRICS_HEADING, ROUND_2_H1, ROUND_2_ROW, ROUND_2_VERBS, SKELETON_ANCHORS, VISIBLE_METRIC_ANCHORS,
    assertEnvelope, commentMarker, correctiveComment, isMicroDelta, isOutsideAuthor, judgeReview, plainWordsMissing,
    resolveActivation, reviewShape, round2DeclaredStatus, unfencedLines
} from './check-pr-review-body.mjs';

const
    here     = dirname(fileURLToPath(import.meta.url)),
    root     = join(here, '..'),
    GUARD    = join(here, 'check-pr-review-body.mjs'),
    UUID     = '0f0e0d0c-0b0a-4908-8706-050403020100',
    scratch  = [],
    failures = [];

let arms         = 0,
    // While true, every verdict must agree with the exported `plainWordsMissing`, the rule a pre-submit gate imports
    askPredicate = false;

/** @summary A scratch directory removed at the end of the run. */
function tempDir() {
    const dir = mkdtempSync(join(tmpdir(), 'pr-review-'));

    scratch.push(dir);
    return dir
}

/** @summary A shipped template, read from the given package root. */
function template(shape, base = root) {
    return readFileSync(join(base, REVIEW_TEMPLATES[shape]), 'utf8')
}

/** @summary Replaces a template's origin placeholder with a real Memory Core UUID line. */
function withOrigin(body) {
    return body.replace(/^(\s*[*-]\s+\*\*Origin Session ID:\*\*)\s.*$/m, `$1 ${UUID}`)
}

/** @summary Replaces a template's 6 numeric `0-100` and 1 categorical `[EFFORT_PROFILE]` placeholders. */
function withMetrics(body, profile = 'Maintenance') {
    return body
        .replaceAll('[0-100]', '92')
        .replace('[Quick Win | Heavy Lift | Maintenance | Architectural Pillar]', profile)
        .replace('[profile]', profile)
}

/** @summary Replaces exactly one occurrence, failing the suite when the fixture no longer carries it. */
function swap(body, from, to) {
    assert.ok(body.includes(from), `fixture lost "${from}"`);
    return body.replace(from, to)
}

/** @summary A review envelope around a body; the pull request is a team member's unless the options say otherwise. */
function envelope(body, {activation = null, authorAssociation = 'MEMBER', authorType = 'User', createdAt = '2026-10-28T12:00:00Z', reviewer = 'neo-opus-vega', state = 'APPROVED'} = {}) {
    return {budgetActivation: activation, pullRequest: {authorAssociation, authorType, createdAt, number: 42}, repository: 'neomjs/neo-agent-skills', review: {body, id: 7, reviewer, state}}
}

/**
 * @summary Asserts a verdict, and records every failing one for the privacy arms.
 * @param {String} label
 * @param {String} body
 * @param {Object} options Envelope options.
 * @param {String} code Expected code; `outcome` follows from it.
 * @param {String|null} [finding] Expected finding, when the arm pins one.
 */
function expect(label, body, options, code, finding) {
    const input   = envelope(body, options),
          verdict = judgeReview(input);

    assert.equal(verdict.code, code, `${label}: expected ${code}, got ${verdict.code} (${verdict.finding})`);
    finding !== undefined && assert.equal(verdict.finding, finding, `${label}: finding`);
    verdict.outcome === 'fail' && failures.push({input, verdict});
    arms++;

    if (askPredicate) {
        assert.equal(plainWordsMissing({body, pullRequest: input.pullRequest, state: input.review.state}), code === 'PLAIN_WORDS_MISSING', `${label}: plainWordsMissing disagrees with the verdict`);
        arms++
    }
}

/** @summary A mutation arm: the mutation must change the body, and the result must carry the given code. */
function mutate(label, body, change, options, code, finding) {
    const mutated = change(body);

    assert.notEqual(mutated, body, `${label}: mutation changed nothing`);
    expect(label, mutated, options, code, finding)
}

// ── The templates carry every anchor the policy declares ──────────────────────────────────────────────
//
// The binding the module's header promises. Checked against a mutated template too, so the check itself is
// shown to notice a renamed heading rather than passing on whatever it is given.
function bindingFailures(read) {
    const missing = [];

    Object.entries(SKELETON_ANCHORS).forEach(([shape, anchors]) => {
        anchors.forEach(anchor => !read(shape).includes(anchor) && missing.push(`${shape}: ${anchor}`))
    });

    ['canonical', 'follow-up'].forEach(shape => {
        [...VISIBLE_METRIC_ANCHORS, ...INVISIBLE_STRUCTURE_ANCHORS, ...PREMISE_ANCHORS.map(({token}) => token)]
            .forEach(anchor => !read(shape).includes(anchor) && missing.push(`${shape}: ${anchor}`))
    });

    [ROUND_2_FINAL_METRICS_HEADING, ...VISIBLE_METRIC_ANCHORS]
        .forEach(anchor => !read('round-2').includes(anchor) && missing.push(`round-2: ${anchor}`));

    // A field the judge reads is a label its template prints
    ['canonical', 'follow-up'].forEach(shape => {
        [`Disposition:** [${DROP_SUPERSEDE_KINDS.join(' | ')}]`, ...DROP_SUPERSEDE_FIELDS.map(label => `${label}:**`)]
            .forEach(field => !read(shape).includes(`- **${field}`) && missing.push(`${shape}: ${field}`))
    });

    CLOSURE_PACKET_FIELDS.forEach(label => !read('micro-delta').includes(`- **${label}:**`) && missing.push(`micro-delta: ${label}`));

    // The line the judge counts is a line: a template that only mentions the words does not carry it
    ['canonical', 'micro', 'micro-delta', 'round-2']
        .forEach(shape => !read(shape).split('\n').some(line => line.startsWith(PLAIN_WORDS_ANCHOR)) && missing.push(`${shape}: ${PLAIN_WORDS_ANCHOR}`));

    return missing
}

assert.deepEqual(bindingFailures(shape => template(shape)), [], 'a shipped template lost an anchor the policy declares');

{
    const renamed = shape => shape === 'round-2' ? template(shape).replace('### 🔚 Verdict', '### Verdict') : template(shape),
          unlined = shape => shape === 'micro'   ? template(shape).replace(PLAIN_WORDS_ANCHOR, 'In other words:') : template(shape);

    assert.deepEqual(bindingFailures(renamed), ['round-2: ### 🔚 Verdict'], 'the binding check must name a renamed heading');
    assert.deepEqual(bindingFailures(unlined), [`micro: ${PLAIN_WORDS_ANCHOR}`], 'the binding check must name a template that lost the plain-words line');
    arms += 2
}

// ── Passing fixtures: each shipped template, filled only where it prints a placeholder ───────────────
const
    full       = template('canonical').replace(/\[clean:[^\]\n]+\| escalated:[^\]\n]+\]/, 'clean: selection → setData → bound label'),
    canonical  = withMetrics(withOrigin(full)),
    followUp   = withMetrics(withOrigin(template('follow-up'))),
    micro      = template('micro').replace('[none / #N each / escalated: #N @owner]', 'none'),
    microDelta = withOrigin(template('micro-delta')),
    round2     = [
        ['**Status:** [Approved / Approve+Follow-Up / Comment]', '**Status:** Approved'],
        ['**Round-1 Review ID:** [reviewId or URL]', '**Round-1 Review ID:** 5683341608'],
        ['| ADDRESSED / DEFENDED / STILL_OPEN |', '| ADDRESSED |']
    ].reduce((body, [from, to]) => swap(body, from, to), withMetrics(withOrigin(template('round-2')), 'Maintenance'));

[
    ['canonical', canonical], ['follow-up', followUp], ['micro', micro], ['micro-delta', microDelta], ['round-2', round2]
].forEach(([shape, body]) => {
    assert.equal(reviewShape(body), shape, `${shape} template selects its own shape`);
    expect(`${shape} template, approved`, body, {}, 'REVIEW_SHAPE_VALID', null)
});

// Only the explicitly registered unconnected Dot can disclose unavailable MC; all other rules remain live.
{
    const dot         = {reviewer: 'neo-dot-dorothy'},
          unavailable = body => body.replace(UUID, 'Memory Core unavailable in Dot seat; exact head recorded.');

    [canonical, followUp, microDelta, round2].forEach(body => {
        expect('unconnected Dot discloses unavailable MC', unavailable(body), dot, 'REVIEW_SHAPE_VALID', null);
        expect('other agent cannot self-declare the exception', unavailable(body), {}, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
        expect('similarly named unknown Dot cannot self-declare', unavailable(body), {reviewer: 'neo-dot-unknown'}, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
        expect('Dot may still give a real origin UUID', body, dot, 'REVIEW_SHAPE_VALID', null)
    });

    expect('Dot canonical Request Changes with honest MC gap', `${unavailable(canonical)}\n[review-budget-managed]`, {...dot, state: 'CHANGES_REQUESTED'}, 'REVIEW_SHAPE_VALID', null);
    expect('Dot exact disclosure without suffix', canonical.replace(UUID, 'Memory Core unavailable in Dot seat'), dot, 'REVIEW_SHAPE_VALID', null);
    expect('Dot accepts alternate case and benign punctuation', canonical.replace(UUID, 'MEMORY CORE UNAVAILABLE IN DOT SEAT. Not connected.'), dot, 'REVIEW_SHAPE_VALID', null);
    expect('Dot disclosure with extra word is not exact', canonical.replace(UUID, 'Memory Core unavailable in Dot seat uncertain'), dot, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
    expect('Dot cannot omit origin without disclosure', canonical.replace(UUID, ''), dot, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
    expect('Dot cannot substitute harness identifier', canonical.replace(UUID, 'harness-123'), dot, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
    expect('Dot cannot hide disclosure in a fence', unavailable(canonical).replace(/^(\s*[*-]\s+\*\*Origin Session ID:\*\*[^\n]+)$/m, '~~~\n$1\n~~~'), dot, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
    expect('Dot still owes host trace', unavailable(canonical).split('\n').filter(line => !line.includes('Boyscout host-file check')).join('\n'), dot, 'TEMPLATE_INCOMPLETE');
    expect('Dot still owes plain words for outside contributor', unavailable(canonical).split('\n').filter(line => !line.startsWith(PLAIN_WORDS_ANCHOR)).join('\n'), {...dot, authorAssociation: 'FIRST_TIME_CONTRIBUTOR'}, 'PLAIN_WORDS_MISSING');
    expect('Dot still owes review metrics', unavailable(canonical).replaceAll('[ARCH_ALIGNMENT]', '[RENAMED]'), dot, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]')
}

// A class audit can name a failure in prose yet omit the one disposition the policy checks.
const hostLine    = canonical.split('\n').find(line => line.includes('Boyscout host-file check')),
      withoutHost = swap(canonical, hostLine, '');

{
    const auditStart = canonical.indexOf('### 🏛️ Neo Class'),
          nextAudit  = canonical.indexOf('### 🎯', auditStart),
          audit      = text => canonical.slice(0, auditStart) + text + '\n' + canonical.slice(nextAudit),
          active     = text => audit('### 🏛️ Neo Class & Engine Idiom Audit\n- [x] VDOM engine gate: N/A\n' + text);

    expect('class review deletes its finding', withoutHost, {}, 'TEMPLATE_INCOMPLETE');
    expect('the first review also needs a finding', withoutHost + '\n[review-budget-managed]', {state: 'CHANGES_REQUESTED'}, 'TEMPLATE_INCOMPLETE');
    expect('an audit pass is not the host trace', active('**Findings:** Pass. See construction notes.'), {}, 'TEMPLATE_INCOMPLETE');
    expect('a later section cannot supply the finding', active('') + '\n' + hostLine, {}, 'TEMPLATE_INCOMPLETE');
    expect('a quoted check is not a finding', active('> ' + hostLine), {}, 'TEMPLATE_INCOMPLETE');
    expect('a fenced check is not a finding', active('~~~\n' + hostLine + '\n~~~'), {}, 'TEMPLATE_INCOMPLETE');
    expect('an empty host field', active('**Host-file check:**'), {}, 'TEMPLATE_INCOMPLETE');
    expect('a host check reduced to pass', active('**Host-file check:** Pass'), {}, 'TEMPLATE_INCOMPLETE');
    expect('an expanded audit overrides a collapsed claim', active('### N/A Audits — 🏛️ 📑'), {}, 'TEMPLATE_INCOMPLETE');
    expect('one N/A checkbox cannot excuse an active audit', active('- [x] N/A for VDOM'), {}, 'TEMPLATE_INCOMPLETE');
    expect('omitting the entire audit', audit(''), {}, 'TEMPLATE_INCOMPLETE');
    expect('another collapsed audit', audit('### N/A Audits — 📑 📡'), {}, 'TEMPLATE_INCOMPLETE');
    expect('a whole non-class audit', audit('### 🏛️ Neo Class & Engine Idiom Audit\nN/A — public copy only.'), {}, 'REVIEW_SHAPE_VALID');
    expect('collapsed audits', audit('### N/A Audits — 🏛️ 📑\nN/A across listed dimensions: copy only.'), {}, 'REVIEW_SHAPE_VALID');
    expect('a human omits the finding', withoutHost, {reviewer: 'tobiu'}, 'REVIEWER_NOT_AGENT');
    expect('same-PR repair', active('**Host-file check:** RA-1') + '\n### Required Actions\n- [ ] RA-1. Fix initial views.\n[review-budget-managed]', {state: 'CHANGES_REQUESTED'}, 'REVIEW_SHAPE_VALID');
    expect('a stray RA mention is no repair', active('**Host-file check:** RA-1') + '\n### Required Actions\n- [ ] Re-read RA-1.\n[review-budget-managed]', {state: 'CHANGES_REQUESTED'}, 'TEMPLATE_INCOMPLETE');
    expect('approval cannot invent a repair', active('**Host-file check:** RA-1') + '\n### Required Actions\n- [ ] RA-1. Fix initial views.', {}, 'TEMPLATE_INCOMPLETE');
    expect('unrelated required action', active('**Host-file check:** RA-2') + '\n### Required Actions\n- [ ] RA-1. Fix initial views.\n[review-budget-managed]', {state: 'CHANGES_REQUESTED'}, 'TEMPLATE_INCOMPLETE')
}

// ── Who the policy judges ──────────────────────────────────────────────────────────────────────────
expect('a person reviews', 'LGTM', {reviewer: 'tobiu'}, 'REVIEWER_NOT_AGENT');
expect('an app reviews', 'LGTM', {reviewer: 'dependabot[bot]'}, 'REVIEWER_NOT_AGENT');
expect('an agent posts LGTM', 'LGTM', {}, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]');
expect('a dismissed review', 'LGTM', {state: 'DISMISSED'}, 'REVIEW_DISMISSED');

// ── Full template: visible misses are named, structural misses never are ──────────────────────────────
VISIBLE_METRIC_ANCHORS.forEach(tag => {
    mutate(`full review drops ${tag}`, canonical, body => body.replaceAll(tag, '[RENAMED]'), {}, 'TEMPLATE_INCOMPLETE', tag)
});

NUMERIC_METRIC_ANCHORS.forEach(tag => {
    mutate(`full review writes 105 for ${tag}`, canonical, body => swap(body, `\`${tag}\`**: 92`, `\`${tag}\`**: 105`), {}, 'TEMPLATE_INCOMPLETE', `${tag}: an integer score from 0 to 100`)
});

EFFORT_PROFILES.forEach(profile => {
    expect(`full review accepts effort profile ${profile}`, withMetrics(withOrigin(full), profile), {}, 'REVIEW_SHAPE_VALID', null)
});

mutate('full review keeps metric placeholders', canonical, () => withOrigin(full), {}, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]: an integer score from 0 to 100');
mutate('follow-up writes unchanged from prior review', followUp, body => swap(body, '`[ARCH_ALIGNMENT]`**: 92', '`[ARCH_ALIGNMENT]`**: unchanged from prior review'), {}, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]: an integer score from 0 to 100');
mutate('follow-up writes a numeric effort profile', followUp, body => swap(body, '`[EFFORT_PROFILE]`**: Maintenance', '`[EFFORT_PROFILE]`**: 85'), {}, 'TEMPLATE_INCOMPLETE', '[EFFORT_PROFILE]: Quick Win | Heavy Lift | Maintenance | Architectural Pillar');

PREMISE_ANCHORS.forEach(({label, token}) => {
    mutate(`full review drops ${label}`, canonical, body => body.replaceAll(token, '**Renamed:**'), {}, 'TEMPLATE_INCOMPLETE', label)
});

mutate('full review keeps the origin placeholder', canonical, () => withMetrics(full), {}, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
mutate('full review writes a harness id for its origin', canonical, body => body.replace(UUID, 'claude-session-42'), {}, 'TEMPLATE_INCOMPLETE');

INVISIBLE_STRUCTURE_ANCHORS.forEach(anchor => {
    mutate(`full review drops "${anchor}"`, canonical, body => body.replaceAll(anchor, 'Renamed'), {}, 'TEMPLATE_INCOMPLETE', null)
});

SKELETON_ANCHORS.canonical.forEach(heading => {
    mutate(`full review renames ${heading}`, canonical, body => body.replace(heading, '### Renamed'), {}, 'TEMPLATE_INCOMPLETE', null)
});

mutate('follow-up review renames a heading', followUp, body => body.replace('### 🔬 Premise Falsifiers', '### Falsifiers'), {}, 'TEMPLATE_INCOMPLETE', null);

// ── Micro-review: the light floor, selected only by a real H1 ─────────────────────────────────────────
mutate('micro-review claims an intense class', micro, body => swap(body, '**Class:** [micro | contained | mechanical]', '**Class:** intense'), {}, 'TEMPLATE_INCOMPLETE', 'Class: micro | contained | mechanical');
mutate('micro-review drops its glance', micro, body => body.replace('**Glance:**', '**Summary:**'), {}, 'TEMPLATE_INCOMPLETE', null);
expect('micro-review owes no UUID on its origin line', micro, {}, 'REVIEW_SHAPE_VALID');
assert.equal(reviewShape(`${canonical}\n\`\`\`\n# PR Micro-Review\n\`\`\``), 'canonical', 'a fenced micro header does not select the light floor');

// ── Micro-Delta and its COMMENTED CLOSURE ───────────────────────────────────────────────────────────
const closure = [
    ['- [ ] **COMMENTED CLOSURE**', '- [x] **COMMENTED CLOSURE**'],
    ['[consumers checked and result]', 'three consumers, unchanged'],
    ['[covered properties and remaining falsifier status]', 'all covered'],
    ['[carried findings vs new classes]', 'carried only'],
    ['[ticket / PR / evidence authority aligned]', 'aligned'],
    ['[the existing RA\'s named capability; allowed property refinements]', 'unchanged']
].reduce((body, [from, to]) => swap(body, from, to), microDelta);

mutate('micro-delta names a semantic blocker', microDelta, body => swap(body, '`[mechanical-hygiene | metadata-drift]`', '`semantic`'), {}, 'TEMPLATE_INCOMPLETE', 'Remaining Blocker Class: mechanical-hygiene | metadata-drift');
mutate('micro-delta drops its origin UUID', microDelta, body => body.replace(UUID, ''), {}, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
expect('closure packet, commented', closure, {state: 'COMMENTED'}, 'REVIEW_SHAPE_VALID');
mutate('closure packet submitted as Request Changes', closure, body => `${body}\n[review-budget-managed]`, {state: 'CHANGES_REQUESTED'}, 'COMMENTED_CLOSURE_STATE');
mutate('closure packet leaves a field unfilled', closure, body => swap(body, 'all covered', '[covered]'), {state: 'COMMENTED'}, 'TEMPLATE_INCOMPLETE', 'Falsifier/property matrix');
mutate('closure packet drops its heading', closure, body => swap(body, '### RC2 Closure Packet', '### Packet'), {state: 'COMMENTED'}, 'TEMPLATE_INCOMPLETE', 'RC2 Closure Packet');

// ── Round 2: shape, and the Status against its own table ─────────────────────────────────────────────
const
    round2MetricsBlock = new RegExp(`${ROUND_2_FINAL_METRICS_HEADING}[\\s\\S]*?(?=### 🔚 Verdict)`),
    stillOpen          = swap(swap(round2, '| ADDRESSED |', '| STILL_OPEN |'), '**Status:** Approved', '**Status:** Comment'),
    stillOpenNoMetrics = stillOpen.replace(round2MetricsBlock, ''),
    round2MicroExempt  = round2.replace(round2MetricsBlock, `${ROUND_2_FINAL_METRICS_HEADING}\n\nN/A — Cycle 1 was Micro-Review\n\n`);

expect('Round 2 with an open item, commented', stillOpen, {state: 'COMMENTED'}, 'REVIEW_SHAPE_VALID');
expect('Round 2 with an open item and no metrics section, commented', stillOpenNoMetrics, {state: 'COMMENTED'}, 'REVIEW_SHAPE_VALID');
expect('Round 2 Approve+Follow-Up with Maintenance metrics', swap(round2, '**Status:** Approved', '**Status:** Approve+Follow-Up'), {}, 'REVIEW_SHAPE_VALID');
expect('Round 2 Approved with N/A — Cycle 1 was Micro-Review', round2MicroExempt, {}, 'REVIEW_SHAPE_VALID');
mutate('Round 2 Approved omits final metrics', round2, body => body.replace(round2MetricsBlock, `${ROUND_2_FINAL_METRICS_HEADING}\n\n`), {}, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]');
mutate('Round 2 Approve+Follow-Up omits final metrics', swap(round2, '**Status:** Approved', '**Status:** Approve+Follow-Up'), body => body.replace(round2MetricsBlock, `${ROUND_2_FINAL_METRICS_HEADING}\n\n`), {}, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]');
mutate('Round 2 Approved drops Final Evaluation Metrics heading', round2, body => swap(body, ROUND_2_FINAL_METRICS_HEADING, '### Metrics'), {}, 'TEMPLATE_INCOMPLETE', null);
mutate('Round 2 Approved writes numeric effort profile', round2, body => swap(body, '`[EFFORT_PROFILE]`**: Maintenance', '`[EFFORT_PROFILE]`**: 90'), {}, 'TEMPLATE_INCOMPLETE', '[EFFORT_PROFILE]: Quick Win | Heavy Lift | Maintenance | Architectural Pillar');
mutate('Round 2 Approved writes out-of-range numeric metric', round2, body => swap(body, '`[ARCH_ALIGNMENT]`**: 92', '`[ARCH_ALIGNMENT]`**: 101'), {}, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]: an integer score from 0 to 100');
mutate('Round 2 keeps the metric tag and score in one table cell', round2, body => swap(body, '`[ARCH_ALIGNMENT]`**: 92', '`[ARCH_ALIGNMENT]`** | 92'), {}, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]: an integer score from 0 to 100');
mutate('Round 2 declares no Status', round2, body => swap(body, '**Status:** Approved', 'Status: approved'), {}, 'ROUND_2_STATE_INCOHERENT', 'no `**Status:**` line');
mutate('Round 2 declares Request Changes', round2, body => swap(body, '**Status:** Approved', '**Status:** Request Changes'), {}, 'ROUND_2_STATE_INCOHERENT', 'a `**Status:**` outside the legal Round-2 set');
mutate('Round 2 approves an open item', stillOpen, body => swap(body, '**Status:** Comment', '**Status:** Approved'), {}, 'ROUND_2_STATE_INCOHERENT', 'a STILL_OPEN row under a Status other than Comment');
mutate('Round 2 cites no review', round2, body => swap(body, '5683341608', '[reviewId or URL]'), {}, 'TEMPLATE_INCOMPLETE', 'Round-1 Review ID: the review this round dispositions');
mutate('Round 2 dispositions nothing', round2, body => swap(body, '| ADDRESSED |', '| done |'), {}, 'TEMPLATE_INCOMPLETE', 'a disposition row: ADDRESSED, DEFENDED or STILL_OPEN');
mutate('Round 2 mints a checklist', round2, body => `${body}\n- [ ] one more thing`, {}, 'TEMPLATE_INCOMPLETE', 'no new action checklist: prior actions live in the disposition table');
mutate('Round 2 drops its origin UUID', round2, body => body.replace(UUID, ''), {}, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
mutate('Round 2 shortens its H1', round2, body => swap(body, '# PR Review — Round 2 (disposition only)', '# PR Review — Round 2'), {}, 'TEMPLATE_INCOMPLETE', null);
expect('Round 2 with a CRLF Status line', round2.replaceAll('\n', '\r\n'), {}, 'REVIEW_SHAPE_VALID');

// A review body is reviewer-controlled text of up to 65,536 characters. The Status capture this replaced spent
// 353 ms on 20,000 tabs and grew with their square; a linear scan answers the full body in well under the deadline.
{
    const started = process.hrtime.bigint();

    expect('Round 2 with a 60,000-tab Status line', `# PR Review — Round 2\n**Status:**a${'\t'.repeat(60000)}\u0001`, {}, 'ROUND_2_STATE_INCOHERENT');
    assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 250, 'the Status line is read in linear time')
}

// ── Round 2: an approval routes every defect it names ─────────────────────────────────────────────────
//
// The red is an approving evidence cell that names two defects as "observations for later, not actions".
const
    evidence = `[file:line, commit, or the author's rationale you accepted]`,
    deferred = swap(round2, evidence, 'Verdict first: the candidate is better. Two observations for later, not actions: the hook names render smaller than their own details, and the bounded list opens scrolled to the focused hook.');

expect('Round 2 approves a deferred defect', deferred, {}, 'NAMED_DEFECT_UNROUTED', 'an ADDRESSED row defers a defect it names');
expect('Round 2 approves a past-tense fix', swap(round2, evidence, 'Moved the hooks into `MembersList` at `80fd2d3768`; both frames re-read.'), {}, 'REVIEW_SHAPE_VALID');
expect('Round 2 names a fix pushed as a follow-up commit', swap(round2, evidence, 'Fixed in the follow-up commit `80fd2d3768`.'), {}, 'REVIEW_SHAPE_VALID');
expect('Round 2 names a completed follow-up', swap(round2, evidence, 'The follow-up fixed the clipping.'), {}, 'REVIEW_SHAPE_VALID');
expect('Round 2 leaves a defect for a follow-up', swap(round2, evidence, 'Leave the clipping for a follow-up.'), {}, 'NAMED_DEFECT_UNROUTED', 'an ADDRESSED row defers a defect it names');
expect('Round 2 routes a follow-up to a filed ticket', swap(round2, evidence, 'Leave the clipping for a follow-up: neomjs/neo#22811.'), {}, 'REVIEW_SHAPE_VALID');
mutate('Round 2 routes the deferral to a filed ticket', deferred, body => swap(body, 'focused hook.', 'focused hook. Filed as neomjs/neo#22811.'), {}, 'REVIEW_SHAPE_VALID');
mutate('Round 2 retracts the deferral', deferred, body => swap(body, 'focused hook.', 'focused hook. I retract both.'), {}, 'REVIEW_SHAPE_VALID');
mutate('Round 2 defers on a Frame critique line', round2, body => `${body}\n**Frame critique:** the clipped header is for later.`, {}, 'NAMED_DEFECT_UNROUTED', 'a `Frame critique:` line defers a defect it names');
expect('Round 2 quotes a Round-1 action that says follow-up', swap(round2, '[exact prior text]', 'Name the follow-up in the body.'), {}, 'REVIEW_SHAPE_VALID');
expect('Round 2 Approve+Follow-Up keeps its own route', swap(deferred, '**Status:** Approved', '**Status:** Approve+Follow-Up'), {}, 'REVIEW_SHAPE_VALID');
expect('Round 2 comments on a deferral', swap(deferred, '**Status:** Approved', '**Status:** Comment'), {state: 'COMMENTED'}, 'REVIEW_SHAPE_VALID');
expect('Round 2 fences an example deferral', `${round2}\n\`\`\`\n| RA-9 | x | ADDRESSED | for later |\n\`\`\``, {}, 'REVIEW_SHAPE_VALID');
expect('a Round 1 review notes a frame defect for later', `${canonical}\nFrame critique: the clipped header is for later.`, {}, 'REVIEW_SHAPE_VALID');
expect('a person approves a deferred defect', deferred, {reviewer: 'tobiu'}, 'REVIEWER_NOT_AGENT');

// Keep the evidence next to the disposition. The issue in the header belongs to the feature.
{
    const challenge = '\n- **Challenge**: Leave the competing guide writers as architecture debt for a follow-up.',
          metric    = swap(round2, '[Reason]', 'Leave this architecture defect for a follow-up.'),
          noteOnly  = '\n- [x] **Boyscout host-file check (above PR scope):** escalated: defect-note',
          route     = ' escalated: #81 @neo-maintainer — guide stays blocked after admission',
          routed    = canonical + challenge + route;

    expect('host note alone', canonical + noteOnly, {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expect('unfilled host disposition', canonical + '\n- [ ] **Boyscout host-file check:** [clean | escalated: #N / defect-note]', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expect('bare host clean with prompt', canonical + '\n- [ ] **Boyscout host-file check (above PR scope):** trace a live state change: clean', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expect('bare host clean', canonical + '\n- [x] **Boyscout host-file check:** clean', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expect('host trace', canonical + '\n- [x] **Boyscout host-file check:** clean: selection → setData → bound label', {}, 'REVIEW_SHAPE_VALID');
    expect('host trace ascii arrow', canonical + '\n- [x] **Boyscout host-file check:** clean: selection -> setData -> bound label', {}, 'REVIEW_SHAPE_VALID');
    expect('host trace template placeholder', canonical + '\n- [x] **Boyscout host-file check:** clean: `<input> → <writer> → <consumers>`', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expect('host arrow before bare clean', canonical + '\n- [x] **Boyscout host-file check:** see A → B. clean', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expect('host trace without consumer', canonical + '\n- [x] **Boyscout host-file check:** clean: selection → setData', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expect('micro host note', micro + '\n**Inherited CI defects (outstanding, verified), including after retries, or host-file debt:** escalated: defect-note', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expect('micro qualified line none', micro, {}, 'REVIEW_SHAPE_VALID');
    expect('micro qualified line CI each', swap(micro, 'or host-file debt:** none', 'or host-file debt:** #12 each'), {}, 'REVIEW_SHAPE_VALID');
    expect('micro qualified line escalated', swap(micro, 'or host-file debt:** none', 'or host-file debt:** escalated: #81 @neo-gpt-euclid'), {}, 'ARCHITECTURE_DEBT_UNVERIFIED');
    expect('the issue in a different finding is unrelated', canonical + challenge + '\n**Findings:** #81 @neo-maintainer', {state: 'CHANGES_REQUESTED'}, 'ARCHITECTURE_DEBT_UNROUTED');
    expect('architecture deduction defers repair', metric, {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expect('explicit out-of-scope deduction', swap(round2, '[Reason]', "Deducted because the duplicated desk protocol is out of this PR's scope."), {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expect('a score with a tradeoff', swap(round2, '[Reason]', 'Deducted for the extra dispatch, measured at 1 ms.'), {}, 'REVIEW_SHAPE_VALID');
    expect('deferred rendering is not deferred work', swap(round2, '[Reason]', 'The architecture handles deferred rendering.'), {}, 'REVIEW_SHAPE_VALID');
    expect('no surviving debt', canonical + '\n- **Challenge**: No architecture debt left for a follow-up.', {}, 'REVIEW_SHAPE_VALID');
    expect('verified debt outside scope', canonical + '\n**Findings:** inherited architecture debt out of scope.', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expect('an unverified idea is not a finding', canonical + '\n- **Challenge**: Hypothesis — consider a follow-up refactor.', {}, 'REVIEW_SHAPE_VALID');
    expect('a placeholder cannot carry a handoff', canonical + challenge + ' escalated: #81 @maintainer', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expect('escalation needs a maintainer', canonical + challenge + ' escalated: #81', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expect('foreign number is not local', canonical + challenge + ' escalated: other/repo#81 @neo-maintainer', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expect('unobserved owner', routed, {}, 'ARCHITECTURE_DEBT_UNVERIFIED');
    expect('a human review', routed, {reviewer: 'tobiu'}, 'REVIEWER_NOT_AGENT');
    expect('a quoted action', swap(round2, '[exact prior text]', 'Architecture debt: escalated: defect-note'), {}, 'REVIEW_SHAPE_VALID');
    expect('a fenced illustration', canonical + '\n~~~' + noteOnly + '\n~~~', {}, 'REVIEW_SHAPE_VALID');
    expect('speculative shared abstraction', canonical + '\n- **Challenge**: Hypothesis — a shared desk might simplify the next example.', {}, 'REVIEW_SHAPE_VALID');
    expect('a fix in the next commit', swap(round2, '[Reason]', 'Fixed the architecture defect in a follow-up commit.'), {}, 'REVIEW_SHAPE_VALID');
    expect('existing CI evidence', micro + '\n**Inherited CI defects or host-file debt:** CI: #81 after retry.', {}, 'REVIEW_SHAPE_VALID');

    const repository = 'neomjs/neo-agent-skills',
          observed   = {
              nameWithOwner: repository,
              pullRequest  : {number: 42, closingIssuesReferences: {nodes: [], pageInfo: {hasNextPage: false}}},
              t81          : {__typename: 'Issue', number: 81, state: 'OPEN'}
          },
          check = (body, debtRepository = observed) => judgeReview({...envelope(body), debtRepository}).code;

    assert.equal(check(routed), 'REVIEW_SHAPE_VALID');
    assert.equal(check(swap(canonical, hostLine, '**Findings:** The timer outlives the button.' + route)), 'REVIEW_SHAPE_VALID');
    assert.equal(check(routed, {...observed, nameWithOwner: 'other/repo'}), 'ARCHITECTURE_DEBT_UNVERIFIED');
    assert.equal(check(routed, {...observed, pullRequest: {...observed.pullRequest, number: 41}}), 'ARCHITECTURE_DEBT_UNVERIFIED');
    assert.equal(check(routed + challenge + route.replace('#81', '#82')), 'ARCHITECTURE_DEBT_UNVERIFIED');
    assert.equal(check(routed + noteOnly), 'ARCHITECTURE_DEBT_UNROUTED');
    assert.equal(check(swap(round2, '[Reason]', 'Deferred refactor.' + route)), 'REVIEW_SHAPE_VALID');
    assert.equal(check(swap(round2, '[Reason]', 'Deferred refactor.' + route).replace('| ADDRESSED |', '| STILL_OPEN |')), 'ROUND_2_STATE_INCOHERENT');
    arms += 8
}

// ── A plain COMMENT owes no template, and opens no demand packet in any budget state ──────────────────
const note = 'One naming note, nothing blocking.';

expect('a plain comment', note, {state: 'COMMENTED'}, 'COMMENT_SUPPLEMENTARY');
mutate('a comment opens a checkbox demand', note, body => `${body}\n\n### Required Actions\n- [ ] rename the helper`, {state: 'COMMENTED'}, 'COMMENT_ACTION_PACKET', '1 new required-action item(s)');
mutate('a comment opens an RA line', note, body => `${body}\n\n## Required Action\nRA-1: guard the boundary`, {state: 'COMMENTED'}, 'COMMENT_ACTION_PACKET');
mutate('a managed comment opens a demand', note, body => `${body}\n[review-budget-managed]\n### Required Actions\n- [ ] x`, {state: 'COMMENTED'}, 'COMMENT_ACTION_PACKET');
expect('a fenced example packet', `${note}\n\`\`\`\n### Required Actions\n- [ ] example\n\`\`\``, {state: 'COMMENTED'}, 'COMMENT_SUPPLEMENTARY');
expect('a quoted carried action', `${note}\n### Required Actions\n> - [ ] carried from round one`, {state: 'COMMENTED'}, 'COMMENT_SUPPLEMENTARY');
expect('unchecked options outside the section', `${note}\n### Verdict\n- [ ] **APPROVED**`, {state: 'COMMENTED'}, 'COMMENT_SUPPLEMENTARY');
expect('a checked box is no demand', `${note}\n### Required Actions\n- [x] done`, {state: 'COMMENTED'}, 'COMMENT_SUPPLEMENTARY');

// ── Drop+Supersede: a terminal Request Changes with a complete contract ───────────────────────────────
//
// Filled where the full template prints the fields, as a real review does: a field is read from its first line.
const
    terminal      = [
        ['**Status:** [Approved / Approve+Follow-Up / Request Changes / Drop+Supersede / Comment]', '**Status:** Drop+Supersede'],
        ['- **Decision**: [Approve / Approve+Follow-Up / Request Changes / Drop+Supersede]', '- **Decision**: Drop+Supersede'],
        ['- **Disposition:** [implementation-off | ticket-prescription-off | ticket-premise-dead]', '- **Disposition:** ticket-prescription-off'],
        ['[exact paths/lines/anchors proving the premise failure]', 'the caller passes no reader'],
        ['[what is reusable, where it lands, and what is discarded]', 'the parser survives'],
        ['[ticket / amended ticket / closure artifact]', 'a fresh leaf'],
        ['[successor URL or anchor that cites this salvage map]', 'the leaf body']
    ],
    dropSupersede = terminal.reduce((body, [from, to]) => swap(body, from, to), `${canonical}\n[review-budget-managed]`);

expect('a complete Drop+Supersede', dropSupersede, {state: 'CHANGES_REQUESTED'}, 'REVIEW_SHAPE_VALID');
expect('a Drop+Supersede approved', dropSupersede, {}, 'DROP_SUPERSEDE_STATE');
mutate('Drop+Supersede without its Decision line', dropSupersede, body => swap(body, '- **Decision**: Drop+Supersede\n', ''), {state: 'CHANGES_REQUESTED'}, 'DROP_SUPERSEDE_INCOMPLETE', 'the Status and Decision lines both read Drop+Supersede');
mutate('Drop+Supersede with an unknown disposition', dropSupersede, body => swap(body, 'ticket-prescription-off', 'other'), {state: 'CHANGES_REQUESTED'}, 'DROP_SUPERSEDE_INCOMPLETE', 'Disposition: implementation-off | ticket-prescription-off | ticket-premise-dead');
mutate('Drop+Supersede leaves a placeholder', dropSupersede, body => swap(body, 'the parser survives', '[salvage]'), {state: 'CHANGES_REQUESTED'}, 'DROP_SUPERSEDE_INCOMPLETE', 'Salvage map');
mutate('Drop+Supersede writes TBD', dropSupersede, body => swap(body, 'a fresh leaf', 'TBD'), {state: 'CHANGES_REQUESTED'}, 'DROP_SUPERSEDE_INCOMPLETE', 'Successor landing pad');
expect('Drop+Supersede on the Micro-Delta form', [microDelta, '[review-budget-managed]', ...dropSupersede.split('\n').filter(line => terminal.some(([, to]) => line.includes(to)))].join('\n'), {state: 'CHANGES_REQUESTED'}, 'DROP_SUPERSEDE_INCOMPLETE', 'the full or follow-up template, not the Micro-Delta one');

// ── Review budget: a Request Changes after activation owes provenance ─────────────────────────────────
const
    history   = (nodes, extra = {}) => ({base: 'dev', closingPullRequests: {hasNextPage: false, nodes, totalCount: nodes.length, ...extra}, issue: 15257}),
    activated = history([{baseRefName: 'dev', mergedAt: '2026-07-16T20:54:31Z', number: 15307, state: 'MERGED'}]),
    rc        = (extra = {}) => ({state: 'CHANGES_REQUESTED', ...extra});

expect('registered unconnected Dot owes no MCP budget provenance', canonical, rc({reviewer: 'neo-dot-dorothy'}), 'REVIEW_SHAPE_VALID');
expect('registered Dot honest origin and no budget marker', canonical.replace(UUID, 'Memory Core unavailable in Dot seat'), rc({reviewer: 'neo-dot-dorothy', activation: activated}), 'REVIEW_SHAPE_VALID');
expect('registered Dot remains exempt when budget activation is unprovable', canonical, rc({reviewer: 'neo-dot-dorothy', activation: history(activated.closingPullRequests.nodes, {hasNextPage: true})}), 'REVIEW_SHAPE_VALID');
expect('unknown Dot still owes budget provenance', canonical, rc({reviewer: 'neo-dot-unknown'}), 'BUDGET_PROVENANCE_MISSING');
expect('registered Dot cannot claim a managed budget override', `${canonical}\n[review-budget-managed] [review-budget-override]`, rc({reviewer: 'neo-dot-dorothy'}), 'BUDGET_OVERRIDE_UNMANAGED');
expect('registered Dot still owes required template evidence', canonical.replaceAll('[ARCH_ALIGNMENT]', '[RENAMED]'), rc({reviewer: 'neo-dot-dorothy'}), 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]');
expect('no activation coordinate, no provenance', canonical, rc(), 'BUDGET_PROVENANCE_MISSING');
expect('managed provenance', `${canonical}\n[review-budget-managed]`, rc(), 'REVIEW_SHAPE_VALID');
expect('a disclosed bypass', `${canonical}\n[review-budget-bypass] reason: the MCP server was down`, rc(), 'REVIEW_SHAPE_VALID');
expect('a bypass without a reason', `${canonical}\n[review-budget-bypass] reason:`, rc(), 'BUDGET_PROVENANCE_MISSING');
expect('an override without the managed path', `${canonical}\n[review-budget-override]`, rc(), 'BUDGET_OVERRIDE_UNMANAGED');
expect('an override on the managed path', `${canonical}\n[review-budget-managed] [review-budget-override]`, rc(), 'REVIEW_SHAPE_VALID');
expect('an approval owes no provenance', canonical, {}, 'REVIEW_SHAPE_VALID');
expect('a pull request opened before activation', canonical, rc({activation: activated, createdAt: '2026-07-01T00:00:00Z'}), 'REVIEW_SHAPE_VALID');
expect('a pull request opened after activation', canonical, rc({activation: activated}), 'BUDGET_PROVENANCE_MISSING');
expect('no merge into the base yet', canonical, rc({activation: history([{baseRefName: 'main', mergedAt: '2026-07-16T20:54:31Z', number: 1, state: 'MERGED'}])}), 'REVIEW_SHAPE_VALID');
expect('a history with another page', canonical, rc({activation: history(activated.closingPullRequests.nodes, {hasNextPage: true})}), 'BUDGET_ACTIVATION_UNPROVABLE');
expect('a history shorter than its count', canonical, rc({activation: history(activated.closingPullRequests.nodes, {totalCount: 2})}), 'BUDGET_ACTIVATION_UNPROVABLE');
expect('a merge with no time', canonical, rc({activation: history([{baseRefName: 'dev', mergedAt: null, number: 1, state: 'MERGED'}])}), 'BUDGET_ACTIVATION_UNPROVABLE');
expect('an unreadable history', canonical, rc({activation: {base: 'dev', closingPullRequests: {}, issue: 15257}}), 'BUDGET_ACTIVATION_UNPROVABLE');
expect('an activated budget and no creation time', canonical, rc({activation: activated, createdAt: 'soon'}), 'BUDGET_COHORT_UNKNOWN');
expect('no coordinate needs no creation time', `${canonical}\n[review-budget-managed]`, rc({createdAt: 'soon'}), 'REVIEW_SHAPE_VALID');

// ── The rules the Brain's managed gate imports instead of copying ─────────────────────────────────────
{
    const
        both    = `${micro}\n${round2}`,
        closure = swap(microDelta, '- [ ] **COMMENTED CLOSURE**', '- [x] **COMMENTED CLOSURE**'),
        merge   = (number, mergedAt) => ({baseRefName: 'dev', mergedAt, number, state: 'MERGED'}),
        early   = merge(20, '2026-07-16T20:54:31Z'),
        later   = merge(30, '2026-07-17T08:00:00Z'),
        tie     = merge(10, '2026-07-16T20:54:31Z'),
        long    = `a${' '.repeat(40000)}\u0001`;

    // No importer can change a rule for the others, and the row pattern keeps no lastIndex between calls
    [ROUND_2_VERBS, CLOSURE_PACKET_FIELDS, DROP_SUPERSEDE_KINDS, DROP_SUPERSEDE_FIELDS].forEach(list => assert.ok(Object.isFrozen(list), `${list[0]}'s list is frozen`));
    assert.equal(ROUND_2_ROW.global, false, 'the row pattern is not global');
    assert.ok(ROUND_2_VERBS.every(verb => ROUND_2_ROW.exec(`| 1 | ${verb} | done |`)[1] === verb), 'the row pattern captures every disposition');

    assert.ok(ORIGIN_SESSION.test(canonical) && !ORIGIN_SESSION.test(template('canonical')), 'the origin line needs a UUID');
    assert.ok(COMMENTED_CLOSURE.test(closure) && !COMMENTED_CLOSURE.test(microDelta), 'only a checked closure option counts');
    assert.ok(['micro', 'contained', 'mechanical'].every(blast => MICRO_CLASS.test(`**Class:** ${blast}`)) && !MICRO_CLASS.test('**Class:** micro-ish'), 'the micro classes');
    assert.ok(['mechanical-hygiene', 'metadata-drift'].every(blocker => BLOCKER_CLASS.test(blocker)) && !BLOCKER_CLASS.test('mechanical'), 'the blocker classes');
    assert.ok(BUDGET_BYPASS.test(`${canonical}\n[review-budget-bypass] reason: the MCP server was down`) && !BUDGET_BYPASS.test('[review-budget-bypass] reason:'), 'a bypass carries its reason');
    expect('the exported managed marker after activation', `${canonical}\n${BUDGET_MANAGED}`, rc({activation: activated}), 'REVIEW_SHAPE_VALID');
    expect('the exported override alone', `${canonical}\n${BUDGET_OVERRIDE}`, rc(), 'BUDGET_OVERRIDE_UNMANAGED');

    // Each predicate reads its own shape; reviewShape dispatches the micro H1, then Round 2, then Micro-Delta
    assert.ok(ROUND_2_H1.test(both) && reviewShape(both) === 'micro', 'a micro H1 outranks the Round-2 H1');
    assert.ok(isMicroDelta(microDelta) && !isMicroDelta(canonical), 'the Micro-Delta predicate');
    assert.ok(isMicroDelta(`${round2}\n${microDelta}`) && reviewShape(`${round2}\n${microDelta}`) === 'round-2', 'the predicate reads a Micro-Delta that dispatches as Round 2');
    assert.deepEqual(unfencedLines('a\n```\nb\n~~~\nc\n```\r\nd'), ['a', 'd'], 'a tilde line inside a backtick fence stays inside it');

    assert.equal(round2DeclaredStatus(round2), 'approved', 'the declared Status');
    assert.equal(round2DeclaredStatus('**Status:** **Approve+Follow-Up**'), 'approve+follow-up', 'emphasis removed, lowercased');
    assert.equal(round2DeclaredStatus('# PR Review — Round 2\n**Status:**'), null, 'a label without a value');

    const started = process.hrtime.bigint();

    assert.equal(round2DeclaredStatus(`**Status:**${long}`), long, 'the value of a 40,000-space line');
    assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 100, 'the Status line is read in linear time');

    assert.deepEqual(resolveActivation(history([later, early])), {activatedMs: Date.parse(early.mergedAt), pullRequest: early}, 'the earliest merge activates, wherever it is listed');
    assert.equal(resolveActivation(history([later, early, tie])).pullRequest, tie, 'a shared millisecond resolves to the lower number');
    assert.deepEqual(resolveActivation(history([])), {activatedMs: null, pullRequest: null}, 'no merge into the base');
    assert.deepEqual(resolveActivation(history([early], {hasNextPage: true})), {code: 'BUDGET_ACTIVATION_UNPROVABLE'}, 'a partial history still fails closed');
}

// ── An approval of an outside author's pull request carries one plain-words line ─────────────────────
//
// Each approving template prints the line as a bracketed placeholder in its opening slot, so a template left as shipped
// is the red and a sentence in its place the green. Only an outside author's APPROVED review is judged for it.
const
    slot        = `${PLAIN_WORDS_ANCHOR} [Outside authors only, on approval: what someone using the engine now sees or can do, without the project's vocabulary.]`,
    sentence    = `${PLAIN_WORDS_ANCHOR} You can now drag a card from one window into another.`,
    outside     = {authorAssociation: 'FIRST_TIME_CONTRIBUTOR'},
    outsiders   = ['CONTRIBUTOR', 'FIRST_TIMER', 'FIRST_TIME_CONTRIBUTOR', 'MANNEQUIN', 'NONE'],
    team        = ['COLLABORATOR', 'MEMBER', 'OWNER'],
    dropLine    = text => text.replace(`${slot}\n\n`, ''),
    written     = swap(canonical, slot, sentence),
    withoutLine = dropLine(canonical);

askPredicate = true;

[['full', canonical], ['micro', micro], ['Micro-Delta', microDelta], ['Round 2', round2]].forEach(([label, body]) => {
    expect(`${label} approval of an outside author keeps the placeholder`, body, outside, 'PLAIN_WORDS_MISSING', null);
    expect(`${label} approval of an outside author writes its sentence`, swap(body, slot, sentence), outside, 'REVIEW_SHAPE_VALID', null);
    mutate(`${label} approval of an outside author drops the line`, body, dropLine, outside, 'PLAIN_WORDS_MISSING', null)
});

mutate('an outside approval writes two lines', written, text => swap(text, sentence, `${sentence}\n\n${PLAIN_WORDS_ANCHOR} Cards move between windows now.`), outside, 'PLAIN_WORDS_MISSING', null);
mutate('an outside approval leaves the line empty', written, text => swap(text, sentence, PLAIN_WORDS_ANCHOR), outside, 'PLAIN_WORDS_MISSING', null);
mutate('an outside approval writes TBD', written, text => swap(text, sentence, `${PLAIN_WORDS_ANCHOR} TBD`), outside, 'PLAIN_WORDS_MISSING', null);
mutate('an outside approval bullets the line', written, text => swap(text, sentence, `- ${sentence}`), outside, 'PLAIN_WORDS_MISSING', null);
mutate('an outside approval indents the line', written, text => swap(text, sentence, `   ${sentence}`), outside, 'REVIEW_SHAPE_VALID', null);
mutate('an outside approval parts two lines with a lone CR', written, text => swap(text, sentence, `${sentence}\r${PLAIN_WORDS_ANCHOR} Cards move between windows now.`), outside, 'PLAIN_WORDS_MISSING', null);
expect('an outside Round 2 approval with CRLF line ends', swap(round2, slot, sentence).replaceAll('\n', '\r\n'), outside, 'REVIEW_SHAPE_VALID', null);
expect('an outside approval quotes the template line in a fence', swap(written, sentence, `${sentence}\n\n\`\`\`\n${slot}\n\`\`\``), outside, 'REVIEW_SHAPE_VALID', null);

outsiders.forEach(authorAssociation => {
    expect(`${authorAssociation} approval without the line`, withoutLine, {authorAssociation}, 'PLAIN_WORDS_MISSING', null)
});

team.forEach(authorAssociation => {
    expect(`${authorAssociation} approval without the line`, withoutLine, {authorAssociation}, 'REVIEW_SHAPE_VALID', null)
});

expect('a Bot author\'s approval without the line', withoutLine, {authorAssociation: 'NONE', authorType: 'Bot'}, 'REVIEW_SHAPE_VALID', null);
expect('an outside Request Changes without the line', `${withoutLine}\n[review-budget-managed]`, {...outside, state: 'CHANGES_REQUESTED'}, 'REVIEW_SHAPE_VALID', null);
expect('an outside comment without the line', note, {...outside, state: 'COMMENTED'}, 'COMMENT_SUPPLEMENTARY', null);
expect('a dismissed approval of an outside author', withoutLine, {...outside, state: 'DISMISSED'}, 'REVIEW_DISMISSED', null);

// The predicate reads the review and its author, never the reviewer: a person's review is outside the lint, and a gate
// that imports the predicate serves agent seats only
askPredicate = false;

expect('a person approves an outside author\'s pull request', withoutLine, {...outside, reviewer: 'tobiu'}, 'REVIEWER_NOT_AGENT', null);

[...outsiders, ...team].forEach(authorAssociation => {
    assert.equal(isOutsideAuthor({authorAssociation, authorType: 'User'}), outsiders.includes(authorAssociation), `${authorAssociation} is ${team.includes(authorAssociation) ? 'the team' : 'outside'}`);
    assert.equal(isOutsideAuthor({authorAssociation, authorType: 'Bot'}), false, `a Bot with ${authorAssociation} is never outside`)
});
arms += (outsiders.length + team.length) * 2;

// ── Nothing invisible, and nothing the reviewer wrote, reaches a finding or the comment ──────────────
{
    const
        never   = [...INVISIBLE_STRUCTURE_ANCHORS, ROUND_2_FINAL_METRICS_HEADING, ...Object.values(SKELETON_ANCHORS).flat()],
        canary  = 'CANARY-7f3a',
        planted = [
            judgeReview(envelope(swap(round2, '**Status:** Approved', `**Status:** ${canary}`))),
            judgeReview(envelope(`${note}\n### Required Actions\n- [ ] ${canary}`, {state: 'COMMENTED'}))
        ];

    assert.deepEqual(planted.map(({code}) => code), ['ROUND_2_STATE_INCOHERENT', 'COMMENT_ACTION_PACKET']);

    Object.values(REMEDIES).forEach(remedy => never.forEach(anchor => assert.ok(!remedy.includes(anchor), `a remedy names "${anchor}"`)));

    failures.forEach(({input, verdict}) => {
        const comment = correctiveComment(input, verdict);

        never.forEach(anchor => {
            assert.ok(!String(verdict.finding).includes(anchor), `${verdict.code} names "${anchor}" in its finding`);
            assert.ok(!comment.includes(anchor), `${verdict.code} names "${anchor}" in its comment`)
        })
    });

    planted.forEach(verdict => {
        assert.ok(!String(verdict.finding).includes(canary), 'a finding echoes the review body');
        assert.ok(!correctiveComment(envelope(''), verdict).includes(canary), 'the comment echoes the review body')
    });
    arms += 3
}

// ── The comment: one per review, pointing at the template the failure is about ───────────────────────
{
    const
        input   = envelope('LGTM'),
        comment = correctiveComment(input, judgeReview(input));

    assert.ok(comment.startsWith(`${commentMarker(7)}\n`), 'the marker opens the comment');
    assert.ok(comment.includes('@neo-opus-vega') && comment.includes('pullrequestreview-7'), 'the comment addresses the review');
    assert.ok(comment.includes(REVIEW_TEMPLATES.canonical), 'a template miss points at its template');
    assert.ok(correctiveComment(input, {code: 'ROUND_2_STATE_INCOHERENT', finding: null, outcome: 'fail', shape: 'round-2'}).includes(REVIEW_TEMPLATES['round-2']));
    assert.ok(correctiveComment(input, {code: 'DROP_SUPERSEDE_STATE', finding: null, outcome: 'fail', shape: 'canonical'}).includes(REVIEW_TEMPLATES['follow-up']));
    const budgetComment = correctiveComment(input, {code: 'BUDGET_PROVENANCE_MISSING', finding: null, outcome: 'fail', shape: 'canonical'});

    assert.ok(Object.values(REVIEW_TEMPLATES).every(path => !budgetComment.includes(path)), 'a budget failure names no template');

    const plainWordsComment = correctiveComment(input, {code: 'PLAIN_WORDS_MISSING', finding: null, outcome: 'fail', shape: 'micro'});

    assert.ok(plainWordsComment.includes(REVIEW_TEMPLATES.micro), 'a missing plain-words line points at the template whose opening slot carries it');
    assert.ok(plainWordsComment.includes(`${PLAIN_WORDS_ANCHOR} …`) && plainWordsComment.includes('opening slot'), 'its remedy names the line and the opening slot');
    arms += 7
}

// ── The envelope is validated before anything is judged ──────────────────────────────────────────────
[
    ['a missing budgetActivation key', input => { delete input.budgetActivation }],
    ['a pull request without its author association', input => { delete input.pullRequest.authorAssociation }],
    ['a pull request without its author type', input => { delete input.pullRequest.authorType }],
    ['an empty author association', input => { input.pullRequest.authorAssociation = '' }],
    ['an author type that is not text', input => { input.pullRequest.authorType = null }],
    ['a bare repository name', input => { input.repository = 'neo' }],
    ['a review without an id', input => { delete input.review.id }],
    ['a pending review', input => { input.review.state = 'PENDING' }],
    ['an anonymous reviewer', input => { input.review.reviewer = '' }],
    ['a body that is not text', input => { input.review.body = null }],
    ['an activation without its issue', input => { input.budgetActivation = {base: 'dev', closingPullRequests: {}} }]
].forEach(([label, damage]) => {
    const input = envelope(canonical);

    assert.doesNotThrow(() => assertEnvelope(input), 'the base envelope is valid');
    damage(input);
    assert.throws(() => assertEnvelope(input), TypeError, `${label} must be refused`);
    arms++
});

// ── The CLI, as a real process ───────────────────────────────────────────────────────────────────────
function cli(args, input, guard = GUARD) {
    const dir  = tempDir(),
          file = join(dir, 'envelope.json');

    typeof input === 'string' ? writeFileSync(file, input) : writeFileSync(file, JSON.stringify(input));

    const result = spawnSync(process.execPath, [guard, '--envelope', file, ...args], {encoding: 'utf8'});

    return {code: result.status, dir, stderr: result.stderr, stdout: result.stdout}
}

{
    const passing = envelope(canonical),
          failing = envelope('LGTM');

    assert.equal(cli([], passing).code, 0, 'a valid review exits 0');
    assert.equal(cli([], envelope('LGTM', {reviewer: 'tobiu'})).code, 0, 'an unenforced review exits 0');

    const red = cli([], failing);

    assert.equal(red.code, 1, 'a policy failure exits 1');
    assert.match(red.stderr, /TEMPLATE_INCOMPLETE/);

    const written = join(tempDir(), 'comment.md');

    assert.equal(cli(['--comment-file', written], failing).code, 1);
    assert.ok(readFileSync(written, 'utf8').startsWith(commentMarker(7)), 'a failure writes its comment');

    const clean = join(tempDir(), 'comment.md');

    assert.equal(cli(['--comment-file', clean], passing).code, 0);
    assert.ok(!existsSync(clean), 'a pass writes no comment');

    assert.deepEqual(JSON.parse(cli(['--json'], failing).stdout), judgeReview(failing), '--json prints the verdict');

    assert.equal(cli([], '{not json').code, 2, 'unreadable JSON exits 2');
    assert.equal(cli(['--json'], '{not json').stdout.trim(), JSON.stringify({code: 'ENVELOPE_INVALID', finding: null, outcome: 'error', shape: null}));

    const {budgetActivation, ...withoutKey} = passing;

    assert.match(cli([], withoutKey).stderr, /budgetActivation/, 'a missing key is named');
    assert.equal(cli([], withoutKey).code, 2);

    const unattributed = envelope(canonical),
          unwritten    = cli([], envelope(canonical, outside));

    delete unattributed.pullRequest.authorType;
    assert.match(cli([], unattributed).stderr, /malformed review envelope: pullRequest\.authorType/, 'a missing author type is named');
    assert.equal(cli([], unattributed).code, 2);
    assert.equal(unwritten.code, 1, 'an outside approval without its plain-words line exits 1');
    assert.match(unwritten.stderr, /PLAIN_WORDS_MISSING/);
    assert.equal(cli(['--bogus'], passing).code, 2, 'an unknown flag exits 2');
    assert.equal(spawnSync(process.execPath, [GUARD], {encoding: 'utf8'}).status, 2, 'no --envelope exits 2');

    // A bin is a symlink once installed; the entrypoint guard must still run the check through one.
    const link = join(tempDir(), 'linked-guard.mjs');

    symlinkSync(GUARD, link);
    assert.equal(cli([], failing, link).code, 1, 'the guard runs through a symlinked entrypoint');
    arms += 16
}

// ── The published package: policy, bin, subpath and templates in; workflows and tests out ───────────
{
    const listing = spawnSync('npm', ['pack', '--dry-run', '--json'], {cwd: root, encoding: 'utf8'});

    assert.equal(listing.status, 0, `npm pack --dry-run failed: ${listing.stderr}`);

    const files = JSON.parse(listing.stdout)[0].files.map(({path}) => path);

    ['scripts/check-pr-review-body.mjs', ...Object.values(REVIEW_TEMPLATES)].forEach(path => assert.ok(files.includes(path), `the package ships ${path}`));
    assert.ok(!files.some(path => path.startsWith('.github/') || /scripts\/test-/.test(path)), 'the package ships no workflow or test source');

    const packDir = tempDir(),
          packed  = spawnSync('npm', ['pack', '--silent', '--pack-destination', packDir], {cwd: root, encoding: 'utf8'});

    assert.equal(packed.status, 0, `npm pack failed: ${packed.stderr}`);

    const installDir = tempDir();

    writeFileSync(join(installDir, 'package.json'), JSON.stringify({name: 'pr-review-fixture', private: true, version: '1.0.0'}));

    const installed = spawnSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', join(packDir, packed.stdout.trim().split('\n').pop())], {cwd: installDir, encoding: 'utf8'});

    assert.equal(installed.status, 0, `npm install failed: ${installed.stderr}`);

    const
        packageRoot = join(installDir, 'node_modules', 'neo-agent-skills'),
        envelopes   = tempDir(),
        run         = input => {
            const file = join(envelopes, `${arms++}.json`);

            writeFileSync(file, JSON.stringify(input));
            return spawnSync('npx', ['--no-install', 'neo-agent-skills-pr-review-body', '--envelope', file], {cwd: installDir, encoding: 'utf8'}).status
        };

    assert.deepEqual(bindingFailures(shape => template(shape, packageRoot)), [], 'the packed templates carry every declared anchor');
    assert.equal(run(envelope(canonical)), 0, 'the packed bin passes a valid review');
    assert.equal(run(envelope(withoutHost)), 1, 'the packed bin rejects an omitted class finding');
    assert.equal(run(envelope(canonical + '\n**Architecture debt:** escalated: defect-note')), 1, 'the packed bin rejects a note-only route');
    assert.equal(run(envelope('LGTM')), 1, 'the packed bin fails an invalid one');
    assert.equal(run(envelope(canonical, outside)), 1, 'the packed bin fails an outside approval that keeps the plain-words placeholder');
    assert.equal(run(envelope(written, outside)), 0, 'the packed bin passes one that writes its sentence');

    const imported = spawnSync(process.execPath, ['-e', "const m = require('neo-agent-skills/pr-review-policy'); process.stdout.write(typeof m.judgeReview + '/' + typeof m.architectureDebtRoutes)"], {cwd: installDir, encoding: 'utf8'});

    assert.equal(imported.stdout, 'function/function', `the workflow and judge resolve the packed policy: ${imported.stderr}`)
}

scratch.forEach(dir => rmSync(dir, {force: true, recursive: true}));

console.log(`check-pr-review-body: ${arms} contract arms green.`);
