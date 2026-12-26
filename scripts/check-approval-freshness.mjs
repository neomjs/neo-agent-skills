#!/usr/bin/env node
/**
 * @summary Judges whether any active eligible pull-request approval still covers the current PR head.
 *
 * GitHub keeps an earlier `APPROVED` review green after subsequent pushes invalidate it. This guard resolves
 * formal reviews (`APPROVED`, `CHANGES_REQUESTED`, `DISMISSED`; `COMMENTED` and `PENDING` never supersede) per
 * reviewer, admits only repository-team reviewers (`OWNER`, `MEMBER`, `COLLABORATOR`), and checks whether any
 * active eligible approval covers the current PR head:
 *
 * - **Exact head match (`APPROVED_CURRENT`):** any active eligible approval matches `--head` directly.
 * - **Mechanical base update (`APPROVED_MECHANICAL_BASE_UPDATE`):** `merge-base(base, approved)` is an
 *   ancestor of, or equal to, `merge-base(base, head)` (`git merge-base --is-ancestor`), and
 *   `git merge-tree --write-tree` of `merge-base(base, head)` and the approved commit produces a tree whose
 *   `git diff --name-only` against `--head` is empty (covering rebase, base merge, squash, binary files,
 *   and merge-commit edits regardless of who pushed). Declared `--generated-paths` exemptions apply to team
 *   authors only.
 * - **Stale approval (`STALE_APPROVAL_*`):** no active eligible approval matches `--head` or merges cleanly
 *   to it; any unreviewed code/docs/binary edit, moved line, merge conflict, outsider lockfile edit, or
 *   unreachable commit fails closed as stale.
 *
 * Pure git + JSON decision module with zero external dependencies and zero network calls.
 */

import {execFileSync}                              from 'node:child_process';
import {readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {posix, resolve}                            from 'node:path';
import process                                     from 'node:process';
import {fileURLToPath, pathToFileURL}              from 'node:url';
import {parseArgs}                                 from 'node:util';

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
    FULL_SHA_RE       = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i,
    STATUS_MAX_LENGTH = 140;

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
 * @summary Compares two review entries by `(submittedAtMs, id, order)` ascending.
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
 * @summary Resolves active eligible (`OWNER`, `MEMBER`, `COLLABORATOR`) pull-request approvals sorted newest-first.
 * `COMMENTED` and `PENDING` reviews never supersede a prior formal review; `CHANGES_REQUESTED` and `DISMISSED`
 * revoke that reviewer's earlier approval. If the input carries `truncated: true`, returns `{truncated: true}`
 * so callers fail closed.
 * @param {Object[]|{reviews: Object[], truncated?: Boolean}} reviewsInput
 * @returns {{truncated: Boolean, activeApprovals: Object[], newestApproval: Object|null}}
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

    if (truncated) {
        return {activeApprovals: [], newestApproval: null, truncated: true}
    }

    const formal = [];

    for (const [order, review] of list.entries()) {
        if (!review || typeof review !== 'object' || Array.isArray(review)) {
            throw new TypeError(`reviews[${order}] must be an object`)
        }

        const state = String(review.state ?? '').trim().toUpperCase();

        if (!FORMAL_REVIEW_STATES.has(state)) continue;

        const reviewer  = String(review.user?.login ?? review.reviewer ?? review.author?.login ?? 'ghost').trim() || 'ghost',
              assoc     = String(review.author_association ?? review.authorAssociation ?? '').trim().toUpperCase(),
              rawCommit = review.commit_id ?? review.commitId ?? null,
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
        .filter(entry => entry.state === 'APPROVED' && TEAM_ASSOCIATIONS.has(entry.authorAssociation))
        .sort((a, b) => compareReviews(b, a))
        .map(({authorAssociation, commitId, id, reviewer, state, submittedAt}) => ({
            authorAssociation, commitId, id, reviewer, state, submittedAt
        }));

    return {
        activeApprovals,
        newestApproval: activeApprovals[0] ?? null,
        truncated     : false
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
                case 'STALE_APPROVAL_CONTENT_CHANGED':
                    return `Stale approval: @${user} approved ${approved}, head moved to ${head} with content changes`;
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
 * @summary Executes one Git plumbing command against `cwd` (working tree or bare repository).
 * @param {String[]} args
 * @param {String} cwd
 * @returns {{ok: Boolean, status: Number|null, stdout: String, stderr: String}}
 */
function runGit(args, cwd) {
    try {
        const stdout = execFileSync('git', args, {cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']});

        return {ok: true, status: 0, stderr: '', stdout}
    } catch (error) {
        return {
            ok    : false,
            status: typeof error.status === 'number' ? error.status : null,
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
 * @summary Checks that `headSha` has a unique fork point on `baseSha` at or after `approvedSha`'s unique fork point
 * on `baseSha`, then verifies `headSha` matches Git's 3-way merge of `baseHead` and `approvedSha`.
 * Moving the fork point backward (or diverging across base history) fails closed as `content-changed`; multiple
 * merge-bases (ambiguous fork points) or an undecidable merge-base/ancestry error fails closed as `unverifiable`.
 * Zero differing files means mechanical equivalence (rebase, base merge, squash, binary equality, and clean merges).
 * Any differing or conflicted file must match `allowedGeneratedPaths` (empty for outsiders).
 * @param {Object} params
 * @param {String} params.approvedSha
 * @param {String} params.baseHead Merge-base of PR base and PR head.
 * @param {String} params.baseSha Pull-request base commit SHA (live base branch tip).
 * @param {String} params.cwd Git checkout or bare repository path.
 * @param {String[]} params.allowedGeneratedPaths POSIX globs exempt from drift (empty for non-team authors).
 * @param {String[]} params.declaredGeneratedPaths Caller-configured generated-path globs for diagnostics.
 * @param {Boolean} params.authorIsTeam
 * @param {String} params.headSha
 * @returns {{status: 'mechanical'|'content-changed'|'unverifiable', detail: String}}
 */
function verifyMechanicalUpdate({allowedGeneratedPaths, approvedSha, authorIsTeam, baseHead, baseSha, cwd, declaredGeneratedPaths, headSha}) {
    if (!commitExists(approvedSha, cwd)) {
        return {
            detail: `Cannot verify delta from ${shortSha(approvedSha)} to ${shortSha(headSha)}: approved commit is unreachable in local git history.`,
            status: 'unverifiable'
        }
    }

    const baseApprovedRes   = runGit(['merge-base', '--all', baseSha, approvedSha], cwd),
          baseApprovedLines = baseApprovedRes.ok
              ? baseApprovedRes.stdout.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean)
              : [],
          baseApproved      = baseApprovedLines.length === 1 && FULL_SHA_RE.test(baseApprovedLines[0])
              ? baseApprovedLines[0].toLowerCase()
              : null;

    if (!baseApproved) {
        return {
            detail: baseApprovedLines.length > 1
                ? `Approved commit ${shortSha(approvedSha)} has ${baseApprovedLines.length} merge-bases against ${shortSha(baseSha)} (${baseApprovedLines.map(shortSha).join(', ')}); fork point is ambiguous.`
                : `Could not compute merge-base for approved commit ${shortSha(approvedSha)} against ${shortSha(baseSha)}${baseApprovedRes.stderr ? `: ${baseApprovedRes.stderr}` : ''}.`,
            status: 'unverifiable'
        }
    }

    const ancestorRes = runGit(['merge-base', '--is-ancestor', baseApproved, baseHead], cwd);

    if (ancestorRes.status === 1) {
        return {
            detail: `Head ${shortSha(headSha)} forks from ${shortSha(baseHead)}, which does not contain approved commit ${shortSha(approvedSha)}'s fork point ${shortSha(baseApproved)}.`,
            status: 'content-changed'
        }
    }

    if (!ancestorRes.ok) {
        return {
            detail: `Could not verify fork-point ancestry between ${shortSha(baseApproved)} and ${shortSha(baseHead)}${ancestorRes.stderr ? `: ${ancestorRes.stderr}` : ''}.`,
            status: 'unverifiable'
        }
    }

    const mergeRes = runGit(['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', baseHead, approvedSha], cwd);

    if (mergeRes.status !== 0 && mergeRes.status !== 1) {
        return {
            detail: `git merge-tree failed between ${shortSha(baseHead)} and ${shortSha(approvedSha)}${mergeRes.stderr ? `: ${mergeRes.stderr}` : ''}.`,
            status: 'unverifiable'
        }
    }

    const tokens  = mergeRes.stdout.split('\0'),
          treeOid = (tokens[0] || '').trim().toLowerCase();

    if (!FULL_SHA_RE.test(treeOid)) {
        return {
            detail: `git merge-tree did not emit a valid tree OID for ${shortSha(approvedSha)} on ${shortSha(baseHead)}.`,
            status: 'unverifiable'
        }
    }

    if (mergeRes.status === 1) {
        const conflictedFiles = [];

        for (let i = 1; i < tokens.length && tokens[i] !== ''; i++) {
            conflictedFiles.push(tokens[i])
        }

        const blockingConflicts = conflictedFiles.filter(file => !isGeneratedPath(file, allowedGeneratedPaths));

        if (!conflictedFiles.length || blockingConflicts.length > 0) {
            const outsiderNote = !authorIsTeam && declaredGeneratedPaths.length > 0 && conflictedFiles.length > 0 &&
                conflictedFiles.every(file => isGeneratedPath(file, declaredGeneratedPaths))
                ? ' (generated-paths apply to team authors only)'
                : '';

            return {
                detail: `Merging approved commit ${shortSha(approvedSha)} onto ${shortSha(baseHead)} produced conflicts (${(blockingConflicts.length ? blockingConflicts : ['unresolved conflict']).join(', ')})${outsiderNote}.`,
                status: 'content-changed'
            }
        }
    }

    const diffRes = runGit(['diff', '--name-only', '--no-renames', '--no-ext-diff', '-z', treeOid, headSha], cwd);

    if (!diffRes.ok) {
        return {
            detail: `git diff failed between merged tree ${shortSha(treeOid)} and head ${shortSha(headSha)}.`,
            status: 'unverifiable'
        }
    }

    const changedFiles  = diffRes.stdout.split('\0').filter(Boolean),
          blockingFiles = changedFiles.filter(file => !isGeneratedPath(file, allowedGeneratedPaths));

    if (blockingFiles.length > 0) {
        const outsiderNote = !authorIsTeam && declaredGeneratedPaths.length > 0 &&
            blockingFiles.every(file => isGeneratedPath(file, declaredGeneratedPaths))
            ? ' (generated-paths apply to team authors only)'
            : '';

        return {
            detail: `Head moved from ${shortSha(approvedSha)} to ${shortSha(headSha)} with content changes (${blockingFiles.join(', ')})${outsiderNote}.`,
            status: 'content-changed'
        }
    }

    return {
        detail: `Approved commit ${shortSha(approvedSha)} merges cleanly onto ${shortSha(baseHead)} and matches ${shortSha(headSha)}.`,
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
 * @param {String[]} [options.generatedPaths=[]] POSIX globs for generated files exempt from team rebase drift.
 * @param {String} [options.cwd=process.cwd()] Git working directory or bare repository path.
 * @returns {Object} Structured verdict `{outcome, conclusion, code, statusDescription, detail, headSha, baseSha, approvedSha, approver, activeApprovals, authorIsTeam}`.
 */
export function judgeApprovalFreshness({
    authorAssociation = '',
    authorLogin       = '',
    baseSha,
    cwd               = process.cwd(),
    generatedPaths    = [],
    headSha,
    reviews,
    team              = null
}) {
    const
        head         = assertFullSha(headSha, 'head'),
        base         = assertFullSha(baseSha, 'base'),
        patterns     = parseGeneratedPaths(generatedPaths),
        resolved     = resolveActiveApprovals(reviews),
        authorIsTeam = isTeamActor({authorAssociation, login: authorLogin, team});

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

    if (!resolved.activeApprovals.length) {
        return buildVerdict({
            activeApprovals: [],
            approvedSha    : null,
            approver       : null,
            authorIsTeam,
            baseSha        : base,
            code           : 'NO_ACTIVE_APPROVAL',
            conclusion     : 'success',
            detail         : 'No active eligible approval exists on this pull request.',
            headSha        : head,
            outcome        : 'pass'
        })
    }

    const exactMatch = resolved.activeApprovals.find(approval => approval.commitId === head);

    if (exactMatch) {
        return buildVerdict({
            activeApprovals: resolved.activeApprovals,
            approvedSha    : exactMatch.commitId,
            approver       : exactMatch.reviewer,
            authorIsTeam,
            baseSha        : base,
            code           : 'APPROVED_CURRENT',
            conclusion     : 'success',
            detail         : `Approval by @${safeLogin(exactMatch.reviewer)} matches current head ${shortSha(head)}.`,
            headSha        : head,
            outcome        : 'pass'
        })
    }

    const
        newest         = resolved.activeApprovals[0],
        allowedPaths   = authorIsTeam ? patterns : [],
        baseHeadReady  = commitExists(head, cwd) && commitExists(base, cwd),
        baseHeadRes    = baseHeadReady ? runGit(['merge-base', '--all', base, head], cwd) : null,
        baseHeadLines  = baseHeadRes?.ok
            ? baseHeadRes.stdout.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean)
            : [],
        baseHead       = baseHeadLines.length === 1 && FULL_SHA_RE.test(baseHeadLines[0])
            ? baseHeadLines[0].toLowerCase()
            : null;

    if (!baseHead) {
        return buildVerdict({
            activeApprovals: resolved.activeApprovals,
            approvedSha    : newest.commitId,
            approver       : newest.reviewer,
            authorIsTeam,
            baseSha        : base,
            code           : 'STALE_APPROVAL_UNVERIFIABLE_DELTA',
            conclusion     : 'neutral',
            detail         : baseHeadLines.length > 1
                ? `Head ${shortSha(head)} has ${baseHeadLines.length} merge-bases against ${shortSha(base)} (${baseHeadLines.map(shortSha).join(', ')}); fork point is ambiguous.`
                : (baseHeadReady
                    ? `Could not compute merge-base for head ${shortSha(head)} against ${shortSha(base)}.`
                    : `Cannot verify delta to ${shortSha(head)}: base or head commit is unreachable in local git history.`),
            headSha        : head,
            outcome        : 'stale'
        })
    }

    const checked = new Map();
    let newestResult = null;

    for (const approval of resolved.activeApprovals) {
        let result;

        if (!approval.commitId) {
            result = {
                detail: `Approval by @${safeLogin(approval.reviewer)} carries no valid commit SHA.`,
                status: 'unverifiable'
            }
        } else if (checked.has(approval.commitId)) {
            result = checked.get(approval.commitId)
        } else {
            result = verifyMechanicalUpdate({
                allowedGeneratedPaths : allowedPaths,
                approvedSha           : approval.commitId,
                authorIsTeam,
                baseHead,
                baseSha               : base,
                cwd,
                declaredGeneratedPaths: patterns,
                headSha               : head
            });
            checked.set(approval.commitId, result)
        }

        newestResult ??= result;

        if (result.status === 'mechanical') {
            return buildVerdict({
                activeApprovals: resolved.activeApprovals,
                approvedSha    : approval.commitId,
                approver       : approval.reviewer,
                authorIsTeam,
                baseSha        : base,
                code           : 'APPROVED_MECHANICAL_BASE_UPDATE',
                conclusion     : 'success',
                detail         : `Approval by @${safeLogin(approval.reviewer)} on ${shortSha(approval.commitId)} holds across mechanical base update to ${shortSha(head)}.`,
                headSha        : head,
                outcome        : 'pass'
            })
        }
    }

    return buildVerdict({
        activeApprovals: resolved.activeApprovals,
        approvedSha    : newest.commitId,
        approver       : newest.reviewer,
        authorIsTeam,
        baseSha        : base,
        code           : newestResult.status === 'unverifiable'
            ? 'STALE_APPROVAL_UNVERIFIABLE_DELTA'
            : 'STALE_APPROVAL_CONTENT_CHANGED',
        conclusion     : 'neutral',
        detail         : newestResult.detail,
        headSha        : head,
        outcome        : 'stale'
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
        const label = verdict.outcome === 'stale' ? 'Newest active approver' : 'Covering approver';

        lines.push(`- **${label}:** \`@${safeLogin(verdict.approver)}\``)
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
        '  --base <sha>                 Live base branch tip SHA, never stale pull_request.base.sha (required).',
        '  --reviews-file <path>        JSON file of live PR reviews or {reviews, truncated} (required).',
        '  --author-login <login>       Authenticated PR author login.',
        '  --author-association <assoc> GitHub author_association (missing fails closed to outside).',
        '  --roster <module>            Path to team roster ESM module.',
        '  --generated-paths <json>     JSON array of POSIX path globs exempt for team authors only.',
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

    let reviews, generatedPaths, team = null;

    try {
        assertFullSha(values.head, '--head');
        assertFullSha(values.base, '--base');
        generatedPaths = parseGeneratedPaths(values['generated-paths']);
        reviews        = JSON.parse(readFileSync(values['reviews-file'], 'utf8'))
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
        error(`   ${verdict.detail}`);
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
