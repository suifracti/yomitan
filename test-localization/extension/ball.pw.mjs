// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';

test('the tucked translation ball leaves the neighboring control clickable', async ({installation}) => {
    const page = await installation.context.newPage();
    await page.setViewportSize({width: 440, height: 250});
    await page.route('https://reading.test/**', (route) => route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><button id="more" style="position:fixed;right:18px;top:150px;width:24px;height:28px" onclick="this.textContent=1">⋯</button>',
    }));
    await page.goto('https://reading.test/');
    await expect(page.locator('.ball-button')).toBeVisible();
    const more = page.locator('#more');
    await expect.poll(() => page.evaluate(() => document.elementFromPoint(410, 164)?.id), {timeout: 1500}).toBe('more');
    await more.click();
    await expect(more).toHaveText('1');
    await page.mouse.move(436, 164);
    await page.locator('.ball-menu').getByText('文本翻译').click();
    await expect(page.locator('.ball-menu textarea')).toBeVisible();
});
