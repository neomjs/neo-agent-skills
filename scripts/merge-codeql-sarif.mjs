#!/usr/bin/env node
/**
 * @summary Merges per-language post-processed CodeQL SARIF files into a single SARIF 2.1.0 log for atomic upload.
 *
 * When a multi-language CodeQL matrix uploads each leg separately, fast languages (`actions`, `c-cpp`) finish
 * minutes before `javascript-typescript`, causing GitHub Code Scanning to publish a transient neutral check
 * ("1 configuration not found") until the last leg finishes. Staging each leg's post-processed `upload.sarif`
 * (which already carries its `/language:<language>/` `automationDetails.id`, fingerprints, and diff filtering)
 * and uploading one combined SARIF file in the `analyze` job publishes all configurations atomically under the
 * repository's existing `.github/workflows/codeql.yml:analyze` analysis key.
 *
 * Dependency-free: Node built-ins only, so the workflow job fetches and runs it from `runner.temp` with no install.
 *
 * Run: `node scripts/merge-codeql-sarif.mjs <inputDir> <outputFile>`
 * Optional env: `EXPECTED_LANGUAGES='["javascript-typescript", "actions"]'`
 */

import {mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve}                                            from 'node:path';
import {fileURLToPath}                                                     from 'node:url';

const DEFAULT_SCHEMA  = 'https://json.schemastore.org/sarif-2.1.0.json',
      DEFAULT_VERSION = '2.1.0';

/**
 * @summary Normalizes a SARIF category / `automationDetails.id` so trailing-slash differences compare cleanly.
 * @param {String} category
 * @returns {String}
 */
export function normalizeCategory(category) {
    const trimmed = String(category ?? '').trim();

    if (!trimmed) {
        return ''
    }

    return trimmed.endsWith('/') ? trimmed : `${trimmed}/`
}

/**
 * @summary Recursively collects every `.sarif` file under `rootDir` in deterministic sorted order.
 * @param {String}   rootDir
 * @param {String[]} [files=[]]
 * @returns {String[]}
 */
export function findSarifFiles(rootDir, files=[]) {
    const entries = readdirSync(rootDir, {withFileTypes: true})
        .sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
        const entryPath = join(rootDir, entry.name);

        if (entry.isDirectory()) {
            findSarifFiles(entryPath, files)
        } else if (entry.isFile() && entry.name.endsWith('.sarif')) {
            files.push(entryPath)
        }
    }

    return files
}

/**
 * @summary Combines parsed CodeQL SARIF logs into a single SARIF 2.1.0 log and validates category uniqueness.
 * @param {Object[]} sarifLogs
 * @param {Object}   [options={}]
 * @param {String[]} [options.expectedLanguages] Language names expected as `/language:<lang>/` categories.
 * @returns {{$schema: String, version: String, runs: Object[], categories: String[]}}
 */
export function mergeSarifLogs(sarifLogs, {expectedLanguages} = {}) {
    if (!Array.isArray(sarifLogs) || sarifLogs.length === 0) {
        throw new Error('No SARIF logs provided to merge.')
    }

    const runs           = [],
          seenCategories = new Set();
    let   schema         = null,
          version        = null;

    for (const [index, log] of sarifLogs.entries()) {
        if (!log || typeof log !== 'object' || !Array.isArray(log.runs) || log.runs.length === 0) {
            throw new Error(`SARIF input #${index + 1} contains no runs.`)
        }

        if (!schema && typeof log.$schema === 'string') {
            schema = log.$schema
        }

        if (!version && typeof log.version === 'string') {
            version = log.version
        }

        for (const run of log.runs) {
            const category = normalizeCategory(run?.automationDetails?.id);

            if (!category) {
                throw new Error(`SARIF input #${index + 1} has a run without automationDetails.id.`)
            }

            if (seenCategories.has(category)) {
                throw new Error(`Duplicate CodeQL SARIF category detected: ${category}`)
            }

            seenCategories.add(category);
            runs.push(run)
        }
    }

    if (Array.isArray(expectedLanguages) && expectedLanguages.length > 0) {
        const expected = expectedLanguages.map(lang => normalizeCategory(`/language:${lang}`)),
              missing  = expected.filter(category => !seenCategories.has(category));

        if (missing.length > 0) {
            throw new Error(`Missing expected CodeQL SARIF category/categories: ${missing.join(', ')}`)
        }
    }

    return {
        $schema   : schema  || DEFAULT_SCHEMA,
        categories: [...seenCategories],
        runs,
        version   : version || DEFAULT_VERSION
    }
}

/**
 * @summary Reads all `.sarif` files under `inputDir`, merges their runs, and writes `outputFile`.
 * @param {String}   inputDir
 * @param {String}   outputFile
 * @param {Object}   [options={}]
 * @param {String[]} [options.expectedLanguages]
 * @returns {{categories: String[], inputCount: Number, outputFile: String, runCount: Number}}
 */
export function mergeSarifDirectory(inputDir, outputFile, {expectedLanguages} = {}) {
    const sarifFiles = findSarifFiles(inputDir);

    if (sarifFiles.length === 0) {
        throw new Error(`No .sarif files found under ${inputDir}.`)
    }

    const parsed   = sarifFiles.map(file => JSON.parse(readFileSync(file, 'utf8'))),
          merged   = mergeSarifLogs(parsed, {expectedLanguages}),
          resolved = resolve(outputFile);

    mkdirSync(dirname(resolved), {recursive: true});
    writeFileSync(resolved, JSON.stringify({
        $schema: merged.$schema,
        version: merged.version,
        runs   : merged.runs
    }));

    return {
        categories: merged.categories,
        inputCount: sarifFiles.length,
        outputFile: resolved,
        runCount  : merged.runs.length
    }
}

function main() {
    const [inputDir, outputFile] = process.argv.slice(2);

    if (!inputDir || !outputFile) {
        console.error('Usage: node merge-codeql-sarif.mjs <inputDir> <outputFile>');
        process.exit(2)
    }

    const rawExpected       = process.env.EXPECTED_LANGUAGES,
          expectedLanguages = rawExpected ? JSON.parse(rawExpected) : undefined,
          result            = mergeSarifDirectory(inputDir, outputFile, {expectedLanguages});

    console.log(`Merged ${result.runCount} CodeQL SARIF run(s) from ${result.inputCount} file(s): ${result.categories.join(', ')} -> ${result.outputFile}`)
}

const isMain = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
isMain && main();
