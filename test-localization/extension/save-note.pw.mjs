// SPDX-License-Identifier: GPL-3.0-or-later
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test} from './extension.mjs';
import {articlePopup, enableDictionary} from './article.mjs';

test('S2 save without a bridge explains recovery within five seconds', async ({installation}) => {
    await enableDictionary(installation);
    const card = await articlePopup(installation);
    const save = card.locator('[data-study-save=note]');
    await save.click();
    // Only the known pending permission prompt may fail. A different error must remain red.
    const outcome = await card.evaluate(async () => {
        const start = performance.now();
        const note = document.querySelector('[data-study-save=note]');
        const add = document.querySelector('[data-study-add-card]');
        const status = document.querySelector('.study-library-status');
        while (performance.now() - start < 4900 && (note.disabled || add.disabled)) {
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return {save: note.disabled, card: add.disabled, message: status.textContent};
    });
    const intents = await installation.worker.evaluate(async () =>
        (await chrome.storage.local.get('studyRememberSaveIntents')).studyRememberSaveIntents ?? []);
    expect(intents).toHaveLength(0);
    if (outcome.save || outcome.card) {
        expect(outcome).toEqual({save: true, card: true, message: ''});
    } else {
        expect(outcome.message).toMatch(/本机|授权/);
        await expect(card.locator('.study-library-status a')).toBeVisible();
    }
    test.fail(true, 'Y145: native permission prompt leaves both buttons disabled without a message');
    expect(outcome).toMatchObject({save: false, card: false});
});

test.describe('S3 article to notes and cards', () => {
    test.use({native: true});
    test('only explicit card submission sends a note to Anki', async ({installation}) => {
        const {context, origin, root, anki} = installation;
        await enableDictionary(installation);
        const card = await articlePopup(installation);
        await card.locator('[data-study-save=note]').click();
        await expect(card.locator('.study-library-status')).toContainText('笔记已保存', {timeout: 7000});
        const notes = join(root, 'notes');
        const markdown = readdirSync(notes, {recursive: true}).filter((name) => name.endsWith('.md'));
        expect(markdown[0]).toMatch(/study--/);
        expect(markdown).toHaveLength(1);
        expect(readFileSync(join(notes, markdown[0]), 'utf8')).toContain('Every morning I study a new language.');
        expect(anki.notes).toHaveLength(0);
        const library = await context.newPage();
        await library.goto(origin + 'study-library.html');
        await expect(library.locator('#study-library-list')).toContainText('Every morning I study a new language.');
        // The transient article popup may be dismissed when the library tab takes focus.
        // Continue from the saved record, including its original sentence and record ID.
        await expect(library.locator('#study-library-status')).toContainText('已读取 1 / 1');
        const record = await library.locator('#study-library-list [data-record-id]').first().getAttribute('data-record-id');
        expect(record).toMatch(/^[a-f0-9]{32}$/);
        const opened = context.waitForEvent('page');
        await library.locator('#study-library-list .study-library-primary-action').click();
        const saved = await opened;
        // Search initially renders the query, then replaces the editor after native read-back.
        await expect(saved.locator('#study-context')).toHaveAttribute('data-study-record-id', record);
        await expect(saved.locator('.sf-record-note-source').first()).toContainText('当前笔记');
        await expect(saved.locator('.study-source p').first()).toContainText('Every morning I study a new language.');
        expect(anki.notes).toHaveLength(0);
        await saved.locator('[data-study-add-card]').click();
        await expect(saved.locator('[data-study-add-card]')).toHaveText('收起制卡');
        await saved.locator('[data-study-card-choice=meaning]').click();
        await saved.locator('[data-study-cards-submit]').click();
        await expect.poll(() => anki.notes.length, {timeout: 5000}).toBe(1);
        expect(anki.notes[0]).toMatchObject({deckName: 'Study::Meaning', modelName: 'Study'});
        expect(anki.notes[0].tags).toContain('study_kind::meaning');
        expect(anki.notes[0].fields.Definition).toContain('学习');
        await expect(saved.locator('.study-card-add')).toBeHidden();
        expect(readdirSync(notes, {recursive: true}).filter((name) => name.endsWith('.md'))).toEqual(markdown);
    });
});
