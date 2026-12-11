#!/usr/bin/env node
/**
 * @summary Fixture suite for the corpus lint — every case states the mutation that must make it fail.
 *
 * These cases came with the combined-surface rule when it moved here from `neomjs/neo`'s
 * `check-substrate-size` spec. A rule migrating without its tests is a rule that silently stops being
 * checked: the code arrives, nothing exercises it, and the first regression is invisible. The
 * boundary cases below are the expensive part of that rule and the reason they are ported verbatim
 * rather than re-derived.
 *
 * Run: `node scripts/test-lint-skill-corpus.mjs`
 */

import {execFileSync} from 'node:child_process';
import {
    appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync,
    writeFileSync
} from 'node:fs';
import {tmpdir}                  from 'node:os';
import {dirname, join, relative} from 'node:path';
import {fileURLToPath}           from 'node:url';

const
    here     = dirname(fileURLToPath(import.meta.url)),
    repoRoot = join(here, '..'),
    SURFACE  = [
        '.agents/skills/pr-review/audits/review-cost-circuit-breaker.md',
        '.agents/skills/pr-review/references/pr-review-guide.md'
    ],
    LIMIT                       = 41357,
    DOCUMENT_REFERENCE_CENSUS   = '.agents/skills/document-references.v1.json',
    PACKAGE_NAME                = 'neo-agent-skills';

/**
 * @summary Run the lint inside a disposable copy of the repo, after applying a mutation.
 * @param {Function} [mutate] receives the copy's root
 * @param {Object} [options]
 * @param {String} [options.commitMessage] enables a two-commit git fixture and the --base path
 * @returns {{code: Number, out: String}}
 */
function run(mutate, {commitMessage = null} = {}) {
    const work = mkdtempSync(join(tmpdir(), 'corpus-lint-'));

    cpSync(join(repoRoot, '.agents'), join(work, '.agents'), {recursive: true});
    cpSync(join(repoRoot, 'scripts'), join(work, 'scripts'), {recursive: true});
    cpSync(join(repoRoot, 'README.md'), join(work, 'README.md'));

    if (commitMessage) {
        execFileSync('git', ['init', '-q'], {cwd: work});
        execFileSync('git', ['config', 'user.email', 'ci@local'], {cwd: work});
        execFileSync('git', ['config', 'user.name', 'ci'], {cwd: work});
        execFileSync('git', ['add', '.'], {cwd: work});
        execFileSync('git', ['commit', '-qm', 'baseline'], {cwd: work})
    }

    mutate?.(work);

    if (commitMessage) {
        execFileSync('git', ['add', '.'], {cwd: work});
        execFileSync('git', ['commit', '-qm', commitMessage], {cwd: work})
    }

    let code = 0, out = '';

    try {
        const args = [join(work, 'scripts/lint-skill-corpus.mjs')];

        if (commitMessage) args.push('--base', 'HEAD~1');

        out = execFileSync('node', args, {cwd: work, encoding: 'utf8'})
    } catch (err) {
        code = err.status ?? 1;
        out  = `${err.stdout ?? ''}${err.stderr ?? ''}`
    }

    rmSync(work, {recursive: true, force: true});

    return {code, out}
}

/** @summary Current byte sum of the budgeted surface. */
const fileBytes = path => Buffer.byteLength(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'), 'utf8');
const surfaceBytes = () => SURFACE.reduce((sum, rel) => sum + fileBytes(join(repoRoot, rel)), 0);

/** @summary Apply a mutation to the copied manifest, preserving its on-disk shape. */
function editManifest(work, mutate) {
    const file     = join(work, '.agents/skills/skills.manifest.json'),
          manifest = JSON.parse(readFileSync(file, 'utf8'));

    mutate(manifest);
    writeFileSync(file, JSON.stringify(manifest, null, 4) + '\n')
}

/** @summary Set both the SKILL.md frontmatter description and its manifest mirror for one skill. */
function setSkillDescription(work, skillName, description, manifestOverride = {}) {
    const
        skillFile = join(work, '.agents/skills', skillName, 'SKILL.md'),
        source    = readFileSync(skillFile, 'utf8'),
        updated   = source.replace(/^description:\s*.*$/m, `description: ${JSON.stringify(description)}`);

    writeFileSync(skillFile, updated);
    editManifest(work, manifest => {
        manifest.skills[skillName].description = description;
        Object.assign(manifest.skills[skillName], manifestOverride)
    })
}

/** @summary Apply a mutation to the copied canonical-document census. */
function editDocumentReferences(work, mutate) {
    const file   = join(work, DOCUMENT_REFERENCE_CENSUS),
          census = JSON.parse(readFileSync(file, 'utf8'));

    mutate(census);
    writeFileSync(file, JSON.stringify(census, null, 4) + '\n')
}

/** @summary Every Markdown file under a copied skill directory. */
function markdownFiles(dir) {
    return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
        const file = join(dir, entry.name);

        return entry.isDirectory() ? markdownFiles(file) : entry.name.endsWith('.md') ? [file] : []
    })
}

/** @summary Replace one canonical document URL with a consumer-relative token. */
function exposeRawDocumentToken(work) {
    const
        census = JSON.parse(readFileSync(join(work, DOCUMENT_REFERENCE_CENSUS), 'utf8')),
        row     = census.rows.find(candidate => candidate.canonicalOwner === 'neomjs/neo-agent-brain'),
        root    = join(work, '.agents/skills', row.referencingSkills[0]),
        file    = markdownFiles(root).find(candidate => readFileSync(candidate, 'utf8').includes(row.resolution)),
        source  = readFileSync(file, 'utf8');

    writeFileSync(file, source.replace(row.resolution, `../../../../${row.token}`))
}

/** @summary Verify canonical document URLs through both materialized consumer projections. */
function projectedDocumentFindings(consumer) {
    const
        agentsProjection = join(consumer, '.agents/skills'),
        census            = JSON.parse(readFileSync(join(agentsProjection, 'document-references.v1.json'), 'utf8')),
        rowsByToken        = new Map(census.rows.map(row => [row.token, row])),
        rowsByOwnerSlug    = new Map(census.rows.flatMap(row => {
            const match = /^learn\/(?:[A-Za-z0-9_.-]+\/)?decisions\/\d{4}-([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\.md$/.exec(row.token);

            return match ? [[`${row.canonicalOwner}#${match[1]}`, row]] : []
        })),
        findings          = [],
        observed          = new Set();

    /** @summary Scan one projected document-bearing source. */
    function scan(source, file) {
        for (const match of source.matchAll(new RegExp(census.selector, 'g'))) {
            const row = rowsByToken.get(match[0]);

            observed.add(match[0]);

            if (!row) {
                findings.push(`${file}: ${match[0]} has no census row.`);
                continue
            }

            const
                start    = match.index - (row.resolution.length - match[0].length),
                embedded = start >= 0 && source.slice(start, match.index + match[0].length) === row.resolution;

            if (!embedded) findings.push(`${file}: ${match[0]} is not embedded in ${row.resolution}.`)
        }

        for (const match of source.matchAll(/(?:([a-z0-9.-]+\.[a-z]{2,}\/)?([a-z0-9_.-]+\/[a-z0-9_.-]+)#adr:)([a-z][a-z0-9]*(?:-[a-z0-9]+)*)/g)) {
            const
                owner = match[2],
                slug  = match[3],
                row   = rowsByOwnerSlug.get(`${owner}#${slug}`);

            if (!row) continue;

            observed.add(row.token)
        }
    }

    for (const file of markdownFiles(agentsProjection)) {
        scan(readFileSync(file, 'utf8'), relative(consumer, file))
    }

    const manifest = JSON.parse(readFileSync(join(agentsProjection, 'skills.manifest.json'), 'utf8'));

    for (const [skillName, row] of Object.entries(manifest.skills)) {
        scan(row.description || '', `.agents/skills/skills.manifest.json:${skillName}.description`)
    }

    // The Claude façade is per-skill rather than a whole-tree link. Walk each link root explicitly:
    // readdir follows a symlink passed as the root, while a symlink encountered as an entry is not
    // reported as a directory.
    const facade = join(consumer, '.claude/skills');

    for (const skillName of readdirSync(facade)) {
        for (const file of markdownFiles(join(facade, skillName))) {
            scan(readFileSync(file, 'utf8'), relative(consumer, file))
        }
    }

    for (const row of census.rows) {
        if (!observed.has(row.token)) findings.push(`.agents/skills: ${row.token} is not projected.`)
    }

    return findings
}

/**
 * @summary Exercise document reach from a clean non-Neo consumer using the real materializer.
 *
 * `viaSymlink` hands the materializer its root through a symlink one level shallower than the real
 * checkout. Node realpaths the package it runs from, so a root kept as given puts the two ends of every
 * relative link in different path spaces, and the link dangles on any OS.
 */
function runConsumerDocumentReferences({mutate = false, viaSymlink = false} = {}) {
    const
        base        = mkdtempSync(join(tmpdir(), 'skill-consumer-')),
        consumer    = viaSymlink ? join(base, 'real', 'checkout') : base,
        root        = viaSymlink ? join(base, 'link') : consumer,
        installed   = join(consumer, 'node_modules', PACKAGE_NAME),
        packageJson = JSON.stringify({name: 'reference-fixture-consumer', private: true, version: '1.0.0'}, null, 2) + '\n';

    let code = 0, out = '';

    try {
        mkdirSync(consumer, {recursive: true});
        viaSymlink && symlinkSync(consumer, root, process.platform === 'win32' ? 'junction' : 'dir');
        writeFileSync(join(consumer, 'package.json'), packageJson);
        execFileSync('git', ['init', '-q'], {cwd: consumer});
        execFileSync('git', ['config', 'user.email', 'ci@local'], {cwd: consumer});
        execFileSync('git', ['config', 'user.name', 'ci'], {cwd: consumer});
        execFileSync('git', ['add', 'package.json'], {cwd: consumer});
        execFileSync('git', ['commit', '-qm', 'fixture consumer'], {cwd: consumer});

        mkdirSync(installed, {recursive: true});
        cpSync(join(repoRoot, '.agents'), join(installed, '.agents'), {recursive: true});
        cpSync(join(repoRoot, 'scripts'), join(installed, 'scripts'), {recursive: true});
        cpSync(join(repoRoot, 'package.json'), join(installed, 'package.json'));

        const
            materializer = join(root, 'node_modules', PACKAGE_NAME, 'scripts/materialize-harness-skills.mjs'),
            env          = {...process.env, INIT_CWD: root};

        execFileSync('node', [materializer, '--root', root], {cwd: root, env, encoding: 'utf8'});
        execFileSync('node', [materializer, '--root', root, '--check'], {cwd: root, env, encoding: 'utf8'});

        if (mutate) exposeRawDocumentToken(installed);

        const findings = projectedDocumentFindings(root);

        if (findings.length) {
            code = 1;
            out  = findings.join('\n')
        }
    } catch (err) {
        code = err.status ?? 1;
        out  = `${err.stdout ?? ''}${err.stderr ?? ''}${err.message ?? ''}`
    }

    rmSync(base, {recursive: true, force: true});

    return {code, out}
}

/** @summary Grow corpus Markdown one byte beyond its configured net-positive cap. */
function growCorpus(work) {
    const
        manifest = JSON.parse(readFileSync(join(work, '.agents/skills/skills.manifest.json'), 'utf8')),
        growth   = manifest.defaults.maxPositiveDeltaBytes + 1;

    appendFileSync(join(work, SURFACE[1]), '\n' + 'x'.repeat(growth))
}

/** @summary Grow the second surface file so the pair lands on an exact total. */
function padTo(work, total) {
    const
        target = join(work, SURFACE[1]),
        other  = fileBytes(join(work, SURFACE[0])),
        need   = total - other - fileBytes(target);

    if (need > 0) appendFileSync(target, '#'.repeat(need));
    else if (need < 0) writeFileSync(target, readFileSync(target, 'utf8').slice(0, need))
}

/** @summary Add one valid extra skill to both disk and manifest without touching README.md. */
function addExtraSkill(work) {
    const
        name = 'extra-fixture-skill',
        dir  = join(work, '.agents/skills', name),
        desc = 'Fixture skill for README count verification.';

    mkdirSync(dir, {recursive: true});
    writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${JSON.stringify(desc)}\n---\n\n# Extra Fixture Skill\n\nFixture router body.\n`);
    editManifest(work, manifest => {
        manifest.skills[name] = {
            name,
            description: desc,
            audiences  : ['agent-os']
        }
    })
}

const
    currentSkillCount = Object.keys(JSON.parse(readFileSync(join(repoRoot, '.agents/skills/skills.manifest.json'), 'utf8')).skills).length,
    nextSkillCount    = currentSkillCount + 1;

/** @summary Derive 1-based opening count line numbers from a README string so layout edits above the counts stay green. */
function readmeCountLines(source = readFileSync(join(repoRoot, 'README.md'), 'utf8')) {
    const
        normalized   = source.replace(/\r\n/g, '\n'),
        firstHeading = /^## /m.exec(normalized),
        opening      = firstHeading ? normalized.slice(0, firstHeading.index) : normalized,
        lines        = opening.split('\n'),
        totalRe      = new RegExp(`\\b${currentSkillCount}\\s+skills\\b`),
        subsetRe     = new RegExp(`\\bof\\s+the\\s+${currentSkillCount}\\s+skills\\b`),
        totalLine    = lines.findIndex(line => totalRe.test(line) && !subsetRe.test(line)) + 1,
        subsetLine   = lines.findIndex(line => subsetRe.test(line)) + 1;

    return {totalLine, subsetLine}
}

const {totalLine: readmeTotalLine, subsetLine: readmeSubsetLine} = readmeCountLines();

const cases = [
    ['baseline corpus is clean', 0, undefined,
        'the suite is worthless if the unmutated corpus does not pass'],

    ['an app-audience router naming a harness-specific read tool fails', 1, w => {
        const router = join(w, '.agents/skills/neural-link/SKILL.md'),
              src    = readFileSync(router, 'utf8'),
              next   = src.replace('strictly adhere to', 'strictly adhere, as `view_file` reads it, to');

        if (next === src) throw new Error('fixture: the neural-link router text moved');
        writeFileSync(router, next)
    }, 'an outside workspace runs the harness its developer chose; a router naming one harness\'s tool sends the rest to a tool they lack'],

    ['an app-audience skill linking into a non-app skill directory fails', 1, w => {
        appendFileSync(
            join(w, '.agents/skills/neural-link/references/operational-handbook.md'),
            '\nSee [PR Review Guide](../../pr-review/references/pr-review-guide.md).\n'
        )
    }, '--audience app only materializes app skills, so a relative link into a maintainer-only skill dangles in every app workspace'],

    ['an app-audience skill naming a non-app skill in backtick form (`<name>`) without Agent OS scope fails', 1, w => {
        appendFileSync(
            join(w, '.agents/skills/neural-link/references/operational-handbook.md'),
            '\nBefore starting work, run `memory-mining`.\n'
        )
    }, 'backticked non-app skill references must fail on their own when unqualified'],

    ['an app-audience skill naming a non-app skill in slash form (/<name>) without Agent OS scope fails', 1, w => {
        appendFileSync(
            join(w, '.agents/skills/neural-link/references/operational-handbook.md'),
            '\nAfter finishing the check, invoke /post-review-pickup.\n'
        )
    }, 'slash-invoked non-app skill references must fail on their own when unqualified'],

    ['an app-audience skill naming a non-app skill in path form (.agents/skills/<name>) without Agent OS scope fails', 1, w => {
        appendFileSync(
            join(w, '.agents/skills/neural-link/references/operational-handbook.md'),
            '\nConsult .agents/skills/pr-review/audits/identity-claim-audit.md before proceeding.\n'
        )
    }, 'path-prefixed non-app skill references must fail on their own when unqualified'],

    ['the bare word "maintainer" does not exempt a non-app skill reference in an app-audience skill', 1, w => {
        appendFileSync(
            join(w, '.agents/skills/neural-link/references/operational-handbook.md'),
            '\nAsk a maintainer, then run `pull-request`.\n'
        )
    }, 'in an app workspace "maintainer" can mean the app\'s own maintainer, so only an explicit Agent OS scope exempts'],

    ['an app-audience skill naming a non-app skill WITH an Agent OS qualifier passes', 0, w => {
        appendFileSync(
            join(w, '.agents/skills/neural-link/references/operational-handbook.md'),
            '\nIn Agent OS workspaces, run `memory-mining` and `/post-review-pickup`; in standalone app workspaces, inspect `git log`.\n'
        )
    }, 'shared payloads may document Agent OS routes when explicitly scoped'],

    ['pair OVER the limit fails', 1, w => padTo(w, LIMIT + 500),
        'the drift that went unnoticed: two individually legal files breaching a loaded surface'],

    ['EXACTLY at the limit fails', 1, w => padTo(w, LIMIT),
        'the graduated boundary is `< 41,357`, so landing on it is the breach, not the last legal state'],

    ['one byte UNDER the limit passes', 0, w => padTo(w, LIMIT - 1),
        'the largest legal sum is limitBytes - 1; an off-by-one here reports headroom at the size that fails'],

    ['a MISSING budgeted file fails closed', 1,
        w => rmSync(join(w, SURFACE[0])),
        'a renamed or departed member must not silently shrink the sum to a passing total'],

    // ── schema arm, migrated with the manifest it validates ──────────────────────────────────────
    ['an UNSUPPORTED manifest key fails', 1, w => editManifest(w, m => { m.somethingNew = 1 }),
        'an unrecognised key is a typo or an unreviewed extension; silently ignoring it is how drift enters'],

    ['a wrong schemaVersion fails', 1, w => editManifest(w, m => { m.schemaVersion = 2 }),
        'the validator only knows v1 shapes, so a v2 document would be checked against the wrong rules'],

    ['a skill MISSING a required field fails', 1,
        w => editManifest(w, m => { delete m.skills[Object.keys(m.skills)[0]].description }),
        'the required list comes from $defs.skill — read from the wrong path it is [] and every one of these passes vacuously'],

    ['a skill key that disagrees with entry.name fails', 1,
        w => editManifest(w, m => { m.skills[Object.keys(m.skills)[0]].name = 'renamed-elsewhere' }),
        'the key and the name address the same skill; when they diverge the router and the index disagree'],

    ['a NON-kebab-case skill name fails', 1,
        w => editManifest(w, m => { m.skills[Object.keys(m.skills)[0]].name = Object.keys(m.skills)[0].toUpperCase() }),
        'the name is a directory name on disk, so casing is not cosmetic'],

    // ── descriptionBudget arm ────────────────────────────────────────────────────────────────────
    ['a 220-byte frontmatter description passes', 0,
        w => setSkillDescription(w, 'identity-firewall', 'x'.repeat(220)),
        '220 bytes is the default descriptionBudget ceiling (skill-authoring-guide.md:83)'],

    ['a 221-byte frontmatter description fails', 1,
        w => setSkillDescription(w, 'identity-firewall', 'x'.repeat(221)),
        'one byte over descriptionBudget must fail before multi-sentence bloat returns to session boot'],

    ['a description over default WITH descriptionBudget override + budgetRationale passes', 0,
        w => setSkillDescription(w, 'identity-firewall', 'x'.repeat(250), {
            descriptionBudget: 260,
            budgetRationale  : 'fixture proves per-skill descriptionBudget override path'
        }),
        'a skill row may override descriptionBudget when it documents a non-empty budgetRationale'],

    ['a descriptionBudget override above default WITHOUT budgetRationale fails', 1,
        w => setSkillDescription(w, 'identity-firewall', 'x'.repeat(250), {
            descriptionBudget: 260
        }),
        'an override above defaults.descriptionBudget without budgetRationale silently weakens the cap'],

    // ── canonical document-reference arm ────────────────────────────────────────────────────────
    ['a raw consumer-relative document token fails', 1, exposeRawDocumentToken,
        'the package ships no learn tree, so a path that only resolves in neomjs/neo is a dangling instruction elsewhere'],

    ['a document row with the WRONG owner fails', 1, w => editDocumentReferences(w, c => {
        c.rows[0].canonicalOwner = 'neomjs/neo-agent-brain'
    }), 'owner and resolution must describe the same canonical repository, and the 13/11 custody partition must remain exact'],

    ['a document row with the WRONG resolution fails', 1, w => editDocumentReferences(w, c => {
        c.rows[0].resolution = c.rows[0].resolution.replace('/blob/dev/', '/blob/main/')
    }), 'dev is the authoring branch; a plausible but non-canonical URL is still wrong'],

    ['a MISSING document census row fails', 1, w => editDocumentReferences(w, c => { c.rows.pop() }),
        'an occurrence without a row has no mechanically visible owner or resolution'],

    ['a DUPLICATE document census row fails', 1, w => editDocumentReferences(w, c => {
        c.rows.push(structuredClone(c.rows[0]))
    }), 'one target must have one typed row; duplicate authority is ambiguous'],

    ['an UNKNOWN document census row fails', 1, w => editDocumentReferences(w, c => {
        const token = 'learn/agentos/UnknownDocument.md';

        c.rows.push({
            token,
            canonicalOwner   : 'neomjs/neo',
            resolution       : `https://github.com/neomjs/neo/blob/dev/${token}`,
            referencingSkills: ['create-skill'],
            kinds            : ['load']
        })
    }), 'a row that no shipped skill references is stale census data, not coverage'],

    ['referencingSkills drift fails', 1, w => editDocumentReferences(w, c => {
        c.rows.find(row => row.referencingSkills.length > 1).referencingSkills.pop()
    }), 'the census must identify every skill whose behavior depends on the target'],

    ['a document row with NO kind fails', 1, w => editDocumentReferences(w, c => { c.rows[0].kinds = [] }),
        'an untyped reference cannot distinguish a read from a write target or prose'],

    ['an UNKNOWN document kind fails', 1, w => editDocumentReferences(w, c => { c.rows[0].kinds = ['copy'] }),
        'the semantic contract is closed over load, target-write, and prose'],

    ['a DUPLICATE document kind fails', 1, w => editDocumentReferences(w, c => {
        c.rows[0].kinds.push(c.rows[0].kinds[0])
    }), 'duplicate kinds add no information and make the typed row non-canonical'],

    // ── D19816 ADR slug & custody reference hygiene arm ─────────────────────────────────────────
    ['a qualified <org>/<repo>#adr:<slug> reference passes', 0, w => {
        appendFileSync(
            join(w, '.agents/skills/structural-pre-flight/references/structural-pre-flight-workflow.md'),
            '\nSee `neomjs/neo-agent-brain#adr:cross-process-cache-coherence`.\n'
        )
    }, 'repository-qualified ADR slug references are first-class D19816 citations'],

    ['a qualified <forge>/<org>/<repo>#adr:<slug> reference passes', 0, w => {
        appendFileSync(
            join(w, '.agents/skills/structural-pre-flight/references/structural-pre-flight-workflow.md'),
            '\nSee `github.com/neomjs/neo-agent-brain#adr:cross-process-cache-coherence`.\n'
        )
    }, 'forge-qualified ADR slug references are first-class D19816 citations'],

    ['a same-repo adr:<slug> reference in a cross-repository skill fails', 1, w => {
        appendFileSync(
            join(w, '.agents/skills/structural-pre-flight/references/structural-pre-flight-workflow.md'),
            '\nSee `adr:cross-process-cache-coherence`.\n'
        )
    }, 'skills materialize across repositories with no single destination repo context, so cross-repo ADR slugs must be qualified'],

    ['a canonical 4-field ADR key (ADR 0006 §2.6) passes', 0, w => {
        appendFileSync(
            join(w, '.agents/skills/structural-pre-flight/references/structural-pre-flight-workflow.md'),
            '\nSee `adr:github.com:1347756127:neomjs%2Fneo-agent-institution:0038`.\n'
        )
    }, 'canonical 4-field keys with RFC 3986 percent-encoded fields and numeric repositoryId are valid exact identity references'],

    ['equal decision slugs across different canonical owners resolve by owner + slug', 0, w => {
        editDocumentReferences(w, c => {
            const row = c.rows.find(r => r.token === 'learn/agentos/decisions/0008-skill-anatomy-and-authoring-contract.md');
            row.token      = 'learn/agentos/decisions/0008-cross-process-cache-coherence.md';
            row.resolution = 'https://github.com/neomjs/neo/blob/dev/learn/agentos/decisions/0008-cross-process-cache-coherence.md'
        });
        const
            skillFile = join(w, '.agents/skills/create-skill/SKILL.md'),
            manifestFile = join(w, '.agents/skills/skills.manifest.json'),
            guideFile = join(w, '.agents/skills/guide-authoring/references/guide-authoring-bar.md'),
            radarFile = join(w, '.agents/skills/tech-debt-radar/references/tech-debt-radar-guide.md');

        writeFileSync(skillFile, readFileSync(skillFile, 'utf8').replace('0008-skill-anatomy-and-authoring-contract.md', '0008-cross-process-cache-coherence.md'));
        writeFileSync(manifestFile, readFileSync(manifestFile, 'utf8').replace('0008-skill-anatomy-and-authoring-contract.md', '0008-cross-process-cache-coherence.md'));
        writeFileSync(guideFile, readFileSync(guideFile, 'utf8').replace('neomjs/neo#adr:skill-anatomy-and-authoring-contract', 'neomjs/neo#adr:cross-process-cache-coherence'));
        writeFileSync(radarFile, readFileSync(radarFile, 'utf8').replace('neomjs/neo#adr:skill-anatomy-and-authoring-contract', 'neomjs/neo#adr:cross-process-cache-coherence'))
    }, 'decisionRowsByOwnerSlug keys by canonicalOwner + slug so two repositories can share a slug without colliding'],

    ['a bare single-repository ADR filename fails', 1, w => {
        appendFileSync(
            join(w, '.agents/skills/structural-pre-flight/references/structural-pre-flight-workflow.md'),
            '\nSee `0001-cross-process-cache-coherence.md`.\n'
        )
    }, 'stripping learn/agentos/decisions/ to a bare filename bypasses repository custody'],

    ['a shortened <repo>#adr:<slug> reference without <org>/ fails', 1, w => {
        appendFileSync(
            join(w, '.agents/skills/structural-pre-flight/references/structural-pre-flight-workflow.md'),
            '\nSee `neo-agent-brain#adr:cross-process-cache-coherence`.\n'
        )
    }, 'cross-repository ADR slug citations must include <org>/<repo>'],

    ['a number-prefixed #adr:<NNNN>-<slug> reference fails', 1, w => {
        appendFileSync(
            join(w, '.agents/skills/structural-pre-flight/references/structural-pre-flight-workflow.md'),
            '\nSee `neomjs/neo-agent-brain#adr:0001-cross-process-cache-coherence`.\n'
        )
    }, 'D19816 slugs exclude the 4-digit repository-local ADR display number'],

    ['a #adr:<slug> reference with the WRONG owner fails', 1, w => {
        appendFileSync(
            join(w, '.agents/skills/structural-pre-flight/references/structural-pre-flight-workflow.md'),
            '\nSee `neomjs/neo#adr:cross-process-cache-coherence`.\n'
        )
    }, 'qualified ADR slug references must agree with the census row canonicalOwner'],

    // ── net-growth escape hatch — only observable through the --base git-history path ────────────
    ['over-cap growth WITHOUT justification fails', 1, growCorpus,
        'the cap must stay red when the measured commit range carries no explicit rationale',
        {commitMessage: 'grow corpus'}],

    ['over-cap growth WITH a non-empty justification passes', 0, growCorpus,
        'the escape hatch exists so legitimate growth does not force maintainers to raise the cap',
        {commitMessage: 'grow corpus\n\n[skill-growth-justified: fixture proves the exception path]'}],

    ['an EMPTY growth marker does not justify growth', 1, growCorpus,
        'a token with no reason is ceremony, not a recorded decay-mitigation rationale',
        {commitMessage: 'grow corpus\n\n[skill-growth-justified:]'}],

    // ── README opening skill counts ─────────────────────────────────────────────────────────────
    [`${nextSkillCount} skills in manifest with unchanged README fails naming README.md and both count lines`, 1, addExtraSkill,
        'adding a skill without updating the README opening must fail and name README.md and the offending lines',
        {expectedOut: new RegExp(`README\\.md:${readmeTotalLine}\\b[\\s\\S]*README\\.md:${readmeSubsetLine}\\b`)}],

    [`${nextSkillCount} skills in manifest with only the first README count updated still fails naming the subset count line`, 1, w => {
        addExtraSkill(w);
        const readme = join(w, 'README.md');
        writeFileSync(readme, readFileSync(readme, 'utf8').replace(new RegExp(`(?<!of the )\\b${currentSkillCount} skills\\b`), `${nextSkillCount} skills`))
    }, 'tying "28 of the N skills" to the manifest count forces recounting the MCP-coupled subset too',
        {expectedOut: new RegExp(`README\\.md:${readmeSubsetLine}\\b`)}],

    [`${nextSkillCount} skills in manifest with both README opening counts updated passes`, 0, w => {
        addExtraSkill(w);
        const readme = join(w, 'README.md');
        writeFileSync(readme, readFileSync(readme, 'utf8').replaceAll(`${currentSkillCount} skills`, `${nextSkillCount} skills`))
    }, 'positive control proves the extra-skill fixture fails solely on the README count check'],

    ['removing a skill count from the README opening fails naming README.md', 1, w => {
        const readme = join(w, 'README.md');
        writeFileSync(readme, readFileSync(readme, 'utf8').replace(new RegExp(`(?<!of the )\\b${currentSkillCount} skills\\b`), ''))
    }, 'removing the counts violates the opening-count contract',
        {expectedOut: /README\.md:1\b/}],

    [`inserting lines above the README opening counts stays green at ${currentSkillCount} skills`, 0, w => {
        const readme = join(w, 'README.md');
        writeFileSync(readme, `<!-- layout shift -->\n\n${readFileSync(readme, 'utf8')}`)
    }, 'layout edits above the counts must not trip hardcoded line numbers while counts stay true'],

    [`inserting lines above the README opening counts shifts reported lines at ${nextSkillCount} skills`, 1, w => {
        addExtraSkill(w);
        const readme = join(w, 'README.md');
        writeFileSync(readme, `<!-- layout shift -->\n\n${readFileSync(readme, 'utf8')}`)
    }, 'the lint still reports the shifted 1-based lines when counts disagree after a header edit',
        {expectedOut: new RegExp(`README\\.md:${readmeTotalLine + 2}\\b[\\s\\S]*README\\.md:${readmeSubsetLine + 2}\\b`)}]
],
consumerCases = [
    ['a clean non-Neo consumer resolves projected document references', 0, false,
        'the real materializer exposes the typed corpus through both .agents and .claude without a consumer-local learn tree'],

    ['a clean non-Neo consumer rejects a projected raw document token', 1, true,
        'mutating one installed URL is visible through both symlink projections and must turn document reach red'],

    ['a consumer reached through a symlinked root resolves every projected link', 0, false,
        'the package root is physical, so a root kept as given computes links that dangle — the materializer realpaths it',
        {viaSymlink: true}]
];

let failed = 0;

console.log(`surface today: ${surfaceBytes()} of ${LIMIT} — headroom ${LIMIT - 1 - surfaceBytes()}\n`);

for (const [name, expected, mutate, because, options] of cases) {
    const {code, out} = run(mutate, options),
          outOk       = !options?.expectedOut || options.expectedOut.test(out),
          ok          = code === expected && outOk;

    if (!ok) {
        failed++;
        if (out) console.log(out)
    }

    console.log(`${ok ? '  ok  ' : '  FAIL'} ${name} → exit ${code} (expected ${expected}) — ${because}`)
}

for (const [name, expected, mutate, because, options] of consumerCases) {
    const {code, out} = runConsumerDocumentReferences({mutate, ...options}),
          ok          = code === expected;

    if (!ok) {
        failed++;
        if (out) console.log(out)
    }

    console.log(`${ok ? '  ok  ' : '  FAIL'} ${name} → exit ${code} (expected ${expected}) — ${because}`)
}

const
    packageTestSuites = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')).scripts.test
        .match(/node (scripts\/test-[\w-]+\.mjs)/g)?.map(command => command.slice(5)).sort() ?? [],
    workflowTestSuites = readFileSync(join(repoRoot, '.github/workflows/skill-corpus.yml'), 'utf8')
        .match(/node (scripts\/test-[\w-]+\.mjs)/g)?.map(command => command.slice(5)).sort() ?? [],
    missingSuites     = packageTestSuites.filter(suite => !workflowTestSuites.includes(suite)),
    extraSuites       = workflowTestSuites.filter(suite => !packageTestSuites.includes(suite)),
    suiteParityOk     = missingSuites.length === 0 && extraSuites.length === 0;

if (!suiteParityOk) {
    failed++;
    console.log('  FAIL package.json test suites and skill-corpus workflow suites must match');
    for (const suite of missingSuites) console.log(`    missing from workflow: ${suite}`);
    for (const suite of extraSuites) console.log(`    missing from package.json: ${suite}`);
} else {
    console.log('  ok  package.json test suites and skill-corpus workflow suites match')
}

/**
 * @summary Verifies root `.gitattributes` keeps representative tracked `.md`, `.yml`, and `.mjs` files LF
 * under `git -c core.autocrlf=true` checkout, and confirms removing `.gitattributes` reproduces CRLF (#368).
 * @returns {{ok: Boolean, detail: String}}
 */
function checkAutocrlfGitattributes() {
    const
        sampleFiles = [
            '.agents/skills/pull-request/references/pull-request-workflow.md',
            '.github/workflows/skill-corpus.yml',
            'scripts/generate-agents-md.mjs'
        ],
        gitattributesPath = join(repoRoot, '.gitattributes'),
        work              = mkdtempSync(join(tmpdir(), 'gitattributes-crlf-')),
        cleanEnv          = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
        git               = args => execFileSync('git', args, {cwd: work, encoding: 'utf8', env: cleanEnv});

    try {
        if (!readFileSync(gitattributesPath, 'utf8').includes('eol=lf')) {
            return {ok: false, detail: 'root .gitattributes must declare eol=lf'}
        }

        git(['init', '-q']);
        git(['config', 'user.email', 'ci@local']);
        git(['config', 'user.name', 'ci']);
        git(['config', 'core.autocrlf', 'true']);

        cpSync(gitattributesPath, join(work, '.gitattributes'));

        for (const rel of sampleFiles) {
            mkdirSync(dirname(join(work, rel)), {recursive: true});
            cpSync(join(repoRoot, rel), join(work, rel))
        }

        git(['add', '.']);
        git(['commit', '-qm', 'fixture']);
        git(['rm', '--cached', '-qr', '.']);
        git(['reset', '--hard', '-q']);

        const crlfWithAttr = sampleFiles.filter(rel => readFileSync(join(work, rel), 'utf8').includes('\r\n'));

        if (crlfWithAttr.length > 0) {
            return {ok: false, detail: `CRLF persisted under .gitattributes: ${crlfWithAttr.join(', ')}`}
        }

        // Mutation guard: removing .gitattributes must make core.autocrlf=true materialize CRLF
        rmSync(join(work, '.gitattributes'));
        git(['add', '-A']);
        git(['commit', '-qm', 'remove gitattributes']);
        git(['rm', '--cached', '-qr', '.']);
        git(['reset', '--hard', '-q']);

        const crlfWithoutAttr = sampleFiles.filter(rel => readFileSync(join(work, rel), 'utf8').includes('\r\n'));

        if (crlfWithoutAttr.length !== sampleFiles.length) {
            return {ok: false, detail: `expected CRLF without .gitattributes on all ${sampleFiles.length} files, got ${crlfWithoutAttr.length}`}
        }

        return {ok: true, detail: 'core.autocrlf=true stays LF with .gitattributes and flips to CRLF without it'}
    } catch (err) {
        return {ok: false, detail: err.message}
    } finally {
        rmSync(work, {recursive: true, force: true})
    }
}

const autocrlfCheck = checkAutocrlfGitattributes();

if (!autocrlfCheck.ok) {
    failed++;
    console.log(`  FAIL root .gitattributes enforces LF under core.autocrlf=true — ${autocrlfCheck.detail}`)
} else {
    console.log(`  ok  root .gitattributes enforces LF under core.autocrlf=true — ${autocrlfCheck.detail}`)
}

const total = cases.length + consumerCases.length + 2;

console.log(`\n${total - failed}/${total} passed`);
process.exit(failed ? 1 : 0);
