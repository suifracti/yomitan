// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';

test('mark tiers keep one caption and dictionary links are distinct', async ({installation}) => {
    const page = await installation.context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
        if (message.type() === 'error' && message.text().includes('HierarchyRequestError')) { errors.push(message.text()); }
    });
    await page.goto(installation.origin + 'settings.html#lookup');
    const tiers = page.locator('.word-mark-tiers label');
    await expect(tiers.getByRole('switch')).toHaveCount(4);
    const names = ['学习中', '最近忘过或卡住过', '部分意思会了，还有义项在学', '已熟悉'];
    for (const width of [1280, 360]) {
        await page.setViewportSize({width, height: 800});
        for (const [index, name] of names.entries()) {
            const row = tiers.nth(index);
            expect.soft((await row.innerText()).split(name)).toHaveLength(2);
            const toggle = row.getByRole('switch');
            const state = await toggle.getAttribute('aria-checked');
            await toggle.click({timeout: 3000});
            await expect(toggle).toHaveAttribute('aria-checked', state === 'true' ? 'false' : 'true');
            if (width === 1280) { expect.soft((await row.boundingBox()).height).toBeLessThanOrEqual(42); }
        }
    }
    for (const width of [1280, 360]) {
        const {welcome} = installation;
        await welcome.setViewportSize({width, height: 800});
        const links = welcome.locator('.study-dictionary-status a');
        const a = await links.nth(0).boundingBox();
        const b = await links.nth(1).boundingBox();
        expect.soft(b.y >= a.y + a.height || b.x >= a.x + a.width + 10).toBe(true);
        for (const link of [links.nth(0), links.nth(1)]) {
            await link.scrollIntoViewIfNeeded();
            expect(await link.evaluate((node) => {
                const r = node.getBoundingClientRect();
                return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
            })).toBe(true);
        }
    }
    expect(errors).toEqual([]);
});
