#!/usr/bin/env node
/**
 * @summary Mutation-sensitive contract checks for the reusable `pull_request_review` workflow.
 *
 * GitHub validates YAML syntax on publish; this suite protects what syntax cannot: a review-event-only entry, a
 * read-only judging job, a caller held to a release tag, an immutable guard install outside the caller's tree, a
 * live review read, and one corrective comment written by the only job that may write. Each negative fixture
 * removes one property and must turn red. The workflow's own scripts then run against mocks, so the envelope it
 * writes is the one the policy accepts.
 *
 * Run: `node scripts/test-reusable-pr-review.mjs`
 */

import assert                                             from 'node:assert/strict';
import {spawnSync}                                        from 'node:child_process';
import {chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir}                                           from 'node:os';
import {createRequire}                                    from 'node:module';
import {dirname, join}                                    from 'node:path';
import {describe, it}                                     from 'node:test';
import {fileURLToPath}                                    from 'node:url';
import {assertEnvelope, commentMarker, correctiveComment, judgeReview, REVIEW_TEMPLATES} from './check-pr-review-body.mjs';

const
    here         = dirname(fileURLToPath(import.meta.url)),
    workflowPath = join(here, '..', '.github', 'workflows', 'reusable-pr-review.yml'),
    source       = readFileSync(workflowPath, 'utf8'),
    MARKER       = commentMarker(1).split('review=')[0] + 'review=';

/** @summary Isolates one top-level job so a sibling cannot satisfy its contract. */
function jobSource(text, jobId) {
    const marker = `  ${jobId}:\n`,
          start  = text.indexOf(marker);

    if (start === -1) return '';

    const after = text.slice(start + marker.length),
          next  = after.search(/^  [a-z0-9_-]+:\n/m);

    return marker + (next === -1 ? after : after.slice(0, next))
}

/** @summary One step's source, from its `- name:` line to the next step. */
function stepSource(job, name) {
    return job.match(new RegExp(`      - name: ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n[\\s\\S]*?(?=\\n      - |\\s*$)`))?.[0] || ''
}

/** @summary A block scalar's body (`script: |` or `run: |`), de-indented. */
function blockBody(step, key) {
    // The last step of the file ends without a newline once sliced; the block grammar needs one per line.
    const match = `${step}\n`.match(new RegExp(`\\n( +)${key}: \\|\\n((?:\\1  .*\\n|\\n)+)`));

    return match ? match[2].replace(new RegExp(`^${match[1]}  `, 'gm'), '') : ''
}

/**
 * @summary Returns named contract violations in one workflow source string.
 * @param {String} text
 * @returns {String[]}
 */
export function validateReusablePrReview(text) {
    const
        failures   = [],
        body       = jobSource(text, 'review-body'),
        correction = jobSource(text, 'review-correction'),
        readStep   = stepSource(body, 'Read the review and its budget cohort'),
        judgeStep  = stepSource(body, 'Judge the review'),
        postStep   = stepSource(correction, 'Post or update the corrective comment'),
        checkouts  = body.match(/uses: actions\/checkout@/g)?.length ?? 0,
        blocks     = [...text.matchAll(/\n( +)(?:run|script): \|\n((?:\1  .*\n|\n)+)/g)].map(match => match[2]),
        required   = [
            ['workflow-call trigger', /^on:\n  workflow_call:\n/m],
            ['read-only top-level grant', /^permissions:\n  contents: read\n\n/m],
            ['review-body job', /^    name: Review body\n/m, body],
            ['review-body reads only', /^    permissions:\n      contents: read\n      issues: read\n      pull-requests: read\n    outputs:/m, body],
            ['non-review caller fails closed', /if: \$\{\{ github\.event_name != 'pull_request_review' \}\}\n[\s\S]*?exit 1/, body],
            ['own repository checkout', /repository: \$\{\{ job\.workflow_repository \}\}\n\s+ref: \$\{\{ job\.workflow_sha \}\}/, body],
            ['package.json alone', /sparse-checkout: package\.json\n/, body],
            ['release tag enforced', /WORKFLOW_REF: \$\{\{ job\.workflow_ref \}\}[\s\S]*!= \*"@refs\/tags\/v\$\{version\}"/, body],
            ['immutable guard install', /SKILLS_ROOT: \$\{\{ runner\.temp \}\}\/neo-agent-skills-pr-review\n[\s\S]*?npm install --prefix "\$\{SKILLS_ROOT\}" --ignore-scripts --package-lock=false --no-save\n\s+"neo-agent-skills@\$\{SKILLS_VERSION\}"/, body],
            ['live review read', /github\.rest\.pulls\.getReview\(/, readStep],
            ['bounded activation read', /closedByPullRequestsReferences\(first: 100, includeClosedPrs: true\)\s*\{\s*totalCount\s*nodes \{[^}]+\}\s*pageInfo \{ hasNextPage \}/, readStep],
            ['bounded close targets', /closingIssuesReferences\(first: 100\)\s*\{\s*nodes \{ number repository \{ nameWithOwner \} \}\s*pageInfo \{ hasNextPage \}/, readStep],
            ['packaged guard invocation', /"\$\{SKILLS_ROOT\}\/node_modules\/\.bin\/neo-agent-skills-pr-review-body" --envelope "\$\{ENVELOPE_FILE\}" --json --comment-file "\$\{COMMENT_FILE\}"/, judgeStep],
            ['verdict outputs', /outcome: \$\{\{ steps\.judge\.outputs\.outcome \}\}\n\s+comment: \$\{\{ steps\.judge\.outputs\.comment \}\}/, body],
            ['red on a failed verdict', /STATUS: \$\{\{ steps\.judge\.outputs\.status \}\}\n\s+run: exit "\$\{STATUS:-1\}"/, body],
            ['review-correction job', /^    name: Review correction\n    needs: review-body\n/m, correction],
            ['correction runs on a failed verdict only', /if: \$\{\{ always\(\) && needs\.review-body\.outputs\.outcome == 'fail' \}\}/, correction],
            ['correction writes pull requests only', /^    permissions:\n      pull-requests: write\n    steps:/m, correction],
            ['comment through env', /COMMENT: \$\{\{ needs\.review-body\.outputs\.comment \}\}[\s\S]*process\.env\.COMMENT/, postStep],
            ['one comment per review', new RegExp(`startsWith\\('${MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'\\)[\\s\\S]*'github-actions\\[bot\\]'[\\s\\S]*updateComment[\\s\\S]*createComment`), postStep],
            ['read-only fork summary fallback', /if\s*\(!isFork\s*\|\|\s*status !== 403[\s\S]*resource not accessible by integration[\s\S]*throw error[\s\S]*core\.summary[\s\S]*\.write\(\)[\s\S]*core\.notice\(/, postStep]
        ];

    required.forEach(([label, pattern, scope = text]) => !pattern.test(scope) && failures.push(label));

    // The review is the job's whole input: the only checkout is this workflow's own package.json.
    (checkouts !== 1 || /github\.event\.pull_request\.head/.test(body)) && failures.push('no caller checkout');
    /context\.payload\.review\.body/.test(text)                     && failures.push('review body read from the event');
    blocks.some(block => block.includes('${{'))                    && failures.push('expression inside a script or run body');
    /write/.test(body.replace(/writeFileSync/g, ''))               && failures.push('review-body reads only');

    return [...new Set(failures)]
}

/** @summary Registers a negative mutation test that must change the source and turn the named property red. */
function expectMutationFailure(label, mutate, expected) {
    it(label, () => {
        const mutated  = mutate(source),
              failures = validateReusablePrReview(mutated);

        assert.notEqual(mutated, source, `${label}: mutation changed nothing`);
        assert.ok(failures.includes(expected), `${label}: expected "${expected}", got ${failures.join(', ')}`)
    })
}

describe('reusable PR review workflow contract', () => {
    it('canonical reusable review workflow satisfies its own contract', () => {
        assert.deepEqual(validateReusablePrReview(source), [], 'canonical reusable review workflow violates its own contract');
    });

    describe('negative mutations', () => {
        [
            ['a pull_request trigger', s => s.replace('  workflow_call:\n', '  pull_request:\n'), 'workflow-call trigger'],
            ['a write grant at the top', s => s.replace('permissions:\n  contents: read\n\n', 'permissions:\n  contents: write\n\n'), 'read-only top-level grant'],
            ['a renamed check', s => s.replace('    name: Review body\n', '    name: Lint review\n'), 'review-body job'],
            ['a judging job that may write', s => s.replace('      pull-requests: read\n    outputs:', '      pull-requests: write\n    outputs:'), 'review-body reads only'],
            ['a non-review caller admitted', s => s.replace("github.event_name != 'pull_request_review'", "github.event_name == 'workflow_dispatch'"), 'non-review caller fails closed'],
            ['the caller\'s package.json', s => s.replace('repository: ${{ job.workflow_repository }}', 'repository: ${{ github.repository }}'), 'own repository checkout'],
            ['a whole checkout', s => s.replace('          sparse-checkout: package.json\n', ''), 'package.json alone'],
            ['any ref admitted', s => s.replace('!= *"@refs/tags/v${version}"', '== ""'), 'release tag enforced'],
            ['install scripts allowed', s => s.replace('--prefix "${SKILLS_ROOT}" --ignore-scripts', '--prefix "${SKILLS_ROOT}"'), 'immutable guard install'],
            ['a floating release', s => s.replace('"neo-agent-skills@${SKILLS_VERSION}"', '"neo-agent-skills@latest"'), 'immutable guard install'],
            ['the event snapshot', s => s.replace('{data: review} = await github.rest.pulls.getReview({owner, repo, pull_number: pullRequest.number, review_id: context.payload.review.id})', '{data: review} = {data: context.payload.review}'), 'live review read'],
            ['an unbounded history', s => s.replace('pageInfo { hasNextPage }', 'pageInfo { endCursor }'), 'bounded activation read'],
            ['unbounded close targets', s => s.replace('closingIssuesReferences(first: 100)', 'closingIssuesReferences(first: 1)'), 'bounded close targets'],
            ['a guard from the caller\'s tree', s => s.replace('"${SKILLS_ROOT}/node_modules/.bin/neo-agent-skills-pr-review-body"', 'node scripts/check-pr-review-body.mjs'), 'packaged guard invocation'],
            ['a dropped comment output', s => s.replace('      comment: ${{ steps.judge.outputs.comment }}\n', ''), 'verdict outputs'],
            ['a verdict that never reds', s => s.replace('run: exit "${STATUS:-1}"', 'run: exit 0'), 'red on a failed verdict'],
            ['a correction on every run', s => s.replace("if: ${{ always() && needs.review-body.outputs.outcome == 'fail' }}", 'if: ${{ always() }}'), 'correction runs on a failed verdict only'],
            ['a correction with contents write', s => s.replace('      pull-requests: write\n    steps:', '      contents: write\n      pull-requests: write\n    steps:'), 'correction writes pull requests only'],
            ['the comment inlined into the script', s => s.replace("body          = process.env.COMMENT ?? ''", "body          = `${{ needs.review-body.outputs.comment }}`"), 'expression inside a script or run body'],
            ['a stacked comment', s => s.replace('existing\n                    ? await github.rest.issues.updateComment({owner, repo, comment_id: existing.id, body})\n                    : await', 'await'), 'one comment per review'],
            ['fork 403 swallowed on same-repo PRs', s => s.replace('if (!isFork || status !== 403', 'if (status !== 403'), 'read-only fork summary fallback'],
            ['fork 403 skips run summary', s => s.replace('.write();', ';'), 'read-only fork summary fallback'],
            ['fork 403 drops delivery notice', s => s.replace("core.notice(`${note} See this job's run summary for the full correction.`)", ''), 'read-only fork summary fallback'],
            ['a caller checkout', s => s.replace('      - uses: actions/setup-node@v7\n', '      - uses: actions/checkout@v7\n\n      - uses: actions/setup-node@v7\n'), 'no caller checkout'],
            ['the payload body', s => s.replace("body: review.body ?? ''", "body: context.payload.review.body ?? ''"), 'review body read from the event'],
            ['an expression in a shell body', s => s.replace('exit 1\n\n      # `job.workflow_*`', 'echo "${{ github.actor }}"\n          exit 1\n\n      # `job.workflow_*`'), 'expression inside a script or run body']
        ].forEach(([label, mutate, expected]) => expectMutationFailure(label, mutate, expected))
    })
});

// ── The workflow's own scripts, run against mocks ──────────────────────────────────────────────────────
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

/** @summary Runs one github-script body with injected globals. */
function githubScript(step, globals) {
    return new AsyncFunction(...Object.keys(globals), blockBody(step, 'script'))(...Object.values(globals))
}

describe('review-body read step script', () => {
    const
        readStep = stepSource(jobSource(source, 'review-body'), 'Read the review and its budget cohort'),
        closers  = {nodes: [{baseRefName: 'dev', mergedAt: '2026-07-16T20:54:31Z', number: 15307, state: 'MERGED'}], pageInfo: {hasNextPage: false}, totalCount: 1},
        read     = async (issue, {association = 'COLLABORATOR', type = 'User', body = 'LGTM', lookup} = {}) => {
            let written = null;

            await githubScript(readStep, {
                context: {payload: {pull_request: {author_association: association, created_at: '2026-10-28T12:00:00Z', number: 42, user: {type}}, review: {id: 9}}, repo: {owner: 'neomjs', repo: 'neo'}},
                github : {
                    graphql: async (query, variables) => {
                        if (variables.pr) return lookup(query, variables);
                        assert.equal(variables.issue, 15257);
                        return {repository: {issue: {closedByPullRequestsReferences: closers}}}
                    },
                    rest   : {pulls: {getReview: async ({review_id}) => ({data: {body, id: review_id, state: 'APPROVED', user: {login: 'neo-gpt'}}})}}
                },
                process: {env: {ACTIVATION_BASE: 'dev', ACTIVATION_ISSUE: String(issue), ENVELOPE_FILE: 'envelope.json', SKILLS_ROOT: dirname(here)}},
                require: name => name === 'node:module' ? {createRequire} : (assert.equal(name, 'node:fs'), {writeFileSync: (file, text) => { written = JSON.parse(text) }})
            });

            return written
        },
        debtBody = readFileSync(join(here, '..', REVIEW_TEMPLATES.micro), 'utf8').replace('[none / #N each / escalated: #N @owner]', 'none') +
            '\n**Architecture debt:** escalated: #81 @neo-maintainer — stale guide',
        open     = {__typename: 'Issue', number: 81, state: 'OPEN'},
        check    = async ({ticket = open, nodes = [], hasNextPage = false, ...options} = {}) => {
            const calls  = [],
                  lookup = (query, variables) => {
                      calls.push({query, variables});
                      return {repository: {
                          nameWithOwner: 'neomjs/neo', t81: ticket,
                          pullRequest: {number: 42, closingIssuesReferences: {nodes, pageInfo: {hasNextPage}}}
                      }}
                  },
                  code   = judgeReview(await read(15257, {body: debtBody, lookup, ...options})).code;

            return {calls, code}
        };

    for (const issue of [0, 15257]) {
        it(`writes a policy-valid envelope with activation issue ${issue}`, async () => {
            const envelope = await read(issue);

            assert.doesNotThrow(() => assertEnvelope(envelope), `the envelope written with activation issue ${issue} is the one the policy accepts`);
            assert.deepEqual([envelope.pullRequest.authorAssociation, envelope.pullRequest.authorType], ['COLLABORATOR', 'User'], 'the pull request\'s author class is the payload\'s');
            assert.equal(judgeReview(envelope).code, 'TEMPLATE_INCOMPLETE', 'the live body is the one judged');
            assert.equal(envelope.budgetActivation === null, issue === 0, 'issue 0 declares no activation coordinate')
        })
    }

    // The class the workflow writes is the one that decides who owes the plain-words line
    it("requires plain-words line on an outside author's approval", async () => {
        assert.equal(judgeReview(await read(0, {association: 'FIRST_TIME_CONTRIBUTOR'})).code, 'PLAIN_WORDS_MISSING', 'an outside author\'s approval owes its line');
    });

    it("requires no plain-words line on a bot author's approval", async () => {
        assert.equal(judgeReview(await read(0, {association: 'NONE', type: 'Bot'})).code, 'TEMPLATE_INCOMPLETE', 'a bot author\'s approval owes none');
    });

    describe('architecture debt routing', () => {
        it('skips GraphQL lookup when the review has no explicit route', async () => {
            const {calls} = await check({body: 'LGTM'});

            assert.equal(calls.length, 0, 'reviews without an explicit route cost no owner read')
        });

        it('skips GraphQL lookup when the escalated route targets another repository', async () => {
            const {calls} = await check({body: debtBody.replace('#81', 'other/repo#81')});

            assert.equal(calls.length, 0, 'reviews without an explicit route cost no owner read')
        });

        it('queries GraphQL once for an open same-repo escalated debt issue and passes', async () => {
            const {calls, code} = await check();

            assert.equal(code, 'REVIEW_SHAPE_VALID');
            assert.equal(calls.length, 1);
            assert.deepEqual(calls[0].variables, {owner: 'neomjs', repo: 'neo', pr: 42});
            assert.match(calls[0].query, /t81: issueOrPullRequest\(number: 81\)/);
            assert.match(calls[0].query, /closingIssuesReferences\(first: 100\)/);
            assert.doesNotMatch(calls[0].query, /neo-maintainer|stale guide/)
        });

        it('rejects a closed escalated debt issue', async () => {
            assert.equal((await check({ticket: {...open, state: 'CLOSED'}})).code, 'ARCHITECTURE_DEBT_UNROUTED');
        });

        it('rejects a pull request cited as an escalated debt issue', async () => {
            assert.equal((await check({ticket: {__typename: 'PullRequest'}})).code, 'ARCHITECTURE_DEBT_UNROUTED');
        });

        it('rejects an escalated debt issue closed by the same PR in the same repo', async () => {
            assert.equal((await check({nodes: [{number: 81, repository: {nameWithOwner: 'neomjs/neo'}}]})).code, 'ARCHITECTURE_DEBT_UNROUTED');
        });

        it('accepts a same-number closing issue in another repository', async () => {
            assert.equal((await check({nodes: [{number: 81, repository: {nameWithOwner: 'neomjs/pages'}}]})).code, 'REVIEW_SHAPE_VALID');
        });

        it('marks debt unverified when closingIssuesReferences has more pages', async () => {
            assert.equal((await check({hasNextPage: true})).code, 'ARCHITECTURE_DEBT_UNVERIFIED');
        });

        it('marks debt unverified when an edit cites an unreturned issue', async () => {
            assert.equal((await check({body: debtBody.replace('#81', '#82')})).code, 'ARCHITECTURE_DEBT_UNVERIFIED', 'an edit cannot reuse an old issue');
        });

        it('marks debt unverified when the GraphQL lookup throws', async () => {
            assert.equal((await check({lookup() { throw new Error('offline') }})).code, 'ARCHITECTURE_DEBT_UNVERIFIED');
        });

        it('marks debt unverified when the cited issue resolves to null', async () => {
            assert.equal((await check({ticket: null})).code, 'ARCHITECTURE_DEBT_UNVERIFIED');
        })
    })
});

describe('review-correction post step script', () => {
    const
        postStep = stepSource(jobSource(source, 'review-correction'), 'Post or update the corrective comment'),
        marker   = commentMarker(9),
        makeCore = () => {
            const notices = [],
                  summary = {chunks: [], wrote: 0};

            return {
                core: {
                    notice : message => notices.push(message),
                    summary: {
                        addRaw(text) { summary.chunks.push(text); return this },
                        async write() { summary.wrote++; return this }
                    }
                },
                notices,
                summary
            }
        },
        post     = async (comment, existing, {createError = null, listError = null, pullRequest = {number: 42}} = {}) => {
            const calls = [],
                  io    = makeCore();

            await githubScript(postStep, {
                context: {payload: {pull_request: pullRequest}, repo: {owner: 'neomjs', repo: 'neo'}},
                core   : io.core,
                github : {
                    paginate: async () => {
                        if (listError) throw listError;
                        return existing
                    },
                    rest: {issues: {
                        createComment: async ({body}) => {
                            if (createError) throw createError;
                            calls.push(['create', body])
                        },
                        listComments : () => {},
                        updateComment: async ({comment_id}) => calls.push(['update', comment_id])
                    }}
                },
                process: {env: {COMMENT: comment}}
            });

            return {calls, notices: io.notices, summary: io.summary}
        },
        ours           = {body: `${marker}\nold`, id: 2, user: {login: 'github-actions[bot]'}},
        spoofed        = {body: `${marker}\nplanted`, id: 3, user: {login: 'someone'}},
        forkPr         = {head: {repo: {fork: true, full_name: 'outside-dev/neo'}}, number: 24164},
        deletedPr      = {head: {repo: null}, number: 24164},
        sameRepoPr     = {head: {repo: {fork: false, full_name: 'neomjs/neo'}}, number: 42},
        sameForkRepoPr = {head: {repo: {fork: true, full_name: 'neomjs/neo'}}, number: 42},
        err403         = Object.assign(new Error('Resource not accessible by integration'), {
            response: {data: {message: 'Resource not accessible by integration'}, status: 403},
            status  : 403
        }),
        rate403        = Object.assign(new Error('You have exceeded a secondary rate limit'), {
            response: {data: {message: 'You have exceeded a secondary rate limit'}, status: 403},
            status  : 403
        }),
        err500         = Object.assign(new Error('Internal Server Error'), {status: 500});

    it('creates the comment on a first failure', async () => {
        assert.deepEqual((await post(`${marker}\nnew`, [])).calls, [['create', `${marker}\nnew`]], 'a first failure creates the comment');
    });

    it('updates its own comment on an edited review', async () => {
        assert.deepEqual((await post(`${marker}\nnew`, [spoofed, ours])).calls, [['update', 2]], 'an edited review updates its own comment');
    });

    it("never edits a person's comment carrying the marker", async () => {
        assert.deepEqual((await post(`${marker}\nnew`, [spoofed])).calls[0][0], 'create', 'a person\'s comment carrying the marker is never edited');
    });

    it('refuses a comment without its review marker', async () => {
        await assert.rejects(post('no marker', []), /no review marker/, 'a comment without its marker is refused');
    });

    // Read-only fork PRs write the bounded correction to the run summary and report the skipped delivery
    describe('read-only fork 403 fallback', () => {
        for (const [label, opts] of [
            ['fork createComment 403', {createError: err403, pullRequest: forkPr}],
            ['fork listComments 403 (private repo)', {listError: err403, pullRequest: forkPr}],
            ['deleted-fork createComment 403', {createError: err403, pullRequest: deletedPr}]
        ]) {
            it(label, async () => {
                const res = await post(`${marker}\n## 🚨 Agent PR review lint`, [], opts);

                assert.deepEqual(res.calls, [], `${label}: posts no PR comment when read-only`);
                assert.equal(res.summary.wrote, 1, `${label}: writes run summary once`);
                assert.match(res.summary.chunks.join(''), /review=9/, `${label}: summary identifies review`);
                assert.match(res.summary.chunks.join(''), /read-only fork/, `${label}: summary explains limitation`);
                assert.equal(res.notices.length, 1, `${label}: emits explicit delivery-skipped notice`);
                assert.match(res.notices[0], /#24164[\s\S]*HTTP 403/, `${label}: notice names PR and HTTP 403`)
            })
        }
    });

    // Unrelated errors and same-repo permission errors still fail visibly
    describe('non-fork and non-permission errors fail visibly', () => {
        it('same-repo 403 fails visibly', async () => {
            await assert.rejects(post(`${marker}\nnew`, [], {createError: err403, pullRequest: sameRepoPr}), /Resource not accessible by integration/, 'same-repo 403 must still fail visibly');
        });

        it('same-repo 403 on a fork repository fails visibly', async () => {
            await assert.rejects(post(`${marker}\nnew`, [], {createError: err403, pullRequest: sameForkRepoPr}), /Resource not accessible by integration/, 'same-repo 403 on a fork repository must still fail visibly');
        });

        it('fork secondary rate-limit 403 fails visibly', async () => {
            await assert.rejects(post(`${marker}\nnew`, [], {createError: rate403, pullRequest: forkPr}), /secondary rate limit/, 'fork secondary rate-limit 403 must still fail visibly');
        });

        it('fork HTTP 500 fails visibly', async () => {
            await assert.rejects(post(`${marker}\nnew`, [], {createError: err500, pullRequest: forkPr}), /Internal Server Error/, 'fork HTTP 500 must still fail visibly');
        })
    });

    // End-to-end replay of both failing outside-author verdict shapes (Micro and Round 2) on read-only forks
    describe('end-to-end outside-author fork replay', () => {
        const
            readStep    = stepSource(jobSource(source, 'review-body'), 'Read the review and its budget cohort'),
            rootDir     = join(here, '..'),
            secret      = 'RAW_REVIEW_BODY_SENTINEL_NEVER_LEAK',
            uuid        = '0f0e0d0c-0b0a-4908-8706-050403020100',
            microBody   = readFileSync(join(rootDir, REVIEW_TEMPLATES.micro), 'utf8').replace('[none / #N each / escalated: #N @owner]', 'none').replace('**Glance:**', `**Glance:** ${secret}`),
            round2Body  = readFileSync(join(rootDir, REVIEW_TEMPLATES['round-2']), 'utf8')
                .replace(/^(\s*[*-]\s+\*\*Origin Session ID:\*\*)\s.*$/m, `$1 ${uuid}`)
                .replaceAll('[0-100]', '92')
                .replace('[Quick Win | Heavy Lift | Maintenance | Architectural Pillar]', 'Maintenance')
                .replace('[profile]', 'Maintenance')
                .replace('**Status:** [Approved / Approve+Follow-Up / Comment]', '**Status:** Approved')
                .replace('**Round-1 Review ID:** [reviewId or URL]', '**Round-1 Review ID:** 5683341608')
                .replace('| ADDRESSED / DEFENDED / STILL_OPEN |', '| ADDRESSED |')
                .replace('**Opening:**', `**Opening:** ${secret}`);

        for (const [shape, reviewBody, prNumber, reviewId] of [
            ['micro', microBody, 24164, 150795345137],
            ['round-2', round2Body, 24092, 150782750702]
        ]) {
            it(`replays failing ${shape} review on a read-only fork without leaking raw body`, async () => {
                let envelope = null;

                await githubScript(readStep, {
                    context: {
                        payload: {
                            pull_request: {
                                author_association: 'FIRST_TIME_CONTRIBUTOR',
                                created_at        : '2026-12-12T20:00:00Z',
                                head              : {repo: {fork: true, full_name: 'outside-dev/neo'}},
                                number            : prNumber,
                                user              : {type: 'User'}
                            },
                            review: {id: reviewId}
                        },
                        repo: {owner: 'neomjs', repo: 'neo'}
                    },
                    github : {rest: {pulls: {getReview: async () => ({data: {body: reviewBody, id: reviewId, state: 'APPROVED', user: {login: 'neo-opus-grace'}}})}}},
                    process: {env: {ACTIVATION_BASE: 'dev', ACTIVATION_ISSUE: '0', ENVELOPE_FILE: 'envelope.json', SKILLS_ROOT: rootDir}},
                    require: name => name === 'node:module' ? {createRequire} : {writeFileSync: (_, text) => { envelope = JSON.parse(text) }}
                });

                const verdict = judgeReview(envelope);

                assert.equal(verdict.outcome, 'fail', `${shape}: outside-author approval missing plain-words fails`);
                assert.equal(verdict.code, 'PLAIN_WORDS_MISSING', `${shape}: verdict code`);
                assert.equal(verdict.shape, shape, `${shape}: verdict shape`);
                assert.ok(!JSON.stringify(verdict).includes(secret), `${shape}: verdict leaks no raw review body`);

                const comment = correctiveComment(envelope, verdict),
                      res     = await post(comment, [], {createError: err403, pullRequest: {head: {repo: {fork: true, full_name: 'outside-dev/neo'}}, number: prNumber}}),
                      written = res.summary.chunks.join('');

                assert.equal(res.summary.wrote, 1, `${shape}: fork fallback writes summary`);
                assert.ok(written.includes(commentMarker(reviewId)), `${shape}: summary carries review marker`);
                assert.ok(written.includes(`#pullrequestreview-${reviewId}`), `${shape}: summary links the failing review`);
                assert.ok(written.includes('PLAIN_WORDS_MISSING'), `${shape}: summary names the failure code`);
                assert.ok(written.includes(REVIEW_TEMPLATES[shape]), `${shape}: summary names the shape template`);
                assert.ok(!written.includes(secret), `${shape}: summary leaks no raw review text`);
                assert.ok(!res.notices.join('\n').includes(secret), `${shape}: notice leaks no raw review text`);
                assert.equal(res.notices.length, 1, `${shape}: emits delivery limitation notice`)
            })
        }
    })
});

// ── The judge step's shell glue: the verdict and the comment survive as outputs, and a failure reds ─────
describe('judge step shell glue and report exit codes', () => {
    const judge = blockBody(stepSource(jobSource(source, 'review-body'), 'Judge the review'), 'run');

    /** @summary Builds a temp judge-step harness registered for cleanup on the active test context. */
    function makeJudgeRunner(t) {
        const dir     = mkdtempSync(join(tmpdir(), 'pr-review-judge-')),
              bin     = join(dir, 'node_modules', '.bin'),
              outputs = join(dir, 'outputs'),
              guard   = join(bin, 'neo-agent-skills-pr-review-body');

        t.after(() => rmSync(dir, {force: true, recursive: true}));
        mkdirSync(bin, {recursive: true});

        return (verdict, status, comment) => {
            comment && writeFileSync(join(dir, 'prepared.md'), `${comment}\n`);
            writeFileSync(guard, [
                '#!/usr/bin/env bash',
                comment ? `cp "${join(dir, 'prepared.md')}" "\${COMMENT_FILE}"` : ':',
                `echo '${JSON.stringify(verdict)}'`,
                `exit ${status}`
            ].join('\n'));
            chmodSync(guard, 0o755);
            writeFileSync(outputs, '');

            const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', judge], {
                encoding: 'utf8',
                env     : {...process.env, COMMENT_FILE: join(dir, `comment-${status}.md`), ENVELOPE_FILE: join(dir, 'envelope.json'), GITHUB_OUTPUT: outputs, SKILLS_ROOT: dir}
            });

            assert.equal(result.status, 0, `the judge step records the verdict and leaves the exit to the next step: ${result.stderr}`);
            return readFileSync(outputs, 'utf8')
        }
    }

    it('records status, outcome and multiline comment on a failed verdict', t => {
        const runJudge = makeJudgeRunner(t);

        assert.match(runJudge({outcome: 'fail'}, 1, `${commentMarker(9)}\n## lint\nline two`), /status=1\noutcome=fail\ncomment<<NEO_PR_REVIEW_COMMENT\n<!-- neo-agent-skills:pr-review-lint review=9 -->\n## lint\nline two\n\nNEO_PR_REVIEW_COMMENT/);
    });

    it('writes no comment output on a pass', t => {
        const runJudge = makeJudgeRunner(t);

        assert.match(runJudge({outcome: 'pass'}, 0, null), /^status=0\noutcome=pass\n$/, 'a pass writes no comment output');
    });

    it('records a malformed envelope as an error', t => {
        const runJudge = makeJudgeRunner(t);

        assert.match(runJudge({outcome: 'error'}, 2, null), /status=2\noutcome=error/, 'a malformed envelope is recorded as an error');
    });

    it('the report step reds every verdict but a pass, and a missing one', () => {
        const report = status => spawnSync('bash', ['-e', '-c', 'exit "${STATUS:-1}"'], {env: {...process.env, STATUS: status}}).status;

        assert.deepEqual([report('0'), report('1'), report('2'), report('')], [0, 1, 2, 1], 'the report step reds every verdict but a pass, and a missing one')
    })
});
