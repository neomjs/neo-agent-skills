#!/usr/bin/env node
/** @summary Mutation-sensitive contract checks for the workflow-concurrency guard. */

import assert                                          from 'node:assert/strict';
import {spawnSync}                                     from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir}                                        from 'node:os';
import {join}                                          from 'node:path';
import {describe, it}                                  from 'node:test';
import {RERUN_PATTERN, collectConcurrencyBlocks, collectReport, gradeBlock, isInScope, run} from './check-workflow-concurrency.mjs';

/**
 * @summary A disposable repository root carrying the given workflow files, cleaned up after the owning test.
 * @param {Object} t Test context from `node:test`.
 * @param {Object} files name → source
 * @returns {String} the root
 */
function repo(t, files) {
    const root = mkdtempSync(join(tmpdir(), 'workflow-concurrency-'));

    t.after(() => rmSync(root, {force: true, recursive: true}));
    mkdirSync(join(root, '.github/workflows'), {recursive: true});
    Object.entries(files).forEach(([name, source]) => writeFileSync(join(root, '.github/workflows', name), source));

    return root
}

const CORRECT = `name: Tests
concurrency:
  group: tests-\${{ github.workflow }}-\${{ github.run_attempt == '1' && github.ref || github.run_id }}
  cancel-in-progress: true
jobs:
  unit:
    runs-on: ubuntu-latest
`;

// The mutation this guard exists for: the rerun clause dropped, everything else intact. It cancels
// correctly on a new head, so it looks right and passes any presence check.
const NO_RERUN_CLAUSE = CORRECT.replace(
    "\${{ github.run_attempt == '1' && github.ref || github.run_id }}",
    '\${{ github.ref }}'
);

const silent = {error() {}, out() {}};

describe('bounded-time handling of malformed inputs', () => {
    // Malformed source is read by the same entrypoints as normal workflows, under a process deadline.
    const guard = new URL('./check-workflow-concurrency.mjs', import.meta.url).href;

    for (const [label, arm] of [
        ['inline whitespace near miss', `assert.deepEqual(collectConcurrencyBlocks('concurrency: !' + ' '.repeat(500000) + '\\r!'), [])`],
        ['group whitespace near miss', `assert.deepEqual(collectConcurrencyBlocks('concurrency:\\n group:a' + ' '.repeat(500000) + '\\r!'), [{cancelInProgress: null, group: null, jobLevel: false}])`],
        ['missing rerun id', `assert.equal(gradeBlock({group: 'github.ref ' + 'github.run_attempt'.repeat(100000)}).length, 1)`],
        ['exported rerun pattern', `assert.equal(RERUN_PATTERN.test('github.run_attempt'.repeat(100000)), false)`]
    ]) {
        it(`finishes within process deadline for ${label}`, () => {
            const child = spawnSync(process.execPath, ['--input-type=module', '-e',
                `import assert from 'node:assert/strict';
                 import {RERUN_PATTERN, collectConcurrencyBlocks, gradeBlock} from ${JSON.stringify(guard)};
                 ${arm}`
            ], {encoding: 'utf8', timeout: 2000});

            assert.equal(child.status, 0, `${label}: ${child.error?.message ?? child.stderr}`)
        })
    }
});

describe('parser and RERUN_PATTERN', () => {
    it('parses edge-case whitespace, line separators, duplicate keys, and invalid cancel values', () => {
        const cases = [
            ['concurrency: !   ', [{cancelInProgress: null, group: '!', jobLevel: false}]],
            ['concurrency:!', []],
            ['\tconcurrency\u00a0:\t a \r', [{cancelInProgress: null, group: 'a', jobLevel: true}]],
            ['concurrency: a\r b', []],
            ['concurrency: \r a', [{cancelInProgress: null, group: 'a', jobLevel: false}]],
            ['concurrency:\r', [{cancelInProgress: null, group: null, jobLevel: false}]],
            ['concurrency:\n group: \t\r', [{cancelInProgress: null, group: '\t', jobLevel: false}]],
            ['concurrency:\n group:\r\u2028', [{cancelInProgress: null, group: null, jobLevel: false}]],
            ['concurrency:\n group:old\n group:a  \r!\n cancel-in-progress: true', [{cancelInProgress: true, group: 'old', jobLevel: false}]],
            ['concurrency:\n\tgroup:a\r!\n cancel-in-progress: true', [{cancelInProgress: null, group: null, jobLevel: false}]],
            ['concurrency:\n cancel-in-progress: true false', [{cancelInProgress: null, group: null, jobLevel: false}]]
        ];

        cases.forEach(([source, expected]) => assert.deepEqual(collectConcurrencyBlocks(source), expected))
    });

    it('exports RERUN_PATTERN as a RegExp matching run_id after run_attempt across line separators', () => {
        assert.ok(RERUN_PATTERN instanceof RegExp, 'the exported pattern retains its RegExp contract');

        for (const [group, expected] of [
            ['github.run_attempt github.run_id', true],
            ['github.run_id github.run_attempt', false],
            ['prefix github.run_attempt\r\u2028github.run_attempt github.run_id suffix', true],
            ['github.run_attempt github.run_attempt', false],
            ['', false]
        ]) {
            assert.equal(RERUN_PATTERN.test(group), expected, 'the id follows an attempt, across line separators')
        }
    });

    it('parses a top-level concurrency block with cancel-in-progress and run_attempt', () => {
        const [block] = collectConcurrencyBlocks(CORRECT);

        assert.equal(block.cancelInProgress, true);
        assert.match(block.group, /run_attempt/);
        assert.equal(block.jobLevel, false, 'a top-level block is not job-level')
    });

    it('yields no blocks for a workflow without concurrency configuration', () => {
        assert.deepEqual(collectConcurrencyBlocks('name: X\njobs:\n  a:\n    runs-on: ubuntu-latest\n'), [],
            'a workflow with no concurrency block yields none')
    })
});

describe('scope and grading', () => {
    it('reports no violations for the canonical cancelling block', () => {
        assert.deepEqual(gradeBlock(collectConcurrencyBlocks(CORRECT)[0]), [], 'the correct shape has no violations')
    });

    it('reports the missing rerun clause when dropped from a cancelling block', () => {
        const violations = gradeBlock(collectConcurrencyBlocks(NO_RERUN_CLAUSE)[0]);

        assert.equal(violations.length, 1, 'exactly the rerun clause is missing');
        assert.match(violations[0], /rerun clause/)
    });

    it('scopes only blocks with cancelInProgress set to true', () => {
        // Selecting on "is the group ref-keyed?" picks a proxy for the hazard and misses its worst shape.
        assert.equal(isInScope({cancelInProgress: true,  group: 'anything'}), true);
        assert.equal(isInScope({cancelInProgress: false, group: '${{ github.ref }}'}), false,
            'a block that cancels nothing cannot cancel the wrong thing');
        assert.equal(isInScope({cancelInProgress: null,  group: 'x'}), false)
    });

    it('flags a static cancelling group that carries no ref', () => {
        // A static group that cancels is strictly worse than any ref-keyed block — it cancels across every
        // branch, not only across heads of one ref — and a ref-keyed selector would skip it silently.
        const violations = gradeBlock({cancelInProgress: true, group: 'data-sync-pipeline'});

        assert.equal(violations.length, 1);
        assert.match(violations[0], /carries no ref/)
    });

    it('ignores a non-cancelling static group and flags it once cancel-in-progress is flipped true', t => {
        const scheduled = `name: Nightly
concurrency:
  group: data-sync-pipeline
  cancel-in-progress: false
jobs:
  sync:
    runs-on: ubuntu-latest
`;
        const report = collectReport({root: repo(t, {'nightly.yml': scheduled})});

        assert.deepEqual(report.findings, [], 'a non-cancelling block produces no finding');
        assert.equal(report.blocks, 1, 'it is still counted');
        assert.equal(report.scoped, 0, 'but it is not graded');

        // …and the same file with cancelling ON is graded and red. One character apart.
        const cancelling = collectReport({root: repo(t, {'nightly.yml': scheduled.replace('false', 'true')})});

        assert.equal(cancelling.findings.length, 1, 'flipping the flag makes it the worst shape, not an invisible one');
        assert.match(cancelling.findings[0].violations[0], /carries no ref/)
    });

    it('does not flag a per-ref serialization fence with cancel-in-progress: false', t => {
        // A per-ref group that deliberately does not cancel is a serialization fence, not a defect.
        const queueing = `name: Deploy
concurrency:
  group: deploy-\${{ github.ref }}
  cancel-in-progress: false
jobs:
  deploy:
    runs-on: ubuntu-latest
`;
        const report = collectReport({root: repo(t, {'deploy.yml': queueing})});

        assert.equal(report.blocks, 1, 'the fence is counted');
        assert.equal(report.scoped, 0, 'and never graded');
        assert.deepEqual(report.findings, [], 'a serialization fence is not a defect')
    });

    it('counts inline shorthand concurrency blocks without grading them', t => {
        // `concurrency: ci-${{ github.ref }}` cannot carry `cancel-in-progress`, so it is correctly not
        // graded — but the block total is a consumer's only evidence the guard read anything.
        const shorthand = `name: X
concurrency: ci-\${{ github.ref }}
jobs:
  a:
    runs-on: ubuntu-latest
`;
        const report = collectReport({root: repo(t, {'x.yml': shorthand})});

        assert.equal(report.blocks, 1, 'the shorthand is visible in the count');
        assert.equal(report.scoped, 0, 'and out of scope, because it cannot cancel');
        assert.deepEqual(report.findings, [])
    })
});

describe('report and negative-space contract', () => {
    it('reports zero errors and findings for a valid workflow', t => {
        const report = collectReport({root: repo(t, {'test.yml': CORRECT})});

        assert.deepEqual(report.errors, []);
        assert.deepEqual(report.findings, []);
        assert.equal(report.blocks, 1)
    });

    it('reports the workflow path when the rerun clause is dropped', t => {
        const report = collectReport({root: repo(t, {'test.yml': NO_RERUN_CLAUSE})});

        assert.equal(report.findings.length, 1, 'the dropped clause is reported');
        assert.equal(report.findings[0].file, '.github/workflows/test.yml')
    });

    it('reports wrong root when the workflow directory is absent', t => {
        // A wrong root must FAIL, never green. Outside a checkout every path is ENOENT, so an empty set
        // is indistinguishable from a repository that declares nothing — and a guard that greens there
        // reports "measured nothing" as "nothing to measure".
        const bare = mkdtempSync(join(tmpdir(), 'workflow-concurrency-empty-'));
        t.after(() => rmSync(bare, {force: true, recursive: true}));

        const report = collectReport({root: bare});

        assert.equal(report.errors.length, 1, 'a missing workflow directory is an error, not a pass');
        assert.match(report.errors[0], /wrong root/)
    });

    it('reports empty set when the workflow directory contains no workflow files', t => {
        const report = collectReport({root: repo(t, {})});

        assert.equal(report.errors.length, 1, 'an empty workflow directory is an error, not a pass');
        assert.match(report.errors[0], /empty set/)
    })
});

describe('CLI exit codes', () => {
    it('exits 0 for a valid workflow repository', t => {
        assert.equal(run([], {cwd: repo(t, {'test.yml': CORRECT}), ...silent}), 0)
    });

    it('exits 1 for a workflow missing the rerun clause', t => {
        assert.equal(run([], {cwd: repo(t, {'test.yml': NO_RERUN_CLAUSE}), ...silent}), 1)
    });

    it('exits 1 when pointed at a directory with no workflows directory', t => {
        const bare = mkdtempSync(join(tmpdir(), 'workflow-concurrency-none-'));
        t.after(() => rmSync(bare, {force: true, recursive: true}));

        assert.equal(run([], {cwd: bare, ...silent}), 1)
    })
});
