// SPDX-License-Identifier: GPL-3.0-or-later
import {expect} from './extension.mjs';
export async function enableDictionary({welcome}) {
    const panel = welcome.locator('.study-dictionary-status');
    const state = panel.locator('p').first();
    if (!(await state.innerText()).includes('已启用')) {
        await panel.locator('button').first().click();
    }
    await expect(state).toContainText('已启用');
}
export async function articlePopup({context, origin}, word = 'study') {
    const page = await context.newPage();
    await page.route('https://reading.test/**', (route) => route.fulfill({
        contentType: 'text/html', body: `<!doctype html><html lang="en"><title>Reading</title>
            <style>body{margin:50px;font:24px Georgia}</style>
            <p>Every morning I <span id="word">${word}</span> a new language.</p></html>`,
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
