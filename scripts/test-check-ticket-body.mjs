#!/usr/bin/env node
/**
 * @summary Contract and red-first fixture suite for `scripts/check-ticket-body.mjs`.
 */

import assert                                             from 'node:assert/strict';
import {spawnSync}                                        from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir}                                           from 'node:os';
import {dirname, join}                                    from 'node:path';
import {describe, it}                                     from 'node:test';
import {fileURLToPath}                                    from 'node:url';
import {findArchaeology}                                  from './check-ticket-archaeology.mjs';
import {
    DESIGN_AUTHORITY_REF,
    findTicketBodyViolations,
    hasDefectExcuse,
    hasDesignAuthorityLine,
    run
} from './check-ticket-body.mjs';

const
    here      = dirname(fileURLToPath(import.meta.url)),
    repoRoot  = join(here, '..'),
    GUARD     = join(here, 'check-ticket-body.mjs'),
    CLI_GUARD = GUARD.startsWith('/private/tmp/') ? GUARD.replace('/private/tmp/', '/tmp/') : GUARD;

/**
 * @summary Creates a temporary directory cleaned up after the owning test.
 * @param {Object} t Test context from `node:test`.
 * @returns {String}
 */
function makeTempDir(t) {
    const dir = mkdtempSync(join(tmpdir(), 'ticket-body-'));
    t.after(() => rmSync(dir, {recursive: true, force: true}));
    return dir
}

/**
 * @summary Runs the CLI against a temporary file containing `body`.
 * @param {Object} t Test context from `node:test`.
 * @param {String} body
 * @param {String[]} [extraArgs=[]]
 * @returns {{code: Number, text: String}}
 */
function runCli(t, body, extraArgs = []) {
    const
        dir  = makeTempDir(t),
        file = join(dir, 'ticket.md');

    writeFileSync(file, body, 'utf8');

    const res = spawnSync(process.execPath, [CLI_GUARD, '--body-file', file, ...extraArgs], {encoding: 'utf8'});
    return {code: res.status, text: `${res.stdout}${res.stderr}`}
}

/**
 * @summary Returns a base behavior-change ticket body with no `Design authority:` line and no defect excuse.
 * Includes a spec path in `## The Fix` and a bare `@summary` mention in prose so neither excuses a missing line.
 * @param {Object} [overrides={}]
 * @param {String} [overrides.contextExtra='']
 * @param {String} [overrides.problemExtra='']
 * @param {String} [overrides.realityExtra='']
 * @returns {String}
 */
function baseBehaviorChangeTicket({contextExtra = '', problemExtra = '', realityExtra = ''} = {}) {
    return [
        '## Context',
        '',
        'When a child panel mounts inside a workspace view, the toolbar docked at the header stays',
        'aligned to the outer container rather than shifting into the child body.',
        contextExtra,
        '',
        '## The Problem',
        '',
        'The header toolbar placement looks wrong when the child panel is collapsed, and nothing in',
        'the current layout moves it automatically. Note that bare tag mentions like `@summary` in prose',
        'are not quoted JSDoc contract lines.',
        problemExtra,
        '',
        '## The Architectural Reality',
        '',
        '- `src/container/Panel.mjs` owns header docking and child layout items.',
        realityExtra,
        '',
        '## The Fix',
        '',
        'Move the toolbar into the child body and add a unit test in `test/playwright/unit/container/Panel.spec.mjs`.',
        '',
        '## Acceptance Criteria',
        '',
        '- [ ] Toolbar moves into the child body when collapsed, covered by `test/playwright/unit/container/Panel.spec.mjs`.'
    ].filter(line => line !== '').join('\n')
}

describe('source hygiene', () => {
    it('keeps scripts/check-ticket-body.mjs free of comment archaeology', () => {
        const file   = 'scripts/check-ticket-body.mjs';
        const source = readFileSync(join(repoRoot, file), 'utf8');

        assert.deepEqual(findArchaeology(source, file), [], `${file} must carry zero comment archaeology`)
    });

    it('keeps scripts/test-check-ticket-body.mjs free of comment archaeology', () => {
        const file   = 'scripts/test-check-ticket-body.mjs';
        const source = readFileSync(join(repoRoot, file), 'utf8');

        assert.deepEqual(findArchaeology(source, file), [], `${file} must carry zero comment archaeology`)
    })
});

describe('red-first baseline', () => {
    it('fails when a behavior-change ticket has neither a Design authority line nor a defect excuse', t => {
        const
            body   = baseBehaviorChangeTicket(),
            report = findTicketBodyViolations({body}),
            cliRes = runCli(t, body);

        assert.equal(report.ok, false, 'base behavior-change ticket without line or excuse must fail');
        assert.equal(report.satisfiedBy, null);
        assert.deepEqual(report.excuses, {crash: false, red: false, jsdoc: false, excused: false});
        assert.equal(
            report.violations[0],
            `Ticket body carries neither a valid \`Design authority:\` line nor a defect excuse. See ${DESIGN_AUTHORITY_REF}.`
        );
        assert.equal(cliRes.code, 1);
        assert.match(cliRes.text, new RegExp(DESIGN_AUTHORITY_REF.replaceAll('.', '\\.')))
    })
});

describe('Design authority grammars', () => {
    it('passes with the quoted record-sentence grammar', t => {
        const quotedGrammar = baseBehaviorChangeTicket({
            realityExtra: '- Design authority: "Header toolbars remain anchored at the outer panel root across child collapse states."'
        });
        const report = findTicketBodyViolations({body: quotedGrammar});

        assert.equal(report.ok, true, 'quoted record-sentence grammar must pass');
        assert.equal(report.satisfiedBy, 'design-authority');
        assert.equal(runCli(t, quotedGrammar).code, 0)
    });

    it('passes with the none-found grammar listing searched surfaces', t => {
        const noneFoundGrammar = baseBehaviorChangeTicket({
            realityExtra: '- Design authority: none found (searched: learn/agentos/decisions/, learn/guides/, ask_knowledge_base)'
        });
        const report = findTicketBodyViolations({body: noneFoundGrammar});

        assert.equal(report.ok, true, 'none-found grammar with searched list must pass');
        assert.equal(report.satisfiedBy, 'design-authority');
        assert.equal(runCli(t, noneFoundGrammar).code, 0)
    });

    it('passes with an explicit n/a rationale', t => {
        const naGrammar = baseBehaviorChangeTicket({
            realityExtra: '- Design authority: n/a — this ticket adds a new lint check and calls no existing behavior wrong.'
        });
        const report = findTicketBodyViolations({body: naGrammar});

        assert.equal(report.ok, true, 'explicit n/a with rationale must pass');
        assert.equal(report.satisfiedBy, 'design-authority');
        assert.equal(runCli(t, naGrammar).code, 0)
    })
});

describe('Design authority anti-evasion', () => {
    it('rejects a Design authority line placed inside a fenced code block', () => {
        const fencedOnly = baseBehaviorChangeTicket({
            realityExtra: [
                '```markdown',
                'Design authority: "Fake line inside a code fence"',
                '```'
            ].join('\n')
        });

        assert.equal(hasDesignAuthorityLine(fencedOnly), false, 'fenced example must not satisfy Design authority');
        assert.equal(findTicketBodyViolations({body: fencedOnly}).ok, false)
    });

    it('rejects bare none found without a searched list', () => {
        const bareNoneFound = baseBehaviorChangeTicket({
            realityExtra: '- Design authority: none found'
        });

        assert.equal(hasDesignAuthorityLine(bareNoneFound), false, 'none found without (searched: …) must fail')
    });

    it('rejects an unfilled ellipsis placeholder in the searched list', () => {
        const placeholderSearched = baseBehaviorChangeTicket({
            realityExtra: '- Design authority: none found (searched: …)'
        });

        assert.equal(hasDesignAuthorityLine(placeholderSearched), false, 'unfilled ellipsis placeholder must fail')
    });

    it('rejects unquoted prose without a record sentence', () => {
        const unquotedProse = baseBehaviorChangeTicket({
            realityExtra: '- Design authority: see the panel guide for details'
        });

        assert.equal(hasDesignAuthorityLine(unquotedProse), false, 'unquoted prose without a record sentence must fail')
    })
});

describe('defect excuses', () => {
    it('excuses a missing line when Problem carries a fenced crash or error block', t => {
        const withFencedCrash = baseBehaviorChangeTicket({
            problemExtra: [
                '```text',
                "TypeError: Cannot read properties of null (reading 'dock')",
                '    at Panel.updateHeaderToolbar (src/container/Panel.mjs:184:21)',
                '```'
            ].join('\n')
        });
        const report = findTicketBodyViolations({body: withFencedCrash});

        assert.equal(report.ok, true, 'fenced crash block must excuse absent Design authority line');
        assert.equal(report.satisfiedBy, 'defect-excuse');
        assert.equal(report.excuses.crash, true);
        assert.equal(report.excuses.red, false);
        assert.equal(report.excuses.jsdoc, false);
        assert.equal(runCli(t, withFencedCrash).code, 0)
    });

    it('does not treat a benign JSON config fence as a crash excuse', () => {
        const benignFence = baseBehaviorChangeTicket({
            problemExtra: [
                '```json',
                '{"dock": "top", "collapsed": true}',
                '```'
            ].join('\n')
        });

        assert.equal(hasDefectExcuse(benignFence).crash, false, 'non-error config fence must not count as a crash');
        assert.equal(findTicketBodyViolations({body: benignFence}).ok, false)
    });

    it('excuses a missing line when Problem cites a spec path', t => {
        const withSpecPath = baseBehaviorChangeTicket({
            problemExtra: 'Reproduced in `test/playwright/unit/container/Panel.spec.mjs` when collapsing the child panel.'
        });
        const report = findTicketBodyViolations({body: withSpecPath});

        assert.equal(report.ok, true, 'spec path in Problem/Context must excuse absent Design authority line');
        assert.equal(report.satisfiedBy, 'defect-excuse');
        assert.equal(report.excuses.red, true);
        assert.equal(runCli(t, withSpecPath).code, 0)
    });

    it('excuses a missing line when Context names a failing test title', t => {
        const withFailingTestTitle = baseBehaviorChangeTicket({
            contextExtra: 'Failing test: "Panel keeps header toolbar mounted when child collapses"'
        });
        const report = findTicketBodyViolations({body: withFailingTestTitle});

        assert.equal(report.ok, true, 'named failing test title in Context must excuse absent Design authority line');
        assert.equal(report.satisfiedBy, 'defect-excuse');
        assert.equal(report.excuses.red, true);
        assert.equal(runCli(t, withFailingTestTitle).code, 0)
    });

    it('preserves the syntax-level scope boundary for a green spec citation in Problem', () => {
        // Accepted syntax-level scope boundary: a spec path in Problem/Context satisfies `red`
        // without semantic green-vs-red disambiguation, pinned here so any future tightening has its red.
        const withGreenSpecCitation = baseBehaviorChangeTicket({
            problemExtra: 'The spec at `test/playwright/unit/container/Panel.spec.mjs` pins today\'s placement.'
        });
        const report = findTicketBodyViolations({body: withGreenSpecCitation});

        assert.equal(report.ok, true, 'accepted syntax boundary: spec path in Problem satisfies red excuse');
        assert.equal(report.satisfiedBy, 'defect-excuse');
        assert.equal(report.excuses.red, true)
    });

    it('excuses a missing line when Problem quotes an inline @-JSDoc line', t => {
        const withQuotedJsdoc = baseBehaviorChangeTicket({
            problemExtra: 'Contradicts `Panel.mjs` JSDoc: `"@summary Relocates the header toolbar into the active child body on collapse."`'
        });
        const report = findTicketBodyViolations({body: withQuotedJsdoc});

        assert.equal(report.ok, true, 'quoted @-JSDoc line must excuse absent Design authority line');
        assert.equal(report.satisfiedBy, 'defect-excuse');
        assert.equal(report.excuses.jsdoc, true);
        assert.equal(runCli(t, withQuotedJsdoc).code, 0)
    });

    it('excuses a missing line when Problem blockquotes an @-JSDoc line', t => {
        const withBlockquoteJsdoc = baseBehaviorChangeTicket({
            problemExtra: '> @param {Boolean} collapsed Moves the header toolbar into the child body when true.'
        });
        const report = findTicketBodyViolations({body: withBlockquoteJsdoc});

        assert.equal(report.ok, true, 'blockquoted @-JSDoc line must excuse absent Design authority line');
        assert.equal(report.satisfiedBy, 'defect-excuse');
        assert.equal(report.excuses.jsdoc, true);
        assert.equal(runCli(t, withBlockquoteJsdoc).code, 0)
    })
});

describe('CLI argument handling and error paths', () => {
    it('throws on unknown CLI options', () => {
        assert.throws(
            () => run(['--unknown-flag'], {stdin: '', out: () => {}, error: () => {}}),
            /Unknown option '--unknown-flag'/
        )
    });

    it('exits 1 and reports an error when --body-file cannot be read', () => {
        const errors = [];
        const code   = run(['--body-file', '/nonexistent/ticket-body.md'], {
            out  : () => {},
            error: msg => errors.push(msg)
        });

        assert.equal(code, 1);
        assert.ok(errors.some(msg => msg.includes('cannot read')))
    })
});

describe('reference, workflow, and package contracts', () => {
    it('enforces the reference contract and retires the sunset sentence', () => {
        const refContent = readFileSync(join(repoRoot, DESIGN_AUTHORITY_REF), 'utf8');

        assert.ok(refContent.includes('Every non-epic agent ticket without a defect excuse'));
        assert.ok(refContent.includes('Design authority: <the record sentence, quoted>'));
        assert.ok(refContent.includes('Design authority: none found (searched:'));
        assert.ok(refContent.includes('Design authority: n/a — <reason>'));
        assert.ok(
            !refContent.includes('Retire this reference once a body lint enforces the line'),
            'the sunset sentence in design-authority.md must be retired'
        )
    });

    it('wires the ticket-body job in skill-corpus.yml', () => {
        const workflow = readFileSync(join(repoRoot, '.github/workflows/skill-corpus.yml'), 'utf8');

        assert.match(workflow, /^permissions:\n  contents: read\n/m);
        assert.match(workflow, /issues:\n    types: \[opened, edited, reopened\]/);
        assert.match(workflow, /  ticket-body:\n    name: Ticket body\n    if: \$\{\{ github\.event_name == 'issues' \}\}/);
        assert.match(workflow, /  ticket-body:[\s\S]*?permissions:\n      contents: read\n      issues: write/);
        assert.match(workflow, /github\.rest\.issues\.get/);
        assert.match(workflow, /node scripts\/check-ticket-body\.mjs\n\s*--body-file "\$\{BODY_FILE\}"/);
        assert.match(workflow, /if: \$\{\{ failure\(\) && steps\.validate\.conclusion == 'failure' \}\}/);
        assert.match(workflow, /github\.rest\.issues\.addLabels[\s\S]*?labels\s*:\s*\['needs-design-authority'\]/);
        assert.match(workflow, /if: \$\{\{ success\(\) && steps\.validate\.conclusion == 'success' \}\}/);
        assert.match(workflow, /github\.rest\.issues\.removeLabel[\s\S]*?name\s*:\s*'needs-design-authority'/);
        assert.doesNotMatch(workflow, /context\.payload\.issue\.body/)
    });

    it('registers the ticket-body bin and script in package.json', () => {
        const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));

        assert.equal(pkg.bin['neo-agent-skills-ticket-body'], './scripts/check-ticket-body.mjs');
        assert.ok(pkg.files.includes('scripts/check-ticket-body.mjs'))
    });

    it('executes the packed npm bin on invalid and valid ticket bodies', t => {
        const
            packDir = makeTempDir(t),
            packRes = spawnSync('npm', ['pack', '--silent', '--pack-destination', packDir], {
                cwd     : repoRoot,
                encoding: 'utf8'
            });

        assert.equal(packRes.status, 0, `npm pack failed: ${packRes.stderr}`);

        const
            tarball    = join(packDir, packRes.stdout.trim().split('\n').pop()),
            installDir = makeTempDir(t);

        writeFileSync(join(installDir, 'package.json'), JSON.stringify({
            name   : 'ticket-body-fixture',
            version: '1.0.0',
            private: true
        }, null, 2));

        const installRes = spawnSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', tarball], {
            cwd     : installDir,
            encoding: 'utf8'
        });
        assert.equal(installRes.status, 0, `npm install tarball failed: ${installRes.stderr}`);

        const
            badFile  = join(installDir, 'bad.md'),
            goodFile = join(installDir, 'good.md');

        writeFileSync(badFile, baseBehaviorChangeTicket(), 'utf8');
        writeFileSync(goodFile, baseBehaviorChangeTicket({
            realityExtra: '- Design authority: "Header toolbars remain anchored at the outer panel root."'
        }), 'utf8');

        const badRun = spawnSync('npx', ['--no-install', 'neo-agent-skills-ticket-body', '--body-file', badFile], {
            cwd     : installDir,
            encoding: 'utf8'
        });
        assert.equal(badRun.status, 1, 'packed CLI must fail on body without line or excuse');

        const goodRun = spawnSync('npx', ['--no-install', 'neo-agent-skills-ticket-body', '--body-file', goodFile], {
            cwd     : installDir,
            encoding: 'utf8'
        });
        assert.equal(goodRun.status, 0, `packed CLI must pass on valid body: ${goodRun.stderr}`)
    })
});
