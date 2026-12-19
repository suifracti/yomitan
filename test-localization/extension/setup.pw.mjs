// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, test} from './extension.mjs';

test('welcome and library link all three prerequisites before a first save', async ({installation}) => {
    const {context, origin, welcome} = installation;
    const library = await context.newPage();
    await library.goto(origin + 'study-library.html');
    for (const page of [welcome, library]) {
        const setup = page.locator('.study-setup');
        await expect(setup).toContainText('开始学习前', {timeout: 3000});
        await expect(setup).toContainText('未授权');
        for (const target of ['permissions.html', 'settings.html#advanced', 'settings.html#save']) {
            const opened = context.waitForEvent('page');
            await setup.locator(`a[href="/${target}"]`).click();
            const step = await opened;
            await expect(step).toHaveURL(origin + target);
            if (target.includes('settings')) {
                await expect(step.locator('.study-dictionary-status')).toContainText('103 MiB');
                await expect(step.locator('.study-dictionary-status')).not.toContainText('请勿关闭');
            }
            await step.close();
        }
    }
});

test.describe('connected setup', () => {
    test.use({native: true});
    test('reads the temporary save target using system status', async ({installation}) => {
        const setup = installation.welcome.locator('.study-setup');
        const blocked = await installation.welcome.evaluate(() => chrome.runtime.sendMessage({studyAction: 'libraryList', data: {}}));
        expect(blocked).toMatchObject({ok: false, error: '不允许此页面访问学习组件。'});
        await expect(setup).toContainText('已授权', {timeout: 5000});
        await expect(setup).toContainText('保存目标可用');
        await expect(setup).toContainText(/本机桥已连接|本机桥版本不一致/);
    });
});
