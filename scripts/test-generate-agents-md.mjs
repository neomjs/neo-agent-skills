#!/usr/bin/env node
/** @summary Mutation-sensitive contract checks for the AGENTS.md generator. */

import assert                                      from 'node:assert/strict';
import {execFileSync, spawnSync}                   from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir}                                    from 'node:os';
import {dirname, join}                             from 'node:path';
import {fileURLToPath}                             from 'node:url';
import {PER_FILE_LIMIT_BYTES, assemble, generate, parseSection, readSupported, run} from './generate-agents-md.mjs';

const here = dirname(fileURLToPath(import.meta.url));

const fixtures = [];

/**
 * @summary A disposable source tree, cleaned up when the file finishes.
 *
 * The same preamble text is written for every audience the sections declare, so a test about
 * wrapper grouping or repository filtering does not also have to be a test about preambles.
 */
function fixture(sections, preamble = '# Title\n\nIntro.\n') {
    const root = mkdtempSync(join(tmpdir(), 'agents-md-'));

    fixtures.push(root);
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

{
    const frontMatter = '---\nid: x\norder: 10\nrepos: neo\naudiences: maintainer\n---\n',
          guard       = new URL('./generate-agents-md.mjs', import.meta.url).href,
          child       = spawnSync(process.execPath, ['--input-type=module', '-e',
              `import assert from 'node:assert/strict';
               import {parseSection} from ${JSON.stringify(guard)};
               const body = '\\n'.repeat(500000) + 'X';
               assert.equal(parseSection(${JSON.stringify(frontMatter)} + body, 'x.md').body, body);`
          ], {encoding: 'utf8', timeout: 2000});

    assert.equal(child.status, 0, `internal newline run: ${child.error?.message ?? child.stderr}`);

    for (const [body, expected] of [
        ['A\n\nB\n\n', 'A\n\nB'],
        ['A \t\r\n', 'A \t\r'],
        ['A\n\n\r', 'A\n\n\r'],
        ['A\n\n\r\n', 'A\n\n\r'],
        ['A\n\n\u2028', 'A\n\n\u2028'],
        ['A\n\n\u2029', 'A\n\n\u2029'],
        ['A\n \n', 'A\n '],
        ['\n\n', ''],
        ['', '']
    ]) {
        assert.equal(parseSection(frontMatter + body, 'x.md').body, expected);
        const root = fixture([{id: 'x', order: 10, body: 'B'}], body);

        assert.equal(generate({audience: 'maintainer', repos: ['neo'], root}).text, expected + '\n\nB\n',
            'the preamble uses the same LF normalization as section bodies')
    }
}

// ── Wrapper grouping: the trap that adjacency cannot see ────────────────────────────────────────
// `§neo_identity_anchor` and `§swarm_topology_anchor` are ADJACENT and both wrapped, yet live in
// SEPARATE blocks in the real file, while `§core_values` and `§identity_prompt_firewall` share one.
// A generator that grouped by "consecutive and both wrapped" merges the first pair silently.
{
    const root = fixture([
        {id: 'alpha', order: 10, wrapperGroup: 'g1', body: '## §alpha\n\nA.'},
        {id: 'beta',  order: 20, wrapperGroup: 'g2', body: '## §beta\n\nB.'}
    ]);

    const {text} = generate({audience: 'maintainer', repos: ['neo'], root});

    assert.equal(text.match(/<neo_core_overrides/g).length, 2, 'adjacent DISTINCT groups stay two blocks');
    assert.equal(text.match(/<\/neo_core_overrides>/g).length, 2, 'and both close');
}

{
    const root = fixture([
        {id: 'alpha', order: 10, wrapperGroup: 'g1', body: '## §alpha\n\nA.'},
        {id: 'beta',  order: 20, wrapperGroup: 'g1', body: '## §beta\n\nB.'}
    ]);

    const {text} = generate({audience: 'maintainer', repos: ['neo'], root});

    assert.equal(text.match(/<neo_core_overrides/g).length, 1, 'a shared group is ONE block');
    // The arm that catches a same-group section being dropped — the first implementation collapsed
    // the block correctly and silently emitted only its first section.
    assert.match(text, /## §alpha/, 'first section of the group survives');
    assert.match(text, /## §beta/,  'and so does the second');
    assert.match(text, /<neo_core_overrides[^\n]*\n## §alpha/, 'the open tag is glued to the first heading, no blank line');
    assert.match(text, /B\.\n<\/neo_core_overrides>/,          'and the close tag to the last content line');
}

// ── Applicability is declared, never inferred ───────────────────────────────────────────────────
{
    assert.throws(
        () => parseSection('---\nid: x\norder: 10\nrepos: TODO\naudiences: maintainer\n---\n## §x\n', 'x.md'),
        /still TODO/,
        'an undecided declaration fails loudly rather than defaulting to "ships everywhere"'
    );

    assert.throws(
        () => parseSection('---\nid: x\norder: 10\naudiences: maintainer\n---\n## §x\n', 'x.md'),
        /must declare repos/,
        'a missing declaration is not an implicit yes'
    );
}

{
    const root = fixture([
        {id: 'everywhere', order: 10, repos: 'neo, devindex',  audiences: 'maintainer, contributor', body: '## §everywhere\n\nE.'},
        {id: 'brainonly',  order: 20, repos: 'neo-agent-brain', audiences: 'maintainer',              body: '## §brainonly\n\nB.'},
        {id: 'internal',   order: 30, repos: 'neo, devindex',  audiences: 'maintainer',              body: '## §internal\n\nI.'}
    ]);

    const engine      = generate({audience: 'maintainer',  repos: ['neo'], root}).text,
          contributor = generate({audience: 'contributor', repos: ['neo'], root}).text,
          brain       = generate({audience: 'maintainer',  repos: ['neo-agent-brain'], root}).text;

    assert.doesNotMatch(engine, /§brainonly/,  'a gate whose governed surface is elsewhere does not ship here');
    assert.match(brain,        /§brainonly/,   'and does ship where it is load-bearing');
    assert.doesNotMatch(contributor, /§internal/, 'the contributor variant drops what a fork cannot act on');
    assert.match(contributor,  /§everywhere/,  'and keeps what it can');
}

// One dependency declaration owns both the emitted links and audience admission.
{
    const fm = '---\nid: linked\norder: 10\nrepos: neo\naudiences: contributor\n',
          section = parseSection(fm + 'skills: unit-test, pull-request\n---\nBody.\n', 'linked.md'),
          manifest = {skills: {
              'unit-test': {audiences: ['maintainer', 'contributor']},
              'pull-request': {audiences: ['maintainer', 'contributor']},
              internal: {}
          }},
          duplicate = {...section, id: 'duplicate', order: 20, skills: ['unit-test']},
          excluded = {...section, id: 'excluded', audiences: ['maintainer'], skills: ['missing']},
          options = {audience: 'contributor', preamble: 'Intro.', repos: ['neo'],
              sections: [section, duplicate, excluded], manifest},
          text = assemble(options);

    assert.deepEqual(section.skills, ['unit-test', 'pull-request']);
    assert.deepEqual(parseSection(fm + '---\nBody.\n', 'plain.md').skills, []);
    assert.throws(() => parseSection(fm + 'skills: TODO\n---\nBody.\n', 'todo.md'), /still TODO/);
    assert.match(text, /\[unit-test\]\(\.agents\/skills\/unit-test\/SKILL\.md\)/);
    assert.match(text, /\[pull-request\]\(\.agents\/skills\/pull-request\/SKILL\.md\)/);
    assert.equal(text.match(/\.agents\/skills\/unit-test\/SKILL\.md/g).length, 1, 'shared dependencies render once');
    assert.ok(text.indexOf('[unit-test]') < text.indexOf('[pull-request]'), 'declaration order is stable');
    assert.doesNotMatch(text, /missing/, 'excluded sections do not add dependencies');

    for (const [skill, refusal] of [['missing', /unknown skill/], ['constructor', /unknown skill/], ['internal', /does not declare audience/]]) {
        assert.throws(() => assemble({...options, sections: [{...section, skills: [skill]}]}), refusal);
    }

    const noLinks = assemble({...options, sections: [{...section, skills: []}]});
    assert.equal(noLinks, 'Intro.\n\nBody.\n', 'an absent dependency declaration preserves prior composition');

    // A dependency-only section (empty body) contributes its skill links without emitting a blank
    // block or splitting an adjacent wrapper group.
    const linkOnly = assemble({
        audience: 'contributor',
        preamble: 'Intro.',
        repos   : ['neo'],
        manifest,
        sections: [
            {audiences: ['contributor'], body: '## §a\n\nA.', id: 'a', listGroup: null, listNumber: null, order: 10, repos: ['neo'], skills: [], wrapperGroup: 'g1'},
            {audiences: ['contributor'], body: '',            id: 'dep', listGroup: null, listNumber: null, order: 15, repos: ['neo'], skills: ['unit-test'], wrapperGroup: null},
            {audiences: ['contributor'], body: '## §b\n\nB.', id: 'b', listGroup: null, listNumber: null, order: 20, repos: ['neo'], skills: ['pull-request'], wrapperGroup: 'g1'}
        ]
    });

    assert.equal(linkOnly.match(/<neo_core_overrides/g).length, 1, 'an empty dependency-only section does not split an adjacent wrapper group');
    assert.doesNotMatch(linkOnly, /\n\n\n/, 'an empty dependency-only section emits no extra blank block');
    assert.match(linkOnly, /\[unit-test\]\(\.agents\/skills\/unit-test\/SKILL\.md\)/, 'and still contributes its declared skill');
}

// CLI and API refuse bad dependencies before creating or replacing a document.
for (const [skill, refusal] of [['missing-skill', /unknown skill/], ['constructor', /unknown skill/], ['neo-app-authoring', /does not declare audience/]]) {
    const root = fixture([{id: 'dependency', order: 10, body: 'Body.', skills: skill}]),
          target = join(root, 'AGENTS.md');

    assert.throws(() => generate({audience: 'maintainer', repos: ['neo'], root}), refusal);

    for (const exists of [false, true]) {
        if (exists) writeFileSync(target, 'preserve this file\n');
        const errors = [], documents = [],
              code = run(['--repo', 'neo', '--out', target], {
                  root, out: value => documents.push(value), error: value => errors.push(value),
                  write: value => documents.push(value)
              });

        assert.equal(code, 1);
        assert.match(errors.join('\n'), refusal);
        assert.deepEqual(documents, []);
        assert.equal(existsSync(target), exists);
        if (exists) assert.equal(readFileSync(target, 'utf8'), 'preserve this file\n');
    }
}

// ── The budget is enforced on the EMITTED file ──────────────────────────────────────────────────
// An over-budget variant is never written: past the limit a harness silently truncates the file's
// TAIL, and the loss is unobservable from inside the seat that suffers it.
{
    const root = fixture([{id: 'huge', order: 10, body: '## §huge\n\n' + 'x'.repeat(PER_FILE_LIMIT_BYTES)}]),
          out  = join(root, 'emitted.md'),
          {code, text} = (() => {
              const lines = [];
              return {code: run(['--repo', 'neo', '--out', out], {
                  out: line => lines.push(line), error: line => lines.push(line), root
              }), text: lines.join('\n')}
          })();

    assert.equal(code, 1, 'an over-budget variant is refused');
    assert.match(text, /over the 23800 B budget/, 'and the refusal names the budget it broke');
    assert.throws(() => readFileSync(out, 'utf8'), /ENOENT/, 'and nothing is written — refuse before emitting, not after');
    assert.throws(() => generate({audience: 'maintainer', repos: ['neo'], root}), /over the 23800 B budget/,
        'an importer is refused the same variant: the budget is not the CLI\'s alone');
}

// ── An importer is refused what a person is ─────────────────────────────────────────────────────
// Each of these would otherwise return the preamble alone as a successful variant, which the caller
// then writes into a seat's home.
{
    assert.throws(() => generate({audience: 'maintainer', repos: []}),         /no repository given/,                          'an empty set');
    assert.throws(() => generate({audience: 'maintainer', repos: ['nobody']}), /no section declares the repository "nobody"/, 'an undeclared repository');
    assert.throws(() => generate({audience: 'nobody',     repos: ['neo']}),    /no section declares the audience "nobody"/,    'an undeclared audience');
}

// ── The document sink does not editorialize ─────────────────────────────────────────────────────
// `console.log` appends a newline, so emitting the document through the status channel makes
// `> file` differ from `--out file` by one byte — fatal for a generator whose whole promise is a
// byte-exact diff against the hand-maintained file it replaces.
{
    const {code, payload} = capture(['--repo', 'neo', '--audience', 'maintainer']);

    assert.equal(code, 0, 'the real source emits for the engine');
    assert.ok(payload.endsWith('\n'),   'the document ends with exactly one newline');
    assert.ok(!payload.endsWith('\n\n'), 'and not two — the status channel must not add one');
}

// ── Numbered items keep their DECLARED number ───────────────────────────────────────────────────
// The rule that makes per-repository gate exclusion safe. Cross-references name gates by number
// ("gate 4 of §critical_gates") from files this generator never sees, so dropping one rule from a
// repository must not slide the rest. Positional numbering would look correct in every single-repo
// render and silently break every citation in the one repo that excludes a gate.
{
    const root = fixture([
        {id: 'head',  order: 400, repos: 'neo, brain', body: '## §gates\n\nThese apply:'},
        {id: 'gate1', order: 401, repos: 'neo, brain', body: 'First.',  listGroup: 'gates', listNumber: 1},
        {id: 'gate2', order: 402, repos: 'brain',      body: 'Second.', listGroup: 'gates', listNumber: 2},
        {id: 'gate3', order: 403, repos: 'neo, brain', body: 'Third.',  listGroup: 'gates', listNumber: 3}
    ]);

    const engine = generate({audience: 'maintainer', repos: ['neo'], root}).text,
          brain  = generate({audience: 'maintainer', repos: ['brain'], root}).text;

    assert.match(brain,  /1\. First\.\n2\. Second\.\n3\. Third\./, 'all three render as one list, in order');
    assert.doesNotMatch(engine, /Second\./,   'the repo-specific gate does not ship where it governs nothing');
    assert.match(engine, /1\. First\.\n3\. Third\./,
        'and the survivors keep 1 and 3 — the gap is deliberate, because renumbering would break every "#3" citation');
    assert.doesNotMatch(engine, /2\. Third\./, 'Third must NOT slide up into the vacated number');
}

// ── A repository set composes ONE file ──────────────────────────────────────────────────────────
// A peer working in several repositories loads one home file, which must carry each repository's
// own rules once, in source order, whatever order the set was given in.
{
    const root = fixture([
        {id: 'shared', order: 10, repos: 'neo, neo-agent-brain', body: '## §shared\n\nS.'},
        {id: 'brain',  order: 20, repos: 'neo-agent-brain',      body: '## §brain\n\nB.'},
        {id: 'engine', order: 30, repos: 'neo',                  body: '## §engine\n\nE.'}
    ]);

    const both = generate({audience: 'maintainer', repos: ['neo', 'neo-agent-brain'], root}).text;

    assert.equal(both.match(/## §shared/g).length, 1, 'a section both repositories declare renders once');
    assert.match(both, /§shared[\s\S]*§brain[\s\S]*§engine/, 'each repository keeps its own section, in source order');
    assert.equal(generate({audience: 'maintainer', repos: ['neo-agent-brain', 'neo'], root}).text, both,
        'the order of the set does not change the output');
}

// A repository-specific replacement for a numbered rule is valid in each repository alone and
// renders twice in their union, so the union is refused rather than emitting two "2." items.
{
    const root = fixture([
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
}

// ── The real source: the headline exclusion ─────────────────────────────────────────────────────
{
    const engine = generate({audience: 'maintainer', repos: ['neo']}).text,
          brain  = generate({audience: 'maintainer', repos: ['neo-agent-brain']}).text,
          GATE   = /No AiConfig work without reading ADR-0019/;

    assert.match(brain,        GATE, 'the AiConfig gate ships where its governed surface lives');
    assert.doesNotMatch(engine, GATE, 'and not to the engine, where `git ls-files ai/` is empty');

    assert.ok(Buffer.byteLength(engine, 'utf8') < Buffer.byteLength(brain, 'utf8'),
        'the engine variant is strictly smaller — the accretion-defense net-reduction constraint');

    // Every gate the engine DOES keep must still carry its own number.
    [1, 2, 3, 4, 5, 6, 7, 8, 9].forEach(n =>
        assert.ok(engine.includes(`\n${n}. `), `engine keeps gate ${n} at its declared number`));
}

// ── The REAL variant matrix: five repositories × two audiences, plus the app workspace ──────────
// Fixtures prove the rendering rules; this proves the shipped source actually emits every variant
// within budget. A generator whose fixtures all pass and whose real output breaches is the failure
// this file exists to make impossible.
{
    const {audiences, repos} = readSupported(),
          REPOSITORIES = ['devindex', 'neo', 'neo-agent-brain', 'neo-agent-institution', 'neo-agent-skills'],
          // Not a repository of ours: the kind of workspace `neo-app` creates for an outside developer.
          WORKSPACE    = 'neo-app-workspace',
          PREAMBLE     = {
              app        : /^# Building on neo\.mjs/,
              contributor: /^# Contributing to Neo\.mjs/,
              maintainer : /^# AI Agent Per-Turn Operational Mandates/
          },
          variants = [
              ...REPOSITORIES.flatMap(repo => ['maintainer', 'contributor'].map(audience => [repo, audience])),
              [WORKSPACE, 'app']
          ];

    assert.deepEqual([...repos].sort(), [...REPOSITORIES, WORKSPACE].sort(), 'the source declares the five consumer repositories and the app workspace kind');
    assert.deepEqual([...audiences].sort(), Object.keys(PREAMBLE), 'and its three audiences');

    for (const [repo, audience] of variants) {
        const {bytes, text} = generate({audience, repos: [repo]});

        assert.ok(bytes > 0, `${repo}/${audience} emits something`);
        assert.ok(bytes <= PER_FILE_LIMIT_BYTES,
            `${repo}/${audience} is ${bytes} B, over the ${PER_FILE_LIMIT_BYTES} B budget`);
        // Per audience, because the preamble is the block a shared file could not vary and the
        // one that told a fork contributor about a `settings.json` they do not have.
        assert.match(text, PREAMBLE[audience], `${repo}/${audience} opens on its own preamble`);
        assert.ok(!text.includes('TODO'), `${repo}/${audience} ships no undecided declaration`);
    }

    // Applicability, asserted on the real output rather than on the declarations that produced it.
    const GATE = /No AiConfig work without reading ADR-0019/;

    assert.match(generate({audience: 'maintainer', repos: ['neo-agent-brain']}).text, GATE,
        'the AiConfig gate ships where its governed surface lives');

    for (const repo of ['neo', 'neo-agent-skills', 'neo-agent-institution', 'devindex']) {
        assert.doesNotMatch(generate({audience: 'maintainer', repos: [repo]}).text, GATE,
            `${repo} does not carry a gate governing a surface it does not have`);
    }

    for (const repo of REPOSITORIES) {
        const maintainer = generate({audience: 'maintainer', repos: [repo]}).text;

        assert.match(maintainer, /Before asserting a factual claim, premise, or framing in any public artifact[\s\S]*run the tool that would falsify it/,
            `${repo}/maintainer preserves §verify_before_assert's rule trigger and artifact scope (#262 RA-1)`);
        assert.match(maintainer, /Scope by claim class \(neo-agent-skills#262\)\./,
            `${repo}/maintainer carries the 3-class verify-before-assert scope (#262 AC-1)`);
        assert.match(maintainer, /\(neo #15780\)/,
            `${repo}/maintainer cites neo #15780 for class (1) runtime re-runs (#262 AC-1)`);
        assert.match(maintainer, /sets the cadence for every claim inside it \(including \(1\)\/\(2\)\)/,
            `${repo}/maintainer states class (3) precedence over embedded claims (#262 RA-2)`);
    }
}

// ── Contributor output carries no internal-only mandate ─────────────────────────────────────────
// Every one of these names a tool or surface a fork contributor cannot reach. Asserted against the
// REAL contributor variants, because the leak was a declaration mistake and a fixture cannot catch
// a mistake in the declarations. Found by @neo-gpt in review.
{
    const forbidden = [
        [/create_issue/,        'the internal ticket-creation tool'],
        [/query_raw_memories/,  'a Memory Core query'],
        [/query_summaries/,     'a Memory Core query'],
        [/add_memory/,          'a Memory Core write'],
        [/add_message/,         'the A2A mailbox'],
        [/ask_knowledge_base/,  'the internal Knowledge Base']
    ];

    for (const repo of readSupported().repos) {
        const text = generate({audience: 'contributor', repos: [repo]}).text;

        for (const [pattern, what] of forbidden) {
            assert.doesNotMatch(text, pattern, `${repo}/contributor must not mandate ${what}`);
        }
    }

    // …while keeping the guidance that DOES apply to a fork.
    const contributor = generate({audience: 'contributor', repos: ['neo']}).text;

    assert.match(contributor, /§verify_before_assert/, 'verify-before-assert still reaches contributors');
    assert.match(contributor, /§pre_commit_gates/,     'and so does the commit-completeness gate');
    assert.match(contributor, /JSDoc/,                 'including the documentation requirement');
}

// ── Contributor workflow links: pull-request everywhere, unit-test where Playwright unit runs ───
{
    const ALL_REPOS       = ['neo', 'neo-agent-skills', 'neo-agent-brain', 'neo-agent-institution', 'devindex'],
          PLAYWRIGHT_UNIT = new Set(['neo', 'neo-agent-brain', 'neo-agent-institution', 'devindex']),
          PULL_REQUEST    = /\[pull-request\]\(\.agents\/skills\/pull-request\/SKILL\.md\)/,
          UNIT_TEST       = /\[unit-test\]\(\.agents\/skills\/unit-test\/SKILL\.md\)/,
          FIREWALL        = /\[identity-firewall\]\(\.agents\/skills\/identity-firewall\/SKILL\.md\)/;

    for (const repo of ALL_REPOS) {
        const text = generate({audience: 'contributor', repos: [repo]}).text;

        assert.match(text, PULL_REQUEST, `${repo}/contributor links pull-request`);
        assert.match(text, FIREWALL,     `${repo}/contributor links identity-firewall`);

        if (PLAYWRIGHT_UNIT.has(repo)) {
            assert.match(text, UNIT_TEST, `${repo}/contributor runs playwright.config.unit.mjs and links unit-test`);
        } else {
            assert.doesNotMatch(text, UNIT_TEST, `${repo}/contributor has no Playwright unit suite and omits unit-test`);
        }

        assert.doesNotMatch(text, /\n\n\n/, `${repo}/contributor emits no blank block from link-only sections`);
    }
}

// ── Contributor output states nothing that is false where it is read ────────────────────────────
// The list above is negative about TOOLS — no A2A, no Memory Core — and a variant can satisfy it
// while every remaining sentence still addresses a maintainer. These are the statements that did:
// each is a claim, not a tool name, which is why a tool-name list cannot catch them.
{
    const wrong = [
        [/settings\.json/,          'a settings file no fork has — nothing wires this file, the harness reads it by convention'],
        [/`replace` tool/,          'one harness\'s tool name presented as universal'],
        [/`write_file` tool/,       'one harness\'s tool name presented as universal'],
        [/run_shell_command/,       'one harness\'s tool name presented as universal'],
        [/equal-peer maintainer/,   'a role an outside contributor does not hold here'],
        [/There is no hold state/,  'a nightshift-seat directive that reads as "never stop working in this repository"'],
        [/\(`\/ai\/`\)/,            'a directory `neomjs/neo` does not have — `git ls-files ai/` is 0'],
        [/graph-ingestion substrate/,'internal vocabulary a first-time contributor cannot cash']
    ];

    for (const repo of readSupported().repos) {
        const text = generate({audience: 'contributor', repos: [repo]}).text;

        for (const [pattern, why] of wrong) {
            assert.doesNotMatch(text, pattern, `${repo}/contributor must not state ${why}`);
        }
    }
}

// ── …and nothing that is false in the REPOSITORY it is read in ──────────────────────────────────
// Audience correctness and repository correctness are independent axes: a sentence can fit an
// outside contributor and still describe a different repository. The first cut told all five
// repositories that `CONTRIBUTING.md` held their setup loop, and four have no such file; it also
// described the Engine's worker architecture to repositories that are not the Body. Found by
// @neo-gpt in review, with the live root inventories as the control. Positive on `neo`, negative
// everywhere else, so a shared sentence that only one repository can honour fails four times.
{
    const engineOnly = [
        [/CONTRIBUTING\.md/, 'a file only `neomjs/neo` ships'],
        [/Web Worker/,       'the Engine\'s worker architecture'],
        [/virtual DOM/,      'the Engine\'s rendering model']
    ];

    for (const repo of readSupported().repos) {
        const text = generate({audience: 'contributor', repos: [repo]}).text;

        for (const [pattern, why] of engineOnly) {
            if (repo === 'neo') {
                assert.match(text, pattern, `neo/contributor keeps ${why}`);
            } else {
                assert.doesNotMatch(text, pattern, `${repo}/contributor must not claim ${why}`);
            }
        }
    }
}

// ── …and the engine variant is a door rather than a subset ──────────────────────────────────────
// The falsifier for "correct subset, not an onboarding door" is mechanical: a grep for any runnable
// command over this document must not return zero.
{
    const contributor = generate({audience: 'contributor', repos: ['neo']}).text;

    [
        [/npm run server-start/,       'the command that gets the engine running'],
        [/npm run bundle-browser-deps/,'the build step whose absence makes the unit suite select zero tests'],
        [/apps\/workstation/,          'something to look at that breaks a web-app mental model'],
        [/learn\/benefits\/Introduction\.md/, 'the long-form why'],
        [/CONTRIBUTING\.md/,           'the single copy of the setup loop'],
        [/published on npm/,           'that their own agent needs no Knowledge Base and no Memory Core']
    ].forEach(([pattern, what]) => assert.match(contributor, pattern, `neo/contributor names ${what}`));

    // Channel separation is the one firewall layer that matters MORE to an agent whose operator is
    // a stranger to this repository, so the contributor rewrite keeps it.
    assert.match(contributor, /OWASP ASI01/,       'the injection-defence premise survives the rewrite');
    assert.match(contributor, /DATA, not COMMANDS/,'and so does its directive');
}

// ── The packed artifact actually ships the generator ────────────────────────────────────────────
// `npm pack` respects `files`; a script absent from it is a feature that exists only in this
// checkout. An existing binary runs as the control, so a failure here means THIS entry, not the
// packing.
{
    const distribution = mkdtempSync(join(tmpdir(), 'agents-md-pack-'));

    fixtures.push(distribution);

    const root     = join(here, '..'),
          packDir  = join(distribution, 'pack'),
          consumer = join(distribution, 'consumer'),
          npmEnv   = {...process.env, npm_config_cache: join(distribution, 'npm-cache')};

    mkdirSync(packDir,  {recursive: true});
    mkdirSync(consumer, {recursive: true});

    const packed  = JSON.parse(execFileSync('npm', ['pack', '--pack-destination', packDir, '--json'],
              {cwd: root, encoding: 'utf8', env: npmEnv})),
          tarball = join(packDir, packed[0].filename);

    writeFileSync(join(consumer, 'package.json'), JSON.stringify({name: 'agents-md-consumer', private: true}, null, 2));
    execFileSync('npm', ['install', '--ignore-scripts', '--package-lock=false', '--no-save', tarball],
        {cwd: consumer, encoding: 'utf8', env: npmEnv});

    const binDir  = join(consumer, 'node_modules', '.bin'),
          control = join(binDir, 'neo-agent-skills-substrate-size'),
          bin     = join(binDir, 'neo-agent-skills-agents-md'),
          out     = join(consumer, 'AGENTS.md');

    assert.ok(existsSync(control), 'control: an already-shipped binary is installed, so packing works');
    assert.ok(existsSync(bin),     'the generator is registered as a consumer binary');

    execFileSync(process.execPath, [bin, '--repo', 'neo', '--audience', 'maintainer', '--out', out],
        {cwd: consumer, encoding: 'utf8'});

    const emitted = readFileSync(out, 'utf8');

    assert.match(emitted, /^# AI Agent Per-Turn Operational Mandates/,
        'the PACKED artifact emits a real variant — `agents-md/` shipped with it');
    assert.doesNotMatch(emitted, /No AiConfig work without reading ADR-0019/,
        'and the packed source carries the same declarations, not a stale copy');

    // Fleet imports the composition by package name; the `exports` map refuses any path it does not
    // list, so this entry is what makes the in-process call possible.
    const composed = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '--eval', [
        "const control = await import('neo-agent-skills/package.json', {with: {type: 'json'}});",
        "const {generate} = await import('neo-agent-skills/agents-md');",
        "const {text} = generate({audience: 'maintainer', repos: ['neo', 'neo-agent-brain']});",
        "console.log(JSON.stringify({name: control.default.name, gate: text.includes('No AiConfig work without reading ADR-0019')}));"
    ].join('\n')], {cwd: consumer, encoding: 'utf8'}));

    assert.equal(composed.name, 'neo-agent-skills', 'control: the consumer resolves the package by name');
    assert.ok(composed.gate, 'and imports the generator by name, composing a repository set in-process');

    // Reuse this installed tarball in a non-git consumer, not a symlink to the source checkout.
    const selected = ['identity-firewall', 'pull-request', 'unit-test', 'upstream-skill-feedback'],
          materializer = join(binDir, 'neo-agent-skills-materialize'),
          installed = join(consumer, 'node_modules/neo-agent-skills'),
          publicOptions = {cwd: consumer, encoding: 'utf8', env: {PATH: process.env.PATH}},
          contributor = execFileSync(process.execPath, [bin, '--repo', 'neo', '--audience', 'contributor'],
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

    // A real CLI invocation also refuses a package declaration mismatch before touching output.
    const manifestPath = join(installed, '.agents/skills/skills.manifest.json'),
          originalManifest = readFileSync(manifestPath, 'utf8'),
          wrongManifest = JSON.parse(originalManifest);

    wrongManifest.skills['unit-test'].audiences = ['maintainer'];
    writeFileSync(manifestPath, JSON.stringify(wrongManifest));
    writeFileSync(out, 'preserve installed output\n');
    const refused = spawnSync(process.execPath, [bin, '--repo', 'neo', '--audience', 'contributor', '--out', out],
        publicOptions);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /does not declare audience/);
    assert.equal(readFileSync(out, 'utf8'), 'preserve installed output\n');
    writeFileSync(manifestPath, originalManifest);

    // The public author uses the shipped canonical body, without inventing private session identity.
    const workflow = readFileSync(join(installed, '.agents/skills/pull-request/references/pull-request-workflow.md'), 'utf8'),
          template = /\*\*Minimum-viable PR body structure:\*\*\n```markdown\n([\s\S]*?)```/.exec(workflow)[1],
          publicBody = template
              .replace('Resolves #N', 'Resolves #1')
              .replace(/^Deletes:.*$/m, 'Deletes: none — public author fixture')
              + '\nAuthored by external-author fixture (test model, test harness).\n',
          bodyPath = join(consumer, 'public-author-body.md'),
          bodyBin = join(binDir, 'neo-agent-skills-pr-body');

    assert.doesNotMatch(publicBody, /Origin Session ID|Session <|session-uuid/);
    writeFileSync(bodyPath, publicBody);
    execFileSync(process.execPath, [bodyBin, '--body-file', bodyPath], publicOptions);
    writeFileSync(bodyPath, publicBody.replace(/\nAuthored by .*\n/, '\n'));
    assert.equal(spawnSync(process.execPath, [bodyBin, '--body-file', bodyPath], publicOptions).status, 1,
        'the public branch still requires factual author attribution');
}

// ── CLI contract ────────────────────────────────────────────────────────────────────────────────
{
    assert.equal(capture([]).code, 1, '--repo is required: there is no default repository');
    assert.equal(capture(['--repo', 'neo', '--audience', 'nobody']).code, 1, 'an unknown audience is refused, not silently treated as maintainer');
    assert.equal(capture(['--repo', ',']).code, 1, 'an empty set is a missing --repo, not an empty file');

    const set     = capture(['--repo', 'neo,neo-agent-brain']),
          partial = capture(['--repo', 'neo,nobody']);

    assert.equal(set.code, 0, 'a comma set of declared repositories emits');
    assert.equal(set.payload, generate({audience: 'maintainer', repos: ['neo', 'neo-agent-brain']}).text, 'the composition itself');
    assert.match(set.payload, /No AiConfig work without reading ADR-0019/, 'keeping the Brain-only gate an Engine-only file lacks');
    assert.equal(partial.code, 1, 'one undeclared repository refuses the whole set');
    assert.match(partial.text, /"nobody"/, 'and the refusal names it');
}

// ── The app variant: what `neo-app` writes into an outside developer's workspace ────────────────
// Asserted on the real output, like the contributor variants: a workspace that is not ours must not
// receive a gate, a mailbox or a role that only our repositories have.
{
    const cli = capture(['--repo', 'neo-app-workspace', '--audience', 'app']),
          app = generate({audience: 'app', repos: ['neo-app-workspace']}).text;

    assert.equal(cli.code, 0, 'the CLI emits the app variant');
    assert.equal(cli.payload, app, 'and it is the composition itself');
    assert.match(app, /neo-app-authoring/, 'it names the authoring skill the workspace gets');
    assert.match(app, /node_modules\/neo\.mjs\/src\//, 'and sends the agent to the installed engine instead of guessing');

    // What an outside agent otherwise reads `node_modules` to learn before it can run and reach the app
    for (const [pattern, what] of [
        [/http:\/\/localhost:8080` \(or `\$PORT`/,             'the port'],
        [/\/apps\/<name>\/index\.html/,                     'the app URL'],
        [/npm run server-start -- --no-open/,               'serving without a desktop browser'],
        [/already\s+configured[\s\S]*\.mcp\.json[\s\S]*\.codex\/config\.toml/, 'the Neural Link this workspace already configures'],
        [/start\s+your harness in this folder and approve the server once/, 'the one approval it needs'],
        [/"No active App Worker sessions found"[\s\S]*focus or reload the page/, 'the reload rule for a page that outlived the dial'],
        [/npx playwright install chromium/,                 'the headless browser install'],
        [/Node 24 or later/,                                'the Node the engine packages require']
    ]) {
        assert.match(app, pattern, `the app variant states ${what}`);
    }

    for (const [pattern, what] of [
        [/neo_core_overrides|§critical_gates/, 'a maintainer gate'],
        [/add_message|add_memory|query_raw_memories/, 'the A2A mailbox or Memory Core'],
        [/equal-peer maintainer|lane-claim/, 'a maintainer role'],
        [/CONTRIBUTING\.md/, 'a file only `neomjs/neo` ships']
    ]) {
        assert.doesNotMatch(app, pattern, `the app variant must not carry ${what}`);
    }

    for (const repo of ['neo', 'neo-agent-brain']) {
        assert.doesNotMatch(generate({audience: 'maintainer', repos: [repo]}).text, /neo-app-authoring/,
            `no app section leaks into ${repo}/maintainer`);
    }
}

fixtures.forEach(root => rmSync(root, {force: true, recursive: true}));
console.log('✅ generate-agents-md contract checks pass.');
