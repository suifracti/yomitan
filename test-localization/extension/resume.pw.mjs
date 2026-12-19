// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';
import {articlePopup, enableDictionary} from './article.mjs';

test.use({native: true});
test('a restart offers the saved sentence and its original article', async ({installation}) => {
    await enableDictionary(installation);
    const popup = await articlePopup(installation);
    await popup.locator('[data-study-save=note]').click();
    await expect(popup.locator('.study-library-status')).toContainText('笔记已保存');
    const {context, origin} = await installation.restart();
    const library = await context.newPage();
    await library.goto(origin + 'study-library.html');
    const resume = library.locator('#study-library-resume');
    await expect(resume).toContainText('继续上次', {timeout: 4500});
    const source = resume.locator('a').first();
    await expect(source).toHaveAttribute('href', /^https:\/\/reading\.test\/#:~:text=Every/);
    await context.route('https://reading.test/**', (route) => route.fulfill({
        contentType: 'text/html', body: '<title>Reading</title><p>Every morning I study a new language.</p>',
    }));
    const open = context.waitForEvent('page');
    await source.click();
    const article = await open;
    await expect(article.locator('p')).toHaveText('Every morning I study a new language.');
    expect(installation.anki.notes).toHaveLength(0);
});
