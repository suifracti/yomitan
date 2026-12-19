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
import {deferPromise} from '../ext/js/core/utilities.js';

// Disable the study control stylesheet: jsdom cannot compute styles with its nested :has() selector.
const head = '<head><style id="study-ui-style"></style></head>';

test('level candidates exclude saved and function words, and page selection writes only unchecked words as known', async () => {
    const env = await builtinEnvironments.jsdom.setup(global, {jsdom: {html: head + '<p>We appreciate sophisticated architecture every day.</p>', url: 'https://example.test/article'}});
    /** @typedef {{studyAction: string, data: {known?: {add?: string[], remove?: string[]}}}} WordMessage */
    /** @type {WordMessage[]} */
    const calls = [];
    vi.stubGlobal('chrome', {runtime: {sendMessage: async (/** @type {WordMessage} */ message) => {
        calls.push(message);
        return {ok: true, value: message.studyAction === 'knownWords' ? {known: [], ignored: []} : true};
    }}});
    const {WordMarks} = await import('../ext/js/study/word-marks.js');
    const marks = new WordMarks();
    // eslint-disable-next-line no-underscore-dangle
    marks._encounters = false;
    // eslint-disable-next-line no-underscore-dangle
    marks._levels = {we: [1, 1], appreciate: [3, 2000], sophisticated: [6, 9000], architecture: [3, 4000]}; marks._glosses = {appreciate: '欣赏', sophisticated: '复杂的', architecture: '建筑'};
    // eslint-disable-next-line no-underscore-dangle
    marks._words = {architecture: {s: 'learning'}}; marks._highlights = {possible: /** @type {Highlight} */ (new Set()), learning: /** @type {Highlight} */ (new Set())};
    try {
        // eslint-disable-next-line no-underscore-dangle
        marks._mark(/** @type {Text} */ (/** @type {HTMLParagraphElement} */ (document.querySelector('p')).firstChild)); expect(marks.pageWords().map((r) => r.word)).toEqual(['appreciate', 'sophisticated']);
        await marks.openPageWords(); /** @type {HTMLInputElement} */ (document.querySelector('#study-page-words input')).checked = true;
        const done = /** @type {HTMLButtonElement} */ ([...document.querySelectorAll('#study-page-words button')].find((n) => n.textContent === '完成')); done.click();
        await vi.waitFor(() => expect(calls.some((c) => c.studyAction === 'knownWords' && c.data.known?.add?.includes('sophisticated'))).toBe(true));
        expect(calls.some((c) => c.studyAction === 'pageWordsSave')).toBe(false);
        /** @type {HTMLButtonElement} */ ([...document.querySelectorAll('[role=status] button')].find((b) => b.textContent === '撤销')).click();
        await vi.waitFor(() => expect(calls.some((c) => c.data.known?.remove?.includes('sophisticated'))).toBe(true));
        // eslint-disable-next-line no-underscore-dangle
        marks._words.sophisticated = {s: 'ignored'};
        // eslint-disable-next-line no-underscore-dangle
        marks._mark(/** @type {Text} */ (/** @type {HTMLParagraphElement} */ (document.querySelector('p')).firstChild));
        expect(marks.pageWords().map((r) => r.word)).toEqual(['appreciate']);
    } finally { vi.unstubAllGlobals(); await env.teardown(global); }
});

test('marked non-English blocks stay out of the page list and load no level table until English appears', async () => {
    const env = await builtinEnvironments.jsdom.setup(global, {jsdom: {
        html: `<html lang="fr">${head}<body><p>Une situation extraordinaire.</p></body></html>`,
        url: 'https://example.test/mixed',
    }});
    const fetch = vi.fn(async () => new Response(JSON.stringify({extraordinaire: [5, 9000], architecture: [3, 4000]})));
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('CSS', {highlights: new Map()});
    vi.stubGlobal('Highlight', Set);
    vi.stubGlobal('chrome', {
        runtime: {getURL: (/** @type {string} */ path) => path},
        storage: {local: {get: async () => ({studyWordMarks: {encounters: false}})}, onChanged: {addListener() {}}},
    });
    const {WordMarks} = await import('../ext/js/study/word-marks.js');
    const marks = new WordMarks();
    try {
        await marks.start();
        expect(fetch).not.toHaveBeenCalled();
        const english = document.createElement('p');
        english.lang = 'en-GB';
        english.textContent = 'The architecture is unique.';
        document.body.append(english);
        await vi.waitFor(() => expect(marks.pageWords().map(({word}) => word)).toEqual(['architecture']));
        expect(fetch).toHaveBeenCalledExactlyOnceWith('data/study/word-levels.json');
        english.lang = 'fr-CA';
        await vi.waitFor(() => expect(CSS.highlights.get('study-possible')?.size).toBe(0));
        expect(marks.pageWords()).toEqual([]);
    } finally {
        // eslint-disable-next-line no-underscore-dangle -- Stop the test document observer.
        marks._reset();
        vi.unstubAllGlobals();
        await env.teardown(global);
    }
});

test('page words follow live occurrences and do not submit a stale panel', async () => {
    const env = await builtinEnvironments.jsdom.setup(global, {jsdom: {
        html: head + '<p>I <em>appreciate</em><span class="scan-disable">不要保存这个提示</span> the <a href="#sound">quiet</a>.</p><p>We appreciate the effort.</p><p>The architecture is unique.</p>',
        url: 'https://example.test/article',
    }});
    const sendMessage = vi.fn();
    vi.stubGlobal('CSS', {highlights: new Map()});
    vi.stubGlobal('Highlight', Set);
    vi.stubGlobal('chrome', {
        runtime: {sendMessage, getURL: (/** @type {string} */ path) => path},
        storage: {local: {get: async () => ({studyWordMarks: {encounters: false}})}, onChanged: {addListener() {}}},
    });
    const levels = {appreciate: [3, 2000], architecture: [3, 4000], facade: [6, 9000]};
    vi.stubGlobal('fetch', async (/** @type {string} */ url) => new Response(JSON.stringify(url.endsWith('word-levels.json') ? levels : {})));
    const {WordMarks} = await import('../ext/js/study/word-marks.js');
    const marks = new WordMarks();
    try {
        await marks.start();
        const [first, second, last] = document.querySelectorAll('p');
        const listedSentence = () => marks.pageWords().find(({word}) => word === 'appreciate')?.sentence;
        await vi.waitFor(() => expect(listedSentence()).toBe('We appreciate the effort.'));
        second.remove();
        expect(listedSentence()).toBe('I appreciate the quiet.');

        const updated = /** @type {Text} */ (last.firstChild);
        updated.data = 'The facade is unique.';
        expect(marks.pageWords().map(({word}) => word)).toEqual(['appreciate']);
        await vi.waitFor(() => expect(marks.pageWords().some(({word}) => word === 'facade')).toBe(true));
        await marks.openPageWords();
        /** @type {Text} */ (/** @type {HTMLAnchorElement} */ (first.querySelector('a')).firstChild).data = 'silence';
        /** @type {HTMLInputElement} */ (document.querySelector('#study-page-words input')).checked = true;
        const button = /** @type {HTMLButtonElement} */ ([...document.querySelectorAll('#study-page-words button')].find((node) => node.textContent === '完成'));
        button.click();
        expect(sendMessage).not.toHaveBeenCalled();
        expect(button.textContent).toBe('重新读取本页');
        button.click();
        await vi.waitFor(() => expect(document.querySelector('#study-page-words section')?.textContent).toContain('I appreciate the silence.'));
        expect(/** @type {HTMLElement} */ (document.querySelector('#study-page-words')).textContent).toContain('The facade is unique.');
    } finally {
        // eslint-disable-next-line no-underscore-dangle -- Stop mutation callbacks before tearing down the document.
        marks._reset();
        vi.unstubAllGlobals();
        await env.teardown(global);
    }
});

test('page word confirmation keeps the clicked choices and stops before writing on a changed page', async () => {
    const env = await builtinEnvironments.jsdom.setup(global, {jsdom: {
        html: head + '<p>We appreciate the architecture.</p>',
        url: 'https://example.test/article',
    }});
    /** @type {import('core').DeferredPromiseDetails<void>} */
    let read = deferPromise();
    const sendMessage = vi.fn(async (/** @type {{data: object}} */ message) => {
        if (Object.keys(message.data).length === 0) { await read.promise; }
        return {ok: true, value: {known: [], ignored: []}};
    });
    vi.stubGlobal('CSS', {highlights: new Map()});
    vi.stubGlobal('Highlight', Set);
    vi.stubGlobal('chrome', {
        runtime: {sendMessage, getURL: (/** @type {string} */ path) => path},
        storage: {local: {get: async () => ({studyWordMarks: {encounters: false}})}, onChanged: {addListener() {}}},
    });
    const levels = {appreciate: [3, 2000], architecture: [3, 4000]};
    vi.stubGlobal('fetch', async (/** @type {string} */ url) => new Response(JSON.stringify(url.endsWith('word-levels.json') ? levels : {})));
    const {WordMarks} = await import('../ext/js/study/word-marks.js');
    const marks = new WordMarks();
    try {
        await marks.start();
        await vi.waitFor(() => expect(marks.pageWords()).toHaveLength(2));
        await marks.openPageWords();
        const panelButton = (/** @type {string} */ label) => /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('#study-page-words button')]).find((button) => button.textContent === label);
        const [first, second] = /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('#study-page-words button[role="switch"]'));
        first.click();
        panelButton('完成')?.click();
        second.click();
        read.resolve();
        const notice = /** @type {HTMLElement} */ (await vi.waitFor(() => {
            const node = document.querySelector('[role="status"]');
            expect(node?.textContent).toContain('准备保存 1 条笔记');
            return node;
        }));
        expect(sendMessage).toHaveBeenCalledWith({studyAction: 'knownWords', data: {known: {add: ['architecture']}}});
        notice.querySelector('button')?.click();
        await vi.waitFor(() => expect(document.querySelector('[role="status"]')).toBeNull());

        sendMessage.mockClear();
        read = deferPromise();
        await marks.openPageWords();
        panelButton('完成')?.click();
        history.replaceState(null, '', '/other');
        read.resolve();
        await vi.waitFor(() => expect(panelButton('重新读取本页')).toBeDefined());
        expect(sendMessage.mock.calls).toEqual([[{studyAction: 'knownWords', data: {}}]]);
    } finally {
        // eslint-disable-next-line no-underscore-dangle -- Stop mutation callbacks before tearing down the document.
        marks._reset();
        vi.unstubAllGlobals();
        await env.teardown(global);
    }
});
