// SPDX-License-Identifier: GPL-3.0-or-later
import {expect, lookup, test} from './extension.mjs';

for (const realPackage of [false, true]) {
    test.describe(realPackage ? 'Bundled archives @slow' : 'Single entry', () => {
        test.use({realPackage});
        if (realPackage) { test.describe.configure({timeout: 1_200_000}); }
        test('fresh install finds study before and after restart', async ({installation}) => {
            const first = await lookup(installation);
            const second = await lookup(await installation.restart());
            for (const result of [first, second]) {
                expect(typeof result.enabled).toBe('boolean');
                expect(result.gloss).toContain(result.enabled ? '学习' : '暂无中文释义');
            }
            expect(second.enabled).toBe(first.enabled);
            if (realPackage && first.enabled) {
                expect(installation.richStatus).toContain('已启用');
            }
            // Y143 only covers the stale disabled entry. Import, launch and unrelated UI errors must fail.
            test.fail(true, 'Y143: stale dictionary settings disable the newly installed English dictionary');
            expect([first.enabled, second.enabled]).toEqual([true, true]);
        });
    });
}
