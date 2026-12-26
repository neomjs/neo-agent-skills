#!/usr/bin/env node
/** @summary Mutation-sensitive contract checks for the portable PR-body anchor guard. */

import assert                                                        from 'node:assert/strict';
import {spawn, spawnSync}                                            from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir}                                                      from 'node:os';
import {dirname, join}                                               from 'node:path';
import {after, before, describe, it}                                 from 'node:test';
import {fileURLToPath}                                               from 'node:url';
import {compareRunnerJobs, readWorkflows, workflowJobs}              from './ci-job-count.mjs';
import {
    BEFORE_AND_AFTER_ANCHOR,
    CI_JOBS_ANCHOR,
    COLD_LOOK_ANCHOR,
    COLD_LOOK_NA_ANCHOR,
    DELETES_ANCHOR,
    FRAME_CRITIQUE_ANCHOR,
    INVISIBLE_PR_BODY_ANCHORS,
    VISIBLE_PR_BODY_ANCHORS,
    ZERO_PAINT_WITNESS_ANCHOR,
    findBodyViolations,
    findCiJobViolations,
    findDeletesViolations,
    findFrameCritiqueViolations,
    findImageEmbedViolations,
    findRenderedSurfaceViolations,
    hasAnchor,
    matchesRenderedPaths,
    parseRenderedPaths,
    run
} from './check-pr-body.mjs';

const
    here      = dirname(fileURLToPath(import.meta.url)),
    GUARD     = join(here, 'check-pr-body.mjs'),
    // macOS resolves /tmp through a symlink and one arm below asserts what node does with a
    // symlinked entrypoint. Spawning the already-resolved path would decide that arm before it runs.
    CLI_GUARD = GUARD.startsWith('/private/tmp/') ? GUARD.replace('/private/tmp/', '/tmp/') : GUARD;

/** @summary Creates a temp directory removed automatically when the test finishes. */
function makeTempDir(t, prefix = 'pr-body-') {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    t.after(() => rmSync(dir, {force: true, recursive: true}));
    return dir
}

/** @summary A body carrying every anchor as a real line, plus a close target. */
function goodBody(extra = '') {
    return [
        'Resolves #1234',
        '',
        'Evidence: L2 (unit) → L2 required. No residuals.',
        'Deletes: none — test fixture.',
        '',
        '## AC Evidence',
        '| AC-1 | covered |',
        '',
        '## Deltas from ticket',
        'None substantive.',
        '',
        '## Test Evidence',
        'All coverage runs in CI.',
        '',
        '## Post-Merge Validation',
        'None.',
        '',
        'Authored by @neo-opus-grace.',
        extra
    ].join('\n')
}

/** @summary Writes a body fixture to a test-scoped temp file and returns its path. */
function writeBodyFile(t, body) {
    const file = join(makeTempDir(t, 'pr-body-'), 'body.md');
    writeFileSync(file, body);
    return file
}

/** @summary Runs the CLI as a real process. */
function cli(t, args, body, cwd) {
    const file   = writeBodyFile(t, body),
          result = spawnSync(process.execPath, [CLI_GUARD, '--body-file', file, ...args], {
              ...(cwd ? {cwd} : {}),
              encoding: 'utf8'
          });

    return {code: result.status, text: `${result.stdout}${result.stderr}`}
}

/** @summary Helper to run git in a temporary fixture repository. */
function gitIn(repo, ...args) {
    return spawnSync('git', ['-c', 'user.email=ci@example.com', '-c', 'user.name=ci', ...args], {cwd: repo, encoding: 'utf8'})
}

/** @summary Builds a minimal GitHub Actions workflow string for runner-job count fixtures. */
const workflowYaml = (on, jobs) => `name: x\n\non: ${on}\n\njobs:\n${jobs}`;

/** @summary Builds a minimal GitHub Actions job entry for runner-job count fixtures. */
const jobYaml = (id, extra = '') => `  ${id}:\n    runs-on: ubuntu-latest\n${extra}    steps:\n      - run: |\n          echo "  not: a-job"\n`;

/** @summary Returns semantic-contract violations for the self-hosted `pr-body` job in `skill-corpus.yml`. */
function validateSkillCorpusPrBody(source) {
    const failures  = [],
          marker    = '  pr-body:\n',
          start     = source.indexOf(marker),
          tail      = start === -1 ? '' : source.slice(start),
          nextJob   = tail.slice(marker.length).search(/\n  [a-z0-9_-]+:\n/i),
          prBodyJob = start === -1 ? '' : (nextJob === -1 ? tail : tail.slice(0, marker.length + nextJob + 1)),
          code      = prBodyJob.split('\n').filter(line => !/^\s*#/.test(line)).join('\n'),
          headStep  = prBodyJob.match(/- name: Checkout pull-request head PR-body guard\n[\s\S]*?(?=\n      - |\s*$)/)?.[0] || '',
          required  = [
              ['PR trigger types', /^on:\n  pull_request:\n    types: \[opened, edited, synchronize, reopened, ready_for_review\]\n/m, source],
              ['pr-body job id', /^  pr-body:\n/m, prBodyJob],
              ['pr-body stable name', /^    name: PR body\n/m, prBodyJob],
              ['pr-body pull_request guard', /^    if: \$\{\{ github\.event_name == 'pull_request' \}\}\n/m, prBodyJob],
              ['pr-body pull-requests read grant', /^      pull-requests: read\n/m, prBodyJob],
              ['registry version read', /^\s*version="\$\(npm view neo-agent-skills version\)"\s*$/m, prBodyJob],
              ['isolated runner root', /^\s*SKILLS_ROOT: \$\{\{ runner\.temp \}\}\/neo-agent-skills-pr-body\s*$/m, prBodyJob],
              ['isolated exact install', /npm install --prefix "\$\{SKILLS_ROOT\}" --ignore-scripts --package-lock=false --no-save/, prBodyJob],
              ['exact released package spec', /"neo-agent-skills@\$\{SKILLS_VERSION\}"/, prBodyJob],
              ['live PR body fetch', /github\.rest\.pulls\.get/, prBodyJob],
              ['released close-target bin', /"\$\{SKILLS_ROOT\}\/node_modules\/\.bin\/neo-agent-skills-pr-body"\n\s*--body-file "\$\{BODY_FILE\}" --close-target-only/, prBodyJob],
              ['released full-anchor bin', /"\$\{SKILLS_ROOT\}\/node_modules\/\.bin\/neo-agent-skills-pr-body"\n\s*--body-file "\$\{BODY_FILE\}"\s*$/m, prBodyJob],
              ['head checkout ref', /^\s*ref: \$\{\{ github\.event\.pull_request\.head\.sha \}\}\s*$/m, headStep],
              ['head checkout path', /^\s*path: \.head\s*$/m, headStep],
              // The guard imports its job counter, so the sparse head carries both files
              ['head sparse guard path', /^\s*sparse-checkout: \|\n\s*scripts\/check-pr-body\.mjs\n\s*scripts\/ci-job-count\.mjs\n/m, headStep],
              ['head close-target guard', /node \.head\/scripts\/check-pr-body\.mjs\n\s*--body-file "\$\{BODY_FILE\}" --close-target-only/, prBodyJob],
              ['head full-anchor guard', /node \.head\/scripts\/check-pr-body\.mjs\n\s*--body-file "\$\{BODY_FILE\}"\s*$/m, prBodyJob]
          ];

    required.forEach(([label, pattern, target]) => {
        if (!pattern.test(target)) failures.push(`missing ${label}`)
    });

    if ((prBodyJob.match(/if: \$\{\{ startsWith\(github\.event\.pull_request\.user\.login, 'neo-'\) \|\| contains\(github\.event\.pull_request\.labels\.\*\.name, 'ai'\) \}\}/g) || []).length !== 2) {
        failures.push('anchor boundary must gate both released and head anchor steps')
    }
    if ((prBodyJob.match(/if: \$\{\{ github\.event\.pull_request\.user\.type != 'Bot' \}\}/g) || []).length !== 2) {
        failures.push('non-Bot close-target gate must cover both released and head steps')
    }
    if (!/if: \$\{\{ github\.event\.pull_request\.user\.type == 'Bot' \}\}/.test(prBodyJob)) {
        failures.push('missing Bot close-target report step')
    }
    const releasedIdx = prBodyJob.indexOf('neo-agent-skills-pr-body"'),
          headIdx     = prBodyJob.indexOf('path: .head');

    if (releasedIdx === -1 || headIdx === -1 || releasedIdx > headIdx) {
        failures.push('released guard must execute before head checkout')
    }
    const writeCall = code.match(/writeFileSync\([^)]*\)/);
    if (!writeCall || !/\bdata\.body\b/.test(writeCall[0])) {
        failures.push('live body response is not written to BODY_FILE')
    }
    if (/context\.payload\.pull_request\.body/.test(code) || code.split('\n').some(line => /\$\{\{[^}]*\bbody\b/.test(line))) {
        failures.push('PR body read from event payload or interpolated into shell')
    }
    if (/\d+\.\d+\.\d+/.test(prBodyJob)) {
        failures.push('semver literal in pr-body job')
    }

    return failures
}

describe('canonical body and line-anchor matching', () => {
    it('passes the canonical body with no visible or invisible misses', t => {
        const {visible, invisible} = findBodyViolations({body: goodBody()});

        assert.deepEqual(visible, [], 'a complete body must report no visible misses');
        assert.deepEqual(invisible, [], 'a complete body must report no invisible misses');
        assert.equal(cli(t, [], goodBody()).code, 0)
    });

    // Each arm removes one line-matched anchor's heading while leaving the anchor text in prose.
    for (const {anchor} of VISIBLE_PR_BODY_ANCHORS.concat(INVISIBLE_PR_BODY_ANCHORS).filter(spec => spec.match === 'line')) {
        it(`refuses prose-only mention of "${anchor}"`, t => {
            const body = goodBody()
                .split('\n')
                .filter(line => !line.replace(/^[ \t]+/, '').startsWith(anchor))
                .concat([`This PR intentionally omits ${anchor} because everything runs in CI.`])
                .join('\n');

            assert.ok(body.includes(anchor), `fixture must still MENTION ${anchor}, or it proves nothing`);

            const {visible, invisible} = findBodyViolations({body});

            assert.ok(
                visible.includes(anchor) || invisible.includes(anchor),
                `naming "${anchor}" in prose must not satisfy it — this is the #28 defect`
            );

            assert.equal(cli(t, [], body).code, 1, `a prose-only "${anchor}" must exit non-zero`)
        })
    }

    it('rejects a table cell as a line anchor', () => {
        assert.equal(hasAnchor('| ## Test Evidence | present |', {anchor: '## Test Evidence', match: 'line'}), false,
            'a table row opens with `|`, so it is not the anchor line')
    });

    it('accepts an indented line anchor', () => {
        assert.equal(hasAnchor('   ## Test Evidence', {anchor: '## Test Evidence', match: 'line'}), true,
            'indentation is formatting, not evasion')
    });

    it('never names invisible anchors in the CLI failure output', t => {
        const body   = goodBody().split('\n').filter(line => !line.startsWith('Authored by ')).join('\n'),
              {text} = cli(t, [], body);

        INVISIBLE_PR_BODY_ANCHORS.forEach(({anchor}) => {
            assert.ok(!text.includes(anchor), `the failure message must never name the invisible anchor ${anchor}`)
        })
    });

    it('keeps a governance body that discusses AND carries the anchor set green', t => {
        const discursive = goodBody([
            '',
            'This PR explains the anchor set: `## AC Evidence` certifies coverage, `## Test Evidence`',
            'carries outside-CI receipts, `## Post-Merge Validation` lists deferred checks, and',
            '`## Deltas` records scope changes. `Evidence:` and `Authored by ` are line prefixes.'
        ].join('\n'));

        const {visible, invisible} = findBodyViolations({body: discursive});

        assert.deepEqual(visible, [], 'a body that discusses the anchors AND carries them must stay green');
        assert.deepEqual(invisible, [], 'discussion must not disturb the invisible anchors either');
        assert.equal(cli(t, [], discursive).code, 0)
    });

    it('throws when an anchor spec declares no match kind', () => {
        assert.throws(() => hasAnchor('anything', {anchor: '## Nope'}), /declares no match kind/,
            'an undeclared match kind must throw, not default')
    });

    it('declares a known match kind for every visible and invisible anchor', () => {
        [...VISIBLE_PR_BODY_ANCHORS, ...INVISIBLE_PR_BODY_ANCHORS].forEach(spec => {
            assert.ok(['line', 'substring'].includes(spec.match),
                `${spec.anchor} must declare a known match kind, not "${spec.match}"`)
        })
    })
});

describe('fenced and indented code blocks are not sections', () => {
    const withoutTestEvidence = goodBody()
        .split('\n').filter(line => !line.startsWith('## Test Evidence')).join('\n');

    const codeMutants = [
        ['fenced', `${withoutTestEvidence}\n\n\`\`\`md\n## Test Evidence\n\`\`\`\n`],
        ['tilde-fenced', `${withoutTestEvidence}\n\n~~~\n## Test Evidence\n~~~\n`],
        ['4-space indented', `${withoutTestEvidence}\n\n    ## Test Evidence\n`],
        ['tab indented', `${withoutTestEvidence}\n\n\t## Test Evidence\n`]
    ];

    for (const [label, body] of codeMutants) {
        it(`refuses a ${label} "## Test Evidence" heading`, t => {
            assert.ok(body.includes('## Test Evidence'), `${label}: fixture must still CONTAIN the anchor`);
            assert.ok(findBodyViolations({body}).visible.includes('## Test Evidence'),
                `a ${label} "## Test Evidence" must not satisfy the anchor`);
            assert.equal(cli(t, [], body).code, 1, `${label} must exit non-zero`)
        })
    }

    it('accepts a heading indented three spaces', () => {
        const threeSpace = withoutTestEvidence.replace('## AC Evidence', '   ## Test Evidence\n\n## AC Evidence');

        assert.deepEqual(findBodyViolations({body: threeSpace}).visible, [],
            'a heading indented three spaces is still a heading')
    });

    it('still counts real sections above an unterminated fence', () => {
        const unterminated = `${goodBody()}\n\n\`\`\`\n## Test Evidence\n`;

        assert.deepEqual(findBodyViolations({body: unterminated}).visible, [],
            'the REAL sections above an unterminated fence still count')
    })
});

describe('close-target rules', () => {
    const noResolves      = goodBody().replace('Resolves #1234', 'Refs #1234'),
          withoutResolves = goodBody().split('\n').filter(line => !line.startsWith('Resolves ')).join('\n');

    it('refuses a body without Resolves #N', () => {
        assert.ok(findBodyViolations({body: noResolves}).visible.some(v => v.includes('Resolves #N')),
            'a body without `Resolves #N` must be refused')
    });

    it('refuses --draft via strict option parsing', () => {
        assert.throws(() => run(['--draft'], {stdin: noResolves, out: () => {}, error: () => {}}), /Unknown option '--draft'/,
            'a draft flag must be refused, never silently honoured')
    });

    it('refuses two standalone Resolves lines', () => {
        assert.ok(findBodyViolations({body: `Resolves #5678\n${goodBody()}`}).visible.some(v => v.includes('exactly ONE ticket')),
            'two standalone `Resolves` lines must be refused')
    });

    it('refuses Closes #N', () => {
        assert.ok(findBodyViolations({body: goodBody().replace('Resolves #1234', 'Closes #1234')})
            .visible.some(v => v.includes('forbidden')), '`Closes #N` must be refused')
    });

    it('refuses Fixes #N', () => {
        assert.ok(findBodyViolations({body: goodBody().replace('Resolves #1234', 'Fixes #1234')})
            .visible.some(v => v.includes('forbidden')), '`Fixes #N` must be refused')
    });

    const mutants = {
        'mid-prose' : 'This PR Resolves #1234 as a side effect.',
        'fenced'    : '```\nResolves #1234\n```',
        'table cell': '| note | Resolves #1234 |',
        'indented'  : '    Resolves #1234',
        'colon form': 'Resolves: #1234'
    };

    for (const [label, line] of Object.entries(mutants)) {
        it(`refuses a ${label} Resolves expression as the close target`, () => {
            const body = `${line}\n${withoutResolves}`;

            assert.ok(body.includes('Resolves'), `${label}: fixture must still MENTION Resolves`);
            assert.ok(findBodyViolations({body}).visible.some(v => v.includes('Resolves #N')),
                `a ${label} "Resolves" must not satisfy the close target`)
        })
    }

    it('names the comma form under the one-ticket rule without also reporting it absent', () => {
        const comma = `Resolves #1234, #5678\n${withoutResolves}`;

        assert.ok(findBodyViolations({body: comma}).visible.some(v => v.includes('exactly ONE ticket')),
            'the comma form must be named as the one-ticket rule, not merely reported missing');
        assert.ok(!findBodyViolations({body: comma}).visible.some(v => v.startsWith('`Resolves #N` on its own line')),
            'and must not ALSO be reported as absent')
    });

    it('refuses a standalone Refs #N line as a close target', () => {
        assert.ok(findBodyViolations({body: `Refs #1234\n${withoutResolves}`}).visible.some(v => v.includes('Resolves #N')),
            'a standalone `Refs #N` is not a close target')
    })
});

describe('--close-target-only mode and second closing expressions', () => {
    it('passes a human body with one Resolves line', t => {
        const human = 'Adds the missing null check.\n\nResolves #1234';

        assert.equal(cli(t, ['--close-target-only'], human).code, 0, 'a human body with one `Resolves` passes')
    });

    it('refuses a human body with only Refs without naming agent anchors', t => {
        const refsOnly = cli(t, ['--close-target-only'], 'Adds the missing null check.\n\nRefs #1234');

        assert.equal(refsOnly.code, 1, 'a human body with only `Refs` fails');
        assert.ok(refsOnly.text.includes('Resolves #N'), 'and the failure names the close target');
        VISIBLE_PR_BODY_ANCHORS.forEach(({anchor}) => assert.ok(!refsOnly.text.includes(anchor),
            `a close-target failure must not mention the agent anchor ${anchor}`))
    });

    it('refuses two tickets under --close-target-only', t => {
        assert.equal(cli(t, ['--close-target-only'], 'Resolves #1\nResolves #2').code, 1, 'two tickets fail for humans too')
    });

    const bypasses = {
        'lowercase keyword'  : 'resolves #2',
        'colon form'         : 'Resolves: #2',
        'qualified reference': 'Resolves neomjs/neo-agent-skills#2',
        'past tense'         : 'Resolved #2',
        'inline prose'       : 'This also fixes #2.',
        'issue URL'          : 'Closes https://github.com/neomjs/neo/issues/2'
    };

    for (const [label, line] of Object.entries(bypasses)) {
        it(`refuses a second closing reference via ${label} in both scopes`, t => {
            const human = `Resolves #1\n${line}`;

            assert.equal(cli(t, ['--close-target-only'], human).code, 1, `${label}: a second closing reference fails the close-target scope`);
            assert.ok(findBodyViolations({body: `${line}\n${goodBody()}`}).visible.some(v => v.includes('exactly ONE ticket')),
                `${label}: and the full agent scope names the one-ticket rule`)
        })
    }

    it('passes one canonical Resolves line under --close-target-only', t => {
        assert.equal(cli(t, ['--close-target-only'], 'Resolves #1').code, 0, 'one canonical line passes')
    });

    it('passes a trailing period on Resolves under --close-target-only', t => {
        assert.equal(cli(t, ['--close-target-only'], 'Resolves #349.').code, 0, 'a trailing period is one close target')
    });

    it('refuses a comma list with a trailing period under --close-target-only', t => {
        assert.equal(cli(t, ['--close-target-only'], 'Resolves #1, #2.').code, 1, 'a comma list with a period still names two tickets')
    });

    for (const line of ['Refs #2', 'Related: #2', 'see #2', 'Fixed a bug where #2 misrendered']) {
        it(`keeps non-closing reference "${line}" green in both scopes`, t => {
            assert.equal(cli(t, ['--close-target-only'], `Resolves #1\n${line}`).code, 0, `"${line}" is not a closing reference`);
            assert.deepEqual(findBodyViolations({body: `${line}\n${goodBody()}`}).visible, [], `"${line}" keeps the agent scope green`)
        })
    }
});

describe('Deletes: line', () => {
    const withoutDeletes = goodBody()
        .split('\n').filter(line => !line.startsWith(DELETES_ANCHOR)).join('\n');

    it('refuses a body without Deletes: across API and CLI', t => {
        assert.equal(findDeletesViolations(withoutDeletes).length, 1, 'a body without Deletes: must be refused');
        assert.ok(findDeletesViolations(withoutDeletes)[0].startsWith(DELETES_ANCHOR), 'the finding names Deletes:');
        assert.ok(findBodyViolations({body: withoutDeletes}).visible.some(v => v.startsWith(DELETES_ANCHOR)),
            'findBodyViolations surfaces missing Deletes: as a visible violation');

        const cliMissing = cli(t, [], withoutDeletes);

        assert.equal(cliMissing.code, 1, 'CLI exits 1 when Deletes: is absent');
        assert.ok(cliMissing.text.includes(`First missing: ${DELETES_ANCHOR}`), 'CLI names Deletes: on failure')
    });

    for (const valid of [
        `${DELETES_ANCHOR} -1,749 LOC (tests included) — retired seven run-done one-shot scripts`,
        `${DELETES_ANCHOR} +12 / -45 (-33 net LOC, tests included) — replaced legacy parser`,
        `${DELETES_ANCHOR} none — docs-only pointer update`,
        `${DELETES_ANCHOR} N/A — new mechanical guard, no superseded layer`,
        `${DELETES_ANCHOR} none (bug fix in existing path)`,
        `- **${DELETES_ANCHOR}** -42 LOC — removed duplicate helper`,
        `${DELETES_ANCHOR} nonessential wrapper removed (-20 LOC)`
    ]) {
        it(`accepts valid Deletes: line (${valid})`, () => {
            const body = `${withoutDeletes}\n${valid}`;

            assert.deepEqual(findDeletesViolations(body), [], `valid Deletes: line must pass: ${valid}`);
            assert.deepEqual(findBodyViolations({body}).visible, [], `valid Deletes: keeps body green: ${valid}`)
        })
    }

    for (const invalid of [
        DELETES_ANCHOR,
        `${DELETES_ANCHOR}   `,
        `${DELETES_ANCHOR} <net LOC (tests included) + layer replaced/removed, or none — <why>>`,
        `${DELETES_ANCHOR} none`,
        `${DELETES_ANCHOR} none.`,
        `${DELETES_ANCHOR} N/A`,
        `${DELETES_ANCHOR} none —`,
        `${DELETES_ANCHOR} none — <why>`,
        `${DELETES_ANCHOR} none — \`<why>\``,
        `${DELETES_ANCHOR} none ()`,
        `\`${DELETES_ANCHOR}\` none — inline mention`,
        `The ${DELETES_ANCHOR} line is documented elsewhere.`,
        `\`\`\`md\n${DELETES_ANCHOR} none — fenced\n\`\`\``,
        `    ${DELETES_ANCHOR} none — indented`,
        `<!-- ${DELETES_ANCHOR} none — hidden in HTML comment -->`
    ]) {
        it(`refuses invalid Deletes: form (${JSON.stringify(invalid)})`, () => {
            assert.equal(findDeletesViolations(`${withoutDeletes}\n${invalid}`).length, 1,
                `invalid Deletes: form must be refused: ${invalid}`)
        })
    }
});

describe('raw.githubusercontent.com image embeds', () => {
    const
        rawBefore  = 'https://raw.githubusercontent.com/neomjs/neo-stage/13db9fc/docs/before.png',
        blobBefore = 'https://github.com/neomjs/neo-stage/blob/13db9fc/docs/before.png?raw=true',
        rawAfter   = 'https://raw.githubusercontent.com/neomjs/neo-stage/4d59715/docs/after.png',
        blobAfter  = 'https://github.com/neomjs/neo-stage/blob/4d59715/docs/after.png?raw=true',
        rawRefs    = 'https://raw.githubusercontent.com/neomjs/neo-stage/refs/heads/dev/docs/ref.png',
        blobRefs   = 'https://github.com/neomjs/neo-stage/blob/dev/docs/ref.png?raw=true';

    it('flags a Markdown raw.githubusercontent.com image embed and prints the blob?raw=true replacement', t => {
        const body   = goodBody(`\nFrame critique: none seen.\n![before](${rawBefore})`),
              res    = findBodyViolations({body}),
              cliRes = cli(t, [], body);

        assert.equal(res.visible.length, 1);
        assert.ok(res.visible[0].includes(rawBefore), 'finding must name the offending raw.githubusercontent.com URL');
        assert.ok(res.visible[0].includes(blobBefore), 'finding must name the exact blob/<ref>/<path>?raw=true replacement');
        assert.equal(cliRes.code, 1);
        assert.ok(cliRes.text.includes(`First missing: ${res.visible[0]}`), 'CLI must print the finding after First missing:')
    });

    const htmlEmbeds = [
        ['double-quoted <img>', `<img src="${rawAfter}" alt="after">`, rawAfter, blobAfter],
        ['single-quoted <IMG> with attributes', `<IMG width="480" src='${rawAfter}' />`, rawAfter, blobAfter],
        ['refs/heads/<ref> <img>', `<img src="${rawRefs}">`, rawRefs, blobRefs]
    ];

    for (const [label, snippet, rawUrl, expectedBlob] of htmlEmbeds) {
        it(`flags HTML ${label} raw.githubusercontent.com embed`, () => {
            const findings = findImageEmbedViolations(goodBody(`\n${snippet}`));

            assert.equal(findings.length, 1, `HTML embed must be flagged: ${snippet}`);
            assert.ok(findings[0].includes(rawUrl), 'HTML finding must name the raw URL');
            assert.ok(findings[0].includes(expectedBlob), 'HTML finding must name the blob?raw=true replacement')
        })
    }

    it('allows code-wrapped raw URLs, plain links, and blob?raw=true embeds', t => {
        const allowed = goodBody([
            '',
            'Frame critique: none seen.',
            '```md',
            `![fenced](${rawBefore})`,
            `<img src="${rawAfter}">`,
            '```',
            '',
            '~~~html',
            `<img src="${rawBefore}">`,
            '~~~',
            '',
            `    ![indented](${rawBefore})`,
            `\t<img src="${rawAfter}">`,
            '',
            `Inline code: \`![code](${rawBefore})\` and \`\`<img src="${rawAfter}">\`\` or \`curl ${rawBefore}\`.`,
            `Plain link: [raw data](${rawBefore}) and [ curl target ](${rawAfter}).`,
            `Working Markdown embed: ![before](${blobBefore})`,
            `Working HTML embed: <img alt="do not use src=${rawBefore}" src="${blobAfter}" width="400">`
        ].join('\n'));

        assert.deepEqual(findImageEmbedViolations(allowed), [], 'non-embed or code-wrapped raw URLs and blob?raw=true embeds must not trigger');
        assert.deepEqual(findBodyViolations({body: allowed}).visible, [], 'allowed forms must keep findBodyViolations green');
        assert.equal(cli(t, [], allowed).code, 0, 'allowed forms must exit 0')
    })
});

describe('Frame critique: gate', () => {
    const
        frame   = '![changed](https://github.com/neomjs/neo/blob/0b7fa4a/review-evidence/after.png?raw=true)',
        refused = extra => findFrameCritiqueViolations(goodBody(`\n${frame}${extra}`)).length === 1;

    it('requires no critique for a body without a frame', () => {
        assert.deepEqual(findFrameCritiqueViolations(goodBody()), [], 'a body without a frame needs no critique')
    });

    it('refuses a Markdown frame without a critique and names the anchor', () => {
        assert.ok(refused(''), 'a frame without a critique is refused');
        assert.ok(findFrameCritiqueViolations(goodBody(`\n${frame}`))[0].startsWith(FRAME_CRITIQUE_ANCHOR), 'the finding names the line')
    });

    it('refuses an HTML <img> frame without a critique', () => {
        assert.ok(findFrameCritiqueViolations(goodBody('\n<img src="https://github.com/o/r/blob/1/a.png?raw=true" width="300">')).length === 1, 'an <img> frame counts too')
    });

    it('accepts a bold list-item Frame critique line', () => {
        assert.ok(!refused('\n\n- **Frame critique:** the proxy clears the target; the outline is whole.'), 'a critique line satisfies it, list and bold included')
    });

    it('refuses a fenced Frame critique line', () => {
        assert.ok(refused('\n\n```md\nFrame critique: none seen.\n```'), 'a fenced line is documentation, not the line')
    });

    it('refuses an inline-code mention of Frame critique:', () => {
        assert.ok(refused('\n\nThe `Frame critique:` line comes later.'), 'an inline code mention is not the line')
    });

    it('refuses an indented Frame critique line', () => {
        assert.ok(refused('\n\n    Frame critique: none seen.'), 'an indented code line is not the line')
    });

    it('CLI refuses a framed body without critique and names the line', t => {
        const cliRes = cli(t, [], goodBody(`\n${frame}`));

        assert.equal(cliRes.code, 1, 'the CLI refuses the body');
        assert.ok(cliRes.text.includes(`First missing: ${FRAME_CRITIQUE_ANCHOR}`), 'and names the line')
    });

    it('--close-target-only passes a framed body without critique', t => {
        assert.equal(cli(t, ['--close-target-only'], goodBody(`\n${frame}`)).code, 0, 'a human PR is judged on its close target alone')
    })
});

describe('CI runner job budget', () => {
    const
        base   = {'ci.yml': workflowYaml('[pull_request]', jobYaml('unit'))},
        wider  = compareRunnerJobs(base, {
            'ci.yml' : workflowYaml('[pull_request]', jobYaml('unit') + jobYaml('lint')),
            'new.yml': workflowYaml('[push]', jobYaml('e2e', '    strategy:\n      matrix:\n        shard: [1, 2]\n'))
        }),
        fewer  = compareRunnerJobs({'ci.yml': workflowYaml('[pull_request]', jobYaml('unit') + jobYaml('lint'))}, base),
        reason = `${CI_JOBS_ANCHOR} +3 — the shards cannot share a runner: each needs a clean browser profile.`;

    describe('workflowJobs estimation', () => {
        it('counts one job per id', () => {
            assert.deepEqual(workflowJobs(workflowYaml('[pull_request]', jobYaml('a') + jobYaml('b'))), {a: 1, b: 1}, 'a job per id')
        });

        it('counts zero PR jobs for a schedule-only workflow', () => {
            assert.deepEqual(workflowJobs(workflowYaml('\n  schedule:\n    - cron: "0 0 * * *"', jobYaml('a'))), {}, 'a schedule-only workflow starts no PR job')
        });

        it('counts a commented inline trigger', () => {
            assert.deepEqual(workflowJobs(workflowYaml('push # on every push', jobYaml('a'))), {a: 1}, 'a commented inline trigger still counts')
        });

        it('counts a block trigger', () => {
            assert.deepEqual(workflowJobs(workflowYaml('\n  pull_request_target:\n    types: [opened]', jobYaml('a'))), {a: 1}, 'a block trigger counts')
        });

        it('multiplies matrix axes', () => {
            assert.deepEqual(workflowJobs(workflowYaml('[push]', jobYaml('m', '    strategy:\n      matrix:\n        shard: [1, 2, 3]\n        node: [22, 24]\n'))), {m: 6}, 'matrix axes multiply')
        });

        it('counts the fallback list of a fromJSON matrix', () => {
            assert.deepEqual(workflowJobs(workflowYaml('[push]', jobYaml('m', "    strategy:\n      fail-fast: false\n      # a comment\n      matrix:\n        shard: ${{ fromJSON(github.event_name == 'workflow_dispatch' && '[1]' || needs.c.outputs.m || '[1, 2, 3, 4]') }}\n"))), {m: 4}, 'a fromJSON matrix counts its fallback list')
        });

        it('counts block-list matrix entries', () => {
            assert.deepEqual(workflowJobs(workflowYaml('[push]', jobYaml('m', '    strategy:\n      matrix:\n        os:\n          - ubuntu-latest\n          - macos-latest\n'))), {m: 2}, 'a block list counts its entries')
        });

        it('counts include-only matrix entries', () => {
            assert.deepEqual(workflowJobs(workflowYaml('[push]', jobYaml('m', '    strategy:\n      matrix:\n        include:\n          - shard: 1\n          - shard: 2\n          - shard: 3\n'))), {m: 3}, 'an include-only matrix counts its entries')
        });

        it('counts a dynamic matrix once', () => {
            assert.deepEqual(workflowJobs(workflowYaml('[push]', jobYaml('m', '    strategy:\n      matrix: ${{ fromJSON(needs.c.outputs.matrix) }}\n'))), {m: 1}, 'a dynamic matrix counts once')
        })
    });

    describe('compareRunnerJobs', () => {
        it('counts growth for a new job and a new workflow', () => {
            assert.deepEqual(wider, {base: 1, head: 4, grown: [{key: 'ci.yml#lint', from: 0, to: 1}, {key: 'new.yml#e2e', from: 0, to: 2}]}, 'a new job and a new workflow grow the count')
        });

        it('reports no growth when jobs decrease', () => {
            assert.deepEqual(fewer, {base: 2, head: 1, grown: []}, 'fewer jobs grow nothing')
        })
    });

    describe('findCiJobViolations', () => {
        it('refuses job growth without a reason and names the line, budget, and grown jobs', () => {
            const found = findCiJobViolations(goodBody(), wider);

            assert.equal(found.length, 1, 'more jobs without a reason are refused');
            assert.ok(found[0].startsWith(CI_JOBS_ANCHOR) && found[0].includes('20 concurrent runner jobs') && found[0].includes('new.yml#e2e 0 → 2'),
                'the finding names the line, the budget and what grew')
        });

        it('accepts a substantive CI jobs reason', () => {
            assert.deepEqual(findCiJobViolations(goodBody(`\n${reason}`), wider), [], 'a reason satisfies it')
        });

        it('refuses a fenced CI jobs reason', () => {
            assert.equal(findCiJobViolations(goodBody(`\n\`\`\`md\n${reason}\n\`\`\``), wider).length, 1, 'a fenced reason is documentation')
        });

        it('refuses an inline-code mention of CI jobs:', () => {
            assert.equal(findCiJobViolations(goodBody(`\nThe \`${CI_JOBS_ANCHOR}\` line comes later.`), wider).length, 1, 'an inline-code mention is not the line')
        });

        it('refuses the unfilled template line', () => {
            assert.equal(findCiJobViolations(goodBody(`\n${CI_JOBS_ANCHOR} +N — <why they cannot join an existing job>`), wider).length, 1, 'the unfilled template line is not a reason')
        });

        it('refuses a bare CI jobs: line', () => {
            assert.equal(findCiJobViolations(goodBody(`\n${CI_JOBS_ANCHOR}`), wider).length, 1, 'a bare line is not a reason')
        });

        it('refuses a placeholder reason', () => {
            assert.equal(findCiJobViolations(goodBody(`\n${CI_JOBS_ANCHOR} +3 — <reason>`), wider).length, 1, 'a placeholder reason is not a reason')
        });

        it('requires no reason when jobs decrease', () => {
            assert.deepEqual(findCiJobViolations(goodBody(), fewer), [], 'fewer jobs need no reason')
        });

        it('skips judgment when ciJobs is undefined', () => {
            assert.deepEqual(findCiJobViolations(goodBody(), undefined), [], 'without a base the rule is not judged')
        });

        it('surfaces CI job violations through findBodyViolations', () => {
            const found = findCiJobViolations(goodBody(), wider);

            assert.deepEqual(findBodyViolations({body: goodBody(), ciJobs: wider}).visible, found, 'the body check reports it')
        })
    });

    describe('CLI git integration and readWorkflows', () => {
        /** @summary Initializes a temporary git repo with one base workflow commit. */
        function initCiRepo(t) {
            const repo = makeTempDir(t, 'pr-body-ci-');

            mkdirSync(join(repo, '.github', 'workflows'), {recursive: true});
            writeFileSync(join(repo, '.github', 'workflows', 'ci.yml'), base['ci.yml']);
            gitIn(repo, 'init', '-q');
            gitIn(repo, 'add', '.');
            gitIn(repo, 'commit', '-q', '-m', 'base');

            return repo
        }

        it('passes an unchanged tree against --base HEAD', t => {
            const repo = initCiRepo(t);

            assert.equal(cli(t, ['--base', 'HEAD'], goodBody(), repo).code, 0, 'an unchanged tree passes')
        });

        it('refuses a tree that starts more jobs and names what grew', t => {
            const repo = initCiRepo(t);

            writeFileSync(join(repo, '.github', 'workflows', 'ci.yml'), workflowYaml('[pull_request]', jobYaml('unit') + jobYaml('lint')));

            const refused = cli(t, ['--base', 'HEAD'], goodBody(), repo);

            assert.equal(refused.code, 1, 'a tree that starts more jobs is refused');
            assert.ok(refused.text.includes(`First missing: ${CI_JOBS_ANCHOR}`) && refused.text.includes('ci.yml#lint 0 → 1'), 'and names what grew')
        });

        it('passes when a CI jobs reason explains the added job', t => {
            const repo = initCiRepo(t);

            writeFileSync(join(repo, '.github', 'workflows', 'ci.yml'), workflowYaml('[pull_request]', jobYaml('unit') + jobYaml('lint')));

            assert.equal(cli(t, ['--base', 'HEAD'], goodBody(`\n${reason}`), repo).code, 0, 'a reason lets it pass')
        });

        it('skips comparison when --base is omitted', t => {
            const repo = initCiRepo(t);

            writeFileSync(join(repo, '.github', 'workflows', 'ci.yml'), workflowYaml('[pull_request]', jobYaml('unit') + jobYaml('lint')));

            assert.equal(cli(t, [], goodBody(), repo).code, 0, 'without --base nothing is compared')
        });

        it('fails loudly when git cannot read --base', t => {
            const repo   = initCiRepo(t),
                  unread = cli(t, ['--base', 'no-such-ref'], goodBody(), repo);

            assert.equal(unread.code, 1, 'a base git cannot read fails rather than judging nothing');
            assert.ok(unread.text.includes('cannot compare CI jobs against no-such-ref'), 'and says so')
        });

        it('does not charge a branch for jobs cut on the base after fork point', t => {
            const repo = initCiRepo(t);

            writeFileSync(join(repo, '.github', 'workflows', 'ci.yml'), workflowYaml('[pull_request]', jobYaml('unit') + jobYaml('lint')));
            gitIn(repo, 'commit', '-q', '-am', 'lint job');
            gitIn(repo, 'checkout', '-q', '-b', 'feature');
            writeFileSync(join(repo, 'notes.md'), 'a change outside the workflows\n');
            gitIn(repo, 'add', 'notes.md');
            gitIn(repo, 'commit', '-q', '-m', 'feature');
            gitIn(repo, 'checkout', '-q', '-');
            writeFileSync(join(repo, '.github', 'workflows', 'ci.yml'), base['ci.yml']);
            gitIn(repo, 'commit', '-q', '-am', 'cut lint');

            const tip = gitIn(repo, 'rev-parse', 'HEAD').stdout.trim();

            gitIn(repo, 'checkout', '-q', 'feature');
            assert.equal(cli(t, ['--base', tip], goodBody(), repo).code, 0, 'a branch forked before the base cut a job is not charged for it')
        });

        it('reads repository workflows when invoked from a subdirectory', t => {
            const repo = initCiRepo(t);

            writeFileSync(join(repo, '.github', 'workflows', 'ci.yml'), workflowYaml('[pull_request]', jobYaml('unit') + jobYaml('lint') + jobYaml('docs')));
            mkdirSync(join(repo, 'sub'));

            assert.equal(cli(t, ['--base', 'HEAD'], goodBody(), join(repo, 'sub')).code, 1, "a subdirectory still reads the tree's workflows")
        });

        it('readWorkflows returns {} for a tree without .github/workflows', t => {
            const bare = makeTempDir(t, 'pr-body-ci-bare-');

            assert.deepEqual(readWorkflows({root: bare}), {}, 'a tree without .github/workflows starts no jobs')
        });

        it('readWorkflows returns {} for a commit without .github/workflows', t => {
            const repo  = initCiRepo(t),
                  empty = gitIn(repo, 'commit-tree', '4b825dc642cb6eb9a060e54bf8d69288fbee4904', '-m', 'empty').stdout.trim();

            assert.deepEqual(readWorkflows({root: repo, ref: empty}), {}, 'a commit without .github/workflows starts no jobs')
        });

        it('readWorkflows throws for a ref git cannot read', t => {
            const repo = initCiRepo(t);

            assert.throws(() => readWorkflows({root: repo, ref: 'no-such-ref'}), 'a ref git cannot read throws')
        })
    })
});

describe('stdin handling, --body-file, --help, and empty bodies', () => {
    const openStdin = (args, timeout = 5000) => new Promise(resolve => {
        const child = spawn(process.execPath, [CLI_GUARD, ...args], {stdio: ['pipe', 'pipe', 'pipe']}),
              timer = setTimeout(() => {child.kill(); resolve('hung')}, timeout);

        child.on('exit', code => {clearTimeout(timer); resolve(code)})
    });

    it('--body-file <path> passes with stdin left open', async t => {
        assert.equal(await openStdin(['--body-file', writeBodyFile(t, goodBody())]), 0, 'a body file passes with stdin left open')
    });

    it('--body-file=<path> fails on its own merits with stdin left open', async t => {
        assert.equal(await openStdin([`--body-file=${writeBodyFile(t, 'Resolves #1')}`]), 1, 'and fails on its own merits, in both flag forms')
    });

    it('--help exits 0 with stdin left open', async () => {
        assert.equal(await openStdin(['--help']), 0, '--help exits 0 with stdin left open')
    });

    it('-h exits 0 with stdin left open', async () => {
        assert.equal(await openStdin(['-h']), 0, '-h exits 0 with stdin left open')
    });

    it('run --help exits 0 and documents every CLI flag', () => {
        const helpOut = [];

        assert.equal(run(['--help'], {out: line => helpOut.push(line), error: () => {}}), 0);

        const helpText = helpOut.join('\n');

        ['--base', '--body-file', '--close-target-only', '--rendered-paths', '--help'].forEach(flag => {
            assert.ok(helpText.includes(flag), `--help output must document ${flag}`)
        })
    });

    it('passes a valid piped body', () => {
        assert.equal(spawnSync(process.execPath, [CLI_GUARD], {input: goodBody()}).status, 0, 'a piped body still passes')
    });

    it('fails an empty piped body', () => {
        assert.equal(spawnSync(process.execPath, [CLI_GUARD], {input: ''}).status, 1, 'an empty piped body fails')
    });

    it('fails an empty body file', t => {
        assert.equal(cli(t, [], '').code, 1, 'an empty body file fails')
    })
});

describe('rendered-surface pair and cold-look gate', () => {
    const
        baseImg = 'https://github.com/neomjs/neo/blob/base/before.png?raw=true',
        headImg = 'https://github.com/neomjs/neo/blob/head/after.png?raw=true',
        pairPrefix = `\nFrame critique: none.\n${BEFORE_AND_AFTER_ANCHOR}\n![before](${baseImg})\n![after](${headImg})\n`,
        validPairAndColdLook = goodBody([
            '',
            'Frame critique: none.',
            `${BEFORE_AND_AFTER_ANCHOR}`,
            '### Before',
            `![before](${baseImg})`,
            '### After',
            `<img src="${headImg}" alt="after">`,
            '',
            `${COLD_LOOK_ANCHOR}`,
            'Reader A: 8/10. Reader B: 9/10.'
        ].join('\n'));

    describe('parseRenderedPaths', () => {
        it('accepts an empty JSON array', () => {
            assert.deepEqual(parseRenderedPaths('[]'), [])
        });

        it('accepts a JSON array of glob strings', () => {
            assert.deepEqual(parseRenderedPaths('["apps/**", "examples/**/*.png"]'), ['apps/**', 'examples/**/*.png'])
        });

        for (const bad of [undefined, '', 'not-json', '{}', 'null', '"apps/**"', '[123]', '[""]', '["   "]', '[" apps/** "]']) {
            it(`rejects invalid input ${JSON.stringify(bad)}`, () => {
                assert.throws(() => parseRenderedPaths(bad), Error, `parseRenderedPaths must reject ${JSON.stringify(bad)}`)
            })
        }
    });

    describe('matchesRenderedPaths', () => {
        it('returns false for empty changed files', () => {
            assert.equal(matchesRenderedPaths([], ['apps/**']), false, 'empty changed files never match')
        });

        it('returns false for empty patterns', () => {
            assert.equal(matchesRenderedPaths(['apps/portal/View.mjs'], []), false, 'empty patterns never match')
        });

        it('returns false when no changed file matches', () => {
            assert.equal(matchesRenderedPaths(['README.md', 'scripts/check.mjs'], ['apps/**', 'examples/**']), false)
        });

        it('returns true for a matching POSIX path', () => {
            assert.equal(matchesRenderedPaths(['apps/portal/View.mjs'], ['apps/**']), true)
        });

        it('normalizes Windows separators to POSIX', () => {
            assert.equal(matchesRenderedPaths(['apps\\portal\\View.mjs'], ['apps/**']), true, 'Windows separators normalize to POSIX')
        })
    });

    describe('findRenderedSurfaceViolations', () => {
        it('imposes no obligation on non-rendered diffs', () => {
            assert.deepEqual(findRenderedSurfaceViolations(goodBody(), {renderedSurface: false}), [], 'non-rendered diffs carry no surface obligation')
        });

        it('reports both findings when pair and cold look are absent', () => {
            const missingBoth = findRenderedSurfaceViolations(goodBody());

            assert.equal(missingBoth.length, 2, 'missing both pair and cold look reports two findings');
            assert.ok(missingBoth[0].includes(BEFORE_AND_AFTER_ANCHOR) && missingBoth[0].includes(ZERO_PAINT_WITNESS_ANCHOR));
            assert.ok(missingBoth[1].includes(COLD_LOOK_ANCHOR) && missingBoth[1].includes(COLD_LOOK_NA_ANCHOR))
        });

        it('does not count images placed after the next ## heading', () => {
            const outsidePair = goodBody([
                '',
                'Frame critique: none.',
                `${BEFORE_AND_AFTER_ANCHOR}`,
                'See frames below.',
                '## Extra',
                `![before](${baseImg})`,
                `![after](${headImg})`,
                `${COLD_LOOK_ANCHOR}`,
                'Reader A: 8/10. Reader B: 8/10.'
            ].join('\n'));

            assert.equal(findRenderedSurfaceViolations(outsidePair).length, 1, 'images after the next ## do not satisfy ## Before and after')
        });

        it('fails the pair check when only one frame plus an inline-code embed appear', () => {
            const oneFrameOnly = goodBody([
                '',
                'Frame critique: none.',
                `${BEFORE_AND_AFTER_ANCHOR}`,
                `![before](${baseImg})`,
                `![code-wrapped](https://example.com/nope.png)`.replace(/^/, '`').concat('`'),
                `${COLD_LOOK_ANCHOR}`,
                'Reader A: 8/10. Reader B: 8/10.'
            ].join('\n'));

            assert.equal(findRenderedSurfaceViolations(oneFrameOnly).length, 1, 'a single frame plus an inline-code embed fails the pair check')
        });

        it('accepts ### subheadings inside ## Before and after alongside ## Cold look', () => {
            assert.deepEqual(findRenderedSurfaceViolations(validPairAndColdLook), [], '### subheadings stay inside ## Before and after and pass with ## Cold look');
            assert.deepEqual(findBodyViolations({body: validPairAndColdLook, renderedSurface: true}).visible, [])
        });

        it('fails both checks when frame pair and ## Cold look are inside an HTML comment', () => {
            const commentedOutEvidence = goodBody([
                '',
                'Frame critique: none.',
                `${BEFORE_AND_AFTER_ANCHOR}`,
                '<!--',
                `![before](${baseImg})`,
                `![after](${headImg})`,
                `${COLD_LOOK_ANCHOR}`,
                'Reader A: 8/10. Reader B: 9/10.',
                '-->'
            ].join('\n'));

            assert.equal(findRenderedSurfaceViolations(commentedOutEvidence).length, 2,
                'HTML-commented frame pair and ## Cold look must fail both rendered-surface checks')
        });

        it('fails the pair check for single-line HTML-commented frame embeds', () => {
            const singleLineHiddenPair = goodBody([
                '',
                'Frame critique: none.',
                `${BEFORE_AND_AFTER_ANCHOR}`,
                `<!-- ![before](${baseImg}) -->`,
                `<!-- ![after](${headImg}) -->`,
                `${COLD_LOOK_ANCHOR}`,
                'Reader A: 8/10. Reader B: 9/10.'
            ].join('\n'));

            assert.equal(findRenderedSurfaceViolations(singleLineHiddenPair).length, 1,
                'single-line HTML-commented frame embeds must fail the pair check')
        });

        it('fails both checks when a zero-paint waiver is hidden in an HTML comment', () => {
            const hiddenZeroPaintWaiver = goodBody([
                '',
                `<!-- ${ZERO_PAINT_WITNESS_ANCHOR} npm run theme-equality — 0 differences -->`
            ].join('\n'));

            assert.equal(findRenderedSurfaceViolations(hiddenZeroPaintWaiver).length, 2,
                'HTML-commented zero-paint waiver must not waive rendered-surface checks')
        });

        it('fails the cold-look check for HTML-commented Cold look: n/a and comment-prefixed ## Cold look', () => {
            const hiddenColdLookNa = goodBody([
                '',
                'Frame critique: none.',
                `${BEFORE_AND_AFTER_ANCHOR}`,
                `![before](${baseImg})`,
                `![after](${headImg})`,
                `<!-- ${COLD_LOOK_NA_ANCHOR} — bugfix only -->`,
                `<!-- prefix --> ${COLD_LOOK_ANCHOR}`
            ].join('\n'));

            assert.equal(findRenderedSurfaceViolations(hiddenColdLookNa).length, 1,
                'HTML-commented Cold look: n/a waiver and HTML-block-prefixed ## Cold look must fail the cold-look check')
        });

        it('accepts visible frame pair with trailing HTML comments', () => {
            const visibleWithTrailingComment = goodBody([
                '',
                'Frame critique: none.',
                `${BEFORE_AND_AFTER_ANCHOR}`,
                `![before](${baseImg}) <!-- base frame -->`,
                `![after](${headImg}) <!-- head frame -->`,
                `${COLD_LOOK_ANCHOR}`,
                'Reader A: 8/10. Reader B: 9/10.'
            ].join('\n'));

            assert.deepEqual(findRenderedSurfaceViolations(visibleWithTrailingComment), [],
                'visible frame pair with trailing HTML comments still passes')
        });

        it('does not let a fence marker inside an HTML comment swallow following visible evidence', () => {
            const visibleAfterCommentContainingFence = goodBody([
                '',
                '<!--',
                '```',
                '-->',
                'Frame critique: none.',
                `${BEFORE_AND_AFTER_ANCHOR}`,
                `![before](${baseImg})`,
                `![after](${headImg})`,
                `${COLD_LOOK_ANCHOR}`,
                'Reader A: 8/10. Reader B: 9/10.'
            ].join('\n'));

            assert.deepEqual(findRenderedSurfaceViolations(visibleAfterCommentContainingFence), [],
                'a standalone fence marker inside an HTML comment must not swallow visible evidence that follows')
        });

        it('does not let a comment opener inside a code fence swallow following visible evidence', () => {
            const visibleAfterFenceContainingCommentOpen = goodBody([
                '',
                '```html',
                '<!-- literal comment inside code fence',
                '```',
                'Frame critique: none.',
                `${BEFORE_AND_AFTER_ANCHOR}`,
                `![before](${baseImg})`,
                `![after](${headImg})`,
                `${COLD_LOOK_ANCHOR}`,
                'Reader A: 8/10. Reader B: 9/10.'
            ].join('\n'));

            assert.deepEqual(findRenderedSurfaceViolations(visibleAfterFenceContainingCommentOpen), [],
                'a comment opener inside a fenced code block must not swallow visible evidence that follows')
        });

        for (const witness of [
            `${ZERO_PAINT_WITNESS_ANCHOR} npm run theme-equality — 0 differences`,
            `${ZERO_PAINT_WITNESS_ANCHOR} \`npm run theme-equality\` — 0 differences`,
            `- **${ZERO_PAINT_WITNESS_ANCHOR}** \`npm run theme-equality\` — 0 differences.`
        ]) {
            it(`accepts valid zero-paint witness (${witness})`, () => {
                assert.deepEqual(findRenderedSurfaceViolations(goodBody(`\n${witness}`)), [], `valid zero-paint witness passes: ${witness}`)
            })
        }

        for (const badWitness of [
            `${ZERO_PAINT_WITNESS_ANCHOR} <command> — 0 differences`,
            `${ZERO_PAINT_WITNESS_ANCHOR} \`<command>\` — 0 differences`,
            `${ZERO_PAINT_WITNESS_ANCHOR} — 0 differences`,
            `${ZERO_PAINT_WITNESS_ANCHOR} \`\` — 0 differences`,
            `${ZERO_PAINT_WITNESS_ANCHOR} npm run theme-equality — 2 differences`,
            `\`${ZERO_PAINT_WITNESS_ANCHOR} npm run theme-equality — 0 differences\``,
            `\`\`\`md\n${ZERO_PAINT_WITNESS_ANCHOR} npm run theme-equality — 0 differences\n\`\`\``,
            `    ${ZERO_PAINT_WITNESS_ANCHOR} npm run theme-equality — 0 differences`
        ]) {
            it(`refuses invalid zero-paint witness (${JSON.stringify(badWitness)})`, () => {
                assert.equal(findRenderedSurfaceViolations(goodBody(`\n${badWitness}`)).length, 2,
                    `invalid zero-paint witness must not waive: ${badWitness}`)
            })
        }

        for (const validColdNa of [
            `${COLD_LOOK_NA_ANCHOR} — bugfix only, no new composition`,
            `- **${COLD_LOOK_NA_ANCHOR}** — token rename only`
        ]) {
            it(`accepts valid Cold look: n/a (${validColdNa})`, () => {
                assert.deepEqual(findRenderedSurfaceViolations(goodBody(`${pairPrefix}${validColdNa}`)), [],
                    `valid Cold look: n/a passes: ${validColdNa}`)
            })
        }

        for (const badColdLook of [
            'This PR omits ## Cold look because it is minor.',
            `${COLD_LOOK_NA_ANCHOR} — <reason>`,
            `${COLD_LOOK_NA_ANCHOR} —`,
            `\`${COLD_LOOK_NA_ANCHOR} — bugfix only\``,
            `\`\`\`md\n${COLD_LOOK_ANCHOR}\n\`\`\``,
            `    ${COLD_LOOK_NA_ANCHOR} — bugfix only`
        ]) {
            it(`refuses invalid cold-look form (${JSON.stringify(badColdLook)})`, () => {
                const violations = findRenderedSurfaceViolations(goodBody(`${pairPrefix}${badColdLook}`));

                assert.equal(violations.length, 1, `invalid cold-look form must fail: ${badColdLook}`);
                assert.ok(violations[0].includes(COLD_LOOK_ANCHOR))
            })
        }
    });

    describe('CLI integration with git diff', () => {
        it('passes a non-matching diff without pair or cold look', t => {
            const repo = makeTempDir(t, 'pr-body-rendered-');

            mkdirSync(join(repo, 'apps', 'portal'), {recursive: true});
            writeFileSync(join(repo, 'README.md'), 'init\n');
            writeFileSync(join(repo, 'apps', 'portal', 'View.mjs'), 'export default 1;\n');
            gitIn(repo, 'init', '-q');
            gitIn(repo, 'add', '.');
            gitIn(repo, 'commit', '-q', '-m', 'base');
            writeFileSync(join(repo, 'README.md'), 'docs edit\n');
            gitIn(repo, 'commit', '-q', '-am', 'docs');

            assert.equal(cli(t, ['--base', 'HEAD~1', '--rendered-paths', '["apps/**"]'], goodBody(), repo).code, 0,
                'AC-4: non-matching diff passes without pair or cold look')
        });

        describe('matching rendered-path diff', () => {
            let repo;

            before(() => {
                repo = mkdtempSync(join(tmpdir(), 'pr-body-rendered-'));
                mkdirSync(join(repo, 'apps', 'portal'), {recursive: true});
                writeFileSync(join(repo, 'README.md'), 'init\n');
                writeFileSync(join(repo, 'apps', 'portal', 'View.mjs'), 'export default 1;\n');
                gitIn(repo, 'init', '-q');
                gitIn(repo, 'add', '.');
                gitIn(repo, 'commit', '-q', '-m', 'base');
                writeFileSync(join(repo, 'README.md'), 'docs edit\n');
                gitIn(repo, 'commit', '-q', '-am', 'docs');
                writeFileSync(join(repo, 'apps', 'portal', 'View.mjs'), 'export default 2;\n');
                gitIn(repo, 'commit', '-q', '-am', 'render edit')
            });

            after(() => {
                repo && rmSync(repo, {force: true, recursive: true})
            });

            it('fails a matching diff without pair and names ## Before and after', t => {
                const refused = cli(t, ['--base', 'HEAD~2', '--rendered-paths', '["apps/**"]'], goodBody(), repo);

                assert.equal(refused.code, 1, 'AC-1: matching diff without pair fails');
                assert.ok(refused.text.includes(`First missing: ${BEFORE_AND_AFTER_ANCHOR}`), 'CLI names ## Before and after')
            });

            it('passes a matching diff with pair and ## Cold look', t => {
                assert.equal(cli(t, ['--base', 'HEAD~2', '--rendered-paths', '["apps/**"]'], validPairAndColdLook, repo).code, 0,
                    'AC-1 + AC-3: matching diff with pair and ## Cold look passes')
            });

            it('passes a matching diff with pair and Cold look: n/a', t => {
                assert.equal(cli(t, ['--base', 'HEAD~2', '--rendered-paths', '["apps/**"]'],
                    goodBody(`${pairPrefix}${COLD_LOOK_NA_ANCHOR} — bugfix only`), repo).code, 0,
                    'AC-3: matching diff with pair and Cold look: n/a passes')
            });

            it('passes a matching diff with Zero-paint witness', t => {
                assert.equal(cli(t, ['--base', 'HEAD~2', '--rendered-paths', '["apps/**"]'],
                    goodBody(`\n${ZERO_PAINT_WITNESS_ANCHOR} npm run theme-equality — 0 differences`), repo).code, 0,
                    'AC-2: matching diff with Zero-paint witness passes')
            });

            it('imposes no requirement when --rendered-paths is empty', t => {
                assert.equal(cli(t, ['--base', 'HEAD~2', '--rendered-paths', '[]'], goodBody(), repo).code, 0,
                    'AC-4: empty rendered-paths imposes no rendered-surface requirement')
            });

            it('imposes no requirement when --rendered-paths is passed without --base', t => {
                assert.equal(cli(t, ['--rendered-paths', '["apps/**"]'], goodBody(), repo).code, 0,
                    'AC-4: --rendered-paths without --base does not fail open or enforce without a diff')
            });

            for (const badArg of ['not-json', '{"a":1}', '[""]', '[" apps/** "]']) {
                it(`exits 1 with diagnostic for malformed --rendered-paths ${badArg}`, t => {
                    const badRes = cli(t, ['--base', 'HEAD~2', '--rendered-paths', badArg], goodBody(), repo);

                    assert.equal(badRes.code, 1, `malformed --rendered-paths ${badArg} must exit 1`);
                    assert.ok(badRes.text.includes('check-pr-body:'), `malformed --rendered-paths ${badArg} prints diagnostic`)
                })
            }
        })
    })
});

describe('package.json wiring', () => {
    const pkg = JSON.parse(readFileSync(join(here, '../package.json'), 'utf8'));

    it('declares the neo-agent-skills-pr-body bin entry', () => {
        assert.equal(pkg.bin['neo-agent-skills-pr-body'], './scripts/check-pr-body.mjs')
    });

    it('exposes ./pr-body in package exports', () => {
        assert.equal(pkg.exports['./pr-body'], './scripts/check-pr-body.mjs', 'package exports must expose ./pr-body')
    });

    it('ships scripts/check-pr-body.mjs in package files', () => {
        assert.ok(pkg.files.includes('scripts/check-pr-body.mjs'), 'the guard must ship in the package')
    });

    it('ships scripts/ci-job-count.mjs in package files', () => {
        assert.ok(pkg.files.includes('scripts/ci-job-count.mjs'), 'and the job counter it imports')
    })
});

describe('skill-corpus.yml pr-body workflow contract', () => {
    const workflow = readFileSync(join(here, '../.github/workflows/skill-corpus.yml'), 'utf8');

    it('passes the live skill-corpus.yml pr-body contract', () => {
        assert.deepEqual(validateSkillCorpusPrBody(workflow), [], 'skill-corpus.yml pr-body contract must pass')
    });

    const mutations = [
        ['dropping edited event type', s => s.replace('opened, edited, synchronize', 'opened, synchronize'), 'missing PR trigger types'],
        ['dropping pull_request job guard', s => s.replace("  pr-body:\n    name: PR body\n    if: ${{ github.event_name == 'pull_request' }}\n", "  pr-body:\n    name: PR body\n"), 'missing pr-body pull_request guard'],
        ['reading version from package.json instead of registry', s => s.replace('version="$(npm view neo-agent-skills version)"', 'version="$(jq -r .version package.json)"'), 'missing registry version read'],
        ['dropping released guard invocation', s => s.replaceAll('"${SKILLS_ROOT}/node_modules/.bin/neo-agent-skills-pr-body"', 'node .head/scripts/check-pr-body.mjs'), 'missing released close-target bin'],
        ['dropping head guard invocation', s => s.replaceAll('node .head/scripts/check-pr-body.mjs', '"${SKILLS_ROOT}/node_modules/.bin/neo-agent-skills-pr-body"'), 'missing head close-target guard'],
        ['pinning a literal version', s => s.replace('"neo-agent-skills@${SKILLS_VERSION}"', '"neo-agent-skills@0.1.46"'), 'missing exact released package spec'],
        ['reading stale event payload body', s => s.replace('data.body', 'context.payload.pull_request.body'), 'PR body read from event payload or interpolated into shell']
    ];

    for (const [label, mutate, expected] of mutations) {
        it(`catches mutation: ${label}`, () => {
            const mutated  = mutate(workflow),
                  failures = validateSkillCorpusPrBody(mutated);

            assert.notEqual(mutated, workflow, `${label}: mutation must change workflow`);
            assert.ok(failures.includes(expected), `${label}: expected "${expected}", got ${failures.join(', ')}`)
        })
    }
});
