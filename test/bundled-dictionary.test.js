/*
 * Copyright (C) 2026  Yomitan Authors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import {parseJson} from '../ext/js/core/json.js';
import {readFileSync} from 'node:fs';
import Ajv from 'ajv';
import JSZip from 'jszip';
import {IDBFactory, IDBKeyRange} from 'fake-indexeddb';
import {test, expect, vi} from 'vitest';
import {DictionaryDatabase} from '../ext/js/dictionary/dictionary-database.js';
import {DictionaryImporter} from '../ext/js/dictionary/dictionary-importer.js';
import {DictionaryImporterMediaLoader} from './mocks/dictionary-importer-media-loader.js';
import {fetch, chrome} from './mocks/common.js';
import {setupStubs} from './utilities/database.js';

setupStubs();
vi.stubGlobal('fetch', fetch);
vi.stubGlobal('chrome', chrome);
vi.stubGlobal('IDBKeyRange', IDBKeyRange);

const archivePath = new URL('../ext/data/study/ecdict.zip', import.meta.url);
/**
 * @param {string} name
 * @returns {object}
 */
const readSchema = (name) => parseJson(readFileSync(new URL(`../ext/data/schemas/${name}`, import.meta.url), 'utf8'));
/** @typedef {[string, string, string, string, number, unknown[], number, string]} TermRow */
/**
 * @param {JSZip} zip
 * @param {string} name
 * @returns {Promise<string>}
 */
const readEntry = (zip, name) => /** @type {JSZip.JSZipObject} */ (zip.file(name)).async('string');

test('the actual bundled archive and every term bank pass official schemas', async () => {
    const zip = await JSZip.loadAsync(readFileSync(archivePath));
    const ajv = new Ajv({strict: false});
    const validateIndex = ajv.compile(readSchema('dictionary-index-schema.json'));
    const index = parseJson(await readEntry(zip, 'index.json'));
    expect(validateIndex(index), JSON.stringify(validateIndex.errors)).toBe(true);
    const validateTerms = ajv.compile(readSchema('dictionary-term-bank-v3-schema.json'));
    let count = 0;
    for (const name of Object.keys(zip.files).filter((n) => /^term_bank_\d+\.json$/.test(n))) {
        /** @type {TermRow[]} */
        const bank = parseJson(await readEntry(zip, name));
        expect(validateTerms(bank), `${name}: ${JSON.stringify(validateTerms.errors)}`).toBe(true);
        count += bank.length;
    }
    expect(count).toBe(770611);
}, 60000);

test('official importer accepts bundled metadata and English definitions can be queried', async () => {
    const archive = await JSZip.loadAsync(readFileSync(archivePath));
    const wanted = new Set(['ourselves', 'bank', 'account', 'run']);
    /** @type {TermRow[]} */
    const entries = [];
    for (const name of Object.keys(archive.files).filter((n) => /^term_bank_\d+\.json$/.test(n))) {
        /** @type {TermRow[]} */
        const bank = parseJson(await readEntry(archive, name));
        entries.push(...bank.filter((t) => wanted.has(t[0])));
    }
    expect(entries.length).toBe(4);
    const sample = new JSZip();
    sample.file('index.json', await readEntry(archive, 'index.json'));
    sample.file('term_bank_1.json', JSON.stringify(entries));
    vi.stubGlobal('indexedDB', new IDBFactory());
    const database = new DictionaryDatabase();
    await database.prepare();
    try {
        const importer = new DictionaryImporter(new DictionaryImporterMediaLoader());
        const {result, errors} = await importer.importDictionary(database, await sample.generateAsync({type: 'arraybuffer'}), {prefixWildcardsSupported: false, yomitanVersion: '26.10.7.1'});
        expect(errors).toEqual([]);
        expect(/** @type {import('dictionary-importer').Summary} */ (result).importSuccess).toBe(true);
        const terms = await database.findTermsBulk([entries[0][0]], new Set([(/** @type {import('dictionary-importer').Summary} */ (result)).title]), 'exact');
        expect(terms.length).toBeGreaterThan(0);
        expect(terms[0].definitions).toEqual(entries[0][5]);
    } finally {
        await database.close();
    }
}, 60000);
