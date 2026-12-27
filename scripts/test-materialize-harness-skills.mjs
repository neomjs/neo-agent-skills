#!/usr/bin/env node
/**
 * @summary Contract checks for the skills materializer: both projections, the switch between them,
 * and every refusal, run for real against throwaway consumer roots.
 *
 * The consumer roots are plain temporary directories, not git repositories unless a spec makes one —
 * an app workspace `neo-app` has just created is not one yet, and the tracked-file probes must treat
 * that as "nothing committed is at risk" rather than fail.
 */

import assert                                                                from 'node:assert/strict';
import {spawnSync}                                                           from 'node:child_process';
import {existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync,
    readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, unlinkSync,
    writeFileSync}                                                           from 'node:fs';
import {tmpdir}                                                              from 'node:os';
import {dirname, join, relative, resolve}                                    from 'node:path';
import {describe, it}                                                        from 'node:test';
import {fileURLToPath}                                                       from 'node:url';
import {bundleSkills, PLUGIN_BUNDLES}                                        from './generate-claude-plugin.mjs';

const
    here        = dirname(fileURLToPath(import.meta.url)),
    script      = join(here, 'materialize-harness-skills.mjs'),
    skillsIn    = resolve(here, '..', '.agents/skills'),
    manifest    = JSON.parse(readFileSync(join(skillsIn, 'skills.manifest.json'), 'utf8')),
    // The v1 app set, named rather than derived, so a row that silently joins or leaves the
    // audience fails here instead of shipping into every app workspace.
    APP         = ['context-recovery', 'neo-app-authoring', 'neural-link', 'upstream-skill-feedback'],
    CONTRIBUTOR = ['identity-firewall', 'pull-request', 'unit-test', 'upstream-skill-feedback'],
    // The Neo.mjs bundle is app-specific; all other bundles run in any repository.
    STANDALONE  = [...new Set(PLUGIN_BUNDLES.filter(bundle => bundle.slug !== 'neo')
        .flatMap(bundle => bundleSkills(bundle, manifest)))].sort(),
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

const link = (target, path) => symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir');

/** @summary Writes a skill of the consumer's own and returns the path of its SKILL.md. */
function ownSkill(root, folder, name) {
    const file = join(root, folder, name, 'SKILL.md');

    mkdirSync(dirname(file), {recursive: true});
    writeFileSync(file, 'mine\n');
    return file
}

/** @summary Every path below a directory with what it holds; a link is read, never followed. */
function snapshot(dir, prefix = '') {
    return readdirSync(dir, {withFileTypes: true}).filter(entry => entry.name !== '.git').flatMap(entry => {
        const path = join(dir, entry.name),
              name = `${prefix}${entry.name}`;

        if (entry.isSymbolicLink()) return [`${name} -> ${relative(dir, resolve(dir, readlinkSync(path)))}`];
        if (entry.isDirectory()) return [`${name}/`, ...snapshot(path, `${name}/`)];
        return [`${name}: ${readFileSync(path, 'utf8')}`]
    }).sort()
}

describe('manifest audience declarations', () => {
    it('declares the app audience on exactly the app skill set', () => {
        assert.deepEqual(
            Object.keys(manifest.skills).filter(name => serves(manifest.skills[name], 'app')).sort(), APP,
            'the app audience is exactly context-recovery, neo-app-authoring, neural-link, and upstream-skill-feedback'
        );
    });

    it('declares the standalone audience on exactly the universal plugin skill union', () => {
        assert.deepEqual(
            Object.keys(manifest.skills).filter(name => serves(manifest.skills[name], 'standalone')).sort(),
            STANDALONE,
            'standalone membership matches the universal plugin bundles in both directions'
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

describe('standalone audience projection', () => {
    it('materializes exactly the universal plugin skill union on both harness surfaces', t => {
        const root   = consumer(t),
              agents = join(root, '.agents/skills'),
              claude = join(root, '.claude/skills'),
              run    = materialize(root, '--audience', 'standalone');

        assert.equal(run.status, 0, `the standalone projection materializes: ${run.stderr}`);
        for (const surface of [agents, claude]) {
            assert.ok(lstatSync(surface).isDirectory() && !lstatSync(surface).isSymbolicLink());
            assert.deepEqual(entries(surface), STANDALONE);

            for (const name of STANDALONE) {
                assert.ok(lstatSync(join(surface, name)).isSymbolicLink());
                assert.equal(realpathSync(join(surface, name)), realpathSync(join(skillsIn, name)));
                assert.ok(existsSync(join(surface, name, 'SKILL.md')));
            }
        }
        assert.equal(materialize(root, '--check', '--audience', 'standalone').status, 0);
        assert.equal(materialize(root, '--check').status, 1, 'the maintainer check refuses the standalone projection');
    });
});

describe('CLI refusals before touching any link', () => {
    it('refuses an undeclared audience without creating any links', t => {
        const root    = consumer(t),
              unknown = materialize(root, '--audience', 'nobody');

        assert.equal(unknown.status, 1, 'an audience no skill declares is refused');
        assert.match(unknown.stderr, /"nobody"/, 'naming it');
        assert.match(unknown.stderr, /app, contributor, maintainer, standalone/, 'and the declared audiences');
        assert.deepEqual(entries(root), [], 'and nothing was materialized');
    });

    it('refuses --audience without a value', t => {
        const root = consumer(t);

        assert.equal(materialize(root, '--audience').status, 1, 'an audience flag without a name is refused');
    });
});

describe('a consumer’s own entries', () => {
    it('keeps the own skills of a git repository on both surfaces, links beside them and names them', t => {
        const root = consumer(t);

        assert.equal(spawnSync('git', ['init', '-q'], {cwd: root}).status, 0);

        const claude = ownSkill(root, '.claude/skills', 'my-team-skill'),
              agents = ownSkill(root, '.agents/skills', 'my-other-skill'),
              run    = materialize(root);

        assert.equal(run.status, 0, `the run succeeds beside them: ${run.stderr}`);
        assert.equal(readFileSync(claude, 'utf8'), 'mine\n');
        assert.equal(readFileSync(agents, 'utf8'), 'mine\n');
        assert.match(run.stdout, /^neo-agent-skills: kept 1 entry of yours in \.agents\/skills: my-other-skill$/m);
        assert.match(run.stdout, /^neo-agent-skills: kept 1 entry of yours in \.claude\/skills: my-team-skill$/m);
        assert.deepEqual(entries(join(root, '.claude/skills')), [...MAINTAINER, 'my-team-skill'].sort());
        assert.deepEqual(entries(join(root, '.agents/skills')), [...Object.keys(manifest.skills), 'my-other-skill'].sort(),
            'the neutral surface holds the whole tree skill by skill beside theirs');
        assert.equal(materialize(root).status, 0, 'a second install goes through too');
        assert.equal(materialize(root, '--check').status, 0, 'and --check does not fail on their entries');

        rmSync(dirname(agents), {recursive: true});
        assert.equal(materialize(root).status, 0);
        assert.ok(lstatSync(join(root, '.agents/skills')).isSymbolicLink(), 'once theirs are gone, the directory link returns');
    });

    it('checks clean beside them under an audience, and still fails a stale link of its own', t => {
        const root   = consumer(t),
              agents = join(root, '.agents/skills');

        ownSkill(root, '.agents/skills', 'my-other-skill');
        ownSkill(root, '.claude/skills', 'pr-review'); // a name the app projection does not need

        const run = materialize(root, '--audience', 'app');

        assert.equal(run.status, 0, run.stderr);
        assert.deepEqual(entries(agents), [...APP, 'my-other-skill'].sort());
        assert.equal(materialize(root, '--check', '--audience', 'app').status, 0);

        link(relative(agents, join(skillsIn, 'pr-review')), join(agents, 'pr-review'));
        assert.equal(materialize(root, '--check', '--audience', 'app').status, 1);
    });

    for (const [what, taken, arrange] of [
        ['a real directory in the façade', '.claude/skills/unit-test', root => ownSkill(root, '.claude/skills', 'unit-test')],
        ['a real directory on the neutral surface', '.agents/skills/unit-test', root => ownSkill(root, '.agents/skills', 'unit-test')],
        ['a link that resolves elsewhere', '.claude/skills/unit-test', root => {
            ownSkill(root, 'elsewhere', 'unit-test');
            mkdirSync(join(root, '.claude/skills'), {recursive: true});
            link('../../elsewhere/unit-test', join(root, '.claude/skills/unit-test'))
        }],
        ['a directory link of their own', '.agents/skills', root => {
            ownSkill(root, 'my-skills', 'my-other-skill');
            mkdirSync(join(root, '.agents'));
            link('../my-skills', join(root, '.agents/skills'))
        }],
        ['a directory put in place of one of its links', '.claude/skills/unit-test', root => {
            assert.equal(materialize(root).status, 0);
            unlinkSync(join(root, '.claude/skills/unit-test'));
            ownSkill(root, '.claude/skills', 'unit-test')
        }]
    ]) {
        it(`refuses and changes nothing when ${what} holds a name it needs`, t => {
            const root = consumer(t);

            arrange(root);

            const before = snapshot(root),
                  run    = materialize(root);

            assert.equal(run.status, 1);
            assert.ok(run.stderr.includes(`the projection needs: ${taken}\n`), `naming it: ${run.stderr}`);
            assert.deepEqual(snapshot(root), before, 'and neither folder changed');
        });
    }

    it('replaces its own links, a retired skill’s and an earlier pnpm version’s included, and keeps any other link', t => {
        const root   = consumer(t),
              facade = join(root, '.claude/skills');

        assert.equal(materialize(root).status, 0);
        // A skill a later release retired dangles; pnpm keeps each version in a directory of its own.
        link(relative(facade, join(skillsIn, 'retired-skill')), join(facade, 'retired-skill'));
        unlinkSync(join(facade, 'unit-test'));
        link('../../node_modules/.pnpm/neo-agent-skills@0.0.1/node_modules/neo-agent-skills/.agents/skills/unit-test',
            join(facade, 'unit-test'));
        link('../../elsewhere', join(facade, 'my-link'));

        const run = materialize(root);

        assert.equal(run.status, 0, run.stderr);
        assert.deepEqual(entries(facade), [...MAINTAINER, 'my-link'].sort(), 'the retired link is gone, theirs stays');
        assert.equal(realpathSync(join(facade, 'unit-test')), realpathSync(join(skillsIn, 'unit-test')));
        assert.match(run.stdout, /^neo-agent-skills: kept 1 entry of yours in \.claude\/skills: my-link$/m);
    });

    for (const [shape, flags, names, perSkill] of [
        ['the directory link', [], MAINTAINER, false],
        ['the app audience', ['--audience', 'app'], APP, true]
    ]) {
        it(`writes the same links over folders holding only its own, and checks clean: ${shape}`, t => {
            const root     = consumer(t),
                  owed     = folder => names.map(name => `${folder}/${name} -> ${relative(join(root, folder), join(skillsIn, name))}`),
                  expected = [
                      '.agents/', '.claude/', '.claude/skills/', ...owed('.claude/skills'),
                      ...perSkill
                          ? ['.agents/skills/', ...owed('.agents/skills')]
                          : [`.agents/skills -> ${relative(join(root, '.agents'), skillsIn)}`]
                  ].sort();

            for (const pass of ['first', 'second']) {
                const run = materialize(root, ...flags);

                assert.equal(run.status, 0, run.stderr);
                assert.doesNotMatch(run.stdout, /of yours/);
                assert.deepEqual(snapshot(root), expected, `the ${pass} run`);
            }

            assert.equal(materialize(root, ...flags, '--check').status, 0);
        });
    }

    it('where .claude is a link to .agents, goes through if both surfaces hold the same skills and refuses if they differ', t => {
        const arrange = () => {
            const root = consumer(t);

            mkdirSync(join(root, '.agents'));
            link('.agents', join(root, '.claude'));
            return root
        };

        const app = arrange();

        for (const pass of ['first', 'second']) {
            const run = materialize(app, '--audience', 'app');

            assert.equal(run.status, 0, `the ${pass} app run: ${run.stderr}`);
        }

        assert.equal(materialize(app, '--audience', 'app', '--check').status, 0, 'and its check agrees with the write');
        assert.ok(existsSync(join(app, '.claude/skills/neural-link/SKILL.md')));

        // Without an audience the neutral surface holds the whole tree and the façade leaves skills out.
        const maintainer = arrange(),
              before     = snapshot(maintainer),
              run        = materialize(maintainer);

        assert.equal(run.status, 1);
        assert.match(run.stderr, /are one directory here, and this projection puts different skills on the two/);
        assert.deepEqual(snapshot(maintainer), before, 'and nothing was written');
        assert.equal(materialize(maintainer, '--check').status, 1, 'the check says the same');

        const early = consumer(t);

        link('.agents', join(early, '.claude'));
        assert.equal(materialize(early).status, 1, 'also before .agents exists');
        assert.deepEqual(snapshot(early), ['.claude -> .agents']);
    });

    it('refuses a tracked projection link before any write, and says what to untrack', t => {
        const root = consumer(t);

        assert.equal(spawnSync('git', ['init', '-q'], {cwd: root}).status, 0);
        assert.equal(materialize(root).status, 0);
        assert.equal(spawnSync('git', ['add', '-f', '.claude/skills/unit-test'], {cwd: root}).status, 0);

        const before = snapshot(root),
              run    = materialize(root, '--audience', 'app');

        assert.equal(run.status, 1);
        assert.match(run.stderr, /If the tracked entries are links this package made, untrack them/);
        assert.deepEqual(snapshot(root), before, 'the neutral surface was not rewritten first');
    });

    it('refuses a folder in which git tracks a skill of the consumer’s own, and says it cannot link beside it', t => {
        const root = consumer(t);

        assert.equal(spawnSync('git', ['init', '-q'], {cwd: root}).status, 0);
        ownSkill(root, '.claude/skills', 'my-team-skill');
        assert.equal(spawnSync('git', ['add', '.claude/skills'], {cwd: root}).status, 0);

        const before = snapshot(root),
              run    = materialize(root);

        assert.equal(run.status, 1);
        assert.match(run.stderr, /REFUSING to materialize into \.claude\/skills — git tracks 1 file\(s\) there/);
        assert.match(run.stderr, /Nothing was changed\..*cannot link beside files of your own that git tracks/);
        assert.deepEqual(snapshot(root), before, 'and nothing was written on either surface');
    });
});
