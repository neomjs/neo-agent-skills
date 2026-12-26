#!/usr/bin/env node
/**
 * @summary Judges one submitted agent pull-request review against the pr-review templates this package ships.
 *
 * The decision half only, like `check-pr-body.mjs`: it receives a normalized review envelope and returns a
 * verdict. It never reads GitHub and never posts. The reusable `pull_request_review` workflow acquires the
 * event, makes the bounded reads, and owns the one corrective comment.
 *
 * **Ownership.** This package owns the rules a review body alone decides. Brain's managed gate
 * (`manage_pr_review`) applies them before submission and keeps every decision that needs pull-request history:
 * the Round-2 relation to the cited review, acknowledgement of an outstanding Request Changes, and follow-up
 * ownership against the close targets. This module judges a review after submission, which is the path
 * `gh pr review` and the UI take around that gate.
 *
 * **The anchors are declared here and bound to the templates by the contract suite.** Each anchor is asserted
 * to occur in the template it names, so a template edit that drops or renames one fails the release that ships
 * it. Reading the templates at runtime instead would need a fallback for a missing file, and a fallback is a
 * second, silent copy of the contract.
 *
 * **Nothing from the review body reaches a diagnostic.** A finding is always one of this file's own strings,
 * so the corrective comment cannot be made to say what a reviewer wrote.
 */

import {readFileSync, realpathSync, writeFileSync} from 'node:fs';
import process                                    from 'node:process';
import {parseArgs}                                from 'node:util';
import {fileURLToPath}                            from 'node:url';

/**
 * Package-relative template paths, keyed by the review shape that selects them.
 * @member {Object<String, String>} REVIEW_TEMPLATES
 */
export const REVIEW_TEMPLATES = Object.freeze({
    'canonical'  : '.agents/skills/pr-review/assets/pr-review-template.md',
    'follow-up'  : '.agents/skills/pr-review/assets/pr-review-followup-template.md',
    'micro'      : '.agents/skills/pr-review/assets/pr-review-micro-review-template.md',
    'micro-delta': '.agents/skills/pr-review/assets/pr-review-micro-delta-template.md',
    'round-2'    : '.agents/skills/pr-review/assets/pr-review-round-2-template.md'
});

/**
 * The six numeric `0-100` evaluation-metric tags shared across full, Round-2 approval, and follow-up templates.
 * @member {String[]} NUMERIC_METRIC_ANCHORS
 */
export const NUMERIC_METRIC_ANCHORS = Object.freeze([
    '[ARCH_ALIGNMENT]', '[CONTENT_COMPLETENESS]', '[EXECUTION_QUALITY]', '[PRODUCTIVITY]', '[IMPACT]', '[COMPLEXITY]'
]);

/**
 * The categorical effort-profile tag shared across full, Round-2 approval, and follow-up templates.
 * @member {String} EFFORT_PROFILE_ANCHOR
 */
export const EFFORT_PROFILE_ANCHOR = '[EFFORT_PROFILE]';

/**
 * Valid categorical labels for `[EFFORT_PROFILE]`.
 * @member {String[]} EFFORT_PROFILES
 */
export const EFFORT_PROFILES = Object.freeze(['Quick Win', 'Heavy Lift', 'Maintenance', 'Architectural Pillar']);

/**
 * The seven evaluation-metric tags of the full, Round-2 approval, and follow-up templates. Named in a diagnostic when missing.
 * @member {String[]} VISIBLE_METRIC_ANCHORS
 */
export const VISIBLE_METRIC_ANCHORS = Object.freeze([...NUMERIC_METRIC_ANCHORS, EFFORT_PROFILE_ANCHOR]);

/**
 * Heading of the Round-2 final-metrics section, required on `Approved` and `Approve+Follow-Up` dispositions.
 * Checked silently like `SKELETON_ANCHORS`.
 * @member {String} ROUND_2_FINAL_METRICS_HEADING
 */
export const ROUND_2_FINAL_METRICS_HEADING = '### 📊 Final Evaluation Metrics';

/**
 * Explicit Round-2 metric exemption when Cycle 1 used `# PR Micro-Review`.
 * @member {RegExp} ROUND_2_MICRO_EXEMPTION
 */
export const ROUND_2_MICRO_EXEMPTION = /^[ \t]*(?:[-*][ \t]+)?N\/A[ \t]*(?:—|--|-)[ \t]*Cycle[ \t]+1[ \t]+was[ \t]+Micro-Review\.?[ \t]*$/i;

/**
 * Structural substrings checked and never named. A body rebuilt from a diagnostic carries what the diagnostic
 * named and omits these, so the check still refuses it; that holds only while no message ever names them.
 * @member {String[]} INVISIBLE_STRUCTURE_ANCHORS
 */
export const INVISIBLE_STRUCTURE_ANCHORS = Object.freeze(['Depth Floor', 'Required Actions', 'Strategic-Fit Decision']);

/**
 * The four premise-snapshot fields every full and follow-up review carries, as their bold template labels.
 * @member {Array<{label: String, token: String}>} PREMISE_ANCHORS
 */
export const PREMISE_ANCHORS = Object.freeze([
    {label: 'Inputs Read Before Patch', token: '**Inputs Read Before Patch:**'},
    {label: 'Expected Solution Shape',  token: '**Expected Solution Shape:**'},
    {label: 'Patch Verdict',            token: '**Patch Verdict:**'},
    {label: 'Premise Coherence',        token: '**Premise Coherence:**'}
]);

/**
 * Each shape's skeleton: the headings and fixed lines its template prints verbatim. Checked silently, like the
 * invisible anchors, because a skeleton list in a message is a template to copy without reading one.
 * @member {Object<String, String[]>} SKELETON_ANCHORS
 */
export const SKELETON_ANCHORS = Object.freeze({
    'canonical': [
        '# PR Review Summary', '### 🪜 Strategic-Fit Decision', '### 🧭 Patch-Blind Premise Snapshot',
        '### 🕸️ Context & Graph Linking', '### 🔬 Depth Floor', '### 🧠 Graph Ingestion Notes',
        '### 📋 Required Actions', '### 📊 Evaluation Metrics'
    ],
    'follow-up': [
        '# PR Review Follow-Up — exceptional verdicts only', '### 🧭 Patch-Blind Premise Snapshot',
        '### 🪜 Strategic-Fit Decision', '### ⚓ Prior Review Anchor', '### 🔁 Delta Scope',
        '### ✅ Previous Required Actions Audit', '### 🔬 Delta Depth Floor', '### 🔬 Premise Falsifiers',
        '### 📊 Metrics Delta', '### 📋 Required Actions'
    ],
    'micro': ['# PR Micro-Review', '**Class:**', '**Verdict:**', '**Glance:**', '- **Origin Session ID:**'],
    'micro-delta': [
        '# Pull Request Micro-Delta Review', '> **Context:**', '### State Vector', '- **Target SHA:**',
        '- **Origin Session ID:**', '- **Current reviewDecision:**', '- **Semantic Status:**', '- **CI Status:**',
        '- **Remaining Blocker Class:**', '- **Measured Discussion Cost:**', '### Micro-Delta Focus',
        '*Only defects classified as `mechanical-hygiene` or `metadata-drift` are reviewed here.*', '### Verdict',
        '**APPROVED**', '**COMMENTED CLOSURE**', '**MAINTAINER POLISH FAST PATH APPLIED**'
    ],
    'round-2': ['# PR Review — Round 2 (disposition only)', '### ⚓ Anchor', '### 📋 Disposition', '### 🔚 Verdict']
});

/**
 * Body markers that select a follow-up (exceptional verdict) review instead of a full one.
 * @member {String[]} FOLLOW_UP_HINTS
 */
export const FOLLOW_UP_HINTS = Object.freeze([
    '# PR Review Follow-Up', '**Cycle:**', '### ⚓ Prior Review Anchor', '### 🔁 Delta Scope', '### Prior Review Anchor',
    '### Delta Scope', '### ✅ Previous Required Actions Audit', '### Previous Required Actions Audit',
    '### 🔬 Delta Depth Floor', '### Delta Depth Floor', '### 📊 Metrics Delta', '### Metrics Delta'
]);

/**
 * Review states as the REST API reports them for a submitted review.
 * @member {String[]} REVIEW_STATES
 */
export const REVIEW_STATES = Object.freeze(['APPROVED', 'CHANGES_REQUESTED', 'COMMENTED', 'DISMISSED']);

/**
 * The line an outside author's approval carries in its opening slot: the reviewer's own sentence. Every approving template prints it.
 * @member {String} PLAIN_WORDS_ANCHOR
 */
export const PLAIN_WORDS_ANCHOR = 'In plain words:';

/**
 * What each failure code asks of the reviewer. The CLI and the corrective comment print the same line.
 * @member {Object<String, String>} REMEDIES
 */
export const REMEDIES = Object.freeze({
    ARCHITECTURE_DEBT_UNROUTED  : 'For verified architecture debt left outside this repair, put `escalated: #N @maintainer` on the finding with the evidence. Use an open issue in this repository that survives this merge. A note alone does not route the repair.',
    ARCHITECTURE_DEBT_UNVERIFIED: 'The architecture follow-up could not be verified. Check issue visibility and the closing references, then retry the read.',
    BUDGET_ACTIVATION_UNPROVABLE: 'The review-budget activation history could not be read completely, so this review\'s cohort is unknown.',
    BUDGET_COHORT_UNKNOWN       : 'The pull request has no valid creation time, so its review-budget cohort is unknown.',
    BUDGET_OVERRIDE_UNMANAGED   : '`[review-budget-override]` is valid only on a review the managed path submitted.',
    BUDGET_PROVENANCE_MISSING   : 'A Request Changes after the review-budget activation goes through `manage_pr_review`, or discloses the bypass on a `[review-budget-bypass] reason: …` line.',
    COMMENT_ACTION_PACKET       : 'A COMMENT dispositions existing actions and raises no new ones. A first demand round is a Request Changes; to withdraw a prior approval without opening a round, open a PR comment line with `[MERGE_HOLD]` or `[RE_REVIEW_HOLD]`.',
    COMMENTED_CLOSURE_STATE     : 'A COMMENTED CLOSURE is submitted as a COMMENT; it cannot be another Request Changes.',
    DROP_SUPERSEDE_INCOMPLETE   : 'A Drop+Supersede carries its Status and Decision lines, a disposition and every contract field of pr-review §9, on the full or follow-up template.',
    DROP_SUPERSEDE_STATE        : 'A terminal Drop+Supersede is submitted as a Request Changes.',
    NAMED_DEFECT_UNROUTED       : 'An approving Round 2 routes every defect it names: an ADDRESSED row or `Frame critique:` line that defers one carries its filed `#N` or retracts it.',
    PLAIN_WORDS_MISSING         : 'An approval of an outside author\'s pull request carries exactly one `In plain words: …` line in the opening slot: your own sentence on what someone using the engine now sees or can do.',
    ROUND_2_STATE_INCOHERENT    : 'A Round 2 states one legal `**Status:**` (Approved, Approve+Follow-Up, Comment), and any STILL_OPEN row makes it Comment.',
    TEMPLATE_INCOMPLETE         : 'The body does not follow the template its shape selects.'
});

/**
 * The origin line every shape but the micro-review requires: `**Origin Session ID:**` and a Memory Core UUID, alone on a list item.
 * @member {RegExp} ORIGIN_SESSION
 */
export const ORIGIN_SESSION = /^\s*[*-]\s+\*\*Origin Session ID:\*\*\s+[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\s*$/im;

/**
 * Verified Dot reviewer logins without Agent OS/Memory Core access (#601). Remove on verified onboarding.
 * The submitting GitHub account, not review prose, selects these temporary provenance exceptions.
 * @member {String[]} MC_UNCONNECTED_DOT_REVIEWERS
 */
export const MC_UNCONNECTED_DOT_REVIEWERS = Object.freeze(['neo-dot-dorothy']);

/**
 * @summary Recognizes an unfenced Dot origin list item with a truthful unavailable disclosure.
 * @param {String} line One Markdown line from the review body.
 * @returns {Boolean}
 */
export function isDotOriginUnavailable(line) {
    const item = line.trim(),
          label = '**origin session id:**',
          disclosure = 'memory core unavailable in dot seat';

    if (!['*', '-'].includes(item[0]) || !item[1] || item[1].trim() !== '') return false;

    const field = item.slice(1).trimStart().toLowerCase();
    if (!field.startsWith(label) || !field[label.length] || field[label.length].trim() !== '') return false;

    const value = field.slice(label.length).trimStart();
    return value === disclosure || value.startsWith(disclosure + ';') || value.startsWith(disclosure + '.')
}

/**
 * The Round-2 H1. `reviewShape` tests the micro H1 first, so a body carrying both selects `micro`.
 * @member {RegExp} ROUND_2_H1
 */
export const ROUND_2_H1 = /^#[ \t]+PR Review — Round 2\b/m;

/**
 * The dispositions a Round-2 table row carries.
 * @member {String[]} ROUND_2_VERBS
 */
export const ROUND_2_VERBS = Object.freeze(['ADDRESSED', 'DEFENDED', 'STILL_OPEN']);

/**
 * A table row carrying a disposition, which it captures. Not global, so it keeps no `lastIndex` between calls.
 * @member {RegExp} ROUND_2_ROW
 */
export const ROUND_2_ROW = /\|[^|\n]*\b(ADDRESSED|DEFENDED|STILL_OPEN)\b[^|\n]*\|/;

/**
 * The blast classes a micro-review's `**Class:**` line may claim.
 * @member {RegExp} MICRO_CLASS
 */
export const MICRO_CLASS = /(?:^|[^\w-])(micro|contained|mechanical)(?:$|[^\w-])/i;

/**
 * The classes a Micro-Delta's `**Remaining Blocker Class:**` line may name.
 * @member {RegExp} BLOCKER_CLASS
 */
export const BLOCKER_CLASS = /(?:^|[^\w-])(mechanical-hygiene|metadata-drift)(?:$|[^\w-])/i;

/**
 * A Micro-Delta's checked COMMENTED CLOSURE option: the review is submitted as a COMMENT and owes the closure packet.
 * @member {RegExp} COMMENTED_CLOSURE
 */
export const COMMENTED_CLOSURE = /^\s*-\s*\[[xX]\]\s*\*\*COMMENTED CLOSURE\*\*/m;

/**
 * The fields a COMMENTED CLOSURE's RC2 Closure Packet fills.
 * @member {String[]} CLOSURE_PACKET_FIELDS
 */
export const CLOSURE_PACKET_FIELDS = Object.freeze(['Consumer sweep', 'Falsifier/property matrix', 'Carried-vs-new census', 'Truth-fold', 'Semantic-surface freeze']);

/**
 * The dispositions a Drop+Supersede may declare.
 * @member {String[]} DROP_SUPERSEDE_KINDS
 */
export const DROP_SUPERSEDE_KINDS = Object.freeze(['implementation-off', 'ticket-prescription-off', 'ticket-premise-dead']);

/**
 * The contract fields a Drop+Supersede fills (pr-review §9).
 * @member {String[]} DROP_SUPERSEDE_FIELDS
 */
export const DROP_SUPERSEDE_FIELDS = Object.freeze(['Source-coordinate falsifiers', 'Salvage map', 'Successor landing pad', 'Successor map citation']);

/**
 * The marker a review the managed path submitted carries.
 * @member {String} BUDGET_MANAGED
 */
export const BUDGET_MANAGED = '[review-budget-managed]';

/**
 * The marker of a managed review that overrides the review budget, valid only beside `BUDGET_MANAGED`.
 * @member {String} BUDGET_OVERRIDE
 */
export const BUDGET_OVERRIDE = '[review-budget-override]';

/**
 * A disclosed review-budget bypass: the marker and a reason on their own line.
 * @member {RegExp} BUDGET_BYPASS
 */
export const BUDGET_BYPASS = /^\[review-budget-bypass\]\s+reason:\s*\S.*$/im;

const
    ROUND_2_STATUS         = '**Status:**',
    ROUND_2_LEGAL_STATUSES = ['approved', 'approve+follow-up', 'comment'],
    // Every line end that `^` and `$` honour under the `m` flag, so a line scan reads the lines a regex would
    LINE_BREAK             = /\r\n|[\n\r\u2028\u2029]/,
    // Deferral words only. An unfiled follow-up is indefinite ("a follow-up", "for follow-up"); "the follow-up" and a
    // follow-up commit or push name work already done, so a past-tense fix summary never matches
    ROUND_2_DEFERRAL       = /\b(?:for later|not actions)\b|\b(?:a|as|for)\s+follow[- ]?ups?\b(?![ \t]+(?:commits?|push(?:es)?)\b)/i,
    ROUND_2_ROUTE          = /(?<!&)#\d+\b|\bretract/i,
    FRAME_CRITIQUE         = /^[ \t]*(?:[-*][ \t]+)?[*_]*Frame critique:/i,
    ROUND_1_REFERENCE      = /\*\*Round-1 Review ID:\*\*[ \t]*(?!\[[^\]\n]*\](?!\())[^\s·]/,
    CHECKLIST_ITEM         = /^[ \t]*[-*][ \t]+\[[ x]\]/im,
    FENCE                  = /^[ \t]{0,3}(`{3,}|~{3,})/,
    HEADING                = /^[ \t]{0,3}#{1,6}[ \t]/,
    HOST_FINDING           = /^(?:(?:Boyscout )?host-file (?:check|debt)\b|Architecture debt:)/i,
    ACTION_HEADING         = /Required\s+Actions?\b/i,
    ACTION_ITEM            = /^[ \t]*[-*][ \t]+\[[ \t]*\][ \t]*\S/,
    ACTION_RA              = /^[ \t]*(?:[-*][ \t]+)?\*{0,2}RA[-_ ]?\d+\*{0,2}[ \t]*[:.)—-][ \t]*\S/i,
    TEAM_ASSOCIATIONS      = ['OWNER', 'MEMBER', 'COLLABORATOR'],
    // The template a failure points at, when the code decides it rather than the body's shape.
    CODE_TEMPLATE          = {COMMENTED_CLOSURE_STATE: 'micro-delta', DROP_SUPERSEDE_INCOMPLETE: 'follow-up', DROP_SUPERSEDE_STATE: 'follow-up', NAMED_DEFECT_UNROUTED: 'round-2', ROUND_2_STATE_INCOHERENT: 'round-2'};

/**
 * @summary The body's lines outside fenced code blocks, split on CR/LF only. A fence closes only on its own
 * character, so a `~~~` line inside a backtick fence stays inside it.
 * @param {String} body
 * @returns {String[]}
 */
export function unfencedLines(body) {
    const lines = [];
    let fence   = null;

    for (const line of String(body).split(/\r\n|[\n\r]/)) {
        const opener = FENCE.exec(line);

        if (opener) {
            if      (fence === null)         fence = opener[1][0];
            else if (opener[1][0] === fence) fence = null;
            continue
        }

        fence === null && lines.push(line)
    }

    return lines
}

/**
 * @summary The Required Actions items a body demands: unchecked boxes and `RA-N` lines under that heading.
 *
 * Scoped to the section, because a Micro-Delta verdict block is a list of unchecked OPTIONS and a body-wide scan
 * would read each as a demand. Blockquoted carried actions fail the item shape, and fenced examples are skipped.
 * @param {String} body
 * @returns {String[]} Demanded item lines, trimmed.
 */
export function demandedActionItems(body) {
    const items   = [];
    let inSection = false;

    for (const line of unfencedLines(body)) {
        if (HEADING.test(line)) { inSection = ACTION_HEADING.test(line); continue }

        inSection && (ACTION_ITEM.test(line) || ACTION_RA.test(line)) && items.push(line.trim())
    }

    return items
}

/**
 * @summary Whether the body is a Micro-Delta review: its H1, or its State Vector and Micro-Delta Focus sections.
 * Unlike `reviewShape`, it does not test the micro and Round-2 H1s that dispatch first.
 * @param {String} body
 * @returns {Boolean}
 */
export function isMicroDelta(body) {
    return body.includes('# Pull Request Micro-Delta Review') || (body.includes('### State Vector') && body.includes('### Micro-Delta Focus'))
}

/**
 * @summary The shape a body selects, in the managed gate's dispatch order.
 *
 * A micro-review is selected by a real H1 outside fences, so a full review that quotes the light form is not
 * judged against the light floor. Round 2 is tested before the follow-up hints, whose vocabulary it shares.
 * @param {String} body
 * @returns {'micro'|'round-2'|'micro-delta'|'follow-up'|'canonical'}
 */
export function reviewShape(body) {
    if (unfencedLines(body).some(line => /^#[ \t]+PR Micro-Review\b/.test(line))) return 'micro';
    if (ROUND_2_H1.test(body))                                                       return 'round-2';
    if (isMicroDelta(body))                                                          return 'micro-delta';

    return FOLLOW_UP_HINTS.some(hint => body.includes(hint)) ? 'follow-up' : 'canonical'
}

/**
 * @summary A `- **Label:** value` field, or '' when absent.
 * @param {String} body
 * @param {String} label
 * @returns {String}
 */
function fieldValue(body, label) {
    const prefix = `- **${label}:**`,
          line   = body.split('\n').find(candidate => candidate.trim().startsWith(prefix));

    return line ? line.trim().slice(prefix.length).trim() : ''
}

/**
 * @param {String} value
 * @returns {Boolean} Whether a contract field is empty or still holds a placeholder.
 */
function isPlaceholder(value) {
    return !value || /^\[.*\]$/.test(value) || /^(?:todo|tbd)$/i.test(value)
}

/**
 * @summary Whether a body carries exactly one `In plain words:` line holding a sentence, not a placeholder; its length and use belong to whoever renders it.
 * @param {String} body
 * @returns {Boolean}
 */
function hasPlainWordsLine(body) {
    // A template line quoted in a fence is not the reviewer's sentence
    const lines = unfencedLines(body).map(line => line.trim()).filter(line => line.startsWith(PLAIN_WORDS_ANCHOR));

    return lines.length === 1 && !isPlaceholder(lines[0].slice(PLAIN_WORDS_ANCHOR.length).trim())
}

const
    NUMERIC_VALUE_AFTER_TAG = /^[\s*_`]*:[\s*_`]*(\d{1,3})(?:\s*\/\s*100)?(?!\.\d)(?=$|[^0-9A-Za-z_])/,
    EFFORT_PROFILE_AFTER_TAG = new RegExp(`^[\\s*_\`]*:[\\s*_\`]*(${EFFORT_PROFILES.join('|')})(?=$|[^0-9A-Za-z_])`);

/**
 * @summary The declared `**Status:**` of a Round-2 body, or null when absent: the first line starting with the label
 * and holding a value, its emphasis marks removed, trimmed and lowercased. A line scan, linear in the body's length.
 * @param {String} body
 * @returns {String|null}
 */
export function round2DeclaredStatus(body) {
    const status = body.split(LINE_BREAK).find(line => line.startsWith(ROUND_2_STATUS) && line.length > ROUND_2_STATUS.length);

    return status ? status.slice(ROUND_2_STATUS.length).replace(/[*_`]/g, '').trim().toLowerCase() : null
}

/**
 * @summary Validates the 6 numeric `0-100` scores and 1 categorical `[EFFORT_PROFILE]` across unfenced lines.
 * @param {String[]} lines Unfenced body lines.
 * @returns {String[]} Static diagnostic strings (never echoing reviewer prose).
 */
export function metricMisses(lines) {
    const misses = [];

    for (const tag of NUMERIC_METRIC_ANCHORS) {
        const matching = lines.filter(line => line.includes(tag));

        if (!matching.length) {
            misses.push(tag);
            continue
        }

        const valid = matching.some(line => {
            const after = line.slice(line.indexOf(tag) + tag.length),
                  match = NUMERIC_VALUE_AFTER_TAG.exec(after);

            return Boolean(match && !/^0\d/.test(match[1]) && Number(match[1]) <= 100)
        });

        !valid && misses.push(`${tag}: an integer score from 0 to 100`)
    }

    const profileLines = lines.filter(line => line.includes(EFFORT_PROFILE_ANCHOR));

    if (!profileLines.length) {
        misses.push(EFFORT_PROFILE_ANCHOR)
    } else {
        const validProfile = profileLines.some(line => {
            const after = line.slice(line.indexOf(EFFORT_PROFILE_ANCHOR) + EFFORT_PROFILE_ANCHOR.length);

            return EFFORT_PROFILE_AFTER_TAG.test(after)
        });

        !validProfile && misses.push(`${EFFORT_PROFILE_ANCHOR}: ${EFFORT_PROFILES.join(' | ')}`)
    }

    return misses
}

/**
 * @summary Reads the same checklist labels for the template check and the issue lookup.
 * @param {String} raw
 * @returns {String}
 */
function findingText(raw) {
    return raw.trim().replace(/^[-*]\s+/, '').replace(/^\[[xX ]\]\s*/, '').replace(/[*\x60]/g, '')
}

/**
 * @summary Checks presence, leaving trace and issue validity to architectureDebtRoutes.
 * A non-class review may collapse the audit. An individual N/A checkbox never exempts the section.
 * @param {String[]} lines Unfenced review lines
 * @param {String} body
 * @param {String} state Submitted review state
 * @returns {Boolean}
 */
function hasHostDisposition(lines, body, state) {
    let active = false, collapsed = false;

    for (const raw of lines) {
        if (HEADING.test(raw)) {
            if (active) break;
            active = raw.includes('Neo Class & Engine Idiom Audit');
            collapsed ||= raw.includes('N/A Audits') && raw.includes('🏛');
            continue
        }
        if (!active) continue;

        const line = findingText(raw);
        if (!CHECKLIST_ITEM.test(raw) && /^(?:Findings:\s*)?N\/A\b/i.test(line)) return true;
        if (/^Findings:/i.test(line) && /\bescalated:/i.test(line)) return true;
        if (!HOST_FINDING.test(line)) continue;
        if (/\b(?:clean|escalated):/i.test(line)) return true;

        const action = line.match(/\bRA-\d+\b/i)?.[0].toUpperCase();
        if (action && state === 'CHANGES_REQUESTED') {
            return demandedActionItems(body).some(item => findingText(item).match(/^RA-\d+\b/i)?.[0].toUpperCase() === action)
        }
    }

    return !active && collapsed
}

/**
 * @summary A shape's template misses, split into what a diagnostic may name and what it never names.
 * @param {String} body
 * @param {String} shape From `reviewShape`.
 * @param {String} [state] Only a request for changes can refer to an in-scope repair.
 * @param {String} [reviewer] Authenticated GitHub reviewer login from the envelope.
 * @returns {{visible: String[], invisible: String[]}}
 */
export function templateMisses(body, shape, state, reviewer = '') {
    const
        lines     = unfencedLines(body),
        visible   = [],
        invisible = SKELETON_ANCHORS[shape].filter(anchor => !body.includes(anchor)),
        lineWith  = label => body.split('\n').find(line => line.includes(label)) || '';

    if (shape === 'canonical' || shape === 'follow-up') {
        visible.push(...metricMisses(lines));
        visible.push(...PREMISE_ANCHORS.filter(({token}) => !body.includes(token)).map(({label}) => label));
        invisible.push(...INVISIBLE_STRUCTURE_ANCHORS.filter(anchor => !body.includes(anchor)))
    }

    if (shape === 'canonical' && !hasHostDisposition(lines, body, state)) {
        visible.push('Host-file check: trace a live change, cite its open issue or name its Required Action. Mark a non-class audit N/A.')
    }

    // The light form names its origin line but has never required the UUID; every other shape does,
    // except a registered unconnected Dot reporting the missing capability on its own origin line.
    const dotOriginUnavailable = MC_UNCONNECTED_DOT_REVIEWERS.includes(reviewer.toLowerCase()) &&
        lines.some(isDotOriginUnavailable);

    shape !== 'micro' && !ORIGIN_SESSION.test(body) && !dotOriginUnavailable && visible.push('Origin Session ID: a Memory Core UUID on its own line');

    if (shape === 'micro') {
        !MICRO_CLASS.test(lineWith('**Class:**')) && visible.push('Class: micro | contained | mechanical')
    }

    if (shape === 'micro-delta') {
        !BLOCKER_CLASS.test(lineWith('- **Remaining Blocker Class:**')) && visible.push('Remaining Blocker Class: mechanical-hygiene | metadata-drift');

        if (COMMENTED_CLOSURE.test(body)) {
            !body.includes('### RC2 Closure Packet') && visible.push('RC2 Closure Packet');
            visible.push(...CLOSURE_PACKET_FIELDS.filter(label => isPlaceholder(fieldValue(body, label))))
        }
    }

    if (shape === 'round-2') {
        const declared = round2DeclaredStatus(body);

        !ROUND_1_REFERENCE.test(body) && visible.push('Round-1 Review ID: the review this round dispositions');
        !ROUND_2_ROW.test(body)       && visible.push('a disposition row: ADDRESSED, DEFENDED or STILL_OPEN');
        CHECKLIST_ITEM.test(body)     && visible.push('no new action checklist: prior actions live in the disposition table');

        if (declared === 'approved' || declared === 'approve+follow-up') {
            !body.includes(ROUND_2_FINAL_METRICS_HEADING) && invisible.push(ROUND_2_FINAL_METRICS_HEADING);
            !lines.some(line => ROUND_2_MICRO_EXEMPTION.test(line)) && visible.push(...metricMisses(lines))
        }
    }

    return {invisible, visible}
}

/**
 * @summary Why a Round 2's declared Status contradicts its own disposition table, or null.
 * @param {String} body
 * @returns {String|null}
 */
export function round2Incoherence(body) {
    // A line scan, not a `[ \t]*(.+?)[ \t]*$` capture, which backtracks quadratically on a run of tabs
    const declared = round2DeclaredStatus(body);

    if (declared === null) return 'no `**Status:**` line';

    if (!ROUND_2_LEGAL_STATUSES.includes(declared)) return 'a `**Status:**` outside the legal Round-2 set';

    const stillOpen = body.split('\n')
        .filter(line => line.trim().startsWith('|') && ROUND_2_VERBS.some(verb => line.includes(verb)))
        .some(line => line.split('|').slice(1, -1).map(cell => cell.trim()).includes('STILL_OPEN'));

    return stillOpen && declared !== 'comment' ? 'a STILL_OPEN row under a Status other than Comment' : null
}

/**
 * @summary Where a Round 2 defers a defect it names without routing it, or null.
 *
 * Reads the reviewer's own words only: the cells after an `ADDRESSED` disposition, never the Round-1 text the row
 * quotes, and `Frame critique:` lines. A deferral routes through a filed `#N` or a retraction.
 * @param {String} body
 * @returns {String|null}
 */
export function unroutedDefect(body) {
    for (const line of unfencedLines(body)) {
        const cells = line.trim().startsWith('|') ? line.split('|').slice(1, -1) : [],
              at    = cells.findIndex(cell => cell.replace(/[*_`]/g, '').trim() === 'ADDRESSED'),
              text  = at > -1 ? cells.slice(at + 1).join('|') : FRAME_CRITIQUE.test(line) ? line : '';

        if (ROUND_2_DEFERRAL.test(text) && !ROUND_2_ROUTE.test(text)) {
            return at > -1 ? 'an ADDRESSED row defers a defect it names' : 'a `Frame critique:` line defers a defect it names'
        }
    }

    return null
}

/**
 * @summary Is this host-file evidence a `clean:` verdict that traces input → writer → consumers?
 * Only the text after `clean:` counts, so an arrow elsewhere on the line proves nothing. Every term of
 * the chain must be filled, and the template's own `<placeholder>` terms do not count as filled.
 * @param {String} evidence The disposition text after the finding's label.
 * @returns {Boolean}
 */
function isTracedClean(evidence) {
    // Split on the arrow token alone and trim: adjacent `\s*` quantifiers would backtrack polynomially on long runs of spaces.
    const match = /\bclean:/i.exec(evidence),
          terms = match ? evidence.slice(match.index + match[0].length).split(/→|->/).map(term => term.trim()) : [];

    return terms.length > 2 && terms.every(term => term && !/^<[^>]*>$/.test(term))
}

/**
 * @summary Routes from the reviewer's own findings. A number elsewhere in the review, in particular
 * the anchor's close target or a quoted prior action, cannot discharge a finding. The workflow asks
 * for these same issue numbers before judgement. Only bounded integers reach its query. A host-file
 * `clean` disposition returns `null` (malformed) unless `isTracedClean` reads a full trace after it.
 * @param {Object} envelope A review envelope, before or after GitHub observation.
 * @returns {Number[]|null} Distinct local issues, or null for a malformed disposition.
 */
export function architectureDebtRoutes({review: {body, reviewer, state}, repository}) {
    if (!reviewer.startsWith('neo-') || state === 'DISMISSED') return [];

    const numbers = new Set();

    for (const raw of unfencedLines(body)) {
        const line   = findingText(raw),
              host   = HOST_FINDING.test(line),
              metric = /^\|?\s*\[ARCH_ALIGNMENT\]/i.test(line);

        if (!host && !metric && !/^(?:Inherited CI defects.*host-file debt|Challenge|Findings):/i.test(line)) continue;

        const [finding, ...routes] = line.split(/\bescalated:\s*/i);

        if (!routes.length) {
            // A score alone says nothing about a live defect. Look for an explicit handoff.
            const evidence = finding.slice(finding.indexOf(':') + 1).trim();

            if (/^(?:hypothesis\b|no (?:verified |inherited )?(?:architecture |architectural )?debt\b)/i.test(evidence)) continue;

            const debt       = /\b(?:architectur(?:e|al)|refactor(?:ing)?|debt)\b/i.test(finding),
                  deferred   = /\b(?:defer(?:red)? (?:the |this )?(?:refactor|repair|debt)|wait for the next example)\b/i.test(finding),
                  outOfScope = /\bout of (?:this PR['’]s )?scope\b/i.test(finding);

            if (host && /\bdefect-note\b/i.test(finding)) return null;
            if (host && /\bclean\b/i.test(evidence) && !isTracedClean(evidence)) return null;
            if ((host || metric || debt) && (deferred || ROUND_2_DEFERRAL.test(finding))) return null;
            if (outOfScope && (host || /\bdebt\b/i.test(finding) || (metric && /\bdeduct(?:ed|ion)\b/i.test(finding)))) return null;

            continue
        }

        for (const route of routes) {
            const match  = /^(?:([\w.-]+\/[\w.-]+))?#([1-9]\d{0,9})\s+@([a-z\d][a-z\d-]{0,38})(?=$|[\s,.;|])/i.exec(route),
                  number = Number(match?.[2]);

            if (!match || /^(?:maintainer|owner|handle)$/i.test(match[3]) ||
                (match[1] && match[1].toLowerCase() !== repository.toLowerCase()) || number > 2147483647) return null;

            numbers.add(number);
            if (numbers.size > 20) return null
        }
    }

    return [...numbers]
}

/**
 * @summary An approval cannot pay down debt with a PR, a closed issue, or an issue this PR closes.
 * @param {Object} envelope The workflow supplies the live repository query only when needed.
 * @returns {String|null} A static refusal code or null.
 */
function architectureDebtFailure(envelope) {
    const numbers = architectureDebtRoutes(envelope);

    if (!numbers) return 'ARCHITECTURE_DEBT_UNROUTED';
    if (!numbers.length) return null;

    const observed = envelope.debtRepository,
          closing  = observed?.pullRequest?.closingIssuesReferences,
          repo     = envelope.repository.toLowerCase();

    if (typeof observed?.nameWithOwner !== 'string' || observed.nameWithOwner.toLowerCase() !== repo ||
        observed.pullRequest?.number !== envelope.pullRequest.number || closing?.pageInfo?.hasNextPage !== false ||
        !Array.isArray(closing.nodes) || closing.nodes.some(row => typeof row?.repository?.nameWithOwner !== 'string' || !Number.isInteger(row.number))) {
        return 'ARCHITECTURE_DEBT_UNVERIFIED'
    }

    for (const number of numbers) {
        const issue = observed['t' + number];

        if (issue?.__typename === 'PullRequest' || issue?.state === 'CLOSED' ||
            closing.nodes.some(row => row.number === number && row.repository.nameWithOwner.toLowerCase() === repo)) {
            return 'ARCHITECTURE_DEBT_UNROUTED'
        }
        if (issue?.__typename !== 'Issue' || issue.number !== number || issue.state !== 'OPEN') return 'ARCHITECTURE_DEBT_UNVERIFIED'
    }

    return null
}

/**
 * @summary The earliest merge that activated the review budget, from a complete closing-PR history.
 * @param {Object} activation
 * @param {String} activation.base Branch whose merge activates the budget.
 * @param {{totalCount: Number, hasNextPage: Boolean, nodes: Object[]}} activation.closingPullRequests
 * @returns {{activatedMs: Number|null, pullRequest: Object|null}|{code: String}} `activatedMs: null` means not activated
 *     yet. `pullRequest` is the activating node: the earliest merge, and the lower number when two share a millisecond.
 */
export function resolveActivation({base, closingPullRequests: history}) {
    const nodes = history?.nodes;

    // A history that may be partial cannot prove the earliest merge, so it fails closed rather than guessing.
    if (!Array.isArray(nodes) || history.hasNextPage !== false || !Number.isInteger(history.totalCount) || history.totalCount !== nodes.length) {
        return {code: 'BUDGET_ACTIVATION_UNPROVABLE'}
    }

    const merges = nodes.filter(node => node?.state === 'MERGED' && node?.baseRefName === base).map(node => ({ms: Date.parse(node.mergedAt || ''), node}));

    if (!merges.every(({ms}) => Number.isFinite(ms))) return {code: 'BUDGET_ACTIVATION_UNPROVABLE'};

    const [first = {ms: null, node: null}] = merges.sort((a, b) => a.ms - b.ms || a.node.number - b.node.number);

    return {activatedMs: first.ms, pullRequest: first.node}
}

/**
 * @summary The provenance code a Request Changes fails on, or null when it owes none.
 * @param {Object} envelope
 * @returns {String|null}
 */
function budgetFailure({budgetActivation, pullRequest, review: {body, reviewer}}) {
    // A verified, unconnected Dot cannot submit through the managed MCP budget service.
    // Its other template, state and independence checks still run; never claim an override.
    if (MC_UNCONNECTED_DOT_REVIEWERS.includes(reviewer.toLowerCase())) {
        return body.includes(BUDGET_OVERRIDE) ? 'BUDGET_OVERRIDE_UNMANAGED' : null
    }

    // No activation coordinate means the caller's whole history postdates the budget.
    if (budgetActivation !== null) {
        const resolved = resolveActivation(budgetActivation);

        if (resolved.code)                 return resolved.code;
        if (resolved.activatedMs === null) return null;

        const createdMs = Date.parse(pullRequest.createdAt);

        if (!Number.isFinite(createdMs))      return 'BUDGET_COHORT_UNKNOWN';
        if (createdMs <= resolved.activatedMs) return null
    }

    const managed = body.includes(BUDGET_MANAGED);

    if (body.includes(BUDGET_OVERRIDE) && !managed) return 'BUDGET_OVERRIDE_UNMANAGED';

    return managed || BUDGET_BYPASS.test(body) ? null : 'BUDGET_PROVENANCE_MISSING'
}

/**
 * @summary Throws unless the envelope carries every field the verdict reads, in its documented shape.
 * @param {Object} envelope
 * @param {{authorAssociation: String, authorType: String, createdAt: String, number: Number}} envelope.pullRequest
 *     The author's GitHub `author_association` and account `user.type`, which decide `isOutsideAuthor`.
 * @throws {TypeError} Naming the first malformed field.
 */
export function assertEnvelope(envelope) {
    const
        fail       = field => { throw new TypeError(`malformed review envelope: ${field}`) },
        filled     = value => typeof value === 'string' && value !== '',
        positive   = value => Number.isInteger(value) && value > 0,
        activation = envelope?.budgetActivation;

    if (!envelope || typeof envelope !== 'object')                                fail('not an object');
    if (!/^[\w.-]+\/[\w.-]+$/.test(envelope.repository ?? ''))                    fail('repository');
    if (!positive(envelope.pullRequest?.number))                                  fail('pullRequest.number');
    if (typeof envelope.pullRequest.createdAt !== 'string')                       fail('pullRequest.createdAt');
    if (!filled(envelope.pullRequest.authorAssociation))                          fail('pullRequest.authorAssociation');
    if (!filled(envelope.pullRequest.authorType))                                 fail('pullRequest.authorType');
    if (!positive(envelope.review?.id))                                           fail('review.id');
    if (!REVIEW_STATES.includes(envelope.review.state))                           fail('review.state');
    if (!filled(envelope.review.reviewer))                                        fail('review.reviewer');
    if (typeof envelope.review.body !== 'string')                                 fail('review.body');

    // Required even when there is none: an absent key is a wrapper that forgot the read, never "no budget".
    if (!('budgetActivation' in envelope)) fail('budgetActivation');

    if (activation !== null && (typeof activation !== 'object' || !positive(activation.issue) ||
        typeof activation.base !== 'string' || !activation.base || typeof activation.closingPullRequests !== 'object')) {
        fail('budgetActivation')
    }
}

/**
 * @summary Whether a pull request's author is outside the team: not an owner, member or collaborator, and not a bot.
 * @param {{authorAssociation: String, authorType: String}} pullRequest The envelope's `pullRequest`.
 * @returns {Boolean}
 */
export function isOutsideAuthor({authorAssociation, authorType}) {
    return !TEAM_ASSOCIATIONS.includes(authorAssociation) && authorType !== 'Bot'
}

/**
 * @summary Whether a review owes the plain-words line and lacks it: an APPROVED review of an outside author's pull request
 * without exactly one unfenced, non-placeholder `In plain words:` line. The post-submit verdict and a pre-submit gate ask this
 * one question, so neither carries a copy of the rule.
 * @param {Object} review
 * @param {String} review.body
 * @param {{authorAssociation: String, authorType: String}} review.pullRequest The pull request's author fields.
 * @param {String} review.state A GitHub review state.
 * @returns {Boolean}
 */
export function plainWordsMissing({body, pullRequest, state}) {
    return state === 'APPROVED' && isOutsideAuthor(pullRequest) && !hasPlainWordsLine(body)
}

/**
 * @summary The verdict on one submitted review. Pure: the same envelope always yields the same verdict.
 *
 * The order is the reader's fix order: what the review IS, its state against its own declarations, before
 * whether its body is complete.
 * @param {Object} envelope Validated by `assertEnvelope`.
 * @returns {{outcome: 'pass'|'fail'|'not-enforced', code: String, shape: String, finding: String|null}}
 */
export function judgeReview(envelope) {
    const
        {body, reviewer, state} = envelope.review,
        shape     = reviewShape(body),
        verdict   = (outcome, code, finding = null) => ({code, finding, outcome, shape}),
        lines     = body.split('\n').map(line => line.trim()),
        dsStatus  = lines.includes('**Status:** Drop+Supersede'),
        dsDecided = lines.includes('- **Decision**: Drop+Supersede'),
        closure   = body.includes('# Pull Request Micro-Delta Review') && COMMENTED_CLOSURE.test(body),
        round2    = ROUND_2_H1.test(body);

    // Every agent seat carries the `neo-` prefix; a person's review owes no agent template.
    if (!reviewer.startsWith('neo-')) return verdict('not-enforced', 'REVIEWER_NOT_AGENT');
    if (state === 'DISMISSED')        return verdict('not-enforced', 'REVIEW_DISMISSED');

    if (dsStatus || dsDecided) {
        if (state !== 'CHANGES_REQUESTED') return verdict('fail', 'DROP_SUPERSEDE_STATE');

        const missing = [
            ...(dsStatus && dsDecided ? [] : ['the Status and Decision lines both read Drop+Supersede']),
            ...(DROP_SUPERSEDE_KINDS.includes(fieldValue(body, 'Disposition')) ? [] : [`Disposition: ${DROP_SUPERSEDE_KINDS.join(' | ')}`]),
            ...DROP_SUPERSEDE_FIELDS.filter(label => isPlaceholder(fieldValue(body, label))),
            ...(shape === 'micro-delta' ? ['the full or follow-up template, not the Micro-Delta one'] : [])
        ];

        if (missing.length) return verdict('fail', 'DROP_SUPERSEDE_INCOMPLETE', missing[0])
    }

    if (closure && state !== 'COMMENTED') return verdict('fail', 'COMMENTED_CLOSURE_STATE');

    const incoherence = round2 && round2Incoherence(body);

    if (incoherence) return verdict('fail', 'ROUND_2_STATE_INCOHERENT', incoherence);

    // Approve+Follow-Up and Comment carry their own routes; only a plain approval may not defer what it names
    const unrouted = round2 && state === 'APPROVED' && round2DeclaredStatus(body) === 'approved' && unroutedDefect(body);

    if (unrouted) return verdict('fail', 'NAMED_DEFECT_UNROUTED', unrouted);

    const debtFailure = architectureDebtFailure(envelope);

    if (debtFailure) return verdict('fail', debtFailure);

    // A plain COMMENT owes no template. It may still not open a demand packet, in any budget state: otherwise the
    // counted round stays avoidable by never choosing Request Changes.
    if (state === 'COMMENTED' && !closure && !round2) {
        const demanded = demandedActionItems(body).length;

        return demanded
            ? verdict('fail', 'COMMENT_ACTION_PACKET', `${demanded} new required-action item(s)`)
            : verdict('pass', 'COMMENT_SUPPLEMENTARY')
    }

    const budget = state === 'CHANGES_REQUESTED' ? budgetFailure(envelope) : null;

    if (budget) return verdict('fail', budget);

    if (plainWordsMissing({body, pullRequest: envelope.pullRequest, state})) {
        return verdict('fail', 'PLAIN_WORDS_MISSING')
    }

    const {invisible, visible} = templateMisses(body, shape, state, reviewer);

    return visible.length || invisible.length
        ? verdict('fail', 'TEMPLATE_INCOMPLETE', visible[0] ?? null)
        : verdict('pass', 'REVIEW_SHAPE_VALID')
}

/**
 * @param {Number} reviewId
 * @returns {String} The hidden first line that makes a corrective comment one per review.
 */
export function commentMarker(reviewId) {
    return `<!-- neo-agent-skills:pr-review-lint review=${reviewId} -->`
}

/**
 * @summary The corrective comment for a failed review: one remedy and at most one finding, both this file's strings.
 * @param {Object} envelope
 * @param {Object} verdict A failing verdict from `judgeReview`.
 * @returns {String} Markdown, opened by `commentMarker`.
 */
export function correctiveComment({pullRequest, repository, review}, {code, finding, shape}) {
    const
        url      = `https://github.com/${repository}/pull/${pullRequest.number}#pullrequestreview-${review.id}`,
        template = REVIEW_TEMPLATES[code === 'TEMPLATE_INCOMPLETE' || code === 'PLAIN_WORDS_MISSING' ? shape : CODE_TEMPLATE[code]];

    return [
        commentMarker(review.id),
        '## 🚨 Agent PR review lint',
        '',
        `@${review.reviewer}: your [review on #${pullRequest.number}](${url}) fails \`${code}\`. ${REMEDIES[code]}`,
        ...(finding ? ['', `First finding: ${finding}.`] : []),
        '',
        `**Required action:** read \`.agents/skills/pr-review/SKILL.md\`${template ? ` and \`${template}\`` : ''} before posting a corrective review.`,
        'The check verifies more than this comment names; following the template is the reliable path.'
    ].join('\n')
}

/**
 * @summary CLI entry: judges the `--envelope` file, prints the verdict, and writes the comment on a failure.
 * @param {String[]} [argv]
 * @param {Object} [options={}]
 * @param {Function} [options.out=console.log]
 * @param {Function} [options.error=console.error]
 * @returns {Number} 0 pass or not enforced, 1 policy failure, 2 bad arguments or a malformed envelope.
 */
export function run(argv = process.argv.slice(2), {out = console.log, error = console.error} = {}) {
    let envelope, values;

    try {
        ({values} = parseArgs({
            args   : argv,
            strict : true,
            options: {'comment-file': {type: 'string'}, envelope: {type: 'string'}, json: {type: 'boolean', default: false}}
        }));

        if (!values.envelope) throw new TypeError('--envelope <file> is required');

        envelope = JSON.parse(readFileSync(values.envelope, 'utf8'));
        assertEnvelope(envelope)
    } catch (cause) {
        error(`check-pr-review-body: ${cause.message}`);
        values?.json && out(JSON.stringify({code: 'ENVELOPE_INVALID', finding: null, outcome: 'error', shape: null}));
        return 2
    }

    const verdict = judgeReview(envelope),
          failed  = verdict.outcome === 'fail',
          subject = `${verdict.shape} review by ${envelope.review.reviewer}`;

    if (values.json)  out(JSON.stringify(verdict));
    else if (!failed) out(`✅ ${verdict.code} (${subject}).`);
    else {
        error(`❌ ${verdict.code} (${subject}). ${REMEDIES[verdict.code]}`);
        verdict.finding && error(`   First finding: ${verdict.finding}.`)
    }

    failed && values['comment-file'] && writeFileSync(values['comment-file'], correctiveComment(envelope, verdict));

    return failed ? 1 : 0
}

// Entrypoint guard, canonicalized on both sides so a symlinked bin still runs (see `check-pr-body.mjs`).
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
    process.exit(run())
}
