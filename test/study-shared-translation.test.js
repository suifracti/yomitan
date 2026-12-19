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
import {StudyService} from '../ext/js/study/study-service.js';
import {readSubtitlePrefs, writeSubtitlePrefs} from '../ext/js/study/subtitle-prefs.js';
import {prepareParallelSentence} from '../ext/js/display/study-translation.js';

/** @typedef {import('../ext/js/study/youtube-reader.js').YoutubeReader} Reader */

test('migrates the old engine once and shares manual sentence translation with auto-loaded captions', async () => {
    const env = await builtinEnvironments.jsdom.setup(global, {jsdom: {url: 'https://www.youtube.com/watch?v=abcdefghijk', html: '<div id="movie_player"><video></video></div><div id="secondary-inner"></div>'}});
    const {YoutubeReader} = await import('../ext/js/study/youtube-reader.js');
    /** @type {{studySubtitlePrefs: {engine: string, autoTranslate: boolean}, studyTranslationPrefs?: object}} */
    const store = {studySubtitlePrefs: {engine: 'google', autoTranslate: false}};
    const local = {get: async () => ({...store}), set: async (/** @type {object} */ value) => /** @type {(target: object, source: object) => void} */ (Object.assign)(store, value)};
    const service = new StudyService(local);
    const sendMessage = async (/** @type {{studyAction: string, data: object}} */ {studyAction, data}) => {
        if (studyAction !== 'subtitlePrefsUpdate') { return {ok: false}; }
        return {ok: true, value: await service.handle('subtitlePrefsUpdate', data)};
    };
    vi.stubGlobal('chrome', {runtime: {getURL: (/** @type {string} */ path) => `chrome-extension://test/${path}`, sendMessage}, storage: {local, onChanged: {addListener() {}, removeListener() {}}}});
    vi.stubGlobal('fetch', async () => ({ok: true, text: async () => JSON.stringify({events: [{tStartMs: 0, dDurationMs: 3000, segs: [{utf8: 'A sentence for learning.'}]}]})}));
    /** @type {Reader|undefined} */
    let reader;
    let dispose;
    try {
        expect((await readSubtitlePrefs()).engine).toBe('google');
        expect(store.studyTranslationPrefs).toEqual({engine: 'google', autoTranslate: false});
        store.studySubtitlePrefs.engine = 'apple';
        expect((await readSubtitlePrefs()).engine).toBe('google');
        // The popup, video controls and settings may all start from the same snapshot.
        await Promise.all([writeSubtitlePrefs({engine: 'microsoft'}), writeSubtitlePrefs({overlay: false}), writeSubtitlePrefs({autoTranslate: true})]);
        expect(await readSubtitlePrefs()).toMatchObject({engine: 'microsoft', overlay: false, autoTranslate: true});
        await writeSubtitlePrefs({autoTranslate: false});
        reader = new YoutubeReader({prefs: {engine: 'microsoft', autoTranslate: false}});
        reader.rememberRequest('https://www.youtube.com/api/timedtext?v=abcdefghijk&lang=en');
        reader.start();
        await vi.waitFor(() => expect(/** @type {Reader} */ (reader).session?.cues.length).toBe(1));
        expect(/** @type {HTMLSelectElement} */ (document.querySelector('#study-yt-reader select[data-engine]')).value).toBe('microsoft');
        const source = document.createElement('div');
        source.innerHTML = '<p>A sentence for learning.</p><button data-study-translate-sentence>翻译本句</button>';
        document.body.append(source);
        const call = vi.fn(async (action) => (action === 'subtitleTranslate' ? {items: [{id: 'part-0', translation: '一句学习用的句子。'}]} : {}));
        dispose = prepareParallelSentence(source, {call, isCurrent: () => true, language: 'en'});
        await new Promise((resolve) => { setTimeout(resolve, 0); });
        expect(call).not.toHaveBeenCalled();
        /** @type {HTMLButtonElement} */ (source.querySelector('button')).click();
        await vi.waitFor(() => expect(source.dataset.studySegmentTranslation).toBe('一句学习用的句子。'));
        expect(call.mock.calls.some(([action]) => action === 'subtitleTranslate')).toBe(true);
    } finally {
        dispose?.();
        // eslint-disable-next-line no-underscore-dangle
        reader?._reset();
        vi.unstubAllGlobals();
        await env.teardown(global);
    }
});
