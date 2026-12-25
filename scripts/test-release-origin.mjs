#!/usr/bin/env node
/** @summary Checks publication authority from merged PR receipts and the workflow boundaries that consume it. */

import assert                                             from 'node:assert/strict';
import {spawnSync}                                        from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir}                                           from 'node:os';
import {delimiter, join}                                  from 'node:path';
import {after, before, describe, it}                      from 'node:test';
import {fileURLToPath}                                    from 'node:url';
import {originOf, releaseOrigin, run}                     from './release-origin.mjs';

const
    sha        = 'a'.repeat(40),
    repository = 'neomjs/neo-agent-skills',
    context    = {sha, repository},
    receipt    = {
        number          : 7,
        state           : 'closed',
        merged_at       : '2026-10-09T00:00:00Z',
        merge_commit_sha: sha,
        base            : {ref: 'dev', repo: {full_name: repository}},
        head            : {ref: 'neo-gpt/7-change', repo: {full_name: repository}},
        user            : {login: 'neo-gpt', type: 'User'}
    },
    bot        = {...receipt, user: {login: 'dependabot[bot]', type: 'Bot'}, merged_by: {login: 'tobiu', type: 'User'}},
    fork       = {...receipt, head: {ref: 'patch-1', repo: {full_name: 'contributor/neo-agent-skills'}}, user: {login: 'contributor', type: 'User'}},
    workflow   = readFileSync(new URL('../.github/workflows/publish.yml', import.meta.url), 'utf8'),
    corpus     = readFileSync(new URL('../.github/workflows/skill-corpus.yml', import.meta.url), 'utf8');

const invoke = input => {
    const outputs = [],
          errors  = [],
          code    = run(['--sha', sha, '--repository', repository], {
              input,
              out  : line => outputs.push(line),
              error: line => errors.push(line)
          });

    return {code, outputs, errors}
};

describe('release-origin: originOf', () => {
    it('classifies an in-repo branch as maintainer', () => {
        assert.equal(originOf(receipt), 'maintainer', 'a branch in this repository is a maintainer\'s')
    });

    it('classifies dependabot[bot] as dependabot', () => {
        assert.equal(originOf(bot), 'dependabot')
    });

    it('classifies an external repo PR as fork', () => {
        assert.equal(originOf(fork), 'fork')
    });

    it('classifies a deleted fork repo as fork', () => {
        assert.equal(originOf({...fork, head: {ref: 'patch-1', repo: null}}), 'fork', 'a deleted fork is still a fork')
    });

    it('grants no exception to other bots', () => {
        assert.equal(originOf({...receipt, user: {login: 'other[bot]', type: 'Bot'}}), 'maintainer', 'no exception for other bots')
    });

    it('rejects inconsistent dependabot user type', () => {
        assert.throws(() => originOf({...bot, user: {...bot.user, type: 'User'}}), /inconsistent/)
    });

    it('rejects unavailable user metadata', () => {
        assert.throws(() => originOf({...receipt, user: null}), /unavailable/)
    });

    it('rejects unavailable base repository metadata', () => {
        assert.throws(() => originOf({...receipt, base: {ref: 'dev'}}), /base repository is unavailable/, 'no base, no origin')
    })
});

describe('release-origin: releaseOrigin', () => {
    it('publishes a maintainer merge receipt', () => {
        assert.deepEqual(releaseOrigin([receipt], context), {publish: true, prNumber: 7})
    });

    it('never grants release to a human-merged Dependabot PR', () => {
        assert.deepEqual(releaseOrigin([bot], context), {publish: false, prNumber: 7}, 'a human merging Dependabot never grants release')
    });

    it('publishes nothing for a fork merge', () => {
        assert.deepEqual(releaseOrigin([fork], context), {publish: false, prNumber: 7}, 'a fork\'s merge publishes nothing')
    });

    it('ignores lookalike branch names and titles', () => {
        assert.deepEqual(
            releaseOrigin([{...receipt, head: {...receipt.head, ref: 'dependabot/lookalike'}, title: 'Dependabot update'}], context),
            {publish: true, prNumber: 7},
            'branch names and titles cannot grant the exception'
        )
    });

    const invalidCandidates = [
        ['unmerged (merged_at null)', {...receipt, merged_at: null}],
        ['open state', {...receipt, state: 'open'}],
        ['different merge_commit_sha', {...receipt, merge_commit_sha: 'b'.repeat(40)}],
        ['wrong base ref (main)', {...receipt, base: {...receipt.base, ref: 'main'}}],
        ['wrong base repository', {...receipt, base: {...receipt.base, repo: {full_name: 'other/repository'}}}]
    ];

    for (const [label, candidate] of invalidCandidates) {
        it(`rejects non-matching receipt: ${label}`, () => {
            assert.throws(() => releaseOrigin([candidate], context), /expected one exact merged PR/)
        })
    }

    it('rejects empty receipt list', () => {
        assert.throws(() => releaseOrigin([], context), /found 0/)
    });

    it('rejects ambiguous multiple receipts', () => {
        assert.throws(() => releaseOrigin([receipt, bot], context), /found 2/, 'ambiguity never chooses an author')
    });

    it('requires an exact commit SHA', () => {
        assert.throws(() => releaseOrigin([receipt], {...context, sha: 'HEAD'}), /exact SHA/)
    });

    it('requires a repository name', () => {
        assert.throws(() => releaseOrigin([receipt], {...context, repository: undefined}), /repository/)
    })
});

describe('release-origin: run CLI', () => {
    it('emits publish=false for a Dependabot receipt', () => {
        assert.deepEqual(invoke(() => JSON.stringify([[bot]])).outputs, ['publish=false'])
    });

    it('flattens paginated receipts before classifying', () => {
        assert.deepEqual(invoke(() => JSON.stringify([[], [receipt]])).outputs, ['publish=true'], 'paginated receipts reach the classifier')
    });

    const brokenInputs = [
        ['malformed JSON', () => '{broken'],
        ['empty receipt array', () => JSON.stringify([])],
        ['thrown API error', () => { throw new Error('API failed') }]
    ];

    for (const [label, input] of brokenInputs) {
        it(`fails closed with no output on ${label}`, () => {
            const result = invoke(input);

            assert.equal(result.code, 1);
            assert.deepEqual(result.outputs, [], 'unavailable provenance emits no publication permission')
        })
    }
});

describe('release-origin: workflow boundaries', () => {
    it('publish.yml fetches paginated commit pulls for GITHUB_SHA', () => {
        assert.match(workflow, /gh api --paginate --slurp.*GITHUB_SHA/)
    });

    it('publish.yml invokes release-origin.mjs with exact SHA and repository', () => {
        assert.match(workflow, /node scripts\/release-origin\.mjs --sha "\$GITHUB_SHA" --repository "\$GITHUB_REPOSITORY"/)
    });

    it('publish.yml gates publish job on both origin and test', () => {
        assert.match(workflow, /needs: \[origin, test\]/);
        assert.match(workflow, /if: \$\{\{ needs\.origin\.outputs\.publish == 'true' \}\}/)
    });

    it('publish.yml scopes concurrency to the gated publish job, not top-level', () => {
        assert.doesNotMatch(workflow, /^concurrency:/m, 'a bot-only workflow never occupies the release queue');
        assert.match(
            workflow,
            /  publish:[\s\S]*?    concurrency:\n      group: publish\n      cancel-in-progress: false\n      queue: max/,
            'the gated publisher serializes all pending releases without replacing one'
        )
    });

    it('publish.yml never branches on github.actor', () => {
        assert.doesNotMatch(workflow, /github\.actor/, 'human merge/rerun actors cannot choose release policy')
    });

    it('publish.yml runs npm test for post-merge validation', () => {
        assert.match(workflow, /run: npm test/, 'post-merge validation still runs for Dependabot')
    });

    it('skill-corpus.yml passes --event to check-version-bump and runs test-release-origin', () => {
        assert.match(corpus, /check-version-bump\.mjs --base "\$\{BASE_SHA\}" --event "\$GITHUB_EVENT_PATH"/);
        assert.match(corpus, /run: node scripts\/test-release-origin\.mjs/)
    })
});

describe('release-origin: origin step retry loop', () => {
    // The origin step's own run block, under bash with stub `gh` and `sleep` on PATH: GitHub links a merge commit to its
    // PR asynchronously, so the step must read again rather than skip a release whose receipt is a few seconds late.
    const
        originStep = (/- name: Classify the exact merged PR\n[\s\S]*?\n {8}run: \|\n((?: {10}.*\n)+)/.exec(workflow)?.[1] ?? '')
            .replace(/^ {10}/gm, ''),
        repoRoot   = fileURLToPath(new URL('..', import.meta.url));

    let stubDir;

    before(() => {
        stubDir = mkdtempSync(join(tmpdir(), 'release-origin-'));
        writeFileSync(join(stubDir, 'gh.cjs'), `const fs = require('node:fs');
fs.appendFileSync(process.env.STUB_CALLS, '.');
const reads = fs.readFileSync(process.env.STUB_CALLS, 'utf8').length;
process.stdout.write(reads > Number(process.env.STUB_EMPTY_READS) ? process.env.STUB_RECEIPT : '[[]]');
`);
        writeFileSync(join(stubDir, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/gh.cjs" "$@"\n`, {mode: 0o755});
        writeFileSync(join(stubDir, 'sleep'), '#!/bin/sh\nexit 0\n', {mode: 0o755})
    });

    after(() => {
        if (stubDir) rmSync(stubDir, {recursive: true, force: true})
    });

    const origin = (emptyReads, author = receipt) => {
        const output = join(stubDir, 'output'),
              calls  = join(stubDir, 'calls');

        writeFileSync(output, '');
        writeFileSync(calls, '');

        const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', originStep], {
            cwd     : repoRoot,
            encoding: 'utf8',
            env     : {
                ...process.env,
                PATH             : `${stubDir}${delimiter}${process.env.PATH}`,
                GITHUB_OUTPUT    : output,
                GITHUB_REPOSITORY: repository,
                GITHUB_SHA       : sha,
                STUB_CALLS       : calls,
                STUB_EMPTY_READS : String(emptyReads),
                STUB_RECEIPT     : JSON.stringify([[author]])
            }
        });

        return {code: result.status, output: readFileSync(output, 'utf8'), reads: readFileSync(calls, 'utf8').length}
    };

    it('extracts the origin step run block invoking release-origin.mjs', () => {
        assert.ok(originStep.includes('release-origin.mjs'), 'the origin step\'s run block was found')
    });

    it('publishes immediately when receipt is already indexed', () => {
        assert.deepEqual(origin(0), {code: 0, output: 'publish=true\n', reads: 1}, 'an indexed receipt publishes at once')
    });

    it('retries and publishes when receipt appears on the third read', () => {
        assert.deepEqual(origin(2), {code: 0, output: 'publish=true\n', reads: 3}, 'a receipt that appears on the third read still publishes')
    });

    it('fails closed after six empty reads', () => {
        assert.deepEqual(origin(Infinity), {code: 1, output: '', reads: 6}, 'a receipt that never appears fails closed after six reads')
    });

    it('grants no release for a late Dependabot receipt', () => {
        assert.deepEqual(origin(1, bot), {code: 0, output: 'publish=false\n', reads: 2}, 'a late Dependabot receipt still grants no release')
    });

    it('ends without release for a fork merge', () => {
        assert.deepEqual(origin(0, fork), {code: 0, output: 'publish=false\n', reads: 1}, 'a fork\'s merge ends the run without a release')
    })
});
