#!/usr/bin/env node
/** @summary Mutation-sensitive contract checks for the portable ticket-archaeology CLI. */

import assert                                                       from 'node:assert/strict';
import {execFileSync, spawnSync}                                    from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir}                                                     from 'node:os';
import {dirname, join}                                              from 'node:path';
import {describe, it}                                               from 'node:test';
import {fileURLToPath}                                              from 'node:url';
import {findArchaeology, isInScopePath}                             from './check-ticket-archaeology.mjs';

const
    here      = dirname(fileURLToPath(import.meta.url)),
    GUARD     = join(here, 'check-ticket-archaeology.mjs'),
    CLI_GUARD = GUARD.startsWith('/private/tmp/') ? GUARD.replace('/private/tmp/', '/tmp/') : GUARD,
    ESCAPE    = '[not-ticket-ref: the contract this implements]';

/** @summary Finding line numbers for one JavaScript source fixture. */
function hitLines(source) {
    return findArchaeology(source).map(hit => hit.line)
}

/**
 * @summary Creates a disposable git repo with a pre-existing archaeology file and a clean file.
 * @param {Object} t Test context from `node:test`.
 * @returns {{repo: String, base: String, git: Function, run: Function}}
 */
function initCliRepo(t) {
    const repo = mkdtempSync(join(tmpdir(), 'skills-archaeology-'));
    t.after(() => rmSync(repo, {recursive: true, force: true}));

    const git = args => execFileSync('git', args, {cwd: repo, encoding: 'utf8'});

    git(['init', '-b', 'dev']);
    git(['config', 'user.name', 'Contract Test']);
    git(['config', 'user.email', 'contract@example.invalid']);

    writeFileSync(join(repo, 'existing.mjs'), '// old archaeology #14\nexport const value = 1;\n');
    git(['add', 'existing.mjs']);
    git(['commit', '-m', 'baseline']);
    const base = git(['rev-parse', 'HEAD']).trim();

    writeFileSync(join(repo, 'existing.mjs'), '// old archaeology #14\nexport const value = 2;\n');
    writeFileSync(join(repo, 'clean.mjs'), 'export const clean = true;\n');
    git(['add', 'existing.mjs', 'clean.mjs']);
    git(['commit', '-m', 'change']);

    const run = args => spawnSync(process.execPath, [CLI_GUARD, ...args], {cwd: repo, encoding: 'utf8'});

    return {repo, base, git, run}
}

describe('findArchaeology detection and exclusions', () => {
    it('detects repo-local numeric references in line and JSDoc comments', () => {
        assert.deepEqual(hitLines([
            '// smallest repo-local ref #1',
            '// short repo-local ref #14',
            '// three-digit repo-local ref #242',
            '/** large repo-local ref #12345 */'
        ].join('\n')), [1, 2, 3, 4])
    });

    it('detects trailing line comments and block comments', () => {
        assert.deepEqual(hitLines([
            'const value = 1; // trailing ticket #14',
            '/*',
            ' * block ticket #242',
            ' */'
        ].join('\n')), [1, 3])
    });

    it('detects named tracking keywords (issue, Ticket, PR, Epic, Discussion, ADR)', () => {
        assert.deepEqual(hitLines([
            '// issue 4 introduced it',
            '// Ticket #18 owns it',
            '// PR 242 reviewed it',
            '// Epic #14 groups it',
            '// Discussion 7 explored it',
            '// ADR-3 settled it'
        ].join('\n')), [1, 2, 3, 4, 5, 6])
    });

    it('detects review and round archaeology phrases', () => {
        assert.deepEqual(hitLines([
            '// RA-1 added this arm',
            '// review round 2 changed it',
            '// round 3 reviewer disposition',
            '// round 1 and round 2 both stayed green',
            '// both earlier rounds were silent',
            '// the first review cycle missed it'
        ].join('\n')), [1, 2, 3, 4, 5, 6])
    });

    it('allows behavioral round comments without review-history markers', () => {
        assert.deepEqual(findArchaeology([
            '// Round 1: register the first window.',
            '// Round 2: repeat with the opposite order.'
        ].join('\n')), [], 'behavioral rounds are not review archaeology without a history marker')
    });

    it('ignores tracking-like text inside strings, URLs, templates, test titles, and hex color tokens', () => {
        assert.deepEqual(findArchaeology([
            "const title = 'ticket #14';",
            "const url = 'https://github.com/neomjs/neo-agent-skills/issues/18';",
            'const template = `review round 2 and #242`;',
            "test('review witness (#242 RA-1)', () => {});",
            '// theme token #1234ff'
        ].join('\n')), [])
    });

    it('exempts numeric HTML entities without hiding adjacent ticket references', () => {
        assert.deepEqual(hitLines("// publishes as <p>&#39;beta&#39;</p>"), [],
            'a numeric HTML entity is a codepoint, not a ticket — the & before the # is the discriminator');
        assert.deepEqual(hitLines('// renders &#8212; between the columns'), [],
            'an entity with nothing quoting it reads the same way');
        assert.deepEqual(hitLines("// ticket #14 explains why it publishes as &#39;beta&#39;"), [1],
            'an entity on the line cannot hide a real reference beside it');
        assert.deepEqual(hitLines('// the hex form &#x27; needs no exemption'), [],
            'control: a hex entity never matched the numeric rule to begin with');
        assert.deepEqual(hitLines('// see #39 for the entity work'), [1],
            'control: the same digits without entity syntax stay a ticket')
    });

    it('exempts unambiguous color context without markers while keeping numeric ticket controls red', () => {
        assert.deepEqual(hitLines("// @member {String} backgroundColor_='#000000'"), [],
            'color context needs no marker: a camelCase color property is a color');
        assert.deepEqual(hitLines('// borderColor="#111111"'), [], 'a quoted color assignment is a color without a marker');
        assert.deepEqual(hitLines('// fillStyle=`#123456`'), [], 'a canvas color property is a color without a marker');
        assert.deepEqual(hitLines('// CSS color #123456'), [], 'CSS color wording is color context without a marker');
        assert.deepEqual(hitLines('// defaults to #000000'), [], 'a leading zero is never a ticket number');
        assert.deepEqual(hitLines('// see #16538'), [1], 'a five-digit ref in prose stays a ticket');
        assert.deepEqual(hitLines("// 'see #16538'"), [1], 'a quoted ref in prose stays a ticket');
        assert.deepEqual(hitLines('// #9473'), [1], 'a bare four-digit ref stays a ticket');
        assert.deepEqual(hitLines('// tracked in #123456'), [1], 'a six-digit number outside color context stays a ticket');
        assert.deepEqual(hitLines("// issue='#9473'"), [1], 'a quoted assignment to a non-color name stays a ticket')
    });

    it('distinguishes template literal data from expressions and fails closed on syntax errors', () => {
        assert.deepEqual(findArchaeology([
            'const raw = `line one',
            '// ticket #14 is template data',
            'line three`;'
        ].join('\n')), [], 'comment punctuation in template data remains a string');

        assert.deepEqual(hitLines([
            'const template = `value ${(() => {',
            '    // nested ticket #14',
            '    return 1',
            '})()}`;'
        ].join('\n')), [2], 'real comments inside template expressions remain visible');

        assert.throws(() => findArchaeology('export const = broken;'), /Unexpected token/,
            'invalid modules fail closed instead of looking comment-clean')
    })
});

describe('findArchaeology typed escapes and legacy marker rejection', () => {
    it('enforces [not-ticket-ref: css-color] binding and rejects misuse or unused markers', () => {
        assert.deepEqual(hitLines('// CSS color #000000 [not-ticket-ref: css-color]'), [],
            'a typed marker exempts exactly one ambiguous numeric CSS token');
        assert.deepEqual(hitLines("// @member {String} backgroundColor_='#000000' [not-ticket-ref: css-color]"), [],
            'the typed marker relieves the camelCase property idiom that motivated the Engine bug');
        assert.deepEqual(hitLines('// borderColor="#111111" [not-ticket-ref: css-color]'), [],
            'a quoted camelCase color assignment is explicit color context');
        assert.deepEqual(hitLines('// fillStyle=`#123456` [not-ticket-ref: css-color]'), [],
            'canvas-style color properties use the same typed escape');
        assert.deepEqual(hitLines('// ticket #14 beside CSS color #000000 [not-ticket-ref: css-color]'), [1],
            'the typed color marker cannot hide another tracking reference');
        assert.deepEqual(hitLines('// see #242 [not-ticket-ref: css-color]'), [1],
            'a typed marker without CSS syntax cannot relabel a short ticket');
        assert.deepEqual(hitLines("// issue='#9473' [not-ticket-ref: css-color]"), [1],
            'generic quoted assignments cannot launder a real reference');
        assert.deepEqual(hitLines('// [not-ticket-ref: css-color]'), [1], 'an unused marker fails closed');
        assert.deepEqual(hitLines('// token #242'), [1], 'generic token wording cannot make a short ticket green');
        assert.deepEqual(hitLines('// theme #242'), [1], 'generic theme wording cannot make a short ticket green')
    });

    it('accepts typed [not-ticket-ref: ...] escapes across every detected ref shape', () => {
        assert.deepEqual(hitLines([
            `// issue #1234 ${ESCAPE}`,
            `// Ticket #1234 ${ESCAPE}`,
            `// PR #1234 ${ESCAPE}`,
            `// pull request #1234 ${ESCAPE}`,
            `// Epic #1234 ${ESCAPE}`,
            `// Discussion #1234 ${ESCAPE}`,
            `// ADR 0004 ${ESCAPE}`,
            `// ADR-3 ${ESCAPE}`,
            `// #1234 ${ESCAPE}`
        ].join('\n')), [], 'every detected ref shape can carry the escape the failure message prescribes');

        assert.deepEqual(findArchaeology(`// ADR 0004 ${ESCAPE}`), [],
            'a valid escape on an ADR no longer manufactures an invalid-escape beside the reference')
    });

    it('still flags unescaped named refs and rejects blank reasons on named refs', () => {
        assert.deepEqual(hitLines([
            '// Epic #1234 groups it',
            '// Discussion #1234 explored it',
            '// ADR 0004 settled it'
        ].join('\n')), [1, 2, 3], 'RED: the same refs without a marker are still reported');

        assert.deepEqual(findArchaeology('// Epic #1234 [not-ticket-ref: ]')[0].kinds.sort(),
            ['invalid-escape', 'tracking-reference'],
            'a blank reason declares nothing on a named ref, exactly as on a bare one')
    });

    it('scopes typed escapes strictly to their token and rejects refs hidden inside the reason', () => {
        assert.deepEqual(hitLines(`// Epic #1234 ${ESCAPE} and Epic #5678 without one`), [1],
            'the escape stays bound to ITS token: the unescaped ref on the same line is still reported');
        assert.deepEqual(hitLines(`// #1234 ${ESCAPE} beside a bare #5678`), [1],
            'and the same holds for the bare form the escape already covered');

        // The marker's reason is free prose the author writes. An excused range reaching the closing bracket
        // would turn it into a place to hide references, which is the line-wide bypass token scoping prevents.
        assert.deepEqual(hitLines('// #1234 [not-ticket-ref: supersedes #5678]'), [1],
            'a ref written INSIDE the reason is still reported: the escape ends at its token');
        assert.deepEqual(hitLines('// #1234 [not-ticket-ref: see issue 5678]'), [1],
            'and a named ref inside the reason is reported too');
        assert.deepEqual(hitLines('// Epic #1234 [not-ticket-ref: supersedes Epic #5678]'), [1],
            'the same holds when both the escaped token and the hidden one are named forms');
        assert.deepEqual(hitLines('// ticket #14 beside #11133 [not-ticket-ref: implementing ticket]'), [1],
            'the marker excuses its own token only, never the row')
    });

    it('enforces punctuation, adjacency, case-insensitivity, empty-reason, and unbound rules on reference escapes', () => {
        assert.deepEqual(hitLines('// #1234 [NOT-TICKET-REF: the contract this implements]'), [],
            'the marker is matched case-insensitively, as ANY_TYPED_ESCAPE_RE already counted it');

        // A typed marker binds to a REFERENCE as it binds to a color: the author declares, visibly and
        // greppably, that this number is deliberate. The reason text is not graded — only the binding is.
        assert.deepEqual(hitLines('// @see #11133 [not-ticket-ref: implementing ticket]'), [],
            'a typed marker on the reference token excuses a deliberate reference');
        assert.deepEqual(hitLines('// Pre-push branch-discipline check (#11133) [not-ticket-ref: implementing ticket]'), [],
            'the marker binds through a closing paren, as the color form binds through a closing quote');
        assert.deepEqual(hitLines('// see #16538 [not-ticket-ref: the PR title this fixture samples]'), [],
            'a free-text reason is accepted: the guard requires a justification, not a vocabulary');
        assert.deepEqual(hitLines('// see #11133 [not-ticket-ref: ]'), [1],
            'an empty reason declares nothing and costs what the legacy marker cost: it must not bind');
        assert.deepEqual(hitLines('// see #11133 [not-ticket-ref:]'), [1], 'no reason at all cannot bind');
        assert.deepEqual(hitLines('// see #11133 [not-ticket-ref:    ]'), [1], 'a whitespace-only reason cannot bind');
        assert.deepEqual(hitLines('// see #11133'), [1],
            'the same reference without a marker stays a tracking reference');
        assert.deepEqual(hitLines('// see #11133 ticket-ref-ok: implementing ticket'), [1],
            'the legacy form gains nothing: it carries no binding');
        assert.deepEqual(hitLines('// [not-ticket-ref: implementing ticket]'), [1],
            'a reference marker binding to no token fails closed, as the color marker does');
        assert.deepEqual(hitLines('// "fix(build): bypass hooks (#11590)" [not-ticket-ref: illustrative PR-title sample]'), [],
            'the binding survives a short run of closing punctuation between the token and the marker');
        assert.deepEqual(hitLines('// see #242 and some words [not-ticket-ref: nope]'), [1],
            'prose between the token and the marker breaks the binding: adjacency is what makes it a declaration');
        assert.deepEqual(hitLines('// see #242 [not-ticket-ref: css-color]'), [1],
            'the color reason never binds to a reference, so a color marker still cannot relabel a short ticket')
    });

    it('rejects legacy ticket-ref-ok markers and code-string spoofing', () => {
        assert.deepEqual(hitLines('// ref #14 ticket-ref-ok: implementation history'), [1],
            'a legacy escape marker must not suppress a real tracking reference');
        assert.deepEqual(hitLines('// ticket-ref-ok: stale escape'), [1], 'a legacy marker is itself invalid');
        assert.deepEqual(hitLines("const marker = 'ticket-ref-ok'; // ticket #14"), [1],
            'a code string cannot suppress a trailing comment')
    })
});

describe('isInScopePath', () => {
    it('includes repository .mjs paths and excludes node_modules and .js files', () => {
        assert.equal(isInScopePath('src/Foo.mjs'), true);
        assert.equal(isInScopePath('apps/demo/Main.mjs'), true);
        assert.equal(isInScopePath('.claude/hooks/stop.mjs'), true);
        assert.equal(isInScopePath('resources/source.mjs'), true);
        assert.equal(isInScopePath('node_modules/pkg/index.mjs'), false);
        assert.equal(isInScopePath('src/Foo.js'), false)
    })
});

describe('CLI repository modes', () => {
    it('scans whole changed files under --base even when archaeology predates the diff hunks', t => {
        const {base, git, run} = initCliRepo(t);

        assert.doesNotMatch(git(['diff', '--unified=0', base, 'HEAD', '--', 'existing.mjs']), /^\+.*#14/m,
            'the whole-file red control must predate the changed lines');

        const changed = run(['--base', base]);

        assert.equal(changed.status, 1);
        assert.match(changed.stderr, /existing\.mjs:1/);
        assert.doesNotMatch(changed.stderr, /clean\.mjs:/)
    });

    it('exits 1 when an explicitly supplied file carries archaeology', t => {
        const {run}      = initCliRepo(t);
        const supplied   = run(['existing.mjs']);

        assert.equal(supplied.status, 1)
    });

    it('exits 1 when scanning all tracked files with archaeology present', t => {
        const {run}        = initCliRepo(t);
        const allTracked   = run([]);

        assert.equal(allTracked.status, 1)
    });

    it('exits 0 and reports 0 violations once the changed file is cleaned', t => {
        const {repo, git, run} = initCliRepo(t);

        writeFileSync(join(repo, 'existing.mjs'), '// current behavior\nexport const value = 2;\n');
        git(['add', 'existing.mjs']);
        git(['commit', '-m', 'clean']);

        const clean = run(['--base', 'HEAD~1']);

        assert.equal(clean.status, 0, clean.stderr);
        assert.match(clean.stdout, /0 violations/)
    });

    it('ignores untracked .mjs files when scanning all tracked files', t => {
        const {repo, git, run} = initCliRepo(t);

        writeFileSync(join(repo, 'existing.mjs'), '// current behavior\nexport const value = 2;\n');
        git(['add', 'existing.mjs']);
        git(['commit', '-m', 'clean']);
        writeFileSync(join(repo, 'untracked.mjs'), '// untracked archaeology #14\n');

        const trackedOnly = run([]);

        assert.equal(trackedOnly.status, 0, trackedOnly.stderr)
    });

    it('exits 2 on unknown CLI options', t => {
        const {run}   = initCliRepo(t);
        const invalid = run(['--unknown']);

        assert.equal(invalid.status, 2);
        assert.match(invalid.stderr, /Unknown option/)
    });

    it('exits 2 when a tracked symlink resolves outside the caller repository', t => {
        const {repo, git, run} = initCliRepo(t);
        const outside          = mkdtempSync(join(tmpdir(), 'skills-archaeology-outside-'));
        t.after(() => rmSync(outside, {recursive: true, force: true}));

        writeFileSync(join(outside, 'target.mjs'), '// current behavior\n');
        symlinkSync(join(outside, 'target.mjs'), join(repo, 'escape.mjs'));
        git(['add', 'escape.mjs']);
        git(['commit', '-m', 'escape']);

        const escaped = run(['escape.mjs']);

        assert.equal(escaped.status, 2);
        assert.match(escaped.stderr, /outside the caller repository/)
    })
});

describe('packed npm bin distribution', () => {
    it('packs, installs, and runs neo-agent-skills-ticket-archaeology on red and green commits', t => {
        const
            distribution = mkdtempSync(join(tmpdir(), 'skills-archaeology-pack-')),
            root         = join(here, '..'),
            packDir      = join(distribution, 'pack'),
            cacheDir     = join(distribution, 'npm-cache'),
            consumer     = join(distribution, 'consumer');

        t.after(() => rmSync(distribution, {recursive: true, force: true}));

        mkdirSync(packDir, {recursive: true});
        mkdirSync(consumer, {recursive: true});

        const
            npmEnv  = {...process.env, npm_config_cache: cacheDir},
            packed  = JSON.parse(execFileSync('npm', ['pack', '--pack-destination', packDir, '--json'], {
                cwd: root, encoding: 'utf8', env: npmEnv
            })),
            tarball = join(packDir, packed[0].filename);

        writeFileSync(join(consumer, 'package.json'), JSON.stringify({name: 'guard-consumer', private: true}, null, 2));
        execFileSync('npm', [
            'install', '--ignore-scripts', '--package-lock=false', '--no-save', tarball
        ], {cwd: consumer, encoding: 'utf8', env: npmEnv});

        const
            git = args => execFileSync('git', args, {cwd: consumer, encoding: 'utf8'}),
            bin = join(consumer, 'node_modules', '.bin', 'neo-agent-skills-ticket-archaeology');

        git(['init', '-b', 'dev']);
        git(['config', 'user.name', 'Packed Contract']);
        git(['config', 'user.email', 'packed@example.invalid']);
        writeFileSync(join(consumer, 'probe.mjs'), 'export const value = 1;\n');
        git(['add', 'probe.mjs']);
        git(['commit', '-m', 'baseline']);
        const base = git(['rev-parse', 'HEAD']).trim();

        writeFileSync(join(consumer, 'probe.mjs'), '// review RA-1\nexport const value = 2;\n');
        git(['add', 'probe.mjs']);
        git(['commit', '-m', 'red']);

        const red = spawnSync(bin, ['--base', base], {cwd: consumer, encoding: 'utf8'});
        assert.equal(red.status, 1);
        assert.match(red.stderr, /review-archaeology|decay-prone/);

        writeFileSync(join(consumer, 'probe.mjs'), '// current behavior\nexport const value = 3;\n');
        git(['add', 'probe.mjs']);
        git(['commit', '-m', 'green']);

        const green = spawnSync(bin, ['--base', 'HEAD~1'], {cwd: consumer, encoding: 'utf8'});
        assert.equal(green.status, 0, green.stderr)
    })
});
