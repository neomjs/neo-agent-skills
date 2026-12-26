#!/usr/bin/env node
/**
 * @summary Mutation-sensitive contract checks for `.github/workflows/reusable-pr-approval-freshness.yml`.
 *
 * Verifies the Layer-2 Check Run workflow's security and lifecycle invariants:
 * - `workflow_call`-only entry supporting `pull_request_target`, `pull_request`, and `pull_request_review`;
 * - least-privilege permissions (`contents: read` top-level; `contents: read`, `pull-requests: read`, `checks: write` on job);
 * - release-tag pinning (`@refs/tags/v${SKILLS_VERSION}`), API-read `package.json`, no version literals, immutable `runner.temp` install;
 * - ZERO working-tree checkout (`actions/checkout` absent) — bare git repo in `runner.temp` only, safe under `pull_request_target`;
 * - fetches every unique eligible (`OWNER`, `MEMBER`, `COLLABORATOR`) approved commit SHA without duplicating review-state logic or fetching PR commits;
 * - no `${{ ... }}` interpolation inside shell or script bodies, and no raw PR/review body reads;
 * - live script execution against mocked GitHub APIs covering eligible-SHA collection, merged-PR skip, Check Run `neutral`/`success` mapping, error handling, and HTTP 403 summary fallback.
 *
 * Run: `node scripts/test-reusable-pr-approval-freshness.mjs`
 */

import assert                                             from 'node:assert/strict';
import {execFileSync, spawnSync}                          from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir}                                           from 'node:os';
import {dirname, join}                                    from 'node:path';
import {fileURLToPath}                                    from 'node:url';
import {judgeApprovalFreshness}                           from './check-approval-freshness.mjs';

const
    here         = dirname(fileURLToPath(import.meta.url)),
    workflowPath = join(here, '..', '.github', 'workflows', 'reusable-pr-approval-freshness.yml'),
    source       = readFileSync(workflowPath, 'utf8'),
    scratch      = [];

let mutationCount = 0;

/** @summary Isolates one top-level job so a sibling cannot satisfy its contract. */
function jobSource(text, jobId) {
    const marker = `  ${jobId}:\n`,
          start  = text.indexOf(`\n${marker}`) + 1;

    if (start === 0) return '';

    const after = text.slice(start + marker.length),
          next  = after.search(/^  [a-z0-9_-]+:\n/m);

    return marker + (next === -1 ? after : after.slice(0, next))
}

/** @summary One named step's source, from its `- name:` line to the next step or comment block. */
function stepSource(job, name) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    return job.match(new RegExp(`      - name: ${escaped}\\n[\\s\\S]*?(?=\\n      (?:- |#)|\\s*$)`))?.[0] || ''
}

/** @summary Extracts a de-indented block scalar (`script: |` or `run: |`). */
function blockBody(step, key) {
    const match = `${step}\n`.match(new RegExp(`\\n( +)${key}: \\|\\n((?:\\1  .*\\n|\\n)+)`));

    return match ? match[2].replace(new RegExp(`^${match[1]}  `, 'gm'), '') : ''
}

/**
 * @summary Returns named contract violations in one workflow source string.
 * @param {String} text
 * @returns {String[]}
 */
export function validateReusablePrApprovalFreshness(text) {
    const
        failures    = [],
        code        = text.split('\n').filter(line => !/^\s*#/.test(line)).join('\n'),
        job         = jobSource(text, 'approval-freshness'),
        versionStep = stepSource(job, 'Skills version'),
        refStep     = stepSource(job, 'Release ref'),
        installStep = stepSource(job, 'Install immutable guard'),
        readStep    = stepSource(job, 'Read live pull-request state and reviews'),
        rosterStep  = stepSource(job, 'Read the team roster'),
        fetchStep   = stepSource(job, 'Fetch bare pull-request history'),
        evalStep    = stepSource(job, 'Evaluate approval freshness'),
        publishStep = stepSource(job, 'Publish approval-freshness Check Run'),
        blocks      = [...text.matchAll(/\n( +)(?:run|script): \|\n((?:\1  .*\n|\n)+)/g)].map(match => match[2]),
        required    = [
            ['workflow-call trigger', /^on:\n  workflow_call:\n/m],
            ['read-only top-level grant', /^permissions:\n  contents: read\n\n/m],
            ['approval-freshness job id', /^  approval-freshness:\n/m],
            ['approval-freshness stable name', /^    name: Approval freshness\n/m, job],
            ['merged PR skip', /^    if: \$\{\{ github\.event\.pull_request\.merged != true \}\}\n/m, job],
            ['job permissions', /^    permissions:\n      contents: read\n      pull-requests: read\n      checks: write\n/m, job],
            ['supported events gate', /github\.event_name != 'pull_request_target' && github\.event_name != 'pull_request' && github\.event_name != 'pull_request_review'/, job],
            ['version reads own repo', /WORKFLOW_REPO: \$\{\{ job\.workflow_repository \}\}/, versionStep],
            ['version reads own sha', /WORKFLOW_SHA: \$\{\{ job\.workflow_sha \}\}/, versionStep],
            ['version reads package.json over API', /gh api -H 'Accept: application\/vnd\.github\.raw\+json' "repos\/\$\{WORKFLOW_REPO\}\/contents\/package\.json\?ref=\$\{WORKFLOW_SHA\}" \| jq -r \.version/, versionStep],
            ['release tag enforced', /WORKFLOW_REF: \$\{\{ job\.workflow_ref \}\}[\s\S]*!= \*"@refs\/tags\/v\$\{SKILLS_VERSION\}"/, refStep],
            ['immutable guard install', /SKILLS_ROOT: \$\{\{ runner\.temp \}\}\/neo-agent-skills-approval-freshness\n[\s\S]*?npm install --prefix "\$\{SKILLS_ROOT\}" --ignore-scripts --package-lock=false --no-save\n\s+"neo-agent-skills@\$\{SKILLS_VERSION\}"/, installStep],
            ['header documents live base-tip resolution', /refs\/heads\/<base\.ref>[\s\S]*STALE_APPROVAL_UNVERIFIABLE_DELTA/],
            ['live PR read', /github\.rest\.pulls\.get\(/, readStep],
            ['live base ref output', /pr\.base\?\.ref[\s\S]*core\.setOutput\('base_ref', baseRef\)/, readStep],
            ['live reviews read', /github\.rest\.pulls\.listReviews\(/, readStep],
            ['eligible reviewer filter for fetched SHAs', /new Set\(\['OWNER', 'MEMBER', 'COLLABORATOR'\]\)[\s\S]*APPROVED_SHAS_FILE/, readStep],
            ['roster cloned to runner.temp', /ROSTER_DIR: \$\{\{ runner\.temp \}\}\/team-roster/, rosterStep],
            ['fetch step id and live base ref input', /^        id: fetch\n[\s\S]*BASE_REF: \$\{\{ steps\.pr\.outputs\.base_ref \}\}/m, fetchStep],
            ['bare git init in runner.temp', /PR_GIT_DIR: \$\{\{ runner\.temp \}\}\/pr-git[\s\S]*git init --bare --quiet "\$\{PR_GIT_DIR\}"/, fetchStep],
            ['live base tip null-OID fail-closed sentinel', /base_tip_sha="0000000000000000000000000000000000000000"/, fetchStep],
            ['bare fetch of live base tip, PR head, and every eligible approved SHA', /check-ref-format "refs\/heads\/\$\{BASE_REF\}"[\s\S]*fetch --no-tags origin "refs\/heads\/\$\{BASE_REF\}"[\s\S]*rev-parse --verify "FETCH_HEAD\^\{commit\}"[\s\S]*fetch --no-tags origin "refs\/pull\/\$\{PR_NUMBER\}\/head"[\s\S]*while IFS= read -r sha[\s\S]*fetch --no-tags origin "\$\{sha\}"[\s\S]*done < "\$\{APPROVED_SHAS_FILE\}"[\s\S]*ls-remote --refs origin "refs\/heads\/\$\{BASE_REF\}"[\s\S]*echo "base_sha=\$\{base_tip_sha\}" >> "\$GITHUB_OUTPUT"/, fetchStep],
            ['packaged guard receives live base tip from fetch step', /BASE_SHA: \$\{\{ steps\.fetch\.outputs\.base_sha \}\}[\s\S]*--cwd "\$\{PR_GIT_DIR\}"[\s\S]*"\$\{SKILLS_ROOT\}\/node_modules\/\.bin\/neo-agent-skills-approval-freshness" "\$\{args\[@\]\}"/, evalStep],
            ['Check Run publish with neutral/success', /conclusion = verdict\.outcome === 'stale' \? 'neutral' : 'success'[\s\S]*github\.rest\.checks\.create\([\s\S]*name\s*:\s*'Approval freshness'/, publishStep],
            ['HTTP 403 summary fallback', /status !== 403[\s\S]*resource not accessible by integration[\s\S]*core\.summary[\s\S]*\.write\(\)[\s\S]*core\.notice\(/, publishStep]
        ];

    required.forEach(([label, pattern, scope = text]) => !pattern.test(scope) && failures.push(label));

    const triggerBlock = text.match(/^on:\n([\s\S]*?)\njobs:/m)?.[1] || '';
    if (!triggerBlock || /^  (?:pull_request|pull_request_target|pull_request_review|push|workflow_dispatch|schedule):/m.test(triggerBlock)) {
        failures.push('direct event trigger present')
    }

    // pull_request_target safety and single source of truth invariants.
    if (/actions\/checkout@/.test(code)) failures.push('working-tree checkout present under pull_request_target');
    if (/\bnpm (?:ci|run|exec)\b|\bnpx\b|uses: \.\//.test(code)) failures.push('runs pull-request code');
    if (/listCommits|COMMITS_FILE|--commits-file/.test(code)) failures.push('fetches PR commits unnecessarily');
    if (/pr\.base\?\.sha|pull_request\.base\.sha|steps\.pr\.outputs\.base_sha/.test(code)) failures.push('uses stale pull_request.base.sha instead of live base tip');
    if (/CHANGES_REQUESTED|DISMISSED|latestByReviewer/.test(code)) failures.push('duplicates review-state resolution in workflow');
    if (/github\.event\.pull_request|github\.head_ref|github\.sha/.test(rosterStep)) failures.push('roster read from PR');
    if (/context\.payload\.(?:pull_request|review)\.body/.test(code)) failures.push('reads untrusted body from event payload');
    if (/\d+\.\d+\.\d+/.test(text)) failures.push('version literal present');
    if (blocks.some(block => block.includes('${{'))) failures.push('expression inside a script or run body');
    if (/continue-on-error:\s*true/.test(code)) failures.push('continue-on-error present');

    return [...new Set(failures)]
}

/** @summary Asserts one mutation changes the workflow and trips the expected contract failure. */
function expectMutationFailure(label, mutate, expected) {
    const mutated = mutate(source);

    assert.notEqual(mutated, source, `${label}: mutation changed nothing`);
    const failures = validateReusablePrApprovalFreshness(mutated);
    assert.ok(failures.includes(expected), `${label}: expected "${expected}", got ${failures.join(', ')}`);
    mutationCount++
}

assert.deepEqual(validateReusablePrApprovalFreshness(source), [], 'canonical reusable approval-freshness workflow violates its own contract');

[
    ['direct trigger added', s => s.replace('  workflow_call:\n', '  pull_request_target:\n'), 'workflow-call trigger'],
    ['top-level write permission', s => s.replace('permissions:\n  contents: read\n\n', 'permissions:\n  checks: write\n\n'), 'read-only top-level grant'],
    ['checks write dropped from job', s => s.replace('      checks: write\n', ''), 'job permissions'],
    ['merged skip dropped', s => s.replace('    if: ${{ github.event.pull_request.merged != true }}\n', ''), 'merged PR skip'],
    ['pull_request_review dropped from event gate', s => s.replace(" && github.event_name != 'pull_request_review'", ''), 'supported events gate'],
    ['tag pin relaxed', s => s.replace('!= *"@refs/tags/v${SKILLS_VERSION}"', '== ""'), 'release tag enforced'],
    ['install allows lifecycle scripts', s => s.replace('--ignore-scripts ', ''), 'immutable guard install'],
    ['working-tree checkout added', s => s.replace('      - uses: actions/setup-node@v7\n', '      - uses: actions/checkout@v7\n      - uses: actions/setup-node@v7\n'), 'working-tree checkout present under pull_request_target'],
    ['non-bare git init', s => s.replace('git init --bare --quiet "${PR_GIT_DIR}"', 'git init --quiet "${PR_GIT_DIR}"'), 'bare git init in runner.temp'],
    ['guard omits bare repo --cwd', s => s.replace('            --cwd "${PR_GIT_DIR}"\n', ''), 'packaged guard receives live base tip from fetch step'],
    ['read step falls back to stale pr.base.sha', s => s.replace("baseRef = String(pr.base?.ref || '').trim(),", "baseRef = String(pr.base?.sha || '').trim(),"), 'uses stale pull_request.base.sha instead of live base tip'],
    ['fetch step drops live refs/heads fetch', s => s.replace('fetch --no-tags origin "refs/heads/${BASE_REF}"', 'fetch --no-tags origin "${BASE_REF}"'), 'bare fetch of live base tip, PR head, and every eligible approved SHA'],
    ['fetch step drops null-OID fail-closed sentinel', s => s.replace('base_tip_sha="0000000000000000000000000000000000000000"', 'base_tip_sha=""'), 'live base tip null-OID fail-closed sentinel'],
    ['eval step reads stale pr base_sha output', s => s.replace('BASE_SHA: ${{ steps.fetch.outputs.base_sha }}', 'BASE_SHA: ${{ steps.pr.outputs.base_sha }}'), 'uses stale pull_request.base.sha instead of live base tip'],
    ['commits fetch reintroduced', s => s.replace('fs.writeFileSync(process.env.REVIEWS_FILE', 'await github.rest.pulls.listCommits({});\n            fs.writeFileSync(process.env.REVIEWS_FILE'), 'fetches PR commits unnecessarily'],
    ['workflow duplicates newest-approval state machine', s => s.replace('const reviews      = [],', 'const latestByReviewer = new Map();\n            const reviews      = [],'), 'duplicates review-state resolution in workflow'],
    ['version literal inserted', s => s.replace('SKILLS_VERSION: ${{ steps.version.outputs.version }}', "SKILLS_VERSION: '2.34.0'"), 'version literal present'],
    ['expression interpolated in run', s => s.replace('echo "This workflow requires', 'echo "${{ github.actor }} requires'), 'expression inside a script or run body'],
    ['roster read from PR ref', s => s.replace('ROSTER_REF: ${{ inputs.team_roster_ref }}', 'ROSTER_REF: ${{ github.event.pull_request.head.sha }}'), 'roster read from PR'],
    ['stale mapped to failure instead of neutral', s => s.replace("? 'neutral' : 'success'", "? 'failure' : 'success'"), 'Check Run publish with neutral/success'],
    ['HTTP 403 fallback removed', s => s.replace('.write();', ';'), 'HTTP 403 summary fallback'],
    ['continue-on-error added', s => s.replace('      - name: Release ref\n', '      - name: Release ref\n        continue-on-error: true\n'), 'continue-on-error present']
].forEach(([label, mutate, expected]) => expectMutationFailure(label, mutate, expected));

// ── Execute workflow github-script steps against mocks ───────────────────────────────────────────
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

/** @summary Executes a `github-script` block with injected globals. */
function runGithubScript(step, globals) {
    return new AsyncFunction(...Object.keys(globals), blockBody(step, 'script'))(...Object.values(globals))
}

try {
    const
        job          = jobSource(source, 'approval-freshness'),
        readStep     = stepSource(job, 'Read live pull-request state and reviews'),
        publishStep  = stepSource(job, 'Publish approval-freshness Check Run'),
        headSha      = 'a'.repeat(40),
        baseSha      = 'b'.repeat(40),
        approvedSha1 = 'c'.repeat(40),
        approvedSha2 = 'd'.repeat(40),
        strangerSha  = 'e'.repeat(40);

    // 1. Read live PR state and reviews — collects every unique eligible non-head approved SHA, ignores strangers, skips listCommits
    {
        const dir              = mkdtempSync(join(tmpdir(), 'freshness-wf-read-')),
              reviewsFile      = join(dir, 'reviews.json'),
              approvedShasFile = join(dir, 'approved-shas.txt'),
              outputs          = {};
        scratch.push(dir);

        await runGithubScript(readStep, {
            context: {payload: {pull_request: {number: 76}}, repo: {owner: 'neomjs', repo: 'neo-agent-skills'}},
            core   : {setOutput: (k, v) => { outputs[k] = v }},
            github : {
                rest: {
                    pulls: {
                        get        : async () => ({data: {author_association: 'FIRST_TIME_CONTRIBUTOR', base: {ref: 'dev', sha: baseSha}, head: {sha: headSha}, merged: false, user: {login: 'outside-dev'}}}),
                        listCommits: async () => { throw new Error('listCommits must not be called') },
                        listReviews: async () => ({data: [
                            {author_association: 'MEMBER', commit_id: approvedSha1, id: 1, state: 'APPROVED', submitted_at: '2026-12-20T10:00:00Z', user: {login: 'neo-opus-vega'}},
                            {author_association: 'COLLABORATOR', commit_id: approvedSha2, id: 2, state: 'APPROVED', submitted_at: '2026-12-20T10:05:00Z', user: {login: 'neo-opus-ada'}},
                            {author_association: 'OWNER', commit_id: headSha, id: 3, state: 'APPROVED', submitted_at: '2026-12-20T10:10:00Z', user: {login: 'tobiu'}},
                            {author_association: 'NONE', commit_id: strangerSha, id: 4, state: 'APPROVED', submitted_at: '2026-12-20T10:15:00Z', user: {login: 'stranger'}},
                            {author_association: 'MEMBER', commit_id: approvedSha1, id: 5, state: 'APPROVED', submitted_at: '2026-12-20T10:20:00Z', user: {login: 'neo-gpt-euclid'}}
                        ]})
                    }
                }
            },
            process: {env: {APPROVED_SHAS_FILE: approvedShasFile, REVIEWS_FILE: reviewsFile}},
            require: name => {
                assert.equal(name, 'node:fs');
                return {writeFileSync}
            }
        });

        assert.equal(outputs.merged, 'false');
        assert.equal(outputs.head_sha, headSha);
        assert.equal(outputs.base_ref, 'dev');
        assert.equal(outputs.base_sha, undefined, 'read step must output live base_ref, never stale pr.base.sha');
        assert.equal(JSON.parse(readFileSync(reviewsFile, 'utf8')).truncated, false);
        assert.deepEqual(
            readFileSync(approvedShasFile, 'utf8').split('\n').filter(Boolean),
            [approvedSha1, approvedSha2],
            'approved-shas.txt lists every unique eligible non-head approved SHA only'
        )
    }

    // 2. Merged PR short-circuits cleanly without fetching reviews
    {
        const outputs = {};
        let reviewCalls = 0;

        await runGithubScript(readStep, {
            context: {payload: {pull_request: {number: 76}}, repo: {owner: 'neomjs', repo: 'neo-agent-skills'}},
            core   : {setOutput: (k, v) => { outputs[k] = v }},
            github : {
                rest: {
                    pulls: {
                        get        : async () => ({data: {merged: true}}),
                        listReviews: async () => { reviewCalls++; return {data: []} }
                    }
                }
            },
            process: {env: {APPROVED_SHAS_FILE: '', REVIEWS_FILE: ''}},
            require: () => ({writeFileSync})
        });

        assert.equal(outputs.merged, 'true');
        assert.equal(reviewCalls, 0)
    }

    // 3. Publish Check Run: stale -> neutral, pass -> success, error -> throws, HTTP 403 -> summary fallback
    {
        const dir = mkdtempSync(join(tmpdir(), 'freshness-wf-pub-'));
        scratch.push(dir);

        const runPublish = async (verdict, {createError = null} = {}) => {
            const verdictFile = join(dir, 'verdict.json'),
                  summaryFile = join(dir, 'summary.md'),
                  created     = [],
                  notices     = [],
                  summaryRows = [];

            writeFileSync(verdictFile, JSON.stringify(verdict));
            writeFileSync(summaryFile, `### Approval freshness\n\n${verdict.statusDescription}\n`);

            await runGithubScript(publishStep, {
                context: {repo: {owner: 'neomjs', repo: 'neo-agent-skills'}},
                core   : {
                    notice : message => notices.push(message),
                    summary: {
                        addRaw(chunk) { summaryRows.push(chunk); return this },
                        async write() { return this }
                    }
                },
                github : {
                    rest: {
                        checks: {
                            create: async payload => {
                                if (createError) throw createError;
                                created.push(payload)
                            }
                        }
                    }
                },
                process: {env: {PR_NUMBER: '76', SUMMARY_FILE: summaryFile, VERDICT_FILE: verdictFile}},
                require: name => {
                    assert.equal(name, 'node:fs');
                    return {existsSync: () => true, readFileSync}
                }
            });

            return {created, notices, summary: summaryRows.join('')}
        };

        const staleRes = await runPublish({
            code             : 'STALE_APPROVAL_CONTENT_CHANGED',
            headSha,
            outcome          : 'stale',
            statusDescription: `Stale approval: @neo-opus-vega approved ${approvedSha1.slice(0, 7)}, head moved to ${headSha.slice(0, 7)} with content changes`
        });
        assert.equal(staleRes.created.length, 1);
        assert.equal(staleRes.created[0].name, 'Approval freshness');
        assert.equal(staleRes.created[0].conclusion, 'neutral');
        assert.equal(staleRes.created[0].head_sha, headSha);
        assert.match(staleRes.created[0].output.title, /Stale approval:/);

        const passRes = await runPublish({
            code             : 'APPROVED_CURRENT',
            headSha,
            outcome          : 'pass',
            statusDescription: `Approval by @neo-opus-vega matches current head ${headSha.slice(0, 7)}`
        });
        assert.equal(passRes.created.length, 1);
        assert.equal(passRes.created[0].conclusion, 'success');

        const err403 = Object.assign(new Error('Resource not accessible by integration'), {
            response: {data: {message: 'Resource not accessible by integration'}, status: 403},
            status  : 403
        });
        const fallback = await runPublish({
            code             : 'STALE_APPROVAL_CONTENT_CHANGED',
            headSha,
            outcome          : 'stale',
            statusDescription: `Stale approval: @neo-opus-vega approved ${approvedSha1.slice(0, 7)}, head moved to ${headSha.slice(0, 7)} with content changes`
        }, {createError: err403});
        assert.equal(fallback.created.length, 0);
        assert.equal(fallback.notices.length, 1);
        assert.match(fallback.notices[0], /HTTP 403/);
        assert.match(fallback.summary, /Approval freshness/);

        const err500 = Object.assign(new Error('Internal Server Error'), {status: 500});
        await assert.rejects(
            runPublish({code: 'APPROVED_CURRENT', headSha, outcome: 'pass', statusDescription: 'ok'}, {createError: err500}),
            /Internal Server Error/
        );

        await assert.rejects(
            runPublish({code: 'REVIEWS_TRUNCATED', headSha, outcome: 'error', statusDescription: 'truncated'}),
            /REVIEWS_TRUNCATED/
        )
    }

    // 4. Execute extracted `Fetch bare pull-request history` shell block against a real bare origin remote
    {
        const fetchStep = stepSource(job, 'Fetch bare pull-request history'),
              runScript = blockBody(fetchStep, 'run'),
              workDir   = mkdtempSync(join(tmpdir(), 'freshness-wf-fetch-')),
              originDir = join(workDir, 'origin.git'),
              env       = {
                  ...process.env,
                  GIT_AUTHOR_EMAIL   : 't@t.t',
                  GIT_AUTHOR_NAME    : 't',
                  GIT_COMMITTER_EMAIL: 't@t.t',
                  GIT_COMMITTER_NAME : 't'
              },
              g         = (args, input) => execFileSync('git', ['-C', originDir, ...args], {
                  encoding: 'utf8',
                  env,
                  input,
                  stdio   : [input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe']
              }).trim();
        scratch.push(workDir);

        execFileSync('git', ['init', '-q', '--bare', originDir], {stdio: 'ignore'});
        const blob     = text => g(['hash-object', '-w', '--stdin'], `${text}\n`),
              safe     = blob('safe'),
              vuln     = blob('vulnerable'),
              feat     = blob('feature'),
              tSafe    = g(['mktree'], `100644 blob ${safe}\tf\n`),
              tVuln    = g(['mktree'], `100644 blob ${vuln}\tf\n`),
              tPr      = g(['mktree'], `100644 blob ${vuln}\tf\n100644 blob ${feat}\tg\n`),
              c0       = g(['commit-tree', tSafe, '-m', 'base: f is safe']),
              c1       = g(['commit-tree', tVuln, '-p', c0, '-m', 'base: vuln']),
              baseTip  = g(['commit-tree', tSafe, '-p', c1, '-m', 'base: revert']),
              approved = g(['commit-tree', tPr, '-p', c1, '-m', 'PR approved on C1']),
              rewHead  = g(['commit-tree', tPr, '-p', c0, '-m', 'PR rewritten on C0']);

        g(['update-ref', 'refs/heads/dev', baseTip]);
        g(['update-ref', 'refs/pull/76/head', rewHead]);
        g(['update-ref', 'refs/heads/approved-keep', approved]);

        const runFetch = ({approvedShas, baseRef}) => {
            const prGitDir   = join(workDir, `pr-git-${Math.random().toString(16).slice(2)}`),
                  shasFile   = join(workDir, `shas-${Math.random().toString(16).slice(2)}.txt`),
                  outputFile = join(workDir, `out-${Math.random().toString(16).slice(2)}.txt`);

            writeFileSync(shasFile, approvedShas.map(s => `${s}\n`).join(''));
            writeFileSync(outputFile, '');

            const res = spawnSync('bash', ['-eo', 'pipefail', '-c', runScript], {
                encoding: 'utf8',
                env     : {
                    ...process.env,
                    APPROVED_SHAS_FILE: shasFile,
                    BASE_REF          : baseRef,
                    GITHUB_OUTPUT     : outputFile,
                    GITHUB_TOKEN      : 'fixture-token',
                    HEAD_SHA          : rewHead,
                    PR_GIT_DIR        : prGitDir,
                    PR_NUMBER         : '76',
                    REPO_URL          : originDir,
                    SERVER_URL        : 'https://github.com'
                }
            });

            assert.equal(res.status, 0, `Fetch bare pull-request history exited ${res.status}: ${res.stderr}`);
            const match = readFileSync(outputFile, 'utf8').match(/^base_sha=([0-9a-f]{40,64})$/m);
            assert.ok(match, `expected base_sha output in GITHUB_OUTPUT, got: ${readFileSync(outputFile, 'utf8')}`);

            return {baseSha: match[1], prGitDir}
        };

        // 4a. Live base tip resolved from refs/heads/dev -> catches backward fork point
        const live = runFetch({approvedShas: [approved], baseRef: 'dev'});
        assert.equal(live.baseSha, baseTip, 'bare fetch resolves --base to live refs/heads/dev tip');
        const staleVerdict = judgeApprovalFreshness({
            authorAssociation: 'NONE',
            authorLogin      : 'outside-dev',
            baseSha          : live.baseSha,
            cwd              : live.prGitDir,
            headSha          : rewHead,
            reviews          : [{author_association: 'MEMBER', commit_id: approved, id: 1, state: 'APPROVED', submitted_at: '2026-01-01T00:00:00Z', user: {login: 'reviewer'}}]
        });
        assert.equal(staleVerdict.code, 'STALE_APPROVAL_CONTENT_CHANGED');
        assert.ok(staleVerdict.detail.includes(c0.slice(0, 7)) && staleVerdict.detail.includes(c1.slice(0, 7)));

        // 4b. Fetch failure (missing base ref) -> fails closed via null OID -> STALE_APPROVAL_UNVERIFIABLE_DELTA
        const failed = runFetch({approvedShas: [approved], baseRef: 'deleted-branch'});
        assert.equal(failed.baseSha, '0'.repeat(40), 'failed live-tip fetch outputs null-OID sentinel');
        const unvVerdict = judgeApprovalFreshness({
            authorAssociation: 'NONE',
            authorLogin      : 'outside-dev',
            baseSha          : failed.baseSha,
            cwd              : failed.prGitDir,
            headSha          : rewHead,
            reviews          : [{author_association: 'MEMBER', commit_id: approved, id: 1, state: 'APPROVED', submitted_at: '2026-01-01T00:00:00Z', user: {login: 'reviewer'}}]
        });
        assert.equal(unvVerdict.code, 'STALE_APPROVAL_UNVERIFIABLE_DELTA', 'failed live-tip fetch fails closed as unverifiable');

        // 4c. Empty APPROVED_SHAS_FILE resolves live base tip via ls-remote
        const empty = runFetch({approvedShas: [], baseRef: 'dev'});
        assert.equal(empty.baseSha, baseTip, 'empty approved-SHAs path still resolves live refs/heads/dev tip via ls-remote')
    }

    console.log(`reusable-pr-approval-freshness: canonical contract + ${mutationCount} negative mutations + script & bare-fetch arms passed`);
} finally {
    scratch.forEach(dir => rmSync(dir, {force: true, recursive: true}))
}
