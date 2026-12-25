#!/usr/bin/env node
/** @summary Mutation-sensitive contract checks for the portable substrate-size CLI. */

import assert                                                                              from 'node:assert/strict';
import {spawnSync}                                                                         from 'node:child_process';
import {chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir}                                                                            from 'node:os';
import {dirname, join}                                                                     from 'node:path';
import {describe, it}                                                                      from 'node:test';
import {fileURLToPath}                                                                     from 'node:url';
import {PER_FILE_LIMIT_BYTES, collectReport, resolveLoadedSize, run}                       from './check-substrate-size.mjs';

const
    here      = dirname(fileURLToPath(import.meta.url)),
    GUARD     = join(here, 'check-substrate-size.mjs'),
    // macOS resolves /tmp through a symlink, and one arm below asserts what node does with symlinked
    // entrypoints. Spawning the already-resolved path would decide that arm before it runs.
    CLI_GUARD = GUARD.startsWith('/private/tmp/') ? GUARD.replace('/private/tmp/', '/tmp/') : GUARD;

describe('reporting and budget boundaries', () => {
    it('greens a repository with no substrate files and reports N/A', t => {
        // The Engine implementation this ports errored on an absent target, which would red the Brain,
        // Skills and Institution for correctly carrying none. A baseline three of five consumers cannot
        // adopt is not a baseline, so absent is N/A and never a failure.
        const root = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        t.after(() => rmSync(root, {recursive: true, force: true}));

        const rows = collectReport({root});

        assert.equal(rows.length, 3);
        assert.ok(rows.every(row => row.applicable === false), 'every absent target is reported not-applicable');
        assert.ok(rows.every(row => row.error === null), 'an absent target is never an error');

        const lines = [];
        const code  = run([], {cwd: root, out: line => lines.push(line), error: line => lines.push(line)});

        assert.equal(code, 0, 'a repository with zero targets exits 0');
        assert.match(lines.join('\n'), /N\/A/, 'and says N/A rather than passing silently')
    });

    it('measures present files and keeps absent targets N/A in a partially populated repository', t => {
        const root = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        t.after(() => rmSync(root, {recursive: true, force: true}));

        writeFileSync(join(root, 'AGENTS.md'), 'a'.repeat(100));

        const rows = collectReport({root});

        assert.equal(rows.find(row => row.file === 'AGENTS.md').bytes, 100);
        assert.equal(rows.find(row => row.file === 'AGENTS.md').headroom, PER_FILE_LIMIT_BYTES - 100);
        assert.equal(rows.filter(row => !row.applicable).length, 2, 'the two absent targets stay N/A');
        assert.equal(run([], {cwd: root, out: () => {}, error: () => {}}), 0)
    });

    it('exits non-zero on a breach and names the file, its bytes, the limit, and overage', t => {
        const root = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        t.after(() => rmSync(root, {recursive: true, force: true}));

        const size = PER_FILE_LIMIT_BYTES + 1;

        writeFileSync(join(root, 'AGENTS.md'), 'a'.repeat(size));

        const lines = [];
        const code  = run([], {cwd: root, out: line => lines.push(line), error: line => lines.push(line)});
        const text  = lines.join('\n');

        assert.equal(code, 1);
        assert.match(text, /AGENTS\.md/);
        assert.match(text, new RegExp(String(size)), 'the failure names the measured byte count');
        assert.match(text, new RegExp(String(PER_FILE_LIMIT_BYTES)), 'and the limit it breached');
        assert.match(text, /OVER by 1/, 'and by how much')
    });

    it('passes exactly at the limit and fails one byte past it', t => {
        // The comparison is `>`, and a `>=` mutation would red a file that fits exactly. Asserting only the
        // breach case cannot see that: both spellings fail an over-limit file.
        const root = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        t.after(() => rmSync(root, {recursive: true, force: true}));

        writeFileSync(join(root, 'AGENTS.md'), 'a'.repeat(PER_FILE_LIMIT_BYTES));
        assert.equal(run([], {cwd: root, out: () => {}, error: () => {}}), 0, 'a file exactly at the limit is not a breach');

        writeFileSync(join(root, 'AGENTS.md'), 'a'.repeat(PER_FILE_LIMIT_BYTES + 1));
        assert.equal(run([], {cwd: root, out: () => {}, error: () => {}}), 1)
    })
});

describe('symlinks, @-imports, and cycle detection', () => {
    it('measures a symlinked entry point as its resolved target, not as the link path length', t => {
        // `lstat` on a symlink reports the length of the target PATH STRING — 12 bytes for `../AGENTS.md` —
        // while the seat reads the whole file through it. An lstat-only implementation reports 12 here and
        // passes a tree that is 5 bytes over budget.
        const root  = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        const bytes = PER_FILE_LIMIT_BYTES + 5;
        t.after(() => rmSync(root, {recursive: true, force: true}));

        writeFileSync(join(root, 'AGENTS.md'), 'a'.repeat(bytes));
        mkdirSync(join(root, '.claude'), {recursive: true});
        symlinkSync('../AGENTS.md', join(root, '.claude/CLAUDE.md'));

        const row = collectReport({root}).find(entry => entry.file === '.claude/CLAUDE.md');

        assert.equal(row.applicable, true, 'a symlinked target is present');
        assert.equal(row.bytes, bytes, 'the link is measured as what it resolves to');
        assert.notEqual(row.bytes, '../AGENTS.md'.length, 'and not as the length of the target path string');
        assert.equal(row.over, true);
        assert.equal(run([], {cwd: root, out: () => {}, error: () => {}}), 1)
    });

    it('treats a dangling entry point as an error, never a skip', t => {
        // `existsSync` follows symlinks, so the obvious presence test answers "absent" for a link pointing
        // at nothing — and with absent now meaning N/A, the guard would go quiet on a seat whose rules
        // resolve to no bytes at all. Presence is decided by `lstat`, which sees the entry itself.
        const root = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        t.after(() => rmSync(root, {recursive: true, force: true}));

        mkdirSync(join(root, '.claude'), {recursive: true});
        symlinkSync('../AGENTS.md', join(root, '.claude/CLAUDE.md'));

        const row = collectReport({root}).find(entry => entry.file === '.claude/CLAUDE.md');

        assert.equal(row.applicable, true, 'a dangling link is present, not absent');
        assert.ok(row.error, 'and unmeasurable, which fails closed');

        const lines = [];
        const code  = run([], {cwd: root, out: line => lines.push(line), error: line => lines.push(line)});

        assert.equal(code, 1, 'a target that exists and cannot be measured is a failure');
        assert.match(lines.join('\n'), /could not be measured/)
    });

    it('sums whole-line @-imports as one loaded unit and names members', t => {
        const root = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        t.after(() => rmSync(root, {recursive: true, force: true}));

        mkdirSync(join(root, 'rules'), {recursive: true});
        mkdirSync(join(root, '.claude'), {recursive: true});
        writeFileSync(join(root, 'rules/extra.md'), 'b'.repeat(500));
        writeFileSync(join(root, '.claude/CLAUDE.md'), ['# seat', '@../rules/extra.md', ''].join('\n'));

        const
            stub = readFileSync(join(root, '.claude/CLAUDE.md')).length,
            row  = collectReport({root}).find(entry => entry.file === '.claude/CLAUDE.md');

        assert.equal(row.bytes, stub + 500, 'the seat pays for the importer plus everything it pulls in');
        assert.deepEqual(row.members, ['rules/extra.md'], 'and the composition is named')
    });

    it('names members against the canonical root even when the root is reached by a link', t => {
        // Imports resolve against the importer's realpath. Naming members relative to an UNRESOLVED root
        // produces a `../../..` climb out of the tree and back down — it reads as a path escape rather than
        // as composition. macOS reaches every temp directory through a symlink, so the arm above sees this
        // locally; Linux CI does not, and would green a regression. This arm links the root explicitly.
        const
            real       = mkdtempSync(join(tmpdir(), 'substrate-size-')),
            linkParent = mkdtempSync(join(tmpdir(), 'substrate-size-')),
            link       = join(linkParent, 'linked-root');

        t.after(() => {
            rmSync(real, {recursive: true, force: true});
            rmSync(linkParent, {recursive: true, force: true})
        });

        mkdirSync(join(real, 'rules'), {recursive: true});
        mkdirSync(join(real, '.claude'), {recursive: true});
        writeFileSync(join(real, 'rules/extra.md'), 'b'.repeat(500));
        writeFileSync(join(real, '.claude/CLAUDE.md'), '@../rules/extra.md\n');
        symlinkSync(real, link);

        assert.deepEqual(
            collectReport({root: link}).find(entry => entry.file === '.claude/CLAUDE.md').members,
            ['rules/extra.md']
        )
    });

    it('treats an @-import as an import only on its own line', t => {
        // A pattern without anchors would count prose mentioning an @path as a load, inflating every total.
        const root = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        t.after(() => rmSync(root, {recursive: true, force: true}));

        mkdirSync(join(root, 'rules'), {recursive: true});
        mkdirSync(join(root, '.claude'), {recursive: true});
        writeFileSync(join(root, 'rules/extra.md'), 'b'.repeat(500));
        writeFileSync(join(root, '.claude/CLAUDE.md'), 'see @../rules/extra.md for detail\n');

        assert.equal(collectReport({root}).find(entry => entry.file === '.claude/CLAUDE.md').members.length, 0)
    });

    it('recurses into imports and terminates cleanly on a cycle', t => {
        const root = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        t.after(() => rmSync(root, {recursive: true, force: true}));

        writeFileSync(join(root, 'a.md'), '@b.md\n');
        writeFileSync(join(root, 'b.md'), '@a.md\n');

        const {bytes, members} = resolveLoadedSize('a.md', {root});

        assert.equal(bytes, '@b.md\n'.length + '@a.md\n'.length, 'each member is paid for once');
        assert.deepEqual(members, ['b.md', 'a.md'])
    });

    it('keys the cycle guard on file identity rather than on the path used to reach it', t => {
        // Two paths to one file is the normal shape here: an entry point is a symlink, and something also
        // imports the target directly. Keying the guard on the path string counts those bytes twice and
        // reports a budget the seat never pays — inflated toward a false breach rather than a false pass,
        // but wrong either way.
        const root = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        t.after(() => rmSync(root, {recursive: true, force: true}));

        writeFileSync(join(root, 'AGENTS.md'), '@link.md\n');
        symlinkSync(join(root, 'AGENTS.md'), join(root, 'link.md'));

        assert.equal(resolveLoadedSize('AGENTS.md', {root}).bytes, '@link.md\n'.length,
            'the same file reached by two names is paid for once')
    });

    it('fails closed on a missing @-import rather than dropping a member', t => {
        // A budget that silently skips a renamed member measures a fiction and reports it as a pass.
        const root = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        t.after(() => rmSync(root, {recursive: true, force: true}));

        writeFileSync(join(root, 'AGENTS.md'), '@renamed.md\n');

        const lines = [];
        const code  = run([], {cwd: root, out: line => lines.push(line), error: line => lines.push(line)});

        assert.equal(code, 1);
        assert.match(lines.join('\n'), /renamed\.md/)
    })
});

describe('CLI options, process entrypoints, and error handling', () => {
    it('rejects --limit as an unknown CLI option', t => {
        // The gate's whole value is that a pull request cannot widen the budget it is judged by. A `--limit`
        // flag would hand that back, and this arm reds if one is ever added.
        const root = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        t.after(() => rmSync(root, {recursive: true, force: true}));

        writeFileSync(join(root, 'AGENTS.md'), 'a'.repeat(PER_FILE_LIMIT_BYTES + 1));

        assert.equal(
            run(['--limit', '999999'], {cwd: root, out: () => {}, error: () => {}}),
            2,
            'an unknown option is CLI misuse, not a wider budget'
        );
        assert.equal(
            run([], {cwd: root, out: () => {}, error: () => {}}),
            1,
            'and the breach still reds'
        )
    });

    it('exits 1 as a process on a breach and writes the limit error to stderr', t => {
        const root = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        t.after(() => rmSync(root, {recursive: true, force: true}));

        writeFileSync(join(root, 'AGENTS.md'), 'a'.repeat(PER_FILE_LIMIT_BYTES + 1));

        const breach = spawnSync(process.execPath, [CLI_GUARD, '--root', root], {encoding: 'utf8'});

        assert.equal(breach.status, 1, 'a breach exits 1 as a process, not only as a return value');
        assert.match(breach.stderr, /over the 23800 byte limit/)
    });

    it('exits 0 as a process on an empty tree', t => {
        const root = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        t.after(() => rmSync(root, {recursive: true, force: true}));

        const clean = spawnSync(process.execPath, [CLI_GUARD, '--root', root], {encoding: 'utf8'});

        assert.equal(clean.status, 0, 'an empty tree exits 0 as a process')
    });

    it('exits 0 on --help and prints the binary name', () => {
        const help = spawnSync(process.execPath, [CLI_GUARD, '--help'], {encoding: 'utf8'});

        assert.equal(help.status, 0);
        assert.match(help.stdout, /neo-agent-skills-substrate-size/)
    });

    it('runs the entrypoint guard when invoked through a symlink', t => {
        // Reached through a symlink, argv[1] is the link and import.meta.url is the target.
        const
            root       = mkdtempSync(join(tmpdir(), 'substrate-size-')),
            linkParent = mkdtempSync(join(tmpdir(), 'substrate-size-')),
            link       = join(linkParent, 'substrate-size-link.mjs');

        t.after(() => {
            rmSync(root, {recursive: true, force: true});
            rmSync(linkParent, {recursive: true, force: true})
        });

        writeFileSync(join(root, 'AGENTS.md'), 'a'.repeat(PER_FILE_LIMIT_BYTES + 1));
        symlinkSync(GUARD, link);

        const viaLink = spawnSync(process.execPath, [link, '--root', root], {encoding: 'utf8'});

        assert.equal(viaLink.status, 1, 'invoked through a symlink — the installed `bin` shape — the guard still runs')
    });

    it('runs the entrypoint guard under --preserve-symlinks-main', t => {
        // Under --preserve-symlinks-main, argv[1] and import.meta.url reverse which side is unresolved.
        const
            root       = mkdtempSync(join(tmpdir(), 'substrate-size-')),
            linkParent = mkdtempSync(join(tmpdir(), 'substrate-size-')),
            link       = join(linkParent, 'substrate-size-link.mjs');

        t.after(() => {
            rmSync(root, {recursive: true, force: true});
            rmSync(linkParent, {recursive: true, force: true})
        });

        writeFileSync(join(root, 'AGENTS.md'), 'a'.repeat(PER_FILE_LIMIT_BYTES + 1));
        symlinkSync(GUARD, link);

        const preserved = spawnSync(process.execPath, ['--preserve-symlinks-main', link, '--root', root], {encoding: 'utf8'});

        assert.equal(preserved.status, 1, 'and under --preserve-symlinks-main, which reverses which side is unresolved')
    });

    it('treats an unreadable target as an error, never not-applicable', t => {
        // Absent is a claim about the repository; unreadable is a claim about the observation, and a failed
        // observation supports neither. Only ENOENT may mean absent.
        const
            root      = mkdtempSync(join(tmpdir(), 'substrate-size-')),
            agentsDir = join(root, '.agents');

        t.after(() => {
            try { chmodSync(agentsDir, 0o755) } catch {}
            rmSync(root, {recursive: true, force: true})
        });

        writeFileSync(join(root, 'AGENTS.md'), 'A'.repeat(100));
        mkdirSync(agentsDir, {recursive: true});
        writeFileSync(join(agentsDir, 'ANTIGRAVITY_RULES.md'), 'R'.repeat(100));
        chmodSync(agentsDir, 0o000);

        const
            rows    = collectReport({root}),
            blocked = rows.find(row => row.file === '.agents/ANTIGRAVITY_RULES.md'),
            code    = run(['--root', root], {cwd: root, out: () => {}, error: () => {}});

        chmodSync(agentsDir, 0o755);

        assert.equal(blocked.applicable, true, 'an unreadable target must not be scored as absent');
        assert.match(blocked.error, /EACCES/, 'the error must name the filesystem cause');
        assert.equal(code, 1, 'an unreadable target must exit non-zero, not green as an empty consumer')
    })
});

describe('row labels and package wiring', () => {
    it('prints the measured Claude bound while still checking at the shared budget', t => {
        const root = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        t.after(() => rmSync(root, {recursive: true, force: true}));

        writeFileSync(join(root, 'AGENTS.md'), 'A'.repeat(100));
        mkdirSync(join(root, '.claude'), {recursive: true});
        writeFileSync(join(root, '.claude/CLAUDE.md'), 'C'.repeat(100));

        const lines = [];
        run([], {cwd: root, out: line => lines.push(line), error: line => lines.push(line)});

        const
            claude = collectReport({root}).find(row => row.file === '.claude/CLAUDE.md'),
            line   = lines.find(text => text.includes('.claude/CLAUDE.md'));

        assert.equal(claude.limitConfirmed, false, 'the Desktop @-import path is unmeasured, so the row stays unconfirmed');
        assert.ok(line.includes(`limit ${PER_FILE_LIMIT_BYTES}`), 'the row is still checked at the shared budget');
        assert.ok(line.includes('≥114,112 B per file, ≥64,000 B per @-import (neomjs/neo#17175)'), 'it prints the measured bound');
        assert.ok(line.includes('Desktop @-imports unmeasured'), 'and the gap that remains');
        assert.ok(!line.includes('semantics unconfirmed'), 'instead of the generic label')
    });

    it('keeps the generic label on an unconfirmed row without a note', t => {
        const root = mkdtempSync(join(tmpdir(), 'substrate-size-'));
        t.after(() => rmSync(root, {recursive: true, force: true}));

        writeFileSync(join(root, 'OTHER.md'), 'O'.repeat(10));

        const lines = [];
        run([], {
            cwd    : root,
            targets: [{path: 'OTHER.md', harness: 'Other', limitConfirmed: false}],
            out    : line => lines.push(line),
            error  : line => lines.push(line)
        });

        assert.match(lines.join('\n'), /OTHER\.md .*limit inherited from another harness, semantics unconfirmed/)
    });

    it('ships with a bin entry in package.json', () => {
        const pkg = JSON.parse(readFileSync(join(here, '../package.json'), 'utf8'));

        assert.equal(pkg.bin['neo-agent-skills-substrate-size'], './scripts/check-substrate-size.mjs')
    })
});
