/*
 * Copyright (C) 2023-2026  Yomitan Authors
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

import {expect, test} from 'vitest';
import {JSDOM} from 'jsdom';
import {dictionaryFormLemma} from '../ext/js/display/study-word-forms.js';

test('require a unique dictionary base without competing forms', () => {
    const {document} = new JSDOM().window;
    const entry = document.createElement('section');
    const strip = document.createElement('span');
    strip.dataset.studyMetaRole = 'forms';
    entry.append(strip);
    /**
     * @param {string} name
     * @param {string} value
     */
    const add = (name, value) => {
        const row = document.createElement('span');
        row.className = 'study-form-item';
        row.innerHTML = '<span class="study-form-label"></span><strong></strong>';
        if (row.firstChild) { row.firstChild.textContent = name + '：'; }
        if (row.lastChild) { row.lastChild.textContent = value; }
        strip.append(row);
    };
    expect(dictionaryFormLemma(entry, 'remembered', 'remembered')).toBe('remembered');
    add('原形', 'remember');
    add('past. 过去式 / p.p. 过去分词', 'remembered');
    expect(dictionaryFormLemma(entry, 'Remembered', 'remembered')).toBe('remember');
    expect(dictionaryFormLemma(entry, 'remembered it', 'remembered it')).toBe('remembered it');
    add('原形', 'other');
    expect(dictionaryFormLemma(entry, 'remembered', 'remembered')).toBe('remembered');
    strip.replaceChildren();
    add('原形', 'see');
    add('过去式', 'sawed');
    expect(dictionaryFormLemma(entry, 'saw', 'saw')).toBe('saw');
});
