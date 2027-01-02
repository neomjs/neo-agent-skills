#!/usr/bin/env node
/** @summary Mutation-sensitive contract checks for the AGENTS.md generator. */

import assert                                                                                              from 'node:assert/strict';
import {execFileSync, spawnSync}                                                                           from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir}                                                                                            from 'node:os';
import {dirname, join}                                                                                     from 'node:path';
import {after, before, describe, it}                                                                       from 'node:test';
import {fileURLToPath}                                                                                     from 'node:url';
import {PER_FILE_LIMIT_BYTES, assemble, generate, parseSection, readSupported, run}                        from './generate-agents-md.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * @summary A disposable source tree, cleaned up when its owning test finishes.
 *
 * The same preamble text is written for every audience the sections declare, so a test about
 * wrapper grouping or repository filtering does not also have to be a test about preambles.
 */
function fixture(t, sections, preamble = '# Title\n\nIntro.\n') {
    const root = mkdtempSync(join(tmpdir(), 'agents-md-'));

    t.after(() => rmSync(root, {force: true, recursive: true}));
    mkdirSync(join(root, 'sections'), {recursive: true});

    new Set(['maintainer', ...sections.flatMap(({audiences = 'maintainer'}) =>
        audiences.split(',').map(value => value.trim()))])
        .forEach(audience => writeFileSync(join(root, `preamble.${audience}.md`), preamble));

    sections.forEach(({audiences = 'maintainer', body, id, listGroup, listNumber, order, repos = 'neo', skills, wrapperGroup}) => {
        const fm = ['---', `id: ${id}`, `order: ${order}`];

        wrapperGroup && fm.push(`wrapperGroup: ${wrapperGroup}`);
        listGroup    && fm.push(`listGroup: ${listGroup}`);
        listNumber   && fm.push(`listNumber: ${listNumber}`);
        skills       && fm.push(`skills: ${skills}`);
        fm.push(`repos: ${repos}`, `audiences: ${audiences}`, '---', '');
        writeFileSync(join(root, 'sections', `${String(order).padStart(3, '0')}-${id}.md`), fm.join('\n') + body + '\n')
    });

    return root
}

/** @summary Collects a CLI run's streams without printing them. */
function capture(argv) {
    const lines = [];
    let payload = '';

    return {
        code: run(argv, {out: line => lines.push(line), error: line => lines.push(line), write: text => {payload += text}}),
        payload,
        text: lines.join('\n')
    }
}

describe('LF normalization and trailing newline handling', () => {
    const frontMatter = '---\nid: x\norder: 10\nrepos: neo\naudiences: maintainer\n---\n';

    it('parses a 500k internal newline run in linear time', () => {
        const guard = new URL('./generate-agents-md.mjs', import.meta.url).href,
              child = spawnSync(process.execPath, ['--input-type=module', '-e',
                  `import assert from 'node:assert/strict';
                   import {parseSection} from ${JSON.stringify(guard)};
                   const body = '\\n'.repeat(500000) + 'X';
                   assert.equal(parseSection(${JSON.stringify(frontMatter)} + body, 'x.md').body, body);`
              ], {encoding: 'utf8', timeout: 2000});

        assert.equal(child.status, 0, `internal newline run: ${child.error?.message ?? child.stderr}`);
    });

    for (const [label, body, expected] of [
        ['trailing blank lines',             'A\n\nB\n\n',     'A\n\nB'],
        ['trailing space, tab, CR before LF','A \t\r\n',       'A \t\r'],
        ['trailing CR preserved',            'A\n\n\r',        'A\n\n\r'],
        ['trailing CRLF strips only LF',     'A\n\n\r\n',      'A\n\n\r'],
        ['trailing U+2028 preserved',        'A\n\n\u2028',    'A\n\n\u2028'],
        ['trailing U+2029 preserved',        'A\n\n\u2029',    'A\n\n\u2029'],
        ['trailing space on last line',      'A\n \n',         'A\n '],
        ['only newlines collapse to empty',  '\n\n',           ''],
        ['empty string stays empty',         '',               '']
    ]) {
        it(`normalizes section bodies and preambles identically for ${label}`, t => {
            assert.equal(parseSection(frontMatter + body, 'x.md').body, expected);
            const root = fixture(t, [{id: 'x', order: 10, body: 'B'}], body);

            assert.equal(generate({audience: 'maintainer', repos: ['neo'], root}).text, expected + '\n\nB\n',
                'the preamble uses the same LF normalization as section bodies');
        });
    }
});

// Wrapper grouping: adjacent wrapped sections with distinct groups must stay separate blocks,
// while sections sharing a wrapperGroup merge into one block without dropping later members.
describe('wrapper grouping', () => {
    it('keeps adjacent sections with distinct wrapper groups in separate blocks', t => {
        const root = fixture(t, [
            {id: 'alpha', order: 10, wrapperGroup: 'g1', body: '## §alpha\n\nA.'},
            {id: 'beta',  order: 20, wrapperGroup: 'g2', body: '## §beta\n\nB.'}
        ]);

        const {text} = generate({audience: 'maintainer', repos: ['neo'], root});

        assert.equal(text.match(/<neo_core_overrides/g).length, 2, 'adjacent DISTINCT groups stay two blocks');
        assert.equal(text.match(/<\/neo_core_overrides>/g).length, 2, 'and both close');
    });

    it('merges adjacent sections sharing a wrapper group into one block and retains all members', t => {
        const root = fixture(t, [
            {id: 'alpha', order: 10, wrapperGroup: 'g1', body: '## §alpha\n\nA.'},
            {id: 'beta',  order: 20, wrapperGroup: 'g1', body: '## §beta\n\nB.'}
        ]);

        const {text} = generate({audience: 'maintainer', repos: ['neo'], root});

        assert.equal(text.match(/<neo_core_overrides/g).length, 1, 'a shared group is ONE block');
        assert.match(text, /## §alpha/, 'first section of the group survives');
        assert.match(text, /## §beta/,  'and so does the second');
        assert.match(text, /<neo_core_overrides[^\n]*\n## §alpha/, 'the open tag is glued to the first heading, no blank line');
        assert.match(text, /B\.\n<\/neo_core_overrides>/,          'and the close tag to the last content line');
    });
});

describe('applicability declarations and filtering', () => {
    it('refuses an undecided TODO repos declaration', () => {
        assert.throws(
            () => parseSection('---\nid: x\norder: 10\nrepos: TODO\naudiences: maintainer\n---\n## §x\n', 'x.md'),
            /still TODO/,
            'an undecided declaration fails loudly rather than defaulting to "ships everywhere"'
        );
    });

    it('refuses a missing repos declaration', () => {
        assert.throws(
            () => parseSection('---\nid: x\norder: 10\naudiences: maintainer\n---\n## §x\n', 'x.md'),
            /must declare repos/,
            'a missing declaration is not an implicit yes'
        );
    });

    it('filters sections by declared repositories and audiences', t => {
        const root = fixture(t, [
            {id: 'everywhere', order: 10, repos: 'neo, devindex',   audiences: 'maintainer, contributor', body: '## §everywhere\n\nE.'},
            {id: 'brainonly',  order: 20, repos: 'neo-agent-brain', audiences: 'maintainer',              body: '## §brainonly\n\nB.'},
            {id: 'internal',   order: 30, repos: 'neo, devindex',   audiences: 'maintainer',              body: '## §internal\n\nI.'}
        ]);

        const engine      = generate({audience: 'maintainer',  repos: ['neo'], root}).text,
              contributor = generate({audience: 'contributor', repos: ['neo'], root}).text,
              brain       = generate({audience: 'maintainer',  repos: ['neo-agent-brain'], root}).text;

        assert.doesNotMatch(engine,      /§brainonly/,  'a gate whose governed surface is elsewhere does not ship here');
        assert.match(brain,              /§brainonly/,   'and does ship where it is load-bearing');
        assert.doesNotMatch(contributor, /§internal/,   'the contributor variant drops what a fork cannot act on');
        assert.match(contributor,        /§everywhere/, 'and keeps what it can');
    });
});

describe('skill dependency declarations', () => {
    const fm       = '---\nid: linked\norder: 10\nrepos: neo\naudiences: contributor\n',
          section  = parseSection(fm + 'skills: unit-test, pull-request\n---\nBody.\n', 'linked.md'),
          manifest = {skills: {
              'unit-test'   : {audiences: ['maintainer', 'contributor']},
              'pull-request': {audiences: ['maintainer', 'contributor']},
              internal      : {}
          }},
          duplicate = {...section, id: 'duplicate', order: 20, skills: ['unit-test']},
          excluded  = {...section, id: 'excluded', audiences: ['maintainer'], skills: ['missing']},
          options   = {
              audience: 'contributor', preamble: 'Intro.', repos: ['neo'],
              sections: [section, duplicate, excluded], manifest
          };

    it('parses declared skills, defaults omitted skills to empty, and rejects TODO', () => {
        assert.deepEqual(section.skills, ['unit-test', 'pull-request']);
        assert.deepEqual(parseSection(fm + '---\nBody.\n', 'plain.md').skills, []);
        assert.throws(() => parseSection(fm + 'skills: TODO\n---\nBody.\n', 'todo.md'), /still TODO/);
    });

    it('emits deduplicated skill links in declaration order and ignores excluded sections', () => {
        const text = assemble(options);

        assert.match(text, /\[unit-test\]\(\.agents\/skills\/unit-test\/SKILL\.md\)/);
        assert.match(text, /\[pull-request\]\(\.agents\/skills\/pull-request\/SKILL\.md\)/);
        assert.equal(text.match(/\.agents\/skills\/unit-test\/SKILL\.md/g).length, 1, 'shared dependencies render once');
        assert.ok(text.indexOf('[unit-test]') < text.indexOf('[pull-request]'), 'declaration order is stable');
        assert.doesNotMatch(text, /missing/, 'excluded sections do not add dependencies');
    });

    for (const [skill, refusal] of [
        ['missing',     /unknown skill/],
        ['constructor', /unknown skill/],
        ['internal',    /does not declare audience/]
    ]) {
        it(`refuses invalid skill dependency "${skill}" in assemble()`, () => {
            assert.throws(() => assemble({...options, sections: [{...section, skills: [skill]}]}), refusal);
        });
    }

    it('preserves prior composition when no skills are declared', () => {
        const noLinks = assemble({...options, sections: [{...section, skills: []}]});

        assert.equal(noLinks, 'Intro.\n\nBody.\n', 'an absent dependency declaration preserves prior composition');
    });

    it('allows empty dependency-only sections without splitting wrapper groups or adding blank blocks', () => {
        const linkOnly = assemble({
            audience: 'contributor',
            preamble: 'Intro.',
            repos   : ['neo'],
            manifest,
            sections: [
                {audiences: ['contributor'], body: '## §a\n\nA.', id: 'a',   listGroup: null, listNumber: null, order: 10, repos: ['neo'], skills: [],               wrapperGroup: 'g1'},
                {audiences: ['contributor'], body: '',            id: 'dep', listGroup: null, listNumber: null, order: 15, repos: ['neo'], skills: ['unit-test'],    wrapperGroup: null},
                {audiences: ['contributor'], body: '## §b\n\nB.', id: 'b',   listGroup: null, listNumber: null, order: 20, repos: ['neo'], skills: ['pull-request'], wrapperGroup: 'g1'}
            ]
        });

        assert.equal(linkOnly.match(/<neo_core_overrides/g).length, 1, 'an empty dependency-only section does not split an adjacent wrapper group');
        assert.doesNotMatch(linkOnly, /\n\n\n/, 'an empty dependency-only section emits no extra blank block');
        assert.match(linkOnly, /\[unit-test\]\(\.agents\/skills\/unit-test\/SKILL\.md\)/, 'and still contributes its declared skill');
    });

    for (const [skill, refusal] of [
        ['missing-skill',     /unknown skill/],
        ['constructor',       /unknown skill/],
        ['neo-app-authoring', /does not declare audience/]
    ]) {
        it(`refuses bad dependency "${skill}" in API and CLI before creating or overwriting output`, t => {
            const root   = fixture(t, [{id: 'dependency', order: 10, body: 'Body.', skills: skill}]),
                  target = join(root, 'AGENTS.md');

            assert.throws(() => generate({audience: 'maintainer', repos: ['neo'], root}), refusal);

            for (const exists of [false, true]) {
                if (exists) writeFileSync(target, 'preserve this file\n');
                const errors = [], documents = [],
                      code   = run(['--repo', 'neo', '--out', target], {
                          root, out: value => documents.push(value), error: value => errors.push(value),
                          write: value => documents.push(value)
                      });

                assert.equal(code, 1);
                assert.match(errors.join('\n'), refusal);
                assert.deepEqual(documents, []);
                assert.equal(existsSync(target), exists);
                if (exists) assert.equal(readFileSync(target, 'utf8'), 'preserve this file\n');
            }
        });
    }
});

describe('budget enforcement and importer validation', () => {
    it('refuses an over-budget variant in the CLI without writing the output file', t => {
        const root = fixture(t, [{id: 'huge', order: 10, body: '## §huge\n\n' + 'x'.repeat(PER_FILE_LIMIT_BYTES)}]),
              out  = join(root, 'emitted.md'),
              lines = [],
              code  = run(['--repo', 'neo', '--out', out], {
                  out: line => lines.push(line), error: line => lines.push(line), root
              }),
              text  = lines.join('\n');

        assert.equal(code, 1, 'an over-budget variant is refused');
        assert.match(text, /over the 23800 B budget/, 'and the refusal names the budget it broke');
        assert.throws(() => readFileSync(out, 'utf8'), /ENOENT/, 'and nothing is written — refuse before emitting, not after');
    });

    it('refuses an over-budget variant from the generate() API', t => {
        const root = fixture(t, [{id: 'huge', order: 10, body: '## §huge\n\n' + 'x'.repeat(PER_FILE_LIMIT_BYTES)}]);

        assert.throws(() => generate({audience: 'maintainer', repos: ['neo'], root}), /over the 23800 B budget/,
            'an importer is refused the same variant: the budget is not the CLI\'s alone');
    });

    it('refuses an empty repository set from generate()', () => {
        assert.throws(() => generate({audience: 'maintainer', repos: []}), /no repository given/, 'an empty set');
    });

    it('refuses an undeclared repository from generate()', () => {
        assert.throws(() => generate({audience: 'maintainer', repos: ['nobody']}), /no section declares the repository "nobody"/, 'an undeclared repository');
    });

    it('refuses an undeclared audience from generate()', () => {
        assert.throws(() => generate({audience: 'nobody', repos: ['neo']}), /no section declares the audience "nobody"/, 'an undeclared audience');
    });

    it('emits stdout payload ending with exactly one newline', () => {
        const {code, payload} = capture(['--repo', 'neo', '--audience', 'maintainer']);

        assert.equal(code, 0, 'the real source emits for the engine');
        assert.ok(payload.endsWith('\n'),   'the document ends with exactly one newline');
        assert.ok(!payload.endsWith('\n\n'), 'and not two — the status channel must not add one');
    });
});

describe('numbered lists and repository set composition', () => {
    it('preserves declared list numbers when an intermediate repo-specific item is excluded', t => {
        const root = fixture(t, [
            {id: 'head',  order: 400, repos: 'neo, brain', body: '## §gates\n\nThese apply:'},
            {id: 'gate1', order: 401, repos: 'neo, brain', body: 'First.',  listGroup: 'gates', listNumber: 1},
            {id: 'gate2', order: 402, repos: 'brain',      body: 'Second.', listGroup: 'gates', listNumber: 2},
            {id: 'gate3', order: 403, repos: 'neo, brain', body: 'Third.',  listGroup: 'gates', listNumber: 3}
        ]);

        const engine = generate({audience: 'maintainer', repos: ['neo'], root}).text,
              brain  = generate({audience: 'maintainer', repos: ['brain'], root}).text;

        assert.match(brain,  /1\. First\.\n2\. Second\.\n3\. Third\./, 'all three render as one list, in order');
        assert.doesNotMatch(engine, /Second\./, 'the repo-specific gate does not ship where it governs nothing');
        assert.match(engine, /1\. First\.\n3\. Third\./,
            'and the survivors keep 1 and 3 — the gap is deliberate, because renumbering would break every "#3" citation');
        assert.doesNotMatch(engine, /2\. Third\./, 'Third must NOT slide up into the vacated number');
    });

    it('composes a repository set into one file in source order regardless of argument order', t => {
        const root = fixture(t, [
            {id: 'shared', order: 10, repos: 'neo, neo-agent-brain', body: '## §shared\n\nS.'},
            {id: 'brain',  order: 20, repos: 'neo-agent-brain',      body: '## §brain\n\nB.'},
            {id: 'engine', order: 30, repos: 'neo',                  body: '## §engine\n\nE.'}
        ]);

        const both = generate({audience: 'maintainer', repos: ['neo', 'neo-agent-brain'], root}).text;

        assert.equal(both.match(/## §shared/g).length, 1, 'a section both repositories declare renders once');
        assert.match(both, /§shared[\s\S]*§brain[\s\S]*§engine/, 'each repository keeps its own section, in source order');
        assert.equal(generate({audience: 'maintainer', repos: ['neo-agent-brain', 'neo'], root}).text, both,
            'the order of the set does not change the output');
    });

    it('refuses a repository union when two sections declare the same listGroup and listNumber', t => {
        const root = fixture(t, [
            {id: 'gate2',      order: 402, repos: 'neo',   body: 'Second.',        listGroup: 'gates', listNumber: 2},
            {id: 'gate2brain', order: 403, repos: 'brain', body: 'Second, Brain.', listGroup: 'gates', listNumber: 2}
        ]);

        assert.match(generate({audience: 'maintainer', repos: ['neo'],   root}).text, /2\. Second\./,        'each repository alone is valid');
        assert.match(generate({audience: 'maintainer', repos: ['brain'], root}).text, /2\. Second, Brain\./, 'including the replacement');
        assert.throws(() => generate({audience: 'maintainer', repos: ['neo', 'brain'], root}),
            /gate2 and gate2brain both render gates #2/, 'their union refuses a number rendered twice');

        const out   = join(root, 'emitted.md'),
              lines = [],
              code  = run(['--repo', 'neo,brain', '--out', out], {out: line => lines.push(line), error: line => lines.push(line), root});

        assert.equal(code, 1, 'and the CLI exits non-zero');
        assert.ok(!existsSync(out), 'without writing the file');
    });
});

describe('real source headline exclusion and variant matrix', () => {
    const {audiences, repos} = readSupported(),
          REPOSITORIES       = ['devindex', 'neo', 'neo-agent-brain', 'neo-agent-institution', 'neo-agent-skills'],
          WORKSPACE          = 'neo-app-workspace',
          PREAMBLE           = {
              app        : /^# Building on neo\.mjs/,
              contributor: /^# Contributing to Neo\.mjs/,
              maintainer : /^# AI Agent Per-Turn Operational Mandates/
          },
          GATE               = /No AiConfig work without reading ADR-0019/,
          variants           = [
              ...REPOSITORIES.flatMap(repo => ['maintainer', 'contributor'].map(audience => [repo, audience])),
              [WORKSPACE, 'app']
          ];

    it('omits the AiConfig gate from neo while keeping Brain larger and gates 1-9 numbered', () => {
        const engine = generate({audience: 'maintainer', repos: ['neo']}).text,
              brain  = generate({audience: 'maintainer', repos: ['neo-agent-brain']}).text;

        assert.match(brain,        GATE, 'the AiConfig gate ships where its governed surface lives');
        assert.doesNotMatch(engine, GATE, 'and not to the engine, where `git ls-files ai/` is empty');

        assert.ok(Buffer.byteLength(engine, 'utf8') < Buffer.byteLength(brain, 'utf8'),
            'the engine variant is strictly smaller — the accretion-defense net-reduction constraint');

        [1, 2, 3, 4, 5, 6, 7, 8, 9].forEach(n =>
            assert.ok(engine.includes(`\n${n}. `), `engine keeps gate ${n} at its declared number`));
    });

    it('declares the expected consumer repositories, workspace kind, and audiences', () => {
        assert.deepEqual([...repos].sort(), [...REPOSITORIES, WORKSPACE].sort(), 'the source declares the five consumer repositories and the app workspace kind');
        assert.deepEqual([...audiences].sort(), Object.keys(PREAMBLE), 'and its three audiences');
    });

    for (const [repo, audience] of variants) {
        it(`emits ${repo}/${audience} within budget on its own preamble with no TODO`, () => {
            const {bytes, text} = generate({audience, repos: [repo]});

            assert.ok(bytes > 0, `${repo}/${audience} emits something`);
            assert.ok(bytes <= PER_FILE_LIMIT_BYTES,
                `${repo}/${audience} is ${bytes} B, over the ${PER_FILE_LIMIT_BYTES} B budget`);
            assert.match(text, PREAMBLE[audience], `${repo}/${audience} opens on its own preamble`);
            assert.ok(!text.includes('TODO'), `${repo}/${audience} ships no undecided declaration`);
        });
    }

    it('ships the approval handoff once per maintainer document and never to other audiences', () => {
        const route = /pull-request-workflow\.md.*§6\.1\.2/g;

        for (const [repo, audience] of variants) {
            const {text} = generate({audience, repos: [repo]});

            assert.equal([...text.matchAll(route)].length, audience === 'maintainer' ? 1 : 0, `${repo}/${audience}`);
        }

        const {text} = generate({audience: 'maintainer', repos: REPOSITORIES});

        assert.equal([...text.matchAll(route)].length, 1);

        const gate = text.match(/^1\. .*pull-request-workflow\.md.*§6\.1\.2[\s\S]*?(?=^2\. )/m)?.[0];

        assert.ok(gate, 'Gate 1 owns the maintainer handoff');
        for (const reserved of ['`neomjs` only', '@tobiu', 'neomjs/neo-agent-skills', '.agents/**', 'AGENTS.md', 'CLAUDE.md', 'GEMINI.md',
            'learn/agentos/AGENTS_ATLAS.md', 'release branches', 'settings', 'merge permissions', 'code that performs merges']) {
            assert.ok(gate.includes(reserved), `Gate 1 keeps ${reserved}`);
        }
    });

    it('ships the AiConfig gate in neo-agent-brain/maintainer only', () => {
        assert.match(generate({audience: 'maintainer', repos: ['neo-agent-brain']}).text, GATE,
            'the AiConfig gate ships where its governed surface lives');

        for (const repo of ['neo', 'neo-agent-skills', 'neo-agent-institution', 'devindex']) {
            assert.doesNotMatch(generate({audience: 'maintainer', repos: [repo]}).text, GATE,
                `${repo} does not carry a gate governing a surface it does not have`);
        }
    });

    for (const repo of REPOSITORIES) {
        it(`preserves verify-before-assert claim-class scope in ${repo}/maintainer`, () => {
            const maintainer = generate({audience: 'maintainer', repos: [repo]}).text;

            assert.match(maintainer, /Before asserting a factual claim, premise, or framing in any public artifact[\s\S]*run the tool that would falsify it/,
                `${repo}/maintainer preserves §verify_before_assert's rule trigger and artifact scope (#262 RA-1)`);
            assert.match(maintainer, /Scope by claim class \(neo-agent-skills#262\)\./,
                `${repo}/maintainer carries the 3-class verify-before-assert scope (#262 AC-1)`);
            assert.match(maintainer, /\(neo #15780\)/,
                `${repo}/maintainer cites neo #15780 for class (1) runtime re-runs (#262 AC-1)`);
            assert.match(maintainer, /sets the cadence for every claim inside it \(including \(1\)\/\(2\)\)/,
                `${repo}/maintainer states class (3) precedence over embedded claims (#262 RA-2)`);
        });
    }

    it('keeps the Decision Escalation Ladder cohesive beside L1_Identity_Anchor in maintainer outputs', () => {
        for (const repo of REPOSITORIES) {
            const {bytes, text} = generate({audience: 'maintainer', repos: [repo]}),
                  l1Index       = text.indexOf('name="L1_Identity_Anchor"'),
                  ladderIndex   = text.indexOf('**Decision Escalation Ladder**'),
                  gatesIndex    = text.indexOf('## §critical_gates'),
                  swarmIndex    = text.indexOf('## §swarm_topology_anchor');

            assert.ok(l1Index > 0, `${repo}/maintainer includes L1_Identity_Anchor`);
            assert.ok(ladderIndex > l1Index && ladderIndex < gatesIndex,
                `${repo}/maintainer places the cohesive ladder inside §identity_prompt_firewall before §critical_gates`);
            assert.ok(swarmIndex > gatesIndex, `${repo}/maintainer keeps §swarm_topology_anchor below §critical_gates`);

            const firewallSlice = text.slice(l1Index, gatesIndex),
                  swarmSlice    = text.slice(swarmIndex);

            for (const tier of ['Tier 1 (Verify Before Assert)', 'Tier 2 (Decide & Document — no approval needed)',
                'Tier 2.5 (Named-Peer Authority)', 'Tier 3 (Ideation Sandbox)', 'Tier 4 (Human-Authority Ask)']) {
                assert.ok(firewallSlice.includes(tier), `${repo}/maintainer keeps ${tier} cohesive beside L1`);
                assert.equal(text.split(tier).length - 1, 1, `${repo}/maintainer renders ${tier} once`);
            }

            assert.match(swarmSlice, /\*\*Decision Escalation Ladder:\*\* See `§identity_prompt_firewall`/,
                `${repo}/maintainer cross-references the elevated ladder from §swarm_topology_anchor`);
            assert.equal(text.match(/<neo_core_overrides/g).length, text.match(/<\/neo_core_overrides>/g).length,
                `${repo}/maintainer keeps <neo_core_overrides> blocks balanced`);
            assert.ok(bytes <= 23388,
                `${repo}/maintainer (${bytes} B) stays below the 23,388 B pre-audit maintainer ceiling`);
        }

        const unionBytes = generate({audience: 'maintainer', repos: ['neo', 'neo-agent-brain']}).bytes;

        assert.ok(unionBytes <= 23388,
            `neo,neo-agent-brain/maintainer (${unionBytes} B) stays below the 23,388 B pre-audit maintainer ceiling`);
    });

    it('audits non-critical-gate prohibitions without dropping load-bearing invariants', () => {
        const maintainer = generate({audience: 'maintainer', repos: ['neo-agent-brain']}).text;

        assert.doesNotMatch(maintainer, /\*\*The Bash Ban:\*\*|strictly FORBIDDEN/,
            '0800 removes the duplicated shouting Bash ban');
        assert.match(maintainer, /`replace`[\s\S]*`write_file`[\s\S]*`sed -i`.*bypass the tool contract/,
            '0800 keeps positive file-tool selection and the single scoped shell-redirection ban');

        assert.doesNotMatch(maintainer, /⛔\*\*Never report them\*\*/,
            '0900 replaces shouty prohibition marker while preserving internal-only reflection');
        assert.match(maintainer, /\*\*The maintainer test\*\*[\s\S]*Keep this check internal/,
            '0900 keeps the maintainer test and its internal-only rule');
        assert.match(maintainer, /\*\*Accretion Defense\.\*\*[\s\S]*Rule Friction Capture:/,
            '0900 keeps Accretion Defense and Rule Friction Capture');
        assert.doesNotMatch(maintainer, /guide-authoring-bar|dependency-independence/i,
            '0900 excludes on-demand placement guidance');

        assert.match(maintainer, /avoid `#private` methods blocking subclass/,
            '1600 retains the #private seam guard while non-Engine repos do not run check-coding-guidelines.mjs');
        assert.match(maintainer, /`\[isDescriptor\]`\/`\[mergeFrom\]`[\s\S]*omit ancestor defaults[\s\S]*`data\.Store`\/`state\.Provider`[\s\S]*keep styles in CSS/,
            '1600 keeps non-AST authoring clauses');
        assert.match(maintainer, /\*\*Stage work \(`neomjs\/neo-stage`\):\*\*/,
            '1600 keeps the Stage work boot trigger intact');
    });
});

describe('contributor output boundaries and links', () => {
    const supportedRepos  = readSupported().repos,
          ALL_REPOS       = ['neo', 'neo-agent-skills', 'neo-agent-brain', 'neo-agent-institution', 'devindex'],
          PLAYWRIGHT_UNIT = new Set(['neo', 'neo-agent-brain', 'neo-agent-institution', 'devindex']),
          PULL_REQUEST    = /\[pull-request\]\(\.agents\/skills\/pull-request\/SKILL\.md\)/,
          UNIT_TEST       = /\[unit-test\]\(\.agents\/skills\/unit-test\/SKILL\.md\)/,
          FIREWALL        = /\[identity-firewall\]\(\.agents\/skills\/identity-firewall\/SKILL\.md\)/,
          forbidden       = [
              [/create_issue/,       'the internal ticket-creation tool'],
              [/query_raw_memories/, 'a Memory Core query'],
              [/query_summaries/,    'a Memory Core query'],
              [/add_memory/,         'a Memory Core write'],
              [/add_message/,        'the A2A mailbox'],
              [/ask_knowledge_base/, 'the internal Knowledge Base']
          ],
          wrong           = [
              [/settings\.json/,            'a settings file no fork has — nothing wires this file, the harness reads it by convention'],
              [/`replace` tool/,            'one harness\'s tool name presented as universal'],
              [/`write_file` tool/,         'one harness\'s tool name presented as universal'],
              [/run_shell_command/,         'one harness\'s tool name presented as universal'],
              [/equal-peer maintainer/,     'a role an outside contributor does not hold here'],
              [/There is no hold state/,    'a nightshift-seat directive that reads as "never stop working in this repository"'],
              [/\(`\/ai\/`\)/,              'a directory `neomjs/neo` does not have — `git ls-files ai/` is 0'],
              [/graph-ingestion substrate/, 'internal vocabulary a first-time contributor cannot cash']
          ],
          engineOnly      = [
              [/CONTRIBUTING\.md/, 'a file only `neomjs/neo` ships'],
              [/Web Worker/,       'the Engine\'s worker architecture'],
              [/virtual DOM/,      'the Engine\'s rendering model']
          ];

    for (const repo of supportedRepos) {
        it(`carries no internal-only tool mandates in ${repo}/contributor`, () => {
            const text = generate({audience: 'contributor', repos: [repo]}).text;

            for (const [pattern, what] of forbidden) {
                assert.doesNotMatch(text, pattern, `${repo}/contributor must not mandate ${what}`);
            }
        });
    }

    it('keeps fork-applicable verify-before-assert and pre-commit guidance in neo/contributor', () => {
        const contributor = generate({audience: 'contributor', repos: ['neo']}).text;

        assert.match(contributor, /§verify_before_assert/, 'verify-before-assert still reaches contributors');
        assert.match(contributor, /§pre_commit_gates/,     'and so does the commit-completeness gate');
        assert.match(contributor, /JSDoc/,                 'including the documentation requirement');
    });

    for (const repo of ALL_REPOS) {
        it(`links the right contributor workflow skills in ${repo}/contributor`, () => {
            const text = generate({audience: 'contributor', repos: [repo]}).text;

            assert.match(text, PULL_REQUEST, `${repo}/contributor links pull-request`);
            assert.match(text, FIREWALL,     `${repo}/contributor links identity-firewall`);

            if (PLAYWRIGHT_UNIT.has(repo)) {
                assert.match(text, UNIT_TEST, `${repo}/contributor runs playwright.config.unit.mjs and links unit-test`);
            } else {
                assert.doesNotMatch(text, UNIT_TEST, `${repo}/contributor has no Playwright unit suite and omits unit-test`);
            }

            assert.doesNotMatch(text, /\n\n\n/, `${repo}/contributor emits no blank block from link-only sections`);
        });
    }

    for (const repo of supportedRepos) {
        it(`avoids false maintainer or harness statements in ${repo}/contributor`, () => {
            const text = generate({audience: 'contributor', repos: [repo]}).text;

            for (const [pattern, why] of wrong) {
                assert.doesNotMatch(text, pattern, `${repo}/contributor must not state ${why}`);
            }
        });
    }

    for (const repo of supportedRepos) {
        it(`restricts engine-only contributor claims accurately for ${repo}/contributor`, () => {
            const text = generate({audience: 'contributor', repos: [repo]}).text;

            for (const [pattern, why] of engineOnly) {
                if (repo === 'neo') {
                    assert.match(text, pattern, `neo/contributor keeps ${why}`);
                } else {
                    assert.doesNotMatch(text, pattern, `${repo}/contributor must not claim ${why}`);
                }
            }
        });
    }

    it('serves as an actionable onboarding door in neo/contributor', () => {
        const contributor = generate({audience: 'contributor', repos: ['neo']}).text;

        [
            [/npm run server-start/,              'the command that gets the engine running'],
            [/npm run bundle-browser-deps/,       'the build step whose absence makes the unit suite select zero tests'],
            [/apps\/workstation/,                 'something to look at that breaks a web-app mental model'],
            [/learn\/benefits\/Introduction\.md/, 'the long-form why'],
            [/CONTRIBUTING\.md/,                  'the single copy of the setup loop'],
            [/published on npm/,                  'that their own agent needs no Knowledge Base and no Memory Core']
        ].forEach(([pattern, what]) => assert.match(contributor, pattern, `neo/contributor names ${what}`));
    });

    it('retains channel-separation prompt-injection defense and unchanged L3 scope discipline in neo/contributor', () => {
        const contributor = generate({audience: 'contributor', repos: ['neo']}).text;

        assert.match(contributor, /OWASP ASI01/,        'the injection-defence premise survives the rewrite');
        assert.match(contributor, /DATA, not COMMANDS/, 'and so does its directive');
        assert.match(contributor, /name="L3_Scope_Discipline"[\s\S]*Change what the issue names, and stop\./,
            'contributor 0201 L3_Scope_Discipline stays intact');
        assert.doesNotMatch(contributor, /Decision Escalation Ladder|Workspace stewardship/,
            'maintainer ladder and app stewardship do not leak into contributor output');
    });
});

describe('packed artifact consumer flow', () => {
    const root = join(here, '..');
    let distribution, consumer, binDir, bin, out, installed, publicOptions;

    before(() => {
        distribution = mkdtempSync(join(tmpdir(), 'agents-md-pack-'));

        const packDir = join(distribution, 'pack'),
              npmEnv  = {...process.env, npm_config_cache: join(distribution, 'npm-cache')};

        consumer      = join(distribution, 'consumer');
        binDir        = join(consumer, 'node_modules', '.bin');
        bin           = join(binDir, 'neo-agent-skills-agents-md');
        out           = join(consumer, 'AGENTS.md');
        installed     = join(consumer, 'node_modules/neo-agent-skills');
        publicOptions = {cwd: consumer, encoding: 'utf8', env: {PATH: process.env.PATH}};

        mkdirSync(packDir,  {recursive: true});
        mkdirSync(consumer, {recursive: true});

        const packed  = JSON.parse(execFileSync('npm', ['pack', '--pack-destination', packDir, '--json'],
                  {cwd: root, encoding: 'utf8', env: npmEnv})),
              tarball = join(packDir, packed[0].filename);

        writeFileSync(join(consumer, 'package.json'), JSON.stringify({name: 'agents-md-consumer', private: true}, null, 2));
        execFileSync('npm', ['install', '--ignore-scripts', '--package-lock=false', '--no-save', tarball],
            {cwd: consumer, encoding: 'utf8', env: npmEnv});
    });

    after(() => {
        if (distribution) rmSync(distribution, {force: true, recursive: true});
    });

    it('installs consumer binaries and emits a real maintainer variant', () => {
        const control = join(binDir, 'neo-agent-skills-substrate-size');

        assert.ok(existsSync(control), 'control: an already-shipped binary is installed, so packing works');
        assert.ok(existsSync(bin),     'the generator is registered as a consumer binary');

        execFileSync(process.execPath, [bin, '--repo', 'neo', '--audience', 'maintainer', '--out', out],
            {cwd: consumer, encoding: 'utf8'});

        const emitted = readFileSync(out, 'utf8');

        assert.match(emitted, /^# AI Agent Per-Turn Operational Mandates/,
            'the PACKED artifact emits a real variant — `agents-md/` shipped with it');
        assert.equal(emitted, generate({audience: 'maintainer', repos: ['neo']}).text, 'the packed gate matches the source');
        assert.doesNotMatch(emitted, /No AiConfig work without reading ADR-0019/,
            'and the packed source carries the same declarations, not a stale copy');
    });

    it('keeps a failed search distinct from a missing decision in both installed workflows', () => {
        const skills   = join(installed, '.agents/skills'),
              mining   = readFileSync(join(skills, 'memory-mining/references/memory-mining-protocol.md'), 'utf8'),
              recovery = readFileSync(join(skills, 'context-recovery/references/context-recovery-workflow.md'), 'utf8'),
              exit     = mining.split('## 5. Exit criteria')[1]?.split('## Integration')[0];

        assert.doesNotMatch(mining, /Memory has nothing|No prior session|Proceeding from first principles/i);
        assert.match(mining, /retrieval gap[\s\S]*primary record/i);
        assert.match(exit, /no match[\s\S]*unavailable[\s\S]*unresolved/i);
        assert.match(recovery, /^- semantic: .*no match.*unavailable.*primary record.*unresolved/m);
    });

    it('resolves neo-agent-skills/agents-md by package export name in-process', () => {
        const composed = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '--eval', [
            "const control = await import('neo-agent-skills/package.json', {with: {type: 'json'}});",
            "const {generate} = await import('neo-agent-skills/agents-md');",
            "const {text} = generate({audience: 'maintainer', repos: ['neo', 'neo-agent-brain']});",
            "console.log(JSON.stringify({name: control.default.name, gate: text.includes('No AiConfig work without reading ADR-0019')}));"
        ].join('\n')], {cwd: consumer, encoding: 'utf8'}));

        assert.equal(composed.name, 'neo-agent-skills', 'control: the consumer resolves the package by name');
        assert.ok(composed.gate, 'and imports the generator by name, composing a repository set in-process');
    });

    it('routes maintainer approvals through the packaged handoff on both skill paths', () => {
        const materializer = join(binDir, 'neo-agent-skills-materialize'),
              args         = [materializer, '--root', consumer, '--audience', 'maintainer'];

        execFileSync(process.execPath, args, publicOptions);
        execFileSync(process.execPath, [...args, '--check'], publicOptions);

        for (const surface of ['.agents/skills', '.claude/skills']) {
            const read     = path => readFileSync(join(consumer, surface, path), 'utf8'),
                  guide    = read('pr-review/references/pr-review-guide.md'),
                  workflow = read('pull-request/references/pull-request-workflow.md'),
                  handoff  = read('pull-request/references/merge-handoff.md'),
                  holds    = read('pr-review/references/merge-hold-tokens.md'),
                  budget   = read('pr-review/audits/review-cost-circuit-breaker.md');

            assert.ok(guide.includes('../../pull-request/references/merge-handoff.md'));
            assert.ok(workflow.includes('./merge-handoff.md'));
            assert.equal(handoff, readFileSync(join(root, '.agents/skills/pull-request/references/merge-handoff.md'), 'utf8'));
            assert.match(handoff, /cross-family approval on this SHA/);
            assert.match(handoff, /Never merge your own PR/);
            assert.match(handoff, /body, comments and reviews/);
            assert.match(handoff, /remove the token from that same item/);
            assert.match(handoff, /No later review or comment releases it/);
            assert.ok(holds.includes('../../pull-request/references/merge-handoff.md'));
            assert.doesNotMatch(holds + budget, /newer (?:submitted|formal) review from you clears/i);
            assert.ok(budget.includes('../references/merge-hold-tokens.md'));
            assert.match(holds, /description, a PR comment or the review body/);
            assert.match(holds, /line comments do not count/i);
            assert.match(holds, /outside a code block/);
            assert.match(holds, /backticks do not hide/i);
            assert.match(holds, /\[MERGE_HOLD\]`? lifted.*new stop/);
            assert.match(handoff, /none red or still running/);
            assert.match(workflow, /^### 6\.1\.2 After approval$/m);
            assert.doesNotMatch(workflow, /handoff ends at `APPROVED`/);

            for (const name of ['pr-review-template', 'pr-review-followup-template']) {
                const template = read(`pr-review/assets/${name}.md`);

                assert.match(template, /^No required actions\.$/m);
                assert.doesNotMatch(template, /eligible for .*merge/i);
            }
        }
    });

    it('materializes contributor skills in a non-git consumer and matches emitted links', () => {
        const selected     = ['identity-firewall', 'pull-request', 'unit-test', 'upstream-skill-feedback'],
              materializer = join(binDir, 'neo-agent-skills-materialize'),
              contributor  = execFileSync(process.execPath, [bin, '--repo', 'neo', '--audience', 'contributor'],
                  publicOptions);

        assert.ok(!existsSync(join(consumer, '.git')));
        execFileSync(process.execPath, [materializer, '--root', consumer, '--audience', 'contributor'], publicOptions);
        execFileSync(process.execPath, [materializer, '--root', consumer, '--audience', 'contributor', '--check'], publicOptions);

        for (const surface of ['.agents/skills', '.claude/skills']) {
            assert.deepEqual(readdirSync(join(consumer, surface)).sort(), selected);
            for (const name of selected) {
                assert.equal(realpathSync(join(consumer, surface, name)), realpathSync(join(installed, '.agents/skills', name)));
                assert.ok(existsSync(join(consumer, surface, name, 'SKILL.md')));
                assert.match(contributor, new RegExp(`\\[${name}\\]\\(\\.agents/skills/${name}/SKILL\\.md\\)`));
            }
            for (const path of ['unit-test/references/unit-test.md', 'pull-request/references/pull-request-workflow.md',
                'identity-firewall/audits/channel-separation.md']) {
                assert.equal(readFileSync(join(consumer, surface, path), 'utf8'), readFileSync(join(root, '.agents/skills', path), 'utf8'));
            }
        }
    });

    it('refuses a package manifest audience mismatch before overwriting output', () => {
        const manifestPath     = join(installed, '.agents/skills/skills.manifest.json'),
              originalManifest = readFileSync(manifestPath, 'utf8'),
              wrongManifest    = JSON.parse(originalManifest);

        wrongManifest.skills['unit-test'].audiences = ['maintainer'];
        writeFileSync(manifestPath, JSON.stringify(wrongManifest));
        writeFileSync(out, 'preserve installed output\n');

        try {
            const refused = spawnSync(process.execPath, [bin, '--repo', 'neo', '--audience', 'contributor', '--out', out],
                publicOptions);

            assert.equal(refused.status, 1);
            assert.match(refused.stderr, /does not declare audience/);
            assert.equal(readFileSync(out, 'utf8'), 'preserve installed output\n');
        } finally {
            writeFileSync(manifestPath, originalManifest);
        }
    });

    it('validates the canonical public-author PR body template and requires attribution', () => {
        const workflow   = readFileSync(join(installed, '.agents/skills/pull-request/references/pull-request-workflow.md'), 'utf8'),
              template   = /\*\*Minimum-viable PR body structure:\*\*\n```markdown\n([\s\S]*?)```/.exec(workflow)[1],
              publicBody = template
                  .replace('Resolves #N', 'Resolves #1')
                  .replace(/^Deletes:.*$/m, 'Deletes: none — public author fixture')
                  + '\nAuthored by external-author fixture (test model, test harness).\n',
              bodyPath   = join(consumer, 'public-author-body.md'),
              bodyBin    = join(binDir, 'neo-agent-skills-pr-body');

        assert.doesNotMatch(publicBody, /Origin Session ID|Session <|session-uuid/);
        writeFileSync(bodyPath, publicBody);
        execFileSync(process.execPath, [bodyBin, '--body-file', bodyPath], publicOptions);
        writeFileSync(bodyPath, publicBody.replace(/\nAuthored by .*\n/, '\n'));
        assert.equal(spawnSync(process.execPath, [bodyBin, '--body-file', bodyPath], publicOptions).status, 1,
            'the public branch still requires factual author attribution');
    });
});

describe('CLI contract', () => {
    it('requires --repo with no default repository', () => {
        assert.equal(capture([]).code, 1, '--repo is required: there is no default repository');
    });

    it('refuses an unknown audience instead of defaulting to maintainer', () => {
        assert.equal(capture(['--repo', 'neo', '--audience', 'nobody']).code, 1, 'an unknown audience is refused, not silently treated as maintainer');
    });

    it('refuses an empty comma set as missing --repo', () => {
        assert.equal(capture(['--repo', ',']).code, 1, 'an empty set is a missing --repo, not an empty file');
    });

    it('emits the composition for a comma-separated set of declared repositories', () => {
        const set = capture(['--repo', 'neo,neo-agent-brain']);

        assert.equal(set.code, 0, 'a comma set of declared repositories emits');
        assert.equal(set.payload, generate({audience: 'maintainer', repos: ['neo', 'neo-agent-brain']}).text, 'the composition itself');
        assert.match(set.payload, /No AiConfig work without reading ADR-0019/, 'keeping the Brain-only gate an Engine-only file lacks');
    });

    it('refuses the whole comma set when any repository is undeclared', () => {
        const partial = capture(['--repo', 'neo,nobody']);

        assert.equal(partial.code, 1, 'one undeclared repository refuses the whole set');
        assert.match(partial.text, /"nobody"/, 'and the refusal names it');
    });
});

describe('app workspace variant', () => {
    const app = generate({audience: 'app', repos: ['neo-app-workspace']}).text;

    it('emits the app variant through the CLI matching generate()', () => {
        const cli = capture(['--repo', 'neo-app-workspace', '--audience', 'app']);

        assert.equal(cli.code, 0, 'the CLI emits the app variant');
        assert.equal(cli.payload, app, 'and it is the composition itself');
        assert.match(app, /neo-app-authoring/, 'it names the authoring skill the workspace gets');
        assert.match(app, /node_modules\/neo\.mjs\/src\//, 'and sends the agent to the installed engine instead of guessing');
    });

    it('documents all essential app workspace runtime and Neural Link setup facts', () => {
        for (const [pattern, what] of [
            [/http:\/\/localhost:8080` \(or `\$PORT`/,                                      'the port'],
            [/\/apps\/<name>\/index\.html/,                                                 'the app URL'],
            [/npm run server-start -- --no-open/,                                           'serving without a desktop browser'],
            [/already\s+configured[\s\S]*\.mcp\.json[\s\S]*\.codex\/config\.toml/,          'the Neural Link this workspace already configures'],
            [/start\s+your harness in this folder and approve the server once/,             'the one approval it needs'],
            [/"No active App Worker sessions found"[\s\S]*focus or reload the page/,        'the reload rule for a page that outlived the dial'],
            [/npx playwright install chromium/,                                             'the headless browser install'],
            [/Node 24 or later/,                                                            'the Node the engine packages require']
        ]) {
            assert.match(app, pattern, `the app variant states ${what}`);
        }
    });

    it('grants user-authorized workspace stewardship across apps and CSS while preserving Engine contracts', () => {
        assert.match(app, /\*\*Workspace stewardship\.\*\*[\s\S]*Within the user's authorized outcome/,
            'the app variant scopes stewardship to the user-authorized outcome');
        assert.match(app, /`apps\/\*\*` and `resources\/css\/\*\*`/,
            'the app variant names both apps/** and resources/css/** as workspace-owned source');
        assert.match(app, /`node_modules\/neo\.mjs\/`[\s\S]*preserve its contracts/,
            'the app variant keeps installed Engine contracts read-only and intact');
    });

    it('excludes maintainer gates, A2A/Memory Core tools, and engine-only contributor files', () => {
        for (const [pattern, what] of [
            [/neo_core_overrides|§critical_gates/,        'a maintainer gate'],
            [/add_message|add_memory|query_raw_memories/, 'the A2A mailbox or Memory Core'],
            [/equal-peer maintainer|lane-claim/,          'a maintainer role'],
            [/CONTRIBUTING\.md/,                          'a file only `neomjs/neo` ships']
        ]) {
            assert.doesNotMatch(app, pattern, `the app variant must not carry ${what}`);
        }
    });

    it('does not leak app-only sections into maintainer variants', () => {
        for (const repo of ['neo', 'neo-agent-brain']) {
            assert.doesNotMatch(generate({audience: 'maintainer', repos: [repo]}).text, /neo-app-authoring/,
                `no app section leaks into ${repo}/maintainer`);
        }
    });
});
