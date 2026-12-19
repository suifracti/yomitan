// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';
import {enableDictionary} from './article.mjs';

test('article popup uses the space to the left of the selected word', async ({installation}) => {
    await enableDictionary(installation);
    const {context, origin} = installation;
    for (const [side, zoom, embedded] of [['left', 1, false], ['right', 1, false], ['right', 1.25, false], ['right', 1, true]]) {
        const page = await context.newPage();
        await page.setViewportSize({width: 1280, height: 800});
        const article = `<!doctype html><html lang="en"><style>html{zoom:${zoom}}span{position:absolute;top:80px;${side}:2px;font:24px Georgia}</style><span>study</span></html>`;
        await page.route('https://reading.test/**', (route) => route.fulfill({
            contentType: 'text/html', body: embedded ? '<iframe width="920" height="650" src="https://frame.test/"></iframe>' : article,
        }));
        await page.route('https://frame.test/**', (route) => route.fulfill({contentType: 'text/html', body: article}));
        await page.goto('https://reading.test/');
        const word = (embedded ? page.frameLocator('iframe').first() : page).locator('span').first();
        const findPopup = () => page.frames().find((item) => item.url().startsWith(origin + 'popup.html'));
        await expect.poll(async () => {
            if (await findPopup()?.locator('.sf-heading').isVisible()) { return true; }
            await word.dblclick({timeout: 2500});
            await page.keyboard.press('Shift');
            return false;
        }, {intervals: [1000, 1500]}).toBe(true);
        const popup = findPopup();
        const frame = await popup.frameElement();
        const box = await frame.boundingBox();
        expect(await popup.evaluate(() => innerWidth)).toBe(438);
        expect(box.width).toBe(440 * zoom);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(1280);
        const button = popup.getByRole('button', {name: '详细词典', exact: true});
        // Convert iframe-local coordinates to host pixels, including the 1px frame border.
        const point = await button.evaluate((node) => {
            const rect = node.getBoundingClientRect();
            const x = rect.left + rect.width / 2;
            const y = rect.top + rect.height / 2;
            return {x, y, hit: node.contains(document.elementFromPoint(x, y))};
        });
        expect(point.hit).toBe(true);
        await page.mouse.click(box.x + (point.x + 1) * zoom, box.y + (point.y + 1) * zoom);
        await expect(popup.locator('.sf-dictionary-card')).toBeVisible({timeout: 3000});
        await page.close();
    }
});
