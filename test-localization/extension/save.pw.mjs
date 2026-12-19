// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';

test.use({native: true});

test('save receives clicks across its label at three scroll positions', async ({installation}) => {
    test.setTimeout(240_000);
    const page = await installation.context.newPage();
    await page.goto(installation.origin + 'settings.html#ai');
    const state = page.locator('#settings-save-state');
    const save = page.locator('.save-bar button[type=submit]');
    const menu = page.locator('[data-action=toggle-sidebar]');
    const cache = page.locator('#cacheEnabled');
    await expect(state).toHaveText('已保存');
    const sizes = [[320, 568], [360, 720], [375, 667], [390, 844], [420, 720], [500, 720], [720, 720], [800, 720], [1280, 800]];
    for (const [width, height] of sizes) {
        await page.setViewportSize({width, height});
        const positions = new Set();
        for (const fraction of [0, 0.5, 1]) {
            const top = await page.locator('.content').evaluate((el, f) => {
                const start = document.querySelector('#settings-form').getBoundingClientRect().top + el.scrollTop;
                el.scrollTop = start + f * (el.scrollHeight - el.clientHeight - start);
                return el.scrollTop;
            }, fraction);
            positions.add(top);
            for (const point of ['center', 'left', 'right']) {
                // Change only the cache preference in the disposable bridge.
                await cache.evaluate((node) => node.click());
                await expect(state).toHaveText('待保存');
                const target = await save.evaluate((button, edge) => {
                    const range = document.createRange();
                    range.selectNodeContents(button);
                    const label = range.getBoundingClientRect();
                    const box = button.getBoundingClientRect();
                    const x = edge === 'center' ? box.x + box.width / 2 : edge === 'left' ? label.left + 1 : label.right - 1;
                    const y = box.y + box.height / 2;
                    return {x, y, hit: button.contains(document.elementFromPoint(x, y)), visible: box.top >= 0 &&
                        box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth};
                }, point);
                expect(target, `${width} at ${top}, ${point}`).toMatchObject({hit: true, visible: true});
                await page.mouse.click(target.x, target.y);
                await expect(page.locator('body')).not.toHaveClass(/sidebar-visible/);
                await expect(state).toHaveText('已保存');
            }
        }
        expect(positions.size).toBe(3);
        if (width <= 800) { await expect(menu).toBeInViewport({timeout: 2000}); }
    }
    const expected = await cache.isChecked();
    await page.reload();
    await expect(state).toHaveText('已保存');
    expect(await cache.isChecked()).toBe(expected);
    await page.setViewportSize({width: 360, height: 720});
    await menu.click();
    await expect(page.locator('body')).toHaveClass(/sidebar-visible/);
    await expect(page.locator('.settings-category-nav a')).toHaveCount(6);
});
