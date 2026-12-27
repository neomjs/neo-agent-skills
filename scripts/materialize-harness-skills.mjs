#!/usr/bin/env node
/**
 * @summary Consumer-side postinstall: materialize harness skill links pointing into `node_modules`.
 *
 * The transport is an **npm dependency**. Skills are authored on `neo-agent-skills/dev`, every skill
 * change bumps this package's version, and a consumer bumps the dependency in its own
 * `package.json` + lockfile. This script then projects the installed package into whatever layout a
 * harness discovers — as **untracked, git-ignored symlinks whose targets live under
 * `node_modules`**. It copies **zero skill bytes into consumer git**, which is the property that
 * makes the store a single source rather than a publisher of duplicates.
 *
 * An earlier design committed the bytes into every consumer. The operator rejected it twice
 * (`SSOT violation`), and the objection is structural: a canonical store whose contents are
 * duplicated N times is not canonical, and the drift machinery needed to police those duplicates is
 * evidence of the mistake rather than mitigation of it.
 *
 * **`--check` exists because `--ignore-scripts` is our own practice.** Three `neomjs/neo` workflows
 * already run `npm ci --ignore-scripts`, which skips `postinstall` *and* `prepare`. Under this
 * transport that yields a consumer with the dependency resolved and **no links materialized** — the
 * invisible-absence failure, reintroduced by the transport's own install step. `--check` is the arm
 * that makes it loud: CI asserts materialization succeeded rather than assuming the hook ran.
 *
 * **Measured npm gotcha — `npm install <pkg>` does NOT run the consumer's `postinstall`; a bare
 * `npm install` does.** Verified on a clean fixture: installing the tarball by name added the
 * package and materialized nothing, while a subsequent bare `npm install` produced all 37 links.
 * That matters because the version-bump workflow is exactly `npm install neo-agent-skills@x` — the
 * links stay stale through the command that bumps them. `--check` is what turns that from silent
 * into loud, which is why it is a CI arm and not a convenience.
 *
 * **`--audience <name>` projects one declared audience instead of the maintainer corpus.** A
 * workspace that `neo-app` creates for an outside developer gets the `app` skills and nothing else.
 * In that mode BOTH surfaces become per-skill links: a directory link exposes the whole tree, so it
 * cannot leave the maintainer skills out. The audience is passed by the consumer (its `prepare`), never
 * inferred from it. A row that declares no `audiences` serves maintainers, which is what every row
 * written before the field existed is — so the projection without the flag is the one it always was.
 *
 * **Only this tool's own links are ever removed.** A consumer's own entries in either folder stay, and
 * one that holds a projected skill's name is refused before the first write.
 *
 * @example
 * neo-agent-skills-materialize                         # postinstall: create/refresh the links
 * neo-agent-skills-materialize --check                 # CI: assert they exist, resolve, and nothing shadows them
 * neo-agent-skills-materialize --audience app          # an app workspace: only the skills declaring `app`
 * neo-agent-skills-materialize --audience app --check  # assert that projection
 */

import {existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, lstatSync, realpathSync, rmdirSync, symlinkSync, unlinkSync} from 'node:fs';
import {execFileSync}                                                                                                                 from 'node:child_process';
import {dirname, join, relative, resolve, sep}                                                                                        from 'node:path';
import {fileURLToPath}                                                                                                                from 'node:url';

const
    here        = dirname(fileURLToPath(import.meta.url)),
    packageRoot = resolve(here, '..'),
    SKILLS_REL  = '.agents/skills',
    // Two surfaces, deliberately different shapes.
    //
    // `.agents/skills` is ONE directory symlink: the harness-neutral discovery surface. A Codex,
    // Antigravity or any other fork looks here, and it must see the whole tree — projection is not
    // its concern. Entries of the consumer's own in it stay, with the tree linked skill by skill.
    //
    // `.claude/skills` is PER-SKILL links, because the manifest may opt a skill out of the Claude
    // façade and you cannot opt a skill out of a directory symlink. That asymmetry is the contract,
    // not an inconsistency.
    AGENTS      = '.agents/skills',
    FACADE      = '.claude/skills',
    // The tail of any install's skill tree. pnpm keeps one directory per version.
    INSTALLED   = join('/node_modules/neo-agent-skills', SKILLS_REL, '/');

/** @summary Parse `--flag [value]` pairs. */
function parseArgs(argv) {
    const out = {};

    for (let i = 0; i < argv.length; i++) {
        if (argv[i].startsWith('--')) {
            const key = argv[i].slice(2);

            out[key] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true
        }
    }

    return out
}

/**
 * @summary The consumer root — the project installing this package.
 *
 * `INIT_CWD` is what npm sets to the directory the install was invoked from, which is the consumer
 * root during `postinstall`. Falling back to walking out of `node_modules` keeps a direct invocation
 * working. Guessing `process.cwd()` alone would silently target the wrong tree when npm runs
 * lifecycle scripts from elsewhere.
 *
 * @returns {String}
 */
function consumerRoot() {
    if (process.env.INIT_CWD) return resolve(process.env.INIT_CWD);

    const marker = `${resolve('node_modules')}`;

    return packageRoot.includes(`${'node_modules'}`)
        ? resolve(packageRoot.slice(0, packageRoot.indexOf('node_modules')))
        : resolve(marker, '..')
}

/**
 * @summary The audiences a skill row serves; a row that declares none serves maintainers.
 * @param {Object} row
 * @returns {String[]}
 */
function audiencesOf(row) {
    return row.audiences ?? ['maintainer']
}

/**
 * @summary Skills that serve one audience — the `.agents/skills` set under `--audience`.
 * @param {Object} manifest
 * @param {String} audience
 * @returns {String[]}
 */
function members(manifest, audience) {
    return Object.entries(manifest?.skills || {})
        .filter(([, row]) => audiencesOf(row).includes(audience))
        .map(([name]) => name)
        .sort()
}

/**
 * @summary Skills the manifest projects into the Claude façade for one audience.
 * @param {Object} manifest
 * @param {String} audience
 * @returns {String[]}
 */
function projected(manifest, audience) {
    const fallback = manifest?.defaults?.claudeSymlinkRequired === true;

    return members(manifest, audience)
        .filter(name => {
            const row = manifest.skills[name];

            return Object.hasOwn(row, 'claudeSymlinkRequired') ? row.claudeSymlinkRequired : fallback
        })
}

/**
 * @summary Is a path tracked by the consumer's git? Tracked links are shadow bytes, not projection.
 * @param {String} root
 * @param {String} path
 * @returns {Boolean}
 */
function tracked(root, path) {
    try {
        execFileSync('git', ['ls-files', '--error-unmatch', '--', path], {cwd: root, stdio: 'ignore'});
        return true
    } catch {
        return false
    }
}

const
    args     = parseArgs(process.argv.slice(2)),
    // Physical like `packageRoot`, which Node realpaths: across two path spaces a relative link dangles.
    root     = realpathSync(resolve(args.root || consumerRoot())),
    skillsIn = join(packageRoot, SKILLS_REL),
    manifestPath = join(skillsIn, 'skills.manifest.json');

if (!existsSync(manifestPath)) {
    console.error(`neo-agent-skills: no manifest at ${manifestPath}; the installed package is incomplete.`);
    process.exit(1)
}

if (args.audience === true) {
    console.error('neo-agent-skills: --audience needs a name, e.g. --audience app.');
    process.exit(1)
}

/**
 * @summary Whether an entry is a link of this tool's, the only kind it may remove or replace.
 *
 * Read from the link's text, so the link a retired skill left dangling still counts.
 * @param {String} path
 * @returns {Boolean}
 */
function isOwnLink(path) {
    if (!lstatSync(path, {throwIfNoEntry: false})?.isSymbolicLink()) return false;

    const target = resolve(dirname(path), readlinkSync(path)) + sep;

    return target.startsWith(skillsIn + sep) || target.includes(INSTALLED)
}

/**
 * @summary The consumer's own entries in a folder; an absent or linked folder holds none.
 * @param {String} dir
 * @returns {String[]}
 */
function foreignIn(dir) {
    return lstatSync(dir, {throwIfNoEntry: false})?.isDirectory()
        ? readdirSync(dir).filter(name => !isOwnLink(join(dir, name))).sort()
        : []
}

const
    manifest   = JSON.parse(readFileSync(manifestPath, 'utf8')),
    // No flag is the maintainer projection — the one every consumer had before audiences existed.
    audience   = args.audience ?? null,
    names      = projected(manifest, audience ?? 'maintainer'),
    agentsDir  = join(root, AGENTS),
    facadeDir  = join(root, FACADE),
    // Per-skill links for a declared audience, or beside the consumer's own: a directory link holds neither.
    agentNames = audience ? members(manifest, audience)
        : foreignIn(agentsDir).length ? Object.keys(manifest.skills).sort() : null,
    // Relative so the link survives the tree being moved or mounted at a different absolute path.
    targetIn   = dir => name => relative(dir, join(skillsIn, name)),
    targetFor  = targetIn(facadeDir);

const linkDirectory = (target, path) => symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir');

// A filter that matches nothing is a typo, not an empty projection: refuse before touching a link.
if (audience && !agentNames.length) {
    const declared = [...new Set(Object.values(manifest.skills).flatMap(audiencesOf))].sort();

    console.error(`neo-agent-skills: no skill declares the audience "${audience}". Declared: ${declared.join(', ')}.`);
    process.exit(1)
}

// `.claude` linked to `.agents` makes the two surfaces one directory, and one directory holds one set of links.
const [agentsHome, facadeHome] = [agentsDir, facadeDir].map(dir => {
    const home = dirname(dir);

    // A link whose target does not exist yet still says where the folder will be.
    return existsSync(home) ? realpathSync(home)
        : lstatSync(home, {throwIfNoEntry: false})?.isSymbolicLink() ? resolve(dirname(home), readlinkSync(home)) : home
});

if (agentsHome === facadeHome && agentNames?.join() !== names.join()) {
    console.error(
        `neo-agent-skills: REFUSING — ${AGENTS} and ${FACADE} are one directory here, and this projection puts ` +
        `different skills on the two.\n\n  Nothing is written there. Give .claude a directory of its own, or name ` +
        `an audience whose two surfaces hold the same skills.`
    );
    process.exit(1)
}

/**
 * @summary Failures of one per-skill surface against the names it must hold, exactly.
 * @param {String} dir
 * @param {String} label
 * @param {String[]} expected
 * @param {Function} targetOf name → the relative link target it must carry
 * @returns {String[]}
 */
function checkLinks(dir, label, expected, targetOf) {
    const
        present  = existsSync(dir) ? readdirSync(dir).filter(n => !n.startsWith('.')) : [],
        failures = [];

    if (!present.length) {
        failures.push(
            `${label} is empty or absent while neo-agent-skills is installed. The postinstall hook did ` +
            `not run — \`npm ci --ignore-scripts\` skips both postinstall and prepare, and is already ` +
            `deliberate practice in three neomjs/neo workflows. The dependency resolving is not the same ` +
            `as the skills being reachable.`
        )
    }

    for (const name of expected) {
        const link = join(dir, name);

        if (!present.includes(name)) { failures.push(`${label}/${name} is missing from the projection.`); continue }
        if (!lstatSync(link).isSymbolicLink()) {
            failures.push(`${label}/${name} is not a symlink — a real directory here is copied bytes, which this transport forbids.`);
            continue
        }
        if (!existsSync(link)) failures.push(`${label}/${name} is a dangling link; its node_modules target is gone.`);
        else if (realpathSync(link) !== realpathSync(resolve(dirname(link), targetOf(name)))) {
            failures.push(
                `${label}/${name} resolves to ${realpathSync(link)}, expected ${resolve(dirname(link), targetOf(name))}. ` +
                `Checking that a link exists and resolves says nothing about WHERE it resolves.`
            )
        }
        if (tracked(root, join(label, name))) {
            failures.push(`${label}/${name} is TRACKED by git. Projection artifacts are untracked by contract — tracked links are shadow bytes.`)
        }
    }

    for (const extra of present.filter(n => !expected.includes(n) && isOwnLink(join(dir, n)))) {
        failures.push(`${label}/${extra} is not projected by the manifest — an invented or stale entry.`)
    }

    return failures
}

// ── check mode: assert materialization actually happened ────────────────────────────────────────
if (args.check) {
    const failures = [];

    // Harness-neutral surface first — its absence means a non-Claude fork discovers nothing.
    if (agentNames) {
        if (existsSync(agentsDir) && lstatSync(agentsDir).isSymbolicLink()) {
            failures.push(
                `${AGENTS} is a directory link, but --audience ${audience} projects per-skill links. A ` +
                `directory link exposes every skill in the package, the maintainer corpus included.`
            )
        } else {
            failures.push(...checkLinks(agentsDir, AGENTS, agentNames, targetIn(agentsDir)))
        }
    } else {
        const agentsTarget = relative(dirname(agentsDir), skillsIn);

        if (!existsSync(agentsDir) || !lstatSync(agentsDir).isSymbolicLink()) {
            failures.push(
                `${AGENTS} is absent or not a symlink. This is the harness-NEUTRAL discovery surface; ` +
                `without it a Codex/Antigravity-style fork sees no skills at all, however healthy the ` +
                `Claude façade looks.`
            )
        } else if (realpathSync(agentsDir) !== realpathSync(resolve(dirname(agentsDir), agentsTarget))) {
            failures.push(
                `${AGENTS} resolves to ${realpathSync(agentsDir)}, expected ${resolve(dirname(agentsDir), agentsTarget)}. A link that ` +
                `resolves to the wrong tree resolves — existence is not correctness.`
            )
        }
    }

    failures.push(...checkLinks(facadeDir, FACADE, names, targetFor));

    if (failures.length) {
        console.error(`neo-agent-skills: materialization check FAILED (${failures.length})\n`);
        for (const f of failures) console.error(`  - ${f}\n`);
        process.exit(1)
    }

    console.log(
        `neo-agent-skills: ${names.length} skill link(s) materialized from node_modules` +
        `${audience ? ` for the ${audience} audience` : ''}, none tracked, none shadowed ` +
        `(v${JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).version})`
    );
    process.exit(0)
}

/**
 * @summary Refuse to write into a folder git tracks anything in.
 *
 * Materialization owns UNTRACKED projection and nothing else. A repo that still authors the corpus,
 * or has not yet untracked its façade, must get a loud refusal: a postinstall hook must not re-point
 * committed links.
 *
 * @param {String} path  absolute path about to be written
 * @param {String} label the path as a consumer would name it
 */
function refuseIfTracked(path, label) {
    if (!existsSync(path)) return;

    try {
        const out = execFileSync('git', ['ls-files', '--error-unmatch', '--', label], {
            cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']
        });

        if (out.trim()) {
            console.error(
                `neo-agent-skills: REFUSING to materialize into ${label} — git tracks ` +
                `${out.trim().split('\n').length} file(s) there.\n\n` +
                `  Nothing was changed. This tool links into untracked, git-ignored folders only, so it ` +
                `cannot link beside files of your own that git tracks.\n` +
                `  If the tracked entries are links this package made, untrack them, git-ignore the ` +
                `folder and install again.`
            );
            process.exit(1)
        }
    } catch {
        // Not a git repo, or the path is untracked — both mean nothing committed is at risk.
    }
}

// ── write mode: (re)create the projection ───────────────────────────────────────────────────────
// Every refusal comes before the first write, so a refused run leaves both folders as they were.
refuseIfTracked(agentsDir, AGENTS);
refuseIfTracked(facadeDir, FACADE);

const taken = [[AGENTS, agentsDir, agentNames ?? []], [FACADE, facadeDir, names]].flatMap(([label, dir, wanted]) => {
    const stat = lstatSync(dir, {throwIfNoEntry: false});

    if (!stat?.isDirectory()) return stat && !isOwnLink(dir) ? [label] : [];

    // Asked name by name, so a case-insensitive file system answers here as it will on the write.
    return wanted
        .filter(name => lstatSync(join(dir, name), {throwIfNoEntry: false}) && !isOwnLink(join(dir, name)))
        .map(name => `${label}/${name}`)
});

if (taken.length) {
    console.error(
        `neo-agent-skills: REFUSING to materialize — entries of your own hold names the projection needs: ` +
        `${taken.join(', ')}\n\n  Nothing was changed. Rename or move them, then install again.`
    );
    process.exit(1)
}

// Only this tool's links leave. A directory is never removed with what is in it.
for (const dir of [agentsDir, facadeDir]) {
    const stat = lstatSync(dir, {throwIfNoEntry: false});

    if (stat?.isSymbolicLink()) unlinkSync(dir);
    else if (stat) for (const name of readdirSync(dir)) isOwnLink(join(dir, name)) && unlinkSync(join(dir, name))
}

// Harness-neutral surface: one directory link at the whole tree, or per-skill links.
if (agentNames) {
    mkdirSync(agentsDir, {recursive: true});
    for (const name of agentNames) linkDirectory(targetIn(agentsDir)(name), join(agentsDir, name))
} else {
    mkdirSync(dirname(agentsDir), {recursive: true});
    existsSync(agentsDir) && rmdirSync(agentsDir);   // left empty by the removal above
    linkDirectory(relative(dirname(agentsDir), skillsIn), agentsDir)
}

// Claude façade: per-skill links, manifest-projected.
mkdirSync(facadeDir, {recursive: true});

// A name can be there already only where `.claude` and `.agents` are one directory under two names.
for (const name of names) existsSync(join(facadeDir, name)) || linkDirectory(targetFor(name), join(facadeDir, name));

const omitted = Object.keys(manifest.skills).filter(n => !names.includes(n));

console.log(
    `neo-agent-skills: materialized ${names.length} link(s) into ${FACADE} → node_modules` +
    (audience ? ` for the ${audience} audience (${agentNames.length} in ${AGENTS})` : '') +
    (omitted.length ? `; ${omitted.length} not projected: ${omitted.join(', ')}` : '')
);

for (const [label, dir] of [[AGENTS, agentsDir], [FACADE, facadeDir]]) {
    const kept = foreignIn(dir).filter(n => !n.startsWith('.'));

    kept.length && console.log(
        `neo-agent-skills: kept ${kept.length} ${kept.length === 1 ? 'entry' : 'entries'} of yours in ${label}: ${kept.join(', ')}`
    )
}

console.log(`neo-agent-skills: ${AGENTS}/ and ${FACADE}/ must be git-ignored — these are projection artifacts, never committed bytes.`);
