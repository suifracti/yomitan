// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';
import {video} from './video.mjs';

test.use({fakeMicrophone: true});
test('the paused cue can compare a disposable take with the original', async ({installation}) => {
    const page = await video(installation);
    await page.locator('#study-yt-button').click();
    await page.locator('[data-shadow-mode] + .su-current').click();
    await page.locator('#study-yt-panel .su-option[data-value="1"]').first().click();
    if (await page.locator('#study-yt-panel').isVisible()) { await page.locator('#study-yt-button').click(); }
    const player = page.locator('video');
    await player.evaluate(async (v) => { v.currentTime = 8.45; await v.play(); });
    const record = page.getByRole('button', {name: '录我的', exact: true});
    await expect(record).toBeVisible({timeout: 4500});
    await expect.poll(() => player.evaluate((v) => v.paused)).toBe(true);
    let requests = 0;
    page.on('dialog', async (d) => { ++requests; await d.accept(); });
    await record.evaluate((button) => button.click());
    expect(requests).toBe(0);
    await record.click();
    const stop = page.getByRole('button', {name: '停止录音'});
    await expect(stop).toBeVisible({timeout: 4500});
    expect(requests).toBe(1);
    await page.waitForTimeout(500);
    await stop.click();
    await page.getByRole('button', {name: '我的 → 原声'}).click({timeout: 3500});
    await expect.poll(() => player.evaluate((v) => !v.paused && v.currentTime >= 4.19 && v.currentTime < 7)).toBe(true);
    await expect(page.locator('[data-shadow-take]')).toHaveCount(0);
});
