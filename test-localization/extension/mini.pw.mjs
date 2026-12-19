// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';
import {articlePopup, enableDictionary} from './article.mjs';

test('the mini lookup stays usable when the card shrinks', async ({installation}) => {
    await enableDictionary(installation);
    const popup = await articlePopup(installation);
    const host = await popup.frameElement();
    const resize = async (width, height) => {
        await host.evaluate((frame, [w, h]) => {
            for (const limit of ['min', 'max']) {
                frame.style.setProperty(limit + '-width', w + 2 + 'px', 'important');
                frame.style.setProperty(limit + '-height', h + 2 + 'px', 'important');
            }
        }, [width, height]);
        await expect.poll(() => popup.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
    };
    await resize(800, 600);
    await popup.locator('.study-source mark').first().dblclick();
    await popup.page().keyboard.press('Shift');
    const close = popup.getByRole('button', {name: '关闭简短查词，保留原卡片'});
    await expect(close).toBeVisible();
    for (const [width, height] of [[360, 540], [440, 250]]) {
        await resize(width, height);
        await expect.poll(() => popup.locator('.study-mini button').evaluateAll((buttons) =>
            buttons.length === 2 && buttons.every((button) => {
                const r = button.getBoundingClientRect();
                return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
            }))).toBe(true);
    }
    await close.click();
    await expect(popup.locator('.study-mini')).toHaveCount(0);
    await expect(popup.locator('.sf-heading')).toBeVisible();
});
