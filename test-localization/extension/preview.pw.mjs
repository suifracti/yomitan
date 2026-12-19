// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';
import {video} from './video.mjs';

test('preview uses local level data and replays the chosen subtitle', async ({installation}) => {
    await installation.worker.evaluate(() => chrome.storage.local.set({
        studyWordMarks: {level: 'gk'}, studyWordStatus: {version: 2, words: {landscape: {s: 'known'}}},
    }));
    const page = await video(installation);
    await page.getByText('先看生词', {exact: true}).click({timeout: 4000});
    const panel = page.locator('[data-word-preview]');
    await expect(panel).toContainText('We study the magnificent landscape.', {timeout: 4500});
    await expect(panel.getByRole('button', {name: 'landscape', exact: true})).toHaveCount(0);
    await panel.getByRole('button', {name: 'magnificent', exact: true}).click();
    await expect.poll(() => page.locator('video').evaluate((v) =>
        !v.paused && v.currentTime >= 4.19 && v.currentTime < 5)).toBe(true);
});
