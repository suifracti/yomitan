// SPDX-License-Identifier: GPL-3.0-or-later
import {chromium, expect, test as base} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {startAnki} from './anki.mjs';
import {execFileSync} from 'node:child_process';
import {cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import JSZip from 'jszip';

const built = fileURLToPath(new URL('../../ext/', import.meta.url));
const host = fileURLToPath(new URL('./native_host.py', import.meta.url));
const title = 'ECDICT 英语学习词典';

async function smallDictionary(directory) {
    const zip = new JSZip();
    zip.file('index.json', JSON.stringify({
        title, revision: 'test', format: 3, sequenced: true, sourceLanguage: 'en', targetLanguage: 'zh',
    }));
    const meaning = {tag: 'div', data: {studyRole: 'meaning'}, content: [
        {tag: 'div', data: {studyRole: 'label'}, content: '中文释义'},
        {tag: 'div', content: 'n. 学习，研究'}, {tag: 'div', content: 'v. 学习'},
    ]};
    const card = {tag: 'div', data: {studyRole: 'card'}, content: [meaning]};
    const forms = {tag: 'details', data: {studyRole: 'forms'}, content: [
        {tag: 'summary', content: '词形变化'},
        {tag: 'div', content: [{tag: 'span', data: {studyRole: 'label'}, content: '原形：'}, 'remember']},
    ]};
    const base = {tag: 'div', data: {studyRole: 'meaning'}, content: [
        {tag: 'div', data: {studyRole: 'label'}, content: '中文释义'}, {tag: 'div', content: 'v. 记得'},
    ]};
    const verb = {...card, content: [base]};
    zip.file('term_bank_1.json', JSON.stringify([
        ['study', '', '', '', 0, [{type: 'structured-content', content: card}], 1, ''],
        ['remember', '', '', '', 0, [{type: 'structured-content', content: verb}], 2, ''],
        ['remembered', '', '', '', 0, [{type: 'structured-content', content: {...verb, content: [base, forms]}}], 3, ''],
    ]));
    writeFileSync(join(directory, 'data/study/ecdict.zip'), await zip.generateAsync({type: 'nodebuffer'}));
}

export const test = base.extend({
    realPackage: [false, {option: true}],
    native: [false, {option: true}],
    installation: async ({realPackage, native}, use) => {
        const root = mkdtempSync(join(tmpdir(), 'study-test-'));
        let context, anki;
        try {
            const ext = realPackage ? built : join(root, 'ext');
            if (!realPackage) {
                // Only replace the dictionary payload. Exercise the real welcome page and importer.
                cpSync(built, ext, {recursive: true, filter: (path) => !/\/(ecdict\.zip|wty-en-en\.part[12])$/.test(path)});
                await smallDictionary(ext);
            }
            if (native) {
                test.skip(process.platform === 'win32', 'Windows native messaging requires a registry entry outside the test profile.');
                if (realPackage) { throw new Error('Native tests require a disposable manifest'); }
                const key = randomUUID();
                anki = await startAnki(key);
                execFileSync('python3', ['-B', host, 'install', root]);
                writeFileSync(join(root, 'bridge/test-key'), key);
                // Pre-grant just the optional native permission without an interactive browser prompt.
                const path = join(ext, 'manifest.json');
                const manifest = JSON.parse(readFileSync(path, 'utf8'));
                expect(manifest.optional_permissions).toContain('nativeMessaging');
                manifest.optional_permissions = manifest.optional_permissions.filter((p) => p !== 'nativeMessaging');
                manifest.permissions.push('nativeMessaging');
                writeFileSync(path, JSON.stringify(manifest));
            }

            async function start() {
                if (context) { await context.close(); }
                context = await chromium.launchPersistentContext(join(root, 'profile'), {
                    executablePath: process.env.CHROMIUM_EXECUTABLE || chromium.executablePath(),
                    headless: false,
                    env: {...process.env, HOME: root, XDG_CONFIG_HOME: root},
                    args: [
                        '--headless=new', '--disable-background-networking', '--disable-sync',
                        '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=<-loopback>',
                        `--disable-extensions-except=${ext}`, `--load-extension=${ext}`,
                    ],
                });
                await context.route(/^https?:/, (route) => route.abort('blockedbyclient'));
                context.setDefaultTimeout(30_000);
                const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
                const origin = new URL('/', worker.url()).href;
                expect(origin).toBe('chrome-extension://fdibnlkfllnojcmhcghkmdlceeegmhpf/');
                return {context, worker, origin};
            }

            const first = await start();
            const isWelcome = (page) => page.url() === first.origin + 'welcome.html';
            // A new tab can still be blank at the time Chromium emits its page event.
            await expect.poll(() => first.context.pages().some(isWelcome), {timeout: 90_000}).toBe(true);
            const welcome = first.context.pages().find(isWelcome);
            const status = welcome.locator('.study-dictionary-status p').first();
            await expect(status).toContainText('已安装', {timeout: realPackage ? 600_000 : 45_000});
            const wiktionary = welcome.locator('.study-dictionary-status p').nth(1);
            await expect(wiktionary).toBeVisible();
            let richStatus;
            if (realPackage && (await status.innerText()).includes('已启用')) {
                await expect(wiktionary).toContainText(/已启用|本次错误/, {timeout: 600_000});
                richStatus = await wiktionary.innerText();
            }
            if (native) {
                const pong = await welcome.evaluate(() => chrome.runtime.sendNativeMessage(
                    'com.suifracti.study_translator', {action: 'bridgePing'},
                ));
                expect(pong).toEqual({ok: true, pong: true});
                expect(existsSync(join(root, 'bridge/started'))).toBe(true);
            }
            await use({...first, root, anki, welcome, richStatus, restart: start});
        } finally {
            await context?.close();
            await anki?.close();
            rmSync(root, {recursive: true, force: true, maxRetries: 3});
        }
    },
});

export async function lookup({context, worker, origin}) {
    const page = await context.newPage();
    await page.goto(origin + 'search.html?query=study');
    const heading = page.locator('.sf-heading');
    await expect(heading).toBeVisible();
    const gloss = heading.locator('.sf-gloss-preview, .sf-gloss-unavailable');
    await expect(gloss).toBeVisible();
    const enabled = await worker.evaluate(async (name) => {
        const {options} = await chrome.storage.local.get('options');
        const full = typeof options === 'string' ? JSON.parse(options) : options;
        return full.profiles[full.profileCurrent].options.dictionaries.find((d) => d.name === name)?.enabled;
    }, title);
    return {enabled, gloss: await gloss.innerText()};
}

export {expect};
