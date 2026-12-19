// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';
import {articlePopup, enableDictionary} from './article.mjs';

test('a missing Chrome language pack explains recovery without automatic fallback', async ({installation}) => {
    await enableDictionary(installation);
    const popup = await articlePopup(installation);
    await popup.evaluate(() => {
        Object.defineProperty(globalThis, 'Translator', {value: {
            create: async () => { throw new Error('语言包未安装'); },
        }});
    });
    await popup.locator('[data-study-translate-sentence]').click();
    const status = popup.locator('.sf-parallel-status');
    await expect(status).toContainText('语言包未安装', {timeout: 3000});
    const engine = () => installation.worker.evaluate(async () =>
        (await chrome.storage.local.get('studyTranslationPrefs')).studyTranslationPrefs?.engine ?? 'chrome');
    expect(await engine()).toBe('chrome');
    await status.getByRole('button', {name: /Google.*联网/}).click();
    await expect.poll(engine).toBe('google');
});
