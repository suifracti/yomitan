// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';

test('offline library keeps one recovery message across tabs and refresh', async ({installation}) => {
    const page = await installation.context.newPage();
    await page.goto(installation.origin + 'study-library.html');
    const pending = page.locator('[data-library-category=pending]');
    for (const tab of ['all', 'saved', 'pending', 'favorites', 'sources']) {
        await page.locator(`[data-library-category="${tab}"]`).click();
        await page.getByRole('button', {name: '刷新列表'}).click();
        await expect(page.locator('#study-library-status')).toContainText(/授权|权限|本机通信/);
        expect((await page.locator('body').innerText()).match(/本机通信接口/g)).toHaveLength(1);
        await expect(pending).toHaveText('需处理 未知');
    }
    await page.getByRole('link', {name: /设置/}).first().click();
    await expect(page).toHaveURL(/settings\.html#save$/);
});
