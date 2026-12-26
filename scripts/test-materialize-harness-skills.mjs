#!/usr/bin/env node
/**
 * @summary Contract checks for the skills materializer: both projections, the switch between them,
 * and every refusal, run for real against throwaway consumer roots.
 *
 * The consumer roots are plain temporary directories, not git repositories — an app workspace
 * `neo-app` has just created is not one yet, and the tracked-file probes must treat that as "nothing
 * committed is at risk" rather than fail.
 */

import assert                                                                                                          from 'node:assert/strict';
import {spawnSync}                                                                                                     from 'node:child_process';
import {existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync}  from 'node:fs';
import {tmpdir}                                                                                                        from 'node:os';
import {dirname, join, relative, resolve}                                                                              from 'node:path';
import {describe, it}                                                                                                  from 'node:test';
import {fileURLToPath}                                                                                                 from 'node:url';

const
    here        = dirname(fileURLToPath(import.meta.url)),
    script      = join(here, 'materialize-harness-skills.mjs'),
    skillsIn    = resolve(here, '..', '.agents/skills'),
    manifest    = JSON.parse(readFileSync(join(skillsIn, 'skills.manifest.json'), 'utf8')),
    // The v1 app set, named rather than derived, so a row that silently joins or leaves the
    // audience fails here instead of shipping into every app workspace.
    APP         = ['context-recovery', 'neo-app-authoring', 'neural-link', 'upstream-skill-feedback'],
    CONTRIBUTOR = ['identity-firewall', 'pull-request', 'unit-test', 'upstream-skill-feedback'],
    serves      = (row, audience) => (row.audiences ?? ['maintainer']).includes(audience),
    MAINTAINER  = Object.keys(manifest.skills).filter(name => serves(manifest.skills[name], 'maintainer')).sort();

/**
 * @summary A fresh consumer root, removed when its owning test finishes. Physical, as the materializer
 * makes it: macOS's temporary directory is a symlink, and a link target computed across the two
 * path spaces differs by a segment.
 * @param {import('node:test').TestContext} t
 * @returns {String}
 */
function consumer(t) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'materialize-')));

    t.after(() => rmSync(root, {force: true, recursive: true}));
    return root
}

/** @summary Runs the materializer against a root, without inheriting the caller's INIT_CWD. */
function materialize(root, ...flags) {
    const env = {...process.env};

    delete env.INIT_CWD;

    return spawnSync(process.execPath, [script, '--root', root, ...flags], {encoding: 'utf8', env})
}

const entries = dir => readdirSync(dir).filter(name => !name.startsWith('.')).sort();

describe('manifest audience declarations', () => {
    it('declares the app audience on exactly the app skill set', () => {
        assert.deepEqual(
            Object.keys(manifest.skills).filter(name => serves(manifest.skills[name], 'app')).sort(), APP,
            'the app audience is exactly context-recovery, neo-app-authoring, neural-link, and upstream-skill-feedback'
        );
    });

    it('keeps app-only and external-feedback skills out of the maintainer set', () => {
        assert.ok(
            !MAINTAINER.includes('neo-app-authoring') && !MAINTAINER.includes('upstream-skill-feedback'),
            'and app-only / external-feedback skills stay out of the maintainer set'
        );
    });

    it('declares the contributor audience and retains maintainer admission for shared workflow skills', () => {
        assert.deepEqual(Object.keys(manifest.skills).filter(name => serves(manifest.skills[name], 'contributor')).sort(), CONTRIBUTOR);
        assert.ok(
            CONTRIBUTOR.filter(name => name !== 'upstream-skill-feedback').every(name => MAINTAINER.includes(name)),
            'shared contributor workflow skills retain maintainer admission'
        );
    });
});

describe('default maintainer projection', () => {
    it('materializes a single .agents/skills directory symlink and per-skill .claude/skills entries', t => {
        const root = consumer(t),
              run  = materialize(root);

        assert.equal(run.status, 0, `the default projection materializes: ${run.stderr}`);
        assert.ok(lstatSync(join(root, '.agents/skills')).isSymbolicLink(), '.agents/skills stays ONE directory link');
        assert.equal(realpathSync(join(root, '.agents/skills')), realpathSync(skillsIn), 'at the package tree');
        assert.deepEqual(entries(join(root, '.claude/skills')), MAINTAINER, '.claude/skills holds the maintainer skills');
        assert.equal(materialize(root, '--check').status, 0, 'and its check passes');
        assert.equal(materialize(root, '--check', '--audience', 'app').status, 1,
            'the app check refuses a maintainer projection: a directory link exposes every skill');
    });
});

describe('app audience projection', () => {
    it('materializes per-skill symlinks for exactly the app set on both surfaces', t => {
        const root   = consumer(t),
              run    = materialize(root, '--audience', 'app'),
              agents = join(root, '.agents/skills');

        assert.equal(run.status, 0, `the app projection materializes: ${run.stderr}`);
        assert.ok(!lstatSync(agents).isSymbolicLink(), '.agents/skills becomes a directory of links');
        assert.deepEqual(entries(agents), APP, 'holding exactly the app skills');
        assert.deepEqual(entries(join(root, '.claude/skills')), APP, 'and so does the Claude façade');

        for (const name of APP) {
            assert.ok(lstatSync(join(agents, name)).isSymbolicLink(), `${name} is a link, not copied bytes`);
            assert.ok(existsSync(join(agents, name, 'SKILL.md')), `${name} resolves to its SKILL.md`);
        }

        assert.equal(materialize(root, '--check', '--audience', 'app').status, 0, 'its check passes outside a git repository');
        assert.equal(materialize(root, '--check').status, 1, 'and the maintainer check refuses it');
    });

    it('fails --check --audience app when an extra maintainer skill is symlinked into .agents/skills', t => {
        const root   = consumer(t),
              agents = join(root, '.agents/skills');

        assert.equal(materialize(root, '--audience', 'app').status, 0);
        symlinkSync(relative(agents, join(skillsIn, 'pr-review')), join(agents, 'pr-review'), process.platform === 'win32' ? 'junction' : 'dir');
        assert.equal(materialize(root, '--check', '--audience', 'app').status, 1, 'an extra maintainer skill in .agents/skills fails the check');
    });

    it('fails --check --audience app when a skill symlink resolves to the wrong target and recovers when relinked', t => {
        const root   = consumer(t),
              agents = join(root, '.agents/skills'),
              relink = (name, target) => {
                  unlinkSync(join(agents, name));
                  symlinkSync(relative(agents, join(skillsIn, target)), join(agents, name), process.platform === 'win32' ? 'junction' : 'dir');
              };

        assert.equal(materialize(root, '--audience', 'app').status, 0);

        // The check compares where a link resolves rather than its literal target text, so
        // Windows junctions with absolute targets still pass while misdirected links fail.
        relink('context-recovery', 'unit-test');
        const wrongTree = materialize(root, '--check', '--audience', 'app');

        assert.equal(wrongTree.status, 1, 'a link into the wrong skill fails the check');
        assert.match(wrongTree.stderr, /context-recovery resolves to /, 'and names where it resolves');
        relink('context-recovery', 'context-recovery');
        assert.equal(materialize(root, '--check', '--audience', 'app').status, 0, 'the right target checks clean again');
    });

    it('fails --check --audience app when an app skill link is missing', t => {
        const root   = consumer(t),
              agents = join(root, '.agents/skills');

        assert.equal(materialize(root, '--audience', 'app').status, 0);
        unlinkSync(join(agents, 'neural-link'));
        assert.equal(materialize(root, '--check', '--audience', 'app').status, 1, 'a missing app skill fails the check');
    });

    it('restores the single directory symlink when switching back to the default projection', t => {
        const root   = consumer(t),
              agents = join(root, '.agents/skills');

        assert.equal(materialize(root, '--audience', 'app').status, 0);
        assert.equal(materialize(root).status, 0, 'the default projection replaces the app one');
        assert.ok(lstatSync(agents).isSymbolicLink(), '.agents/skills is one directory link again');
        assert.equal(materialize(root, '--check').status, 0, 'and checks clean');
    });
});

describe('contributor audience projection', () => {
    it('materializes the contributor workflow closure on both harness surfaces', t => {
        const root   = consumer(t),
              agents = join(root, '.agents/skills'),
              claude = join(root, '.claude/skills');

        assert.equal(materialize(root, '--audience', 'contributor').status, 0);
        assert.ok(lstatSync(agents).isDirectory() && !lstatSync(agents).isSymbolicLink());
        for (const surface of [agents, claude]) {
            assert.deepEqual(entries(surface), CONTRIBUTOR);
            for (const name of CONTRIBUTOR) {
                assert.ok(lstatSync(join(surface, name)).isSymbolicLink());
                assert.equal(realpathSync(join(surface, name)), realpathSync(join(skillsIn, name)));
                assert.ok(readFileSync(join(surface, name, 'SKILL.md'), 'utf8').length > 0);
            }
            for (const path of ['unit-test/references/unit-test.md', 'pull-request/references/pull-request-workflow.md',
                'identity-firewall/audits/channel-separation.md']) {
                assert.equal(readFileSync(join(surface, path), 'utf8'), readFileSync(join(skillsIn, path), 'utf8'));
            }
        }

        assert.equal(materialize(root, '--check', '--audience', 'contributor').status, 0);
        assert.equal(materialize(root, '--check').status, 1);
        assert.equal(materialize(root, '--check', '--audience', 'app').status, 1);
    });

    it('fails --check --audience contributor when an extra institutional skill is present', t => {
        const root   = consumer(t),
              agents = join(root, '.agents/skills');

        assert.equal(materialize(root, '--audience', 'contributor').status, 0);
        symlinkSync(relative(agents, join(skillsIn, 'pr-review')), join(agents, 'pr-review'), process.platform === 'win32' ? 'junction' : 'dir');
        assert.equal(materialize(root, '--check', '--audience', 'contributor').status, 1, 'extra institutional review skill fails');
    });

    it('fails --check --audience contributor when a Claude skill is missing and repairs on re-run', t => {
        const root   = consumer(t),
              claude = join(root, '.claude/skills');

        assert.equal(materialize(root, '--audience', 'contributor').status, 0);
        unlinkSync(join(claude, 'unit-test'));
        assert.equal(materialize(root, '--check', '--audience', 'contributor').status, 1, 'missing Claude skill fails');
        assert.equal(materialize(root, '--audience', 'contributor').status, 0);
        assert.equal(materialize(root, '--check', '--audience', 'contributor').status, 0);
    });

    it('restores the single directory symlink when switching from contributor back to default', t => {
        const root   = consumer(t),
              agents = join(root, '.agents/skills');

        assert.equal(materialize(root, '--audience', 'contributor').status, 0);
        assert.equal(materialize(root).status, 0);
        assert.ok(lstatSync(agents).isSymbolicLink(), 'no flag restores the existing directory-link projection');
        assert.equal(materialize(root, '--check').status, 0);
    });
});

describe('CLI refusals before touching any link', () => {
    it('refuses an undeclared audience without creating any links', t => {
        const root    = consumer(t),
              unknown = materialize(root, '--audience', 'nobody');

        assert.equal(unknown.status, 1, 'an audience no skill declares is refused');
        assert.match(unknown.stderr, /"nobody"/, 'naming it');
        assert.match(unknown.stderr, /app, contributor, maintainer/, 'and the declared audiences');
        assert.deepEqual(entries(root), [], 'and nothing was materialized');
    });

    it('refuses --audience without a value', t => {
        const root = consumer(t);

        assert.equal(materialize(root, '--audience').status, 1, 'an audience flag without a name is refused');
    });
});
