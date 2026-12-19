// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';

test('an interrupted import directs the learner to the existing dictionary without deleting it', async ({installation}) => {
    const {welcome} = installation;
    // Simulate closing the importer after the summary was added but before its final success flag.
    await welcome.evaluate(async () => {
        const db = await new Promise((resolve, reject) => {
            const open = indexedDB.open('dict');
            open.onsuccess = () => resolve(open.result);
            open.onerror = () => reject(open.error);
        });
        const tx = db.transaction('dictionaries', 'readwrite');
        const request = tx.objectStore('dictionaries').openCursor();
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor || cursor.value.title !== 'ECDICT 英语学习词典') { tx.abort(); return; }
            cursor.update({...cursor.value, importSuccess: false});
        };
        await new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onabort = () => reject(tx.error);
        });
        db.close();
    });
    await welcome.reload();
    const panel = welcome.locator('.study-dictionary-status');
    await expect(panel.locator('p').first()).toContainText('上次导入未完成');
    await expect(panel.locator('button').first()).toBeHidden({timeout: 2000});
    await expect(panel).not.toContainText(/可以重试|。。/);
    await panel.getByRole('link', {name: /词典管理/}).click();
    await expect(welcome).toHaveURL(/settings\.html#dictionaries$/);
    await expect(welcome.locator('#dictionary-install-count')).toHaveText('1');
    await expect(welcome.locator('.study-dictionary-status p').first()).toContainText('上次导入未完成');
});
