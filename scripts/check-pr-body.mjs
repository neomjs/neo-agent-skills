#!/usr/bin/env node
/**
 * @summary Validates an agent pull-request body against the anchors `pull-request-workflow.md` §9 promises,
 * including optional diff-scoped rendered-surface checks (`--rendered-paths` with `--base`).
 *
 * The decision half only. It receives a body and returns findings; it never fetches a pull request,
 * never posts a comment, and never reads the network. The reusable workflow owns event acquisition
 * and the live body read — so this file is testable as a pure function, which is the property the
 * previous home could not have.
 *
 * **CLI flags:** `--base <ref>`, `--body-file <path>`, `--close-target-only`, `--rendered-paths <json>`,
 * and `-h` / `--help`. Also exports {@link findDeletesViolations}, {@link findRenderedSurfaceViolations},
 * {@link parseRenderedPaths}, and {@link matchesRenderedPaths} so callers with custom surface rules can reuse the
 * validator directly.
 *
 * **There is no corrective comment, deliberately.** An earlier revision of this contract promised
 * the wrapper would post one on `opened`. It is retired for a reason that comes from this file's own
 * design rather than from effort: the failure output names AT MOST ONE anchor and never an invisible
 * one, because a message enumerating the full set is a template an agent can satisfy without writing
 * the sections. A corrective comment is a strictly more enumerating surface, so shipping one would
 * undo the anti-stuffing property the split between visible and invisible anchors exists to create.
 *
 * It also costs privilege: a reusable workflow cannot grant itself `issues: write`, so every consumer
 * would have to hand a shared workflow comment-write access to deliver a message the failed check
 * already carries.
 *
 * **Why this is not the workflow it replaces.** The gate lived as 253 lines of inline
 * `actions/github-script` inside a single repository's YAML. Inline logic cannot carry a
 * `test-*.mjs` contract, and a guard living in the tree it guards can be weakened by the diff it
 * guards. Both are fixed by being here: consumers call one stable job through an immutable release.
 */

import {execFileSync}                       from 'node:child_process';
import {readFileSync, realpathSync}         from 'node:fs';
import {posix}                              from 'node:path';
import process                              from 'node:process';
import {parseArgs}                          from 'node:util';
import {fileURLToPath}                      from 'node:url';
import {compareRunnerJobs, readWorkflows}   from './ci-job-count.mjs';

/**
 * Anchors named in the enumeration a seat reads. A body missing one is told which.
 * Each entry is a RECORD, not a bare string: the match kind is part of the declaration, because an
 * unnamed default is how the substring rule survived unexamined.
 * @member {Array<{anchor: String, match: 'line'|'substring'}>} VISIBLE_PR_BODY_ANCHORS
 */
export const VISIBLE_PR_BODY_ANCHORS = Object.freeze([
    {anchor: 'Evidence:',                match: 'substring'},
    {anchor: '## AC Evidence',           match: 'line'},
    {anchor: '## Test Evidence',         match: 'line'},
    {anchor: '## Post-Merge Validation', match: 'line'}
]);

/**
 * Anchors deliberately absent from the diagnostic enumeration.
 *
 * The split exists to defeat anchor-stuffing: an agent reconstructing a body from the failure
 * message alone produces the visible four and omits these, so the gate still refuses. That defence
 * only holds because the message never names them — it does not make them optional.
 * Records, with the same match-kind declaration as the visible set.
 * @member {Array<{anchor: String, match: 'line'|'substring'}>} INVISIBLE_PR_BODY_ANCHORS
 */
export const INVISIBLE_PR_BODY_ANCHORS = Object.freeze([
    {anchor: 'Authored by ', match: 'substring'},
    {anchor: '## Deltas',    match: 'line'}
]);

/**
 * @summary The body's PROSE lines — everything a reader would call content.
 *
 * Removes fenced blocks (``` and ~~~, any info string, closed or unterminated) and indented code
 * blocks (four or more leading spaces). Both are places an anchor can *appear* without the section
 * existing, which is the same defect as a prose mention one level in: the first fix taught the gate
 * that a sentence naming `## Deltas` is not the section, and left it believing that a fenced or
 * indented `## Deltas` is.
 *
 * A four-space line is only code when it is not a list continuation, but this guard deliberately
 * takes the stricter reading: a required section heading nested four spaces deep inside a list is
 * not a section either, so treating it as code costs nothing real and closes the evasion.
 *
 * @param {String} body
 * @returns {String[]} Lines outside every fence and indented-code block, in order.
 */
export function markdownContentLines(body = '') {
    const lines = String(body).split('\n'),
          out   = [];

    let fence = null;

    for (const line of lines) {
        const opener = line.match(/^ {0,3}(`{3,}|~{3,})/);

        if (fence) {
            // A closing fence must use the same character and be at least as long as the opener.
            if (opener && opener[1][0] === fence[0] && opener[1].length >= fence.length) fence = null;
            continue
        }

        if (opener) { fence = opener[1]; continue }

        // Indented code. Tabs count as indentation too, and a blank line is neither.
        if (/^(?: {4,}|\t)/.test(line)) continue;

        out.push(line)
    }

    return out
}

/**
 * @summary Is this anchor present, under the match kind its declaration names?
 *
 * The previous implementation matched every anchor with `body.includes(anchor)` against the whole
 * body. Every anchor also appears in bodies that *discuss* the anchors, so a table cell describing
 * `## Test Evidence`, or a sentence explaining why a section was omitted, satisfied the gate while
 * the section itself was absent. Measured on the restoration PR: deleting the `## Deltas` heading
 * left three surviving prose occurrences and the check stayed green.
 *
 * **The kinds are per anchor and deliberately not uniform**, because the anchors are not one shape.
 * The four `##` anchors are headings and are line-anchored — a mention inside a sentence, a table row
 * (which opens with `|`), or a fenced snippet no longer counts. `Evidence:` and `Authored by ` are
 * not headings and stay substring, because tightening them would produce false negatives: a body
 * legitimately carrying `- **Evidence:** …` or a signature line would start failing for formatting.
 *
 * Every anchor therefore declares its kind and there is **no default** — an undeclared anchor throws
 * rather than silently picking one, since an unnamed default is how the original defect went
 * unnoticed.
 * @param {String} body
 * @param {Object} spec
 * @param {String} spec.anchor
 * @param {'line'|'substring'} spec.match
 * @returns {Boolean}
 * @throws {Error} When the anchor declares no match kind.
 */
export function hasAnchor(body, {anchor, match}) {
    const lines = markdownContentLines(body);

    if (match === 'line') {
        // At most Markdown's permitted heading indentation. Four spaces opens an indented code
        // block, which `markdownContentLines` has already removed — this bound is what stops a
        // three-space heading being rejected as formatting while keeping the code-block door shut.
        return lines.some(line => /^ {0,3}\S/.test(line) && line.trimStart().startsWith(anchor))
    }

    // Substring anchors are matched against CONTENT too, not the raw body. A fenced `Evidence:`
    // is documentation of the anchor, not the anchor; a real `- **Evidence:** …` content line
    // still matches.
    if (match === 'substring') return lines.join('\n').includes(anchor);

    // No default. An anchor whose match kind is absent is a declaration error, not a body error,
    // and silently picking one is how the original defect survived unnamed for months.
    throw new Error(`check-pr-body: anchor "${anchor}" declares no match kind`)
}

/**
 * Every expression GitHub turns into a close on merge, per its "Linking a pull request to an issue" docs: any
 * letter case, an optional colon, and a `#N`, `owner/repo#N` or issue-URL target — wherever it sits in content.
 * @member {RegExp} GITHUB_CLOSING_EXPRESSION
 */
export const GITHUB_CLOSING_EXPRESSION =
    /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:[\w.-]+\/[\w.-]+#\d+|#\d+|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+)/gi;

/**
 * @summary Returns why this body fails the close target: a pull request resolves exactly one ticket.
 *
 * Repository policy for EVERY pull request — any author, draft or ready (@tobiu, 2026-09-21 and
 * 2026-09-23: "a PR MUST ALWAYS resolve ONE ticket. zero exceptions."). A ticket whose ACs one PR
 * cannot deliver is re-scoped; the keyword is never downgraded to `Refs`.
 *
 * Two jobs, kept apart. The DECLARATION must be one standalone canonical `Resolves #N` line (a trailing
 * period, which GitHub reads the same, included) — the earlier raw-body search let
 * `This PR Resolves #N as a side effect.`, a fenced example and a table cell satisfy a
 * rule that forbids every one of them. And EXCLUSIVITY is judged over everything GitHub acts on: one canonical
 * line does not make `resolves #M`, `Resolves: #M`, `owner/repo#M`, `Resolved #M` or an inline `fixes #M`
 * inert, so any such expression outside that line is a second close target.
 * @param {String} [body=''] Pull-request body.
 * @returns {String[]} Violations, most specific first; empty when the close target is valid.
 */
export function findCloseTargetViolations(body = '') {
    const
        content        = markdownContentLines(body).map(line => line.trim()),
        isCanonical    = line => /^Resolves #\d+\.?$/.test(line),
        resolvesLines  = content.filter(isCanonical).length,
        forbiddenClose = content.map(line => line.match(/^(Closes|Fixes):?\s+#\d+/i)).find(Boolean),
        commaSeparated = content.some(line => /^Resolves #\d+\s*,/.test(line)),
        additional     = content.filter(line => !isCanonical(line)).flatMap(line => line.match(GITHUB_CLOSING_EXPRESSION) ?? []),
        violations     = [];

    // `Closes` means closed-without-delivery, an outcome that needs no pull request at all;
    // `Fixes` is ambiguous. One sanctioned keyword keeps the one-ticket model mechanical.
    if (forbiddenClose) {
        violations.push(`\`${forbiddenClose[1]} #N\` is forbidden — use \`Resolves #N\``)
    }

    // Named before the absence check: a comma list after `Resolves` and a second `Resolves` line are close targets
    // the author wrote deliberately, and "missing" would send them looking for the wrong bug.
    if (commaSeparated || resolvesLines > 1) {
        violations.push('a PR resolves exactly ONE ticket — one standalone `Resolves #N` line, no second one and no comma list')
    } else if (resolvesLines && additional.length) {
        violations.push(`a PR resolves exactly ONE ticket — \`${additional[0]}\` is a second closing reference GitHub acts on`)
    }

    if (!resolvesLines && !commaSeparated) {
        violations.push('`Resolves #N` on its own line (mandatory for every PR, draft included — `Refs`/`Related` alone is not sufficient, and a mention inside prose, a table cell or a fence is not a declaration)')
    }

    return violations
}

/**
 * @summary Removes CommonMark inline code spans from a single line without joining adjacent tokens.
 * @param {String} [line='']
 * @returns {String}
 */
function stripInlineCodeSpans(line = '') {
    let out = '',
        pos = 0;

    while (pos < line.length) {
        const tickStart = line.indexOf('`', pos);
        if (tickStart === -1) {
            out += line.slice(pos);
            break
        }

        out += line.slice(pos, tickStart);

        let runLen = 0;
        while (tickStart + runLen < line.length && line[tickStart + runLen] === '`') {
            runLen++
        }

        let searchPos = tickStart + runLen,
            closedAt  = -1;

        while (searchPos < line.length) {
            const candidate = line.indexOf('`', searchPos);
            if (candidate === -1) break;

            let candidateLen = 0;
            while (candidate + candidateLen < line.length && line[candidate + candidateLen] === '`') {
                candidateLen++
            }

            if (candidateLen === runLen) {
                closedAt = candidate + candidateLen;
                break
            }

            searchPos = candidate + candidateLen
        }

        if (closedAt !== -1) {
            out += ' ';
            pos = closedAt
        } else {
            out += line.slice(tickStart, tickStart + runLen);
            pos = tickStart + runLen
        }
    }

    return out
}

/**
 * @summary Reads the `src` attribute from an `<img ...>` attribute slice in linear time.
 * @param {String} [attrs='']
 * @returns {String|null}
 */
function extractImgSrc(attrs = '') {
    let i = 0;

    while (i < attrs.length) {
        while (i < attrs.length && (attrs[i] === ' ' || attrs[i] === '\t' || attrs[i] === '/')) i++;
        if (i >= attrs.length) break;

        const nameStart = i;
        while (i < attrs.length && attrs[i] !== ' ' && attrs[i] !== '\t' && attrs[i] !== '=' && attrs[i] !== '/') i++;
        const name = attrs.slice(nameStart, i).toLowerCase();

        while (i < attrs.length && (attrs[i] === ' ' || attrs[i] === '\t')) i++;
        if (attrs[i] !== '=') continue;
        i++;

        while (i < attrs.length && (attrs[i] === ' ' || attrs[i] === '\t')) i++;
        if (i >= attrs.length) break;

        let value = '';
        if (attrs[i] === '"' || attrs[i] === "'") {
            const quote = attrs[i++],
                  close = attrs.indexOf(quote, i);
            if (close === -1) {
                value = attrs.slice(i);
                i     = attrs.length
            } else {
                value = attrs.slice(i, close);
                i     = close + 1
            }
        } else {
            const valStart = i;
            while (i < attrs.length && attrs[i] !== ' ' && attrs[i] !== '\t' && attrs[i] !== '/') i++;
            value = attrs.slice(valStart, i)
        }

        if (name === 'src') return value.trim()
    }

    return null
}

/**
 * @summary Extracts Markdown `![alt](url)` and HTML `<img src="url">` URLs from one prose line in source order.
 * @param {String} [rawLine='']
 * @returns {String[]}
 */
function lineImageEmbedUrls(rawLine = '') {
    const
        line   = stripInlineCodeSpans(rawLine),
        lower  = line.toLowerCase(),
        embeds = [];

    let pos = 0;
    while (pos < line.length) {
        const mid = line.indexOf('](', pos);
        if (mid === -1) break;

        const bang = line.lastIndexOf('![', mid);
        if (bang < pos || line.indexOf(']', bang + 2) !== mid) {
            pos = mid + 2;
            continue
        }

        const closeParen = line.indexOf(')', mid + 2);
        if (closeParen === -1) break;

        const
            rawTarget = line.slice(mid + 2, closeParen).trim(),
            angleEnd  = rawTarget.indexOf('>'),
            url       = rawTarget.startsWith('<')
                ? rawTarget.slice(1, angleEnd === -1 ? rawTarget.length : angleEnd).trim()
                : rawTarget.split(/[ \t]/)[0];

        if (url) embeds.push({offset: bang, url});
        pos = closeParen + 1
    }

    pos = 0;
    while (pos < line.length) {
        const tagStart = lower.indexOf('<img', pos);
        if (tagStart === -1) break;

        const nextChar = line[tagStart + 4];
        if (nextChar !== ' ' && nextChar !== '\t') {
            pos = tagStart + 4;
            continue
        }

        const tagEnd = line.indexOf('>', tagStart + 4);
        if (tagEnd === -1) break;

        const src = extractImgSrc(line.slice(tagStart + 4, tagEnd));
        if (src) embeds.push({offset: tagStart, url: src});
        pos = tagEnd + 1
    }

    return embeds.sort((a, b) => a.offset - b.offset).map(entry => entry.url)
}

/**
 * @summary Converts a `raw.githubusercontent.com` URL to its session-authenticated `blob/...?raw=true` route.
 * @param {String} [url='']
 * @returns {String|null} Replacement URL when `url` is hosted on `raw.githubusercontent.com`, otherwise `null`.
 */
function rawGithubReplacement(url = '') {
    let parsed;
    try {
        parsed = new URL(url)
    } catch {
        return null
    }

    if (parsed.hostname.toLowerCase() !== 'raw.githubusercontent.com') return null;

    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length >= 6 && segments[2] === 'refs' && (segments[3] === 'heads' || segments[3] === 'tags')) {
        const [owner, repo, , , ref, ...rest] = segments;
        return `https://github.com/${owner}/${repo}/blob/${ref}/${rest.join('/')}?raw=true`
    }

    if (segments.length >= 4) {
        const [owner, repo, ref, ...rest] = segments;
        return `https://github.com/${owner}/${repo}/blob/${ref}/${rest.join('/')}?raw=true`
    }

    return 'https://github.com/<owner>/<repo>/blob/<ref>/<path>?raw=true'
}

/**
 * @summary Refuses `raw.githubusercontent.com` image embeds, which 404 for signed-in viewers on private repos.
 * @param {String} [body=''] Pull-request body.
 * @returns {String[]} Violations, one per offending image embed in source order.
 */
export function findImageEmbedViolations(body = '') {
    const violations = [];

    for (const line of markdownContentLines(body)) {
        for (const url of lineImageEmbedUrls(line)) {
            const replacement = rawGithubReplacement(url);
            if (replacement) {
                violations.push(`image embed \`${url}\` 404s on private repos — use \`${replacement}\``)
            }
        }
    }

    return violations
}

/**
 * The line a body that embeds a frame carries: what a reviewer could fault in each frame, and what became of it.
 * @member {String} FRAME_CRITIQUE_ANCHOR
 */
export const FRAME_CRITIQUE_ANCHOR = 'Frame critique:';

/**
 * @summary Refuses a body that embeds a frame without a `Frame critique:` line, the author's own look for defects.
 *
 * The line counts in content only, as the anchors do, and not inside an inline code span, where it is a mention.
 * @param {String} [body=''] Pull-request body.
 * @returns {String[]} The one violation, or none.
 */
export function findFrameCritiqueViolations(body = '') {
    const lines = markdownContentLines(body);

    if (!lines.some(line => lineImageEmbedUrls(line).length > 0)
        || lines.some(line => stripInlineCodeSpans(line).includes(FRAME_CRITIQUE_ANCHOR))) {
        return []
    }

    return [`${FRAME_CRITIQUE_ANCHOR} the body embeds a frame. Name what a reviewer could fault in each one (overlap, clipping, a cut-off outline, a truncated label, siblings that differ) and what became of it.`]
}

/**
 * The line a body carries when its diff starts more CI runner jobs: how many, and why they cannot join an existing job.
 * @member {String} CI_JOBS_ANCHOR
 */
export const CI_JOBS_ANCHOR = 'CI jobs:';

/**
 * A filled {@link CI_JOBS_ANCHOR} line: a number of jobs and a reason, not the template's `+N` or `<…>` placeholders.
 * @member {RegExp} CI_JOBS_LINE
 */
const CI_JOBS_LINE = new RegExp(`${CI_JOBS_ANCHOR}\\s*\\+\\d+\\s*[—–-]+\\s*[^\\s<]`);

/**
 * @summary Refuses a body whose diff starts more CI runner jobs without a `CI jobs:` line that says why.
 *
 * The org's CI has 20 concurrent runner jobs, so a new workflow, job, matrix entry or shard is paid for by every pull
 * request that waits for a runner. The line counts in content only, outside inline code spans.
 * @param {String} [body=''] Pull-request body.
 * @param {Object} [ciJobs] `compareRunnerJobs()`'s result for the diff; absent, the rule is not judged
 * @returns {String[]} The one violation, or none.
 */
export function findCiJobViolations(body = '', ciJobs) {
    if (!ciJobs || ciJobs.head <= ciJobs.base
        || markdownContentLines(body).some(line => CI_JOBS_LINE.test(stripInlineCodeSpans(line)))) {
        return []
    }

    const grown = ciJobs.grown.map(({key, from, to}) => `${key} ${from} → ${to}`).join(', ');

    return [`${CI_JOBS_ANCHOR} the diff starts ${ciJobs.head - ciJobs.base} more runner job(s), ${ciJobs.base} → ${ciJobs.head} (${grown}). CI has 20 concurrent runner jobs across the org: join an existing job, or say why not on a "${CI_JOBS_ANCHOR} +N — <reason>" line, with N a number and the reason filled in.`]
}

/**
 * Heading that opens the rendered-surface frame pair section.
 * @member {String} BEFORE_AND_AFTER_ANCHOR
 */
export const BEFORE_AND_AFTER_ANCHOR = '## Before and after';

/**
 * Heading that opens the context-free two-reader grading section for new or re-composed surfaces.
 * @member {String} COLD_LOOK_ANCHOR
 */
export const COLD_LOOK_ANCHOR = '## Cold look';

/**
 * Prefix for the zero-paint waiver line exempting a diff with identical rendered output from frames and a cold look.
 * @member {String} ZERO_PAINT_WITNESS_ANCHOR
 */
export const ZERO_PAINT_WITNESS_ANCHOR = 'Zero-paint witness:';

/**
 * Prefix for the non-compositional cold-look exemption line (`Cold look: n/a — <reason>`).
 * @member {String} COLD_LOOK_NA_ANCHOR
 */
export const COLD_LOOK_NA_ANCHOR = 'Cold look: n/a';

/**
 * @summary Strips an optional Markdown list bullet, optional `**` emphasis, and `prefix` from one line in linear time.
 * @param {String} line
 * @param {String} prefix
 * @returns {String|null} Text following `prefix`, or `null` when the line does not open with `prefix`.
 */
function afterDirectivePrefix(line, prefix) {
    let rest = line.trim();

    if (rest.startsWith('- ') || rest.startsWith('* ') || rest.startsWith('-\t') || rest.startsWith('*\t')) {
        rest = rest.slice(1).trimStart()
    }

    const bold = rest.startsWith('**');
    if (bold) rest = rest.slice(2);
    if (!rest.startsWith(prefix)) return null;

    rest = rest.slice(prefix.length);
    if (bold && rest.startsWith('**')) rest = rest.slice(2);

    return rest
}

/**
 * @summary Unwraps one matching CommonMark backtick pair around `text` in linear time.
 * @param {String} [text='']
 * @returns {String}
 */
function unwrapBackticks(text = '') {
    const trimmed = text.trim();
    if (!trimmed.startsWith('`')) return trimmed;

    let ticks = 0;
    while (ticks < trimmed.length && trimmed[ticks] === '`') ticks++;
    if (ticks === trimmed.length) return '';
    if (ticks * 2 > trimmed.length) return trimmed;

    const fence = trimmed.slice(0, ticks);
    if (!trimmed.endsWith(fence)) return trimmed;

    const inner = trimmed.slice(ticks, trimmed.length - ticks);
    return inner.includes(fence) ? trimmed : inner.trim()
}

/**
 * @summary Returns true when a prose line declares a real `Cold look: n/a — <reason>` exemption.
 * @param {String} [line='']
 * @returns {Boolean}
 */
function isColdLookNaLine(line = '') {
    const strippedRest = afterDirectivePrefix(stripInlineCodeSpans(line), COLD_LOOK_NA_ANCHOR);
    if (strippedRest === null) return false;

    const strippedDash = strippedRest.trimStart()[0];
    if (strippedDash !== '—' && strippedDash !== '–' && strippedDash !== '-') return false;

    const rawRest = afterDirectivePrefix(line, COLD_LOOK_NA_ANCHOR);
    if (rawRest === null) return false;

    const trimmed = rawRest.trimStart();
    let dashEnd = 0;
    while (dashEnd < trimmed.length && (trimmed[dashEnd] === '—' || trimmed[dashEnd] === '–' || trimmed[dashEnd] === '-')) {
        dashEnd++
    }
    if (dashEnd === 0) return false;

    const reason = unwrapBackticks(trimmed.slice(dashEnd));
    return Boolean(reason) && !reason.startsWith('<')
}

/**
 * @summary Parses and validates a JSON array of POSIX rendered-surface path globs.
 * @param {String} raw JSON-encoded array of non-empty trimmed path globs.
 * @returns {String[]}
 * @throws {Error} When `raw` is invalid JSON, not an array, or contains a non-string, empty, or untrimmed entry.
 */
export function parseRenderedPaths(raw) {
    if (typeof raw !== 'string') {
        throw new Error('rendered-paths must be a JSON string array of path globs')
    }

    let parsed;

    try {
        parsed = JSON.parse(raw)
    } catch (cause) {
        throw new Error(`invalid rendered-paths JSON — ${cause.message}`)
    }

    if (!Array.isArray(parsed)) {
        throw new Error(`rendered-paths must be a JSON array, got ${parsed === null ? 'null' : typeof parsed}`)
    }

    for (const [index, entry] of parsed.entries()) {
        if (typeof entry !== 'string' || !entry.trim() || entry !== entry.trim()) {
            throw new Error(`rendered-paths[${index}] must be a non-empty trimmed string`)
        }
    }

    return parsed
}

/**
 * @summary Reports whether any changed file matches one of the declared POSIX rendered-surface globs.
 * @param {String[]} [changedFiles=[]] Repository-relative changed file paths.
 * @param {String[]} [patterns=[]] POSIX glob patterns.
 * @returns {Boolean}
 */
export function matchesRenderedPaths(changedFiles = [], patterns = []) {
    if (!changedFiles?.length || !patterns?.length) return false;

    return changedFiles.some(file => {
        const normalized = String(file).replaceAll('\\', '/');

        return patterns.some(pattern => posix.matchesGlob(normalized, pattern))
    })
}

/**
 * @summary Extracts the text before a trailing `— 0 differences` witness marker in linear time.
 * @param {String} text
 * @returns {String|null} Trimmed text before the dash separator, or `null` when the suffix is absent.
 */
function textBeforeZeroDiffSuffix(text) {
    let body = text.trimEnd();
    if (body.endsWith('.')) body = body.slice(0, -1).trimEnd();
    if (!body.endsWith('0 differences')) return null;

    const idx = body.length - '0 differences'.length;
    if (idx === 0) return null;

    const beforeZero = body[idx - 1];
    if (beforeZero !== ' ' && beforeZero !== '\t' && beforeZero !== '—' && beforeZero !== '–' && beforeZero !== '-') {
        return null
    }

    body = body.slice(0, idx).trimEnd();

    let dashStart = body.length;
    while (dashStart > 0 && (body[dashStart - 1] === '—' || body[dashStart - 1] === '–' || body[dashStart - 1] === '-')) {
        dashStart--
    }
    if (dashStart === body.length) return null;

    const beforeDash = body.slice(0, dashStart);
    if (!beforeDash.endsWith(' ') && !beforeDash.endsWith('\t')) return null;

    return beforeDash.trim()
}

/**
 * @summary Returns true when a prose line declares a real `Zero-paint witness: <command> — 0 differences` waiver.
 * @param {String} [line='']
 * @returns {Boolean}
 */
function isZeroPaintWitnessLine(line = '') {
    const strippedRest = afterDirectivePrefix(stripInlineCodeSpans(line), ZERO_PAINT_WITNESS_ANCHOR);
    if (strippedRest === null || textBeforeZeroDiffSuffix(strippedRest) === null) return false;

    const rawRest = afterDirectivePrefix(line, ZERO_PAINT_WITNESS_ANCHOR);
    if (rawRest === null) return false;

    const rawCommand = textBeforeZeroDiffSuffix(rawRest);
    if (!rawCommand) return false;

    const command = unwrapBackticks(rawCommand);
    return Boolean(command) && !command.startsWith('<')
}

/**
 * @summary Projects raw Markdown to visible prose lines in a single linear pass, tracking code fences, indented
 * code blocks, and HTML comments together so a fence marker inside an HTML comment cannot swallow visible prose
 * that follows and a `<!--` inside a code fence cannot open a comment.
 *
 * Inline code spans are preserved intact so a literal `` `<!--` `` never opens a comment. Leading `<!--` lines
 * (up to 3 spaces indent) follow CommonMark §4.6 HTML block type 2, while inline trailing comments after visible
 * content (e.g. `![after](url) <!-- note -->`) retain the visible text outside the comment.
 * @param {String} [body='']
 * @returns {String[]}
 */
function visibleMarkdownLines(body = '') {
    const lines = String(body).split('\n'),
          out   = [];

    let fence       = null,
        inComment   = false,
        inHtmlBlock = false;

    for (const line of lines) {
        if (fence) {
            const opener = line.match(/^ {0,3}(`{3,}|~{3,})/);
            if (opener && opener[1][0] === fence[0] && opener[1].length >= fence.length) fence = null;
            continue
        }

        if (inComment && inHtmlBlock) {
            if (line.includes('-->')) {
                inComment   = false;
                inHtmlBlock = false
            }
            out.push('');
            continue
        }

        if (!inComment) {
            const opener = line.match(/^ {0,3}(`{3,}|~{3,})/);
            if (opener) { fence = opener[1]; continue }
            if (/^(?: {4,}|\t)/.test(line)) continue;

            if (/^ {0,3}<!--/.test(line)) {
                if (!line.includes('-->', line.indexOf('<!--') + 4)) {
                    inComment   = true;
                    inHtmlBlock = true
                }
                out.push('');
                continue
            }
        }

        let result = '',
            pos    = 0;

        while (pos < line.length) {
            if (inComment) {
                const closeIdx = line.indexOf('-->', pos);

                if (closeIdx === -1) {
                    pos = line.length
                } else {
                    inComment = false;
                    pos = closeIdx + 3
                }
                continue
            }

            if (line[pos] === '`') {
                let runLen = 0;
                while (pos + runLen < line.length && line[pos + runLen] === '`') runLen++;

                const opener  = line.slice(pos, pos + runLen),
                      afterOp = pos + runLen;
                let   scan    = afterOp,
                      closed  = -1;

                while (scan < line.length) {
                    const hit = line.indexOf(opener, scan);
                    if (hit === -1) break;

                    const beforeOk = hit === afterOp || line[hit - 1] !== '`',
                          afterOk  = hit + runLen >= line.length || line[hit + runLen] !== '`';

                    if (beforeOk && afterOk) {
                        closed = hit;
                        break
                    }
                    scan = hit + 1
                }

                if (closed === -1) {
                    result += opener;
                    pos = afterOp
                } else {
                    result += line.slice(pos, closed + runLen);
                    pos = closed + runLen
                }
                continue
            }

            if (line.startsWith('<!--', pos)) {
                inComment   = true;
                inHtmlBlock = false;
                pos += 4;
                continue
            }

            result += line[pos];
            pos++
        }

        out.push(result)
    }

    return out
}

/**
 * @summary Refuses a rendered-surface PR body missing a `## Before and after` frame pair or `## Cold look` (or their waivers).
 *
 * Evaluates all rendered-surface headings, embeds, and waivers on visible Markdown prose only (outside code
 * fences, indented code blocks, and HTML comments) so GitHub-hidden comments cannot satisfy visual proof.
 * @param {String} [body=''] Pull-request body.
 * @param {Object} [options={}]
 * @param {Boolean} [options.renderedSurface=true] Whether the diff touches a declared rendered surface.
 * @returns {String[]} Violations; empty when satisfied or when `renderedSurface` is false.
 */
export function findRenderedSurfaceViolations(body = '', {renderedSurface = true} = {}) {
    if (!renderedSurface) return [];

    const lines = visibleMarkdownLines(body);

    if (lines.some(isZeroPaintWitnessLine)) return [];

    let hasBeforeAndAfter = false,
        inBeforeAndAfter  = false,
        embedCount        = 0;

    for (const line of lines) {
        if (/^ {0,3}## Before and after(?:\s|$)/.test(line)) {
            hasBeforeAndAfter = true;
            inBeforeAndAfter  = true;
            continue
        }

        if (inBeforeAndAfter) {
            if (/^ {0,3}#{1,2}\s/.test(line)) {
                inBeforeAndAfter = false
            } else {
                embedCount += lineImageEmbedUrls(line).length
            }
        }
    }

    const violations = [];

    if (!hasBeforeAndAfter || embedCount < 2) {
        violations.push(`${BEFORE_AND_AFTER_ANCHOR} the diff touches a declared rendered surface — embed at least two image embeds (base and head) under \`${BEFORE_AND_AFTER_ANCHOR}\`, or waive with \`${ZERO_PAINT_WITNESS_ANCHOR} <command> — 0 differences\`.`)
    }

    const hasColdLook = lines.some(line => /^ {0,3}\S/.test(line) && line.trimStart().startsWith(COLD_LOOK_ANCHOR))
        || lines.some(isColdLookNaLine);

    if (!hasColdLook) {
        violations.push(`${COLD_LOOK_ANCHOR} the diff touches a declared rendered surface — add \`${COLD_LOOK_ANCHOR}\` with two context-free reader grades, or \`${COLD_LOOK_NA_ANCHOR} — <reason>\` for a non-compositional fix.`)
    }

    return violations
}

/**
 * The line every agent PR carries naming net LOC (tests included) and the replaced/removed layer, or `none — <why>`.
 * @member {String} DELETES_ANCHOR
 */
export const DELETES_ANCHOR = 'Deletes:';

/**
 * @summary Returns true when a visible prose line declares a filled `Deletes:` line (deletion summary or `none — <why>`).
 * @param {String} [line='']
 * @returns {Boolean}
 */
function isDeletesLine(line = '') {
    if (afterDirectivePrefix(stripInlineCodeSpans(line), DELETES_ANCHOR) === null) return false;

    const rawRest = afterDirectivePrefix(line, DELETES_ANCHOR);
    if (rawRest === null) return false;

    const value = unwrapBackticks(rawRest);
    if (!value || value.startsWith('<')) return false;

    const lower = value.toLowerCase();
    let noneLen = 0;

    if (lower.startsWith('none')) {
        noneLen = 4
    } else if (lower.startsWith('n/a')) {
        noneLen = 3
    }

    if (noneLen > 0) {
        const after = value.slice(noneLen);

        if (after.length === 0 || /^[\s—–\-:;,.()]/.test(after)) {
            let rest = after.trimStart(),
                sep  = 0;

            while (
                sep < rest.length
                && (rest[sep] === '—' || rest[sep] === '–' || rest[sep] === '-' || rest[sep] === ':' || rest[sep] === ';' || rest[sep] === ',')
            ) {
                sep++
            }

            if (sep === 0) {
                if (!rest.startsWith('(') || !rest.endsWith(')')) return false;
                const inner = unwrapBackticks(rest.slice(1, -1));
                return Boolean(inner) && !inner.startsWith('<')
            }

            const reason = unwrapBackticks(rest.slice(sep));
            return Boolean(reason) && !reason.startsWith('<')
        }
    }

    return true
}

/**
 * @summary Refuses an agent PR body missing a filled `Deletes:` line outside code blocks and HTML comments.
 * @param {String} [body=''] Pull-request body.
 * @returns {String[]} The one violation, or none.
 */
export function findDeletesViolations(body = '') {
    if (visibleMarkdownLines(body).some(isDeletesLine)) return [];

    return [`${DELETES_ANCHOR} name net LOC (tests included) and the replaced/removed layer, or write "${DELETES_ANCHOR} none — <why>" with the reason filled in.`]
}

/**
 * @summary Returns every reason this body must be refused, in the order a reader should fix them.
 *
 * Pure and transport-free: the same body yields the same findings whether it came from a webhook, a
 * local file, or a test fixture.
 * @param {Object} options
 * @param {String} options.body Pull-request body.
 * @param {Object} [options.ciJobs] `compareRunnerJobs()`'s result for the diff, when a base was given
 * @param {Boolean} [options.renderedSurface=false] Whether the diff touches a declared rendered surface
 * @returns {{visible: String[], invisible: String[]}} `invisible` is never surfaced in prose.
 */
export function findBodyViolations({body = '', ciJobs, renderedSurface = false} = {}) {
    const
        visible   = VISIBLE_PR_BODY_ANCHORS.filter(spec => !hasAnchor(body, spec)).map(spec => spec.anchor),
        invisible = INVISIBLE_PR_BODY_ANCHORS.filter(spec => !hasAnchor(body, spec)).map(spec => spec.anchor);

    visible.push(
        ...findCloseTargetViolations(body),
        ...findDeletesViolations(body),
        ...findImageEmbedViolations(body),
        ...findFrameCritiqueViolations(body),
        ...findCiJobViolations(body, ciJobs),
        ...findRenderedSurfaceViolations(body, {renderedSurface})
    );

    return {invisible, visible}
}

/**
 * @summary The runner jobs the checked-out tree starts against the commit it forked from, for `--base`.
 *
 * The fork point, not the base's tip: a job the base cut after the branch forked is not the branch's to justify. Both
 * sides read from the repository root, whatever the working directory.
 * @param {String} base A commit-ish the repository holds
 * @returns {Object} `compareRunnerJobs()`'s result
 * @throws {Error} When the base shares no history here, or a side cannot be read: an unread side would judge nothing and pass
 */
function ciJobsAgainst(base) {
    const git  = (...args) => execFileSync('git', args, {encoding: 'utf8'}).trim(),
          root = git('rev-parse', '--show-toplevel');

    return compareRunnerJobs(readWorkflows({root, ref: git('merge-base', base, 'HEAD')}), readWorkflows({root}))
}

/**
 * @summary Repository-relative file paths changed against the fork point of `base`, for `--base`.
 * @param {String} base A commit-ish the repository holds.
 * @returns {String[]}
 * @throws {Error} When git cannot resolve the repository root, merge-base, or diff.
 */
function changedFilesAgainst(base) {
    const git       = (...args) => execFileSync('git', args, {encoding: 'utf8'}).trim(),
          root      = git('rev-parse', '--show-toplevel'),
          mergeBase = git('merge-base', base, 'HEAD');

    return execFileSync('git', ['-C', root, 'diff', '--name-only', '--no-renames', '-z', mergeBase], {encoding: 'utf8'})
        .split('\0')
        .filter(Boolean)
}

/**
 * @summary CLI entry. Reads a body from a file or stdin and reports findings.
 * @param {String[]} [argv]
 * @param {Object} [options={}]
 * @param {Function} [options.out=console.log]
 * @param {Function} [options.error=console.error]
 * @param {String} [options.stdin] Body text, when not read from `--body-file`.
 * @returns {Number} Exit code.
 */
export function run(argv = process.argv.slice(2), {out = console.log, error = console.error, stdin = ''} = {}) {
    const parsed = parseArgs({
        args            : argv,
        allowPositionals: false,
        strict          : true,
        options         : {
            base               : {type: 'string'},
            'body-file'        : {type: 'string'},
            'close-target-only': {type: 'boolean', default: false},
            'rendered-paths'   : {type: 'string'},
            help               : {type: 'boolean', short: 'h', default: false}
        }
    });

    if (parsed.values.help) {
        out([
            'Usage: neo-agent-skills-pr-body [options]',
            '',
            'Options:',
            '  --base <ref>             Git base ref for CI-jobs and --rendered-paths diff checks',
            '  --body-file <path>       Read the pull-request body from a file instead of stdin',
            '  --close-target-only      Check only the single `Resolves #N` close target',
            '  --rendered-paths <json>  JSON array of POSIX path globs requiring rendered-surface proof',
            '  -h, --help               Show this help message'
        ].join('\n'));
        return 0
    }

    let renderedPaths = [];

    if (parsed.values['rendered-paths'] !== undefined) {
        try {
            renderedPaths = parseRenderedPaths(parsed.values['rendered-paths'])
        } catch (cause) {
            error(`check-pr-body: ${cause.message}`);
            return 1
        }
    }

    let body = stdin;

    if (parsed.values['body-file']) {
        try {
            body = readFileSync(parsed.values['body-file'], 'utf8')
        } catch (cause) {
            error(`check-pr-body: cannot read ${parsed.values['body-file']} — ${cause.message}`);
            return 1
        }
    }

    // The close target is policy for every PR; the anchors are the agent protocol. A human PR is judged
    // on the first alone, so its failure never names a template nobody asked it to follow.
    if (parsed.values['close-target-only']) {
        const violations = findCloseTargetViolations(body);

        if (!violations.length) {
            out('✅ PR body resolves exactly one ticket.');
            return 0
        }

        error('❌ PR body has no valid close target.');
        error(`   ${violations[0]}`);
        return 1
    }

    let ciJobs,
        renderedSurface = false;

    if (parsed.values.base) {
        try {
            ciJobs = ciJobsAgainst(parsed.values.base)
        } catch (cause) {
            error(`check-pr-body: cannot compare CI jobs against ${parsed.values.base} — ${cause.message.split('\n')[0]}`);
            return 1
        }

        if (renderedPaths.length > 0) {
            try {
                renderedSurface = matchesRenderedPaths(changedFilesAgainst(parsed.values.base), renderedPaths)
            } catch (cause) {
                error(`check-pr-body: cannot list changed files against ${parsed.values.base} — ${cause.message.split('\n')[0]}`);
                return 1
            }
        }
    }

    const {invisible, visible} = findBodyViolations({body, ciJobs, renderedSurface});

    if (!visible.length && !invisible.length) {
        out('✅ PR body carries every required anchor.');
        return 0
    }

    error('❌ Agent PR body is missing required template anchors.');

    // At most ONE diagnostic anchor in prose, and never an invisible one. A failure message that
    // enumerates the full set is a template an agent can satisfy without writing the sections.
    visible[0] && error(`   First missing: ${visible[0]}`);

    error('   `##` section anchors must open a LINE — naming one in prose does not satisfy it.');
    error('   See .agents/skills/pull-request/references/pull-request-workflow.md §9.');

    return 1
}

// Entrypoint guard, canonicalized on BOTH sides: realpathing only `argv[1]` still disagrees under
// `--preserve-symlinks-main`, where node keeps the link path in `import.meta.url`. The module would
// load, `run()` would never execute, and the process would exit 0 — a guard that stops guarding.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
    const args = process.argv.slice(2);

    // `--body-file` supplies the body (and `--help` prints usage), so stdin is never read: an agent harness hands
    // its processes a stdin that is neither a TTY nor a closed pipe, and waiting for that stdin to end hangs
    // until the caller's timeout.
    if (args.some(arg => arg === '--body-file' || arg.startsWith('--body-file=') || arg === '--help' || arg === '-h')) {
        process.exit(run(args))
    } else {
        const chunks = [];

        process.stdin.on('data', chunk => chunks.push(chunk))
            .on('end', () => process.exit(run(args, {stdin: chunks.join('')})))
    }
}
