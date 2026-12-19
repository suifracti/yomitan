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

import {expect, test} from 'vitest';
import {previewWords} from '../ext/js/study/word-marks.js';

test('preview respects level, saved forms, repeated words and the preferred cue', () => {
    const cues = [{id: 'a', text: 'These rare telescopes vanished.'}, {id: 'b', text: 'A telescope appeared.'}];
    /** @type {Record<string, [number, number]>} */
    const levels = {these: [9, 0], rare: [3, 0], telescope: [5, 0], vanish: [0, 9000], appear: [0, 700]};
    const words = {vanish: {s: 'known'}};
    expect(previewWords(cues, words, levels, 'cet4', new Set(['b']))).toEqual([{word: 'telescope', cue: cues[1]}]);
    expect(previewWords(cues, {telescope: {s: 'ignored'}}, levels, 'gk', new Set())).toEqual([
        {word: 'rare', cue: cues[0]}, {word: 'vanished', cue: cues[0]},
    ]);
    expect(previewWords(cues, words, levels, 'ielts', new Set())).toEqual([]);
});
