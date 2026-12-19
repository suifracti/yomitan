// @vitest-environment jsdom
import {readFileSync} from 'node:fs';
import {test, expect, vi} from 'vitest';
vi.mock('../ext/js/display/study-workspace.js', () => ({prepareStudyWorkspace: () => ({dispose() {}})}));
vi.mock('../ext/js/study/subtitle-prefs.js', async (original) => ({...await original(), readSubtitlePrefs: async () => ({engine: 'google', autoTranslate: true})}));
import {SubtitleTranslation} from '../ext/js/study/subtitle-translation.js';
import {prepareStudyFocus} from '../ext/js/display/study-focus.js';

test('long sentences keep all meanings in the reading bar and show cached, free paragraph translations', async () => {
    document.documentElement.removeAttribute('data-study-focus-ready');
    document.body.innerHTML = readFileSync(`${import.meta.dirname}/fixtures/study-focus.html`, 'utf8').split('<script type="module">')[0];
    globalThis.ResizeObserver = class {observe() {} disconnect() {}};
    // The reading bar reads word status from extension storage.
    vi.stubGlobal('chrome', {storage: {local: {get: async () => ({})}, onChanged: {addListener() {}, removeListener() {}}}});
    const handlers = new Map();
    const source = document.querySelector('.study-source');
    source.querySelector('p').innerHTML = 'When people read a very long sentence with several different ideas, they sometimes lose the <mark>ability</mark> to follow every detail, but a short explanation below each part makes the whole sentence much easier to understand.';
    const original = source.querySelector('p').textContent;
    source.insertAdjacentHTML('beforeend', '<button data-study-translate-sentence>翻译本句</button><div class="study-source-translation-row"><span class="study-source-translation">很长的译文</span></div>');
    const translation = source.querySelector('.study-source-translation');
    Object.defineProperties(translation, {scrollHeight: {value: 100}, clientHeight: {value: 60}});
    document.querySelector('[data-study-meta-role=forms]').textContent = '过去式：improved · 进行时：improving · 三单：improves';
    const meanings = document.querySelector('.study-reading-meaning');
    meanings.innerHTML = '<div class="study-reading-sense"><span class="study-pos">n.</span><span class="study-meaning-text">能力，才干</span></div><div class="study-reading-sense"><span class="study-pos">v.</span><span class="study-meaning-text">能够</span></div>';
    const display = {query: 'ability', history: {state: {sentence: {text: original}, url: 'https://www.youtube.com/watch?v=fixture', videoTime: 5}}, on: (name, fn) => handlers.set(name, fn)};
    const call = vi.fn(async (action, data) => action === 'subtitleTranslate' ? {items: data.items.map((row) => ({id: row.id, translation: '译文：' + row.text}))} : {items: [], anki: {items: []}});
    prepareStudyFocus(display, {call});
    handlers.get('contentUpdateComplete')();
    const header = document.querySelector('.sf-header-sense');
    expect(header.querySelector('.sf-gloss-toggle')).toBeNull();
    expect(document.querySelectorAll('.sf-form-piece')).toHaveLength(3);
    expect(header.querySelectorAll('.sf-gloss-row')).toHaveLength(2);
    expect(document.querySelector('.sf-all-meanings')).toBeNull();
    expect(source.querySelector('p').textContent).toBe(original);
    expect(document.querySelector('.sf-source-reading').nextElementSibling.classList.contains('sf-video-strip')).toBe(true);
    await vi.waitFor(() => expect(source.dataset.studySegmentTranslation).toContain('译文：'));
    expect(document.querySelector('.sf-translation-expand')).toBeNull();
    expect(document.querySelectorAll('.sf-sentence-segment').length).toBeGreaterThan(1);
    expect(document.querySelector('.sf-selected-segment mark').textContent).toBe('ability');
    expect([...document.querySelectorAll('.sf-sentence-segment')].every((row) => row.children[0].lang === 'en' && row.children[1].lang === 'zh-CN')).toBe(true);
    // Since 38e82e7 paragraph translation follows the shared engine and is marked automatic instead of free-only.
    expect(call.mock.calls.find(([action]) => action === 'subtitleTranslate')[1].automatic).toBe(true);
    const translated = call.mock.calls.filter(([action]) => action === 'subtitleTranslate').length;
    document.querySelector('[data-study-translate-sentence]').click();
    await vi.waitFor(() => expect(document.querySelector('.sf-parallel-status').textContent).toBe(''));
    expect(call.mock.calls.filter(([action]) => action === 'subtitleTranslate')).toHaveLength(translated);
    header.getBoundingClientRect = () => ({bottom: -1});
    document.querySelector('.study-focus-shell').dispatchEvent(new Event('scroll'));
    expect(document.querySelectorAll('.sf-reading-meaning')).toHaveLength(2);
    expect(document.querySelector('.sf-reading-gloss').textContent).toContain('能力，才干');
    expect(document.querySelector('.sf-reading-gloss').textContent).toContain('能够');
    const native = vi.fn();
    const translator = new SubtitleTranslation({epoch: 0, read: async () => ({engine: 'model'}), subtitlePrefs: async () => ({engine: 'model'}), native});
    await expect(translator.handle('subtitleTranslate', {requestId: 'free-test', freeOnly: true, items: [{id: 'one', text: original}]})).rejects.toThrow('免费翻译');
    expect(native).not.toHaveBeenCalled();
    handlers.get('contentClear')();
});

test.each([[[]], [[{enabled: false}]], [[{enabled: true}]]])('empty lookup preserves saved text for %j', (dictionaries) => {
    document.documentElement.removeAttribute('data-study-focus-ready');
    document.body.innerHTML = readFileSync(`${import.meta.dirname}/fixtures/study-focus.html`, 'utf8').split('<script type="module">')[0];
    document.querySelector('.study-reading-meaning').replaceChildren();
    globalThis.ResizeObserver = class {observe() {} disconnect() {}};
    vi.stubGlobal('chrome', {storage: {local: {get: async () => ({})}, onChanged: {addListener() {}, removeListener() {}}}});
    const handlers = new Map();
    const original = document.querySelector('.study-source p').textContent;
    const state = {
        sentence: {text: original}, savedRecordId: 'a'.repeat(32),
        savedRecordEntry: {word: 'ability', meaning: '已存释义', notes: '我的笔记'},
    };
    prepareStudyFocus({
        query: 'ability', dictionaryEntries: [], getOptions: () => ({dictionaries}),
        history: {state}, on: (name, fn) => handlers.set(name, fn),
    }, {call: async () => ({items: []})});
    handlers.get('contentUpdateComplete')();
    expect(document.querySelector('.sf-meaning').textContent).toBe('已存释义');
    expect(document.querySelector('.sf-notes').textContent).toBe('我的笔记');
    expect(document.querySelector('.study-source p').textContent).toBe(original);
    expect(document.querySelectorAll('.sf-gloss-unavailable')).toHaveLength(1);
    expect(document.querySelector('.sf-gloss-unavailable').textContent).toContain(dictionaries.some((d) => d.enabled) ? '词典没找到' : '没有启用');
    handlers.get('contentClear')();
});
