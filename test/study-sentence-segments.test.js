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
import {prepareParallelSentence, splitStudySentence} from '../ext/js/display/study-translation.js';
import {StudyService} from '../ext/js/study/study-service.js';

test('keeps the white stripe sentence together instead of splitting at and', () => {
    const sentence = 'You have that white stripe running all the way down the middle of your back and you can keep moving forward and I know you can do it.';
    expect(sentence.split(' ').length).toBeGreaterThan(25);
    expect(splitStudySentence(sentence)).toEqual([]);
});

test('keeps a manually translated long sentence when subtitle preferences change', async () => {
    const env = await builtinEnvironments.jsdom.setup(global, {jsdom: {}});
    const prefs = {studyTranslationPrefs: {engine: 'google', autoTranslate: false}};
    const changes = new EventTarget();
    vi.stubGlobal('chrome', {
        storage: {local: {get: async () => prefs},
            onChanged: {
                addListener: (/** @type {(changes: object, area: string) => void} */ listener) => changes.addEventListener('prefs', () => listener({studySubtitlePrefs: {}}, 'local')),
                removeListener: () => {},
            }},
    });
    const sentence = 'We walked down to the quiet harbor after having breakfast with our old friends, but the captain had already left on the early ferry and nobody knew when he would return.';
    const translations = ['我们和老朋友吃过早饭后走到港口。', '船长已坐早班渡轮离开，没人知道他何时回来。'];
    const source = document.createElement('article');
    const original = document.createElement('p');
    original.textContent = sentence;
    const action = document.createElement('button');
    action.dataset.studyTranslateSentence = '';
    source.append(original, action);
    const call = vi.fn(async () => ({items: translations.map((translation, i) => ({id: `part-${i}`, translation}))}));
    const dispose = prepareParallelSentence(source, {call, isCurrent: () => true, language: 'en'});
    try {
        const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });
        await settle();
        expect(call).not.toHaveBeenCalled();
        expect(source.querySelector('.sf-parallel-sentence')?.hasAttribute('hidden')).toBe(true);
        action.click();
        await vi.waitFor(() => expect(source.dataset.studySegmentTranslation).toBe(translations.join('')));
        changes.dispatchEvent(new Event('prefs'));
        await settle();
        expect([...source.querySelectorAll('.sf-segment-translation')].map((row) => row.textContent)).toEqual(translations);
        expect(action.hidden).toBe(true);
        expect(call).toHaveBeenCalledOnce();
    } finally {
        dispose();
        vi.unstubAllGlobals();
        await env.teardown(global);
    }
});

test('does not send remaining lookup segments to the newly selected service', async () => {
    const env = await builtinEnvironments.jsdom.setup(global, {jsdom: {}});
    const prefs = {studyTranslationPrefs: {engine: 'google', autoTranslate: false}};
    const local = {get: async () => ({...prefs}), set: async (/** @type {object} */ value) => /** @type {(target: object, source: object) => void} */ (Object.assign)(prefs, value)};
    const native = vi.fn(() => ({promise: Promise.resolve({ok: false}), cancel() {}}));
    const service = new StudyService(local, native);
    vi.stubGlobal('chrome', {storage: {local, onChanged: {addListener() {}, removeListener() {}}}});
    const translated = Array.from({length: 8}, (_, i) => `分段译文 ${i + 1}。`);
    const fetchGoogle = vi.fn(async () => {
        prefs.studyTranslationPrefs.engine = 'apple';
        return new Response(JSON.stringify([translated]));
    });
    vi.stubGlobal('fetch', fetchGoogle);
    const source = document.createElement('article');
    const original = document.createElement('p');
    original.textContent = Array.from({length: 9}, (_, i) => `This is a practice fragment with number ${i + 1}.`).join(' ');
    const action = document.createElement('button');
    action.dataset.studyTranslateSentence = '';
    source.append(original, action);
    const dispose = prepareParallelSentence(source, {call: (name, data) => service.handle(name, data), isCurrent: () => true, language: 'en'});
    try {
        action.click();
        await vi.waitFor(() => expect(source.querySelector('.sf-segment-translation button')?.textContent).toBe('重试'));
        const rows = [...source.querySelectorAll('.sf-segment-translation')];
        expect(rows.slice(0, 8).map((row) => row.textContent)).toEqual(translated);
        expect(rows[8].textContent).toContain('这段没翻译成功');
        expect(source.dataset.studySegmentTranslation).toBeUndefined();
        expect(fetchGoogle).toHaveBeenCalledOnce();
        expect(native).not.toHaveBeenCalled();
    } finally {
        dispose();
        vi.unstubAllGlobals();
        await env.teardown(global);
    }
});

test('a missing local translator offers a free service only after explicit consent', async () => {
    const env = await builtinEnvironments.jsdom.setup(global, {jsdom: {}});
    const prefs = {engine: 'chrome', autoTranslate: false};
    vi.stubGlobal('chrome', {storage: {local: {get: async () => ({studyTranslationPrefs: prefs})}}});
    /** @type {[string, object|undefined][]} */
    const calls = [];
    /**
     * @param {string} name
     * @param {object} [data]
     * @returns {Promise<unknown>}
     */
    const call = async (name, data) => {
        calls.push([name, data]);
        if (name === 'subtitlePrefsUpdate') { return Object.assign(prefs, data); }
        if (name === 'subtitleTranslate') { return {items: [{id: 'part-0', translation: '早读'}]}; }
        throw new Error(name);
    };
    const source = document.createElement('section');
    source.innerHTML = '<p>Morning study.</p><button data-study-translate-sentence>翻译本句</button>';
    const dispose = prepareParallelSentence(source, {call, isCurrent: () => true, language: 'en'});
    try {
        source.querySelector('button')?.click();
        await vi.waitFor(() => expect(source.querySelector('.sf-parallel-status')?.textContent).toContain('内置翻译'));
        expect(calls).toEqual([]);
        source.querySelector('.sf-parallel-status button')?.dispatchEvent(new Event('click'));
        await vi.waitFor(() => expect(source.dataset.studySegmentTranslation).toBe('早读'));
        expect(calls).toEqual([
            ['subtitlePrefsUpdate', {engine: 'google'}],
            ['subtitleTranslate', expect.objectContaining({expectedEngine: 'google'})],
        ]);
    } finally {
        dispose();
        vi.unstubAllGlobals();
        await env.teardown(global);
    }
});
