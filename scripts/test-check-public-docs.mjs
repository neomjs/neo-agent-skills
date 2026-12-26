#!/usr/bin/env node
/**
 * @summary Contract checks for the public-docs lint over both mount shapes. Every rejection case of the spoke copies it
 * replaces fires on its true positive and stays quiet on the false positive that would make it noisy. A crafted guide
 * cannot stall the job, a forbidden term never reaches the log, and the bin ships.
 */

import assert                                                        from 'node:assert/strict';
import {execFileSync, spawnSync}                                     from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir}                                                      from 'node:os';
import {dirname, join}                                               from 'node:path';
import {describe, it}                                                from 'node:test';
import {fileURLToPath}                                               from 'node:url';
import {
    FORBIDDEN_TERMS_ENV, SCHEMA, checkHeader, forbiddenTermsFrom, lintPublicDocs, proseLines, readArgs, runLint
} from './check-public-docs.mjs';

const
    here  = dirname(fileURLToPath(import.meta.url)),
    GUARD = join(here, 'check-public-docs.mjs'),
    SPOKE = 'neomjs/example-spoke';

/**
 * One folder the hub creates: leaf ids are spoke-local, routes carry the mount id.
 * @member {Object} HUB_MOUNTED
 */
const HUB_MOUNTED = {
    manifest: {
        schema   : SCHEMA,
        spoke    : SPOKE,
        treeFile : 'learn/tree.json',
        treeMount: {parentId: 'Guides', id: 'guides/example', name: 'Example App'},
        entries  : [
            {file: 'learn/data/Intro.md',  route: '/learn/guides/example/data/Intro'},
            {file: 'learn/data/Engine.md', route: '/learn/guides/example/data/Engine'}
        ]
    },
    tree: [
        {name: 'The Data Factory', parentId: null, isLeaf: false, id: 'DataFactory'},
        {name: 'Introduction',     parentId: 'DataFactory',       id: 'data/Intro'},
        {name: 'Spider Engine',    parentId: 'DataFactory',       id: 'data/Engine'}
    ],
    files: {
        'learn/data/Intro.md' : '# Intro\n',
        'learn/data/Engine.md': '# Spider Engine\n\nSee [Intro](./Intro.md) and `apps/example/view/home/MainContainer.mjs`.\n'
    }
};

/**
 * Folders the spoke's own tree holds: leaf ids are site paths, internal records stay excluded, and source links resolve
 * to tracked files under `ai/`.
 * @member {Object} SELF_MOUNTED
 */
const SELF_MOUNTED = {
    manifest: {
        schema         : SCHEMA,
        spoke          : SPOKE,
        treeFile       : 'learn/tree.json',
        treeMounts     : [{parentId: 'AgentInterfaces', id: 'AgentOS', name: 'Agent OS'}],
        excludedDirs   : ['learn/agentos/decisions/'],
        sourceLinkRoots: ['ai/'],
        entries        : [
            {file: 'learn/agentos/A2A.md',        route: '/learn/agentos/A2A'},
            {file: 'learn/agentos/MemoryCore.md', route: '/learn/agentos/MemoryCore'}
        ]
    },
    tree: [
        {name: 'Brain Interface', parentId: null,              isLeaf: false, id: 'AgentInterfaces'},
        {name: 'Agent OS',        parentId: 'AgentInterfaces', isLeaf: false, id: 'AgentOS'},
        {name: 'A2A Messaging',   parentId: 'AgentOS',                        id: 'agentos/A2A'},
        {name: 'Memory Core',     parentId: 'AgentOS',                        id: 'agentos/MemoryCore'}
    ],
    files: {
        '.gitignore'                            : 'ai/server/config.mjs\n',
        'ai/services.mjs'                       : 'export default {};\n',
        'ai/server/config.mjs'                  : 'export default {};\n',
        'deploy/compose.yml'                    : 'services: {}\n',
        'learn/agentos/A2A.md'                  : '# A2A\n',
        'learn/agentos/Unlisted.md'             : '# Unlisted\n',
        'learn/agentos/decisions/0019-record.md': '# ADR\n',
        'learn/agentos/MemoryCore.md'           : '# Memory Core\n\nSee [A2A](./A2A.md) and [`ai/services.mjs`](../../ai/services.mjs) by `@neo-opus-grace`.\n'
    }
};

/**
 * @summary A disposable spoke checkout built from a shape, after `edit` changes a copy of it. The checkout is a git
 * repository with every file added, so source links have a tracked set to resolve against.
 * @param {import('node:test').TestContext} t
 * @param {Object} shape {@link HUB_MOUNTED} or {@link SELF_MOUNTED}
 * @param {Function} [edit] receives the copy
 * @returns {String} the root
 */
function spoke(t, shape, edit = () => {}) {
    const root  = mkdtempSync(join(tmpdir(), 'check-public-docs-')),
          spec  = structuredClone(shape),
          write = (file, content) => {
              mkdirSync(dirname(join(root, file)), {recursive: true});
              writeFileSync(join(root, file), content)
          };

    t.after(() => rmSync(root, {recursive: true, force: true}));
    edit(spec);

    write('docs/public-manifest.json', JSON.stringify(spec.manifest, null, 4));
    write('learn/tree.json', JSON.stringify({data: spec.tree}, null, 4));

    for (const [file, content] of Object.entries(spec.files)) write(file, content);

    execFileSync('git', ['init', '-q'], {cwd: root});
    execFileSync('git', ['add', '-A'], {cwd: root});

    return root
}

/**
 * @param {import('node:test').TestContext} t
 * @param {Object} shape
 * @param {Function} [edit]
 * @param {Object} [options] passed to {@link lintPublicDocs}
 * @returns {String} every finding, one per line
 */
const findings = (t, shape, edit, options = {}) => lintPublicDocs({root: spoke(t, shape, edit), spoke: SPOKE, ...options}).errors.join('\n');

/**
 * @param {String} file
 * @param {String} body
 * @returns {Function} an edit replacing one guide's text
 */
const guide = (file, body) => spec => { spec.files[file] = body };

const engine = body => guide('learn/data/Engine.md', body),
      memory = body => guide('learn/agentos/MemoryCore.md', body);

describe('clean mount shapes', () => {
    it('passes hub-mounted spoke with mount-prefixed routes', t => {
        const hub = lintPublicDocs({root: spoke(t, HUB_MOUNTED), spoke: SPOKE});

        assert.deepEqual(hub, {errors: [], entryCount: 2, routes: ['/learn/guides/example/data/Intro', '/learn/guides/example/data/Engine']},
            'treeMount routes carry the mount id');
    });

    it('passes self-mounted spoke with leaf-id routes', t => {
        const own = lintPublicDocs({root: spoke(t, SELF_MOUNTED), spoke: SPOKE});

        assert.deepEqual(own, {errors: [], entryCount: 2, routes: ['/learn/agentos/A2A', '/learn/agentos/MemoryCore']},
            'treeMounts routes are the leaf ids');
    });
});

describe('manifest header and structural loading', () => {
    const header = edit => checkHeader((spec => (edit(spec), spec.manifest))(structuredClone(HUB_MOUNTED)), SPOKE).join('\n');

    it('accepts a valid manifest header', () => {
        assert.equal(header(() => {}), '');
    });

    for (const [label, edit, expected, message] of [
        ['wrong schema',                   spec => { spec.manifest.schema = 'public-manifest.v2' },                              /schema must be "public-manifest\.v1"/],
        ['mismatched spoke',               spec => { spec.manifest.spoke = 'neomjs/other' },                                     /spoke must be "neomjs\/example-spoke"/, 'a manifest copied from another spoke'],
        ['non-normalized treeFile',        spec => { spec.manifest.treeFile = '../tree.json' },                                  /treeFile must be a normalized relative path/],
        ['missing treeMount/treeMounts',   spec => { delete spec.manifest.treeMount },                                           /exactly one of treeMount and treeMounts/],
        ['both treeMount and treeMounts',  spec => { spec.manifest.treeMounts = SELF_MOUNTED.manifest.treeMounts },              /exactly one of treeMount and treeMounts/],
        ['trailing slash in treeMount.id', spec => { spec.manifest.treeMount.id = 'guides/example/' },                           /treeMount must declare a normalized string id/],
        ['parent traversal in treeMount.id', spec => { spec.manifest.treeMount.id = '../example' },                              /treeMount must declare a normalized string id/],
        ['empty treeMounts array',         spec => { delete spec.manifest.treeMount; spec.manifest.treeMounts = [] },            /treeMounts must be a non-empty array/],
        ['empty entries array',            spec => { spec.manifest.entries = [] },                                               /entries must be a non-empty array/],
        ['excludedDirs outside learn/',    spec => { spec.manifest.excludedDirs = ['ai/'] },                                     /excludedDirs must be an array of normalized directories inside learn\//],
        ['sourceLinkRoots inside learn/',  spec => { spec.manifest.sourceLinkRoots = ['learn/agentos'] },                        /sourceLinkRoots must be an array of normalized directories outside learn\//, 'a source root inside learn/ would let a link skip the admitted set']
    ]) {
        it(`rejects header with ${label}`, () => {
            assert.match(header(edit), expected, message);
        });
    }

    it('fails closed when docs/public-manifest.json is missing', t => {
        const empty = mkdtempSync(join(tmpdir(), 'check-public-docs-'));

        t.after(() => rmSync(empty, {recursive: true, force: true}));
        assert.deepEqual(lintPublicDocs({root: empty, spoke: SPOKE}).errors, ['missing manifest docs/public-manifest.json'], 'no manifest fails closed');
    });

    it('fails on invalid JSON in docs/public-manifest.json', t => {
        assert.match(findings(t, HUB_MOUNTED, spec => { spec.files['docs/public-manifest.json'] = '{' }), /docs\/public-manifest\.json is not valid JSON/);
    });

    it('fails when learn/tree.json lacks a top-level data array', t => {
        assert.match(findings(t, HUB_MOUNTED, spec => { spec.files['learn/tree.json'] = '{"nodes": []}' }), /learn\/tree\.json needs a top-level "data" array/);
    });
});

describe('tree and manifest parity', () => {
    it('flags a tree leaf missing from docs/public-manifest.json', t => {
        assert.match(findings(t, HUB_MOUNTED, spec => {
            spec.tree.push({name: 'Extra', parentId: 'DataFactory', id: 'data/Extra'});
            spec.files['learn/data/Extra.md'] = '# Extra\n'
        }), /leaf "learn\/data\/Extra\.md" is missing from docs\/public-manifest\.json/);
    });

    it('flags a manifest entry that is not a leaf in learn/tree.json', t => {
        assert.match(findings(t, HUB_MOUNTED, spec => {
            spec.manifest.entries.push({file: 'learn/data/Unlisted.md', route: '/learn/guides/example/data/Unlisted'});
            spec.files['learn/data/Unlisted.md'] = '# Unlisted\n'
        }), /"learn\/data\/Unlisted\.md" is not a leaf in learn\/tree\.json/);
    });

    it('flags a tree node referencing a missing parentId', t => {
        assert.match(findings(t, SELF_MOUNTED, spec => { spec.tree[3].parentId = 'Missing' }), /node "agentos\/MemoryCore" names parentId "Missing", which is no folder/);
    });

    it('flags a tree node referencing a leaf as parentId', t => {
        assert.match(findings(t, SELF_MOUNTED, spec => { spec.tree[3].parentId = 'agentos/A2A' }), /names parentId "agentos\/A2A", which is no folder/,
            'a leaf cannot parent');
    });

    it('flags duplicate tree node ids', t => {
        assert.match(findings(t, SELF_MOUNTED, spec => { spec.tree.push({...spec.tree[2]}) }), /duplicate node id "agentos\/A2A"/);
    });

    it('flags a tree node missing a string name', t => {
        assert.match(findings(t, SELF_MOUNTED, spec => { spec.tree.push({parentId: null, id: 'Nameless'}) }), /data\[4\] needs a string id and name/);
    });

    it('flags a treeMounts entry whose parentId matches no folder node', t => {
        assert.match(findings(t, SELF_MOUNTED, spec => { spec.manifest.treeMounts[0].parentId = 'Benefits' }), /treeMounts entry "AgentOS" matches no folder node/);
    });

    it('flags a treeMounts entry pointing to a leaf instead of a folder', t => {
        assert.match(findings(t, SELF_MOUNTED, spec => { spec.manifest.treeMounts[0].id = 'agentos/A2A' }), /treeMounts entry "agentos\/A2A" matches no folder node/,
            'a mount is a folder, never a leaf');
    });
});

describe('entries and routes', () => {
    const route = (t, shape, value) => findings(t, shape, spec => { spec.manifest.entries[1].route = value });

    it('derives the expected route prefix from treeMount.id', t => {
        assert.match(findings(t, HUB_MOUNTED, spec => { spec.manifest.treeMount.id = 'guides/other' }), /invalid route "\/learn\/guides\/example\/data\/Intro" \(must start with "\/learn\/guides\/other\/"/,
            'the prefix derives from treeMount.id');
    });

    it('rejects a hub-mounted route missing the mount id', t => {
        assert.match(route(t, HUB_MOUNTED, '/learn/example/data/Engine'), /invalid route/);
    });

    it('rejects a hub-mounted route that disagrees with the tree route', t => {
        assert.match(route(t, HUB_MOUNTED, '/learn/guides/example/WrongSlug'), /route "\/learn\/guides\/example\/WrongSlug" does not match the tree's route "\/learn\/guides\/example\/data\/Engine"/);
    });

    it('rejects a self-mounted route that disagrees with the tree route', t => {
        assert.match(route(t, SELF_MOUNTED, '/learn/wrong/MemoryCore'), /does not match the tree's route "\/learn\/agentos\/MemoryCore"/);
    });

    for (const bad of ['/learn/agentos/MemoryCore/', '/learn/agentos/MemoryCore.md', '/learn/agentos/../MemoryCore']) {
        it(`rejects malformed route "${bad}"`, t => {
            assert.match(route(t, SELF_MOUNTED, bad), /invalid route/, bad);
        });
    }

    it('rejects duplicate routes', t => {
        assert.match(route(t, SELF_MOUNTED, '/learn/agentos/A2A'), /duplicate route "\/learn\/agentos\/A2A"/);
    });

    it('rejects duplicate files', t => {
        assert.match(findings(t, SELF_MOUNTED, spec => { spec.manifest.entries[1].file = 'learn/agentos/A2A.md' }), /duplicate file "learn\/agentos\/A2A\.md"/);
    });

    it('rejects non-normalized entry file paths', t => {
        assert.match(findings(t, SELF_MOUNTED, spec => { spec.manifest.entries[1].file = 'learn/agentos/../MemoryCore.md' }), /must be a normalized "learn\/<path>\.md"/);
    });

    it('rejects entry file paths outside learn/', t => {
        assert.match(findings(t, SELF_MOUNTED, spec => { spec.manifest.entries[1].file = 'docs/MemoryCore.md' }), /must be a normalized "learn\/<path>\.md"/);
    });

    it('rejects an entry missing a string route', t => {
        assert.match(findings(t, SELF_MOUNTED, spec => { delete spec.manifest.entries[1].route }), /entries\[1\]: needs a string "file" and "route"/);
    });

    it('rejects a manifest entry whose Markdown file is missing on disk', t => {
        assert.match(findings(t, SELF_MOUNTED, spec => { delete spec.files['learn/agentos/MemoryCore.md'] }), /missing Markdown file "learn\/agentos\/MemoryCore\.md"/);
    });

    it('refuses publishing a file under excludedDirs', t => {
        assert.match(findings(t, SELF_MOUNTED, spec => {
            spec.tree.push({name: 'ADR 0019', parentId: 'AgentOS', id: 'agentos/decisions/0019-record'});
            spec.manifest.entries.push({file: 'learn/agentos/decisions/0019-record.md', route: '/learn/agentos/decisions/0019-record'})
        }), /"learn\/agentos\/decisions\/0019-record\.md" is an excluded internal record and cannot be published/);
    });

    it('permits publishing when excludedDirs is absent', t => {
        assert.equal(findings(t, SELF_MOUNTED, spec => {
            delete spec.manifest.excludedDirs;
            spec.tree.push({name: 'ADR 0019', parentId: 'AgentOS', id: 'agentos/decisions/0019-record'});
            spec.manifest.entries.push({file: 'learn/agentos/decisions/0019-record.md', route: '/learn/agentos/decisions/0019-record'})
        }), '', 'without excludedDirs nothing beyond default-deny is refused');
    });
});

describe('host paths, private repositories, and forbidden terms', () => {
    it('allows path placeholders, repo-relative home segments, and public @neo-* handles', t => {
        assert.equal(findings(t, HUB_MOUNTED, engine([
            '# Spider Engine', '',
            'Clone into `/Users/<you>/workspace/example` or `/home/{user}/example`, then open `apps/example/view/home/Main.mjs`.',
            'Reviewed by `@neo-gemini-julia` and `@neo-opus-grace`. See [Intro](./Intro.md).'
        ].join('\n'))), '', 'placeholders, repo-relative home/ segments and public @neo-* handles pass');
    });

    for (const [label, body, expected, message] of [
        ['macOS /Users path',          '# Leak\n\nLoaded from `/Users/alice/.neo-ai/example/learn/Intro.md`.\n',      /learn\/data\/Engine\.md:3: forbidden host filesystem path "\/Users\/alice\/\.neo-ai\//],
        ['fenced Linux /home path',    '# Leak\n\n```bash\ncd /home/alice/example\n```\n',                             /forbidden host filesystem path "\/home\/alice\/example"/, 'fenced code is still published'],
        ['file:///Users URI',          '# Leak\n\nScreenshot at `file:///Users/alice/x/shot.png`.\n',                  /forbidden host filesystem path "\/Users\/alice\/x\/shot\.png"/],
        ['Windows C:\\Users path',     '# Leak\n\nLoaded from `C:\\Users\\alice\\example\\Intro.md`.\n',               /forbidden Windows host filesystem path/],
        ['file:///C:/Users URI',       '# Leak\n\nScreenshot at `file:///C:/Users/alice/x/shot.png`.\n',               /forbidden Windows host filesystem path/]
    ]) {
        it(`rejects ${label}`, t => {
            assert.match(findings(t, HUB_MOUNTED, engine(body)), expected, message);
        });
    }

    for (const repo of ['neomjs/business', 'neomjs/neo-stage', 'neomjs/neo-pro']) {
        it(`rejects private repository reference ${repo}`, t => {
            assert.match(findings(t, HUB_MOUNTED, engine(`# Leak\n\nSee ${repo} for internal notes.\n`)), /forbidden private-repository reference/, repo);
        });
    }

    it('allows public repository references', t => {
        assert.equal(findings(t, HUB_MOUNTED, engine('# Fine\n\nSee neomjs/neo and neomjs/neo-agent-brain.\n')), '', 'public repositories pass');
    });

    it('matches forbidden terms case-insensitively at word boundaries without echoing the term', t => {
        const term = findings(t, HUB_MOUNTED, engine('# Leak\n\nBuilt for SyntheticClient, then synthetic-client and SYNTHETICCLIENT again.\n'),
            {forbiddenTerms: ['other', 'SyntheticClient']});

        assert.equal(term, [
            `learn/data/Engine.md:3: forbidden term 2 of ${FORBIDDEN_TERMS_ENV}`,
            `learn/data/Engine.md:3: forbidden term 2 of ${FORBIDDEN_TERMS_ENV}`
        ].join('\n'), 'case-insensitive, at word boundaries, one finding per hit');
        assert.doesNotMatch(term, /syntheticclient/i, 'the finding names the term by position, never by its text');
    });

    it('parses forbiddenTermsFrom environment variables and defaults unset to empty', () => {
        assert.deepEqual(forbiddenTermsFrom({[FORBIDDEN_TERMS_ENV]: ' Alpha Corp, ,Beta ,'}), ['Alpha Corp', 'Beta']);
        assert.deepEqual(forbiddenTermsFrom({}), [], 'unset is none, and the run says so');
    });
});

describe('relative links', () => {
    it('strips fenced code blocks in proseLines while preserving line numbers', () => {
        assert.deepEqual(proseLines('a\n```js\nb\n```\nc\n~~~~\n```\nd\n~~~~\ne'), ['a', '', '', '', 'c', '', '', '', '', 'e'],
            'a fence closes on its own character, at least as long, and keeps every line');
    });

    it('ignores broken link syntax inside fenced and inline code', t => {
        assert.equal(findings(t, HUB_MOUNTED, engine('# Engine\n\n```markdown\n[Example](./DoesNotExist.md)\n```\nInline `[Code](./DoesNotExist.md)` stays inert.\n')), '',
            'fenced and inline code are not links');
    });

    it('accepts relative targets with or without .md and non-relative URLs, anchors, and site paths', t => {
        assert.equal(findings(t, HUB_MOUNTED, engine('# Engine\n\n[Intro](./Intro) [same](Intro.md#top) [web](https://neomjs.com/x.md) [mail](mailto:a@b.c) [anchor](#top) [site](/learn/x)\n')), '',
            'a target resolves with or without .md; URLs, anchors and site paths are not relative');
    });

    it('flags broken relative Markdown links', t => {
        assert.match(findings(t, HUB_MOUNTED, engine('# Engine\n\nSee [Missing](./DoesNotExist.md#top) for details.\n')),
            /learn\/data\/Engine\.md:3: broken relative Markdown link "\.\/DoesNotExist\.md" \(must resolve to a manifest-admitted guide\)/);
    });

    it('rejects a relative link to an unadmitted on-disk guide', t => {
        assert.match(findings(t, HUB_MOUNTED, spec => {
            spec.files['learn/data/Internal.md'] = '# Internal\n';
            spec.files['learn/data/Engine.md']   = '# Engine\n\nSee [Internal](./Internal.md) notes.\n'
        }), /broken relative Markdown link "\.\/Internal\.md"/, 'on disk is not admitted');
    });

    it('rejects links outside learn/ when no sourceLinkRoots are configured', t => {
        assert.match(findings(t, HUB_MOUNTED, engine('# Engine\n\nSee [Sketch](../../apps/example/sketch.html).\n')),
            /broken relative Markdown link "\.\.\/\.\.\/apps\/example\/sketch\.html"/, 'no source roots, no link out of learn/');
    });

    it('reports the target line for a broken Markdown link split across lines', t => {
        assert.match(findings(t, HUB_MOUNTED, engine('# Engine\n\nA link [split\nacross](./Gone.md) lines.\n')),
            /Engine\.md:4: broken relative Markdown link "\.\/Gone\.md"/);
    });

    it('rejects links to excluded internal records and unlisted guides', t => {
        assert.match(findings(t, SELF_MOUNTED, memory('# Memory Core\n\nSee [ADR](decisions/0019-record.md) and [Unlisted](./Unlisted.md).\n')),
            /broken relative Markdown link "decisions\/0019-record\.md"[^\n]*\n[^\n]*broken relative Markdown link "\.\/Unlisted\.md"/, 'an excluded record is never a target');
    });

    it('accepts links to tracked directories and files under sourceLinkRoots', t => {
        assert.equal(findings(t, SELF_MOUNTED, memory('# Memory Core\n\nSee [the services](../../ai/) and [one](../../ai/services.mjs#L1).\n')), '',
            'a tracked directory or file under a source root');
    });

    it('rejects links to gitignored files under sourceLinkRoots even when present on disk', t => {
        assert.match(findings(t, SELF_MOUNTED, memory('# Memory Core\n\nSee [config](../../ai/server/config.mjs).\n')),
            /broken relative Markdown link "\.\.\/\.\.\/ai\/server\/config\.mjs" \(must resolve to a manifest-admitted guide or a tracked path under ai\/\)/,
            'an ignored overlay exists on disk and is still refused');
    });

    it('rejects tracked files outside sourceLinkRoots and missing files inside them', t => {
        assert.match(findings(t, SELF_MOUNTED, memory('# Memory Core\n\nSee [compose](../../deploy/compose.yml) and [gone](../../ai/gone.mjs).\n')),
            /"\.\.\/\.\.\/deploy\/compose\.yml"[^\n]*\n[^\n]*"\.\.\/\.\.\/ai\/gone\.mjs"/, 'a tracked file outside every root, and a missing one inside');
    });

    it('rejects relative links resolving outside the repository', t => {
        assert.match(findings(t, SELF_MOUNTED, memory('# Memory Core\n\nSee [the outside](../../../elsewhere/ai/x.mjs).\n')), /broken relative Markdown link/,
            'a target outside the repository');
    });
});

describe('CLI contract', () => {
    const run = (args, options = {}) => spawnSync(process.execPath, [GUARD, ...args], {encoding: 'utf8', ...options}),
          env = {...process.env, [FORBIDDEN_TERMS_ENV]: 'SyntheticClient'};

    it('prints usage and exits 0 on --help', () => {
        const help = run(['--help']);

        assert.equal(help.status, 0, '--help exits 0');
        assert.match(help.stdout, /Usage: neo-agent-skills-public-docs --spoke <owner\/name>/);
    });

    it('parses valid CLI options and refuses invalid ones in readArgs()', () => {
        assert.deepEqual(readArgs(['--spoke', SPOKE, '--root', 'r', '--manifest', 'm.json']), {spoke: SPOKE, root: 'r', manifest: 'm.json'});
        assert.throws(() => readArgs([]), /--spoke <owner\/name> is required/);
        assert.throws(() => readArgs(['--spoke', SPOKE, '--bogus']), /Unknown option '--bogus'/);
        assert.throws(() => readArgs(['--spoke', SPOKE, 'extra']), /positional/i);
    });

    it('exits 2 when required arguments are missing', () => {
        const usage = run([]);

        assert.equal(usage.status, 2, 'a refused argument exits 2, not 1');
        assert.match(usage.stderr, /--spoke <owner\/name> is required/);
    });

    it('defaults --root to cwd and exits 0 on a clean spoke', t => {
        const clean = run(['--spoke', SPOKE], {cwd: spoke(t, HUB_MOUNTED), env});

        assert.equal(clean.status, 0, 'the working directory is the default root');
        assert.match(clean.stdout, /\[public-docs\] neomjs\/example-spoke: 2 guide\(s\), 1 forbidden term\(s\) checked: OK/);
    });

    it('exits 1 on a leaked forbidden term without echoing the term in stdout or stderr', t => {
        const leaked = run(['--spoke', SPOKE, '--root', spoke(t, HUB_MOUNTED, engine('# Leak\n\nBuilt for SyntheticClient.\n'))], {env});

        assert.equal(leaked.status, 1);
        assert.match(leaked.stderr, /✗ learn\/data\/Engine\.md:3: forbidden term 1 of NEO_PUBLIC_DOCS_FORBIDDEN_TERMS/);
        assert.match(leaked.stderr, /2 guide\(s\), 1 forbidden term\(s\) checked: FAILED, 1 finding\(s\)/);
        assert.doesNotMatch(leaked.stdout + leaked.stderr, /SyntheticClient/, 'the log never carries the term');
    });

    it('reports zero forbidden terms checked when the env var is empty', t => {
        const unset = run(['--spoke', SPOKE, '--root', spoke(t, HUB_MOUNTED)], {env: {...process.env, [FORBIDDEN_TERMS_ENV]: ''}});

        assert.match(unset.stdout, /0 forbidden term\(s\) checked: OK/, 'a run that checked no term says so');
    });

    it('supports a custom manifestFile path', t => {
        const renamed = spoke(t, HUB_MOUNTED, spec => { spec.files['docs/spoke.json'] = JSON.stringify(spec.manifest) });

        assert.equal(lintPublicDocs({root: renamed, spoke: SPOKE, manifestFile: 'docs/spoke.json'}).errors.length, 0, '--manifest names another file');
    });

    it('exits 2 when sourceLinkRoots cannot be checked outside a git repository', t => {
        const notGit = spoke(t, SELF_MOUNTED);

        rmSync(join(notGit, '.git'), {recursive: true, force: true});

        const unknown = run(['--spoke', SPOKE, '--root', notGit]);

        assert.equal(unknown.status, 2, 'a source link outside a git checkout cannot be judged, and says so');
        assert.match(unknown.stderr, /\[public-docs\] Command failed: git ls-files/);
    });

    it('returns exitCode 0 on clean spoke and 1 on failing spoke from runLint()', t => {
        const quiet = fn => {
            const {log, error} = console;

            console.log = console.error = () => {};

            try {
                return fn()
            } finally {
                Object.assign(console, {log, error})
            }
        };

        assert.equal(quiet(() => runLint({spoke: SPOKE, root: spoke(t, HUB_MOUNTED), forbiddenTerms: []})).exitCode, 0);
        assert.equal(quiet(() => runLint({spoke: 'neomjs/other', root: spoke(t, HUB_MOUNTED), forbiddenTerms: []})).exitCode, 1);
    });
});

// Guides are pull-request input. Every scan reads each line once so crafted inputs finish well under a second.
describe('linear-time scan resilience', () => {
    for (const [label, body] of [
        ['repeated link openers',       '](./'.repeat(50000)],
        ['repeated nested brackets',    '['.repeat(100000) + ']('],
        ['many broken links',           '[x](./a.md)\n'.repeat(30000)],
        ['many host paths on one line', ' /Users/alice/x'.repeat(30000)],
        ['an unterminated fence',       '```\n' + '[x](./a.md)\n'.repeat(30000)]
    ]) {
        it(`scans ${label} in under a second`, t => {
            const root  = spoke(t, HUB_MOUNTED, engine(body)),
                  start = performance.now();

            lintPublicDocs({root, spoke: SPOKE, forbiddenTerms: ['SyntheticClient']});
            assert.ok(performance.now() - start < 1000, `${label} takes under a second`);
        });
    }
});

describe('package shipping contract', () => {
    it('publishes bin and script file without hard-coding spoke names', () => {
        const pkg = JSON.parse(readFileSync(join(here, '../package.json'), 'utf8'));

        assert.equal(pkg.bin['neo-agent-skills-public-docs'], './scripts/check-public-docs.mjs');
        assert.ok(pkg.files.includes('scripts/check-public-docs.mjs'), 'the lint must be in the published file list');
        assert.doesNotMatch(readFileSync(GUARD, 'utf8'), /neomjs\/(?:devindex|neo-agent-brain|neo-agent-institution)/, 'no spoke name lives in the script');
    });
});
