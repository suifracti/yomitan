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

import {test, expect, vi} from 'vitest';
import {OptionsUtil} from '../ext/js/data/options-util.js';
import {fetch, chrome} from './mocks/common.js';

vi.stubGlobal('fetch', fetch);
vi.stubGlobal('chrome', chrome);
test('study default passes upstream schema and maps all existing fields', async () => {
    const util = new OptionsUtil();
    await util.prepare();
    const options = util.getDefault();
    util.validate(options);
    expect(options.profiles[0].options.general.language).toBe('en');
    expect(options.profiles[0].options.anki.noteGuiMode).toBe('edit');
    expect(options.profiles[0].options.anki.cardFormats[0].model).toBe('外语语境卡');
    expect(options.profiles[0].options.anki.cardFormats[0].fields.URL.value).toBe('{url-plain}');
    expect(Object.keys(options.profiles[0].options.anki.cardFormats[0].fields)).toEqual(['Word', 'Sentence', 'Definition', 'Source', 'URL', 'Audio', 'Image']);
    options.profiles[0].name = 'custom';
    options.profiles[0].options.anki.server = 'http://127.0.0.1:9999';
    const updated = await util.update(options);
    expect(updated.profiles[0].name).toBe('custom');
    expect(updated.profiles[0].options.anki.server).toBe('http://127.0.0.1:9999');
});
