// SPDX-License-Identifier: GPL-3.0-or-later
import {defineConfig} from '@playwright/test';

export default defineConfig({
    testDir: '.',
    outputDir: '../../test-results/study',
    workers: 1,
    forbidOnly: true,
    retries: 0,
    timeout: 120_000,
    expect: {timeout: 20_000},
    reporter: 'list',
});
