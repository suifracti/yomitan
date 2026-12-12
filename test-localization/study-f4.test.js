// @vitest-environment jsdom
import {test, expect} from 'vitest';
import {YoutubeReader} from '../ext/js/study/youtube-reader.js';
import {pageSourceKey} from '../ext/js/study/media-key.js';

/**
 * @param {(action: string) => Promise<unknown>} call
 * @returns {Promise<YoutubeReader>}
 */
async function mountWithBrick(call) {
    document.body.innerHTML = '<div id="secondary-inner"></div>';
    const reader = new YoutubeReader({prefs: {merge: false}, call});
    reader._mediaKey = 'youtube:abcdefghijk';
    // _sync sets both keys together; without the page key the import looks like a page change.
    reader._sourceKey = pageSourceKey(reader._site.pageUrl());
    reader._learningWords = {brick: {s: 'learning'}};
    await reader._mount(0);
    reader.importText('1\n00:00:00,000 --> 00:00:10,000\nWe build a brick wall today.', 'fixture.srt');
    await reader._loadWords();
    return reader;
}

test('an old backend without video-word actions keeps the difficulty line and explains why nothing is recommended', async () => {
    const reader = await mountWithBrick(async () => {throw new Error('unknown action');});
    expect(document.querySelector('.r-difficulty').textContent).toBe('语速 36 词/分 · 在学词 1');
    // Without the saved card list the reader cannot tell which sentences already have cards (22bf93b).
    expect(document.querySelector('.r-recommend').textContent).toBe('暂时无法挑选制卡句子，请重新打开这个页签。');
    expect(document.querySelector('.r-words').textContent).toContain('暂时读不到：unknown action');
    reader._reset();
});

test('recommendations mark the learning word in its sentence with replay and card actions', async () => {
    const reader = await mountWithBrick(async (action) => (action === 'libraryVideoWords' ? {items: [], cardContexts: []} : null));
    const item = document.querySelector('.r-recommend-item');
    expect(item.querySelector('strong').textContent).toContain('brick');
    expect(item.querySelector('.r-recommend-text mark').textContent).toBe('brick');
    expect(item.querySelector('[data-recommend-replay]')).not.toBeNull();
    expect(item.querySelector('[data-recommend-card]')).not.toBeNull();
    reader._reset();
});
