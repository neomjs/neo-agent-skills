#!/usr/bin/env node
/**
 * @summary Judges whether the newest active pull-request approval still covers the current PR head.
 *
 * GitHub keeps an earlier `APPROVED` review green when subsequent pushes invalidate it. This guard compares
 * the newest active formal approval's `commit_id` against the current PR head and distinguishes three cases:
 *
 * - **Exact head match (`APPROVED_CURRENT`):** same-head metadata or PR-body edits never invalidate an approval.
 * - **Mechanical base update (`APPROVED_MECHANICAL_BASE_UPDATE` / `APPROVED_MECHANICAL_MERGE`):** for team
 *   authors, a clean rebase or merge verified by both `git range-diff` (context/hunk shifts or declared
 *   generated paths only, plus identical non-generated binary blobs) and `git log --merges --remerge-diff`
 *   (no added lines and at most removed conflict markers). For outside authors, only a team-authored clean
 *   2-parent base merge appended directly on top of the approved commit qualifies.
 * - **Stale approval (`STALE_APPROVAL_*`):** any content push (including docs-only commits), any outside-author
 *   push or rebase, any smuggled merge-commit edit, or an unreachable/unverifiable delta fails closed as stale.
 *
 * Pure git + JSON decision module with zero external dependencies and zero network calls. Callers supply live
 * reviews (and commits for outside authors) via files so untrusted PR text never enters a shell.
 */

import {execFileSync}                   from 'node:child_process';
import {readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {posix, resolve}                 from 'node:path';
import process                          from 'node:process';
import {fileURLToPath, pathToFileURL}   from 'node:url';
import {parseArgs}                      from 'node:util';

/**
 * GitHub `author_association` values that prove repository-team membership.
 * @member {Set<String>} TEAM_ASSOCIATIONS
 */
export const TEAM_ASSOCIATIONS = Object.freeze(new Set(['OWNER', 'MEMBER', 'COLLABORATOR']));

/**
 * Formal GitHub review states that establish or supersede a reviewer's latest disposition.
 * `COMMENTED` and `PENDING` reviews never supersede a prior formal disposition.
 * @member {Set<String>} FORMAL_REVIEW_STATES
 */
export const FORMAL_REVIEW_STATES = Object.freeze(new Set(['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED']));

/**
 * Actionable withdrawal guidance printed in stale-approval summaries.
 * @member {String} WITHDRAWAL_REMINDER
 */
export const WITHDRAWAL_REMINDER =
    'Re-review the new head, submit CHANGES_REQUESTED, or open a PR comment line with [MERGE_HOLD] / [RE_REVIEW_HOLD]';

const
    FULL_SHA_RE          = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i,
    STATUS_MAX_LENGTH    = 140,
    RANGE_SUMMARY_RE     = /^(?:\d+|-):\s+[0-9a-f-]+\s+([=!<>])\s+(?:\d+|-):\s+[0-9a-f-]+(?:\s|$)/i,
    SECTION_HEADER_RE    = /^ ?## (.+) ##$/,
    CONFLICT_MARKER_RE   = /^-(?:<{7}(?: |$)|\|{7}(?: |$)|={7}$|>{7}(?: |$))/,
    REMERGE_FILE_OP_RE   = /^(?:new file mode |deleted file mode |old mode |new mode |rename from |rename to |copy from |copy to |Binary files |GIT binary patch$|--- \/dev\/null$|\+\+\+ \/dev\/null$)/,
    REMERGE_COMMIT_RE    = /^commit[: ][0-9a-f]{7,64}\b/i;

/**
 * @summary Validates and lowercases a full Git commit SHA (SHA-1 or SHA-256).
 * @param {String} value
 * @param {String} label
 * @returns {String}
 * @throws {TypeError} When `value` is not a full hexadecimal object name.
 */
function assertFullSha(value, label) {
    if (typeof value !== 'string' || !FULL_SHA_RE.test(value.trim())) {
        throw new TypeError(`${label} must be a full 40- or 64-character hexadecimal commit SHA`)
    }

    return value.trim().toLowerCase()
}

/**
 * @summary Returns a 7-character short SHA for status messages.
 * @param {String|null} sha
 * @returns {String}
 */
function shortSha(sha) {
    return typeof sha === 'string' && sha.length >= 7 ? sha.slice(0, 7) : (sha || 'unknown')
}

/**
 * @summary Sanitizes a GitHub login for single-line status text.
 * @param {String|null} login
 * @returns {String}
 */
function safeLogin(login) {
    return String(login || 'reviewer').replace(/[\r\n\t]+/g, ' ').trim() || 'reviewer'
}

/**
 * @summary Parses and validates a JSON string array of POSIX generated-path globs.
 * @param {String|String[]} raw
 * @returns {String[]}
 * @throws {TypeError}
 */
function parseGeneratedPaths(raw) {
    if (Array.isArray(raw)) {
        for (const [index, entry] of raw.entries()) {
            if (typeof entry !== 'string' || !entry.trim() || entry !== entry.trim()) {
                throw new TypeError(`generatedPaths[${index}] must be a non-empty trimmed string`)
            }
        }
        return raw
    }

    if (typeof raw !== 'string') {
        throw new TypeError('generated-paths must be a JSON string array of path globs')
    }

    let parsed;

    try {
        parsed = JSON.parse(raw)
    } catch (cause) {
        throw new TypeError(`invalid generated-paths JSON: ${cause.message}`)
    }

    if (!Array.isArray(parsed)) {
        throw new TypeError(`generated-paths must be a JSON array, got ${parsed === null ? 'null' : typeof parsed}`)
    }

    return parseGeneratedPaths(parsed)
}

/**
 * @summary Reports whether a repository-relative path matches any declared generated-path glob.
 * @param {String|null} filePath
 * @param {String[]} [patterns=[]]
 * @returns {Boolean}
 */
function isGeneratedPath(filePath, patterns = []) {
    if (!filePath || !patterns?.length) return false;

    const normalized = String(filePath).replaceAll('\\', '/').replace(/^\.\//, '');

    return patterns.some(pattern => posix.matchesGlob(normalized, pattern))
}

/**
 * @summary Builds a team-lookup helper from a dynamically loaded roster module.
 * @param {Object|null} roster Module exporting `registryAgentLogins()` and/or `rosterEmailForLogin(login)`.
 * @returns {{logins: Set<String>, isAgentLogin: Function, isTeamLogin: Function}|null}
 */
function teamFromRoster(roster) {
    if (!roster || typeof roster !== 'object') return null;

    const logins = new Set();

    if (typeof roster.registryAgentLogins === 'function') {
        for (const login of roster.registryAgentLogins()) {
            if (typeof login === 'string' && login.trim()) logins.add(login.trim().toLowerCase())
        }
    }

    const isTeamLogin = login => {
        const normalized = typeof login === 'string' ? login.trim().toLowerCase() : '';

        if (!normalized) return false;
        if (logins.has(normalized)) return true;

        return typeof roster.rosterEmailForLogin === 'function' && Boolean(roster.rosterEmailForLogin(login))
    };

    return {isAgentLogin: isTeamLogin, isTeamLogin, logins}
}

/**
 * @summary Reports whether an actor belongs to the repository team via GitHub association, team roster, or known team logins.
 * Missing association and roster membership fails closed to outside (`false`).
 * @param {Object} [actor={}]
 * @param {String} [actor.authorAssociation=''] GitHub `author_association` value.
 * @param {String} [actor.login=''] Authenticated GitHub login.
 * @param {Object|Set<String>|null} [actor.team=null] Team object from roster loader or Set of lowercase logins.
 * @param {Set<String>|String[]|null} [actor.teamLogins=null] Additional verified team logins.
 * @returns {Boolean}
 */
export function isTeamActor({authorAssociation = '', login = '', team = null, teamLogins = null} = {}) {
    const assoc = typeof authorAssociation === 'string' ? authorAssociation.trim().toUpperCase() : '';

    if (TEAM_ASSOCIATIONS.has(assoc)) return true;

    const normalizedLogin = typeof login === 'string' ? login.trim().toLowerCase() : '';

    if (!normalizedLogin) return false;

    if (team instanceof Set && team.has(normalizedLogin)) return true;
    if (team?.logins instanceof Set && team.logins.has(normalizedLogin)) return true;
    if (typeof team?.isTeamLogin === 'function' && team.isTeamLogin(normalizedLogin)) return true;
    if (typeof team?.isAgentLogin === 'function' && team.isAgentLogin(normalizedLogin)) return true;
    if (teamLogins instanceof Set && teamLogins.has(normalizedLogin)) return true;
    if (Array.isArray(teamLogins) && teamLogins.some(entry => String(entry).trim().toLowerCase() === normalizedLogin)) {
        return true
    }

    return false
}

/**
 * @summary Parses a review timestamp into a finite epoch millisecond key for deterministic sorting.
 * @param {String|Number|null|undefined} value
 * @returns {Number}
 */
function parseSubmittedAt(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value !== 'string' || !value.trim()) return 0;

    const ms = Date.parse(value);

    return Number.isFinite(ms) ? ms : 0
}

/**
 * @summary Compares two review entries by `(submittedAtMs, id, index)` ascending.
 * @param {Object} a
 * @param {Object} b
 * @returns {Number}
 */
function compareReviews(a, b) {
    if (a.submittedAtMs !== b.submittedAtMs) return a.submittedAtMs - b.submittedAtMs;

    const aNum = Number(a.id),
          bNum = Number(b.id);

    if (Number.isFinite(aNum) && Number.isFinite(bNum) && aNum !== bNum) return aNum - bNum;

    const aStr = String(a.id ?? ''),
          bStr = String(b.id ?? '');

    if (aStr !== bStr) return aStr < bStr ? -1 : 1;

    return a.order - b.order
}

/**
 * @summary Groups formal pull-request reviews by reviewer sorted by `(submitted_at, id)` and returns active approvals.
 * `COMMENTED` and `PENDING` reviews never supersede an earlier formal review. If the input carries `truncated: true`,
 * returns `{truncated: true}` so callers fail closed.
 * @param {Object[]|{reviews: Object[], truncated?: Boolean}} reviewsInput
 * @returns {{truncated: Boolean, activeApprovals: Object[], newestApproval: Object|null, teamReviewerLogins: Set<String>}}
 * @throws {TypeError} When `reviewsInput` or an element has an invalid shape.
 */
export function resolveActiveApprovals(reviewsInput) {
    let list, truncated = false;

    if (Array.isArray(reviewsInput)) {
        list = reviewsInput
    } else if (reviewsInput && typeof reviewsInput === 'object' && Array.isArray(reviewsInput.reviews)) {
        list      = reviewsInput.reviews;
        truncated = reviewsInput.truncated === true
    } else {
        throw new TypeError('reviews must be an array or an object with a reviews array')
    }

    const teamReviewerLogins = new Set();

    if (truncated) {
        return {activeApprovals: [], newestApproval: null, teamReviewerLogins, truncated: true}
    }

    const formal = [];

    for (const [order, review] of list.entries()) {
        if (!review || typeof review !== 'object' || Array.isArray(review)) {
            throw new TypeError(`reviews[${order}] must be an object`)
        }

        const reviewer = String(review.user?.login ?? review.reviewer ?? review.author?.login ?? 'ghost').trim() || 'ghost',
              assoc    = String(review.author_association ?? review.authorAssociation ?? '').trim().toUpperCase(),
              state    = String(review.state ?? '').trim().toUpperCase();

        if (TEAM_ASSOCIATIONS.has(assoc) && reviewer !== 'ghost') {
            teamReviewerLogins.add(reviewer.toLowerCase())
        }

        if (!FORMAL_REVIEW_STATES.has(state)) continue;

        const rawCommit = review.commit_id ?? review.commitId ?? null,
              commitId  = typeof rawCommit === 'string' && FULL_SHA_RE.test(rawCommit.trim())
                  ? rawCommit.trim().toLowerCase()
                  : null;

        formal.push({
            authorAssociation: assoc,
            commitId,
            id               : review.id ?? order,
            order,
            reviewer,
            reviewerKey      : reviewer.toLowerCase(),
            state,
            submittedAt      : review.submitted_at ?? review.submittedAt ?? '',
            submittedAtMs    : parseSubmittedAt(review.submitted_at ?? review.submittedAt)
        })
    }

    formal.sort(compareReviews);

    const latestByReviewer = new Map();

    for (const entry of formal) {
        latestByReviewer.set(entry.reviewerKey, entry)
    }

    const activeApprovals = [...latestByReviewer.values()]
        .filter(entry => entry.state === 'APPROVED')
        .sort((a, b) => compareReviews(b, a))
        .map(({authorAssociation, commitId, id, reviewer, state, submittedAt}) => ({
            authorAssociation, commitId, id, reviewer, state, submittedAt
        }));

    return {
        activeApprovals,
        newestApproval: activeApprovals[0] ?? null,
        teamReviewerLogins,
        truncated     : false
    }
}

/**
 * @summary Extracts a normalized repository path from a `git range-diff` section header (`## <path> ... ##`).
 * @param {String} label Inner label between `## ` and ` ##`.
 * @returns {{kind: 'metadata'|'commit-message'|'file', path: String|null, isRenameOrAttr: Boolean}}
 */
function parseRangeDiffSection(label) {
    const trimmed = label.trim();

    if (trimmed === 'Metadata')       return {isRenameOrAttr: false, kind: 'metadata',       path: null};
    if (trimmed === 'Commit message') return {isRenameOrAttr: false, kind: 'commit-message', path: null};

    const renameOrAttr = / => | \((?:new|deleted|mode change [^)]+)\)$/.test(trimmed),
          cleanPath    = trimmed.replace(/ \((?:new|deleted|mode change [^)]+)\)$/, '').trim();

    return {
        isRenameOrAttr: renameOrAttr,
        kind          : 'file',
        path          : trimmed.includes(' => ') ? null : cleanPath
    }
}

/**
 * @summary Parses an outer `@@ <context>` header from `git range-diff`.
 * @param {String} rest Text following `@@`.
 * @returns {{kind: 'metadata'|'commit-message'|'file', path: String|null}}
 */
function parseOuterHunkContext(rest) {
    const trimmed = rest.trim();

    if (!trimmed || trimmed === 'Metadata' || trimmed.startsWith('Metadata:')) {
        return {kind: 'metadata', path: null}
    }

    if (trimmed === 'Commit message' || trimmed.startsWith('Commit message:')) {
        return {kind: 'commit-message', path: null}
    }

    const colonIndex = trimmed.indexOf(':'),
          rawPath    = (colonIndex === -1 ? trimmed : trimmed.slice(0, colonIndex)).trim(),
          cleanPath  = rawPath.replace(/ \((?:new|deleted|mode change [^)]+)\)$/, '').trim();

    return {kind: 'file', path: cleanPath || null}
}

/**
 * @summary Classifies `git range-diff --no-color --no-ext-diff` output as mechanical or content-changed.
 *
 * - Any `<` (dropped) or `>` (added) commit fails closed as content-changed.
 * - `=` commits are clean.
 * - `!` commits are clean ONLY when every outer `+`/`-` line is either:
 *   1. strictly within a declared `--generated-paths` file,
 *   2. a shifted inner `@@` hunk header inside a file section, or
 *   3. an inner context line (`'    + '` / `'    - '` inside an active file hunk — never `'++'`, `'+-'`, `'-+'`,
 *      `'--'`, binary diffs, file-header/rename/mode diffs, or commit-message/metadata diffs).
 *
 * @param {String} diffText Raw output of `git range-diff --no-color --no-ext-diff`.
 * @param {Object} [options={}]
 * @param {String[]} [options.generatedPaths=[]] POSIX globs for generated files permitted to change during rebase.
 * @returns {{clean: Boolean, reason: String|null, commits: {equal: Number, modified: Number, added: Number, dropped: Number}, changedFiles: String[]}}
 */
export function classifyRangeDiff(diffText, {generatedPaths = []} = {}) {
    const
        commits      = {added: 0, dropped: 0, equal: 0, modified: 0},
        changedFiles = new Set(),
        lines        = String(diffText ?? '').replace(/\r\n/g, '\n').split('\n');

    let reason          = null,
        inModified      = false,
        section         = null,
        currentFile     = null,
        inHunk          = false,
        prevInnerEmpty  = true;

    const markDirty = (why, fileLabel) => {
        reason ??= why;
        fileLabel && changedFiles.add(fileLabel)
    };

    for (const line of lines) {
        if (line === '') continue;

        if (!line.startsWith(' ')) {
            const summary = RANGE_SUMMARY_RE.exec(line);

            if (!summary) {
                markDirty('unparsed-range-diff-line', '(range-diff)');
                continue
            }

            const marker = summary[1];

            inModified     = false;
            section        = null;
            currentFile    = null;
            inHunk         = false;
            prevInnerEmpty = true;

            if (marker === '=') {
                commits.equal++
            } else if (marker === '!') {
                commits.modified++;
                inModified = true
            } else if (marker === '>') {
                commits.added++;
                markDirty('commit-added', '(commits)')
            } else if (marker === '<') {
                commits.dropped++;
                markDirty('commit-dropped', '(commits)')
            }

            continue
        }

        if (!inModified) {
            markDirty('unexpected-diff-body', '(range-diff)');
            continue
        }

        // Standard git range-diff indents diff bodies by 4 spaces, followed by one outer diff prefix (' ', '+', '-', '@').
        // Synthetic fixtures may also use 3 spaces before an outer '+'/'-'/'@' marker.
        let outerOp, inner;

        if (line.startsWith('    @@')) {
            outerOp = '@';
            inner   = line.slice(6)
        } else if (line.startsWith('   @@')) {
            outerOp = '@';
            inner   = line.slice(5)
        } else if (line.startsWith('    ')) {
            outerOp = line[4] ?? ' ';
            inner   = line.slice(5)
        } else if (line.startsWith('   ') && (line[3] === '+' || line[3] === '-')) {
            outerOp = line[3];
            inner   = line.slice(4)
        } else {
            markDirty('unparsed-range-diff-line', currentFile || '(range-diff)');
            continue
        }

        if (outerOp === '@') {
            const ctx = parseOuterHunkContext(inner);

            section        = ctx.kind;
            currentFile    = ctx.path;
            inHunk         = ctx.kind === 'file';
            prevInnerEmpty = true;
            continue
        }

        if (outerOp === ' ') {
            const hdr = (prevInnerEmpty || !inHunk) && SECTION_HEADER_RE.exec(inner);

            if (hdr) {
                const parsed = parseRangeDiffSection(hdr[1]);

                section        = parsed.kind;
                currentFile    = parsed.path;
                inHunk         = false;
                prevInnerEmpty = false;
                continue
            }

            if (section === 'file' && (inner === '@@' || inner.startsWith('@@ '))) {
                inHunk = true
            }

            prevInnerEmpty = inner.trim() === '';
            continue
        }

        if (outerOp !== '+' && outerOp !== '-') {
            markDirty('unparsed-range-diff-line', currentFile || '(range-diff)');
            continue
        }

        // Outer '+' or '-' line inside a modified commit.
        const hdr = (prevInnerEmpty || !inHunk) && SECTION_HEADER_RE.exec(inner);

        if (hdr) {
            const parsed = parseRangeDiffSection(hdr[1]);

            section        = parsed.kind;
            currentFile    = parsed.path;
            inHunk         = false;
            prevInnerEmpty = false;

            if (parsed.kind !== 'file') {
                markDirty('commit-message-or-metadata-changed', `(${parsed.kind})`)
            } else if (!parsed.path || !isGeneratedPath(parsed.path, generatedPaths)) {
                markDirty('file-header-changed', parsed.path || hdr[1])
            }

            continue
        }

        if (section === 'metadata' || section === 'commit-message' || section !== 'file' || !currentFile) {
            markDirty('commit-message-or-metadata-changed', `(${section || 'metadata'})`);
            prevInnerEmpty = inner.trim() === '';
            continue
        }

        if (isGeneratedPath(currentFile, generatedPaths)) {
            if (inner === '@@' || inner.startsWith('@@ ')) inHunk = true;
            prevInnerEmpty = inner.trim() === '';
            continue
        }

        // Non-generated file: allow ONLY shifted inner `@@` hunk headers or inner context lines inside an active hunk.
        if (inner === '@@' || inner.startsWith('@@ ')) {
            inHunk         = true;
            prevInnerEmpty = false;
            continue
        }

        if (inHunk && inner.startsWith(' ')) {
            prevInnerEmpty = false;
            continue
        }

        const why = !inHunk ? 'binary-or-header-changed' : 'patch-content-changed';

        markDirty(why, currentFile);
        prevInnerEmpty = inner.trim() === ''
    }

    return {
        changedFiles: [...changedFiles],
        clean       : reason === null,
        commits,
        reason
    }
}

/**
 * @summary Parses the `b/<path>` filename from a `diff --git a/... b/...` header.
 * @param {String} line
 * @returns {String|null}
 */
function parseDiffGitPath(line) {
    const match = /^diff --git (?:"a\/(.+?)"|a\/(.+?)) (?:"b\/(.+?)"|b\/(.+?))$/.exec(line);

    return match ? (match[3] ?? match[4] ?? null) : null
}

/**
 * @summary Classifies `git log --merges --remerge-diff --no-color --no-ext-diff` output.
 * Clean ONLY when zero diff hunks appear or every hunk line is unchanged context / strictly removed conflict
 * markers (`<<<<<<<`, `|||||||`, `=======`, `>>>>>>>`) with zero `+` lines and no merge file operations
 * (or strictly within declared `--generated-paths`).
 * @param {String} diffText Raw output of `git log --merges --remerge-diff --no-color --no-ext-diff`.
 * @param {Object} [options={}]
 * @param {String[]} [options.generatedPaths=[]] Optional POSIX globs for generated files.
 * @returns {{clean: Boolean, reason: String|null, editedFiles: String[]}}
 */
export function classifyRemergeDiff(diffText, {generatedPaths = []} = {}) {
    const
        editedFiles = new Set(),
        lines       = String(diffText ?? '').replace(/\r\n/g, '\n').split('\n');

    let reason      = null,
        inDiff      = false,
        inHunk      = false,
        currentFile = null;

    const markDirty = (why, file) => {
        reason ??= why;
        editedFiles.add(file || '(merge)')
    };

    for (const line of lines) {
        if (REMERGE_COMMIT_RE.test(line)) {
            inDiff      = false;
            inHunk      = false;
            currentFile = null;
            continue
        }

        if (line.startsWith('diff --git ')) {
            inDiff      = true;
            inHunk      = false;
            currentFile = parseDiffGitPath(line);
            continue
        }

        if (!inDiff || line === '') continue;

        if (line.startsWith('@@ ')) {
            inHunk = true;
            continue
        }

        if (isGeneratedPath(currentFile, generatedPaths)) continue;

        if (!inHunk) {
            if (REMERGE_FILE_OP_RE.test(line)) {
                markDirty('merge-file-op', currentFile)
            }
            continue
        }

        if (line.startsWith(' ') || line === '\\ No newline at end of file') continue;

        if (line.startsWith('+')) {
            markDirty('merge-edit-addition', currentFile);
            continue
        }

        if (line.startsWith('-')) {
            if (!CONFLICT_MARKER_RE.test(line)) {
                markDirty('merge-edit-deletion', currentFile)
            }
            continue
        }

        markDirty('merge-edit-unknown', currentFile)
    }

    return {
        clean      : reason === null,
        editedFiles: [...editedFiles],
        reason
    }
}

/**
 * @summary Formats a single-line status description capped at 140 characters.
 * Always includes both short SHAs and the approver when stale, truncating only an overlong login if needed.
 * @param {Object} verdict
 * @param {String} verdict.code
 * @param {String} verdict.headSha
 * @param {String|null} [verdict.approvedSha=null]
 * @param {String|null} [verdict.approver=null]
 * @returns {String}
 */
export function formatStatusDescription({approvedSha = null, approver = null, code, headSha}) {
    const
        head     = shortSha(headSha),
        approved = approvedSha ? shortSha(approvedSha) : 'unknown',
        rawUser  = safeLogin(approver),
        render   = user => {
            switch (code) {
                case 'NO_ACTIVE_APPROVAL':
                    return `No active approval on ${head}`;
                case 'APPROVED_CURRENT':
                    return `Approval by @${user} matches current head ${head}`;
                case 'APPROVED_MECHANICAL_BASE_UPDATE':
                    return `Approval by @${user} on ${approved} holds across mechanical base update to ${head}`;
                case 'APPROVED_MECHANICAL_MERGE':
                    return `Approval by @${user} on ${approved} holds across mechanical base merge to ${head}`;
                case 'STALE_APPROVAL_OUTSIDE_PUSH':
                    return `Stale approval: @${user} approved ${approved}, outside push moved head to ${head}`;
                case 'STALE_APPROVAL_CONTENT_CHANGED':
                    return `Stale approval: @${user} approved ${approved}, head moved to ${head} with content changes`;
                case 'STALE_APPROVAL_MERGE_EDIT':
                    return `Stale approval: @${user} approved ${approved}, head ${head} contains merge-commit edits`;
                case 'STALE_APPROVAL_UNVERIFIABLE_DELTA':
                    return `Stale approval: @${user} approved ${approved}, delta to ${head} unverifiable`;
                case 'REVIEWS_TRUNCATED':
                    return `Approval freshness unverified on ${head}: reviews list truncated`;
                default:
                    return `Approval freshness ${code} on ${head}`
            }
        };

    const full = render(rawUser);

    if (full.length <= STATUS_MAX_LENGTH) return full;

    const overflow = full.length - STATUS_MAX_LENGTH,
          trimmed  = rawUser.length > overflow + 1 ? `${rawUser.slice(0, rawUser.length - overflow - 1)}…` : '…';

    return render(trimmed).slice(0, STATUS_MAX_LENGTH)
}

/**
 * @summary Executes one read-only Git command against `cwd` (working tree or bare repository).
 * @param {String[]} args
 * @param {String} cwd
 * @returns {{ok: Boolean, stdout: String, stderr: String}}
 */
function runGit(args, cwd) {
    try {
        const stdout = execFileSync('git', args, {cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']});

        return {ok: true, stderr: '', stdout}
    } catch (error) {
        return {
            ok    : false,
            stderr: String(error.stderr ?? error.message ?? '').trim(),
            stdout: String(error.stdout ?? '')
        }
    }
}

/**
 * @summary Verifies that `sha` exists as a commit object in `cwd`.
 * @param {String} sha
 * @param {String} cwd
 * @returns {Boolean}
 */
function commitExists(sha, cwd) {
    return runGit(['cat-file', '-e', `${sha}^{commit}`], cwd).ok
}

/**
 * @summary Reports whether `ancestor` is an ancestor of `descendant` in `cwd`.
 * @param {String} ancestor
 * @param {String} descendant
 * @param {String} cwd
 * @returns {Boolean}
 */
function isAncestor(ancestor, descendant, cwd) {
    return runGit(['merge-base', '--is-ancestor', ancestor, descendant], cwd).ok
}

/**
 * @summary Collects non-generated binary file blob OIDs and modes changed between `base` and `tip`.
 * Closes `git range-diff`'s blind spot where edits to an already-modified binary file still render as `=`.
 * @param {String} base
 * @param {String} tip
 * @param {String[]} generatedPaths
 * @param {String} cwd
 * @returns {Map<String, String>|null} Map of path -> `mode:oid:status`, or null on Git failure.
 */
function binaryBlobSnapshot(base, tip, generatedPaths, cwd) {
    const numstat = runGit(['diff', '--numstat', '--no-renames', base, tip], cwd);

    if (!numstat.ok) return null;

    const binaryPaths = new Set();

    for (const line of numstat.stdout.split('\n')) {
        if (!line.startsWith('-\t-\t')) continue;

        const filePath = line.slice(4);

        if (filePath && !isGeneratedPath(filePath, generatedPaths)) {
            binaryPaths.add(filePath)
        }
    }

    const snapshot = new Map();

    if (!binaryPaths.size) return snapshot;

    const raw = runGit(['diff', '--raw', '--no-abbrev', '--no-renames', base, tip], cwd);

    if (!raw.ok) return null;

    for (const line of raw.stdout.split('\n')) {
        const match = /^:([0-7]+) ([0-7]+) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])\t(.+)$/.exec(line);

        if (!match) continue;

        const [, , newMode, , newOid, status, filePath] = match;

        if (binaryPaths.has(filePath)) {
            snapshot.set(filePath, `${status}:${newMode}:${newOid}`)
        }
    }

    return snapshot
}

/**
 * @summary Compares two binary blob maps for exact equality.
 * @param {Map<String, String>} a
 * @param {Map<String, String>} b
 * @returns {Boolean}
 */
function binarySnapshotsEqual(a, b) {
    if (a.size !== b.size) return false;

    for (const [key, value] of a) {
        if (b.get(key) !== value) return false
    }

    return true
}

/**
 * @summary Normalizes `--commits-file` payload into a SHA-keyed lookup map and truncation flag.
 * @param {Object[]|{commits: Object[], truncated?: Boolean}|null} commitsInput
 * @returns {{truncated: Boolean, bySha: Map<String, Object>}}
 * @throws {TypeError}
 */
function indexCommits(commitsInput) {
    if (commitsInput === null || commitsInput === undefined) {
        return {bySha: new Map(), truncated: false}
    }

    let list, truncated = false;

    if (Array.isArray(commitsInput)) {
        list = commitsInput
    } else if (commitsInput && typeof commitsInput === 'object' && Array.isArray(commitsInput.commits)) {
        list      = commitsInput.commits;
        truncated = commitsInput.truncated === true
    } else {
        throw new TypeError('commits must be an array or an object with a commits array')
    }

    const bySha = new Map();

    for (const [index, entry] of list.entries()) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            throw new TypeError(`commits[${index}] must be an object`)
        }

        const sha = typeof entry.sha === 'string' && FULL_SHA_RE.test(entry.sha.trim())
            ? entry.sha.trim().toLowerCase()
            : null;

        if (!sha) continue;

        bySha.set(sha, {
            authorAssociation: entry.author_association ?? entry.authorAssociation ?? '',
            authorLogin      : entry.authorLogin ?? entry.author?.login ?? '',
            committerLogin   : entry.committerLogin ?? entry.committer?.login ?? '',
            sha
        })
    }

    return {bySha, truncated}
}

/**
 * @summary Verifies whether every commit in `approvedSha..headSha` is a clean team-authored 2-parent base merge.
 * @param {Object} params
 * @returns {{status: 'mechanical'|'outside-push'|'merge-edit', detail: String}}
 */
function verifyOutsideMechanicalMerge({approvedSha, baseSha, commitsIndex, cwd, headSha, team, teamLogins}) {
    if (commitsIndex.truncated || commitsIndex.bySha.size === 0) {
        return {
            detail: 'Outside-author push after approval lacks verifiable commit metadata for mechanical merge proof.',
            status: 'outside-push'
        }
    }

    if (!commitExists(approvedSha, cwd) || !commitExists(headSha, cwd) || !commitExists(baseSha, cwd)) {
        return {
            detail: 'Outside-author push moved head off an approved commit unavailable as an ancestor.',
            status: 'outside-push'
        }
    }

    if (!isAncestor(approvedSha, headSha, cwd)) {
        return {
            detail: 'Outside-author push rewrote or diverged from the approved commit.',
            status: 'outside-push'
        }
    }

    const chainResult = runGit(['rev-list', '--first-parent', '--parents', `${approvedSha}..${headSha}`], cwd);

    if (!chainResult.ok) {
        return {detail: 'Could not traverse first-parent lineage from approved commit to head.', status: 'outside-push'}
    }

    const chain = chainResult.stdout.split('\n').filter(Boolean).map(line => {
        const [sha, ...parents] = line.trim().split(/\s+/);

        return {parents, sha}
    });

    if (!chain.length || chain[0].sha !== headSha) {
        return {detail: 'Head commit is not reachable along the approved first-parent chain.', status: 'outside-push'}
    }

    for (let i = 0; i < chain.length; i++) {
        const {parents, sha}   = chain[i],
              expectedFirst    = i + 1 < chain.length ? chain[i + 1].sha : approvedSha;

        if (parents.length !== 2 || parents[0] !== expectedFirst) {
            return {
                detail: `Commit ${shortSha(sha)} between approval and head is not a 2-parent merge directly onto the approved chain.`,
                status: 'outside-push'
            }
        }

        if (!isAncestor(parents[1], baseSha, cwd)) {
            return {
                detail: `Merge commit ${shortSha(sha)} merged non-base parent ${shortSha(parents[1])}.`,
                status: 'outside-push'
            }
        }

        const meta = commitsIndex.bySha.get(sha);

        if (!meta) {
            return {
                detail: `Commit ${shortSha(sha)} is missing from commit metadata and cannot be proven team-authored.`,
                status: 'outside-push'
            }
        }

        const authorIsTeam = isTeamActor({
            authorAssociation: meta.authorAssociation,
            login            : meta.authorLogin,
            team,
            teamLogins
        });

        if (!authorIsTeam) {
            return {
                detail: `Merge commit ${shortSha(sha)} was authored by non-team actor '${meta.authorLogin || 'unknown'}'.`,
                status: 'outside-push'
            }
        }

        const committer = String(meta.committerLogin || '').trim().toLowerCase();

        if (committer && committer !== 'web-flow' && !isTeamActor({login: committer, team, teamLogins})) {
            return {
                detail: `Merge commit ${shortSha(sha)} was committed by non-team actor '${meta.committerLogin}'.`,
                status: 'outside-push'
            }
        }
    }

    // Ensure zero non-merge commits exist in headSha outside approvedSha and baseSha.
    const extraCommits = runGit(['rev-list', '--no-merges', headSha, '--not', approvedSha, baseSha], cwd);

    if (!extraCommits.ok || extraCommits.stdout.trim() !== '') {
        return {
            detail: 'Non-merge commits were introduced between the approved commit and head.',
            status: 'outside-push'
        }
    }

    const mergeBase = runGit(['merge-base', baseSha, headSha], cwd);

    if (!mergeBase.ok || !FULL_SHA_RE.test(mergeBase.stdout.trim())) {
        return {detail: 'Could not compute merge-base for remerge verification.', status: 'outside-push'}
    }

    const newBase = mergeBase.stdout.trim().toLowerCase(),
          remerge = runGit(['log', '--merges', '--remerge-diff', '--no-color', '--no-ext-diff', '--format=commit:%H', `${newBase}..${headSha}`], cwd);

    if (!remerge.ok) {
        return {detail: 'Could not inspect merge commits via remerge-diff.', status: 'outside-push'}
    }

    const remergeVerdict = classifyRemergeDiff(remerge.stdout);

    if (!remergeVerdict.clean) {
        return {
            detail: `Merge commit on head ${shortSha(headSha)} carries non-mechanical edits (${remergeVerdict.editedFiles.join(', ')}).`,
            status: 'merge-edit'
        }
    }

    return {
        detail: `Every commit in ${shortSha(approvedSha)}..${shortSha(headSha)} is a clean team-authored base merge.`,
        status: 'mechanical'
    }
}

/**
 * @summary Builds a structured verdict object with consistent fields and bounded `statusDescription`.
 * @param {Object} fields
 * @returns {Object}
 */
function buildVerdict({activeApprovals, approvedSha, approver, authorIsTeam, baseSha, code, conclusion, detail, headSha, outcome}) {
    return {
        activeApprovals,
        approvedSha,
        approver,
        authorIsTeam,
        baseSha,
        code,
        conclusion,
        detail,
        headSha,
        outcome,
        statusDescription: formatStatusDescription({approvedSha, approver, code, headSha})
    }
}

/**
 * @summary Judges approval freshness for a pull request given live reviews, SHAs, author metadata, and local Git history.
 * @param {Object} options
 * @param {String} options.headSha Current pull-request head SHA.
 * @param {String} options.baseSha Pull-request base SHA.
 * @param {Object[]|{reviews: Object[], truncated?: Boolean}} options.reviews Live pull-request reviews.
 * @param {String} [options.authorLogin=''] Authenticated PR author login.
 * @param {String} [options.authorAssociation=''] GitHub PR `author_association` (missing fails closed to outside).
 * @param {Object|Set<String>|null} [options.team=null] Optional team roster helper or lowercase login Set.
 * @param {Object[]|{commits: Object[], truncated?: Boolean}|null} [options.commits=null] PR commit metadata for outside-author merge proofs.
 * @param {String[]} [options.generatedPaths=[]] POSIX globs for generated files exempt from team rebase invalidation.
 * @param {String} [options.cwd=process.cwd()] Git working directory or bare repository path.
 * @returns {Object} Structured verdict `{outcome, conclusion, code, statusDescription, detail, headSha, baseSha, approvedSha, approver, activeApprovals, authorIsTeam}`.
 */
export function judgeApprovalFreshness({
    authorAssociation = '',
    authorLogin       = '',
    baseSha,
    commits           = null,
    cwd               = process.cwd(),
    generatedPaths    = [],
    headSha,
    reviews,
    team              = null
}) {
    const
        head          = assertFullSha(headSha, 'head'),
        base          = assertFullSha(baseSha, 'base'),
        patterns      = parseGeneratedPaths(generatedPaths),
        resolved      = resolveActiveApprovals(reviews),
        commitsIndex  = indexCommits(commits),
        authorIsTeam  = isTeamActor({authorAssociation, login: authorLogin, team});

    if (resolved.truncated) {
        return buildVerdict({
            activeApprovals: [],
            approvedSha    : null,
            approver       : null,
            authorIsTeam,
            baseSha        : base,
            code           : 'REVIEWS_TRUNCATED',
            conclusion     : 'neutral',
            detail         : 'Pull-request review history was truncated; failing closed.',
            headSha        : head,
            outcome        : 'error'
        })
    }

    if (!resolved.newestApproval) {
        return buildVerdict({
            activeApprovals: [],
            approvedSha    : null,
            approver       : null,
            authorIsTeam,
            baseSha        : base,
            code           : 'NO_ACTIVE_APPROVAL',
            conclusion     : 'success',
            detail         : 'No active approval exists on this pull request.',
            headSha        : head,
            outcome        : 'pass'
        })
    }

    const
        {commitId: approvedSha, reviewer: approver} = resolved.newestApproval,
        common = {
            activeApprovals: resolved.activeApprovals,
            approvedSha,
            approver,
            authorIsTeam,
            baseSha: base,
            headSha: head
        };

    if (approvedSha === head) {
        return buildVerdict({
            ...common,
            code      : 'APPROVED_CURRENT',
            conclusion: 'success',
            detail    : `Approval by @${safeLogin(approver)} matches current head ${shortSha(head)}.`,
            outcome   : 'pass'
        })
    }

    if (!approvedSha) {
        return buildVerdict({
            ...common,
            code      : 'STALE_APPROVAL_UNVERIFIABLE_DELTA',
            conclusion: 'neutral',
            detail    : `Newest approval by @${safeLogin(approver)} carries no valid commit SHA.`,
            outcome   : 'stale'
        })
    }

    if (!authorIsTeam) {
        const outsideCheck = verifyOutsideMechanicalMerge({
            approvedSha,
            baseSha   : base,
            commitsIndex,
            cwd,
            headSha   : head,
            team,
            teamLogins: resolved.teamReviewerLogins
        });

        if (outsideCheck.status === 'mechanical') {
            return buildVerdict({
                ...common,
                code      : 'APPROVED_MECHANICAL_MERGE',
                conclusion: 'success',
                detail    : outsideCheck.detail,
                outcome   : 'pass'
            })
        }

        const code = outsideCheck.status === 'merge-edit'
            ? 'STALE_APPROVAL_MERGE_EDIT'
            : 'STALE_APPROVAL_OUTSIDE_PUSH';

        return buildVerdict({
            ...common,
            code,
            conclusion: 'neutral',
            detail    : outsideCheck.detail,
            outcome   : 'stale'
        })
    }

    // Team / Maintainer author: verify both range-diff and remerge-diff against the live base.
    if (!commitExists(approvedSha, cwd) || !commitExists(head, cwd) || !commitExists(base, cwd)) {
        return buildVerdict({
            ...common,
            code      : 'STALE_APPROVAL_UNVERIFIABLE_DELTA',
            conclusion: 'neutral',
            detail    : `Cannot verify delta from ${shortSha(approvedSha)} to ${shortSha(head)}: one or more commits are unreachable in local git history.`,
            outcome   : 'stale'
        })
    }

    const
        oldBaseRes = runGit(['merge-base', base, approvedSha], cwd),
        newBaseRes = runGit(['merge-base', base, head], cwd);

    if (!oldBaseRes.ok || !newBaseRes.ok ||
        !FULL_SHA_RE.test(oldBaseRes.stdout.trim()) ||
        !FULL_SHA_RE.test(newBaseRes.stdout.trim())) {
        return buildVerdict({
            ...common,
            code      : 'STALE_APPROVAL_UNVERIFIABLE_DELTA',
            conclusion: 'neutral',
            detail    : `Could not compute merge-base for ${shortSha(approvedSha)} or ${shortSha(head)} against ${shortSha(base)}.`,
            outcome   : 'stale'
        })
    }

    const
        oldBase      = oldBaseRes.stdout.trim().toLowerCase(),
        newBase      = newBaseRes.stdout.trim().toLowerCase(),
        rangeDiffRes = runGit(['range-diff', '--no-color', '--no-ext-diff', `${oldBase}..${approvedSha}`, `${newBase}..${head}`], cwd);

    if (!rangeDiffRes.ok) {
        return buildVerdict({
            ...common,
            code      : 'STALE_APPROVAL_UNVERIFIABLE_DELTA',
            conclusion: 'neutral',
            detail    : `git range-diff failed between ${shortSha(approvedSha)} and ${shortSha(head)}.`,
            outcome   : 'stale'
        })
    }

    const rangeVerdict = classifyRangeDiff(rangeDiffRes.stdout, {generatedPaths: patterns});

    if (!rangeVerdict.clean) {
        return buildVerdict({
            ...common,
            code      : 'STALE_APPROVAL_CONTENT_CHANGED',
            conclusion: 'neutral',
            detail    : `Head moved from ${shortSha(approvedSha)} to ${shortSha(head)} with content changes (${rangeVerdict.reason}: ${rangeVerdict.changedFiles.join(', ') || 'diff changed'}).`,
            outcome   : 'stale'
        })
    }

    const
        oldBin = binaryBlobSnapshot(oldBase, approvedSha, patterns, cwd),
        newBin = binaryBlobSnapshot(newBase, head, patterns, cwd);

    if (!oldBin || !newBin) {
        return buildVerdict({
            ...common,
            code      : 'STALE_APPROVAL_UNVERIFIABLE_DELTA',
            conclusion: 'neutral',
            detail    : `Could not inspect binary diff between ${shortSha(approvedSha)} and ${shortSha(head)}.`,
            outcome   : 'stale'
        })
    }

    if (!binarySnapshotsEqual(oldBin, newBin)) {
        return buildVerdict({
            ...common,
            code      : 'STALE_APPROVAL_CONTENT_CHANGED',
            conclusion: 'neutral',
            detail    : `Head moved from ${shortSha(approvedSha)} to ${shortSha(head)} with binary file changes.`,
            outcome   : 'stale'
        })
    }

    const remergeRes = runGit(['log', '--merges', '--remerge-diff', '--no-color', '--no-ext-diff', '--format=commit:%H', `${newBase}..${head}`], cwd);

    if (!remergeRes.ok) {
        return buildVerdict({
            ...common,
            code      : 'STALE_APPROVAL_UNVERIFIABLE_DELTA',
            conclusion: 'neutral',
            detail    : `git log --merges --remerge-diff failed for ${shortSha(newBase)}..${shortSha(head)}.`,
            outcome   : 'stale'
        })
    }

    const remergeVerdict = classifyRemergeDiff(remergeRes.stdout, {generatedPaths: patterns});

    if (!remergeVerdict.clean) {
        return buildVerdict({
            ...common,
            code      : 'STALE_APPROVAL_MERGE_EDIT',
            conclusion: 'neutral',
            detail    : `Merge commit between ${shortSha(newBase)} and ${shortSha(head)} contains non-mechanical edits (${remergeVerdict.editedFiles.join(', ')}).`,
            outcome   : 'stale'
        })
    }

    return buildVerdict({
        ...common,
        code      : 'APPROVED_MECHANICAL_BASE_UPDATE',
        conclusion: 'success',
        detail    : `Approval by @${safeLogin(approver)} on ${shortSha(approvedSha)} holds across mechanical base update to ${shortSha(head)}.`,
        outcome   : 'pass'
    })
}

/**
 * @summary Renders a bounded Markdown summary for GitHub Step Summaries and Check Run outputs.
 * Stale verdicts always carry the withdrawal reminder naming `[MERGE_HOLD]` / `[RE_REVIEW_HOLD]`.
 * @param {Object} verdict
 * @returns {String}
 */
function formatSummaryMarkdown(verdict) {
    const lines = [
        '### Approval freshness',
        '',
        `- **Verdict:** \`${verdict.code}\` (${verdict.outcome})`,
        `- **Summary:** ${verdict.statusDescription}`,
        `- **Head SHA:** \`${verdict.headSha}\``,
        `- **Base SHA:** \`${verdict.baseSha}\``
    ];

    if (verdict.approver) {
        lines.push(`- **Newest active approver:** \`@${safeLogin(verdict.approver)}\``)
    }

    if (verdict.approvedSha) {
        lines.push(`- **Approved SHA:** \`${verdict.approvedSha}\``)
    }

    lines.push(`- **Detail:** ${verdict.detail}`);

    if (verdict.outcome === 'stale') {
        lines.push('', `> **Next step:** ${WITHDRAWAL_REMINDER}.`)
    }

    lines.push('');

    return lines.join('\n')
}

/**
 * @summary Prints bounded CLI usage information.
 * @param {Function} write
 */
function printHelp(write) {
    write([
        'Usage: neo-agent-skills-approval-freshness --head <sha> --base <sha> --reviews-file <path> [options]',
        '',
        'Options:',
        '  --head <sha>                 Current pull-request head SHA (required).',
        '  --base <sha>                 Pull-request base SHA (required).',
        '  --reviews-file <path>        JSON file of live PR reviews or {reviews, truncated} (required).',
        '  --author-login <login>       Authenticated PR author login.',
        '  --author-association <assoc> GitHub author_association (missing fails closed to outside).',
        '  --roster <module>            Path to team roster ESM module.',
        '  --commits-file <path>        JSON file of PR commits for outside-author mechanical merge proof.',
        '  --generated-paths <json>     JSON array of POSIX path globs exempt from team rebase drift.',
        '  --cwd <dir>                  Git checkout or bare repository directory (default: cwd).',
        '  --json                       Print machine-readable JSON verdict to stdout.',
        '  --advisory                   Exit 0 on stale approval instead of 1 (invalid input still exits 2).',
        '  --summary-file <path>        Write Markdown summary to this path.',
        '  -h, --help                   Show this help.'
    ].join('\n'))
}

/**
 * @summary CLI entrypoint for checking pull-request approval freshness.
 * @param {String[]} [argv=process.argv.slice(2)]
 * @param {{cwd?: String, out?: Function, error?: Function}} [io={}]
 * @returns {Promise<Number>} 0 fresh/mechanical/no-approval (or stale with --advisory), 1 stale in strict mode, 2 invalid input or truncated reviews.
 */
export async function run(argv = process.argv.slice(2), {cwd = process.cwd(), error = console.error, out = console.log} = {}) {
    let values;

    try {
        ({values} = parseArgs({
            allowPositionals: false,
            args            : argv,
            options         : {
                advisory            : {default: false, type: 'boolean'},
                'author-association': {default: '', type: 'string'},
                'author-login'      : {default: '', type: 'string'},
                base                : {type: 'string'},
                'commits-file'      : {type: 'string'},
                cwd                 : {type: 'string'},
                'generated-paths'   : {default: '[]', type: 'string'},
                head                : {type: 'string'},
                help                : {default: false, short: 'h', type: 'boolean'},
                json                : {default: false, type: 'boolean'},
                'reviews-file'      : {type: 'string'},
                roster              : {type: 'string'},
                'summary-file'      : {type: 'string'}
            },
            strict: true
        }))
    } catch (cause) {
        error(`check-approval-freshness: ${cause.message}`);
        return 2
    }

    if (values.help) {
        printHelp(out);
        return 0
    }

    const emitError = message => {
        error(`check-approval-freshness: ${message}`);
        if (values.json) {
            out(JSON.stringify({
                code             : 'INPUT_INVALID',
                conclusion       : 'neutral',
                detail           : message,
                outcome          : 'error',
                statusDescription: `Approval freshness input invalid: ${message}`.slice(0, STATUS_MAX_LENGTH)
            }))
        }
        return 2
    };

    if (!values.head)            return emitError('--head <sha> is required');
    if (!values.base)            return emitError('--base <sha> is required');
    if (!values['reviews-file']) return emitError('--reviews-file <path> is required');

    let reviews, commits = null, generatedPaths, team = null;

    try {
        assertFullSha(values.head, '--head');
        assertFullSha(values.base, '--base');
        generatedPaths = parseGeneratedPaths(values['generated-paths']);
        reviews        = JSON.parse(readFileSync(values['reviews-file'], 'utf8'));

        if (values['commits-file']) {
            commits = JSON.parse(readFileSync(values['commits-file'], 'utf8'))
        }
    } catch (cause) {
        return emitError(cause.message)
    }

    if (values.roster) {
        try {
            team = teamFromRoster(await import(pathToFileURL(resolve(values.roster)).href))
        } catch (cause) {
            return emitError(`cannot read team roster at ${values.roster}: ${cause.message}`)
        }
    }

    let verdict;

    try {
        verdict = judgeApprovalFreshness({
            authorAssociation: values['author-association'],
            authorLogin      : values['author-login'],
            baseSha          : values.base,
            commits,
            cwd              : values.cwd ? resolve(values.cwd) : cwd,
            generatedPaths,
            headSha          : values.head,
            reviews,
            team
        })
    } catch (cause) {
        return emitError(cause.message)
    }

    if (values['summary-file']) {
        writeFileSync(values['summary-file'], formatSummaryMarkdown(verdict), 'utf8')
    }

    if (values.json) {
        out(JSON.stringify(verdict))
    } else if (verdict.outcome === 'pass') {
        out(`✅ ${verdict.code}: ${verdict.statusDescription}`)
    } else if (verdict.outcome === 'stale') {
        error(`⚠️ ${verdict.code}: ${verdict.statusDescription}`);
        error(`   ${WITHDRAWAL_REMINDER}.`)
    } else {
        error(`❌ ${verdict.code}: ${verdict.statusDescription}`)
    }

    if (verdict.outcome === 'error') return 2;
    if (verdict.outcome === 'stale') return values.advisory ? 0 : 1;

    return 0
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
    process.exitCode = await run()
}
