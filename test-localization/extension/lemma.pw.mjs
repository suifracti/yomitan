// SPDX-License-Identifier: GPL-3.0-or-later
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test} from './extension.mjs';
import {articlePopup, enableDictionary} from './article.mjs';

test.use({native: true});
test('explicit dictionary base groups new notes and preserves both surfaces', async ({installation}) => {
    await enableDictionary(installation);
    for (const word of ['remembered', 'remember']) {
        const popup = await articlePopup(installation, word);
        if (word === 'remembered') { await expect(popup.locator('.sf-forms-preview')).toContainText('remember'); }
        await popup.locator('[data-study-save=note]').press('Enter');
        await expect(popup.locator('.study-library-status')).toContainText('笔记已保存', {timeout: 5000});
        await popup.page().close();
    }
    const notes = join(installation.root, 'notes');
    const markdown = readdirSync(notes, {recursive: true}).filter((name) => name.endsWith('.md'));
    expect(markdown).toHaveLength(1);
    expect(markdown[0]).toMatch(/remember--/);
    const body = readFileSync(join(notes, markdown[0]), 'utf8');
    expect(body).toContain('I remembered a new language.');
    expect(body).toContain('I remember a new language.');
    expect(body.match(/english-study-context-start:/g)).toHaveLength(2);
    expect(installation.anki.notes).toHaveLength(0);

    const popup = await articlePopup(installation, 'remembered');
    const states = () => installation.worker.evaluate(async () =>
        (await chrome.storage.local.get('studyWordStatus')).studyWordStatus?.words);
    await expect.poll(states, {timeout: 5000}).toMatchObject({remember: {s: 'new'}, remembered: {s: 'new'}});
    const highlights = () => popup.page().evaluate(() => Array.from(CSS.highlights.get('study-learning') ?? [], (range) => range.toString()));
    await expect.poll(highlights, {timeout: 4000}).toContain('remembered');
    await popup.getByText('✓ 认识了', {exact: true}).click({timeout: 3500});
    await expect.poll(states, {timeout: 5000}).toMatchObject({
        remember: {manualKnown: true}, remembered: {manualKnown: true},
    });
    await expect.poll(highlights, {timeout: 4000}).not.toContain('remembered');
    expect(installation.anki.notes).toHaveLength(0);
});
