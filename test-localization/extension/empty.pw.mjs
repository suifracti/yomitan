// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';

test('disabled dictionaries show one Chinese recovery link on the full card', async ({installation}) => {
    const {context, origin, welcome} = installation;
    const settings = await context.newPage();
    await settings.goto(origin + 'settings.html#dictionaries');
    await expect(settings.locator('#dictionary-install-count')).toHaveText('1');
    if ((await welcome.locator('.study-dictionary-status p').first().innerText()).includes('已启用')) {
        await settings.locator('[data-modal-action="show,dictionaries"]').first().click();
        await settings.locator('.dictionary-enabled').first().uncheck();
    }
    await expect(settings.locator('#dictionary-enabled-count')).toHaveText('0');
    const page = await context.newPage();
    await page.goto(origin + 'search.html?query=study');
    const hint = page.locator('.sf-gloss-unavailable');
    await expect(hint).toBeVisible();
    await expect(hint).toContainText('没有启用', {timeout: 3000});
    await expect(page.locator('#no-dictionaries:visible, #no-results:visible')).toHaveCount(0);
    const opened = context.waitForEvent('page');
    await hint.getByRole('link', {name: /词典管理/}).click();
    await expect(await opened).toHaveURL(/settings\.html#dictionaries$/);
});
