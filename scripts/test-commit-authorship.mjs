#!/usr/bin/env node
/**
 * @summary Contract checks for the commit-authorship guard, run against real commits in a disposable repository.
 *
 * The operator's identity comes from a stand-in global config (`GIT_CONFIG_GLOBAL`), so no arm reads or writes the real
 * one; inherited `GIT_*` variables are dropped and `NEO_AGENT_IDENTITY` is cleared so the seat running these arms cannot make the main checkout look agent-owned.
 * The team roster is a fixture module with two seats on `team.example`.
 */

import assert                                                                      from 'node:assert/strict';
import {execFileSync, spawnSync}                                                   from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir}                                                                    from 'node:os';
import {dirname, join}                                                             from 'node:path';
import {after, afterEach, before, describe, it}                                    from 'node:test';
import {fileURLToPath}                                                             from 'node:url';
import {findClosingExpressions, findUnknownCoAuthors, pendingRanges, teamFromRoster} from './check-commit-authorship.mjs';

const
    here     = dirname(fileURLToPath(import.meta.url)),
    GUARD    = join(here, 'check-commit-authorship.mjs'),
    OPERATOR = 'operator@home.example';

describe('check-commit-authorship', () => {
    let root, repo, worktree, roster, env, base;

    const git = (cwd, ...args) => execFileSync('git', args, {cwd, encoding: 'utf8', env}).trim();

    /**
     * @summary Commits on top of `base` in `cwd`, and returns its sha. `author` is `Name <address>`, or null for the
     * checkout's own identity.
     * @returns {String}
     */
    const commit = (cwd, author, message) => {
        git(cwd, 'checkout', '-q', '--detach', base);
        git(cwd, 'commit', '-q', '--allow-empty', '-m', message, ...(author ? ['--author', author] : []));

        return git(cwd, 'rev-parse', 'HEAD')
    };

    /**
     * @summary Runs the guard over `base..sha`: as the pre-push hook would (the ref tuple on stdin), or in CI (`--base`).
     * @returns {{status: Number, output: String}}
     */
    const guard = (cwd, sha, args = [], {ci = false, script = GUARD} = {}) => {
        const {status, stdout, stderr} = spawnSync(process.execPath, [script, ...args, ...(ci ? ['--base', base] : [])], {
            cwd,
            encoding: 'utf8',
            env,
            input   : ci ? '' : `refs/heads/lane ${sha} refs/heads/lane ${base}\n`
        });

        return {status, output: stdout + stderr}
    };

    before(() => {
        root     = mkdtempSync(join(tmpdir(), 'check-commit-authorship-'));
        repo     = join(root, 'repo');
        worktree = join(root, 'worktree');
        roster   = join(root, 'roster.mjs');
        env      = {
            ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
            GIT_CONFIG_GLOBAL  : join(root, 'global.gitconfig'),
            GIT_CONFIG_NOSYSTEM: '1',
            NEO_AGENT_IDENTITY : ''
        };

        try {
            writeFileSync(env.GIT_CONFIG_GLOBAL, `[user]\n\tname = Operator\n\temail = ${OPERATOR}\n`);
            writeFileSync(roster, `const EMAIL = {'@seat-one': 'seat-one@team.example', '@seat-two': 'seat-two@team.example'};
export const registryAgentLogins = () => Object.keys(EMAIL);
export const rosterEmailForLogin = login => EMAIL[login?.startsWith('@') ? login : \`@\${login}\`] ?? null;
`);

            git(root, 'init', '-q', '-b', 'dev', repo);
            git(repo, 'commit', '-q', '--allow-empty', '-m', 'base');
            base = git(repo, 'rev-parse', 'HEAD');
            git(repo, 'worktree', 'add', '-q', '--detach', worktree, base)
        } catch (err) {
            rmSync(root, {recursive: true, force: true});
            root = null;
            throw err
        }
    });

    after(() => {
        if (root) {
            rmSync(root, {recursive: true, force: true})
        }
    });

    describe('operator identity check', () => {
        it('refuses a linked worktree commit authored as the operator, with or without a roster', () => {
            const leaked = commit(worktree, null, 'resolved to the global identity');

            assert.equal(git(worktree, 'log', '-1', '--format=%ae'), OPERATOR, 'the fixture reproduces the leak');

            const refused = guard(worktree, leaked);

            assert.equal(refused.status, 1, 'from a linked worktree, a commit authored as the operator is refused');
            assert.match(refused.output, /authored as the operator from an agent checkout/);
            assert.equal(guard(worktree, leaked, ['--roster', roster]).status, 1, 'a roster changes nothing about this check')
        });

        it('allows the same operator-authored commit from the main checkout', () => {
            const leaked = commit(worktree, null, 'resolved to the global identity');

            assert.equal(guard(repo, leaked).status, 0, 'the same commit from the main checkout is the operator\'s own')
        })
    });

    describe('co-author trailer check with team roster', () => {
        it('refuses an agent-authored commit crediting an address no seat owns', () => {
            const credits = commit(repo, 'Seat One <seat-one@team.example>', 'work\n\nCo-Authored-By: A Person <person@elsewhere.example>');
            const refused = guard(repo, credits, ['--roster', roster]);

            assert.equal(refused.status, 1, 'an agent-authored commit may not credit an address no seat owns');
            assert.match(refused.output, /person@elsewhere\.example/)
        });

        it('treats another contributor\'s ghost-team trailer as advice, never a block', () => {
            const ghost   = commit(repo, 'Outside <outside@else.example>', 'work\n\nCo-Authored-By: Ghost <ghost@team.example>');
            const advised = guard(repo, ghost, ['--roster', roster]);

            assert.equal(advised.status, 0, 'another contributor\'s trailer is advice, never a block');
            assert.match(advised.output, /ghost@team\.example/)
        });

        it('passes when a seat credits another seat', () => {
            const seatPair = commit(repo, 'Seat One <seat-one@team.example>', 'work\n\nCo-Authored-By: Seat Two <seat-two@team.example>');

            assert.equal(guard(repo, seatPair, ['--roster', roster]).status, 0, 'a seat crediting a seat passes')
        });

        it('skips trailer enforcement without a roster, notes it in CI, and still runs the operator check', () => {
            const credits = commit(repo, 'Seat One <seat-one@team.example>', 'work\n\nCo-Authored-By: A Person <person@elsewhere.example>');

            assert.equal(guard(repo, credits).status, 0, 'without a roster no trailer is checked');
            assert.match(guard(repo, credits, [], {ci: true}).output, /no team roster supplied/, 'and CI says so');
            assert.equal(guard(worktree, commit(worktree, null, 'leak again')).status, 1, 'while the operator check runs on')
        })
    });

    describe('authenticated PR author lane attribution', () => {
        it('does not treat a forged non-team author as agent-authored without --author-login', () => {
            const forged = commit(repo, 'Forged <forged@else.example>', 'work\n\nCo-Authored-By: A Person <person@elsewhere.example>');

            assert.equal(guard(repo, forged, ['--roster', roster], {ci: true}).status, 0,
                'judged by its forged author alone, the commit is not agent-authored')
        });

        it('treats a commit opened by a team seat as agent-authored regardless of commit author', () => {
            const forged = commit(repo, 'Forged <forged@else.example>', 'work\n\nCo-Authored-By: A Person <person@elsewhere.example>');

            assert.equal(guard(repo, forged, ['--roster', roster, '--author-login', 'seat-one'], {ci: true}).status, 1,
                'opened by a seat, it is, whatever its author field claims')
        });

        it('does not inspect a commit opened by someone outside the team', () => {
            const forged = commit(repo, 'Forged <forged@else.example>', 'work\n\nCo-Authored-By: A Person <person@elsewhere.example>');

            assert.equal(guard(repo, forged, ['--roster', roster, '--author-login', 'somebody'], {ci: true}).status, 0,
                'opened by someone outside the team, it is not inspected')
        })
    });

    describe('unreadable roster and symlinked bin entrypoint', () => {
        it('fails closed when the caller names an unreadable team roster', () => {
            const missing = guard(repo, base, ['--roster', join(root, 'absent.mjs')], {ci: true});

            assert.equal(missing.status, 1);
            assert.match(missing.output, /cannot read the team roster/)
        });

        it('still runs the guard when invoked through a symlink', t => {
            const linkDir = mkdtempSync(join(tmpdir(), 'check-commit-authorship-link-'));
            const link    = join(linkDir, 'neo-agent-skills-commit-authorship');
            t.after(() => rmSync(linkDir, {recursive: true, force: true}));

            symlinkSync(GUARD, link);
            assert.equal(guard(repo, base, ['--roster', join(root, 'absent.mjs')], {ci: true, script: link}).status, 1,
                'invoked through a symlink, the installed `bin` shape, the guard still runs')
        })
    });

    describe('new branches, non-dev trunks, and rebased pushes', () => {
        const zero = '0'.repeat(40);

        /**
         * @summary Creates a disposable bare main-trunk origin and clone for new-branch and rebase tests.
         * @param {Object} t Test context from `node:test`.
         */
        function createMainTrunkFixture(t) {
            const
                dir    = mkdtempSync(join(tmpdir(), 'check-commit-authorship-remote-')),
                origin = join(dir, 'origin.git'),
                clone  = join(dir, 'clone'),
                pinned = {...env, NEO_AGENT_IDENTITY: 'seat-one'},
                push   = (cwd, sha, args = [], remoteSha = zero) => {
                    const {status, stdout, stderr} = spawnSync(process.execPath, [GUARD, ...args], {
                        cwd,
                        encoding: 'utf8',
                        env     : pinned,
                        input   : `refs/heads/feature ${sha} refs/heads/feature ${remoteSha}\n`
                    });

                    return {status, output: stdout + stderr}
                };

            t.after(() => rmSync(dir, {recursive: true, force: true}));

            // A `main` trunk and no `dev`: the clone's only remote-tracking refs are origin/main and origin/HEAD
            git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
            git(repo, 'push', '-q', origin, `${base}:refs/heads/main`);
            git(dir, 'clone', '-q', origin, clone);

            return {origin, clone, push}
        }

        /**
         * @summary Creates a lane branch rebased onto an upstream operator commit on main.
         * @param {Object} t Test context from `node:test`.
         */
        function createRebasedLaneFixture(t) {
            const {origin, clone, push} = createMainTrunkFixture(t);

            git(clone, 'checkout', '-q', '-b', 'lane', 'origin/main');
            writeFileSync(join(clone, 'lane.txt'), 'lane\n');
            git(clone, 'add', 'lane.txt');
            git(clone, 'commit', '-q', '--author', 'Seat One <seat-one@team.example>', '-m', 'lane work');
            git(clone, 'push', '-q', 'origin', 'lane');

            const oldHead = git(clone, 'rev-parse', 'HEAD');
            const onMain  = commit(repo, null, 'the operator lands on main');

            git(repo, 'push', '-q', origin, `${onMain}:refs/heads/main`);
            git(clone, 'fetch', '-q', 'origin');
            git(clone, 'rebase', '-q', 'origin/main');

            const newHead = git(clone, 'rev-parse', 'HEAD');

            assert.equal(spawnSync('git', ['merge-base', '--is-ancestor', oldHead, newHead], {cwd: clone, env}).status, 1, 'the fixture rebased');

            return {clone, push, oldHead, onMain, newHead}
        }

        it('refuses operator identity and off-team trailer on a new main-trunk branch with no dev ref', t => {
            const {clone, push} = createMainTrunkFixture(t);

            git(clone, 'commit', '-q', '--allow-empty', '-m', 'feature\n\nCo-Authored-By: A Person <person@elsewhere.example>');

            const leaked = git(clone, 'rev-parse', 'HEAD');

            assert.equal(git(clone, 'for-each-ref', '--format=%(refname)', 'refs/remotes/origin/dev'), '', 'the trunk is not dev');

            const operatorOnly = push(clone, leaked);

            assert.equal(operatorOnly.status, 1, 'with no roster, the operator identity on a new main-trunk branch is refused');
            assert.match(operatorOnly.output, /authored as the operator from an agent checkout/);

            const withRoster = push(clone, leaked, ['--roster', roster]);

            assert.equal(withRoster.status, 1, 'with the roster, its off-team trailer is refused too');
            assert.match(withRoster.output, /person@elsewhere\.example/)
        });

        it('passes a new branch pointing at a commit the remote has already seen', t => {
            const {clone, push} = createMainTrunkFixture(t);

            assert.equal(push(clone, base).status, 0, 'a new branch the remote has already seen sends nothing new')
        });

        it('refuses a new branch with no remote-tracking ref and an unreadable remote sha', t => {
            const {clone, push} = createMainTrunkFixture(t);

            git(clone, 'commit', '-q', '--allow-empty', '-m', 'feature');

            const leaked  = git(clone, 'rev-parse', 'HEAD');
            const noBasis = push(worktree, commit(worktree, null, 'no remote at all'));

            assert.equal(noBasis.status, 1, 'with no remote-tracking ref, a new branch has no basis');
            assert.match(noBasis.output, /no remote-tracking ref/);

            const unreadable = push(clone, leaked, [], 'f'.repeat(40));

            assert.equal(unreadable.status, 1, 'a remote sha this clone does not have cannot be read');
            assert.match(unreadable.output, /cannot read the pushed commits/)
        });

        it('does not answer for upstream operator commits after rebasing a branch onto main', t => {
            const {clone, push, oldHead, newHead} = createRebasedLaneFixture(t);
            const rebased                         = push(clone, newHead, [], oldHead);

            assert.equal(rebased.status, 0, `a rebased branch does not answer for the upstream commits it moved onto\n${rebased.output}`)
        });

        it('still refuses an operator commit added by the lane after rebase and on fast-forward', t => {
            const {clone, push, oldHead, onMain, newHead} = createRebasedLaneFixture(t);

            git(clone, 'commit', '-q', '--allow-empty', '-m', 'the operator on the lane');

            const
                onLane      = git(clone, 'rev-parse', 'HEAD'),
                afterRebase = push(clone, onLane, [], oldHead);

            assert.equal(afterRebase.status, 1, 'an operator commit the rebased branch adds is refused');
            assert.ok(afterRebase.output.includes(onLane.slice(0, 10)) && !afterRebase.output.includes(onMain.slice(0, 10)),
                `the refusal names the lane's commit, never main's\n${afterRebase.output}`);

            git(clone, 'push', '-q', '-f', 'origin', `${newHead}:refs/heads/lane`);
            git(clone, 'fetch', '-q', 'origin');

            assert.equal(push(clone, onLane, [], newHead).status, 1, 'on a fast-forward too')
        })
    });

    describe('pure helpers', () => {
        it('builds team domains and agent login matching from a roster module', async () => {
            const team = teamFromRoster(await import(new URL(`file://${roster}`).href));

            assert.equal(teamFromRoster(null), null);
            assert.deepEqual([...team.domains], ['team.example'], 'the team\'s domains are its seats\' domains');
            assert.equal(team.isAgentLogin('@seat-two'), true);
            assert.equal(team.isAgentLogin(''), false);
            assert.deepEqual(findUnknownCoAuthors({team}), [])
        });

        it('computes pendingRanges for 40-char and 64-char ref updates, deletions, empty stdin, and explicit base', () => {
            const zero = '0'.repeat(40);

            assert.deepEqual(pendingRanges(`refs/heads/a ${'a'.repeat(40)} refs/heads/a ${zero}\n`), [`${'a'.repeat(40)} --not --remotes`],
                'a new remote branch is measured against what no remote-tracking ref has seen');
            assert.deepEqual(pendingRanges(`refs/heads/a ${'a'.repeat(40)} refs/heads/a ${'b'.repeat(40)}\n`), [`${'b'.repeat(40)}..${'a'.repeat(40)} --not --remotes`],
                'a branch the remote has is measured from its remote sha, less what any remote-tracking ref has seen');
            assert.deepEqual(pendingRanges(`refs/heads/a ${zero} refs/heads/a ${'b'.repeat(40)}\n`), [], 'a deletion sends nothing');
            assert.deepEqual(pendingRanges(''), ['HEAD --not --remotes'], 'no payload scans the unpushed commits, never nothing');
            assert.deepEqual(pendingRanges('', 'abc'), ['abc..HEAD']);
            assert.deepEqual(pendingRanges(`refs/heads/a ${'a'.repeat(64)} refs/heads/a ${'0'.repeat(64)}`),
                [`${'a'.repeat(64)} --not --remotes`], 'the zero sentinel follows the validated object-name width');
            assert.deepEqual(pendingRanges(`refs/heads/a ${'0'.repeat(64)} refs/heads/a ${'b'.repeat(64)}`), [],
                'a 64-digit deletion sends no range')
        });

        it('rejects option-like revisions, wrong field counts, and non-hex object names in pendingRanges', () => {
            const zero = '0'.repeat(40);

            for (const revision of ['--all', '-n1', 'HEAD --all', 'HEAD\u0000']) {
                assert.throws(() => pendingRanges('', revision), /revision/, 'a revision cannot add Git options')
            }

            assert.throws(() => pendingRanges(`refs/heads/a ${base} refs/heads/a ${zero} extra`), /four fields/);
            assert.throws(() => pendingRanges(`refs/heads/a ^HEAD refs/heads/a ${zero}`), /hexadecimal/)
        });

        it('parses malformed, folded, overlapping, and multiline Co-Authored-By trailers', async () => {
            const team      = teamFromRoster(await import(new URL(`file://${roster}`).href));
            const addresses = body => findUnknownCoAuthors({team, agentLane: true, commits: [{body}]}).map(row => row.email);

            assert.deepEqual(addresses('Co-Authored-By: <unknown<person@else.example>'), ['unknown<person@else.example'],
                'a malformed inner opening never turns an unknown address into a known seat');
            assert.deepEqual(addresses('co-authored-by: Name <bad> suffix <person@else.example>'), ['person@else.example']);
            assert.deepEqual(addresses('Co-Authored-By:\n  Name <person@else.example>'), ['person@else.example']);
            assert.deepEqual(addresses('co-authored-by:\nco-authored-by:<bad><>'), [],
                'a prefix overlapping the next line cannot reuse that line\'s advanced closer cursor');
            assert.deepEqual(addresses('Co-Authored-By: <person\n@else.example>\nCo-Authored-By: <seat-two@team.example>'),
                ['person\n@else.example'], 'multiline captures and later known-seat trailers retain their policy')
        });

        it('finishes malformed angle runs within the isolated process deadline', () => {
            const bounded = spawnSync(process.execPath, ['--input-type=module', '--eval', `
                import {findUnknownCoAuthors} from ${JSON.stringify(new URL('./check-commit-authorship.mjs', import.meta.url).href)};
                const team = {emails: new Set(), domains: new Set()};
                const body = 'co-authored-by:<' + '<='.repeat(64000);
                if (findUnknownCoAuthors({team, agentLane: true, commits: [{body}]}).length) process.exit(1);
            `], {encoding: 'utf8', timeout: 2000});

            assert.equal(bounded.error, undefined, 'malformed angle runs finish within the isolated deadline');
            assert.equal(bounded.status, 0, bounded.stderr)
        })
    });

    describe('caller text stays data', () => {
        it('refuses shell-bearing, option-like, range, and non-commit --base values without side effects', t => {
            git(repo, 'checkout', '-q', '--detach', base);

            const
                markerDir  = mkdtempSync(join(tmpdir(), 'check-commit-authorship-marker-')),
                marker     = join(markerDir, 'unexpected-shell-effect'),
                sideEffect = `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'unexpected')`,
                injected   = `${base}; ${process.execPath} -e ${JSON.stringify(sideEffect)} #`,
                read       = value => spawnSync(process.execPath, [GUARD, '--roster', roster, '--base', value],
                    {cwd: repo, encoding: 'utf8', env, timeout: 2000});

            t.after(() => rmSync(markerDir, {recursive: true, force: true}));

            assert.equal(read(injected).status, 1, 'a shell-bearing base is a refused read');
            assert.equal(existsSync(marker), false, 'caller text executed no side effect');
            assert.equal(read('--all').status, 1, 'an option-like base cannot widen the read');
            assert.equal(read('HEAD..HEAD').status, 1, 'a range cannot stand in for the one CI base commit');
            assert.equal(read('HEAD:lane.txt').status, 1, 'a non-commit object cannot stand in for the CI base');
            assert.equal(read('HEAD;literal').status, 1, 'metacharacters without whitespace reach only Git as literal data');
            assert.equal(existsSync(marker), false);
            assert.equal(read(base).status, 0, 'the valid commit range remains readable')
        })
    });

    describe('commit messages never close issues', () => {
        // CI reads `base..HEAD`, so each CI arm first moves HEAD onto the commit it judges
        const ciAt = (sha, args = []) => {
            git(repo, 'checkout', '-q', '--detach', sha);
            return guard(repo, sha, args, {ci: true})
        };

        afterEach(() => {
            git(repo, 'checkout', '-q', '--detach', base)
        });

        it('refuses a noun "fix" before an issue number at the hook and in CI without a roster', () => {
            const noun    = commit(repo, null, 'docs(roadmap): carry the regression fix #7 (#9)');
            const refused = guard(repo, noun);

            assert.equal(refused.status, 1, 'a noun "fix" before an issue number closes that issue: refused at the hook');
            assert.match(refused.output, /fix #7/, 'the refusal names the expression');
            assert.equal(ciAt(noun).status, 1, 'and in CI, with no roster')
        });

        it('refuses a past-tense closing word inside prose', () => {
            const prose = commit(repo, null, 'feat(x): reword the note (#9)\n\nThe first draft auto-closed #7 by quoting it.');

            assert.equal(guard(repo, prose).status, 1, 'a past-tense closing word inside prose closes too')
        });

        it('refuses an issue URL closing target in CI', () => {
            const url = commit(repo, null, 'chore: bump the engine (#9)\n\nResolves https://github.com/owner/repo/issues/7');

            assert.equal(ciAt(url).status, 1, 'an issue URL is a closing target')
        });

        it('allows type prefixes, Refs #N, and bare (#N) references', () => {
            const clean = commit(repo, null, 'fix(grid): keep the row (#9)\n\nfix: no target follows. Refs #7, and (#7).');

            assert.equal(guard(repo, clean).status, 0, 'type prefixes, "Refs #N" and a bare "(#N)" close nothing')
        });

        it('refuses a bot-shaped commit at the hook and in CI for a GitHub App PR author', () => {
            // The rule protects the text GitHub acts on, whoever opened the PR
            const bot = commit(repo, null, 'chore: bump the engine (#9)\n\nResolves #7');

            assert.equal(guard(repo, bot).status, 1, 'a bot-shaped commit is refused at the hook');
            assert.equal(ciAt(bot, ['--author-login', 'dependabot[bot]']).status, 1, 'and in CI for a GitHub App PR author')
        });

        it('reads past ASCII separators and deduplicates closing expressions per commit', () => {
            // A message carrying the reader's old field and record separators still shows its whole text
            const separated = commit(repo, null, 'feat(x): note (#9)\n\nnote \x1f hidden \x1e\nResolves #7');

            assert.equal(guard(repo, separated).status, 1, 'an expression after an ASCII separator is refused at the hook');
            assert.equal(ciAt(separated).status, 1, 'and in CI');
            assert.deepEqual(
                findClosingExpressions([{sha: 'a1', subject: 'x (#3)', body: 'x (#3)\n\nResolves #3, then fixes #3. Resolves #3.'}])
                    .map(({expression}) => expression),
                ['Resolves #3', 'fixes #3'], 'each distinct expression is named once, the subject not counted twice')
        })
    });

    describe('package wiring', () => {
        it('publishes the commit-authorship bin, guard script, and imported closing matcher', () => {
            const pkg = JSON.parse(readFileSync(join(here, '../package.json'), 'utf8'));

            assert.equal(pkg.bin['neo-agent-skills-commit-authorship'], './scripts/check-commit-authorship.mjs');
            assert.ok(pkg.files.includes('scripts/check-commit-authorship.mjs'), 'the guard must be in the published file list');
            assert.ok(pkg.files.includes('scripts/check-pr-body.mjs'), 'and the closing matcher it imports')
        })
    })
});
