// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';
import {video} from './video.mjs';

test('listen and compare an unsaved subtitle in place', async ({installation}) => {
    const page = await video(installation);
    const row = page.locator('.r-cue').nth(1);
    await row.locator('.r-time').click();
    await page.locator('video').evaluate((v) => { v.pause(); v.currentTime = 7; });
    await row.hover();
    await row.locator('[data-dictate-cue]').click({timeout: 3500});
    const practice = page.locator('.r-listen-practice');
    await expect(practice.locator('.r-listen-answer')).toBeHidden();
    await expect.poll(() => page.locator('video').evaluate((v) =>
        !v.paused && v.currentTime >= 4.19 && v.currentTime < 6)).toBe(true);
    await practice.locator('input').fill('We study the landscape.');
    await practice.locator('[data-listen-reveal]').click();
    await expect(practice.locator('.r-listen-answer mark')).toContainText('magnificent');
    await expect(practice.locator('[data-listen-note]')).toHaveCount(0);
    await practice.getByText('退出', {exact: true}).click();
    await expect(row.locator('.r-text')).toBeVisible();
});
