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

import {expect, test, vi} from 'vitest';
import {builtinEnvironments} from 'vitest/environments';
import {confirmTranslation} from '../ext/js/study/translation-confirm.js';

/** @typedef {import('../ext/js/study/youtube-reader.js').ReaderView} ReaderView */

test('translates the full track forward then back, keeps progress on cancel, and confirms the model only once', async () => {
    const env = await builtinEnvironments.jsdom.setup(global, {jsdom: {url: 'https://www.youtube.com/watch?v=abcdefghijk', html: '<div id="movie_player"><video></video></div><div id="secondary-inner"></div>'}});
    const {YoutubeReader} = await import('../ext/js/study/youtube-reader.js');
    const cues = Array.from({length: 20}, (_, i) => ({tStartMs: i * 1000, dDurationMs: 1000, segs: [{utf8: `Sentence number ${i}.`}]}));
    vi.stubGlobal('fetch', async () => ({ok: true, text: async () => JSON.stringify({events: cues})}));
    vi.stubGlobal('chrome', {runtime: {getURL: (/** @type {string} */ p) => `chrome-extension://test/${p}`}});
    /** @type {string[][]} */
    const batches = [];
    /** @type {(() => void)|undefined} */
    let release;
    /** @type {Promise<void>} */
    const blocked = new Promise((resolve) => { release = resolve; });
    const reader = new YoutubeReader({prefs: {merge: false, engine: 'model'},
        call: async (action, data) => {
            if (action === 'subtitleSettings') { return {model: 'test-model', effort: 'low'}; }
            if (action === 'subtitleTranslate') {
                batches.push(/** @type {{items: {id: string}[]}} */ (data).items.map((item) => item.id));
                if (batches.length === 2) { await blocked; }
                return {items: /** @type {{items: {id: string}[]}} */ (data).items.map((item) => ({id: item.id, translation: `译文 ${item.id}`}))};
            }
            return true;
        }});
    try {
        reader.rememberRequest('https://www.youtube.com/api/timedtext?v=abcdefghijk&lang=en'); reader.start();
        await vi.waitFor(() => expect(reader.session?.cues.length).toBe(20));
        const session = /** @type {import('../ext/js/study/subtitle-session.js').SubtitleSession} */ (reader.session);
        /** @type {HTMLVideoElement} */ (document.querySelector('video')).currentTime = 10;
        // eslint-disable-next-line no-underscore-dangle
        const run = reader._translate(false, true);
        const prompt = await vi.waitFor(() => {
            const element = document.querySelector('.study-translation-confirm');
            expect(element?.textContent).toContain('全文 20 句，大约消耗');
            return element;
        });
        const otherApproval = confirmTranslation('另一个翻译任务。');
        /** @type {HTMLButtonElement|null} */ (prompt?.querySelector('button'))?.click();
        expect(await otherApproval).toBe(false);
        await vi.waitFor(() => expect(batches.length).toBe(2));
        // eslint-disable-next-line no-underscore-dangle
        /** @type {ReaderView} */ (reader._view).cancel.click();
        /** @type {() => void} */ (release)();
        await run;
        expect(session.progress().translated).toBe(8);
        const translate = /** @type {HTMLButtonElement|null} */ (document.querySelector('.r-translate'));
        translate?.click();
        await vi.waitFor(() => {
            expect(session.progress().translated).toBe(20);
            expect(translate?.disabled).toBe(false);
        });
        expect(session.progress().translated).toBe(20);
        expect(batches[0]).toEqual(session.cues.slice(10, 18).map((c) => c.id));
        expect(batches.at(-1)).toEqual(session.cues.slice(6, 10).map((c) => c.id));
        // eslint-disable-next-line no-underscore-dangle
        expect(/** @type {ReaderView} */ (reader._view).progress.textContent).toBe('已翻译 20/20');
        expect(document.querySelector('.study-translation-confirm')).toBeNull();
    } finally {
        /** @type {() => void} */ (release)();
        // eslint-disable-next-line no-underscore-dangle
        reader._reset();
        vi.unstubAllGlobals();
        await env.teardown(global);
    }
});
