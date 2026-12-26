#!/usr/bin/env node
/**
 * @summary Mutation-sensitive contract checks for the packaged PR-review policy.
 *
 * Every policy branch has a passing fixture and a mutation that must turn it red with its own code. The
 * passing fixtures are the shipped templates themselves, filled in only where a template prints a
 * placeholder, so the suite also proves the templates satisfy the policy that ships beside them.
 *
 * Run: `node --test scripts/test-check-pr-review-body.mjs` or `node scripts/test-check-pr-review-body.mjs`
 */

import assert                                                                      from 'node:assert/strict';
import {spawnSync}                                                                 from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir}                                                                    from 'node:os';
import {dirname, join}                                                             from 'node:path';
import {after, before, describe, it}                                               from 'node:test';
import {fileURLToPath}                                                             from 'node:url';
import {
    BLOCKER_CLASS, BUDGET_BYPASS, BUDGET_MANAGED, BUDGET_OVERRIDE, CLOSURE_PACKET_FIELDS, COMMENTED_CLOSURE,
    DROP_SUPERSEDE_FIELDS, DROP_SUPERSEDE_KINDS, EFFORT_PROFILES, INVISIBLE_STRUCTURE_ANCHORS, MICRO_CLASS,
    NUMERIC_METRIC_ANCHORS, ORIGIN_SESSION, PLAIN_WORDS_ANCHOR, PREMISE_ANCHORS, REMEDIES, REVIEW_TEMPLATES,
    ROUND_2_FINAL_METRICS_HEADING, ROUND_2_H1, ROUND_2_ROW, ROUND_2_VERBS, SKELETON_ANCHORS, VISIBLE_METRIC_ANCHORS,
    assertEnvelope, commentMarker, correctiveComment, isMicroDelta, isOutsideAuthor, judgeReview, plainWordsMissing,
    resolveActivation, reviewShape, round2DeclaredStatus, unfencedLines
} from './check-pr-review-body.mjs';

const
    here        = dirname(fileURLToPath(import.meta.url)),
    root        = join(here, '..'),
    GUARD       = join(here, 'check-pr-review-body.mjs'),
    UUID        = '0f0e0d0c-0b0a-4908-8706-050403020100',
    policyCases = [];

/** @summary Creates a temp directory removed automatically when the test finishes. */
function makeTempDir(t, prefix = 'pr-review-') {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    t.after(() => rmSync(dir, {force: true, recursive: true}));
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

/** @summary Verifies a policy verdict and optionally cross-checks the exported `plainWordsMissing` predicate. */
function assertVerdict(label, body, options, code, finding, checkPlainWords) {
    const input   = envelope(body, options),
          verdict = judgeReview(input);

    assert.equal(verdict.code, code, `${label}: expected ${code}, got ${verdict.code} (${verdict.finding})`);
    finding !== undefined && assert.equal(verdict.finding, finding, `${label}: finding`);

    if (checkPlainWords) {
        assert.equal(
            plainWordsMissing({body, pullRequest: input.pullRequest, state: input.review.state}),
            code === 'PLAIN_WORDS_MISSING',
            `${label}: plainWordsMissing disagrees with the verdict`
        )
    }
}

/**
 * @summary Registers an individual test arm for a policy verdict and records its input for privacy verification.
 * @param {String} label
 * @param {String} body
 * @param {Object} options Envelope options.
 * @param {String} code Expected code; `outcome` follows from it.
 * @param {String|null} [finding] Expected finding, when the arm pins one.
 * @param {Object} [config]
 * @param {Boolean} [config.checkPlainWords=false] Also assert agreement with `plainWordsMissing`.
 */
function expectReview(label, body, options, code, finding, {checkPlainWords = false} = {}) {
    policyCases.push({makeInput: () => envelope(body, options)});
    it(label, () => {
        assertVerdict(label, body, options, code, finding, checkPlainWords)
    })
}

/** @summary Registers an individual mutation test arm: the mutation must change the body and produce the expected code. */
function mutateReview(label, body, change, options, code, finding, {checkPlainWords = false} = {}) {
    policyCases.push({makeInput: () => envelope(change(body), options)});
    it(label, () => {
        const mutated = change(body);

        assert.notEqual(mutated, body, `${label}: mutation changed nothing`);
        assertVerdict(label, mutated, options, code, finding, checkPlainWords)
    })
}

/** @summary Checks that every declared anchor and field label exists in the templates supplied by `read`. */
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

/** @summary Runs the review-body CLI against an envelope written to a test-scoped temp dir. */
function cli(t, args, input, guard = GUARD) {
    const dir  = makeTempDir(t, 'pr-review-'),
          file = join(dir, 'envelope.json');

    typeof input === 'string' ? writeFileSync(file, input) : writeFileSync(file, JSON.stringify(input));

    const result = spawnSync(process.execPath, [guard, '--envelope', file, ...args], {encoding: 'utf8'});

    return {code: result.status, dir, stderr: result.stderr, stdout: result.stdout}
}

// Passing fixtures: each shipped template, filled only where it prints a placeholder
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
    ].reduce((body, [from, to]) => swap(body, from, to), withMetrics(withOrigin(template('round-2')), 'Maintenance')),
    hostLine    = canonical.split('\n').find(line => line.includes('Boyscout host-file check')),
    withoutHost = swap(canonical, hostLine, ''),
    note        = 'One naming note, nothing blocking.',
    slot        = `${PLAIN_WORDS_ANCHOR} [Outside authors only, on approval: what someone using the engine now sees or can do, without the project's vocabulary.]`,
    sentence    = `${PLAIN_WORDS_ANCHOR} You can now drag a card from one window into another.`,
    outside     = {authorAssociation: 'FIRST_TIME_CONTRIBUTOR'},
    outsiders   = ['CONTRIBUTOR', 'FIRST_TIMER', 'FIRST_TIME_CONTRIBUTOR', 'MANNEQUIN', 'NONE'],
    team        = ['COLLABORATOR', 'MEMBER', 'OWNER'],
    dropLine    = text => text.replace(`${slot}\n\n`, ''),
    written     = swap(canonical, slot, sentence),
    withoutLine = dropLine(canonical),
    history     = (nodes, extra = {}) => ({base: 'dev', closingPullRequests: {hasNextPage: false, nodes, totalCount: nodes.length, ...extra}, issue: 15257}),
    activated   = history([{baseRefName: 'dev', mergedAt: '2026-07-16T20:54:31Z', number: 15307, state: 'MERGED'}]),
    rc          = (extra = {}) => ({state: 'CHANGES_REQUESTED', ...extra});

describe('template-to-policy anchor binding', () => {
    it('every shipped template carries every anchor the policy declares', () => {
        assert.deepEqual(bindingFailures(shape => template(shape)), [], 'a shipped template lost an anchor the policy declares')
    });

    it('names a renamed heading in a mutated template', () => {
        const renamed = shape => shape === 'round-2' ? template(shape).replace('### 🔚 Verdict', '### Verdict') : template(shape);

        assert.deepEqual(bindingFailures(renamed), ['round-2: ### 🔚 Verdict'], 'the binding check must name a renamed heading')
    });

    it('names a template that lost the plain-words line', () => {
        const unlined = shape => shape === 'micro' ? template(shape).replace(PLAIN_WORDS_ANCHOR, 'In other words:') : template(shape);

        assert.deepEqual(bindingFailures(unlined), [`micro: ${PLAIN_WORDS_ANCHOR}`], 'the binding check must name a template that lost the plain-words line')
    })
});

describe('passing shipped templates', () => {
    for (const [shape, body] of [
        ['canonical', canonical], ['follow-up', followUp], ['micro', micro], ['micro-delta', microDelta], ['round-2', round2]
    ]) {
        policyCases.push({makeInput: () => envelope(body, {})});
        it(`${shape} template, approved`, () => {
            assert.equal(reviewShape(body), shape, `${shape} template selects its own shape`);
            assertVerdict(`${shape} template, approved`, body, {}, 'REVIEW_SHAPE_VALID', null, false)
        })
    }
});

describe('registered unconnected Dot provenance', () => {
    const dot         = {reviewer: 'neo-dot-dorothy'},
          unavailable = body => body.replace(UUID, 'Memory Core unavailable in Dot seat; exact head recorded.');

    for (const [shape, body] of [
        ['canonical', canonical], ['follow-up', followUp], ['micro-delta', microDelta], ['round-2', round2]
    ]) {
        expectReview(`unconnected Dot discloses unavailable MC (${shape})`, unavailable(body), dot, 'REVIEW_SHAPE_VALID', null);
        expectReview(`other agent cannot self-declare the exception (${shape})`, unavailable(body), {}, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
        expectReview(`similarly named unknown Dot cannot self-declare (${shape})`, unavailable(body), {reviewer: 'neo-dot-unknown'}, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
        expectReview(`Dot may still give a real origin UUID (${shape})`, body, dot, 'REVIEW_SHAPE_VALID', null)
    }

    expectReview('Dot canonical Request Changes with honest MC gap', `${unavailable(canonical)}\n[review-budget-managed]`, {...dot, state: 'CHANGES_REQUESTED'}, 'REVIEW_SHAPE_VALID', null);
    expectReview('Dot exact disclosure without suffix', canonical.replace(UUID, 'Memory Core unavailable in Dot seat'), dot, 'REVIEW_SHAPE_VALID', null);
    expectReview('Dot accepts alternate case and benign punctuation', canonical.replace(UUID, 'MEMORY CORE UNAVAILABLE IN DOT SEAT. Not connected.'), dot, 'REVIEW_SHAPE_VALID', null);
    expectReview('Dot disclosure with extra word is not exact', canonical.replace(UUID, 'Memory Core unavailable in Dot seat uncertain'), dot, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
    expectReview('Dot cannot omit origin without disclosure', canonical.replace(UUID, ''), dot, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
    expectReview('Dot cannot substitute harness identifier', canonical.replace(UUID, 'harness-123'), dot, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
    expectReview('Dot cannot hide disclosure in a fence', unavailable(canonical).replace(/^(\s*[*-]\s+\*\*Origin Session ID:\*\*[^\n]+)$/m, '~~~\n$1\n~~~'), dot, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
    expectReview('Dot still owes host trace', unavailable(canonical).split('\n').filter(line => !line.includes('Boyscout host-file check')).join('\n'), dot, 'TEMPLATE_INCOMPLETE');
    expectReview('Dot still owes plain words for outside contributor', unavailable(canonical).split('\n').filter(line => !line.startsWith(PLAIN_WORDS_ANCHOR)).join('\n'), {...dot, authorAssociation: 'FIRST_TIME_CONTRIBUTOR'}, 'PLAIN_WORDS_MISSING');
    expectReview('Dot still owes review metrics', unavailable(canonical).replaceAll('[ARCH_ALIGNMENT]', '[RENAMED]'), dot, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]')
});

describe('class audit and Boyscout host-file check', () => {
    const auditStart = canonical.indexOf('### 🏛️ Neo Class'),
          nextAudit  = canonical.indexOf('### 🎯', auditStart),
          audit      = text => canonical.slice(0, auditStart) + text + '\n' + canonical.slice(nextAudit),
          active     = text => audit('### 🏛️ Neo Class & Engine Idiom Audit\n- [x] VDOM engine gate: N/A\n' + text);

    expectReview('class review deletes its finding', withoutHost, {}, 'TEMPLATE_INCOMPLETE');
    expectReview('the first review also needs a finding', withoutHost + '\n[review-budget-managed]', {state: 'CHANGES_REQUESTED'}, 'TEMPLATE_INCOMPLETE');
    expectReview('an audit pass is not the host trace', active('**Findings:** Pass. See construction notes.'), {}, 'TEMPLATE_INCOMPLETE');
    expectReview('a later section cannot supply the finding', active('') + '\n' + hostLine, {}, 'TEMPLATE_INCOMPLETE');
    expectReview('a quoted check is not a finding', active('> ' + hostLine), {}, 'TEMPLATE_INCOMPLETE');
    expectReview('a fenced check is not a finding', active('~~~\n' + hostLine + '\n~~~'), {}, 'TEMPLATE_INCOMPLETE');
    expectReview('an empty host field', active('**Host-file check:**'), {}, 'TEMPLATE_INCOMPLETE');
    expectReview('a host check reduced to pass', active('**Host-file check:** Pass'), {}, 'TEMPLATE_INCOMPLETE');
    expectReview('an expanded audit overrides a collapsed claim', active('### N/A Audits — 🏛️ 📑'), {}, 'TEMPLATE_INCOMPLETE');
    expectReview('one N/A checkbox cannot excuse an active audit', active('- [x] N/A for VDOM'), {}, 'TEMPLATE_INCOMPLETE');
    expectReview('omitting the entire audit', audit(''), {}, 'TEMPLATE_INCOMPLETE');
    expectReview('another collapsed audit', audit('### N/A Audits — 📑 📡'), {}, 'TEMPLATE_INCOMPLETE');
    expectReview('a whole non-class audit', audit('### 🏛️ Neo Class & Engine Idiom Audit\nN/A — public copy only.'), {}, 'REVIEW_SHAPE_VALID');
    expectReview('collapsed audits', audit('### N/A Audits — 🏛️ 📑\nN/A across listed dimensions: copy only.'), {}, 'REVIEW_SHAPE_VALID');
    expectReview('a human omits the finding', withoutHost, {reviewer: 'tobiu'}, 'REVIEWER_NOT_AGENT');
    expectReview('same-PR repair', active('**Host-file check:** RA-1') + '\n### Required Actions\n- [ ] RA-1. Fix initial views.\n[review-budget-managed]', {state: 'CHANGES_REQUESTED'}, 'REVIEW_SHAPE_VALID');
    expectReview('a stray RA mention is no repair', active('**Host-file check:** RA-1') + '\n### Required Actions\n- [ ] Re-read RA-1.\n[review-budget-managed]', {state: 'CHANGES_REQUESTED'}, 'TEMPLATE_INCOMPLETE');
    expectReview('approval cannot invent a repair', active('**Host-file check:** RA-1') + '\n### Required Actions\n- [ ] RA-1. Fix initial views.', {}, 'TEMPLATE_INCOMPLETE');
    expectReview('unrelated required action', active('**Host-file check:** RA-2') + '\n### Required Actions\n- [ ] RA-1. Fix initial views.\n[review-budget-managed]', {state: 'CHANGES_REQUESTED'}, 'TEMPLATE_INCOMPLETE')
});

describe('reviewer and review-state scope', () => {
    expectReview('a person reviews', 'LGTM', {reviewer: 'tobiu'}, 'REVIEWER_NOT_AGENT');
    expectReview('an app reviews', 'LGTM', {reviewer: 'dependabot[bot]'}, 'REVIEWER_NOT_AGENT');
    expectReview('an agent posts LGTM', 'LGTM', {}, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]');
    expectReview('a dismissed review', 'LGTM', {state: 'DISMISSED'}, 'REVIEW_DISMISSED')
});

describe('full and follow-up template anchors, metrics, premise, and skeleton', () => {
    VISIBLE_METRIC_ANCHORS.forEach(tag => {
        mutateReview(`full review drops ${tag}`, canonical, body => body.replaceAll(tag, '[RENAMED]'), {}, 'TEMPLATE_INCOMPLETE', tag)
    });

    NUMERIC_METRIC_ANCHORS.forEach(tag => {
        mutateReview(`full review writes 105 for ${tag}`, canonical, body => swap(body, `\`${tag}\`**: 92`, `\`${tag}\`**: 105`), {}, 'TEMPLATE_INCOMPLETE', `${tag}: an integer score from 0 to 100`)
    });

    EFFORT_PROFILES.forEach(profile => {
        expectReview(`full review accepts effort profile ${profile}`, withMetrics(withOrigin(full), profile), {}, 'REVIEW_SHAPE_VALID', null)
    });

    mutateReview('full review keeps metric placeholders', canonical, () => withOrigin(full), {}, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]: an integer score from 0 to 100');
    mutateReview('follow-up writes unchanged from prior review', followUp, body => swap(body, '`[ARCH_ALIGNMENT]`**: 92', '`[ARCH_ALIGNMENT]`**: unchanged from prior review'), {}, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]: an integer score from 0 to 100');
    mutateReview('follow-up writes a numeric effort profile', followUp, body => swap(body, '`[EFFORT_PROFILE]`**: Maintenance', '`[EFFORT_PROFILE]`**: 85'), {}, 'TEMPLATE_INCOMPLETE', '[EFFORT_PROFILE]: Quick Win | Heavy Lift | Maintenance | Architectural Pillar');

    PREMISE_ANCHORS.forEach(({label, token}) => {
        mutateReview(`full review drops ${label}`, canonical, body => body.replaceAll(token, '**Renamed:**'), {}, 'TEMPLATE_INCOMPLETE', label)
    });

    mutateReview('full review keeps the origin placeholder', canonical, () => withMetrics(full), {}, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
    mutateReview('full review writes a harness id for its origin', canonical, body => body.replace(UUID, 'claude-session-42'), {}, 'TEMPLATE_INCOMPLETE');

    INVISIBLE_STRUCTURE_ANCHORS.forEach(anchor => {
        mutateReview(`full review drops "${anchor}"`, canonical, body => body.replaceAll(anchor, 'Renamed'), {}, 'TEMPLATE_INCOMPLETE', null)
    });

    SKELETON_ANCHORS.canonical.forEach(heading => {
        mutateReview(`full review renames ${heading}`, canonical, body => body.replace(heading, '### Renamed'), {}, 'TEMPLATE_INCOMPLETE', null)
    });

    mutateReview('follow-up review renames a heading', followUp, body => body.replace('### 🔬 Premise Falsifiers', '### Falsifiers'), {}, 'TEMPLATE_INCOMPLETE', null)
});

describe('micro-review floor', () => {
    mutateReview('micro-review claims an intense class', micro, body => swap(body, '**Class:** [micro | contained | mechanical]', '**Class:** intense'), {}, 'TEMPLATE_INCOMPLETE', 'Class: micro | contained | mechanical');
    mutateReview('micro-review drops its glance', micro, body => body.replace('**Glance:**', '**Summary:**'), {}, 'TEMPLATE_INCOMPLETE', null);
    expectReview('micro-review owes no UUID on its origin line', micro, {}, 'REVIEW_SHAPE_VALID');

    it('a fenced micro header does not select the light floor', () => {
        assert.equal(reviewShape(`${canonical}\n\`\`\`\n# PR Micro-Review\n\`\`\``), 'canonical', 'a fenced micro header does not select the light floor')
    })
});

describe('micro-delta and COMMENTED CLOSURE', () => {
    const closure = [
        ['- [ ] **COMMENTED CLOSURE**', '- [x] **COMMENTED CLOSURE**'],
        ['[consumers checked and result]', 'three consumers, unchanged'],
        ['[covered properties and remaining falsifier status]', 'all covered'],
        ['[carried findings vs new classes]', 'carried only'],
        ['[ticket / PR / evidence authority aligned]', 'aligned'],
        ["[the existing RA's named capability; allowed property refinements]", 'unchanged']
    ].reduce((body, [from, to]) => swap(body, from, to), microDelta);

    mutateReview('micro-delta names a semantic blocker', microDelta, body => swap(body, '`[mechanical-hygiene | metadata-drift]`', '`semantic`'), {}, 'TEMPLATE_INCOMPLETE', 'Remaining Blocker Class: mechanical-hygiene | metadata-drift');
    mutateReview('micro-delta drops its origin UUID', microDelta, body => body.replace(UUID, ''), {}, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
    expectReview('closure packet, commented', closure, {state: 'COMMENTED'}, 'REVIEW_SHAPE_VALID');
    mutateReview('closure packet submitted as Request Changes', closure, body => `${body}\n[review-budget-managed]`, {state: 'CHANGES_REQUESTED'}, 'COMMENTED_CLOSURE_STATE');
    mutateReview('closure packet leaves a field unfilled', closure, body => swap(body, 'all covered', '[covered]'), {state: 'COMMENTED'}, 'TEMPLATE_INCOMPLETE', 'Falsifier/property matrix');
    mutateReview('closure packet drops its heading', closure, body => swap(body, '### RC2 Closure Packet', '### Packet'), {state: 'COMMENTED'}, 'TEMPLATE_INCOMPLETE', 'RC2 Closure Packet')
});

describe('Round 2 shape, metrics, and Status coherence', () => {
    const
        round2MetricsBlock = new RegExp(`${ROUND_2_FINAL_METRICS_HEADING}[\\s\\S]*?(?=### 🔚 Verdict)`),
        stillOpen          = swap(swap(round2, '| ADDRESSED |', '| STILL_OPEN |'), '**Status:** Approved', '**Status:** Comment'),
        stillOpenNoMetrics = stillOpen.replace(round2MetricsBlock, ''),
        round2MicroExempt  = round2.replace(round2MetricsBlock, `${ROUND_2_FINAL_METRICS_HEADING}\n\nN/A — Cycle 1 was Micro-Review\n\n`);

    expectReview('Round 2 with an open item, commented', stillOpen, {state: 'COMMENTED'}, 'REVIEW_SHAPE_VALID');
    expectReview('Round 2 with an open item and no metrics section, commented', stillOpenNoMetrics, {state: 'COMMENTED'}, 'REVIEW_SHAPE_VALID');
    expectReview('Round 2 Approve+Follow-Up with Maintenance metrics', swap(round2, '**Status:** Approved', '**Status:** Approve+Follow-Up'), {}, 'REVIEW_SHAPE_VALID');
    expectReview('Round 2 Approved with N/A — Cycle 1 was Micro-Review', round2MicroExempt, {}, 'REVIEW_SHAPE_VALID');
    mutateReview('Round 2 Approved omits final metrics', round2, body => body.replace(round2MetricsBlock, `${ROUND_2_FINAL_METRICS_HEADING}\n\n`), {}, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]');
    mutateReview('Round 2 Approve+Follow-Up omits final metrics', swap(round2, '**Status:** Approved', '**Status:** Approve+Follow-Up'), body => body.replace(round2MetricsBlock, `${ROUND_2_FINAL_METRICS_HEADING}\n\n`), {}, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]');
    mutateReview('Round 2 Approved drops Final Evaluation Metrics heading', round2, body => swap(body, ROUND_2_FINAL_METRICS_HEADING, '### Metrics'), {}, 'TEMPLATE_INCOMPLETE', null);
    mutateReview('Round 2 Approved writes numeric effort profile', round2, body => swap(body, '`[EFFORT_PROFILE]`**: Maintenance', '`[EFFORT_PROFILE]`**: 90'), {}, 'TEMPLATE_INCOMPLETE', '[EFFORT_PROFILE]: Quick Win | Heavy Lift | Maintenance | Architectural Pillar');
    mutateReview('Round 2 Approved writes out-of-range numeric metric', round2, body => swap(body, '`[ARCH_ALIGNMENT]`**: 92', '`[ARCH_ALIGNMENT]`**: 101'), {}, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]: an integer score from 0 to 100');
    mutateReview('Round 2 keeps the metric tag and score in one table cell', round2, body => swap(body, '`[ARCH_ALIGNMENT]`**: 92', '`[ARCH_ALIGNMENT]`** | 92'), {}, 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]: an integer score from 0 to 100');
    mutateReview('Round 2 declares no Status', round2, body => swap(body, '**Status:** Approved', 'Status: approved'), {}, 'ROUND_2_STATE_INCOHERENT', 'no `**Status:**` line');
    mutateReview('Round 2 declares Request Changes', round2, body => swap(body, '**Status:** Approved', '**Status:** Request Changes'), {}, 'ROUND_2_STATE_INCOHERENT', 'a `**Status:**` outside the legal Round-2 set');
    mutateReview('Round 2 approves an open item', stillOpen, body => swap(body, '**Status:** Comment', '**Status:** Approved'), {}, 'ROUND_2_STATE_INCOHERENT', 'a STILL_OPEN row under a Status other than Comment');
    mutateReview('Round 2 cites no review', round2, body => swap(body, '5683341608', '[reviewId or URL]'), {}, 'TEMPLATE_INCOMPLETE', 'Round-1 Review ID: the review this round dispositions');
    mutateReview('Round 2 dispositions nothing', round2, body => swap(body, '| ADDRESSED |', '| done |'), {}, 'TEMPLATE_INCOMPLETE', 'a disposition row: ADDRESSED, DEFENDED or STILL_OPEN');
    mutateReview('Round 2 mints a checklist', round2, body => `${body}\n- [ ] one more thing`, {}, 'TEMPLATE_INCOMPLETE', 'no new action checklist: prior actions live in the disposition table');
    mutateReview('Round 2 drops its origin UUID', round2, body => body.replace(UUID, ''), {}, 'TEMPLATE_INCOMPLETE', 'Origin Session ID: a Memory Core UUID on its own line');
    mutateReview('Round 2 shortens its H1', round2, body => swap(body, '# PR Review — Round 2 (disposition only)', '# PR Review — Round 2'), {}, 'TEMPLATE_INCOMPLETE', null);
    expectReview('Round 2 with a CRLF Status line', round2.replaceAll('\n', '\r\n'), {}, 'REVIEW_SHAPE_VALID');

    // A review body can carry up to 65,536 characters; the Status scan must finish in linear time.
    const tabBody = `# PR Review — Round 2\n**Status:**a${'\t'.repeat(60000)}\u0001`;
    policyCases.push({makeInput: () => envelope(tabBody, {})});
    it('Round 2 with a 60,000-tab Status line runs in linear time', () => {
        const started = process.hrtime.bigint();

        assertVerdict('Round 2 with a 60,000-tab Status line', tabBody, {}, 'ROUND_2_STATE_INCOHERENT', undefined, false);
        assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 250, 'the Status line is read in linear time')
    })
});

describe('Round 2 approval routes every named defect', () => {
    const
        evidence = `[file:line, commit, or the author's rationale you accepted]`,
        deferred = swap(round2, evidence, 'Verdict first: the candidate is better. Two observations for later, not actions: the hook names render smaller than their own details, and the bounded list opens scrolled to the focused hook.');

    expectReview('Round 2 approves a deferred defect', deferred, {}, 'NAMED_DEFECT_UNROUTED', 'an ADDRESSED row defers a defect it names');
    expectReview('Round 2 approves a past-tense fix', swap(round2, evidence, 'Moved the hooks into `MembersList` at `80fd2d3768`; both frames re-read.'), {}, 'REVIEW_SHAPE_VALID');
    expectReview('Round 2 names a fix pushed as a follow-up commit', swap(round2, evidence, 'Fixed in the follow-up commit `80fd2d3768`.'), {}, 'REVIEW_SHAPE_VALID');
    expectReview('Round 2 names a completed follow-up', swap(round2, evidence, 'The follow-up fixed the clipping.'), {}, 'REVIEW_SHAPE_VALID');
    expectReview('Round 2 leaves a defect for a follow-up', swap(round2, evidence, 'Leave the clipping for a follow-up.'), {}, 'NAMED_DEFECT_UNROUTED', 'an ADDRESSED row defers a defect it names');
    expectReview('Round 2 routes a follow-up to a filed ticket', swap(round2, evidence, 'Leave the clipping for a follow-up: neomjs/neo#22811.'), {}, 'REVIEW_SHAPE_VALID');
    mutateReview('Round 2 routes the deferral to a filed ticket', deferred, body => swap(body, 'focused hook.', 'focused hook. Filed as neomjs/neo#22811.'), {}, 'REVIEW_SHAPE_VALID');
    mutateReview('Round 2 retracts the deferral', deferred, body => swap(body, 'focused hook.', 'focused hook. I retract both.'), {}, 'REVIEW_SHAPE_VALID');
    mutateReview('Round 2 defers on a Frame critique line', round2, body => `${body}\n**Frame critique:** the clipped header is for later.`, {}, 'NAMED_DEFECT_UNROUTED', 'a `Frame critique:` line defers a defect it names');
    expectReview('Round 2 quotes a Round-1 action that says follow-up', swap(round2, '[exact prior text]', 'Name the follow-up in the body.'), {}, 'REVIEW_SHAPE_VALID');
    expectReview('Round 2 Approve+Follow-Up keeps its own route', swap(deferred, '**Status:** Approved', '**Status:** Approve+Follow-Up'), {}, 'REVIEW_SHAPE_VALID');
    expectReview('Round 2 comments on a deferral', swap(deferred, '**Status:** Approved', '**Status:** Comment'), {state: 'COMMENTED'}, 'REVIEW_SHAPE_VALID');
    expectReview('Round 2 fences an example deferral', `${round2}\n\`\`\`\n| RA-9 | x | ADDRESSED | for later |\n\`\`\``, {}, 'REVIEW_SHAPE_VALID');
    expectReview('a Round 1 review notes a frame defect for later', `${canonical}\nFrame critique: the clipped header is for later.`, {}, 'REVIEW_SHAPE_VALID');
    expectReview('a person approves a deferred defect', deferred, {reviewer: 'tobiu'}, 'REVIEWER_NOT_AGENT')
});

describe('architecture debt routing and debtRepository verification', () => {
    const challenge = '\n- **Challenge**: Leave the competing guide writers as architecture debt for a follow-up.',
          metric    = swap(round2, '[Reason]', 'Leave this architecture defect for a follow-up.'),
          noteOnly  = '\n- [x] **Boyscout host-file check (above PR scope):** escalated: defect-note',
          route     = ' escalated: #81 @neo-maintainer — guide stays blocked after admission',
          routed    = canonical + challenge + route;

    expectReview('host note alone', canonical + noteOnly, {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expectReview('unfilled host disposition', canonical + '\n- [ ] **Boyscout host-file check:** [clean | escalated: #N / defect-note]', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expectReview('bare host clean with prompt', canonical + '\n- [ ] **Boyscout host-file check (above PR scope):** trace a live state change: clean', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expectReview('bare host clean', canonical + '\n- [x] **Boyscout host-file check:** clean', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expectReview('host trace', canonical + '\n- [x] **Boyscout host-file check:** clean: selection → setData → bound label', {}, 'REVIEW_SHAPE_VALID');
    expectReview('host trace ascii arrow', canonical + '\n- [x] **Boyscout host-file check:** clean: selection -> setData -> bound label', {}, 'REVIEW_SHAPE_VALID');
    expectReview('host trace template placeholder', canonical + '\n- [x] **Boyscout host-file check:** clean: `<input> → <writer> → <consumers>`', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expectReview('host arrow before bare clean', canonical + '\n- [x] **Boyscout host-file check:** see A → B. clean', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expectReview('host trace without consumer', canonical + '\n- [x] **Boyscout host-file check:** clean: selection → setData', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expectReview('micro host note', micro + '\n**Inherited CI defects (outstanding, verified), including after retries, or host-file debt:** escalated: defect-note', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expectReview('micro qualified line none', micro, {}, 'REVIEW_SHAPE_VALID');
    expectReview('micro qualified line CI each', swap(micro, 'or host-file debt:** none', 'or host-file debt:** #12 each'), {}, 'REVIEW_SHAPE_VALID');
    expectReview('micro qualified line escalated', swap(micro, 'or host-file debt:** none', 'or host-file debt:** escalated: #81 @neo-gpt-euclid'), {}, 'ARCHITECTURE_DEBT_UNVERIFIED');
    expectReview('the issue in a different finding is unrelated', canonical + challenge + '\n**Findings:** #81 @neo-maintainer', {state: 'CHANGES_REQUESTED'}, 'ARCHITECTURE_DEBT_UNROUTED');
    expectReview('architecture deduction defers repair', metric, {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expectReview('explicit out-of-scope deduction', swap(round2, '[Reason]', "Deducted because the duplicated desk protocol is out of this PR's scope."), {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expectReview('a score with a tradeoff', swap(round2, '[Reason]', 'Deducted for the extra dispatch, measured at 1 ms.'), {}, 'REVIEW_SHAPE_VALID');
    expectReview('deferred rendering is not deferred work', swap(round2, '[Reason]', 'The architecture handles deferred rendering.'), {}, 'REVIEW_SHAPE_VALID');
    expectReview('no surviving debt', canonical + '\n- **Challenge**: No architecture debt left for a follow-up.', {}, 'REVIEW_SHAPE_VALID');
    expectReview('verified debt outside scope', canonical + '\n**Findings:** inherited architecture debt out of scope.', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expectReview('an unverified idea is not a finding', canonical + '\n- **Challenge**: Hypothesis — consider a follow-up refactor.', {}, 'REVIEW_SHAPE_VALID');
    expectReview('a placeholder cannot carry a handoff', canonical + challenge + ' escalated: #81 @maintainer', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expectReview('escalation needs a maintainer', canonical + challenge + ' escalated: #81', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expectReview('foreign number is not local', canonical + challenge + ' escalated: other/repo#81 @neo-maintainer', {}, 'ARCHITECTURE_DEBT_UNROUTED');
    expectReview('unobserved owner', routed, {}, 'ARCHITECTURE_DEBT_UNVERIFIED');
    expectReview('a human review', routed, {reviewer: 'tobiu'}, 'REVIEWER_NOT_AGENT');
    expectReview('a quoted action', swap(round2, '[exact prior text]', 'Architecture debt: escalated: defect-note'), {}, 'REVIEW_SHAPE_VALID');
    expectReview('a fenced illustration', canonical + '\n~~~' + noteOnly + '\n~~~', {}, 'REVIEW_SHAPE_VALID');
    expectReview('speculative shared abstraction', canonical + '\n- **Challenge**: Hypothesis — a shared desk might simplify the next example.', {}, 'REVIEW_SHAPE_VALID');
    expectReview('a fix in the next commit', swap(round2, '[Reason]', 'Fixed the architecture defect in a follow-up commit.'), {}, 'REVIEW_SHAPE_VALID');
    expectReview('existing CI evidence', micro + '\n**Inherited CI defects or host-file debt:** CI: #81 after retry.', {}, 'REVIEW_SHAPE_VALID');

    const repository = 'neomjs/neo-agent-skills',
          observed   = {
              nameWithOwner: repository,
              pullRequest  : {number: 42, closingIssuesReferences: {nodes: [], pageInfo: {hasNextPage: false}}},
              t81          : {__typename: 'Issue', number: 81, state: 'OPEN'}
          },
          check = (body, debtRepository = observed) => judgeReview({...envelope(body), debtRepository}).code;

    it('debtRepository verifies a routed challenge ticket in the same repo', () => {
        assert.equal(check(routed), 'REVIEW_SHAPE_VALID')
    });

    it('debtRepository verifies a routed host-file finding replacing the host line', () => {
        assert.equal(check(swap(canonical, hostLine, '**Findings:** The timer outlives the button.' + route)), 'REVIEW_SHAPE_VALID')
    });

    it('debtRepository rejects a mismatched repository name', () => {
        assert.equal(check(routed, {...observed, nameWithOwner: 'other/repo'}), 'ARCHITECTURE_DEBT_UNVERIFIED')
    });

    it('debtRepository rejects a mismatched pull request number', () => {
        assert.equal(check(routed, {...observed, pullRequest: {...observed.pullRequest, number: 41}}), 'ARCHITECTURE_DEBT_UNVERIFIED')
    });

    it('debtRepository rejects an unqueried second escalated ticket number', () => {
        assert.equal(check(routed + challenge + route.replace('#81', '#82')), 'ARCHITECTURE_DEBT_UNVERIFIED')
    });

    it('debtRepository rejects a body that mixes a routed escalation with a note-only escalation', () => {
        assert.equal(check(routed + noteOnly), 'ARCHITECTURE_DEBT_UNROUTED')
    });

    it('debtRepository accepts a routed Round-2 metric reason', () => {
        assert.equal(check(swap(round2, '[Reason]', 'Deferred refactor.' + route)), 'REVIEW_SHAPE_VALID')
    });

    it('debtRepository preserves Round-2 STILL_OPEN incoherence alongside a routed metric reason', () => {
        assert.equal(check(swap(round2, '[Reason]', 'Deferred refactor.' + route).replace('| ADDRESSED |', '| STILL_OPEN |')), 'ROUND_2_STATE_INCOHERENT')
    })
});

describe('plain COMMENT reviews', () => {
    expectReview('a plain comment', note, {state: 'COMMENTED'}, 'COMMENT_SUPPLEMENTARY');
    mutateReview('a comment opens a checkbox demand', note, body => `${body}\n\n### Required Actions\n- [ ] rename the helper`, {state: 'COMMENTED'}, 'COMMENT_ACTION_PACKET', '1 new required-action item(s)');
    mutateReview('a comment opens an RA line', note, body => `${body}\n\n## Required Action\nRA-1: guard the boundary`, {state: 'COMMENTED'}, 'COMMENT_ACTION_PACKET');
    mutateReview('a managed comment opens a demand', note, body => `${body}\n[review-budget-managed]\n### Required Actions\n- [ ] x`, {state: 'COMMENTED'}, 'COMMENT_ACTION_PACKET');
    expectReview('a fenced example packet', `${note}\n\`\`\`\n### Required Actions\n- [ ] example\n\`\`\``, {state: 'COMMENTED'}, 'COMMENT_SUPPLEMENTARY');
    expectReview('a quoted carried action', `${note}\n### Required Actions\n> - [ ] carried from round one`, {state: 'COMMENTED'}, 'COMMENT_SUPPLEMENTARY');
    expectReview('unchecked options outside the section', `${note}\n### Verdict\n- [ ] **APPROVED**`, {state: 'COMMENTED'}, 'COMMENT_SUPPLEMENTARY');
    expectReview('a checked box is no demand', `${note}\n### Required Actions\n- [x] done`, {state: 'COMMENTED'}, 'COMMENT_SUPPLEMENTARY');
    it('COMMENT_ACTION_PACKET remedy surfaces hold tokens for withdrawing a prior approval', () => {
        assert.ok(REMEDIES.COMMENT_ACTION_PACKET.includes('[MERGE_HOLD]') && REMEDIES.COMMENT_ACTION_PACKET.includes('[RE_REVIEW_HOLD]'),
            'COMMENT_ACTION_PACKET remedy surfaces hold tokens for withdrawing a prior approval')
    })
});

describe('Drop+Supersede contract', () => {
    const
        terminal = [
            ['**Status:** [Approved / Approve+Follow-Up / Request Changes / Drop+Supersede / Comment]', '**Status:** Drop+Supersede'],
            ['- **Decision**: [Approve / Approve+Follow-Up / Request Changes / Drop+Supersede]', '- **Decision**: Drop+Supersede'],
            ['- **Disposition:** [implementation-off | ticket-prescription-off | ticket-premise-dead]', '- **Disposition:** ticket-prescription-off'],
            ['[exact paths/lines/anchors proving the premise failure]', 'the caller passes no reader'],
            ['[what is reusable, where it lands, and what is discarded]', 'the parser survives'],
            ['[ticket / amended ticket / closure artifact]', 'a fresh leaf'],
            ['[successor URL or anchor that cites this salvage map]', 'the leaf body']
        ],
        dropSupersede = terminal.reduce((body, [from, to]) => swap(body, from, to), `${canonical}\n[review-budget-managed]`);

    expectReview('a complete Drop+Supersede', dropSupersede, {state: 'CHANGES_REQUESTED'}, 'REVIEW_SHAPE_VALID');
    expectReview('a Drop+Supersede approved', dropSupersede, {}, 'DROP_SUPERSEDE_STATE');
    mutateReview('Drop+Supersede without its Decision line', dropSupersede, body => swap(body, '- **Decision**: Drop+Supersede\n', ''), {state: 'CHANGES_REQUESTED'}, 'DROP_SUPERSEDE_INCOMPLETE', 'the Status and Decision lines both read Drop+Supersede');
    mutateReview('Drop+Supersede with an unknown disposition', dropSupersede, body => swap(body, 'ticket-prescription-off', 'other'), {state: 'CHANGES_REQUESTED'}, 'DROP_SUPERSEDE_INCOMPLETE', 'Disposition: implementation-off | ticket-prescription-off | ticket-premise-dead');
    mutateReview('Drop+Supersede leaves a placeholder', dropSupersede, body => swap(body, 'the parser survives', '[salvage]'), {state: 'CHANGES_REQUESTED'}, 'DROP_SUPERSEDE_INCOMPLETE', 'Salvage map');
    mutateReview('Drop+Supersede writes TBD', dropSupersede, body => swap(body, 'a fresh leaf', 'TBD'), {state: 'CHANGES_REQUESTED'}, 'DROP_SUPERSEDE_INCOMPLETE', 'Successor landing pad');
    expectReview('Drop+Supersede on the Micro-Delta form', [microDelta, '[review-budget-managed]', ...dropSupersede.split('\n').filter(line => terminal.some(([, to]) => line.includes(to)))].join('\n'), {state: 'CHANGES_REQUESTED'}, 'DROP_SUPERSEDE_INCOMPLETE', 'the full or follow-up template, not the Micro-Delta one')
});

describe('review budget provenance and activation', () => {
    expectReview('registered unconnected Dot owes no MCP budget provenance', canonical, rc({reviewer: 'neo-dot-dorothy'}), 'REVIEW_SHAPE_VALID');
    expectReview('registered Dot honest origin and no budget marker', canonical.replace(UUID, 'Memory Core unavailable in Dot seat'), rc({reviewer: 'neo-dot-dorothy', activation: activated}), 'REVIEW_SHAPE_VALID');
    expectReview('registered Dot remains exempt when budget activation is unprovable', canonical, rc({reviewer: 'neo-dot-dorothy', activation: history(activated.closingPullRequests.nodes, {hasNextPage: true})}), 'REVIEW_SHAPE_VALID');
    expectReview('unknown Dot still owes budget provenance', canonical, rc({reviewer: 'neo-dot-unknown'}), 'BUDGET_PROVENANCE_MISSING');
    expectReview('registered Dot cannot claim a managed budget override', `${canonical}\n[review-budget-managed] [review-budget-override]`, rc({reviewer: 'neo-dot-dorothy'}), 'BUDGET_OVERRIDE_UNMANAGED');
    expectReview('registered Dot still owes required template evidence', canonical.replaceAll('[ARCH_ALIGNMENT]', '[RENAMED]'), rc({reviewer: 'neo-dot-dorothy'}), 'TEMPLATE_INCOMPLETE', '[ARCH_ALIGNMENT]');
    expectReview('no activation coordinate, no provenance', canonical, rc(), 'BUDGET_PROVENANCE_MISSING');
    expectReview('managed provenance', `${canonical}\n[review-budget-managed]`, rc(), 'REVIEW_SHAPE_VALID');
    expectReview('a disclosed bypass', `${canonical}\n[review-budget-bypass] reason: the MCP server was down`, rc(), 'REVIEW_SHAPE_VALID');
    expectReview('a bypass without a reason', `${canonical}\n[review-budget-bypass] reason:`, rc(), 'BUDGET_PROVENANCE_MISSING');
    expectReview('an override without the managed path', `${canonical}\n[review-budget-override]`, rc(), 'BUDGET_OVERRIDE_UNMANAGED');
    expectReview('an override on the managed path', `${canonical}\n[review-budget-managed] [review-budget-override]`, rc(), 'REVIEW_SHAPE_VALID');
    expectReview('an approval owes no provenance', canonical, {}, 'REVIEW_SHAPE_VALID');
    expectReview('a pull request opened before activation', canonical, rc({activation: activated, createdAt: '2026-07-01T00:00:00Z'}), 'REVIEW_SHAPE_VALID');
    expectReview('a pull request opened after activation', canonical, rc({activation: activated}), 'BUDGET_PROVENANCE_MISSING');
    expectReview('no merge into the base yet', canonical, rc({activation: history([{baseRefName: 'main', mergedAt: '2026-07-16T20:54:31Z', number: 1, state: 'MERGED'}])}), 'REVIEW_SHAPE_VALID');
    expectReview('a history with another page', canonical, rc({activation: history(activated.closingPullRequests.nodes, {hasNextPage: true})}), 'BUDGET_ACTIVATION_UNPROVABLE');
    expectReview('a history shorter than its count', canonical, rc({activation: history(activated.closingPullRequests.nodes, {totalCount: 2})}), 'BUDGET_ACTIVATION_UNPROVABLE');
    expectReview('a merge with no time', canonical, rc({activation: history([{baseRefName: 'dev', mergedAt: null, number: 1, state: 'MERGED'}])}), 'BUDGET_ACTIVATION_UNPROVABLE');
    expectReview('an unreadable history', canonical, rc({activation: {base: 'dev', closingPullRequests: {}, issue: 15257}}), 'BUDGET_ACTIVATION_UNPROVABLE');
    expectReview('an activated budget and no creation time', canonical, rc({activation: activated, createdAt: 'soon'}), 'BUDGET_COHORT_UNKNOWN');
    expectReview('no coordinate needs no creation time', `${canonical}\n[review-budget-managed]`, rc({createdAt: 'soon'}), 'REVIEW_SHAPE_VALID')
});

describe('exported rules imported by Brain managed gate', () => {
    const
        both    = `${micro}\n${round2}`,
        closure = swap(microDelta, '- [ ] **COMMENTED CLOSURE**', '- [x] **COMMENTED CLOSURE**'),
        merge   = (number, mergedAt) => ({baseRefName: 'dev', mergedAt, number, state: 'MERGED'}),
        early   = merge(20, '2026-07-16T20:54:31Z'),
        later   = merge(30, '2026-07-17T08:00:00Z'),
        tie     = merge(10, '2026-07-16T20:54:31Z'),
        long    = `a${' '.repeat(40000)}\u0001`;

    it('freezes exported rule lists', () => {
        [ROUND_2_VERBS, CLOSURE_PACKET_FIELDS, DROP_SUPERSEDE_KINDS, DROP_SUPERSEDE_FIELDS].forEach(list => assert.ok(Object.isFrozen(list), `${list[0]}'s list is frozen`))
    });

    it('ROUND_2_ROW is non-global and captures every disposition verb', () => {
        assert.equal(ROUND_2_ROW.global, false, 'the row pattern is not global');
        assert.ok(ROUND_2_VERBS.every(verb => ROUND_2_ROW.exec(`| 1 | ${verb} | done |`)[1] === verb), 'the row pattern captures every disposition')
    });

    it('ORIGIN_SESSION requires a UUID', () => {
        assert.ok(ORIGIN_SESSION.test(canonical) && !ORIGIN_SESSION.test(template('canonical')), 'the origin line needs a UUID')
    });

    it('COMMENTED_CLOSURE matches only a checked closure option', () => {
        assert.ok(COMMENTED_CLOSURE.test(closure) && !COMMENTED_CLOSURE.test(microDelta), 'only a checked closure option counts')
    });

    it('MICRO_CLASS accepts legal blast classes and rejects micro-ish', () => {
        assert.ok(['micro', 'contained', 'mechanical'].every(blast => MICRO_CLASS.test(`**Class:** ${blast}`)) && !MICRO_CLASS.test('**Class:** micro-ish'), 'the micro classes')
    });

    it('BLOCKER_CLASS accepts legal blocker classes and rejects mechanical', () => {
        assert.ok(['mechanical-hygiene', 'metadata-drift'].every(blocker => BLOCKER_CLASS.test(blocker)) && !BLOCKER_CLASS.test('mechanical'), 'the blocker classes')
    });

    it('BUDGET_BYPASS requires a non-empty reason', () => {
        assert.ok(BUDGET_BYPASS.test(`${canonical}\n[review-budget-bypass] reason: the MCP server was down`) && !BUDGET_BYPASS.test('[review-budget-bypass] reason:'), 'a bypass carries its reason')
    });

    expectReview('the exported managed marker after activation', `${canonical}\n${BUDGET_MANAGED}`, rc({activation: activated}), 'REVIEW_SHAPE_VALID');
    expectReview('the exported override alone', `${canonical}\n${BUDGET_OVERRIDE}`, rc(), 'BUDGET_OVERRIDE_UNMANAGED');

    it('micro H1 outranks Round-2 H1 in reviewShape', () => {
        assert.ok(ROUND_2_H1.test(both) && reviewShape(both) === 'micro', 'a micro H1 outranks the Round-2 H1')
    });

    it('isMicroDelta distinguishes Micro-Delta from canonical', () => {
        assert.ok(isMicroDelta(microDelta) && !isMicroDelta(canonical), 'the Micro-Delta predicate')
    });

    it('isMicroDelta reads a Micro-Delta even when reviewShape dispatches Round 2', () => {
        assert.ok(isMicroDelta(`${round2}\n${microDelta}`) && reviewShape(`${round2}\n${microDelta}`) === 'round-2', 'the predicate reads a Micro-Delta that dispatches as Round 2')
    });

    it('unfencedLines keeps a tilde line inside a backtick fence hidden', () => {
        assert.deepEqual(unfencedLines('a\n```\nb\n~~~\nc\n```\r\nd'), ['a', 'd'], 'a tilde line inside a backtick fence stays inside it')
    });

    it('round2DeclaredStatus reads Status, strips emphasis, and returns null on blank label', () => {
        assert.equal(round2DeclaredStatus(round2), 'approved', 'the declared Status');
        assert.equal(round2DeclaredStatus('**Status:** **Approve+Follow-Up**'), 'approve+follow-up', 'emphasis removed, lowercased');
        assert.equal(round2DeclaredStatus('# PR Review — Round 2\n**Status:**'), null, 'a label without a value')
    });

    it('round2DeclaredStatus reads a 40,000-space Status line in linear time', () => {
        const started = process.hrtime.bigint();

        assert.equal(round2DeclaredStatus(`**Status:**${long}`), long, 'the value of a 40,000-space line');
        assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 100, 'the Status line is read in linear time')
    });

    it('resolveActivation picks the earliest merge regardless of list order', () => {
        assert.deepEqual(resolveActivation(history([later, early])), {activatedMs: Date.parse(early.mergedAt), pullRequest: early}, 'the earliest merge activates, wherever it is listed')
    });

    it('resolveActivation breaks shared millisecond ties by lower PR number', () => {
        assert.equal(resolveActivation(history([later, early, tie])).pullRequest, tie, 'a shared millisecond resolves to the lower number')
    });

    it('resolveActivation returns null fields when no merge targets the base', () => {
        assert.deepEqual(resolveActivation(history([])), {activatedMs: null, pullRequest: null}, 'no merge into the base')
    });

    it('resolveActivation fails closed on partial history', () => {
        assert.deepEqual(resolveActivation(history([early], {hasNextPage: true})), {code: 'BUDGET_ACTIVATION_UNPROVABLE'}, 'a partial history still fails closed')
    })
});

describe('plain-words line for outside authors', () => {
    const withPlainWordsCheck = {checkPlainWords: true};

    for (const [label, body] of [['full', canonical], ['micro', micro], ['Micro-Delta', microDelta], ['Round 2', round2]]) {
        expectReview(`${label} approval of an outside author keeps the placeholder`, body, outside, 'PLAIN_WORDS_MISSING', null, withPlainWordsCheck);
        expectReview(`${label} approval of an outside author writes its sentence`, swap(body, slot, sentence), outside, 'REVIEW_SHAPE_VALID', null, withPlainWordsCheck);
        mutateReview(`${label} approval of an outside author drops the line`, body, dropLine, outside, 'PLAIN_WORDS_MISSING', null, withPlainWordsCheck)
    }

    mutateReview('an outside approval writes two lines', written, text => swap(text, sentence, `${sentence}\n\n${PLAIN_WORDS_ANCHOR} Cards move between windows now.`), outside, 'PLAIN_WORDS_MISSING', null, withPlainWordsCheck);
    mutateReview('an outside approval leaves the line empty', written, text => swap(text, sentence, PLAIN_WORDS_ANCHOR), outside, 'PLAIN_WORDS_MISSING', null, withPlainWordsCheck);
    mutateReview('an outside approval writes TBD', written, text => swap(text, sentence, `${PLAIN_WORDS_ANCHOR} TBD`), outside, 'PLAIN_WORDS_MISSING', null, withPlainWordsCheck);
    mutateReview('an outside approval bullets the line', written, text => swap(text, sentence, `- ${sentence}`), outside, 'PLAIN_WORDS_MISSING', null, withPlainWordsCheck);
    mutateReview('an outside approval indents the line', written, text => swap(text, sentence, `   ${sentence}`), outside, 'REVIEW_SHAPE_VALID', null, withPlainWordsCheck);
    mutateReview('an outside approval parts two lines with a lone CR', written, text => swap(text, sentence, `${sentence}\r${PLAIN_WORDS_ANCHOR} Cards move between windows now.`), outside, 'PLAIN_WORDS_MISSING', null, withPlainWordsCheck);
    expectReview('an outside Round 2 approval with CRLF line ends', swap(round2, slot, sentence).replaceAll('\n', '\r\n'), outside, 'REVIEW_SHAPE_VALID', null, withPlainWordsCheck);
    expectReview('an outside approval quotes the template line in a fence', swap(written, sentence, `${sentence}\n\n\`\`\`\n${slot}\n\`\`\``), outside, 'REVIEW_SHAPE_VALID', null, withPlainWordsCheck);

    outsiders.forEach(authorAssociation => {
        expectReview(`${authorAssociation} approval without the line`, withoutLine, {authorAssociation}, 'PLAIN_WORDS_MISSING', null, withPlainWordsCheck)
    });

    team.forEach(authorAssociation => {
        expectReview(`${authorAssociation} approval without the line`, withoutLine, {authorAssociation}, 'REVIEW_SHAPE_VALID', null, withPlainWordsCheck)
    });

    expectReview("a Bot author's approval without the line", withoutLine, {authorAssociation: 'NONE', authorType: 'Bot'}, 'REVIEW_SHAPE_VALID', null, withPlainWordsCheck);
    expectReview('an outside Request Changes without the line', `${withoutLine}\n[review-budget-managed]`, {...outside, state: 'CHANGES_REQUESTED'}, 'REVIEW_SHAPE_VALID', null, withPlainWordsCheck);
    expectReview('an outside comment without the line', note, {...outside, state: 'COMMENTED'}, 'COMMENT_SUPPLEMENTARY', null, withPlainWordsCheck);
    expectReview('a dismissed approval of an outside author', withoutLine, {...outside, state: 'DISMISSED'}, 'REVIEW_DISMISSED', null, withPlainWordsCheck);

    // The predicate reads the review and its author, never the reviewer: a person's review is outside the lint.
    expectReview("a person approves an outside author's pull request", withoutLine, {...outside, reviewer: 'tobiu'}, 'REVIEWER_NOT_AGENT', null);

    for (const authorAssociation of [...outsiders, ...team]) {
        it(`isOutsideAuthor treats User ${authorAssociation} as ${team.includes(authorAssociation) ? 'team' : 'outside'}`, () => {
            assert.equal(isOutsideAuthor({authorAssociation, authorType: 'User'}), outsiders.includes(authorAssociation), `${authorAssociation} is ${team.includes(authorAssociation) ? 'the team' : 'outside'}`)
        });

        it(`isOutsideAuthor treats Bot ${authorAssociation} as never outside`, () => {
            assert.equal(isOutsideAuthor({authorAssociation, authorType: 'Bot'}), false, `a Bot with ${authorAssociation} is never outside`)
        })
    }
});

describe('privacy: invisible anchors and reviewer text never leak', () => {
    const
        never  = [...INVISIBLE_STRUCTURE_ANCHORS, ROUND_2_FINAL_METRICS_HEADING, ...Object.values(SKELETON_ANCHORS).flat()],
        canary = 'CANARY-7f3a';

    it('planted canary inputs trigger expected failure codes', () => {
        const planted = [
            judgeReview(envelope(swap(round2, '**Status:** Approved', `**Status:** ${canary}`))),
            judgeReview(envelope(`${note}\n### Required Actions\n- [ ] ${canary}`, {state: 'COMMENTED'}))
        ];

        assert.deepEqual(planted.map(({code}) => code), ['ROUND_2_STATE_INCOHERENT', 'COMMENT_ACTION_PACKET'])
    });

    it('no remedy in REMEDIES names an invisible or skeleton anchor', () => {
        Object.values(REMEDIES).forEach(remedy => never.forEach(anchor => assert.ok(!remedy.includes(anchor), `a remedy names "${anchor}"`)))
    });

    it('no failing policy verdict or corrective comment names an invisible or skeleton anchor', () => {
        let checkedFailures = 0;

        for (const {makeInput} of policyCases) {
            const input   = makeInput(),
                  verdict = judgeReview(input);

            if (verdict.outcome !== 'fail') continue;
            checkedFailures++;

            const comment = correctiveComment(input, verdict);

            never.forEach(anchor => {
                assert.ok(!String(verdict.finding).includes(anchor), `${verdict.code} names "${anchor}" in its finding`);
                assert.ok(!comment.includes(anchor), `${verdict.code} names "${anchor}" in its comment`)
            })
        }

        assert.ok(checkedFailures > 0, 'privacy check must evaluate failing policy cases')
    });

    it('no finding or corrective comment echoes reviewer-supplied canary text', () => {
        const planted = [
            judgeReview(envelope(swap(round2, '**Status:** Approved', `**Status:** ${canary}`))),
            judgeReview(envelope(`${note}\n### Required Actions\n- [ ] ${canary}`, {state: 'COMMENTED'}))
        ];

        planted.forEach(verdict => {
            assert.ok(!String(verdict.finding).includes(canary), 'a finding echoes the review body');
            assert.ok(!correctiveComment(envelope(''), verdict).includes(canary), 'the comment echoes the review body')
        })
    })
});

describe('correctiveComment formatting and template links', () => {
    const
        input   = envelope('LGTM'),
        comment = correctiveComment(input, judgeReview(input));

    it('opens the comment with commentMarker(id)', () => {
        assert.ok(comment.startsWith(`${commentMarker(7)}\n`), 'the marker opens the comment')
    });

    it('addresses the reviewer and review anchor', () => {
        assert.ok(comment.includes('@neo-opus-vega') && comment.includes('pullrequestreview-7'), 'the comment addresses the review')
    });

    it('points a canonical template miss at the canonical template', () => {
        assert.ok(comment.includes(REVIEW_TEMPLATES.canonical), 'a template miss points at its template')
    });

    it('points ROUND_2_STATE_INCOHERENT at the round-2 template', () => {
        assert.ok(correctiveComment(input, {code: 'ROUND_2_STATE_INCOHERENT', finding: null, outcome: 'fail', shape: 'round-2'}).includes(REVIEW_TEMPLATES['round-2']))
    });

    it('points DROP_SUPERSEDE_STATE at the follow-up template', () => {
        assert.ok(correctiveComment(input, {code: 'DROP_SUPERSEDE_STATE', finding: null, outcome: 'fail', shape: 'canonical'}).includes(REVIEW_TEMPLATES['follow-up']))
    });

    it('names no template on a budget provenance failure', () => {
        const budgetComment = correctiveComment(input, {code: 'BUDGET_PROVENANCE_MISSING', finding: null, outcome: 'fail', shape: 'canonical'});

        assert.ok(Object.values(REVIEW_TEMPLATES).every(path => !budgetComment.includes(path)), 'a budget failure names no template')
    });

    it('points PLAIN_WORDS_MISSING at the shape template and names the opening slot', () => {
        const plainWordsComment = correctiveComment(input, {code: 'PLAIN_WORDS_MISSING', finding: null, outcome: 'fail', shape: 'micro'});

        assert.ok(plainWordsComment.includes(REVIEW_TEMPLATES.micro), 'a missing plain-words line points at the template whose opening slot carries it');
        assert.ok(plainWordsComment.includes(`${PLAIN_WORDS_ANCHOR} …`) && plainWordsComment.includes('opening slot'), 'its remedy names the line and the opening slot')
    })
});

describe('envelope validation (assertEnvelope)', () => {
    const damageCases = [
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
    ];

    for (const [label, damage] of damageCases) {
        it(`refuses ${label}`, () => {
            const input = envelope(canonical);

            assert.doesNotThrow(() => assertEnvelope(input), 'the base envelope is valid');
            damage(input);
            assert.throws(() => assertEnvelope(input), TypeError, `${label} must be refused`)
        })
    }
});

describe('CLI execution as a real process', () => {
    const passing = envelope(canonical),
          failing = envelope('LGTM');

    it('exits 0 for a valid review', t => {
        assert.equal(cli(t, [], passing).code, 0, 'a valid review exits 0')
    });

    it('exits 0 for an unenforced human review', t => {
        assert.equal(cli(t, [], envelope('LGTM', {reviewer: 'tobiu'})).code, 0, 'an unenforced review exits 0')
    });

    it('exits 1 and names TEMPLATE_INCOMPLETE on policy failure', t => {
        const red = cli(t, [], failing);

        assert.equal(red.code, 1, 'a policy failure exits 1');
        assert.match(red.stderr, /TEMPLATE_INCOMPLETE/)
    });

    it('writes a corrective comment to --comment-file on failure', t => {
        const writtenFile = join(makeTempDir(t, 'pr-review-'), 'comment.md');

        assert.equal(cli(t, ['--comment-file', writtenFile], failing).code, 1);
        assert.ok(readFileSync(writtenFile, 'utf8').startsWith(commentMarker(7)), 'a failure writes its comment')
    });

    it('writes no --comment-file on pass', t => {
        const clean = join(makeTempDir(t, 'pr-review-'), 'comment.md');

        assert.equal(cli(t, ['--comment-file', clean], passing).code, 0);
        assert.ok(!existsSync(clean), 'a pass writes no comment')
    });

    it('prints the verdict JSON with --json', t => {
        assert.deepEqual(JSON.parse(cli(t, ['--json'], failing).stdout), judgeReview(failing), '--json prints the verdict')
    });

    it('exits 2 on unreadable JSON', t => {
        assert.equal(cli(t, [], '{not json').code, 2, 'unreadable JSON exits 2')
    });

    it('prints ENVELOPE_INVALID JSON on unreadable JSON with --json', t => {
        assert.equal(cli(t, ['--json'], '{not json').stdout.trim(), JSON.stringify({code: 'ENVELOPE_INVALID', finding: null, outcome: 'error', shape: null}))
    });

    it('exits 2 and names missing budgetActivation key', t => {
        const {budgetActivation, ...withoutKey} = passing,
              res = cli(t, [], withoutKey);

        assert.match(res.stderr, /budgetActivation/, 'a missing key is named');
        assert.equal(res.code, 2)
    });

    it('exits 2 and names missing pullRequest.authorType', t => {
        const unattributed = envelope(canonical);

        delete unattributed.pullRequest.authorType;

        const res = cli(t, [], unattributed);

        assert.match(res.stderr, /malformed review envelope: pullRequest\.authorType/, 'a missing author type is named');
        assert.equal(res.code, 2)
    });

    it('exits 1 and names PLAIN_WORDS_MISSING for an outside approval without plain-words line', t => {
        const unwritten = cli(t, [], envelope(canonical, outside));

        assert.equal(unwritten.code, 1, 'an outside approval without its plain-words line exits 1');
        assert.match(unwritten.stderr, /PLAIN_WORDS_MISSING/)
    });

    it('exits 2 on an unknown flag', t => {
        assert.equal(cli(t, ['--bogus'], passing).code, 2, 'an unknown flag exits 2')
    });

    it('exits 2 when --envelope is omitted', () => {
        assert.equal(spawnSync(process.execPath, [GUARD], {encoding: 'utf8'}).status, 2, 'no --envelope exits 2')
    });

    it('runs through a symlinked entrypoint', t => {
        const link = join(makeTempDir(t, 'pr-review-'), 'linked-guard.mjs');

        symlinkSync(GUARD, link);
        assert.equal(cli(t, [], failing, link).code, 1, 'the guard runs through a symlinked entrypoint')
    })
});

describe('published package distribution', () => {
    it('npm pack --dry-run ships policy and templates and excludes workflows and tests', () => {
        const listing = spawnSync('npm', ['pack', '--dry-run', '--json'], {cwd: root, encoding: 'utf8'});

        assert.equal(listing.status, 0, `npm pack --dry-run failed: ${listing.stderr}`);

        const files = JSON.parse(listing.stdout)[0].files.map(({path}) => path);

        ['scripts/check-pr-review-body.mjs', ...Object.values(REVIEW_TEMPLATES)].forEach(path => assert.ok(files.includes(path), `the package ships ${path}`));
        assert.ok(!files.some(path => path.startsWith('.github/') || /scripts\/test-/.test(path)), 'the package ships no workflow or test source')
    });

    describe('packed tarball install', () => {
        let fixtureRoot, installDir, packageRoot;

        before(() => {
            fixtureRoot = mkdtempSync(join(tmpdir(), 'pr-review-pack-'));

            const packDir = join(fixtureRoot, 'pack');
            installDir    = join(fixtureRoot, 'install');
            packageRoot   = join(installDir, 'node_modules', 'neo-agent-skills');

            mkdirSync(packDir, {recursive: true});
            mkdirSync(installDir, {recursive: true});

            const packed = spawnSync('npm', ['pack', '--silent', '--pack-destination', packDir], {cwd: root, encoding: 'utf8'});

            assert.equal(packed.status, 0, `npm pack failed: ${packed.stderr}`);

            writeFileSync(join(installDir, 'package.json'), JSON.stringify({name: 'pr-review-fixture', private: true, version: '1.0.0'}));

            const installed = spawnSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', join(packDir, packed.stdout.trim().split('\n').pop())], {cwd: installDir, encoding: 'utf8'});

            assert.equal(installed.status, 0, `npm install failed: ${installed.stderr}`)
        });

        after(() => {
            fixtureRoot && rmSync(fixtureRoot, {force: true, recursive: true})
        });

        /** @summary Runs the packed CLI bin against a test-scoped envelope file. */
        function runPacked(t, input) {
            const file = join(makeTempDir(t, 'pr-review-env-'), 'envelope.json');

            writeFileSync(file, JSON.stringify(input));
            return spawnSync('npx', ['--no-install', 'neo-agent-skills-pr-review-body', '--envelope', file], {cwd: installDir, encoding: 'utf8'}).status
        }

        it('packed templates carry every declared anchor', () => {
            assert.deepEqual(bindingFailures(shape => template(shape, packageRoot)), [], 'the packed templates carry every declared anchor')
        });

        it('packed bin passes a valid review', t => {
            assert.equal(runPacked(t, envelope(canonical)), 0, 'the packed bin passes a valid review')
        });

        it('packed bin rejects an omitted class finding', t => {
            assert.equal(runPacked(t, envelope(withoutHost)), 1, 'the packed bin rejects an omitted class finding')
        });

        it('packed bin rejects a note-only architecture debt route', t => {
            assert.equal(runPacked(t, envelope(canonical + '\n**Architecture debt:** escalated: defect-note')), 1, 'the packed bin rejects a note-only route')
        });

        it('packed bin fails an invalid review', t => {
            assert.equal(runPacked(t, envelope('LGTM')), 1, 'the packed bin fails an invalid one')
        });

        it('packed bin fails an outside approval keeping the plain-words placeholder', t => {
            assert.equal(runPacked(t, envelope(canonical, outside)), 1, 'the packed bin fails an outside approval that keeps the plain-words placeholder')
        });

        it('packed bin passes an outside approval writing its sentence', t => {
            assert.equal(runPacked(t, envelope(written, outside)), 0, 'the packed bin passes one that writes its sentence')
        });

        it('resolves neo-agent-skills/pr-review-policy subpath export', () => {
            const imported = spawnSync(process.execPath, ['-e', "const m = require('neo-agent-skills/pr-review-policy'); process.stdout.write(typeof m.judgeReview + '/' + typeof m.architectureDebtRoutes)"], {cwd: installDir, encoding: 'utf8'});

            assert.equal(imported.stdout, 'function/function', `the workflow and judge resolve the packed policy: ${imported.stderr}`)
        })
    })
});
