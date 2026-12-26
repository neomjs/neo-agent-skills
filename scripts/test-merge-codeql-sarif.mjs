#!/usr/bin/env node
/**
 * @summary Unit tests for `scripts/merge-codeql-sarif.mjs`: multi-language SARIF merging and validation gates.
 *
 * Run: `node --test scripts/test-merge-codeql-sarif.mjs` or `node scripts/test-merge-codeql-sarif.mjs`
 */

import assert                                                    from 'node:assert/strict';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir}                                                  from 'node:os';
import {join}                                                    from 'node:path';
import {describe, it}                                            from 'node:test';
import {mergeSarifDirectory, mergeSarifLogs, normalizeCategory}  from './merge-codeql-sarif.mjs';

const sampleSarif = (category, toolName = 'CodeQL') => ({
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs   : [{
        automationDetails: {id: category},
        results          : [],
        tool             : {driver: {name: toolName}}
    }]
});

describe('merge-codeql-sarif', () => {
    it('normalizeCategory appends a trailing slash when absent', () => {
        assert.equal(normalizeCategory('/language:actions'), '/language:actions/');
        assert.equal(normalizeCategory('/language:javascript-typescript/'), '/language:javascript-typescript/');
        assert.equal(normalizeCategory(''), '')
    });

    it('merges multi-language SARIF logs preserving unique categories', () => {
        const merged = mergeSarifLogs(
            [sampleSarif('/language:actions/'), sampleSarif('/language:javascript-typescript/')],
            {expectedLanguages: ['javascript-typescript', 'actions']}
        );

        assert.equal(merged.version, '2.1.0');
        assert.equal(merged.runs.length, 2);
        assert.deepEqual(merged.categories, ['/language:actions/', '/language:javascript-typescript/'])
    });

    it('merges staged artifact directory into one SARIF file on disk', t => {
        const root = mkdtempSync(join(tmpdir(), 'neo-codeql-merge-'));
        t.after(() => rmSync(root, {force: true, recursive: true}));

        const actionsDir = join(root, 'codeql-sarif-actions'),
              jsDir      = join(root, 'codeql-sarif-javascript-typescript'),
              outputFile = join(root, 'out', 'codeql-combined.sarif');

        mkdirSync(actionsDir, {recursive: true});
        mkdirSync(jsDir, {recursive: true});
        writeFileSync(join(actionsDir, 'upload.sarif'), JSON.stringify(sampleSarif('/language:actions/')));
        writeFileSync(join(jsDir, 'upload.sarif'), JSON.stringify(sampleSarif('/language:javascript-typescript/')));

        const summary = mergeSarifDirectory(root, outputFile, {expectedLanguages: ['javascript-typescript', 'actions']}),
              written = JSON.parse(readFileSync(outputFile, 'utf8'));

        assert.equal(summary.inputCount, 2);
        assert.equal(summary.runCount, 2);
        assert.deepEqual(summary.categories, ['/language:actions/', '/language:javascript-typescript/']);
        assert.equal(written.version, '2.1.0');
        assert.equal(written.runs.length, 2);
        assert.equal(written.runs[0].automationDetails.id, '/language:actions/');
        assert.equal(written.runs[1].automationDetails.id, '/language:javascript-typescript/')
    });

    it('rejects missing expected language category', () => {
        assert.throws(
            () => mergeSarifLogs([sampleSarif('/language:actions/')], {expectedLanguages: ['javascript-typescript', 'actions']}),
            /Missing expected CodeQL SARIF category\/categories: \/language:javascript-typescript\//
        )
    });

    it('rejects duplicate categories across runs', () => {
        assert.throws(
            () => mergeSarifLogs([sampleSarif('/language:actions/'), sampleSarif('/language:actions')]),
            /Duplicate CodeQL SARIF category detected: \/language:actions\//
        )
    });

    it('rejects runs missing automationDetails.id', () => {
        assert.throws(
            () => mergeSarifLogs([{version: '2.1.0', runs: [{results: [], tool: {driver: {name: 'CodeQL'}}}]}]),
            /without automationDetails\.id/
        )
    });

    it('rejects an empty input directory', t => {
        const root = mkdtempSync(join(tmpdir(), 'neo-codeql-empty-'));
        t.after(() => rmSync(root, {force: true, recursive: true}));

        assert.throws(
            () => mergeSarifDirectory(root, join(root, 'combined.sarif')),
            /No \.sarif files found/
        )
    })
});
