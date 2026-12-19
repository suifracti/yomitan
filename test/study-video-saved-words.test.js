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
import {prepareStudyService, StudyService} from '../ext/js/study/study-service.js';
import {WORD_STATUS_KEY} from '../ext/js/study/study-data.js';
import {VIDEO_STATE_KEY} from '../ext/js/study/subtitle-prefs.js';

test('explains saved video words, opens uncarded words for card selection, and reports a saved summary clearly', async () => {
    const env = await builtinEnvironments.jsdom.setup(global, {jsdom: {html: '<div id="movie_player"><video></video></div><div id="secondary-inner"></div>', url: 'https://www.youtube.com/watch?v=abcdefghijk'}});
    const {YoutubeReader} = await import('../ext/js/study/youtube-reader.js');
    const {youtubeStudyContext} = await import('../ext/js/study/youtube-study-context.js');
    const sentence = 'A successful project needs patient work from the whole team.';
    vi.stubGlobal('chrome', {
        runtime: {getURL: (/** @type {string} */ p) => `chrome-extension://test/${p}`},
        storage: {local: {get: async () => ({}), set: async () => {}}, onChanged: {addListener() {}, removeListener() {}}},
    });
    // A lecturer repeats the same sentence. The learner saved the second occurrence.
    const events = [0, 24500].map((tStartMs) => ({tStartMs, dDurationMs: 4000, segs: [{utf8: sentence}]}));
    vi.stubGlobal('fetch', async () => ({ok: true, text: async () => JSON.stringify({events})}));
    let opened;
    const open = vi.fn(
        /**
         * @param {Range} range
         * @param {boolean|'audio'} [panel]
         * @param {string} [recordId]
         * @returns {Promise<void>}
         */ async (range, panel, recordId) => {
            opened = {text: range.toString(), panel, recordId, at: youtubeStudyContext.read(range)?.videoTime};
        },
    );
    youtubeStudyContext.openCard = open;
    const savedItems = [
        {id: '1'.repeat(32), word: 'successful', sentence, videoTime: 24, cards: 0, sense: {gloss: '成功的'}},
        {id: '2'.repeat(32), word: 'project', sentence, videoTime: 0, cards: 2},
        {id: '3'.repeat(32), word: 'successful', sentence, videoTime: 24, cards: 1, sense: {gloss: '有成效的'}},
    ];
    const call = vi.fn(
        /**
         * @param {string} action
         * @param {object & {cue?: {videoTime: number}}} [data]
         * @returns {Promise<object>}
         */ async (action, data) => {
            if (action === 'libraryVideoWords') {
                const cue = data?.cue;
                if (!cue) { return {items: savedItems}; }
                const translation = ['项目要成功，团队得一起耐心投入。', '有成效的项目离不开全队耐心协作。'];
                return {items: savedItems.filter(({videoTime}) => cue.videoTime === videoTime)
                    .map((item, i) => (cue.videoTime === 24 ? {...item, translation: translation[i]} : item))};
            }
            return {words: 2, cards: 2, openUrl: 'obsidian://open?vault=test&file=summary'};
        },
    );
    const reader = new YoutubeReader({prefs: {merge: false}, call});
    try {
        reader.rememberRequest('https://www.youtube.com/api/timedtext?v=abcdefghijk&lang=en'); reader.start();
        await vi.waitFor(() => expect(reader.session?.cues.length).toBe(2));
        expect(call.mock.calls.filter(([action]) => action === 'libraryVideoWords')).toEqual([]);
        const toggles = /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('[data-cue-notes]'));
        toggles[1].click();
        await vi.waitFor(() => expect(document.querySelectorAll('.r-cue-notes button')).toHaveLength(2));
        expect(call).toHaveBeenCalledWith('libraryVideoWords', {mediaKey: 'youtube:abcdefghijk', cue: {sentence, videoTime: 24}});
        const recordedNotes = /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('.r-cue-notes button'));
        expect([...recordedNotes].map(({textContent}) => textContent)).toEqual(['successful · 成功的', 'successful · 有成效的']);
        recordedNotes[1].click();
        expect(call).toHaveBeenLastCalledWith('openStudyRecord', {id: '3'.repeat(32), word: 'successful', sentence, openPanel: false});
        toggles[1].click();
        expect(document.querySelector('.r-cue-notes')).toBeNull();
        const words = /** @type {HTMLButtonElement} */ (document.querySelector('[data-tab=words]'));
        words.click();
        const savedPanel = /** @type {HTMLElement} */ (document.querySelector('#study-yt-reader .r-words'));
        expect(words.textContent).toBe('我在这个视频记的词');
        await vi.waitFor(() => expect(savedPanel.textContent).toContain('已制 2 张卡'));
        expect(savedPanel.textContent).toContain('点单词看原记录，点时间回到那一刻。');
        const savedNotes = /** @type {NodeListOf<HTMLButtonElement>} */ (savedPanel.querySelectorAll('button.r-word-text'));
        expect([...savedNotes].map(({textContent}) => textContent)).toEqual(['successful', 'project', 'successful']);
        savedNotes[2].click();
        expect(call).toHaveBeenLastCalledWith('openStudyRecord', {id: '3'.repeat(32), word: 'successful', sentence, openPanel: false});
        expect(open).not.toHaveBeenCalled();
        /** @type {HTMLButtonElement} */ (savedPanel.querySelector('[data-review-source]')).click();
        expect(call).toHaveBeenCalledWith('openPageLibrary', {mediaKey: 'youtube:abcdefghijk'});
        expect(savedPanel.textContent).toContain('还没制卡'); expect(savedPanel.textContent).toContain('已制 2 张卡');
        expect(savedPanel.textContent).not.toContain('—');
        /** @type {HTMLElement} */ (savedPanel.querySelector('[data-saved-card]')).click(); await Promise.resolve();
        expect(open).toHaveBeenCalledOnce();
        expect(opened).toEqual({text: 'successful', panel: true, at: 24.5, recordId: '1'.repeat(32)});
        expect(savedPanel.textContent).toContain('暂时没有：至少要有一个还在学的词出现在字幕里');
        const captions = /** @type {HTMLButtonElement} */ (document.querySelector('[data-tab=captions]'));
        captions.click();
        const search = /** @type {HTMLInputElement} */ (document.querySelector('.r-search input'));
        search.value = 'unrelated line';
        search.dispatchEvent(new Event('input'));
        expect(document.querySelectorAll('.r-list .r-cue')).toHaveLength(0);
        words.click();
        await vi.waitFor(() => expect(savedPanel.querySelector('[data-listen-saved]')).not.toBeNull());
        const video = /** @type {HTMLVideoElement} */ (document.querySelector('video'));
        const play = vi.spyOn(video, 'play').mockResolvedValue();
        const pause = vi.spyOn(video, 'pause').mockImplementation(() => {});
        const translate = vi.spyOn(reader, '_autoTranslate');
        const progress = vi.spyOn(reader, '_saveProgress');
        /** @type {HTMLButtonElement} */ (savedPanel.querySelector('[data-listen-saved]')).click();
        const practice = /** @type {HTMLElement} */ (document.querySelector('.r-listen-practice'));
        expect(savedPanel.hidden).toBe(true);
        expect(practice.textContent).not.toContain(sentence);
        expect(practice.querySelector('[data-listen-note]')).toBeNull();
        video.playbackRate = 1.5;
        /** @type {HTMLButtonElement} */ (practice.querySelector('[data-listen-play]')).click();
        expect(play).toHaveBeenCalledOnce();
        expect(video.currentTime).toBe(24.5);
        expect(video.playbackRate).toBe(1.5);
        video.currentTime = 28.5;
        video.dispatchEvent(new Event('timeupdate'));
        expect(pause).toHaveBeenCalledOnce();
        video.currentTime = 0;
        expect(reader.captionShortcut('s', true)).toBe(true);
        expect(practice.isConnected).toBe(true);
        expect(video.currentTime).toBe(24.5);
        expect(video.playbackRate).toBe(0.75);
        video.currentTime = 28.5;
        video.dispatchEvent(new Event('timeupdate'));
        expect(video.playbackRate).toBe(1.5);
        expect(practice.textContent).toContain('慢速回听');
        expect(translate).not.toHaveBeenCalled();
        expect(progress).not.toHaveBeenCalled();
        expect(practice.textContent).not.toContain(sentence);
        expect(call.mock.calls.filter(([, request]) => request?.cue)).toHaveLength(1);
        const dictation = /** @type {HTMLInputElement} */ (practice.querySelector('.r-listen-dictation input'));
        const reveal = /** @type {HTMLButtonElement} */ (practice.querySelector('[data-listen-reveal]'));
        expect(reveal.textContent).toBe('看原句');
        dictation.value = sentence.replace('patient', 'patience');
        dictation.dispatchEvent(new Event('input'));
        expect(reveal.textContent).toBe('核对听写');
        reveal.click();
        expect(practice.querySelector('.r-listen-written mark')?.textContent).toBe('patience');
        expect(practice.querySelector('[data-listen-miss]')?.getAttribute('aria-pressed')).toBe('false');
        expect(practice.textContent).toContain(sentence);
        await vi.waitFor(() => expect(practice.querySelector('.r-listen-answer')?.textContent)
            .toBe(`${sentence}\n项目要成功，团队得一起耐心投入。\n有成效的项目离不开全队耐心协作。`));
        expect(practice.querySelector('.r-listen-answer mark')?.textContent).toBe('patient');
        expect(call.mock.calls.filter(([, request]) => request?.cue)).toHaveLength(2);
        const notes = [...practice.querySelectorAll('button[data-listen-note]')];
        expect(notes.map((button) => button.textContent)).toEqual(['继续学习：successful · 成功的', '继续学习：successful · 有成效的']);
        /** @type {HTMLButtonElement} */ (notes[1]).click();
        expect(call).toHaveBeenLastCalledWith('openStudyRecord', {id: '3'.repeat(32), word: 'successful', sentence, openPanel: false});
        const miss = /** @type {HTMLButtonElement} */ (practice.querySelector('[data-listen-miss]'));
        miss.click();
        expect(miss.getAttribute('aria-pressed')).toBe('true');
        const next = /** @type {HTMLButtonElement} */ (practice.querySelector('[data-listen-next]'));
        next.click();
        expect(dictation.value).toBe('');
        expect(reveal.textContent).toBe('看原句');
        expect(practice.querySelector('.r-listen-written')?.textContent).toBe('');
        expect(practice.textContent).not.toContain(sentence);
        expect(practice.querySelector('[data-listen-note]')).toBeNull();
        const playSentence = /** @type {HTMLButtonElement} */ (practice.querySelector('[data-listen-play]'));
        /** @type {HTMLButtonElement} */ (practice.querySelector('[data-listen-slow]')).click();
        expect(video.currentTime).toBe(0);
        expect(video.playbackRate).toBe(0.75);
        expect(miss.getAttribute('aria-pressed')).toBe('false');
        reader.session?.acceptTranslation(reader.session.cues[0].id, '这一处旧桥没有笔记译文，保留字幕译文。');
        /** @type {HTMLButtonElement} */ (practice.querySelector('[data-listen-reveal]')).click();
        await Promise.resolve();
        expect(practice.querySelector('.r-listen-answer')?.textContent)
            .toBe(`${sentence}\n这一处旧桥没有笔记译文，保留字幕译文。`);
        next.click();
        expect(video.playbackRate).toBe(1.5);
        const retry = /** @type {HTMLButtonElement} */ (practice.querySelector('[data-listen-retry]'));
        expect(retry.textContent).toBe('重听这 1 句');
        retry.click();
        expect(practice.textContent).toContain('重听没听清的 · 1/1');
        expect(practice.textContent).not.toContain(sentence);
        playSentence.click();
        expect(video.currentTime).toBe(24.5);
        miss.click();
        miss.click();
        next.click();
        expect(retry.hidden).toBe(true);
        reader.setOffset(500, false);
        expect(document.querySelector('.r-listen-practice')).toBeNull();
        expect(savedPanel.hidden).toBe(false);
        captions.click();
        expect(search.value).toBe('unrelated line');
        expect(document.querySelectorAll('.r-list .r-cue')).toHaveLength(0);
        words.click();
        await vi.waitFor(() => expect(savedPanel.querySelector('[data-listen-saved]')).not.toBeNull());
        await reader.writeSummary();
        expect(/** @type {HTMLElement} */ (savedPanel.querySelector('.r-summary')).textContent).toContain('已保存 · 打开笔记 ↗');
    } finally {
        // eslint-disable-next-line no-underscore-dangle
        reader._reset();
        youtubeStudyContext.openCard = null;
        vi.unstubAllGlobals();
        await env.teardown(global);
    }
});

test('confirmed card creation updates the open video word list even when word status has not changed', async () => {
    const url = 'https://www.youtube.com/watch?v=abcdefghijk';
    const sentence = 'Our successful project brought meaningful changes across the whole region.';
    const entry = {word: 'successful', sentence, videoTime: 0, url};
    const id = '7'.repeat(32);
    const env = await builtinEnvironments.jsdom.setup(global, {jsdom: {
        html: '<div id="movie_player"><video></video></div><div id="secondary-inner"></div>', url,
    }});
    const {YoutubeReader} = await import('../ext/js/study/youtube-reader.js');
    /** @typedef {{id: string, url?: string, tab?: {id: number, url: string}}} VideoUpdateSender */
    /** @typedef {(message: unknown, sender: VideoUpdateSender, reply: (value: unknown) => void) => boolean} VideoUpdateListener */
    /** @type {VideoUpdateListener[]} */
    const listeners = [];
    const notify = vi.fn(async (/** @type {number} */ tabId, /** @type {unknown} */ message) => {
        if (tabId === 41) {
            for (const listener of listeners.slice(1)) { listener(message, {id: 'test'}, () => {}); }
        }
    });
    vi.stubGlobal('chrome', {
        runtime: {
            id: 'test',
            getURL: (/** @type {string} */ path) => `chrome-extension://test/${path}`,
            onMessage: {addListener: (/** @type {VideoUpdateListener} */ listener) => { listeners.push(listener); }},
        },
        tabs: {sendMessage: notify},
        storage: {local: {get: async () => ({[WORD_STATUS_KEY]: {words: {successful: 'learning'}}}), set: async () => {}},
            onChanged: {addListener() {}, removeListener() {}}},
    });
    const events = [{tStartMs: 0, dDurationMs: 4000, segs: [{utf8: sentence}]}];
    vi.stubGlobal('fetch', async () => ({ok: true, text: async () => JSON.stringify({events})}));
    let count = 0;
    const handle = vi.spyOn(StudyService.prototype, 'handle').mockImplementation(async (action) => {
        if (action !== 'libraryCardsAdd') { throw new Error('Unexpected action'); }
        count = 1;
        return {id, vaultSaved: true, entry};
    });
    let reads = 0;
    let finishOldRead = () => {};
    const words = async (/** @type {string} */ action) => {
        if (action !== 'libraryVideoWords') { return null; }
        const snapshot = {items: [{...entry, id, cards: count}], cardContexts: count ? [{word: entry.word, sentence}] : []};
        if (++reads === 2) {
            await new Promise((resolve) => { finishOldRead = () => resolve(null); });
        }
        return snapshot;
    };
    const reader = new YoutubeReader({prefs: {merge: false}, call: words});
    try {
        prepareStudyService();
        reader.rememberRequest('https://www.youtube.com/api/timedtext?v=abcdefghijk&lang=en');
        reader.start();
        await vi.waitFor(() => expect(reader.session?.cues.length).toBe(1));
        const tab = /** @type {HTMLButtonElement} */ (document.querySelector('[data-tab=words]'));
        tab.click();
        await vi.waitFor(() => expect(document.querySelector('.r-word-meta')?.textContent).toContain('还没制卡'));
        expect(document.querySelector('[data-recommend-card]')).not.toBeNull();
        tab.click();
        const answer = /** @type {unknown} */ (await new Promise((resolve) => {
            listeners[0]({studyAction: 'libraryCardsAdd', data: {id}}, {id: 'test', url: 'chrome-extension://test/popup.html', tab: {id: 41, url}}, resolve);
        }));
        expect(answer).toMatchObject({ok: true, value: {id, vaultSaved: true}});
        expect(notify).toHaveBeenCalledWith(41, {studyVideoNotesChanged: true});
        await vi.waitFor(() => expect(document.querySelector('.r-word-meta')?.textContent).toContain('已制 1 张卡'));
        finishOldRead();
        await new Promise((resolve) => { setTimeout(resolve, 0); });
        expect(document.querySelector('[data-recommend-card]')).toBeNull();
        expect(reads).toBe(3);
    } finally {
        reader.setPrefs({...reader.prefs, enabled: false});
        handle.mockRestore();
        vi.unstubAllGlobals();
        await env.teardown(global);
    }
});

test('a library video handoff keeps the saved occurrence and can prepare a full round in order', async () => {
    const url = 'https://www.youtube.com/watch?v=abcdefghijk';
    const id = '4'.repeat(32);
    const sentence = 'A successful project needs patient work from the whole team.';
    const record = {id, vaultSaved: true, entry: {url: `${url}&t=25s`, videoTime: 25, sentence, word: 'successful', language: 'en'}};
    const env = await builtinEnvironments.jsdom.setup(global, {jsdom: {html: '<div id="movie_player"><video></video></div><div id="secondary-inner"></div>', url}});
    const {YoutubeReader} = await import('../ext/js/study/youtube-reader.js');
    /** @type {Map<string, unknown>} */
    const session = new Map();
    const update = vi.fn();
    /** @typedef {{id: string, url: string, frameId?: number, tab?: {id: number, url: string}}} ListeningSender */
    /** @typedef {(message: unknown, sender: ListeningSender, reply: (value: unknown) => void) => boolean} ListeningReceiver */
    /** @type {ListeningReceiver} */
    let receive;
    vi.stubGlobal('chrome', {
        runtime: {id: 'test',
            getURL: (/** @type {string} */ path) => `chrome-extension://test/${path}`,
            onMessage: {addListener: (/** @type {ListeningReceiver} */ fn) => { receive ??= fn; }},
            sendMessage: (/** @type {unknown} */ message) => new Promise((resolve) => { receive(message, sender, resolve); })},
        tabs: {create: async () => ({id: 41}), update},
        storage: {
            local: {
                get: async () => ({[VIDEO_STATE_KEY]: {'youtube:abcdefghijk': {offsetMs: 1000, trackKey: 'en|'}}}),
                set: async () => {},
            },
            session: {
                get: async (/** @type {string} */ key) => ({[key]: session.get(key)}),
                set: async (/** @type {Record<string, unknown>} */ values) => { for (const [key, value] of Object.entries(values)) { session.set(key, value); } },
                remove: async (/** @type {string} */ key) => { session.delete(key); },
            },
            onChanged: {addListener() {}, removeListener() {}},
        },
    });
    const handle = vi.spyOn(StudyService.prototype, 'handle').mockImplementation(async (action) => {
        if (action === 'libraryRead') { return {items: [{id, record}]}; }
        return {items: [
            {id, word: 'successful', sentence, videoTime: 25},
            {id: '5'.repeat(32), word: 'project', sentence, videoTime: 1},
            {id: '6'.repeat(32), word: 'missing', sentence: 'A sentence from the old subtitle.', videoTime: 8},
        ]};
    });
    const events = [0, 24500].map((tStartMs) => ({tStartMs, dDurationMs: 4000, segs: [{utf8: sentence}]}));
    vi.stubGlobal('fetch', async () => ({ok: true, text: async () => JSON.stringify({events})}));
    const sender = {id: 'test', frameId: 0, url, tab: {id: 41, url}};
    /**
     * @param {string} studyAction
     * @param {ListeningSender} from
     * @param {unknown} data
     * @returns {Promise<unknown>}
     */
    function request(studyAction, from, data = null) {
        return new Promise((resolve) => { receive({studyAction, data}, from, resolve); });
    }
    /** @type {import('../ext/js/study/study-client.js').studyCall} */
    const call = async (action) => {
        if (action !== 'claimVideoListening') { return []; }
        const reply = /** @type {{value?: unknown}} */ (await request(action, sender));
        return reply.value;
    };
    const reader = new YoutubeReader({prefs: {merge: false}, call});
    try {
        prepareStudyService();
        const libraryPage = {id: 'test', url: 'chrome-extension://test/study-library.html'};
        await request('openVideoListening', libraryPage, {id});
        expect(await request('claimVideoListening', sender)).toMatchObject({ok: true, value: [{id, supplementAudio: true}]});
        await request('openVideoListening', libraryPage, {id, wholeVideo: true});
        expect(handle).toHaveBeenCalledWith('libraryVideoWords', {mediaKey: 'youtube:abcdefghijk', sourceUrl: url});
        expect(update).toHaveBeenCalledWith(41, {url});
        const otherVideo = 'https://www.youtube.com/watch?v=01234567890';
        expect(await request('claimVideoListening', {...sender, url: otherVideo, tab: {...sender.tab, url: otherVideo}})).toEqual({ok: true, value: null});
        expect(await request('claimVideoListening', {...sender, tab: {...sender.tab, id: 42}})).toEqual({ok: true, value: null});
        const video = /** @type {HTMLVideoElement} */ (document.querySelector('video'));
        const play = vi.spyOn(video, 'play').mockResolvedValue();
        vi.spyOn(video, 'pause').mockImplementation(() => {});
        reader.rememberRequest('https://www.youtube.com/api/timedtext?v=abcdefghijk&lang=en');
        reader.start();
        await vi.waitFor(() => expect(document.querySelector('.r-listen-practice strong')?.textContent).toContain('1/2'));
        expect(session.size).toBe(0);
        expect(play).not.toHaveBeenCalled();
        expect(document.querySelector('.r-listen-practice')?.textContent).not.toContain(sentence);
        /** @type {HTMLButtonElement} */ (document.querySelector('[data-listen-play]')).click();
        expect(video.currentTime).toBe(1);
        /** @type {HTMLButtonElement} */ (document.querySelector('[data-listen-next]')).click();
        /** @type {HTMLButtonElement} */ (document.querySelector('[data-listen-play]')).click();
        expect(video.currentTime).toBe(25.5);
        const {youtubeStudyContext} = await import('../ext/js/study/youtube-study-context.js');
        const open = vi.fn(
            /**
             * @param {Range} range
             * @param {boolean|'audio'} [panel]
             * @param {string} [recordId]
             * @returns {Promise<object>}
             */ async (range, panel, recordId) => {
                return {word: range.toString(), panel, recordId, at: youtubeStudyContext.read(range)?.videoTime};
            },
        );
        // The reader ignores the return value, but the test inspects it through the mock.
        /** @type {{openCard: ((range: Range, panel?: boolean|'audio', recordId?: string) => Promise<unknown>)|null}} */ (youtubeStudyContext).openCard = open;
        reader.setPrefs({...reader.prefs, enabled: false});
        await request('openVideoListening', libraryPage, {id});
        reader.setPrefs({...reader.prefs, enabled: true});
        await vi.waitFor(() => expect(document.querySelector('[data-listen-reveal]')).not.toBeNull());
        /** @type {HTMLButtonElement} */ (document.querySelector('[data-listen-reveal]')).click();
        const supplement = /** @type {HTMLButtonElement} */ (document.querySelector('[data-listen-audio]'));
        expect(supplement.textContent).toBe('补存原声');
        const plays = play.mock.calls.length;
        supplement.click();
        expect(await open.mock.results[0].value).toEqual({word: 'successful', panel: 'audio', recordId: id, at: 25.5});
        expect(play).toHaveBeenCalledTimes(plays);
        expect(document.querySelector('.r-listen-practice')).toBeNull();
        youtubeStudyContext.openCard = null;
    } finally {
        reader.setPrefs({...reader.prefs, enabled: false});
        handle.mockRestore();
        vi.unstubAllGlobals();
        await env.teardown(global);
    }
});

test('replays the exact saved range after switching between raw and merged subtitle rows', async () => {
    const env = await builtinEnvironments.jsdom.setup(global, {jsdom: {html: '<div id="movie_player"><video></video></div><div id="secondary-inner"></div>', url: 'https://www.youtube.com/watch?v=abcdefghijk'}});
    vi.stubGlobal('chrome', {
        runtime: {getURL: (/** @type {string} */ path) => `chrome-extension://test/${path}`},
        storage: {local: {get: async () => ({}), set: async () => {}}, onChanged: {addListener() {}, removeListener() {}}},
    });
    const events = [
        {tStartMs: 12300, dDurationMs: 1200, segs: [{utf8: 'We kept'}]},
        {tStartMs: 13600, dDurationMs: 900, segs: [{utf8: 'the window open.'}]},
    ];
    vi.stubGlobal('fetch', async () => ({ok: true, text: async () => JSON.stringify({events})}));
    const items = ['We kept', 'We kept the window open.', 'We kept the wrong window open.'].map((sentence, i) => ({
        id: String(i + 1).repeat(32), word: 'kept', sentence, videoTime: 12, cards: 0, supplementAudio: true,
    }));
    const {YoutubeReader} = await import('../ext/js/study/youtube-reader.js');
    const reader = new YoutubeReader({prefs: {merge: true}, call: async (action) => (action === 'libraryVideoWords' ? {items} : null)});
    const video = /** @type {HTMLVideoElement} */ (document.querySelector('video'));
    const pause = vi.spyOn(video, 'pause').mockImplementation(() => {});
    vi.spyOn(video, 'play').mockResolvedValue();
    const click = (/** @type {string} */ selector) => /** @type {HTMLButtonElement} */ (document.querySelector(selector)).click();
    const seek = (/** @type {number} */ second) => {
        video.currentTime = second;
        video.dispatchEvent(new Event('timeupdate'));
    };
    try {
        reader.rememberRequest('https://www.youtube.com/api/timedtext?v=abcdefghijk&lang=en');
        reader.start();
        await vi.waitFor(() => expect(reader.session?.cues.length).toBe(1));
        click('[data-tab=words]');
        await vi.waitFor(() => expect(document.querySelector('[data-listen-saved]')).not.toBeNull());
        click('[data-listen-saved]');
        expect(document.querySelector('.r-listen-practice strong')?.textContent).toContain('1/2');
        click('[data-listen-play]');
        expect(video.currentTime).toBe(12.3);
        seek(13.5);
        expect(pause).toHaveBeenCalledOnce();
        click('[data-listen-reveal]');
        expect(document.querySelector('.r-listen-answer')?.textContent).toBe('We kept');
        expect(document.querySelector('[data-listen-audio]')).toBeNull();

        reader.setPrefs({...reader.prefs, merge: false});
        expect(document.querySelector('.r-listen-practice')).toBeNull();
        click('[data-listen-saved]');
        click('[data-listen-next]');
        click('[data-listen-play]');
        expect(video.currentTime).toBe(12.3);
        seek(13.5);
        expect(pause).toHaveBeenCalledOnce();
        seek(14.5);
        expect(pause).toHaveBeenCalledTimes(2);
        click('[data-listen-reveal]');
        expect(document.querySelector('.r-listen-answer')?.textContent).toBe('We kept the window open.');
        expect(document.querySelector('[data-listen-audio]')).toBeNull();
    } finally {
        reader.setPrefs({...reader.prefs, enabled: false});
        vi.unstubAllGlobals();
        await env.teardown(global);
    }
});

test('an unsaved repeated caption can be dictated at its own time without a library request', async () => {
    const env = await builtinEnvironments.jsdom.setup(global, {jsdom: {html: '<div id="movie_player"><video></video></div><div id="secondary-inner"></div>', url: 'https://www.youtube.com/watch?v=abcdefghijk'}});
    const {YoutubeReader} = await import('../ext/js/study/youtube-reader.js');
    const sentence = 'A successful project needs patient work from the whole team.';
    vi.stubGlobal('chrome', {
        runtime: {getURL: (/** @type {string} */ p) => `chrome-extension://test/${p}`},
        storage: {local: {get: async () => ({}), set: async () => {}}, onChanged: {addListener() {}, removeListener() {}}},
    });
    // A lecturer repeats the same sentence. Neither occurrence has been saved.
    const events = [0, 24500].map((tStartMs) => ({tStartMs, dDurationMs: 4000, segs: [{utf8: sentence}]}));
    vi.stubGlobal('fetch', async () => ({ok: true, text: async () => JSON.stringify({events})}));

    const call = vi.fn(async () => ({}));
    const reader = new YoutubeReader({prefs: {merge: false}, call});
    try {
        const video = /** @type {HTMLVideoElement} */ (document.querySelector('video'));
        video.play = vi.fn(async () => {});
        video.pause = vi.fn();
        reader.rememberRequest('https://www.youtube.com/api/timedtext?v=abcdefghijk&lang=en');
        reader.start();
        await vi.waitFor(() => expect(reader.session?.cues.length).toBe(2));
        const buttons = document.querySelectorAll('[data-dictate-cue]');
        expect(buttons).toHaveLength(2);
        call.mockClear();
        /** @type {HTMLButtonElement} */ (buttons[1]).click();
        expect(reader.listening).toBe(true);
        expect(video.currentTime).toBeCloseTo(24.5);
        /** @type {HTMLButtonElement} */ (document.querySelector('[data-listen-reveal]')).click();
        expect(document.querySelector('.r-listen-answer')?.textContent).toBe(sentence);
        expect(document.querySelector('[data-listen-note]')).toBeNull();
        expect(call).not.toHaveBeenCalled();
    } finally {
        reader.setPrefs({...reader.prefs, enabled: false});
        vi.unstubAllGlobals();
        await env.teardown(global);
    }
});
