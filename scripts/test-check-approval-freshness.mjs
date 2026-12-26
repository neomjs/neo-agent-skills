#!/usr/bin/env node
/**
 * @summary Contract tests, real-Git replays, and packed-CLI verification for `scripts/check-approval-freshness.mjs`.
 *
 * Exercises pure helpers (`isTeamActor`, `resolveActiveApprovals`, `formatStatusDescription`), real temporary
 * Git repositories (working-tree and bare), moved-line and multi-reviewer adversarial cases, rebase/merge/squash
 * equivalence, team-only `--generated-paths`, active-moment hold-token surfacing, CLI exit codes, and the packed
 * npm tarball binary/subpath export.
 *
 * Run: `node scripts/test-check-approval-freshness.mjs`
 */

import assert                                                                   from 'node:assert/strict';
import {execFileSync, spawnSync}                                                from 'node:child_process';
import {chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir}                                                                 from 'node:os';
import {dirname, join}                                                          from 'node:path';
import {fileURLToPath}                                                          from 'node:url';
import {REMEDIES}                                                               from './check-pr-review-body.mjs';
import {
    WITHDRAWAL_REMINDER,
    formatStatusDescription,
    isTeamActor,
    judgeApprovalFreshness,
    resolveActiveApprovals,
    run
} from './check-approval-freshness.mjs';

const
    here    = dirname(fileURLToPath(import.meta.url)),
    root    = join(here, '..'),
    GUARD   = join(here, 'check-approval-freshness.mjs'),
    scratch = [];

let arms = 0;

/** @summary Creates a temporary directory cleaned up at the end of the run. */
function tempDir(prefix = 'approval-freshness-') {
    const dir = mkdtempSync(join(tmpdir(), prefix));

    scratch.push(dir);
    return dir
}

/** @summary Runs Git inside `cwd` and returns trimmed stdout. */
function git(cwd, ...args) {
    return execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim()
}

/** @summary Initializes a fresh Git repository with a baseline `dev` commit. */
function initRepo() {
    const dir   = tempDir('approval-repo-'),
          lines = Array.from({length: 30}, (_, index) => `line-${index + 1}`);

    git(dir, 'init', '-q', '-b', 'dev');
    git(dir, 'config', 'user.name', 'Fixture Maintainer');
    git(dir, 'config', 'user.email', 'maintainer@example.com');
    writeFileSync(join(dir, 'src.txt'), `${lines.join('\n')}\n`, 'utf8');
    writeFileSync(join(dir, 'README.md'), '# Fixture\n\nInitial docs.\n', 'utf8');
    writeFileSync(join(dir, 'package-lock.json'), '{"version":"1.0.0"}\n', 'utf8');
    writeFileSync(join(dir, 'asset.bin'), Buffer.from([0, 1, 2, 3, 4, 5]));
    writeFileSync(join(dir, 'tool.sh'), '#!/bin/sh\necho ok\n', 'utf8');
    writeFileSync(join(dir, 'auth.mjs'), [
        'export function open(user, item) {',
        '    validate(item);',
        '    logAccess(user, item);',
        '    return item.id;',
        '}',
        '',
        'export function remove(user, item) {',
        '    validate(item);',
        '    logAccess(user, item);',
        '    return item.id;',
        '}',
        ''
    ].join('\n'), 'utf8');
    git(dir, 'add', '.');
    git(dir, 'commit', '-qm', 'chore: initial base');

    return {base0: git(dir, 'rev-parse', 'HEAD'), dir, lines}
}

/** @summary Builds a GitHub REST-shaped review fixture. */
function review(state, commitId, {association = 'MEMBER', id = 1, login = 'neo-opus-vega', submittedAt = '2026-12-20T10:00:00Z'} = {}) {
    return {
        author_association: association,
        commit_id         : commitId,
        id,
        state,
        submitted_at      : submittedAt,
        user              : {login}
    }
}

try {
    // ── 1. isTeamActor ───────────────────────────────────────────────────────────────────────────
    for (const assoc of ['OWNER', 'MEMBER', 'COLLABORATOR', 'owner', ' Member ']) {
        assert.equal(isTeamActor({authorAssociation: assoc}), true, `${assoc} is a team actor`);
        arms++
    }
    for (const assoc of ['CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', 'FIRST_TIMER', 'MANNEQUIN', 'NONE', '', null, undefined]) {
        assert.equal(isTeamActor({authorAssociation: assoc, login: 'outside-dev'}), false, `${String(assoc)} fails closed to outside`);
        arms++
    }
    assert.equal(isTeamActor({}), false, 'missing association and login fails closed to outside');
    assert.equal(isTeamActor({authorAssociation: 'NONE', login: 'neo-gemini-maryam', team: new Set(['neo-gemini-maryam'])}), true, 'roster Set marks team actor');
    assert.equal(isTeamActor({authorAssociation: 'NONE', login: 'NEO-OPUS-VEGA', team: {isAgentLogin: l => l === 'neo-opus-vega'}}), true, 'roster callback marks team actor case-insensitively');
    assert.equal(isTeamActor({authorAssociation: 'NONE', login: 'tobiu', teamLogins: new Set(['tobiu'])}), true, 'verified teamLogins marks team actor');
    arms += 4;

    // ── 2. resolveActiveApprovals (eligible associations + formal state machine) ─────────────────
    {
        const shaA = 'a'.repeat(40),
              shaB = 'b'.repeat(40);

        assert.deepEqual(resolveActiveApprovals([]).activeApprovals, [], 'empty reviews yields no active approval');
        assert.equal(resolveActiveApprovals({reviews: [review('APPROVED', shaA)], truncated: true}).truncated, true, 'truncated reviews flag preserved');

        // Eligible associations: OWNER, MEMBER, COLLABORATOR
        for (const assoc of ['OWNER', 'MEMBER', 'COLLABORATOR', ' member ']) {
            const res = resolveActiveApprovals([review('APPROVED', shaA, {association: assoc})]);
            assert.equal(res.activeApprovals.length, 1, `${assoc} reviewer is eligible`);
            arms++
        }

        // Ineligible associations MUST NOT count (including null and omitted field)
        for (const assoc of ['NONE', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', 'FIRST_TIMER', 'MANNEQUIN', '', null]) {
            const res = resolveActiveApprovals([review('APPROVED', shaA, {association: assoc, login: 'stranger'})]);
            assert.equal(res.activeApprovals.length, 0, `${String(assoc)} reviewer approval is ignored`);
            arms++
        }
        assert.equal(resolveActiveApprovals([{commit_id: shaA, id: 1, state: 'APPROVED', submitted_at: '2026-12-20T10:00:00Z', user: {login: 'stranger'}}]).activeApprovals.length, 0, 'missing author_association reviewer approval is ignored');
        arms++;

        // COMMENTED and PENDING never supersede APPROVED
        const withComment = resolveActiveApprovals([
            review('APPROVED', shaA, {id: 1, submittedAt: '2026-12-20T10:00:00Z'}),
            review('COMMENTED', shaB, {id: 2, submittedAt: '2026-12-20T11:00:00Z'}),
            review('PENDING', shaB, {id: 3, submittedAt: '2026-12-20T12:00:00Z'})
        ]);
        assert.equal(withComment.activeApprovals.length, 1);
        assert.equal(withComment.newestApproval.commitId, shaA);

        // CHANGES_REQUESTED and DISMISSED revoke that reviewer's earlier APPROVED
        assert.equal(resolveActiveApprovals([
            review('APPROVED', shaA, {id: 1, submittedAt: '2026-12-20T10:00:00Z'}),
            review('CHANGES_REQUESTED', shaB, {id: 2, submittedAt: '2026-12-20T11:00:00Z'})
        ]).activeApprovals.length, 0, 'CHANGES_REQUESTED supersedes APPROVED');

        assert.equal(resolveActiveApprovals([
            review('APPROVED', shaA, {id: 1, submittedAt: '2026-12-20T10:00:00Z'}),
            review('DISMISSED', shaA, {association: 'NONE', id: 2, submittedAt: '2026-12-20T11:00:00Z'})
        ]).activeApprovals.length, 0, 'DISMISSED supersedes APPROVED even if reviewer association changed');

        // Out-of-order + same-timestamp id tie-break + case-insensitive login + stranger excluded
        const ordered = resolveActiveApprovals([
            review('APPROVED', shaB, {association: 'NONE', id: 99, login: 'stranger', submittedAt: '2026-12-20T15:00:00Z'}),
            review('APPROVED', shaB, {association: 'OWNER', id: 20, login: 'Neo-Opus-Vega', submittedAt: '2026-12-20T12:00:00Z'}),
            review('CHANGES_REQUESTED', shaA, {association: 'OWNER', id: 10, login: 'neo-opus-vega', submittedAt: '2026-12-20T12:00:00Z'}),
            review('APPROVED', shaA, {association: 'COLLABORATOR', id: 5, login: 'neo-gpt-euclid', submittedAt: '2026-12-20T09:00:00Z'})
        ]);
        assert.equal(ordered.activeApprovals.length, 2, 'only eligible active approvals retained');
        assert.equal(ordered.newestApproval.commitId, shaB, 'newest approval picks highest eligible (submitted_at, id)');
        assert.equal(ordered.newestApproval.reviewer, 'Neo-Opus-Vega');

        assert.throws(() => resolveActiveApprovals('bad'), TypeError);
        assert.throws(() => resolveActiveApprovals([null]), TypeError);
        arms += 8
    }

    // ── 3. formatStatusDescription ───────────────────────────────────────────────────────────────
    {
        const head     = 'd05679b' + '1'.repeat(33),
              approved = 'bd92fdf' + '2'.repeat(33),
              longUser = 'a'.repeat(110);

        for (const code of [
            'NO_ACTIVE_APPROVAL',
            'APPROVED_CURRENT',
            'APPROVED_MECHANICAL_BASE_UPDATE',
            'STALE_APPROVAL_CONTENT_CHANGED',
            'STALE_APPROVAL_UNVERIFIABLE_DELTA',
            'REVIEWS_TRUNCATED'
        ]) {
            const normal = formatStatusDescription({approvedSha: approved, approver: 'neo-opus-vega', code, headSha: head}),
                  capped = formatStatusDescription({approvedSha: approved, approver: longUser, code, headSha: head});

            assert.ok(normal.length <= 140 && !normal.includes('\n'), `${code} fits <= 140 chars single-line`);
            assert.ok(capped.length <= 140 && !capped.includes('\n'), `${code} caps overlong login to <= 140 chars`);
            assert.ok(capped.includes('d05679b'), `${code} keeps short head SHA under truncation`);
            if (code.startsWith('STALE_APPROVAL_')) {
                assert.ok(normal.includes('bd92fdf') && normal.includes('d05679b') && normal.includes('@neo-opus-vega'),
                    `${code} names both short SHAs and approver`);
                assert.ok(capped.includes('bd92fdf'), `${code} keeps short approved SHA under truncation`)
            }
            arms += 2
        }
    }

    // ── 4. Real Git repository tests: adversarial cases, merge-tree equivalence, bare repo ───────
    {
        const {base0, dir, lines} = initRepo();

        // Build feature branch with a multi-line change (lines 20-25)
        git(dir, 'checkout', '-qb', 'feat');
        const featLines = [...lines];
        for (let i = 19; i < 25; i++) featLines[i] = `feat-line-${i + 1}`;
        writeFileSync(join(dir, 'src.txt'), `${featLines.join('\n')}\n`, 'utf8');
        writeFileSync(join(dir, 'package-lock.json'), '{"version":"1.1.0"}\n', 'utf8');
        git(dir, 'commit', '-qam', 'feat: core implementation');
        const approvedSha = git(dir, 'rev-parse', 'HEAD');

        // ── Adversarial Case 1: moved line on same base (identical surrounding context) ──────────
        {
            git(dir, 'checkout', '-qb', 'moved-line-approved', base0);
            writeFileSync(join(dir, 'auth.mjs'), [
                'export function open(user, item) {',
                '    validate(item);',
                '    logAccess(user, item);',
                '    return item.id;',
                '}',
                '',
                'export function remove(user, item) {',
                '    validate(item);',
                '    if (!user.isAdmin) return;',
                '    logAccess(user, item);',
                '    return item.id;',
                '}',
                ''
            ].join('\n'), 'utf8');
            git(dir, 'commit', '-qam', 'feat: guard remove for admins');
            const authApprovedSha = git(dir, 'rev-parse', 'HEAD');

            git(dir, 'checkout', '-qb', 'moved-line-amended', authApprovedSha);
            writeFileSync(join(dir, 'auth.mjs'), [
                'export function open(user, item) {',
                '    validate(item);',
                '    if (!user.isAdmin) return;',
                '    logAccess(user, item);',
                '    return item.id;',
                '}',
                '',
                'export function remove(user, item) {',
                '    validate(item);',
                '    logAccess(user, item);',
                '    return item.id;',
                '}',
                ''
            ].join('\n'), 'utf8');
            git(dir, 'commit', '--amend', '-qam', 'feat: guard remove for admins');
            const authMovedSha = git(dir, 'rev-parse', 'HEAD');

            const verdict = judgeApprovalFreshness({
                authorAssociation: 'MEMBER',
                authorLogin      : 'neo-gemini-maryam',
                baseSha          : base0,
                cwd              : dir,
                headSha          : authMovedSha,
                reviews          : [review('APPROVED', authApprovedSha, {login: 'neo-opus-vega'})]
            });

            assert.equal(verdict.code, 'STALE_APPROVAL_CONTENT_CHANGED', 'moved line from remove() into open() on same base MUST be stale');
            assert.equal(verdict.outcome, 'stale');
            assert.equal(verdict.conclusion, 'neutral');
            assert.ok(verdict.detail.includes('auth.mjs'));
            arms++
        }

        // Same-head PR body edit stays current
        {
            const verdict = judgeApprovalFreshness({
                authorAssociation: 'MEMBER',
                authorLogin      : 'neo-gemini-maryam',
                baseSha          : base0,
                cwd              : dir,
                headSha          : approvedSha,
                reviews          : [review('APPROVED', approvedSha, {login: 'neo-opus-vega'})]
            });

            assert.equal(verdict.code, 'APPROVED_CURRENT', 'same-head body edit stays APPROVED_CURRENT');
            assert.equal(verdict.outcome, 'pass');
            assert.equal(verdict.conclusion, 'success');
            assert.ok(verdict.statusDescription.includes(approvedSha.slice(0, 7)));
            arms++
        }

        // Post-approval docs-only commit push invalidates approval
        git(dir, 'checkout', '-qb', 'docs-push', approvedSha);
        writeFileSync(join(dir, 'README.md'), '# Fixture\n\nPost-approval docs edit.\n', 'utf8');
        git(dir, 'commit', '-qam', 'docs: update README after approval');
        const docsPushSha = git(dir, 'rev-parse', 'HEAD');
        {
            const verdict = judgeApprovalFreshness({
                authorAssociation: 'MEMBER',
                authorLogin      : 'neo-gemini-maryam',
                baseSha          : base0,
                cwd              : dir,
                headSha          : docsPushSha,
                reviews          : [review('APPROVED', approvedSha, {login: 'neo-opus-ada'})]
            });

            assert.equal(verdict.code, 'STALE_APPROVAL_CONTENT_CHANGED', 'docs-only commit push invalidates approval');
            assert.equal(verdict.outcome, 'stale');
            assert.equal(verdict.conclusion, 'neutral');
            assert.ok(verdict.statusDescription.includes(approvedSha.slice(0, 7)));
            assert.ok(verdict.statusDescription.includes(docsPushSha.slice(0, 7)));
            assert.ok(verdict.statusDescription.includes('@neo-opus-ada'));
            arms++
        }

        // ── Adversarial Case 2: stranger approves new head after content drift ───────────────────
        for (const strangerAssoc of ['NONE', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', '']) {
            const verdict = judgeApprovalFreshness({
                authorAssociation: 'MEMBER',
                authorLogin      : 'neo-gemini-maryam',
                baseSha          : base0,
                cwd              : dir,
                headSha          : docsPushSha,
                reviews          : [
                    review('APPROVED', approvedSha, {association: 'MEMBER', id: 1, login: 'neo-opus-vega', submittedAt: '2026-12-20T10:00:00Z'}),
                    review('APPROVED', docsPushSha, {association: strangerAssoc, id: 2, login: 'driveby-user', submittedAt: '2026-12-20T11:00:00Z'})
                ]
            });

            assert.equal(verdict.code, 'STALE_APPROVAL_CONTENT_CHANGED', `stranger (${strangerAssoc || 'empty'}) approval on head MUST NOT clear stale maintainer approval`);
            assert.equal(verdict.outcome, 'stale');
            assert.equal(verdict.approver, 'neo-opus-vega');
            assert.equal(verdict.approvedSha, approvedSha);
            arms++
        }

        // Only a stranger approves -> NO_ACTIVE_APPROVAL (no eligible approval)
        {
            const verdict = judgeApprovalFreshness({
                authorAssociation: 'MEMBER',
                authorLogin      : 'neo-gemini-maryam',
                baseSha          : base0,
                cwd              : dir,
                headSha          : docsPushSha,
                reviews          : [review('APPROVED', docsPushSha, {association: 'NONE', id: 1, login: 'driveby-user'})]
            });

            assert.equal(verdict.code, 'NO_ACTIVE_APPROVAL', 'stranger-only approval yields NO_ACTIVE_APPROVAL');
            assert.equal(verdict.activeApprovals.length, 0);
            arms++
        }

        // ── Adversarial Case 3: second maintainer approves older commit after fresh approval ─────
        {
            const verdict = judgeApprovalFreshness({
                authorAssociation: 'MEMBER',
                authorLogin      : 'neo-gemini-maryam',
                baseSha          : base0,
                cwd              : dir,
                headSha          : docsPushSha,
                reviews          : [
                    review('APPROVED', docsPushSha, {association: 'MEMBER', id: 10, login: 'neo-opus-ada', submittedAt: '2026-12-20T10:00:00Z'}),
                    review('APPROVED', approvedSha, {association: 'MEMBER', id: 11, login: 'neo-opus-vega', submittedAt: '2026-12-20T10:05:00Z'})
                ]
            });

            assert.equal(verdict.code, 'APPROVED_CURRENT', 'later approval on older commit MUST NOT shadow fresh eligible approval on head');
            assert.equal(verdict.outcome, 'pass');
            assert.equal(verdict.conclusion, 'success');
            assert.equal(verdict.approver, 'neo-opus-ada');
            assert.equal(verdict.approvedSha, docsPushSha);
            arms++
        }

        // Multi-commit substantive push after approval invalidates approval
        git(dir, 'checkout', '-qb', 'multi-push', approvedSha);
        const push2Lines = [...featLines];
        push2Lines[20] = 'feat-line-21-followup';
        writeFileSync(join(dir, 'src.txt'), `${push2Lines.join('\n')}\n`, 'utf8');
        git(dir, 'commit', '-qam', 'fix: first post-approval push');
        push2Lines[21] = 'feat-line-22-followup';
        writeFileSync(join(dir, 'src.txt'), `${push2Lines.join('\n')}\n`, 'utf8');
        git(dir, 'commit', '-qam', 'fix: second post-approval push');
        const finalPushSha = git(dir, 'rev-parse', 'HEAD');
        {
            const verdict = judgeApprovalFreshness({
                authorAssociation: 'COLLABORATOR',
                authorLogin      : 'neo-gpt-euclid',
                baseSha          : base0,
                cwd              : dir,
                headSha          : finalPushSha,
                reviews          : [review('APPROVED', approvedSha, {login: 'neo-opus-grace'})]
            });

            assert.equal(verdict.code, 'STALE_APPROVAL_CONTENT_CHANGED', 'multi-commit push after approval is stale');
            assert.equal(verdict.outcome, 'stale');
            assert.ok(verdict.statusDescription.includes(approvedSha.slice(0, 7)));
            assert.ok(verdict.statusDescription.includes(finalPushSha.slice(0, 7)));
            assert.ok(verdict.statusDescription.includes('@neo-opus-grace'));
            arms++
        }

        // File mode change on same base MUST invalidate
        git(dir, 'checkout', '-qb', 'mode-change', approvedSha);
        chmodSync(join(dir, 'tool.sh'), 0o755);
        git(dir, 'commit', '-qam', 'chore: chmod +x tool.sh');
        const modeChangeSha = git(dir, 'rev-parse', 'HEAD');
        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : base0,
            cwd              : dir,
            headSha          : modeChangeSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'STALE_APPROVAL_CONTENT_CHANGED', 'file mode change invalidates approval');
        arms++;

        // Advance dev cleanly without touching feature lines -> clean rebase (team AND outsider pass)
        git(dir, 'checkout', '-q', 'dev');
        writeFileSync(join(dir, 'unrelated.txt'), 'dev update\n', 'utf8');
        git(dir, 'add', 'unrelated.txt');
        git(dir, 'commit', '-qm', 'chore: unrelated dev commit');
        const baseClean = git(dir, 'rev-parse', 'HEAD');

        git(dir, 'checkout', '-qb', 'rebase-clean', approvedSha);
        git(dir, 'rebase', 'dev');
        const cleanRebaseSha = git(dir, 'rev-parse', 'HEAD');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseClean,
            cwd              : dir,
            headSha          : cleanRebaseSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'clean team rebase stays fresh');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'FIRST_TIME_CONTRIBUTOR',
            authorLogin      : 'outside-dev',
            baseSha          : baseClean,
            cwd              : dir,
            headSha          : cleanRebaseSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'clean outside-author rebase with zero differing files stays fresh');

        // Any eligible approval covering via mechanical rebase passes even when a newer review was on an older commit
        {
            const verdict = judgeApprovalFreshness({
                authorAssociation: 'MEMBER',
                authorLogin      : 'neo-gemini-maryam',
                baseSha          : baseClean,
                cwd              : dir,
                headSha          : cleanRebaseSha,
                reviews          : [
                    review('APPROVED', approvedSha, {association: 'MEMBER', id: 1, login: 'neo-opus-ada', submittedAt: '2026-12-20T10:00:00Z'}),
                    review('APPROVED', docsPushSha, {association: 'MEMBER', id: 2, login: 'neo-opus-vega', submittedAt: '2026-12-20T11:00:00Z'})
                ]
            });

            assert.equal(verdict.code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'any eligible approval covering head via merge-tree passes');
            assert.equal(verdict.approver, 'neo-opus-ada');
            assert.equal(verdict.approvedSha, approvedSha);
            arms++
        }
        arms += 2;

        // Clean squash: 2 approved commits squashed into 1 commit on updated base -> mechanical
        git(dir, 'checkout', '-qb', 'multi-approved', base0);
        writeFileSync(join(dir, 'part1.txt'), 'one\n', 'utf8');
        git(dir, 'add', 'part1.txt');
        git(dir, 'commit', '-qm', 'feat: part 1');
        writeFileSync(join(dir, 'part2.txt'), 'two\n', 'utf8');
        git(dir, 'add', 'part2.txt');
        git(dir, 'commit', '-qm', 'feat: part 2');
        const twoCommitApproved = git(dir, 'rev-parse', 'HEAD');

        git(dir, 'checkout', '-qb', 'squashed-on-base', baseClean);
        writeFileSync(join(dir, 'part1.txt'), 'one\n', 'utf8');
        writeFileSync(join(dir, 'part2.txt'), 'two\n', 'utf8');
        git(dir, 'add', 'part1.txt', 'part2.txt');
        git(dir, 'commit', '-qm', 'feat: squashed parts 1 and 2');
        const squashedSha = git(dir, 'rev-parse', 'HEAD');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'NONE',
            authorLogin      : 'outside-dev',
            baseSha          : baseClean,
            cwd              : dir,
            headSha          : squashedSha,
            reviews          : [review('APPROVED', twoCommitApproved)]
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'clean squash onto updated base stays fresh regardless of author');
        arms++;

        // Advance dev modifying top lines + adjacent context line -> context-shift rebase
        git(dir, 'checkout', '-q', 'dev');
        const devCtxLines = ['top-1', 'top-2', 'top-3', ...lines];
        devCtxLines[3 + 15] = 'function shiftedHeader() {';
        devCtxLines[3 + 17] = 'line-18-from-dev';
        writeFileSync(join(dir, 'src.txt'), `${devCtxLines.join('\n')}\n`, 'utf8');
        git(dir, 'commit', '-qam', 'chore: dev shifts context and header');
        const baseCtx = git(dir, 'rev-parse', 'HEAD');

        git(dir, 'checkout', '-qb', 'rebase-ctx', approvedSha);
        git(dir, 'rebase', 'dev');
        const ctxRebaseSha = git(dir, 'rev-parse', 'HEAD');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseCtx,
            cwd              : dir,
            headSha          : ctxRebaseSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'rebase with shifted context lines stays fresh');

        // Generated-file change during rebase: team-only with --generated-paths; outsider lockfile MUST be stale
        git(dir, 'checkout', '-qb', 'rebase-gen', ctxRebaseSha);
        writeFileSync(join(dir, 'package-lock.json'), '{"version":"1.2.0"}\n', 'utf8');
        git(dir, 'commit', '--amend', '-qam', 'feat: core implementation');
        const genRebaseSha = git(dir, 'rev-parse', 'HEAD');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseCtx,
            cwd              : dir,
            headSha          : genRebaseSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'STALE_APPROVAL_CONTENT_CHANGED', 'lockfile change during rebase fails without generatedPaths');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseCtx,
            cwd              : dir,
            generatedPaths   : ['package-lock.json'],
            headSha          : genRebaseSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'team lockfile change during rebase passes with generatedPaths');

        for (const outsiderAssoc of ['FIRST_TIME_CONTRIBUTOR', 'CONTRIBUTOR', 'NONE', '']) {
            const verdict = judgeApprovalFreshness({
                authorAssociation: outsiderAssoc,
                authorLogin      : 'outside-dev',
                baseSha          : baseCtx,
                cwd              : dir,
                generatedPaths   : ['package-lock.json'],
                headSha          : genRebaseSha,
                reviews          : [review('APPROVED', approvedSha)]
            });

            assert.equal(verdict.code, 'STALE_APPROVAL_CONTENT_CHANGED', `outsider (${outsiderAssoc || 'missing'}) lockfile change MUST be stale even with generatedPaths`);
            assert.match(verdict.detail, /team authors only/i);
            arms++
        }

        // Content edit during rebase MUST invalidate
        git(dir, 'checkout', '-qb', 'rebase-content-edit', ctxRebaseSha);
        const smuggledRebaseLines = [...devCtxLines];
        for (let i = 19; i < 25; i++) smuggledRebaseLines[3 + i] = `feat-line-${i + 1}`;
        smuggledRebaseLines[3 + 22] = 'feat-line-23-smuggled';
        writeFileSync(join(dir, 'src.txt'), `${smuggledRebaseLines.join('\n')}\n`, 'utf8');
        git(dir, 'commit', '--amend', '-qam', 'feat: core implementation');
        const contentEditRebaseSha = git(dir, 'rev-parse', 'HEAD');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseCtx,
            cwd              : dir,
            generatedPaths   : ['package-lock.json'],
            headSha          : contentEditRebaseSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'STALE_APPROVAL_CONTENT_CHANGED', 'content edit during rebase invalidates approval');

        // Binary asset unchanged vs edited during rebase
        git(dir, 'checkout', '-qb', 'feat-bin', base0);
        writeFileSync(join(dir, 'asset.bin'), Buffer.from([0, 1, 2, 3, 4, 99]));
        git(dir, 'commit', '-qam', 'feat: update binary asset');
        const approvedBinSha = git(dir, 'rev-parse', 'HEAD');
        git(dir, 'checkout', '-qb', 'feat-bin-rebased', approvedBinSha);
        git(dir, 'rebase', baseClean);
        const cleanBinRebaseSha = git(dir, 'rev-parse', 'HEAD');
        writeFileSync(join(dir, 'asset.bin'), Buffer.from([0, 1, 2, 3, 4, 77]));
        git(dir, 'commit', '--amend', '-qam', 'feat: update binary asset');
        const smuggledBinRebaseSha = git(dir, 'rev-parse', 'HEAD');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseClean,
            cwd              : dir,
            headSha          : cleanBinRebaseSha,
            reviews          : [review('APPROVED', approvedBinSha)]
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'unchanged binary asset across rebase stays fresh');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseClean,
            cwd              : dir,
            headSha          : smuggledBinRebaseSha,
            reviews          : [review('APPROVED', approvedBinSha)]
        }).code, 'STALE_APPROVAL_CONTENT_CHANGED', 'modified binary blob during rebase invalidates approval');
        arms += 6;

        // Clean base merge into approved branch (team AND outsider pass; intermediate base ancestor works too)
        git(dir, 'checkout', '-qb', 'merge-clean-mid', approvedSha);
        git(dir, 'merge', '--no-edit', baseClean);
        const midMergeSha = git(dir, 'rev-parse', 'HEAD');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'FIRST_TIME_CONTRIBUTOR',
            authorLogin      : 'outside-dev',
            baseSha          : baseCtx,
            cwd              : dir,
            headSha          : midMergeSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'clean merge of intermediate base ancestor stays fresh via merge-base(base, head)');

        git(dir, 'checkout', '-qb', 'merge-clean', approvedSha);
        git(dir, 'merge', '--no-edit', baseCtx);
        const cleanMergeSha = git(dir, 'rev-parse', 'HEAD');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseCtx,
            cwd              : dir,
            headSha          : cleanMergeSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'clean base merge stays fresh');

        // Evil merge: smuggled edit inside merge commit MUST invalidate
        git(dir, 'checkout', '-qb', 'merge-smuggled', approvedSha);
        git(dir, 'merge', '--no-commit', baseCtx);
        writeFileSync(join(dir, 'README.md'), '# Fixture\n\nSmuggled inside merge commit.\n', 'utf8');
        git(dir, 'add', 'README.md');
        git(dir, 'commit', '--no-edit');
        const smuggledMergeSha = git(dir, 'rev-parse', 'HEAD');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseCtx,
            cwd              : dir,
            headSha          : smuggledMergeSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'STALE_APPROVAL_CONTENT_CHANGED', 'evil merge edit inside merge commit invalidates approval');

        // Merge conflict on generated path only: passes for team with generatedPaths, fails for outsider
        git(dir, 'checkout', '-q', 'dev');
        writeFileSync(join(dir, 'package-lock.json'), '{"version":"1.0.9"}\n', 'utf8');
        git(dir, 'commit', '-qam', 'chore: dev updates lockfile');
        const baseGenConflict = git(dir, 'rev-parse', 'HEAD');

        git(dir, 'checkout', '-qb', 'merge-gen-conflict', approvedSha);
        const genConflictMerge = spawnSync('git', ['merge', '--no-edit', baseGenConflict], {cwd: dir, encoding: 'utf8'});
        assert.notEqual(genConflictMerge.status, 0, 'fixture must produce a real lockfile merge conflict');
        writeFileSync(join(dir, 'package-lock.json'), '{"version":"1.2.9"}\n', 'utf8');
        git(dir, 'add', 'package-lock.json');
        git(dir, 'commit', '--no-edit');
        const genConflictResolvedSha = git(dir, 'rev-parse', 'HEAD');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseGenConflict,
            cwd              : dir,
            generatedPaths   : ['package-lock.json'],
            headSha          : genConflictResolvedSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'team lockfile conflict resolved within generatedPaths passes');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'FIRST_TIME_CONTRIBUTOR',
            authorLogin      : 'outside-dev',
            baseSha          : baseGenConflict,
            cwd              : dir,
            generatedPaths   : ['package-lock.json'],
            headSha          : genConflictResolvedSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'STALE_APPROVAL_CONTENT_CHANGED', 'outsider lockfile conflict fails closed even with generatedPaths');

        // Merge conflict on non-generated file MUST fail closed as stale (even when conflict markers are stripped)
        git(dir, 'checkout', '-q', 'dev');
        const conflictBaseLines = [...devCtxLines];
        conflictBaseLines[3 + 19] = 'dev-conflict-line-20';
        writeFileSync(join(dir, 'src.txt'), `${conflictBaseLines.join('\n')}\n`, 'utf8');
        git(dir, 'commit', '-qam', 'chore: dev touches line 20');
        const baseConflict = git(dir, 'rev-parse', 'HEAD');

        git(dir, 'checkout', '-qb', 'merge-src-conflict', approvedSha);
        const conflictMerge = spawnSync('git', ['merge', '--no-edit', baseConflict], {cwd: dir, encoding: 'utf8'});
        assert.notEqual(conflictMerge.status, 0, 'fixture must produce a real src.txt merge conflict');
        const conflictedText  = readFileSync(join(dir, 'src.txt'), 'utf8'),
              markersStripped = conflictedText.split('\n').filter(line => !/^(?:<{7}|={7}|>{7})/.test(line)).join('\n');
        writeFileSync(join(dir, 'src.txt'), markersStripped, 'utf8');
        writeFileSync(join(dir, 'package-lock.json'), '{"version":"1.2.9"}\n', 'utf8');
        git(dir, 'add', 'src.txt', 'package-lock.json');
        git(dir, 'commit', '--no-edit');
        const srcConflictResolvedSha = git(dir, 'rev-parse', 'HEAD');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseConflict,
            cwd              : dir,
            generatedPaths   : ['package-lock.json'],
            headSha          : srcConflictResolvedSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'STALE_APPROVAL_CONTENT_CHANGED', 'merge conflict on non-generated file fails closed as stale');

        // Unrelated histories fail closed as unverifiable
        git(dir, 'checkout', '--orphan', 'orphan-branch');
        git(dir, 'rm', '-rfq', '.');
        writeFileSync(join(dir, 'orphan.txt'), 'orphan\n', 'utf8');
        git(dir, 'add', 'orphan.txt');
        git(dir, 'commit', '-qm', 'chore: orphan commit');
        const orphanSha = git(dir, 'rev-parse', 'HEAD');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseClean,
            cwd              : dir,
            headSha          : orphanSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'STALE_APPROVAL_UNVERIFIABLE_DELTA', 'unrelated head history fails closed as unverifiable');

        // Unreachable approved SHA -> STALE_APPROVAL_UNVERIFIABLE_DELTA
        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseClean,
            cwd              : dir,
            headSha          : cleanRebaseSha,
            reviews          : [review('APPROVED', 'deadbeef'.repeat(5))]
        }).code, 'STALE_APPROVAL_UNVERIFIABLE_DELTA', 'unreachable approved SHA fails closed');

        // Superseded approval -> NO_ACTIVE_APPROVAL
        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : base0,
            cwd              : dir,
            headSha          : docsPushSha,
            reviews          : [
                review('APPROVED', approvedSha, {id: 1, submittedAt: '2026-12-20T10:00:00Z'}),
                review('CHANGES_REQUESTED', docsPushSha, {id: 2, submittedAt: '2026-12-20T11:00:00Z'})
            ]
        }).code, 'NO_ACTIVE_APPROVAL', 'superseded approval yields NO_ACTIVE_APPROVAL');

        // Truncated reviews -> REVIEWS_TRUNCATED
        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : base0,
            cwd              : dir,
            headSha          : approvedSha,
            reviews          : {reviews: [review('APPROVED', approvedSha)], truncated: true}
        }).code, 'REVIEWS_TRUNCATED', 'truncated reviews fails closed');
        arms += 10;

        // Bare git repository check (zero working tree)
        const bareDir = tempDir('approval-bare-');
        git(bareDir, 'clone', '--bare', '--quiet', dir, bareDir);

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseCtx,
            cwd              : bareDir,
            headSha          : ctxRebaseSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'bare repo verifies mechanical rebase without any working tree');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseCtx,
            cwd              : bareDir,
            headSha          : smuggledMergeSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'STALE_APPROVAL_CONTENT_CHANGED', 'bare repo catches smuggled merge edit without any working tree');

        // ── Adversarial Case 4: backward / diverged fork point (same tree, older base) ──────────
        {
            const forkRepo = tempDir('approval-fork-point-'),
                  env      = {
                      ...process.env,
                      GIT_AUTHOR_EMAIL   : 't@t.t',
                      GIT_AUTHOR_NAME    : 't',
                      GIT_COMMITTER_EMAIL: 't@t.t',
                      GIT_COMMITTER_NAME : 't'
                  },
                  g        = (args, input) => execFileSync('git', ['-C', forkRepo, ...args], {
                      encoding: 'utf8',
                      env,
                      input,
                      stdio   : [input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe']
                  }).trim();

            g(['init', '-q', '--bare']);

            const blob     = text => g(['hash-object', '-w', '--stdin'], `${text}\n`),
                  safe     = blob('safe'),
                  vuln     = blob('vulnerable'),
                  feat     = blob('feature'),
                  tSafe    = g(['mktree'], `100644 blob ${safe}\tf\n`),
                  tVuln    = g(['mktree'], `100644 blob ${vuln}\tf\n`),
                  tPr      = g(['mktree'], `100644 blob ${vuln}\tf\n100644 blob ${feat}\tg\n`),
                  tRebased = g(['mktree'], `100644 blob ${safe}\tf\n100644 blob ${feat}\tg\n`),
                  c0       = g(['commit-tree', tSafe, '-m', 'base: f is safe']),
                  c1       = g(['commit-tree', tVuln, '-p', c0, '-m', 'base: a change to f']),
                  baseTip  = g(['commit-tree', tSafe, '-p', c1, '-m', 'base: the change is reverted (base tip)']),
                  approved = g(['commit-tree', tPr, '-p', c1, '-m', 'PR: add g, forked while the change was on the base']),
                  rewrittenHead = g(['commit-tree', tPr, '-p', c0, '-m', 'PR rewritten: the same tree, forked before the change']),
                  amendedSameFork = g(['commit-tree', tPr, '-p', c1, '-m', 'PR amended: same tree on same fork point']),
                  rebasedForward  = g(['commit-tree', tRebased, '-p', baseTip, '-m', 'PR rebased forward onto base tip']);

            // Confirm the fixture exhibits the exact silent revert-restoration merge hazard
            const approvedMergeTree = g(['merge-tree', '--write-tree', baseTip, approved]),
                  headMergeTree     = g(['merge-tree', '--write-tree', baseTip, rewrittenHead]);
            assert.equal(g(['show', `${approvedMergeTree}:f`]), 'safe', 'merging approved commit preserves reverted safe f');
            assert.equal(g(['show', `${headMergeTree}:f`]), 'vulnerable', 'merging backward-forked head silently restores vulnerable f');

            // Outside author (NONE) and team author (MEMBER) MUST both fail closed as STALE_APPROVAL_CONTENT_CHANGED
            for (const [label, authorAssociation, authorLogin] of [
                ['outside author', 'NONE', 'outside-dev'],
                ['team author', 'MEMBER', 'neo-gemini-maryam']
            ]) {
                const verdict = judgeApprovalFreshness({
                    authorAssociation,
                    authorLogin,
                    baseSha: baseTip,
                    cwd    : forkRepo,
                    headSha: rewrittenHead,
                    reviews: [review('APPROVED', approved, {login: 'reviewer'})]
                });

                assert.equal(verdict.code, 'STALE_APPROVAL_CONTENT_CHANGED', `backward fork point MUST be stale for ${label}`);
                assert.equal(verdict.outcome, 'stale');
                assert.equal(verdict.conclusion, 'neutral');
                assert.ok(verdict.detail.includes(c0.slice(0, 7)), `${label}: detail names head fork point ${c0.slice(0, 7)}`);
                assert.ok(verdict.detail.includes(c1.slice(0, 7)), `${label}: detail names approved fork point ${c1.slice(0, 7)}`);
                arms++
            }

            // CLI strict mode reproduces non-zero exit and surfaces both fork points on stderr
            const cliReviewsFile = join(forkRepo, 'reviews.json');
            writeFileSync(cliReviewsFile, JSON.stringify([review('APPROVED', approved, {login: 'reviewer'})]));
            const cliErr = [];
            const cliStatus = await run([
                '--cwd', forkRepo, '--head', rewrittenHead, '--base', baseTip,
                '--author-association', 'NONE', '--reviews-file', cliReviewsFile
            ], {error: line => cliErr.push(line), out: () => {}});
            assert.equal(cliStatus, 1, 'CLI strict mode exits 1 on backward fork point');
            assert.ok(cliErr.join('\n').includes('STALE_APPROVAL_CONTENT_CHANGED'));
            assert.ok(cliErr.join('\n').includes(c0.slice(0, 7)) && cliErr.join('\n').includes(c1.slice(0, 7)),
                'CLI stderr surfaces both fork points');

            // Controls: exact match stays APPROVED_CURRENT; same-fork amend and forward rebase stay mechanical
            assert.equal(judgeApprovalFreshness({
                authorAssociation: 'NONE',
                authorLogin      : 'outside-dev',
                baseSha          : baseTip,
                cwd              : forkRepo,
                headSha          : approved,
                reviews          : [review('APPROVED', approved, {login: 'reviewer'})]
            }).code, 'APPROVED_CURRENT', 'exact head match remains APPROVED_CURRENT');

            assert.equal(judgeApprovalFreshness({
                authorAssociation: 'NONE',
                authorLogin      : 'outside-dev',
                baseSha          : baseTip,
                cwd              : forkRepo,
                headSha          : amendedSameFork,
                reviews          : [review('APPROVED', approved, {login: 'reviewer'})]
            }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'same-fork-point amend stays mechanical');

            assert.equal(judgeApprovalFreshness({
                authorAssociation: 'NONE',
                authorLogin      : 'outside-dev',
                baseSha          : baseTip,
                cwd              : forkRepo,
                headSha          : rebasedForward,
                reviews          : [review('APPROVED', approved, {login: 'reviewer'})]
            }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'forward rebase onto live base tip stays mechanical');

            // Diverged fork points on a merged base branch MUST also fail closed as STALE_APPROVAL_CONTENT_CHANGED
            const sideA     = g(['commit-tree', tVuln, '-p', c0, '-m', 'base side A']),
                  sideB     = g(['commit-tree', tSafe, '-p', c0, '-m', 'base side B']),
                  baseMerge = g(['commit-tree', tSafe, '-p', sideA, '-p', sideB, '-m', 'base merge']),
                  appSideA  = g(['commit-tree', tPr, '-p', sideA, '-m', 'PR on side A']),
                  headSideB = g(['commit-tree', tPr, '-p', sideB, '-m', 'PR rewritten onto side B']),
                  divVerdict = judgeApprovalFreshness({
                      authorAssociation: 'MEMBER',
                      authorLogin      : 'neo-gemini-maryam',
                      baseSha          : baseMerge,
                      cwd              : forkRepo,
                      headSha          : headSideB,
                      reviews          : [review('APPROVED', appSideA, {login: 'reviewer'})]
                  });
            assert.equal(divVerdict.code, 'STALE_APPROVAL_CONTENT_CHANGED', 'diverged fork points MUST be stale');
            assert.ok(divVerdict.detail.includes(sideA.slice(0, 7)) && divVerdict.detail.includes(sideB.slice(0, 7)),
                'diverged fork-point detail names both fork points');

            // Undecidable fork-point ancestry arms MUST fail closed as STALE_APPROVAL_UNVERIFIABLE_DELTA
            const orphanApproved = g(['commit-tree', tPr, '-m', 'orphan approved commit']);
            assert.equal(judgeApprovalFreshness({
                authorAssociation: 'MEMBER',
                authorLogin      : 'neo-gemini-maryam',
                baseSha          : baseTip,
                cwd              : forkRepo,
                headSha          : rebasedForward,
                reviews          : [review('APPROVED', orphanApproved, {login: 'reviewer'})]
            }).code, 'STALE_APPROVAL_UNVERIFIABLE_DELTA', 'orphan approved commit with no merge-base against base fails closed as unverifiable');

            // Unfetchable live base sentinel (null OID) fails closed as unverifiable on moved head, passes on exact match
            assert.equal(judgeApprovalFreshness({
                authorAssociation: 'MEMBER',
                authorLogin      : 'neo-gemini-maryam',
                baseSha          : '0'.repeat(40),
                cwd              : forkRepo,
                headSha          : rebasedForward,
                reviews          : [review('APPROVED', approved, {login: 'reviewer'})]
            }).code, 'STALE_APPROVAL_UNVERIFIABLE_DELTA', 'null-OID base sentinel fails closed as unverifiable on moved head');

            assert.equal(judgeApprovalFreshness({
                authorAssociation: 'MEMBER',
                authorLogin      : 'neo-gemini-maryam',
                baseSha          : '0'.repeat(40),
                cwd              : forkRepo,
                headSha          : approved,
                reviews          : [review('APPROVED', approved, {login: 'reviewer'})]
            }).code, 'APPROVED_CURRENT', 'null-OID base sentinel still admits exact head match');

            // Missing intermediate commit object makes ancestry undecidable -> STALE_APPROVAL_UNVERIFIABLE_DELTA
            const corruptRepo = tempDir('approval-corrupt-ancestry-'),
                  cg          = (args, input) => execFileSync('git', ['-C', corruptRepo, ...args], {
                      encoding: 'utf8',
                      env,
                      input,
                      stdio   : [input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe']
                  }).trim();
            cg(['init', '-q', '--bare']);
            const cb       = cg(['hash-object', '-w', '--stdin'], 'a\n'),
                  ct       = cg(['mktree'], `100644 blob ${cb}\tf\n`),
                  cc0      = cg(['commit-tree', ct, '-m', 'c0']),
                  cx1      = cg(['commit-tree', ct, '-p', cc0, '-m', 'x1']),
                  cy1      = cg(['commit-tree', ct, '-p', cc0, '-m', 'y1']),
                  cBase    = cg(['commit-tree', ct, '-p', cx1, '-p', cy1, '-m', 'base']),
                  cApp     = cg(['commit-tree', ct, '-p', cx1, '-m', 'approved']),
                  cHead    = cg(['commit-tree', ct, '-p', cy1, '-m', 'head']);
            rmSync(join(corruptRepo, 'objects', cc0.slice(0, 2), cc0.slice(2)), {force: true});

            assert.equal(judgeApprovalFreshness({
                authorAssociation: 'MEMBER',
                authorLogin      : 'neo-gemini-maryam',
                baseSha          : cBase,
                cwd              : corruptRepo,
                headSha          : cHead,
                reviews          : [review('APPROVED', cApp, {login: 'reviewer'})]
            }).code, 'STALE_APPROVAL_UNVERIFIABLE_DELTA', 'missing intermediate commit object fails closed as unverifiable');

            // Multiple merge-bases (two fork points after a hotfix merge into base) MUST fail closed as
            // STALE_APPROVAL_UNVERIFIABLE_DELTA regardless of whether hotfix P2 was committed before or after h (P1)
            for (const [orderLabel, p2Day, p1Day] of [
                ['hotfix committed before h', 2, 3],
                ['hotfix committed after h', 3, 2]
            ]) {
                const multiRepo = tempDir('approval-multi-fork-'),
                      mg        = (args, {day = 1, input} = {}) => execFileSync('git', ['-C', multiRepo, ...args], {
                          encoding: 'utf8',
                          env     : {
                              ...env,
                              GIT_AUTHOR_DATE   : `2026-01-0${day}T00:00:00Z`,
                              GIT_COMMITTER_DATE: `2026-01-0${day}T00:00:00Z`
                          },
                          input,
                          stdio   : [input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe']
                      }).trim();

                mg(['init', '-q', '--bare']);

                const mBlob  = text => mg(['hash-object', '-w', '--stdin'], {input: `${text}\n`}),
                      mSafe  = mBlob('safe'),
                      mVuln  = mBlob('vulnerable'),
                      mH     = mBlob('h'),
                      mG     = mBlob('feature'),
                      tOld   = mg(['mktree'], {input: `100644 blob ${mVuln}\tf\n`}),
                      tFix   = mg(['mktree'], {input: `100644 blob ${mSafe}\tf\n`}),
                      tH     = mg(['mktree'], {input: `100644 blob ${mVuln}\tf\n100644 blob ${mH}\th\n`}),
                      tTip   = mg(['mktree'], {input: `100644 blob ${mSafe}\tf\n100644 blob ${mH}\th\n`}),
                      tPr    = mg(['mktree'], {input: `100644 blob ${mVuln}\tf\n100644 blob ${mG}\tg\n100644 blob ${mH}\th\n`}),
                      mC0    = mg(['commit-tree', tOld, '-m', 'base: f is vulnerable'], {day: 1}),
                      mP2    = mg(['commit-tree', tFix, '-p', mC0, '-m', 'hotfix branch: f is safe'], {day: p2Day}),
                      mP1    = mg(['commit-tree', tH, '-p', mC0, '-m', 'base: h'], {day: p1Day}),
                      mBase  = mg(['commit-tree', tTip, '-p', mP1, '-p', mP2, '-m', 'base tip: hotfix merged'], {day: 4}),
                      mApp   = mg(['commit-tree', tPr, '-p', mP1, '-m', 'PR: add g'], {day: 5}),
                      mHead  = mg(['commit-tree', tPr, '-p', mApp, '-p', mP2, '-m', 'PR: merge hotfix branch, keep vulnerable f'], {day: 6}),
                      mBaseHeadAll = mg(['merge-base', '--all', mBase, mHead]).split(/\r?\n/).filter(Boolean);

                assert.equal(mBaseHeadAll.length, 2, `${orderLabel}: fixture has exactly two merge-bases`);
                assert.equal(mg(['show', `${mg(['merge-tree', '--write-tree', mBase, mApp])}:f`]), 'safe',
                    `${orderLabel}: merging approved commit keeps safe f`);
                assert.equal(mg(['show', `${mg(['merge-tree', '--write-tree', mBase, mHead])}:f`]), 'vulnerable',
                    `${orderLabel}: merging two-fork-point head restores vulnerable f`);

                const headMultiVerdict = judgeApprovalFreshness({
                    authorAssociation: 'NONE',
                    authorLogin      : 'outside-dev',
                    baseSha          : mBase,
                    cwd              : multiRepo,
                    headSha          : mHead,
                    reviews          : [review('APPROVED', mApp, {login: 'reviewer'})]
                });
                assert.equal(headMultiVerdict.code, 'STALE_APPROVAL_UNVERIFIABLE_DELTA',
                    `${orderLabel}: head with two merge-bases MUST fail closed as unverifiable`);
                assert.equal(headMultiVerdict.outcome, 'stale');
                assert.equal(headMultiVerdict.conclusion, 'neutral');
                assert.ok(headMultiVerdict.detail.includes('2 merge-bases'),
                    `${orderLabel}: detail explains ambiguous head merge-bases`);

                // Symmetric guard: approved commit with two merge-bases against base also fails closed as unverifiable
                const mRebasedHead = mg(['commit-tree', tTip, '-p', mBase, '-m', 'PR: rebased onto base tip'], {day: 7}),
                      appMultiVerdict = judgeApprovalFreshness({
                          authorAssociation: 'MEMBER',
                          authorLogin      : 'neo-gemini-maryam',
                          baseSha          : mBase,
                          cwd              : multiRepo,
                          headSha          : mRebasedHead,
                          reviews          : [review('APPROVED', mHead, {login: 'reviewer'})]
                      });
                assert.equal(appMultiVerdict.code, 'STALE_APPROVAL_UNVERIFIABLE_DELTA',
                    `${orderLabel}: approved commit with two merge-bases MUST fail closed as unverifiable`);
                assert.ok(appMultiVerdict.detail.includes('2 merge-bases'),
                    `${orderLabel}: detail explains ambiguous approved merge-bases`);
                arms += 2
            }

            arms += 9
        }

        // CLI checks: strict vs --advisory, --summary-file, --roster, exit code 2, symlink entrypoint
        const ioDir       = tempDir('approval-cli-'),
              reviewsFile = join(ioDir, 'reviews.json'),
              truncFile   = join(ioDir, 'truncated.json'),
              summaryFile = join(ioDir, 'summary.md'),
              rosterFile  = join(ioDir, 'roster.mjs');

        writeFileSync(reviewsFile, JSON.stringify([review('APPROVED', approvedSha, {login: 'neo-opus-ada'})]));
        writeFileSync(truncFile, JSON.stringify({reviews: [review('APPROVED', approvedSha)], truncated: true}));
        writeFileSync(rosterFile, 'export const registryAgentLogins = () => ["neo-gemini-maryam"];\nexport const rosterEmailForLogin = l => l === "neo-gemini-maryam" ? "m@neomjs.com" : null;\n');

        const strictOut = [];
        const strictCode = await run([
            '--cwd', dir, '--head', docsPushSha, '--base', base0, '--reviews-file', reviewsFile,
            '--author-login', 'neo-gemini-maryam', '--author-association', 'MEMBER',
            '--json', '--summary-file', summaryFile
        ], {error: () => {}, out: line => strictOut.push(line)});

        assert.equal(strictCode, 1, 'CLI exits 1 on stale approval in strict mode');
        assert.equal(JSON.parse(strictOut.join('')).code, 'STALE_APPROVAL_CONTENT_CHANGED');

        const summaryText = readFileSync(summaryFile, 'utf8');
        assert.ok(summaryText.includes(WITHDRAWAL_REMINDER), 'stale summary carries withdrawal reminder with hold tokens');
        assert.ok(summaryText.includes('[MERGE_HOLD]') && summaryText.includes('[RE_REVIEW_HOLD]'));

        const advisoryCode = await run([
            '--cwd', dir, '--head', docsPushSha, '--base', base0, '--reviews-file', reviewsFile,
            '--author-login', 'neo-gemini-maryam', '--author-association', 'MEMBER',
            '--advisory', '--json'
        ], {error: () => {}, out: () => {}});
        assert.equal(advisoryCode, 0, 'CLI exits 0 on stale approval under --advisory');

        const rosterCode = await run([
            '--cwd', dir, '--head', genRebaseSha, '--base', baseCtx, '--reviews-file', reviewsFile,
            '--author-login', 'neo-gemini-maryam', '--author-association', 'NONE',
            '--roster', rosterFile, '--generated-paths', '["package-lock.json"]', '--json'
        ], {error: () => {}, out: () => {}});
        assert.equal(rosterCode, 0, 'CLI admits roster-member generated-path rebase');

        const truncAdvisoryCode = await run([
            '--cwd', dir, '--head', approvedSha, '--base', base0, '--reviews-file', truncFile,
            '--advisory', '--json'
        ], {error: () => {}, out: () => {}});
        assert.equal(truncAdvisoryCode, 2, 'CLI exits 2 on truncated reviews even with --advisory');

        assert.equal(await run(['--commits-file', reviewsFile, '--head', approvedSha, '--base', base0, '--reviews-file', reviewsFile], {error: () => {}, out: () => {}}), 2, 'removed --commits-file flag rejected with exit 2');
        assert.equal(await run(['--bogus'], {error: () => {}, out: () => {}}), 2, 'unknown flag exits 2');
        assert.equal(await run(['--head', 'not-a-sha', '--base', base0, '--reviews-file', reviewsFile], {error: () => {}, out: () => {}}), 2, 'invalid SHA exits 2');
        assert.equal(await run(['--head', approvedSha, '--base', base0, '--reviews-file', join(ioDir, 'missing.json')], {error: () => {}, out: () => {}}), 2, 'missing reviews file exits 2');
        assert.equal(await run(['--head', approvedSha, '--base', base0, '--reviews-file', reviewsFile, '--roster', join(ioDir, 'missing-roster.mjs')], {error: () => {}, out: () => {}}), 2, 'missing roster exits 2');

        const link = join(ioDir, 'linked-freshness.mjs');
        symlinkSync(GUARD, link);
        const symRes = spawnSync(process.execPath, [link, '--cwd', dir, '--head', docsPushSha, '--base', base0, '--reviews-file', reviewsFile, '--author-association', 'MEMBER'], {encoding: 'utf8'});
        assert.equal(symRes.status, 1, 'CLI runs properly through a symlinked bin entrypoint');
        arms += 14
    }

    // ── 5. Literal hold-token surfacing across active-moment surfaces ────────────────────────────
    {
        const
            skillMd        = readFileSync(join(root, '.agents/skills/pr-review/SKILL.md'), 'utf8'),
            circuitBreaker = readFileSync(join(root, '.agents/skills/pr-review/audits/review-cost-circuit-breaker.md'), 'utf8'),
            guide          = readFileSync(join(root, '.agents/skills/pr-review/references/pr-review-guide.md'), 'utf8'),
            sec92          = guide.slice(guide.indexOf('### 9.2 Withdrawing an approval'), guide.indexOf('## 10. Hand-off'));

        for (const [label, text] of [
            ['pr-review/SKILL.md', skillMd],
            ['review-cost-circuit-breaker.md', circuitBreaker],
            ['pr-review-guide.md §9.2', sec92],
            ['check-pr-review-body REMEDIES.COMMENT_ACTION_PACKET', REMEDIES.COMMENT_ACTION_PACKET]
        ]) {
            assert.ok(text.includes('[MERGE_HOLD]') && text.includes('[RE_REVIEW_HOLD]'),
                `${label} must surface literal [MERGE_HOLD] and [RE_REVIEW_HOLD] tokens`);
            arms++
        }
    }

    // ── 6. Packed tarball CLI and subpath export smoke test ──────────────────────────────────────
    {
        const listing = spawnSync('npm', ['pack', '--dry-run', '--json'], {cwd: root, encoding: 'utf8'});
        assert.equal(listing.status, 0, `npm pack --dry-run failed: ${listing.stderr}`);

        const files = JSON.parse(listing.stdout)[0].files.map(({path}) => path);
        assert.ok(files.includes('scripts/check-approval-freshness.mjs'), 'tarball ships check-approval-freshness.mjs');
        assert.ok(!files.includes('scripts/test-check-approval-freshness.mjs'), 'tarball excludes test-check-approval-freshness.mjs');

        const packDir = tempDir('approval-pack-'),
              packed  = spawnSync('npm', ['pack', '--silent', '--pack-destination', packDir], {cwd: root, encoding: 'utf8'});
        assert.equal(packed.status, 0, `npm pack failed: ${packed.stderr}`);

        const installDir = tempDir('approval-install-');
        writeFileSync(join(installDir, 'package.json'), JSON.stringify({name: 'freshness-fixture', private: true, type: 'module', version: '1.0.0'}));

        const installed = spawnSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', join(packDir, packed.stdout.trim().split('\n').pop())], {cwd: installDir, encoding: 'utf8'});
        assert.equal(installed.status, 0, `npm install failed: ${installed.stderr}`);

        const {base0, dir} = initRepo(),
              reviewsFile  = join(installDir, 'reviews.json');
        writeFileSync(reviewsFile, JSON.stringify([review('APPROVED', base0)]));

        const cliRun = spawnSync('npx', [
            '--no-install', 'neo-agent-skills-approval-freshness',
            '--cwd', dir, '--head', base0, '--base', base0, '--reviews-file', reviewsFile, '--json'
        ], {cwd: installDir, encoding: 'utf8'});
        assert.equal(cliRun.status, 0, `packed bin failed: ${cliRun.stderr}`);
        assert.equal(JSON.parse(cliRun.stdout).code, 'APPROVED_CURRENT', 'packed bin returns APPROVED_CURRENT');

        const exportCheck = spawnSync(process.execPath, [
            '--input-type=module', '-e',
            "import * as m from 'neo-agent-skills/approval-freshness'; const fns = ['judgeApprovalFreshness','resolveActiveApprovals','isTeamActor','formatStatusDescription','run']; if (!fns.every(k => typeof m[k] === 'function')) process.exit(1); process.stdout.write(String(fns.length));"
        ], {cwd: installDir, encoding: 'utf8'});
        assert.equal(exportCheck.status, 0, `subpath export failed: ${exportCheck.stderr}`);
        assert.equal(exportCheck.stdout, '5', 'subpath export exposes all 5 required functions');
        arms += 5
    }

    console.log(`check-approval-freshness: ${arms} contract arms green.`);
} finally {
    scratch.forEach(dir => rmSync(dir, {force: true, recursive: true}))
}
