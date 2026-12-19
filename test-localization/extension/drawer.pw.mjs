// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';

test.use({native: true});

test('categories dismiss the mobile drawer without discarding input', async ({installation}) => {
    const page = await installation.context.newPage();
    await page.setViewportSize({width: 360, height: 720});
    await page.goto(installation.origin + 'settings.html#lookup');
    const menu = page.locator('[data-action=toggle-sidebar]');
    const draft = page.locator('#library-directory');
    await expect(menu).toBeVisible();
    let edited = false;
    for (const category of ['ai', 'save', 'advanced', 'lookup', 'save']) {
        await menu.click();
        await expect(page.locator('body')).toHaveClass(/sidebar-visible/);
        await page.locator(`[data-settings-category-link="${category}"]`).click();
        await expect(page.locator('body')).not.toHaveClass(/sidebar-visible/, {timeout: 2500});
        await expect(menu).toHaveAccessibleName('设置分类');
        await expect(menu).toHaveAttribute('aria-expanded', 'false');
        await expect(page.locator(`[data-settings-category-panel="${category}"]`)).toBeVisible();
        await expect.poll(() => page.locator('.sidebar').evaluate((node) => node.clientWidth)).toBe(0);
        if (category === 'save' && !edited) {
            await page.locator('#library-check').click();
            await expect(draft).toBeEnabled({timeout: 5000});
            await draft.fill('Draft');
            edited = true;
        }
    }
    await expect(draft).toHaveValue('Draft');
    await menu.click();
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await page.setViewportSize({width: 1280, height: 800});
    await expect(menu).toBeHidden();
    await page.locator('[data-settings-category-link=lookup]').click();
    await page.evaluate(() => { location.hash = 'dictionaries'; });
    await expect(page.locator('#dictionaries')).toBeInViewport();
    await page.locator('[data-settings-category-link=save]').click();
    await expect(draft).toHaveValue('Draft');
});
