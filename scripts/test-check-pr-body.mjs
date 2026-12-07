#!/usr/bin/env node
/** @summary Mutation-sensitive contract checks for the portable PR-body anchor guard. */

import assert                                   from 'node:assert/strict';
import {spawn, spawnSync}                       from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir}                                 from 'node:os';
import {dirname, join}                          from 'node:path';
import {fileURLToPath}                          from 'node:url';
import {compareRunnerJobs, readWorkflows, workflowJobs} from './ci-job-count.mjs';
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
    CLI_GUARD = GUARD.startsWith('/private/tmp/') ? GUARD.replace('/private/tmp/', '/tmp/') : GUARD,
    scratch   = [];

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

/** @summary Runs the CLI as a real process. */
function cli(args, body) {
    const dir  = mkdtempSync(join(tmpdir(), 'pr-body-'));
    const file = join(dir, 'body.md');

    scratch.push(dir);
    writeFileSync(file, body);

    const result = spawnSync(process.execPath, [CLI_GUARD, '--body-file', file, ...args], {encoding: 'utf8'});

    return {code: result.status, text: `${result.stdout}${result.stderr}`}
}

// ── The canonical body passes ──────────────────────────────────────────────────────────────────
{
    const {visible, invisible} = findBodyViolations({body: goodBody()});

    assert.deepEqual(visible, [], 'a complete body must report no visible misses');
    assert.deepEqual(invisible, [], 'a complete body must report no invisible misses');
    assert.equal(cli([], goodBody()).code, 0)
}

// ── THE SUBSTRING DEFECT: naming an anchor in prose must NOT satisfy it ────────────────────────
//
// The previous gate used `body.includes(anchor)` against the whole body. Every anchor also appears
// in bodies that DISCUSS the anchors, so a body that never carried the section passed by mentioning
// it. Measured on the restoration PR: deleting the `## Deltas` heading left three surviving prose
// occurrences and the check stayed green.
//
// Each arm below removes one anchor's LINE while leaving the anchor's text in prose. Under the old
// substring rule every one of these was green.
VISIBLE_PR_BODY_ANCHORS.concat(INVISIBLE_PR_BODY_ANCHORS).filter(spec => spec.match === 'line').forEach(({anchor}) => {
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

    assert.equal(cli([], body).code, 1, `a prose-only "${anchor}" must exit non-zero`)
});

// ── A table cell does not satisfy an anchor ────────────────────────────────────────────────────
{
    assert.equal(hasAnchor('| ## Test Evidence | present |', {anchor: '## Test Evidence', match: 'line'}), false,
        'a table row opens with `|`, so it is not the anchor line');
    assert.equal(hasAnchor('   ## Test Evidence', {anchor: '## Test Evidence', match: 'line'}), true,
        'indentation is formatting, not evasion')
}

// ── The close-target rules ─────────────────────────────────────────────────────────────────────
{
    const noResolves = goodBody().replace('Resolves #1234', 'Refs #1234');

    assert.ok(findBodyViolations({body: noResolves}).visible.some(v => v.includes('Resolves #N')),
        'a body without `Resolves #N` must be refused');

    // No draft exception any more (@tobiu, 2026-09-23: "zero exceptions"): the CLI has no `--draft`
    // flag, and strict argument parsing refuses one rather than ignoring it.
    assert.throws(() => run(['--draft'], {stdin: noResolves, out: () => {}, error: () => {}}), /Unknown option '--draft'/,
        'a draft flag must be refused, never silently honoured');

    // Exactly ONE ticket: a second standalone line is named as the rule it breaks.
    assert.ok(findBodyViolations({body: `Resolves #5678\n${goodBody()}`}).visible.some(v => v.includes('exactly ONE ticket')),
        'two standalone `Resolves` lines must be refused');

    assert.ok(findBodyViolations({body: goodBody().replace('Resolves #1234', 'Closes #1234')})
        .visible.some(v => v.includes('forbidden')), '`Closes #N` must be refused');

    assert.ok(findBodyViolations({body: goodBody().replace('Resolves #1234', 'Fixes #1234')})
        .visible.some(v => v.includes('forbidden')), '`Fixes #N` must be refused')
}

// ── The failure message never enumerates the anchor set ────────────────────────────────────────
//
// A message listing every missing anchor is a template an agent can satisfy without writing the
// sections — the anchor-stuffing this split exists to defeat. At most one diagnostic anchor, and
// never an invisible one.
{
    const body = goodBody().split('\n').filter(line => !line.startsWith('Authored by ')).join('\n'),
          {text} = cli([], body);

    INVISIBLE_PR_BODY_ANCHORS.forEach(({anchor}) => {
        assert.ok(!text.includes(anchor), `the failure message must never name the invisible anchor ${anchor}`)
    })
}

// ── NO REGRESSION: a governance body that DISCUSSES the anchor set stays green ─────────────────
//
// The arm that keeps the fix from overshooting. Bodies in this repository routinely name every
// anchor in prose while also carrying the sections — this comment block does it. Line-anchoring
// must refuse a body that only *mentions* an anchor without refusing one that mentions AND carries.
{
    const discursive = goodBody([
        '',
        'This PR explains the anchor set: `## AC Evidence` certifies coverage, `## Test Evidence`',
        'carries outside-CI receipts, `## Post-Merge Validation` lists deferred checks, and',
        '`## Deltas` records scope changes. `Evidence:` and `Authored by ` are line prefixes.'
    ].join('\n'));

    const {visible, invisible} = findBodyViolations({body: discursive});

    assert.deepEqual(visible, [], 'a body that discusses the anchors AND carries them must stay green');
    assert.deepEqual(invisible, [], 'discussion must not disturb the invisible anchors either');
    assert.equal(cli([], discursive).code, 0)
}

// ── An anchor with no declared match kind THROWS rather than picking one ────────────────────────
//
// An unnamed default is how the substring rule survived unexamined: nobody chose it, so nobody
// reviewed it. A declaration error must be loud at the point of declaration.
{
    assert.throws(() => hasAnchor('anything', {anchor: '## Nope'}), /declares no match kind/,
        'an undeclared match kind must throw, not default');

    [...VISIBLE_PR_BODY_ANCHORS, ...INVISIBLE_PR_BODY_ANCHORS].forEach(spec => {
        assert.ok(['line', 'substring'].includes(spec.match),
            `${spec.anchor} must declare a known match kind, not "${spec.match}"`)
    })
}

// ── A CODE anchor is not a section: fenced and indented blocks are not content ─────────────────
//
// The first fix taught the gate that a sentence naming `## Deltas` is not the section, and left it
// believing a FENCED one is. Same defect, one level in. Both arms delete the real line and leave
// the anchor visible in a place a reader would call code.
{
    const withoutTestEvidence = goodBody()
        .split('\n').filter(line => !line.startsWith('## Test Evidence')).join('\n');

    const fenced = `${withoutTestEvidence}\n\n\`\`\`md\n## Test Evidence\n\`\`\`\n`,
          tilde  = `${withoutTestEvidence}\n\n~~~\n## Test Evidence\n~~~\n`,
          indent = `${withoutTestEvidence}\n\n    ## Test Evidence\n`,
          tabbed = `${withoutTestEvidence}\n\n\t## Test Evidence\n`;

    [['fenced', fenced], ['tilde-fenced', tilde], ['4-space indented', indent], ['tab indented', tabbed]]
        .forEach(([label, body]) => {
            assert.ok(body.includes('## Test Evidence'), `${label}: fixture must still CONTAIN the anchor`);
            assert.ok(findBodyViolations({body}).visible.includes('## Test Evidence'),
                `a ${label} "## Test Evidence" must not satisfy the anchor`);
            assert.equal(cli([], body).code, 1, `${label} must exit non-zero`)
        });

    // NO OVERSHOOT: Markdown permits up to three spaces before a heading, and a real body may
    // carry one. Rejecting that would trade this defect for a false negative.
    const threeSpace = withoutTestEvidence.replace('## AC Evidence', '   ## Test Evidence\n\n## AC Evidence');

    assert.deepEqual(findBodyViolations({body: threeSpace}).visible, [],
        'a heading indented three spaces is still a heading');

    // An unterminated fence swallows the rest of the body — a real hazard, so it is asserted
    // rather than left to chance.
    const unterminated = `${goodBody()}\n\n\`\`\`\n## Test Evidence\n`;

    assert.deepEqual(findBodyViolations({body: unterminated}).visible, [],
        'the REAL sections above an unterminated fence still count');
}

// ── The close target is a STANDALONE line, exactly as §9.1 promises ────────────────────────────
//
// `pull-request-workflow.md` §9.1: "standalone Resolves #TICKET_ID", and "comma-separated
// `Resolves #X, #Y` is forbidden". The previous pattern searched the whole raw body, so every
// mutant below satisfied a rule that forbids it.
{
    const withoutResolves = goodBody()
        .split('\n').filter(line => !line.startsWith('Resolves ')).join('\n');

    const mutants = {
        'mid-prose'  : 'This PR Resolves #1234 as a side effect.',
        'fenced'     : '```\nResolves #1234\n```',
        'table cell' : '| note | Resolves #1234 |',
        'indented'   : '    Resolves #1234',
        'colon form' : 'Resolves: #1234'
    };

    Object.entries(mutants).forEach(([label, line]) => {
        const body = `${line}\n${withoutResolves}`;

        assert.ok(body.includes('Resolves'), `${label}: fixture must still MENTION Resolves`);
        assert.ok(findBodyViolations({body}).visible.some(v => v.includes('Resolves #N')),
            `a ${label} "Resolves" must not satisfy the close target`)
    });

    // The comma form is a close target the author wrote DELIBERATELY, so it earns its own message
    // rather than being reported as absent.
    const comma = `Resolves #1234, #5678\n${withoutResolves}`;

    assert.ok(findBodyViolations({body: comma}).visible.some(v => v.includes('exactly ONE ticket')),
        'the comma form must be named as the one-ticket rule, not merely reported missing');
    assert.ok(!findBodyViolations({body: comma}).visible.some(v => v.startsWith('`Resolves #N` on its own line')),
        'and must not ALSO be reported as absent');

    // A standalone `Refs` never stands in for the close target.
    assert.ok(findBodyViolations({body: `Refs #1234\n${withoutResolves}`}).visible.some(v => v.includes('Resolves #N')),
        'a standalone `Refs #N` is not a close target')
}

// ── --close-target-only judges the close target alone (every PR, any author) ──────────────────
//
// A human contributor's PR is held to the repository's one rule, not to the agent template: the
// anchors are absent from this fixture, and the verdict must not mention them either way.
{
    const human = 'Adds the missing null check.\n\nResolves #1234';

    assert.equal(cli(['--close-target-only'], human).code, 0, 'a human body with one `Resolves` passes');

    const refsOnly = cli(['--close-target-only'], 'Adds the missing null check.\n\nRefs #1234');

    assert.equal(refsOnly.code, 1, 'a human body with only `Refs` fails');
    assert.ok(refsOnly.text.includes('Resolves #N'), 'and the failure names the close target');
    VISIBLE_PR_BODY_ANCHORS.forEach(({anchor}) => assert.ok(!refsOnly.text.includes(anchor),
        `a close-target failure must not mention the agent anchor ${anchor}`));

    assert.equal(cli(['--close-target-only'], 'Resolves #1\nResolves #2').code, 1, 'two tickets fail for humans too')
}

// ── One canonical line does not make a second closing expression inert ──────────────────────────
//
// GitHub closes on any-case keywords, an optional colon, a qualified target and inline prose. Each bypass below
// passed the canonical-line count alone; each must now fail in BOTH scopes, while non-closing references stay green.
{
    const bypasses = {
        'lowercase keyword'  : 'resolves #2',
        'colon form'         : 'Resolves: #2',
        'qualified reference': 'Resolves neomjs/neo-agent-skills#2',
        'past tense'         : 'Resolved #2',
        'inline prose'       : 'This also fixes #2.',
        'issue URL'          : 'Closes https://github.com/neomjs/neo/issues/2'
    };

    Object.entries(bypasses).forEach(([label, line]) => {
        const human = `Resolves #1\n${line}`;

        assert.equal(cli(['--close-target-only'], human).code, 1, `${label}: a second closing reference fails the close-target scope`);
        assert.ok(findBodyViolations({body: `${line}\n${goodBody()}`}).visible.some(v => v.includes('exactly ONE ticket')),
            `${label}: and the full agent scope names the one-ticket rule`)
    });

    // Controls for the same entry point: the canonical line alone passes, and references GitHub does not act on
    // never count as a second target.
    assert.equal(cli(['--close-target-only'], 'Resolves #1').code, 0, 'one canonical line passes');
    // GitHub closes on a trailing period too, as an outside author's tool writes it; a comma list stays two tickets
    assert.equal(cli(['--close-target-only'], 'Resolves #349.').code, 0, 'a trailing period is one close target');
    assert.equal(cli(['--close-target-only'], 'Resolves #1, #2.').code, 1, 'a comma list with a period still names two tickets');
    ['Refs #2','Related: #2', 'see #2', 'Fixed a bug where #2 misrendered'].forEach(line => {
        assert.equal(cli(['--close-target-only'], `Resolves #1\n${line}`).code, 0, `"${line}" is not a closing reference`);
        assert.deepEqual(findBodyViolations({body: `${line}\n${goodBody()}`}).visible, [], `"${line}" keeps the agent scope green`)
    })
}

// ── Every agent PR names what it deletes (Deletes: line) ───────────────────────────────────────
{
    const withoutDeletes = goodBody()
        .split('\n').filter(line => !line.startsWith(DELETES_ANCHOR)).join('\n');

    assert.equal(findDeletesViolations(withoutDeletes).length, 1, 'a body without Deletes: must be refused');
    assert.ok(findDeletesViolations(withoutDeletes)[0].startsWith(DELETES_ANCHOR), 'the finding names Deletes:');
    assert.ok(findBodyViolations({body: withoutDeletes}).visible.some(v => v.startsWith(DELETES_ANCHOR)),
        'findBodyViolations surfaces missing Deletes: as a visible violation');

    const cliMissing = cli([], withoutDeletes);

    assert.equal(cliMissing.code, 1, 'CLI exits 1 when Deletes: is absent');
    assert.ok(cliMissing.text.includes(`First missing: ${DELETES_ANCHOR}`), 'CLI names Deletes: on failure');

    for (const valid of [
        `${DELETES_ANCHOR} -1,749 LOC (tests included) — retired seven run-done one-shot scripts`,
        `${DELETES_ANCHOR} +12 / -45 (-33 net LOC, tests included) — replaced legacy parser`,
        `${DELETES_ANCHOR} none — docs-only pointer update`,
        `${DELETES_ANCHOR} N/A — new mechanical guard, no superseded layer`,
        `${DELETES_ANCHOR} none (bug fix in existing path)`,
        `- **${DELETES_ANCHOR}** -42 LOC — removed duplicate helper`,
        `${DELETES_ANCHOR} nonessential wrapper removed (-20 LOC)`
    ]) {
        const body = `${withoutDeletes}\n${valid}`;

        assert.deepEqual(findDeletesViolations(body), [], `valid Deletes: line must pass: ${valid}`);
        assert.deepEqual(findBodyViolations({body}).visible, [], `valid Deletes: keeps body green: ${valid}`)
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
        assert.equal(findDeletesViolations(`${withoutDeletes}\n${invalid}`).length, 1,
            `invalid Deletes: form must be refused: ${invalid}`)
    }
}

// ── raw.githubusercontent.com image embeds 404 on private repos ────────────────────────────────
{
    const
        rawBefore  = 'https://raw.githubusercontent.com/neomjs/neo-stage/13db9fc/docs/before.png',
        blobBefore = 'https://github.com/neomjs/neo-stage/blob/13db9fc/docs/before.png?raw=true',
        rawAfter   = 'https://raw.githubusercontent.com/neomjs/neo-stage/4d59715/docs/after.png',
        blobAfter  = 'https://github.com/neomjs/neo-stage/blob/4d59715/docs/after.png?raw=true',
        rawRefs    = 'https://raw.githubusercontent.com/neomjs/neo-stage/refs/heads/dev/docs/ref.png',
        blobRefs   = 'https://github.com/neomjs/neo-stage/blob/dev/docs/ref.png?raw=true';

    // Markdown image embed yields a visible finding naming the URL and its blob/...?raw=true replacement. The bodies
    // here critique their frames, so the 404 rule is the only one under test.
    {
        const body   = goodBody(`\nFrame critique: none seen.\n![before](${rawBefore})`),
              res    = findBodyViolations({body}),
              cliRes = cli([], body);

        assert.equal(res.visible.length, 1);
        assert.ok(res.visible[0].includes(rawBefore), 'finding must name the offending raw.githubusercontent.com URL');
        assert.ok(res.visible[0].includes(blobBefore), 'finding must name the exact blob/<ref>/<path>?raw=true replacement');
        assert.equal(cliRes.code, 1);
        assert.ok(cliRes.text.includes(`First missing: ${res.visible[0]}`), 'CLI must print the finding after First missing:')
    }

    // HTML <img> embeds (double-quoted, single-quoted, with attributes, and refs/heads/<ref> form) are refused.
    [
        [`<img src="${rawAfter}" alt="after">`, rawAfter, blobAfter],
        [`<IMG width="480" src='${rawAfter}' />`, rawAfter, blobAfter],
        [`<img src="${rawRefs}">`, rawRefs, blobRefs]
    ].forEach(([ snippet, rawUrl, expectedBlob ]) => {
        const findings = findImageEmbedViolations(goodBody(`\n${snippet}`));

        assert.equal(findings.length, 1, `HTML embed must be flagged: ${snippet}`);
        assert.ok(findings[0].includes(rawUrl), 'HTML finding must name the raw URL');
        assert.ok(findings[0].includes(expectedBlob), 'HTML finding must name the blob?raw=true replacement')
    });

    // Fenced blocks, indented code blocks, inline code spans, plain links, and blob/...?raw=true embeds stay green.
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
    assert.equal(cli([], allowed).code, 0, 'allowed forms must exit 0')
}

// ── A body that embeds a frame says what is wrong in it ────────────────────────────────────────
{
    const
        frame   = '![changed](https://github.com/neomjs/neo/blob/0b7fa4a/review-evidence/after.png?raw=true)',
        refused = extra => findFrameCritiqueViolations(goodBody(`\n${frame}${extra}`)).length === 1;

    assert.deepEqual(findFrameCritiqueViolations(goodBody()), [], 'a body without a frame needs no critique');
    assert.ok(refused(''), 'a frame without a critique is refused');
    assert.ok(findFrameCritiqueViolations(goodBody(`\n${frame}`))[0].startsWith(FRAME_CRITIQUE_ANCHOR), 'the finding names the line');
    assert.ok(findFrameCritiqueViolations(goodBody('\n<img src="https://github.com/o/r/blob/1/a.png?raw=true" width="300">')).length === 1, 'an <img> frame counts too');
    assert.ok(!refused('\n\n- **Frame critique:** the proxy clears the target; the outline is whole.'), 'a critique line satisfies it, list and bold included');
    assert.ok(refused('\n\n```md\nFrame critique: none seen.\n```'), 'a fenced line is documentation, not the line');
    assert.ok(refused('\n\nThe `Frame critique:` line comes later.'), 'an inline code mention is not the line');
    assert.ok(refused('\n\n    Frame critique: none seen.'), 'an indented code line is not the line');

    const cliRes = cli([], goodBody(`\n${frame}`));

    assert.equal(cliRes.code, 1, 'the CLI refuses the body');
    assert.ok(cliRes.text.includes(`First missing: ${FRAME_CRITIQUE_ANCHOR}`), 'and names the line');
    assert.equal(cli(['--close-target-only'], goodBody(`\n${frame}`)).code, 0, 'a human PR is judged on its close target alone')
}

// ── A diff that starts more CI runner jobs says why they cannot join an existing job ───────────
{
    const workflow = (on, jobs) => `name: x\n\non: ${on}\n\njobs:\n${jobs}`,
          job      = (id, extra = '') => `  ${id}:\n    runs-on: ubuntu-latest\n${extra}    steps:\n      - run: |\n          echo "  not: a-job"\n`;

    // What the estimate counts
    assert.deepEqual(workflowJobs(workflow('[pull_request]', job('a') + job('b'))), {a: 1, b: 1}, 'a job per id');
    assert.deepEqual(workflowJobs(workflow('\n  schedule:\n    - cron: "0 0 * * *"', job('a'))), {}, 'a schedule-only workflow starts no PR job');
    assert.deepEqual(workflowJobs(workflow('push # on every push', job('a'))), {a: 1}, 'a commented inline trigger still counts');
    assert.deepEqual(workflowJobs(workflow('\n  pull_request_target:\n    types: [opened]', job('a'))), {a: 1}, 'a block trigger counts');
    assert.deepEqual(workflowJobs(workflow('[push]', job('m', '    strategy:\n      matrix:\n        shard: [1, 2, 3]\n        node: [22, 24]\n'))), {m: 6}, 'matrix axes multiply');
    assert.deepEqual(workflowJobs(workflow('[push]', job('m', "    strategy:\n      fail-fast: false\n      # a comment\n      matrix:\n        shard: ${{ fromJSON(github.event_name == 'workflow_dispatch' && '[1]' || needs.c.outputs.m || '[1, 2, 3, 4]') }}\n"))), {m: 4}, 'a fromJSON matrix counts its fallback list');
    assert.deepEqual(workflowJobs(workflow('[push]', job('m', '    strategy:\n      matrix:\n        os:\n          - ubuntu-latest\n          - macos-latest\n'))), {m: 2}, 'a block list counts its entries');
    assert.deepEqual(workflowJobs(workflow('[push]', job('m', '    strategy:\n      matrix:\n        include:\n          - shard: 1\n          - shard: 2\n          - shard: 3\n'))), {m: 3}, 'an include-only matrix counts its entries');
    assert.deepEqual(workflowJobs(workflow('[push]', job('m', '    strategy:\n      matrix: ${{ fromJSON(needs.c.outputs.matrix) }}\n'))), {m: 1}, 'a dynamic matrix counts once');

    // How base and head compare
    const base  = {'ci.yml': workflow('[pull_request]', job('unit'))},
          wider = compareRunnerJobs(base, {'ci.yml': workflow('[pull_request]', job('unit') + job('lint')), 'new.yml': workflow('[push]', job('e2e', '    strategy:\n      matrix:\n        shard: [1, 2]\n'))}),
          fewer = compareRunnerJobs({'ci.yml': workflow('[pull_request]', job('unit') + job('lint'))}, base);

    assert.deepEqual(wider, {base: 1, head: 4, grown: [{key: 'ci.yml#lint', from: 0, to: 1}, {key: 'new.yml#e2e', from: 0, to: 2}]}, 'a new job and a new workflow grow the count');
    assert.deepEqual(fewer, {base: 2, head: 1, grown: []}, 'fewer jobs grow nothing');

    // What the body must carry
    const reason = `${CI_JOBS_ANCHOR} +3 — the shards cannot share a runner: each needs a clean browser profile.`,
          found  = findCiJobViolations(goodBody(), wider);

    assert.equal(found.length, 1, 'more jobs without a reason are refused');
    assert.ok(found[0].startsWith(CI_JOBS_ANCHOR) && found[0].includes('20 concurrent runner jobs') && found[0].includes('new.yml#e2e 0 → 2'),
        'the finding names the line, the budget and what grew');
    assert.deepEqual(findCiJobViolations(goodBody(`\n${reason}`), wider), [], 'a reason satisfies it');
    assert.equal(findCiJobViolations(goodBody(`\n\`\`\`md\n${reason}\n\`\`\``), wider).length, 1, 'a fenced reason is documentation');
    assert.equal(findCiJobViolations(goodBody(`\nThe \`${CI_JOBS_ANCHOR}\` line comes later.`), wider).length, 1, 'an inline-code mention is not the line');
    assert.equal(findCiJobViolations(goodBody(`\n${CI_JOBS_ANCHOR} +N — <why they cannot join an existing job>`), wider).length, 1, 'the unfilled template line is not a reason');
    assert.equal(findCiJobViolations(goodBody(`\n${CI_JOBS_ANCHOR}`), wider).length, 1, 'a bare line is not a reason');
    assert.equal(findCiJobViolations(goodBody(`\n${CI_JOBS_ANCHOR} +3 — <reason>`), wider).length, 1, 'a placeholder reason is not a reason');
    assert.deepEqual(findCiJobViolations(goodBody(), fewer), [], 'fewer jobs need no reason');
    assert.deepEqual(findCiJobViolations(goodBody(), undefined), [], 'without a base the rule is not judged');
    assert.deepEqual(findBodyViolations({body: goodBody(), ciJobs: wider}).visible, found, 'the body check reports it');

    // The CLI reads the base from git and the head from the working tree
    const repo = mkdtempSync(join(tmpdir(), 'pr-body-ci-')),
          git  = (...args) => spawnSync('git', ['-c', 'user.email=ci@example.com', '-c', 'user.name=ci', ...args], {cwd: repo, encoding: 'utf8'}),
          cliIn = (args, body, cwd = repo) => {
              const file = join(repo, 'body.md');

              writeFileSync(file, body);

              const result = spawnSync(process.execPath, [CLI_GUARD, '--body-file', file, ...args], {cwd, encoding: 'utf8'});

              return {code: result.status, text: `${result.stdout}${result.stderr}`}
          };

    scratch.push(repo);
    mkdirSync(join(repo, '.github', 'workflows'), {recursive: true});
    writeFileSync(join(repo, '.github', 'workflows', 'ci.yml'), base['ci.yml']);
    git('init', '-q');
    git('add', '.');
    git('commit', '-q', '-m', 'base');

    assert.equal(cliIn(['--base', 'HEAD'], goodBody()).code, 0, 'an unchanged tree passes');

    writeFileSync(join(repo, '.github', 'workflows', 'ci.yml'), workflow('[pull_request]', job('unit') + job('lint')));

    const refused = cliIn(['--base', 'HEAD'], goodBody());

    assert.equal(refused.code, 1, 'a tree that starts more jobs is refused');
    assert.ok(refused.text.includes(`First missing: ${CI_JOBS_ANCHOR}`) && refused.text.includes('ci.yml#lint 0 → 1'), 'and names what grew');
    assert.equal(cliIn(['--base', 'HEAD'], goodBody(`\n${reason}`)).code, 0, 'a reason lets it pass');
    assert.equal(cliIn([], goodBody()).code, 0, 'without --base nothing is compared');

    const unread = cliIn(['--base', 'no-such-ref'], goodBody());

    assert.equal(unread.code, 1, 'a base git cannot read fails rather than judging nothing');
    assert.ok(unread.text.includes('cannot compare CI jobs against no-such-ref'), 'and says so');

    // The base is the fork point: a job the base cut after the branch forked is not the branch's to justify
    git('commit', '-q', '-am', 'lint job');
    git('checkout', '-q', '-b', 'feature');
    writeFileSync(join(repo, 'notes.md'), 'a change outside the workflows\n');
    git('add', 'notes.md');
    git('commit', '-q', '-m', 'feature');
    git('checkout', '-q', '-');
    writeFileSync(join(repo, '.github', 'workflows', 'ci.yml'), base['ci.yml']);
    git('commit', '-q', '-am', 'cut lint');

    const tip = git('rev-parse', 'HEAD').stdout.trim();

    git('checkout', '-q', 'feature');
    assert.equal(cliIn(['--base', tip], goodBody()).code, 0, 'a branch forked before the base cut a job is not charged for it');

    // Both sides read from the repository root, whatever the working directory
    writeFileSync(join(repo, '.github', 'workflows', 'ci.yml'), workflow('[pull_request]', job('unit') + job('lint') + job('docs')));
    mkdirSync(join(repo, 'sub'));
    assert.equal(cliIn(['--base', 'HEAD'], goodBody(), join(repo, 'sub')).code, 1, 'a subdirectory still reads the tree\'s workflows');

    // Only an absent workflows directory reads as no jobs; any other failure throws rather than counting zero
    const bare  = mkdtempSync(join(tmpdir(), 'pr-body-ci-bare-')),
          empty = git('commit-tree', '4b825dc642cb6eb9a060e54bf8d69288fbee4904', '-m', 'empty').stdout.trim();

    scratch.push(bare);
    assert.deepEqual(readWorkflows({root: bare}), {}, 'a tree without .github/workflows starts no jobs');
    assert.deepEqual(readWorkflows({root: repo, ref: empty}), {}, 'a commit without .github/workflows starts no jobs');
    assert.throws(() => readWorkflows({root: repo, ref: 'no-such-ref'}), 'a ref git cannot read throws')
}

// ── A body file is read the same whatever stdin is, and no path passes an empty body ───────────
//
// An agent harness spawns its processes with a stdin that is neither a TTY nor a closed pipe. `spawnSync` closes the
// stdin it creates, so the arms above cannot see what such a stdin does: these spawn the CLI and leave stdin open.
{
    const openStdin = (args, timeout = 5000) => new Promise(resolve => {
        const child = spawn(process.execPath, [CLI_GUARD, ...args], {stdio: ['pipe', 'pipe', 'pipe']}),
              timer = setTimeout(() => {child.kill(); resolve('hung')}, timeout);

        child.on('exit', code => {clearTimeout(timer); resolve(code)})
    });

    const bodyFile = body => {
        const dir = mkdtempSync(join(tmpdir(), 'pr-body-'));

        scratch.push(dir);
        writeFileSync(join(dir, 'body.md'), body);

        return join(dir, 'body.md')
    };

    assert.equal(await openStdin(['--body-file', bodyFile(goodBody())]), 0, 'a body file passes with stdin left open');
    assert.equal(await openStdin([`--body-file=${bodyFile('Resolves #1')}`]), 1, 'and fails on its own merits, in both flag forms');
    assert.equal(await openStdin(['--help']), 0, '--help exits 0 with stdin left open');
    assert.equal(await openStdin(['-h']), 0, '-h exits 0 with stdin left open');

    const helpOut = [];
    assert.equal(run(['--help'], {out: line => helpOut.push(line), error: () => {}}), 0);
    const helpText = helpOut.join('\n');
    ['--base', '--body-file', '--close-target-only', '--rendered-paths', '--help'].forEach(flag => {
        assert.ok(helpText.includes(flag), `--help output must document ${flag}`)
    });

    assert.equal(spawnSync(process.execPath, [CLI_GUARD], {input: goodBody()}).status, 0, 'a piped body still passes');
    assert.equal(spawnSync(process.execPath, [CLI_GUARD], {input: ''}).status, 1, 'an empty piped body fails');
    assert.equal(cli([], '').code, 1, 'an empty body file fails')
}

// ── Rendered-surface pair + cold-look gate (--rendered-paths with --base) ──────────────────────
{
    const baseImg = 'https://github.com/neomjs/neo/blob/base/before.png?raw=true',
          headImg = 'https://github.com/neomjs/neo/blob/head/after.png?raw=true';

    // parseRenderedPaths validation
    assert.deepEqual(parseRenderedPaths('[]'), []);
    assert.deepEqual(parseRenderedPaths('["apps/**", "examples/**/*.png"]'), ['apps/**', 'examples/**/*.png']);
    for (const bad of [undefined, '', 'not-json', '{}', 'null', '"apps/**"', '[123]', '[""]', '["   "]', '[" apps/** "]']) {
        assert.throws(() => parseRenderedPaths(bad), Error, `parseRenderedPaths must reject ${JSON.stringify(bad)}`)
    }

    // matchesRenderedPaths glob + separator normalization
    assert.equal(matchesRenderedPaths([], ['apps/**']), false, 'empty changed files never match');
    assert.equal(matchesRenderedPaths(['apps/portal/View.mjs'], []), false, 'empty patterns never match');
    assert.equal(matchesRenderedPaths(['README.md', 'scripts/check.mjs'], ['apps/**', 'examples/**']), false);
    assert.equal(matchesRenderedPaths(['apps/portal/View.mjs'], ['apps/**']), true);
    assert.equal(matchesRenderedPaths(['apps\\portal\\View.mjs'], ['apps/**']), true, 'Windows separators normalize to POSIX');

    // Direct findRenderedSurfaceViolations (AC-1, AC-2, AC-3, AC-4)
    assert.deepEqual(findRenderedSurfaceViolations(goodBody(), {renderedSurface: false}), [], 'non-rendered diffs carry no surface obligation');

    const missingBoth = findRenderedSurfaceViolations(goodBody());
    assert.equal(missingBoth.length, 2, 'missing both pair and cold look reports two findings');
    assert.ok(missingBoth[0].includes(BEFORE_AND_AFTER_ANCHOR) && missingBoth[0].includes(ZERO_PAINT_WITNESS_ANCHOR));
    assert.ok(missingBoth[1].includes(COLD_LOOK_ANCHOR) && missingBoth[1].includes(COLD_LOOK_NA_ANCHOR));

    // Frames outside ## Before and after do not count; ### subheadings inside do; next ## closes the section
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
    assert.equal(findRenderedSurfaceViolations(outsidePair).length, 1, 'images after the next ## do not satisfy ## Before and after');

    const oneFrameOnly = goodBody([
        '',
        'Frame critique: none.',
        `${BEFORE_AND_AFTER_ANCHOR}`,
        `![before](${baseImg})`,
        `![code-wrapped](https://example.com/nope.png)`.replace(/^/, '`').concat('`'),
        `${COLD_LOOK_ANCHOR}`,
        'Reader A: 8/10. Reader B: 8/10.'
    ].join('\n'));
    assert.equal(findRenderedSurfaceViolations(oneFrameOnly).length, 1, 'a single frame plus an inline-code embed fails the pair check');

    const validPairAndColdLook = goodBody([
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
    assert.deepEqual(findRenderedSurfaceViolations(validPairAndColdLook), [], '### subheadings stay inside ## Before and after and pass with ## Cold look');
    assert.deepEqual(findBodyViolations({body: validPairAndColdLook, renderedSurface: true}).visible, []);

    // HTML comments hide Markdown on GitHub: commented-out frame pairs, ## Cold look, and waivers must fail
    const commentedOutEvidence = goodBody([
        '',
        'Frame critique: none.',
        `${BEFORE_AND_AFTER_ANCHOR}`,
        `<!--`,
        `![before](${baseImg})`,
        `![after](${headImg})`,
        `${COLD_LOOK_ANCHOR}`,
        `Reader A: 8/10. Reader B: 9/10.`,
        `-->`
    ].join('\n'));
    assert.equal(findRenderedSurfaceViolations(commentedOutEvidence).length, 2,
        'HTML-commented frame pair and ## Cold look must fail both rendered-surface checks');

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
        'single-line HTML-commented frame embeds must fail the pair check');

    const hiddenZeroPaintWaiver = goodBody([
        '',
        `<!-- ${ZERO_PAINT_WITNESS_ANCHOR} npm run theme-equality — 0 differences -->`
    ].join('\n'));
    assert.equal(findRenderedSurfaceViolations(hiddenZeroPaintWaiver).length, 2,
        'HTML-commented zero-paint waiver must not waive rendered-surface checks');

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
        'HTML-commented Cold look: n/a waiver and HTML-block-prefixed ## Cold look must fail the cold-look check');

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
        'visible frame pair with trailing HTML comments still passes');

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
        'a standalone fence marker inside an HTML comment must not swallow visible evidence that follows');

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
        'a comment opener inside a fenced code block must not swallow visible evidence that follows');

    // AC-2: Zero-paint witness waives BOTH ## Before and after and ## Cold look
    for (const witness of [
        `${ZERO_PAINT_WITNESS_ANCHOR} npm run theme-equality — 0 differences`,
        `${ZERO_PAINT_WITNESS_ANCHOR} \`npm run theme-equality\` — 0 differences`,
        `- **${ZERO_PAINT_WITNESS_ANCHOR}** \`npm run theme-equality\` — 0 differences.`
    ]) {
        assert.deepEqual(findRenderedSurfaceViolations(goodBody(`\n${witness}`)), [], `valid zero-paint witness passes: ${witness}`);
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
        assert.equal(findRenderedSurfaceViolations(goodBody(`\n${badWitness}`)).length, 2,
            `invalid zero-paint witness must not waive: ${badWitness}`)
    }

    // AC-3: Cold look: n/a — <reason> satisfies cold look, placeholders/code/missing fail
    const pairPrefix = `\nFrame critique: none.\n${BEFORE_AND_AFTER_ANCHOR}\n![before](${baseImg})\n![after](${headImg})\n`;

    for (const validColdNa of [
        `${COLD_LOOK_NA_ANCHOR} — bugfix only, no new composition`,
        `- **${COLD_LOOK_NA_ANCHOR}** — token rename only`
    ]) {
        assert.deepEqual(findRenderedSurfaceViolations(goodBody(`${pairPrefix}${validColdNa}`)), [],
            `valid Cold look: n/a passes: ${validColdNa}`)
    }

    for (const badColdLook of [
        'This PR omits ## Cold look because it is minor.',
        `${COLD_LOOK_NA_ANCHOR} — <reason>`,
        `${COLD_LOOK_NA_ANCHOR} —`,
        `\`${COLD_LOOK_NA_ANCHOR} — bugfix only\``,
        `\`\`\`md\n${COLD_LOOK_ANCHOR}\n\`\`\``,
        `    ${COLD_LOOK_NA_ANCHOR} — bugfix only`
    ]) {
        const violations = findRenderedSurfaceViolations(goodBody(`${pairPrefix}${badColdLook}`));

        assert.equal(violations.length, 1, `invalid cold-look form must fail: ${badColdLook}`);
        assert.ok(violations[0].includes(COLD_LOOK_ANCHOR))
    }

    // CLI integration with a temporary git repo
    const repo  = mkdtempSync(join(tmpdir(), 'pr-body-rendered-')),
          git   = (...args) => spawnSync('git', ['-c', 'user.email=ci@example.com', '-c', 'user.name=ci', ...args], {cwd: repo, encoding: 'utf8'}),
          cliIn = (args, body) => {
              const file = join(repo, 'body.md');

              writeFileSync(file, body);

              const result = spawnSync(process.execPath, [CLI_GUARD, '--body-file', file, ...args], {cwd: repo, encoding: 'utf8'});

              return {code: result.status, text: `${result.stdout}${result.stderr}`}
          };

    scratch.push(repo);
    mkdirSync(join(repo, 'apps', 'portal'), {recursive: true});
    writeFileSync(join(repo, 'README.md'), 'init\n');
    writeFileSync(join(repo, 'apps', 'portal', 'View.mjs'), 'export default 1;\n');
    git('init', '-q');
    git('add', '.');
    git('commit', '-q', '-m', 'base');

    // Non-matching diff (AC-4)
    writeFileSync(join(repo, 'README.md'), 'docs edit\n');
    git('commit', '-q', '-am', 'docs');
    assert.equal(cliIn(['--base', 'HEAD~1', '--rendered-paths', '["apps/**"]'], goodBody()).code, 0,
        'AC-4: non-matching diff passes without pair or cold look');

    // Matching diff
    writeFileSync(join(repo, 'apps', 'portal', 'View.mjs'), 'export default 2;\n');
    git('commit', '-q', '-am', 'render edit');

    const refused = cliIn(['--base', 'HEAD~2', '--rendered-paths', '["apps/**"]'], goodBody());

    assert.equal(refused.code, 1, 'AC-1: matching diff without pair fails');
    assert.ok(refused.text.includes(`First missing: ${BEFORE_AND_AFTER_ANCHOR}`), 'CLI names ## Before and after');

    assert.equal(cliIn(['--base', 'HEAD~2', '--rendered-paths', '["apps/**"]'], validPairAndColdLook).code, 0,
        'AC-1 + AC-3: matching diff with pair and ## Cold look passes');
    assert.equal(cliIn(['--base', 'HEAD~2', '--rendered-paths', '["apps/**"]'],
        goodBody(`${pairPrefix}${COLD_LOOK_NA_ANCHOR} — bugfix only`)).code, 0,
        'AC-3: matching diff with pair and Cold look: n/a passes');
    assert.equal(cliIn(['--base', 'HEAD~2', '--rendered-paths', '["apps/**"]'],
        goodBody(`\n${ZERO_PAINT_WITNESS_ANCHOR} npm run theme-equality — 0 differences`)).code, 0,
        'AC-2: matching diff with Zero-paint witness passes');

    // AC-4: empty paths or missing --base leaves renderedSurface=false
    assert.equal(cliIn(['--base', 'HEAD~2', '--rendered-paths', '[]'], goodBody()).code, 0,
        'AC-4: empty rendered-paths imposes no rendered-surface requirement');
    assert.equal(cliIn(['--rendered-paths', '["apps/**"]'], goodBody()).code, 0,
        'AC-4: --rendered-paths without --base does not fail open or enforce without a diff');

    // Malformed --rendered-paths fails loudly with exit 1
    for (const badArg of ['not-json', '{"a":1}', '[""]', '[" apps/** "]']) {
        const badRes = cliIn(['--base', 'HEAD~2', '--rendered-paths', badArg], goodBody());

        assert.equal(badRes.code, 1, `malformed --rendered-paths ${badArg} must exit 1`);
        assert.ok(badRes.text.includes('check-pr-body:'), `malformed --rendered-paths ${badArg} prints diagnostic`)
    }
}

// ── The CLI ships with a bin entry, or consumers cannot invoke it ──────────────────────────────
{
    const pkg = JSON.parse(readFileSync(join(here, '../package.json'), 'utf8'));

    assert.equal(pkg.bin['neo-agent-skills-pr-body'], './scripts/check-pr-body.mjs');
    assert.equal(pkg.exports['./pr-body'], './scripts/check-pr-body.mjs', 'package exports must expose ./pr-body');
    assert.ok(pkg.files.includes('scripts/check-pr-body.mjs'), 'the guard must ship in the package');
    assert.ok(pkg.files.includes('scripts/ci-job-count.mjs'), 'and the job counter it imports')
}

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

{
    const workflow = readFileSync(join(here, '../.github/workflows/skill-corpus.yml'), 'utf8');

    assert.deepEqual(validateSkillCorpusPrBody(workflow), [], 'skill-corpus.yml pr-body contract must pass');

    const mutations = [
        ['dropping edited event type', s => s.replace('opened, edited, synchronize', 'opened, synchronize'), 'missing PR trigger types'],
        ['dropping pull_request job guard', s => s.replace("  pr-body:\n    name: PR body\n    if: ${{ github.event_name == 'pull_request' }}\n", "  pr-body:\n    name: PR body\n"), 'missing pr-body pull_request guard'],
        ['reading version from package.json instead of registry', s => s.replace('version="$(npm view neo-agent-skills version)"', 'version="$(jq -r .version package.json)"'), 'missing registry version read'],
        ['dropping released guard invocation', s => s.replaceAll('"${SKILLS_ROOT}/node_modules/.bin/neo-agent-skills-pr-body"', 'node .head/scripts/check-pr-body.mjs'), 'missing released close-target bin'],
        ['dropping head guard invocation', s => s.replaceAll('node .head/scripts/check-pr-body.mjs', '"${SKILLS_ROOT}/node_modules/.bin/neo-agent-skills-pr-body"'), 'missing head close-target guard'],
        ['pinning a literal version', s => s.replace('"neo-agent-skills@${SKILLS_VERSION}"', '"neo-agent-skills@0.1.46"'), 'missing exact released package spec'],
        ['reading stale event payload body', s => s.replace('data.body', 'context.payload.pull_request.body'), 'PR body read from event payload or interpolated into shell']
    ];

    mutations.forEach(([label, mutate, expected]) => {
        const mutated  = mutate(workflow),
              failures = validateSkillCorpusPrBody(mutated);

        assert.notEqual(mutated, workflow, `${label}: mutation must change workflow`);
        assert.ok(failures.includes(expected), `${label}: expected "${expected}", got ${failures.join(', ')}`)
    })
}

scratch.forEach(dir => rmSync(dir, {force: true, recursive: true}));

console.log('check-pr-body: contract arms green.');

