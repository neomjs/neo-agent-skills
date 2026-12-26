#!/usr/bin/env node
/**
 * @summary Contract tests, real-Git replays, and packed-CLI verification for `scripts/check-approval-freshness.mjs`.
 *
 * Exercises pure unit classifiers (`isTeamActor`, `resolveActiveApprovals`, `classifyRangeDiff`,
 * `classifyRemergeDiff`, `formatStatusDescription`), real temporary Git repositories (working-tree and bare),
 * historical incident replays, team/outside rebase and merge boundaries, active-moment hold-token surfacing,
 * CLI exit codes, and the packed npm tarball binary/subpath export.
 *
 * Run: `node scripts/test-check-approval-freshness.mjs`
 */

import assert                                                                   from 'node:assert/strict';
import {execFileSync, spawnSync}                                                from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync}          from 'node:fs';
import {tmpdir}                                                                 from 'node:os';
import {dirname, join}                                                          from 'node:path';
import {fileURLToPath}                                                          from 'node:url';
import {REMEDIES}                                                               from './check-pr-review-body.mjs';
import {
    WITHDRAWAL_REMINDER,
    classifyRangeDiff,
    classifyRemergeDiff,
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
    git(dir, 'add', '.');
    git(dir, 'commit', '-qm', 'chore: initial base');

    return {base0: git(dir, 'rev-parse', 'HEAD'), dir, lines}
}

/** @summary Builds a GitHub REST-shaped review fixture. */
function review(state, commitId, {association = 'COLLABORATOR', id = 1, login = 'neo-opus-vega', submittedAt = '2026-12-20T10:00:00Z'} = {}) {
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

    // ── 2. resolveActiveApprovals ────────────────────────────────────────────────────────────────
    {
        const shaA = 'a'.repeat(40),
              shaB = 'b'.repeat(40);

        assert.deepEqual(resolveActiveApprovals([]).activeApprovals, [], 'empty reviews yields no active approval');
        assert.equal(resolveActiveApprovals({reviews: [review('APPROVED', shaA)], truncated: true}).truncated, true, 'truncated reviews flag preserved');

        // COMMENTED never supersedes APPROVED
        const withComment = resolveActiveApprovals([
            review('APPROVED', shaA, {id: 1, submittedAt: '2026-12-20T10:00:00Z'}),
            review('COMMENTED', shaB, {id: 2, submittedAt: '2026-12-20T11:00:00Z'})
        ]);
        assert.equal(withComment.activeApprovals.length, 1);
        assert.equal(withComment.newestApproval.commitId, shaA);

        // CHANGES_REQUESTED and DISMISSED supersede APPROVED
        assert.equal(resolveActiveApprovals([
            review('APPROVED', shaA, {id: 1, submittedAt: '2026-12-20T10:00:00Z'}),
            review('CHANGES_REQUESTED', shaB, {id: 2, submittedAt: '2026-12-20T11:00:00Z'})
        ]).activeApprovals.length, 0, 'CHANGES_REQUESTED supersedes APPROVED');

        assert.equal(resolveActiveApprovals([
            review('APPROVED', shaA, {id: 1, submittedAt: '2026-12-20T10:00:00Z'}),
            review('DISMISSED', shaA, {id: 2, submittedAt: '2026-12-20T11:00:00Z'})
        ]).activeApprovals.length, 0, 'DISMISSED supersedes APPROVED');

        // Out-of-order + same-timestamp id tie-break + case-insensitive login
        const ordered = resolveActiveApprovals([
            review('APPROVED', shaB, {id: 20, login: 'Neo-Opus-Vega', submittedAt: '2026-12-20T12:00:00Z'}),
            review('CHANGES_REQUESTED', shaA, {id: 10, login: 'neo-opus-vega', submittedAt: '2026-12-20T12:00:00Z'}),
            review('APPROVED', shaA, {id: 5, login: 'neo-gpt-euclid', submittedAt: '2026-12-20T09:00:00Z'})
        ]);
        assert.equal(ordered.activeApprovals.length, 2);
        assert.equal(ordered.newestApproval.commitId, shaB, 'newest approval picks highest (submitted_at, id)');
        assert.equal(ordered.newestApproval.reviewer, 'Neo-Opus-Vega');

        assert.throws(() => resolveActiveApprovals('bad'), TypeError);
        assert.throws(() => resolveActiveApprovals([null]), TypeError);
        arms += 8
    }

    // ── 3. classifyRangeDiff ─────────────────────────────────────────────────────────────────────
    {
        assert.equal(classifyRangeDiff('').clean, true, 'empty range-diff is clean');
        assert.equal(classifyRangeDiff('1:  1111111 = 1:  2222222 feat: same\n').clean, true, 'equal commit is clean');
        assert.equal(classifyRangeDiff('-:  ------- > 1:  2222222 feat: added\n').clean, false, 'added commit fails');
        assert.equal(classifyRangeDiff('1:  1111111 < -:  ------- feat: dropped\n').clean, false, 'dropped commit fails');

        // Shifted @@ + outer context lines (both 4-space git output and 3-space synthetic form)
        const shifted4 = [
            '1:  1111111 ! 1:  2222222 feat: shift',
            '    @@ Commit message',
            '      ## src.txt ##',
            '    -@@ src.txt: line-10',
            '    +@@ src.txt: line-15',
            '    - old context',
            '    + new context',
            '     -removed',
            '     +added'
        ].join('\n');
        assert.equal(classifyRangeDiff(shifted4).clean, true, '4-space shifted @@ and outer context are clean');

        const shifted3 = [
            '1:  1111111 ! 1:  2222222 feat: shift',
            '   @@ src.txt: line-10',
            '   -@@ -10,3 +10,3 @@',
            '   +@@ -14,3 +14,3 @@',
            '   - old context',
            '   + new context'
        ].join('\n');
        assert.equal(classifyRangeDiff(shifted3).clean, true, '3-space shifted @@ and outer context are clean');

        // Content mutations (++, +-, -+, --) must fail
        for (const mutatedLine of ['    ++smuggled', '    +-removed', '    -+replaced', '    --deleted', '   ++smuggled3']) {
            const bad = [
                '1:  1111111 ! 1:  2222222 feat: edit',
                '    @@ src.txt: line-10',
                mutatedLine
            ].join('\n');
            assert.equal(classifyRangeDiff(bad).clean, false, `content mutation ${mutatedLine.trim()} fails`);
            arms++
        }

        // Commit message, file header, rename, binary diffs must fail
        const msgDiff = [
            '1:  1111111 ! 1:  2222222 feat: reword',
            '    @@ Metadata',
            '      ## Commit message ##',
            '    -    old message',
            '    +    new message'
        ].join('\n');
        assert.equal(classifyRangeDiff(msgDiff).clean, false, 'commit message diff fails');

        const renameDiff = [
            '1:  1111111 ! 1:  2222222 feat: rename',
            '    @@ src.txt: line-10',
            '    +',
            '    + ## a.txt => b.txt ##'
        ].join('\n');
        assert.equal(classifyRangeDiff(renameDiff).clean, false, 'rename diff fails');

        const binDiff = [
            '1:  1111111 ! 1:  2222222 feat: binary',
            '    @@ src.txt: line-10',
            '     ',
            '    + ## img.bin (new) ##',
            '    + Binary files /dev/null and img.bin differ'
        ].join('\n');
        assert.equal(classifyRangeDiff(binDiff).clean, false, 'binary diff fails');

        // Generated-paths allowlist
        const genDiff = [
            '1:  1111111 ! 1:  2222222 feat: regen',
            '    @@ src.txt: line-10',
            '      ## package-lock.json ##',
            '     @@',
            '    -+"version": "1.0.0"',
            '    ++"version": "1.0.1"'
        ].join('\n');
        assert.equal(classifyRangeDiff(genDiff).clean, false, 'lockfile diff fails without --generated-paths');
        assert.equal(classifyRangeDiff(genDiff, {generatedPaths: ['package-lock.json']}).clean, true, 'lockfile diff passes with --generated-paths');
        arms += 11
    }

    // ── 4. classifyRemergeDiff ───────────────────────────────────────────────────────────────────
    {
        assert.equal(classifyRemergeDiff('').clean, true, 'empty remerge-diff is clean');
        assert.equal(classifyRemergeDiff('commit:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n').clean, true, 'clean merge commit is clean');

        const markersOnly = [
            'commit:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            'diff --git a/src.txt b/src.txt',
            'remerge CONFLICT (content): Merge conflict in src.txt',
            'index 1111111..2222222 100644',
            '--- a/src.txt',
            '+++ b/src.txt',
            '@@ -1,7 +1,4 @@',
            ' line-1',
            '-<<<<<<< HEAD',
            ' feat-line',
            '-=======',
            ' base-line',
            '->>>>>>> dev',
            ' line-2'
        ].join('\n');
        assert.equal(classifyRemergeDiff(markersOnly).clean, true, 'conflict-markers-only removal is clean');

        const smuggled = [
            'commit:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
            'diff --git a/b.txt b/b.txt',
            'index 1111111..2222222 100644',
            '--- a/b.txt',
            '+++ b/b.txt',
            '@@ -1,3 +1,3 @@',
            ' b1',
            '-b2',
            '+b2-smuggled',
            ' b3'
        ].join('\n');
        assert.equal(classifyRemergeDiff(smuggled).clean, false, 'smuggled merge edit fails');

        const droppedSide = markersOnly.replace(' base-line\n', '-base-line\n');
        assert.equal(classifyRemergeDiff(droppedSide).clean, false, 'dropping non-marker line in merge fails');

        const addedFile = [
            'commit:cccccccccccccccccccccccccccccccccccccccc',
            'diff --git a/sneaky.mjs b/sneaky.mjs',
            'new file mode 100644',
            '--- /dev/null',
            '+++ b/sneaky.mjs',
            '@@ -0,0 +1 @@',
            '+export const x = 1;'
        ].join('\n');
        assert.equal(classifyRemergeDiff(addedFile).clean, false, 'new file in merge fails');
        arms += 6
    }

    // ── 5. formatStatusDescription ───────────────────────────────────────────────────────────────
    {
        const head     = 'd05679b' + '1'.repeat(33),
              approved = 'bd92fdf' + '2'.repeat(33),
              longUser = 'a'.repeat(110);

        for (const code of [
            'NO_ACTIVE_APPROVAL',
            'APPROVED_CURRENT',
            'APPROVED_MECHANICAL_BASE_UPDATE',
            'APPROVED_MECHANICAL_MERGE',
            'STALE_APPROVAL_OUTSIDE_PUSH',
            'STALE_APPROVAL_CONTENT_CHANGED',
            'STALE_APPROVAL_MERGE_EDIT',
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

    // ── 6. Real Git repository tests: AC-1 replays + AC-2 + AC-3 + bare repo ─────────────────────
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

        // AC-1 & AC-3 replay: same-head body edit stays current (627a14b === 627a14b)
        {
            const verdict = judgeApprovalFreshness({
                authorAssociation: 'MEMBER',
                authorLogin      : 'neo-gemini-maryam',
                baseSha          : base0,
                cwd              : dir,
                headSha          : approvedSha,
                reviews          : [review('APPROVED', approvedSha, {login: 'neo-opus-vega'})]
            });

            assert.equal(verdict.code, 'APPROVED_CURRENT', 'AC-1/AC-3 replay (#18738): same-head body edit stays APPROVED_CURRENT');
            assert.equal(verdict.outcome, 'pass');
            assert.equal(verdict.conclusion, 'success');
            assert.ok(verdict.statusDescription.includes(approvedSha.slice(0, 7)));
            arms++
        }

        // AC-1 & AC-3 replay: post-approval docs-only commit push invalidates approval (bd92fdf -> d05679b)
        git(dir, 'checkout', '-qb', 'replay-72-docs', approvedSha);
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

            assert.equal(verdict.code, 'STALE_APPROVAL_CONTENT_CHANGED', 'AC-1/AC-3 replay (#72): docs-only commit push invalidates approval');
            assert.equal(verdict.outcome, 'stale');
            assert.equal(verdict.conclusion, 'neutral');
            assert.ok(verdict.statusDescription.includes(approvedSha.slice(0, 7)));
            assert.ok(verdict.statusDescription.includes(docsPushSha.slice(0, 7)));
            assert.ok(verdict.statusDescription.includes('@neo-opus-ada'));
            arms++
        }

        // AC-1 replay: multi-commit substantive push after approval invalidates approval (3cb4f24 -> a58ca22 -> d7e04ed)
        git(dir, 'checkout', '-qb', 'replay-18743', approvedSha);
        const push2Lines = [...featLines];
        push2Lines[20] = 'feat-line-21-followup-a58ca22';
        writeFileSync(join(dir, 'src.txt'), `${push2Lines.join('\n')}\n`, 'utf8');
        git(dir, 'commit', '-qam', 'fix: first post-approval push');
        const midPushSha = git(dir, 'rev-parse', 'HEAD');
        push2Lines[21] = 'feat-line-22-followup-d7e04ed';
        writeFileSync(join(dir, 'src.txt'), `${push2Lines.join('\n')}\n`, 'utf8');
        git(dir, 'commit', '-qam', 'fix: second post-approval push');
        const finalPushSha = git(dir, 'rev-parse', 'HEAD');
        {
            assert.notEqual(midPushSha, finalPushSha);
            const verdict = judgeApprovalFreshness({
                authorAssociation: 'COLLABORATOR',
                authorLogin      : 'neo-gpt-euclid',
                baseSha          : base0,
                cwd              : dir,
                headSha          : finalPushSha,
                reviews          : [review('APPROVED', approvedSha, {login: 'neo-opus-grace'})]
            });

            assert.equal(verdict.code, 'STALE_APPROVAL_CONTENT_CHANGED', 'AC-1 replay (#18743): multi-commit push after approval is stale');
            assert.equal(verdict.outcome, 'stale');
            assert.equal(verdict.conclusion, 'neutral');
            assert.ok(verdict.statusDescription.includes(approvedSha.slice(0, 7)));
            assert.ok(verdict.statusDescription.includes(finalPushSha.slice(0, 7)));
            assert.ok(verdict.statusDescription.includes('@neo-opus-grace'));
            arms++
        }

        // Advance dev cleanly without touching context -> clean '=' rebase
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
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'AC-2: clean team rebase stays fresh');

        // Outside author doing the exact same clean rebase MUST invalidate
        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'FIRST_TIME_CONTRIBUTOR',
            authorLogin      : 'outside-dev',
            baseSha          : baseClean,
            cwd              : dir,
            headSha          : cleanRebaseSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'STALE_APPROVAL_OUTSIDE_PUSH', 'AC-2: outside-author rebase invalidates approval');

        // Missing authorAssociation fails closed to outside
        assert.equal(judgeApprovalFreshness({
            authorLogin: 'unknown-dev',
            baseSha    : baseClean,
            cwd        : dir,
            headSha    : cleanRebaseSha,
            reviews    : [review('APPROVED', approvedSha)]
        }).code, 'STALE_APPROVAL_OUTSIDE_PUSH', 'AC-2: missing authorAssociation fails closed to outside');
        arms += 3;

        // Advance dev modifying top lines + adjacent context line (line 18) -> '!' context-shift rebase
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
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'AC-2: team rebase with shifted @@ and context lines stays fresh');

        // Generated-file change during rebase: allowed only when declared in --generated-paths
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
        }).code, 'STALE_APPROVAL_CONTENT_CHANGED', 'AC-2: lockfile change during rebase fails without generatedPaths');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseCtx,
            cwd              : dir,
            generatedPaths   : ['package-lock.json'],
            headSha          : genRebaseSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'AC-2: lockfile change during rebase passes with generatedPaths');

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
            headSha          : contentEditRebaseSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'STALE_APPROVAL_CONTENT_CHANGED', 'AC-2: content edit during rebase invalidates approval');

        // Commit-message edit during rebase MUST invalidate
        git(dir, 'checkout', '-qb', 'rebase-msg-edit', ctxRebaseSha);
        git(dir, 'commit', '--amend', '-qm', 'feat: core implementation (reworded)');
        const msgEditSha = git(dir, 'rev-parse', 'HEAD');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseCtx,
            cwd              : dir,
            headSha          : msgEditSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'STALE_APPROVAL_CONTENT_CHANGED', 'AC-2: commit message edit during rebase invalidates approval');

        // Binary edit blind spot: editing an already-changed binary file during rebase MUST invalidate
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
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'AC-2: unchanged binary asset across rebase stays fresh');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseClean,
            cwd              : dir,
            headSha          : smuggledBinRebaseSha,
            reviews          : [review('APPROVED', approvedBinSha)]
        }).code, 'STALE_APPROVAL_CONTENT_CHANGED', 'AC-2: modified binary blob during rebase invalidates despite range-diff =');
        arms += 7;

        // Clean base merge into approved branch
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
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'AC-2: clean team base merge stays fresh');

        // Outside-author PR with team-authored clean 2-parent base merge (including web-flow committer)
        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'FIRST_TIME_CONTRIBUTOR',
            authorLogin      : 'outside-dev',
            baseSha          : baseCtx,
            commits          : [{author: {login: 'tobiu'}, committer: {login: 'web-flow'}, sha: cleanMergeSha}],
            cwd              : dir,
            headSha          : cleanMergeSha,
            reviews          : [review('APPROVED', approvedSha, {association: 'OWNER', login: 'tobiu'})]
        }).code, 'APPROVED_MECHANICAL_MERGE', 'AC-2: maintainer-authored clean base merge on outside PR stays fresh');

        // Outside-author PR with team-authored merge proven via roster
        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'NONE',
            authorLogin      : 'outside-dev',
            baseSha          : baseCtx,
            commits          : [{author: {login: 'neo-gemini-maryam'}, committer: {login: 'neo-gemini-maryam'}, sha: cleanMergeSha}],
            cwd              : dir,
            headSha          : cleanMergeSha,
            reviews          : [review('APPROVED', approvedSha, {association: 'COLLABORATOR', login: 'neo-opus-vega'})],
            team             : new Set(['neo-gemini-maryam'])
        }).code, 'APPROVED_MECHANICAL_MERGE', 'AC-2: roster-authored clean base merge on outside PR stays fresh');

        // Outside-author PR with outside-authored clean base merge -> stale
        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'FIRST_TIME_CONTRIBUTOR',
            authorLogin      : 'outside-dev',
            baseSha          : baseCtx,
            commits          : [{author: {login: 'outside-dev'}, committer: {login: 'outside-dev'}, sha: cleanMergeSha}],
            cwd              : dir,
            headSha          : cleanMergeSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'STALE_APPROVAL_OUTSIDE_PUSH', 'AC-2: outside-authored merge invalidates approval');

        // Outside-author PR with spoofed author + non-team committer -> stale
        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'FIRST_TIME_CONTRIBUTOR',
            authorLogin      : 'outside-dev',
            baseSha          : baseCtx,
            commits          : [{author: {login: 'tobiu'}, committer: {login: 'outside-dev'}, sha: cleanMergeSha}],
            cwd              : dir,
            headSha          : cleanMergeSha,
            reviews          : [review('APPROVED', approvedSha, {association: 'OWNER', login: 'tobiu'})]
        }).code, 'STALE_APPROVAL_OUTSIDE_PUSH', 'AC-2: spoofed author with non-team committer fails closed');

        // Outside-author PR with missing commits metadata -> stale
        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'FIRST_TIME_CONTRIBUTOR',
            authorLogin      : 'outside-dev',
            baseSha          : baseCtx,
            cwd              : dir,
            headSha          : cleanMergeSha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'STALE_APPROVAL_OUTSIDE_PUSH', 'AC-2: outside merge without commit metadata fails closed');
        arms += 6;

        // Smuggled edit inside merge commit (Euclid merge-edit control)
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
        }).code, 'STALE_APPROVAL_MERGE_EDIT', 'AC-2: smuggled edit inside team merge commit caught by remerge-diff');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'FIRST_TIME_CONTRIBUTOR',
            authorLogin      : 'outside-dev',
            baseSha          : baseCtx,
            commits          : [{author: {login: 'tobiu'}, committer: {login: 'tobiu'}, sha: smuggledMergeSha}],
            cwd              : dir,
            headSha          : smuggledMergeSha,
            reviews          : [review('APPROVED', approvedSha, {association: 'OWNER', login: 'tobiu'})]
        }).code, 'STALE_APPROVAL_MERGE_EDIT', 'AC-2: smuggled edit inside maintainer merge on outside PR caught by remerge-diff');

        // Conflict-marker-only merge resolution vs dropping a line in conflict resolution
        git(dir, 'checkout', '-q', 'dev');
        const conflictBaseLines = [...devCtxLines];
        conflictBaseLines[3 + 19] = 'dev-conflict-line-20';
        writeFileSync(join(dir, 'src.txt'), `${conflictBaseLines.join('\n')}\n`, 'utf8');
        git(dir, 'commit', '-qam', 'chore: dev touches line 20');
        const baseConflict = git(dir, 'rev-parse', 'HEAD');

        git(dir, 'checkout', '-qb', 'merge-markers-only', approvedSha);
        const conflictMerge = spawnSync('git', ['merge', '--no-edit', baseConflict], {cwd: dir, encoding: 'utf8'});
        assert.notEqual(conflictMerge.status, 0, 'fixture must produce a real merge conflict');
        const conflictedText = readFileSync(join(dir, 'src.txt'), 'utf8'),
              markersStripped = conflictedText.split('\n').filter(line => !/^(?:<{7}|={7}|>{7})/.test(line)).join('\n');
        writeFileSync(join(dir, 'src.txt'), markersStripped, 'utf8');
        git(dir, 'add', 'src.txt');
        git(dir, 'commit', '--no-edit');
        const markersOnlySha = git(dir, 'rev-parse', 'HEAD');

        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseConflict,
            cwd              : dir,
            headSha          : markersOnlySha,
            reviews          : [review('APPROVED', approvedSha)]
        }).code, 'APPROVED_MECHANICAL_BASE_UPDATE', 'AC-2: conflict-markers-only merge resolution stays fresh');

        // Unreachable approved SHA -> STALE_APPROVAL_UNVERIFIABLE_DELTA
        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : baseClean,
            cwd              : dir,
            headSha          : cleanRebaseSha,
            reviews          : [review('APPROVED', 'deadbeef'.repeat(5))]
        }).code, 'STALE_APPROVAL_UNVERIFIABLE_DELTA', 'AC-2: unreachable approved SHA fails closed');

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
        }).code, 'NO_ACTIVE_APPROVAL', 'AC-2: superseded approval yields NO_ACTIVE_APPROVAL');

        // Truncated reviews -> REVIEWS_TRUNCATED
        assert.equal(judgeApprovalFreshness({
            authorAssociation: 'MEMBER',
            authorLogin      : 'neo-gemini-maryam',
            baseSha          : base0,
            cwd              : dir,
            headSha          : approvedSha,
            reviews          : {reviews: [review('APPROVED', approvedSha)], truncated: true}
        }).code, 'REVIEWS_TRUNCATED', 'AC-2: truncated reviews fails closed');

        // Bare git repository check (Layer 2 pull_request_target runtime model)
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
        }).code, 'STALE_APPROVAL_MERGE_EDIT', 'bare repo catches smuggled merge edit without any working tree');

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
        assert.ok(summaryText.includes(WITHDRAWAL_REMINDER), 'AC-5: stale summary carries withdrawal reminder with hold tokens');
        assert.ok(summaryText.includes('[MERGE_HOLD]') && summaryText.includes('[RE_REVIEW_HOLD]'));

        const advisoryCode = await run([
            '--cwd', dir, '--head', docsPushSha, '--base', base0, '--reviews-file', reviewsFile,
            '--author-login', 'neo-gemini-maryam', '--author-association', 'MEMBER',
            '--advisory', '--json'
        ], {error: () => {}, out: () => {}});
        assert.equal(advisoryCode, 0, 'CLI exits 0 on stale approval under --advisory');

        const rosterCode = await run([
            '--cwd', dir, '--head', cleanRebaseSha, '--base', baseClean, '--reviews-file', reviewsFile,
            '--author-login', 'neo-gemini-maryam', '--author-association', 'NONE',
            '--roster', rosterFile, '--json'
        ], {error: () => {}, out: () => {}});
        assert.equal(rosterCode, 0, 'CLI admits roster-member mechanical rebase');

        const truncAdvisoryCode = await run([
            '--cwd', dir, '--head', approvedSha, '--base', base0, '--reviews-file', truncFile,
            '--advisory', '--json'
        ], {error: () => {}, out: () => {}});
        assert.equal(truncAdvisoryCode, 2, 'CLI exits 2 on truncated reviews even with --advisory');

        assert.equal(await run(['--bogus'], {error: () => {}, out: () => {}}), 2, 'unknown flag exits 2');
        assert.equal(await run(['--head', 'not-a-sha', '--base', base0, '--reviews-file', reviewsFile], {error: () => {}, out: () => {}}), 2, 'invalid SHA exits 2');
        assert.equal(await run(['--head', approvedSha, '--base', base0, '--reviews-file', join(ioDir, 'missing.json')], {error: () => {}, out: () => {}}), 2, 'missing reviews file exits 2');
        assert.equal(await run(['--head', approvedSha, '--base', base0, '--reviews-file', reviewsFile, '--roster', join(ioDir, 'missing-roster.mjs')], {error: () => {}, out: () => {}}), 2, 'missing roster exits 2');

        const link = join(ioDir, 'linked-freshness.mjs');
        symlinkSync(GUARD, link);
        const symRes = spawnSync(process.execPath, [link, '--cwd', dir, '--head', docsPushSha, '--base', base0, '--reviews-file', reviewsFile, '--author-association', 'MEMBER'], {encoding: 'utf8'});
        assert.equal(symRes.status, 1, 'CLI runs properly through a symlinked bin entrypoint');
        arms += 17
    }

    // ── 7. AC-5 literal hold-token surfacing across active-moment surfaces ───────────────────────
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
                `AC-5: ${label} must surface literal [MERGE_HOLD] and [RE_REVIEW_HOLD] tokens`);
            arms++
        }
    }

    // ── 8. Packed tarball CLI and subpath export smoke test ──────────────────────────────────────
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
            "import * as m from 'neo-agent-skills/approval-freshness'; const fns = ['judgeApprovalFreshness','resolveActiveApprovals','classifyRangeDiff','classifyRemergeDiff','isTeamActor','formatStatusDescription','run']; if (!fns.every(k => typeof m[k] === 'function')) process.exit(1); process.stdout.write(String(fns.length));"
        ], {cwd: installDir, encoding: 'utf8'});
        assert.equal(exportCheck.status, 0, `subpath export failed: ${exportCheck.stderr}`);
        assert.equal(exportCheck.stdout, '7', 'subpath export exposes all 7 required functions');
        arms += 5
    }

    console.log(`check-approval-freshness: ${arms} contract arms green.`);
} finally {
    scratch.forEach(dir => rmSync(dir, {force: true, recursive: true}))
}
