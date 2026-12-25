#!/usr/bin/env node
/**
 * @summary Fixture checks for `tag-release.mjs` against a real bare origin: it tags nothing on a dry
 * run, tags and pushes a clean published commit, is idempotent on rerun, fails loudly on a failed push
 * and finishes it on rerun, and refuses a dirty tree or a tag that marks another commit.
 *
 * Run: `node --test scripts/test-tag-release.mjs`
 */

import assert                                          from 'node:assert/strict';
import {execFileSync, spawnSync}                       from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir}                                        from 'node:os';
import {join}                                          from 'node:path';
import {describe, it}                                  from 'node:test';

const script = join(import.meta.dirname, 'tag-release.mjs');

/**
 * @summary Creates an isolated work repository wired to a local bare origin, cleaned up after the test.
 * @param {Object} t Node test context
 * @returns {{base: String, git: Function, onOrigin: Function, origin: String, release: Function, repo: String, run: Function}}
 */
function createFixture(t) {
    const
        base     = mkdtempSync(join(tmpdir(), 'tag-release-')),
        origin   = join(base, 'origin.git'),
        repo     = join(base, 'work'),
        git      = (cwd, ...args) => execFileSync('git', args, {cwd, encoding: 'utf8'}).trim(),
        run      = (extraEnv = {}) => {
            const env = {...process.env, ...extraEnv};

            if (!('npm_config_dry_run' in extraEnv)) delete env.npm_config_dry_run;
            return spawnSync('node', [script, `--root=${repo}`], {encoding: 'utf8', env})
        },
        onOrigin = tag => git(origin, 'tag', '--list', tag) ? git(origin, 'rev-parse', `${tag}^{commit}`) : '',
        /** @summary Commits a package.json at `version`, the state `npm publish` leaves behind. */
        release  = version => {
            writeFileSync(join(repo, 'package.json'), JSON.stringify({name: 'fixture', version}) + '\n');
            git(repo, 'add', 'package.json');
            git(repo, 'commit', '-qm', `release ${version}`);
            return git(repo, 'rev-parse', 'HEAD')
        };

    t.after(() => rmSync(base, {recursive: true, force: true}));

    mkdirSync(repo);
    git(base, 'init', '-q', '--bare', origin);
    git(repo, 'init', '-q');
    git(repo, 'config', 'user.email', 'ci@local');
    git(repo, 'config', 'user.name', 'ci');
    git(repo, 'remote', 'add', 'origin', origin);

    return {base, git, onOrigin, origin, release, repo, run}
}

describe('tag-release', () => {
    it('tags nothing locally or on origin during a dry run', t => {
        const {git, onOrigin, release, repo, run} = createFixture(t);

        release('1.2.2');
        const out = run({npm_config_dry_run: 'true'});

        assert.equal(out.status, 0, `dry run: ${out.stderr}`);
        assert.match(out.stdout, /dry run/);
        assert.equal(git(repo, 'tag', '--list', 'v1.2.2'), '', 'a dry run writes no local tag');
        assert.equal(onOrigin('v1.2.2'), '', 'a dry run pushes no tag')
    });

    it('tags and pushes a clean published commit to origin', t => {
        const {onOrigin, release, run} = createFixture(t);

        const head = release('1.2.3'),
              out  = run();

        assert.equal(out.status, 0, `tag and push: ${out.stderr}`);
        assert.equal(onOrigin('v1.2.3'), head, 'origin holds the tag at the published commit')
    });

    it('is idempotent on rerun after a successful push', t => {
        const {release, run} = createFixture(t);

        release('1.2.3');
        assert.equal(run().status, 0);

        const out = run();

        assert.equal(out.status, 0, `rerun after success: ${out.stderr}`);
        assert.match(out.stdout, /already on origin/)
    });

    it('fails loudly naming rerun when origin is unreachable', t => {
        const {base, git, release, repo, run} = createFixture(t);

        release('1.2.4');
        git(repo, 'remote', 'set-url', 'origin', join(base, 'missing.git'));

        const out = run();

        assert.equal(out.status, 1, 'an unreachable origin fails the release step');
        assert.match(out.stderr, /rerun/)
    });

    it('recovers and pushes the existing local tag on rerun once origin returns', t => {
        const {base, git, onOrigin, origin, release, repo, run} = createFixture(t);

        const head = release('1.2.4');
        git(repo, 'remote', 'set-url', 'origin', join(base, 'missing.git'));
        assert.equal(run().status, 1);

        git(repo, 'remote', 'set-url', 'origin', origin);
        const out = run();

        assert.equal(out.status, 0, `recovery rerun: ${out.stderr}`);
        assert.equal(onOrigin('v1.2.4'), head, 'the recovered tag reaches origin at the published commit')
    });

    it('refuses a dirty working tree before creating any tag', t => {
        const {git, release, repo, run} = createFixture(t);

        release('1.2.5');
        writeFileSync(join(repo, 'untracked.txt'), 'x');

        const out = run();

        assert.equal(out.status, 1, 'a dirty tree is refused');
        assert.match(out.stderr, /the tree is dirty/);
        assert.equal(git(repo, 'tag', '--list', 'v1.2.5'), '', 'a refused run writes no tag')
    });

    it('refuses a tag that already marks another commit', t => {
        const {git, release, repo, run} = createFixture(t);

        release('1.2.5');
        git(repo, 'tag', '-a', 'v1.2.6', '-m', 'stale');
        release('1.2.6');

        const out = run();

        assert.equal(out.status, 1, 'a tag at another commit is refused');
        assert.match(out.stderr, /marks .*, not HEAD/)
    })
});
