// SPDX-License-Identifier: GPL-3.0-or-later
import {readFileSync} from 'node:fs';
import {expect, test} from './extension.mjs';

test('the compact inline dictionary keeps its pager above the save bar', async ({installation}) => {
    const page = await installation.context.newPage();
    await page.setViewportSize({width: 400, height: 250});
    const styles = ['js/study/study-tokens', 'css/material', 'css/display', 'css/structured-content', 'css/study-card'];
    const html = readFileSync(new URL('../fixtures/study-focus.html', import.meta.url), 'utf8')
        .replace('</head>', styles.map((name) => `<link rel="stylesheet" href="/${name}.css">`).join('') + '</head>')
        .replace('/source/ext/', '/')
        .replace('import {prepareStudyFocus}', "import {prepareStudyDictionary} from '/js/display/study-dictionary.js';import {prepareStudyFocus}")
        .replace('window.chrome={', 'window.chrome={storage:{local:{get:async()=>({})},onChanged:{addListener(){},removeListener(){}}},');
    await page.route('https://focus.test/**', (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/') { return route.fulfill({contentType: 'text/html', body: html}); }
        // Exercise the inline panel independently of the separate resizable workspace.
        if (path === '/js/display/study-workspace.js') {
            return route.fulfill({contentType: 'text/javascript', body: 'export const prepareStudyWorkspace=()=>({dispose(){}});'});
        }
        if (path === '/js/study/study-client.js') {
            return route.fulfill({contentType: 'text/javascript', body: 'export const studyCall=(a,d)=>window.dictionaryCall(a,d);'});
        }
        if (!/^\/(?:css|js)\//.test(path)) { return route.abort(); }
        return route.fulfill({path: 'ext' + path});
    });
    await page.goto('https://focus.test/');
    await page.getByRole('tab', {name: '详细词典', exact: true}).click({timeout: 5000});
    const metrics = await page.evaluate(() => {
        const next = document.querySelector('[data-study-dictionary-next]');
        const rect = next.getBoundingClientRect();
        const bar = document.querySelector('.sf-save-bar').getBoundingClientRect();
        return {
            height: document.querySelector('.sf-dictionary-scroll').clientHeight,
            gap: bar.top - rect.bottom,
            hit: next.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
        };
    });
    expect(metrics.height).toBeGreaterThan(15);
    expect(metrics.gap).toBeGreaterThanOrEqual(-1);
    expect(metrics.hit).toBe(true);
    await page.locator('[data-study-dictionary-next]').click();
    await expect(page.locator('[data-study-dictionary-prev]')).toBeEnabled();
});
