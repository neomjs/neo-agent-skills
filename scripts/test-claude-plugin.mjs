#!/usr/bin/env node
/**
 * @summary Registry, parity, path-rewrite, cache-version, and directory-policy contract tests for
 * `scripts/generate-claude-plugin.mjs`, every `plugins/<slug>/` bundle, and `.claude-plugin/marketplace.json`.
 */

import assert                                                                                                                               from 'node:assert/strict';
import {cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir}                                                                                                                             from 'node:os';
import {dirname, extname, join, resolve}                                                                                                    from 'node:path';
import {describe, it}                                                                                                                       from 'node:test';
import {fileURLToPath}                                                                                                                      from 'node:url';
import {
    ICON_REL,
    ICON_SOURCE_REL,
    MARKETPLACE_REL,
    MAX_DESCRIPTION,
    PLUGIN_BUNDLES,
    UNBUNDLED_PREFIX,
    audienceSkillsFrom,
    bundleSkills,
    checkBundleRelativeLinks,
    checkPlugin,
    expectedPluginManifest,
    generatePlugin,
    rewriteSkillText,
    run
} from './generate-claude-plugin.mjs';

const
    PLUGIN_REL    = 'plugins/neo',
    here          = dirname(fileURLToPath(import.meta.url)),
    packageRoot   = resolve(here, '..'),
    committedIcon = join(packageRoot, ICON_SOURCE_REL),
    neoBundle     = PLUGIN_BUNDLES.find(bundle => bundle.slug === 'neo'),
    silent        = {out: () => {}, error: () => {}},
    TEXT_EXTS     = new Set(['.json', '.js', '.md', '.mjs', '.txt', '.yaml', '.yml']);

function walkTextFiles(dir) {
    const out = [];
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(...walkTextFiles(full))
        } else if (entry.isFile() && TEXT_EXTS.has(extname(entry.name).toLowerCase())) {
            out.push(full)
        }
    }
    return out
}

/**
 * @summary Creates a throwaway repository fixture with two `app` skills, one `maintainer` skill, every explicit
 * `PLUGIN_BUNDLES` skill, and a valid icon, cleaned up when its owning test finishes.
 * @param {import('node:test').TestContext} t
 * @returns {String}
 */
function createFixture(t) {
    const
        root      = realpathSync(mkdtempSync(join(tmpdir(), 'claude-plugin-'))),
        skills    = join(root, '.agents/skills'),
        assetsDir = join(root, PLUGIN_REL, 'assets');

    t.after(() => rmSync(root, {recursive: true, force: true}));
    mkdirSync(skills, {recursive: true});
    mkdirSync(assetsDir, {recursive: true});
    cpSync(committedIcon, join(root, PLUGIN_REL, ICON_REL));
    writeFileSync(join(root, 'package.json'), JSON.stringify({name: 'neo-agent-skills', version: '2.6.0'}, null, 2) + '\n', 'utf8');

    const manifest = {
        schemaVersion: 1,
        skills       : {
            'neo-app-authoring': {
                name       : 'neo-app-authoring',
                description: 'App authoring rules.',
                audiences  : ['app']
            },
            'neural-link': {
                name       : 'neural-link',
                description: 'Live runtime MCP bridge.',
                audiences  : ['maintainer', 'app']
            },
            'session-sunset': {
                name       : 'session-sunset',
                description: 'Maintainer handover protocol.'
            }
        }
    };

    for (const bundle of PLUGIN_BUNDLES) {
        for (const skillName of bundle.skills ?? []) {
            manifest.skills[skillName] ??= {
                name       : skillName,
                description: `Fixture router for ${skillName}.`
            }
        }
    }

    writeFileSync(join(skills, 'skills.manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

    for (const name of Object.keys(manifest.skills)) {
        const dir = join(skills, name, 'references');
        mkdirSync(dir, {recursive: true});
        writeFileSync(
            join(skills, name, 'SKILL.md'),
            `---\nname: ${name}\ndescription: "${manifest.skills[name].description}"\n---\nRead \`.agents/skills/${name}/references/guide.md\` and \`.agents/skills/session-sunset/references/guide.md\`.\n`,
            'utf8'
        );
        writeFileSync(
            join(dir, 'guide.md'),
            `# ${name}\nSee [self](./guide.md), [sibling](../../neural-link/SKILL.md), and [unbundled](../../session-sunset/references/guide.md#step-1).\n`,
            'utf8'
        )
    }

    return root
}

describe('committed bundles and marketplace', () => {
    const rootPkgVersion = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).version,
          rootManifest   = JSON.parse(readFileSync(join(packageRoot, '.agents/skills/skills.manifest.json'), 'utf8'));

    it('passes --check with zero drift and matches expected plugin manifest version', () => {
        assert.deepEqual(checkPlugin({root: packageRoot}), [], 'committed plugin bundles and marketplace must have zero drift');
        assert.equal(run(['--check', '--root', packageRoot], silent), 0);
        assert.equal(expectedPluginManifest(neoBundle, rootPkgVersion).version, rootPkgVersion);
    });

    for (const bundle of PLUGIN_BUNDLES) {
        it(`enforces version, description, skill projection, icon, containment, and eval contract for plugins/${bundle.slug}`, () => {
            const
                bundleRoot        = join(packageRoot, 'plugins', bundle.slug),
                committedManifest = JSON.parse(readFileSync(join(bundleRoot, '.claude-plugin/plugin.json'), 'utf8')),
                expectedSkills    = bundleSkills(bundle, rootManifest),
                projectedSkills   = readdirSync(join(bundleRoot, 'skills')).sort(),
                evalDir           = join(packageRoot, 'evals', bundle.slug);

            assert.equal(committedManifest.version, rootPkgVersion, `plugins/${bundle.slug} plugin.json version must mirror root package.json version`);
            assert.ok(bundle.description.length <= MAX_DESCRIPTION, `plugins/${bundle.slug} description must fit the directory search cut`);
            if (bundle.skills) {
                assert.deepEqual(projectedSkills, [...bundle.skills].sort(), `plugins/${bundle.slug}/skills must match bundle.skills`)
            } else {
                assert.deepEqual(projectedSkills, expectedSkills, `plugins/${bundle.slug}/skills must match audience projection`)
            }
            assert.equal(lstatSync(join(bundleRoot, ICON_REL)).isFile(), true, `plugins/${bundle.slug}/${ICON_REL} must exist`);

            for (const skill of projectedSkills) {
                const router = readFileSync(join(bundleRoot, 'skills', skill, 'SKILL.md'), 'utf8');
                assert.equal(/^allowed-tools\s*:/m.test(router), false, `plugins/${bundle.slug}/skills/${skill}/SKILL.md must stay contained (zero allowed-tools)`)
            }

            if (existsSync(evalDir)) {
                const
                    queriesJson = JSON.parse(readFileSync(join(evalDir, 'queries.json'), 'utf8')),
                    caseDirs    = readdirSync(join(evalDir, 'cases'), {withFileTypes: true}).filter(entry => entry.isDirectory());

                assert.equal(queriesJson.bundle, bundle.slug, `evals/${bundle.slug}/queries.json must name its bundle`);
                assert.ok(
                    Array.isArray(queriesJson.queries) &&
                    queriesJson.queries.length >= 1 &&
                    queriesJson.queries.every(query => typeof query === 'string' && query.trim().length > 0),
                    `evals/${bundle.slug}/queries.json must list at least one non-empty query`
                );
                assert.ok(caseDirs.length >= 1, `evals/${bundle.slug}/cases must contain at least one case`);

                for (const caseEntry of caseDirs) {
                    for (const rel of ['prompt.md', 'graders/criteria.md']) {
                        const file = join(evalDir, 'cases', caseEntry.name, rel);
                        assert.ok(lstatSync(file).isFile() && readFileSync(file, 'utf8').trim().length > 0, `${file} must exist and be non-empty`)
                    }
                }
            }
        });
    }

    it('keeps marketplace.json version and bundle sources in sync with PLUGIN_BUNDLES', () => {
        const marketplace = JSON.parse(readFileSync(join(packageRoot, MARKETPLACE_REL), 'utf8'));

        assert.equal(marketplace.metadata.version, rootPkgVersion);
        assert.deepEqual(marketplace.plugins.map(entry => entry.source), PLUGIN_BUNDLES.map(bundle => `./plugins/${bundle.slug}`));
    });

    it('leaves zero unrewritten .agents/skills paths or unpublished neo-memory-core commands in plugins/', () => {
        for (const file of walkTextFiles(join(packageRoot, 'plugins'))) {
            const text = readFileSync(file, 'utf8');
            assert.equal(/(?<!\/)\.agents\/skills\/[a-z0-9-]+(?:\/|$)/.test(text), false, `${file} must not contain unrewritten concrete .agents/skills/<skill> path`);
            assert.equal(/npx\s+-y\s+neo-memory-core/.test(text), false, `${file} must not ship an unpublished npx -y neo-memory-core command`)
        }
    });

    it('rewrites neo-app-authoring router references to CLAUDE_SKILL_DIR', () => {
        const authoringSkill = readFileSync(join(packageRoot, PLUGIN_REL, 'skills/neo-app-authoring/SKILL.md'), 'utf8');

        assert.ok(authoringSkill.includes('${CLAUDE_SKILL_DIR}/references/app-authoring-guide.md'));
    });

    it('enforces Directory Policy §2D and issue-form schema for upstream-skill-feedback', () => {
        const
            feedbackRouter   = readFileSync(join(packageRoot, PLUGIN_REL, 'skills/upstream-skill-feedback/SKILL.md'), 'utf8'),
            feedbackWorkflow = readFileSync(join(packageRoot, PLUGIN_REL, 'skills/upstream-skill-feedback/references/upstream-feedback-workflow.md'), 'utf8'),
            feedbackForm     = readFileSync(join(packageRoot, '.github/ISSUE_TEMPLATE/plugin-skill-feedback.yml'), 'utf8');

        assert.ok(feedbackRouter.includes('${CLAUDE_SKILL_DIR}/references/upstream-feedback-workflow.md'));
        assert.equal(/^allowed-tools\s*:/m.test(feedbackRouter), false, 'upstream-skill-feedback must declare zero allowed-tools to keep plugin reach contained');
        assert.ok(
            feedbackWorkflow.includes('Directory Policy §2D') &&
            feedbackWorkflow.includes('template=plugin-skill-feedback.yml&title=') &&
            feedbackWorkflow.includes('only** when the user explicitly asks'),
            'upstream-skill-feedback workflow must default to user-submitted prefilled Issue Form link (§2D) and restrict gh issue create to explicit user delegation'
        );
        for (const id of ['plugin_version', 'skill_name', 'step', 'expected_vs_actual', 'harness_and_model', 'redaction_confirm']) {
            assert.ok(new RegExp(`^\\s*id:\\s*${id}\\b`, 'm').test(feedbackForm), `plugin-skill-feedback.yml must define field id '${id}'`)
        }
    });
});

describe('rewriteSkillText', () => {
    it('maps own, bundled sibling, and unbundled .agents/skills paths', () => {
        const rewritten = rewriteSkillText(
            'Own: `.agents/skills/neo-app-authoring/references/a.md`, sibling: `.agents/skills/neural-link/SKILL.md`, maintainer: (`.agents/skills/pr-review/audits/x.md`).',
            'neo-app-authoring',
            new Set(['neo-app-authoring', 'neural-link'])
        );

        assert.equal(
            rewritten,
            `Own: \`\${CLAUDE_SKILL_DIR}/references/a.md\`, sibling: \`\${CLAUDE_PLUGIN_ROOT}/skills/neural-link/SKILL.md\`, maintainer: (\`${UNBUNDLED_PREFIX}pr-review/audits/x.md\`).`
        );
    });

    it('keeps own and bundled relative links while projecting unbundled relative paths', () => {
        const relativeRewritten = rewriteSkillText(
            [
                'Own: [core](../audits/core-idiom-audit.md) and `./local.md`.',
                'Bundled sibling: [§10](../../pull-request/references/pull-request-workflow.md#10-authorship-respect).',
                'Unbundled link: [gate](../../post-review-pickup/references/pre-review-intake-lane-gate.md#trigger).',
                'Unbundled backtick: `../../identity-firewall/audits/channel-separation.md`.',
                '<!-- trigger: x -> read ../../guide-authoring/references/guide-authoring-bar.md -->'
            ].join('\n'),
            'pr-review',
            new Set(['pr-review', 'pull-request']),
            'references/pr-review-guide.md'
        );

        assert.equal(relativeRewritten, [
            'Own: [core](../audits/core-idiom-audit.md) and `./local.md`.',
            'Bundled sibling: [§10](../../pull-request/references/pull-request-workflow.md#10-authorship-respect).',
            `Unbundled link: [gate](${UNBUNDLED_PREFIX}post-review-pickup/references/pre-review-intake-lane-gate.md#trigger).`,
            `Unbundled backtick: \`${UNBUNDLED_PREFIX}identity-firewall/audits/channel-separation.md\`.`,
            `<!-- trigger: x -> read ${UNBUNDLED_PREFIX}guide-authoring/references/guide-authoring-bar.md -->`
        ].join('\n'));
    });

    it('projects absolute neomjs blob/raw links to non-fetchable names and resolves bundled siblings in-plugin', () => {
        const
            text = [
                'Ladder: https://github.com/neomjs/neo-agent-brain/blob/dev/learn/agentos/process/evidence-ladder.md',
                'Guide: [seats](https://github.com/neomjs/neo/blob/dev/learn/agentos/process/SeatEvidenceCapabilities.md#rows)',
                'Raw: https://raw.githubusercontent.com/neomjs/neo/dev/learn/x.md',
                'Sibling: https://github.com/neomjs/neo-agent-skills/blob/dev/.agents/skills/neural-link/SKILL.md'
            ].join('\n'),
            out  = rewriteSkillText(text, 'neo-app-authoring', new Set(['neo-app-authoring', 'neural-link']));

        assert.equal(out, [
            'Ladder: neomjs/neo-agent-brain:learn/agentos/process/evidence-ladder.md',
            'Guide: [seats](neomjs/neo:learn/agentos/process/SeatEvidenceCapabilities.md#rows)',
            'Raw: neomjs/neo:learn/x.md',
            'Sibling: ${CLAUDE_PLUGIN_ROOT}/skills/neural-link/SKILL.md'
        ].join('\n'));
    });
});

describe('fixture generation, parity guards, and registry rules', () => {
    it('materializes only app skills as real directories with rewritten paths and passes --check', t => {
        const
            root       = createFixture(t),
            [{skills}] = generatePlugin({root});

        assert.deepEqual(skills, ['neo-app-authoring', 'neural-link']);
        assert.deepEqual(
            JSON.parse(readFileSync(join(root, MARKETPLACE_REL), 'utf8')).plugins.map(entry => entry.name),
            PLUGIN_BUNDLES.map(bundle => bundle.name)
        );
        assert.equal(lstatSync(join(root, PLUGIN_REL, 'skills/neo-app-authoring')).isSymbolicLink(), false);
        assert.ok(lstatSync(join(root, PLUGIN_REL, 'skills/neo-app-authoring')).isDirectory());

        const copiedSkill = readFileSync(join(root, PLUGIN_REL, 'skills/neo-app-authoring/SKILL.md'), 'utf8');
        assert.ok(copiedSkill.includes('${CLAUDE_SKILL_DIR}/references/guide.md'));
        assert.ok(copiedSkill.includes(`${UNBUNDLED_PREFIX}session-sunset/references/guide.md`));
        assert.equal(/https:\/\//.test(copiedSkill), false, 'an unbundled skill must never project as a fetchable URL');
        assert.equal(/(?<!\/)\.agents\/skills\//.test(copiedSkill), false);
        assert.equal(checkPlugin({root}).length, 0);
        assert.equal(run(['--check', '--root', root], silent), 0);
    });

    it('fails closed when source .agents/skills content drifts without regeneration', t => {
        const root = createFixture(t);
        generatePlugin({root});
        writeFileSync(join(root, '.agents/skills/neo-app-authoring/references/guide.md'), '# updated\n', 'utf8');

        const findings = checkPlugin({root});
        assert.ok(findings.some(line => line.includes('drifted from projected .agents/skills/neo-app-authoring/references/guide.md')));
        assert.equal(run(['--check', '--root', root], silent), 1);
    });

    it('fails closed on unrewritten .agents/skills/ paths and stale plugin.json version', t => {
        const root = createFixture(t);
        generatePlugin({root});
        writeFileSync(
            join(root, PLUGIN_REL, 'skills/neo-app-authoring/SKILL.md'),
            'Read `.agents/skills/neo-app-authoring/references/guide.md`.\n',
            'utf8'
        );
        writeFileSync(
            join(root, 'package.json'),
            JSON.stringify({name: 'neo-agent-skills', version: '2.6.1'}, null, 2) + '\n',
            'utf8'
        );

        const findings = checkPlugin({root});
        assert.ok(findings.some(line => line.includes('contains unrewritten repo-relative .agents/skills/ path')));
        assert.ok(findings.some(line => line.includes("version '2.6.0' out of sync with package.json '2.6.1'")));
        assert.equal(run(['--check', '--root', root], silent), 1);
    });

    it('fails closed on symbolic links inside plugins/neo (ARCHIVE_SYMLINK_EXEC_SURFACE)', t => {
        const
            root    = createFixture(t),
            symPath = join(root, PLUGIN_REL, 'skills/neo-app-authoring');

        generatePlugin({root});
        rmSync(symPath, {recursive: true, force: true});
        symlinkSync('../../../.agents/skills/neo-app-authoring', symPath);

        const findings = checkPlugin({root});
        assert.ok(findings.some(line => line.includes('ARCHIVE_SYMLINK_EXEC_SURFACE')));
        assert.equal(run(['--check', '--root', root], silent), 1);
    });

    it('fails closed when a maintainer-only skill or .mcp.json leaks into a bundle', t => {
        const root = createFixture(t);
        generatePlugin({root});
        cpSync(join(root, '.agents/skills/session-sunset'), join(root, PLUGIN_REL, 'skills/session-sunset'), {recursive: true});
        writeFileSync(join(root, PLUGIN_REL, '.mcp.json'), '{}\n', 'utf8');

        const findings = checkPlugin({root});
        assert.ok(findings.some(line => line.includes('session-sunset: unexpected entry')));
        assert.ok(findings.some(line => line.includes('.mcp.json: local stdio MCP servers are refused')));
        assert.equal(run(['--check', '--root', root], silent), 1);
    });

    it('fails closed when the square PNG icon is missing', t => {
        const root = createFixture(t);
        generatePlugin({root});
        rmSync(join(root, PLUGIN_REL, ICON_REL), {force: true});

        assert.ok(checkPlugin({root}).some(line => line.includes('missing square PNG icon')));
    });

    it('fails closed when an app skill is added to skills.manifest.json without regeneration', t => {
        const
            root         = createFixture(t),
            manifestPath = join(root, '.agents/skills/skills.manifest.json');

        generatePlugin({root});
        mkdirSync(join(root, '.agents/skills/ad-hoc-app-skill'), {recursive: true});
        writeFileSync(join(root, '.agents/skills/ad-hoc-app-skill/SKILL.md'), '---\nname: ad-hoc-app-skill\ndescription: "Recovery."\n---\n', 'utf8');

        const updated = JSON.parse(readFileSync(manifestPath, 'utf8'));
        updated.skills['ad-hoc-app-skill'] = {name: 'ad-hoc-app-skill', description: 'Recovery.', audiences: ['app']};
        writeFileSync(manifestPath, JSON.stringify(updated, null, 2), 'utf8');

        assert.deepEqual(audienceSkillsFrom(updated, 'app'), ['ad-hoc-app-skill', 'neo-app-authoring', 'neural-link']);
        assert.ok(checkPlugin({root}).some(line => line.includes('ad-hoc-app-skill: missing bundled skill directory')));
    });

    it('exits 2 on unknown CLI flags', () => {
        assert.equal(run(['--unknown-flag'], silent), 2);
    });

    it('projects an explicit-skill second bundle, updates marketplace, and refuses unregistered bundle dirs', t => {
        const
            root    = createFixture(t),
            magnet  = {slug: 'magnet', name: 'magnet', displayName: 'Magnet', description: 'After /compact, rebuild the lane.', keywords: ['compaction'], skills: ['session-sunset', 'neural-link']},
            bundles = [neoBundle, magnet];

        generatePlugin({root, bundles});

        const
            linkSkill   = readFileSync(join(root, 'plugins/magnet/skills/neural-link/SKILL.md'), 'utf8'),
            sunsetSkill = readFileSync(join(root, 'plugins/magnet/skills/session-sunset/SKILL.md'), 'utf8'),
            market      = JSON.parse(readFileSync(join(root, MARKETPLACE_REL), 'utf8'));

        assert.deepEqual(readdirSync(join(root, 'plugins/magnet/skills')).sort(), ['neural-link', 'session-sunset']);
        assert.ok(linkSkill.includes('${CLAUDE_SKILL_DIR}/references/guide.md'));
        assert.ok(linkSkill.includes('${CLAUDE_PLUGIN_ROOT}/skills/session-sunset/references/guide.md'));
        assert.ok(sunsetSkill.includes('${CLAUDE_SKILL_DIR}/references/guide.md'));
        assert.ok(lstatSync(join(root, 'plugins/magnet', ICON_REL)).isFile());
        assert.deepEqual(market.plugins.map(entry => [entry.name, entry.source]), [['neomjs', './plugins/neo'], ['magnet', './plugins/magnet']]);
        assert.deepEqual(checkPlugin({root, bundles}), []);

        assert.ok(checkPlugin({root}).some(line => line.includes('plugins/magnet: not registered in PLUGIN_BUNDLES')));
    });

    it('fails closed on fetchable neomjs blob and raw URLs inside a bundle (Directory Policy §2F)', t => {
        const root = createFixture(t);
        generatePlugin({root});
        writeFileSync(
            join(root, PLUGIN_REL, 'skills/neo-app-authoring/references/guide.md'),
            'Follow https://github.com/neomjs/neo-agent-skills/blob/dev/.agents/skills/pr-review/SKILL.md first.\n',
            'utf8'
        );

        assert.ok(checkPlugin({root}).some(line => line.includes('links a fetchable neomjs file')));

        writeFileSync(
            join(root, PLUGIN_REL, 'skills/neo-app-authoring/references/guide.md'),
            'See https://raw.githubusercontent.com/neomjs/neo-agent-brain/dev/learn/agentos/process/evidence-ladder.md.\n',
            'utf8'
        );
        assert.ok(checkPlugin({root}).some(line => line.includes('links a fetchable neomjs file')), 'a cross-repo raw URL fails too');
    });

    it('fails closed when marketplace.json drifts out of sync with the package version', t => {
        const root = createFixture(t);
        generatePlugin({root});
        writeFileSync(join(root, 'package.json'), JSON.stringify({name: 'neo-agent-skills', version: '2.6.1'}, null, 2) + '\n', 'utf8');

        assert.ok(checkPlugin({root}).some(line => line.includes(`${MARKETPLACE_REL}: content out of sync with generator`)));
    });

    it('fails closed on registry errors: unknown skill, invalid selector, duplicate name, and over-long description', t => {
        const
            root     = createFixture(t),
            manifest = JSON.parse(readFileSync(join(root, '.agents/skills/skills.manifest.json'), 'utf8')),
            base     = {slug: 'x', name: 'x', displayName: 'X', description: 'X.', keywords: []};

        assert.throws(() => bundleSkills({...base, skills: ['no-such-skill']}, manifest), /has no no-such-skill/);
        assert.throws(() => bundleSkills({...base, skills: ['neural-link'], audience: 'app'}, manifest), /exactly one of skills or audience/);
        assert.throws(() => bundleSkills(base, manifest), /exactly one of skills or audience/);

        generatePlugin({root});
        const findings = checkPlugin({root, bundles: [neoBundle, {...neoBundle, slug: 'neo2', description: 'x'.repeat(MAX_DESCRIPTION + 1)}]});
        assert.ok(findings.some(line => line.includes("duplicate name 'neomjs'")));
        assert.ok(findings.some(line => line.includes(`description is ${MAX_DESCRIPTION + 1} characters`)));
    });

    it('keeps valid relative .md links inside a bundle and fails closed on unresolved relative .md links', t => {
        const root = createFixture(t);
        generatePlugin({root});

        const projectedGuide = readFileSync(join(root, PLUGIN_REL, 'skills/neo-app-authoring/references/guide.md'), 'utf8');
        assert.ok(projectedGuide.includes('[self](./guide.md)'));
        assert.ok(projectedGuide.includes('[sibling](../../neural-link/SKILL.md)'));
        assert.ok(projectedGuide.includes(`[unbundled](${UNBUNDLED_PREFIX}session-sunset/references/guide.md#step-1)`));
        assert.deepEqual(checkBundleRelativeLinks(join(root, PLUGIN_REL), PLUGIN_REL), []);

        writeFileSync(
            join(root, PLUGIN_REL, 'skills/neo-app-authoring/references/guide.md'),
            'Dead sibling: [unbundled](../../session-sunset/references/guide.md) and dead local `./missing.md`.\n',
            'utf8'
        );

        const linkFindings = checkBundleRelativeLinks(join(root, PLUGIN_REL), PLUGIN_REL);
        assert.equal(linkFindings.length, 2);
        assert.ok(linkFindings.some(line => line.includes("unresolved relative .md reference '../../session-sunset/references/guide.md'")));
        assert.ok(linkFindings.some(line => line.includes("unresolved relative .md reference './missing.md'")));
        assert.ok(checkPlugin({root}).some(line => line.includes("unresolved relative .md reference '../../session-sunset/references/guide.md'")));
        assert.equal(run(['--check', '--root', root], silent), 1);
    });
});
