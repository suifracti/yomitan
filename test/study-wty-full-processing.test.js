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

// Full data/schema/formatter processing with a counting sink: no user DB and no IndexedDB acceptance claim.
import {test, expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {DictionaryImporter} from '../ext/js/dictionary/dictionary-importer.js';
import {DictionaryImporterMediaLoader} from './mocks/dictionary-importer-media-loader.js';
import {setupStubs} from './utilities/database.js';

setupStubs();
test('the entire bundled WTY validates and formats without missing resources', async () => {
    const data = Buffer.concat(['part1', 'part2'].map((part) => readFileSync(new URL(`../ext/data/study/wty-en-en.${part}`, import.meta.url))));
    let written = 0,
        /** @type {{importSuccess: boolean}|undefined} */ descriptor;
    const sink = {
        isPrepared: () => true,
        dictionaryExists: async () => false,
        addWithResult: async () => {
            /** @type {{result: number, onsuccess?: () => void}} */
            const request = {result: 1};
            setTimeout(() => request.onsuccess?.(), 0);
            return request;
        },
        bulkAdd: async (/** @type {string} */ store, /** @type {unknown[]} */ _entries, /** @type {number} */ _offset, /** @type {number} */ count) => {
            if (store === 'terms') {
                written += count;
            }
        },
        bulkUpdate: async (/** @type {string} */ _store, /** @type {{data: {importSuccess: boolean}}[]} */ updates) => {
            descriptor = updates[0].data;
        },
    };
    const importer = new DictionaryImporter(new DictionaryImporterMediaLoader());
    const result = await importer.importDictionary(/** @type {Parameters<DictionaryImporter['importDictionary']>[0]} */ (/** @type {unknown} */ (sink)), data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), {prefixWildcardsSupported: false, yomitanVersion: '26.10.8.1'});
    expect(result.errors).toEqual([]);
    expect(/** @type {import('dictionary-importer').Summary} */ (result.result).importSuccess).toBe(true);
    expect(written).toBe(1649109);
    expect(/** @type {{importSuccess: boolean}} */ (descriptor).importSuccess).toBe(true);
}, 300000);
