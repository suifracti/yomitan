// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';

test.describe('Native messaging', () => {
    test.use({native: true});
    test('reads the temporary library and Anki configuration', async ({installation}) => {
        const reply = await installation.welcome.evaluate(() => chrome.runtime.sendNativeMessage(
            'com.suifracti.study_translator', {action: 'librarySettingsGet'},
        ));
        expect(reply.ok).toBe(true);
        expect(reply.library).toMatchObject({directory: 'Words', deckByKind: {meaning: 'Study::Meaning'}});
    });
});
