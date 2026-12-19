// SPDX-License-Identifier: GPL-3.0-or-later
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test} from './extension.mjs';
import {articlePopup, enableDictionary} from './article.mjs';

test.use({native: true});
test('a mouse click reaches Save in an article popup after translation', async ({installation}) => {
    await enableDictionary(installation);
    const popup = await articlePopup(installation);
    const translated = '每天早上我都学一门新语言。';
    await popup.evaluate((line) => {
        Object.defineProperty(globalThis, 'Translator', {configurable: true, value: {
            availability: async () => 'available',
            create: async () => ({translate: async () => line, destroy() {}}),
        }});
    }, translated);
    await popup.locator('[data-study-translate-sentence]').click();
    await expect(popup.locator('body')).toContainText(translated);
    const save = popup.locator('[data-study-save=note]');
    await expect.poll(async () => {
        await save.hover();
        return save.evaluate((button) => button.matches(':hover'));
    }, {timeout: 4500}).toBe(true);
    await save.click();
    await expect(popup.locator('.study-library-status')).toContainText('笔记已保存', {timeout: 5000});
    const notes = join(installation.root, 'notes');
    const files = readdirSync(notes, {recursive: true}).filter((name) => name.endsWith('.md'));
    expect(files).toHaveLength(1);
    expect(readFileSync(join(notes, files[0]), 'utf8')).toContain(translated);
    expect(installation.anki.notes).toHaveLength(0);
});
