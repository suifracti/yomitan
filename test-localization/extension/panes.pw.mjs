// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';

async function enableDictionary({welcome}) {
    const panel = welcome.locator('.study-dictionary-status');
    const state = panel.locator('p').first();
    if (!(await state.innerText()).includes('已启用')) {
        await panel.locator('button').first().click();
    }
    await expect(state).toContainText('已启用');
}
async function articlePopup({context, origin}) {
    const page = await context.newPage();
    await page.route('https://reading.test/**', (route) => route.fulfill({
        contentType: 'text/html', body: `<!doctype html><html lang="en"><title>Reading</title>
            <style>body{margin:50px;font:24px Georgia}</style>
            <p>Every morning I <span id="word">study</span> a new language.</p></html>`,
    }));
    await page.goto('https://reading.test/');
    await expect.poll(async () => {
        const frame = page.frames().find((item) => item.url().startsWith(origin + 'popup.html'));
        if (frame && await frame.locator('.sf-heading').isVisible()) { return true; }
        await page.locator('#word').dblclick();
        await page.keyboard.press('Shift');
        return false;
    }, {intervals: [1000, 1500]}).toBe(true);
    return page.frames().find((item) => item.url().startsWith(origin + 'popup.html'));
}

// Check before Playwright can scroll a clipped control into view.
async function checkControls(card) {
    for (const selector of [
        '[aria-label="关闭词典卡"]', '[aria-label="收起词典卡"]', '[data-study-dictionary-translate]',
        '[data-study-dictionary-prev]', '[data-study-dictionary-next]',
    ]) {
        const control = card.locator(selector);
        await expect(control).toBeVisible({timeout: 4000});
        const result = await control.evaluate((node) => {
            const {left, right, top, bottom} = node.getBoundingClientRect();
            const workspace = node.closest('.sf-workspace');
            const rect = workspace.getBoundingClientRect();
            const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
            return {left, right, visible: left >= Math.max(0, rect.left) && right <= Math.min(innerWidth, rect.right) &&
                top >= 0 && bottom <= innerHeight && node.contains(hit) && workspace.scrollLeft === 0};
        });
        expect(result, selector + JSON.stringify(result)).toMatchObject({visible: true});
    }
}

test('dictionary controls fit at initial open, resize, zoom and drag', async ({installation}) => {
    await enableDictionary(installation);
    const page = await installation.context.newPage();
    await page.goto(installation.origin + 'search.html?query=study');
    await page.getByRole('button', {name: '详细词典', exact: true}).click();
    for (const width of [1280, 768, 900, 1024, 1440, 500, 1280]) {
        await page.setViewportSize({width, height: 800});
        await expect(page.locator('.sf-workspace')).toHaveAttribute('data-layout', width === 500 ? 'overlay' : 'beside');
        await checkControls(page);
    }
    await page.evaluate(() => { document.documentElement.style.zoom = '125%'; window.dispatchEvent(new Event('resize')); });
    await checkControls(page);
    await page.evaluate(() => { document.documentElement.style.zoom = ''; window.dispatchEvent(new Event('resize')); });
    const handle = page.locator('.sf-main-card > .sf-pane-resize');
    const box = await handle.boundingBox();
    await handle.hover();
    await page.mouse.down();
    await page.mouse.move(box.x - 40, box.y - 50, {steps: 5});
    await page.mouse.up();
    expect((await handle.boundingBox()).x).toBeLessThan(box.x);
    await checkControls(page);
    await page.locator('[data-study-dictionary-next]').click();
    await page.locator('[data-study-dictionary-prev]').click();
    await page.getByRole('button', {name: '收起词典卡'}).click();
    await page.getByRole('button', {name: '展开词典卡'}).click();
    await page.getByRole('button', {name: '关闭词典卡'}).click();
    await expect(page.locator('.sf-dictionary-card')).toBeHidden();
});

test('dictionary controls are reachable in an article popup', async ({installation}) => {
    await enableDictionary(installation);
    const popup = await articlePopup(installation);
    await popup.getByRole('button', {name: '详细词典', exact: true}).click();
    await checkControls(popup);
    await popup.locator('[data-study-dictionary-next]').click();
});
