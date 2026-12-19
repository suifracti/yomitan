/*
 * Copyright (C) 2023-2026  Yomitan Authors
 * Copyright (C) 2016-2022  Yomichan Authors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import {readResponseJson} from '../../core/json.js';
import {studyCall} from '../../study/study-client.js';

/**
 * @typedef {{files: Record<string, string>, anki: {ok: boolean}, vault: {ok: boolean, message?: string}, appleTranslate: boolean, errors: {action: string, message: string}[]}} BridgeHealth
 */
/**
 * Read the same version and destination checks as the advanced settings panel.
 * @returns {Promise<{value: BridgeHealth, same: boolean}>}
 */
export async function readStudyHealth() {
    const [health, expected] = await Promise.all([
        studyCall('bridgeHealth'),
        fetch(chrome.runtime.getURL('js/study/bridge-manifest.json')).then(readResponseJson),
    ]);
    const value = /** @type {BridgeHealth} */ (health);
    const same = Object.entries(/** @type {Record<string, string>} */ (expected)).every(([name, hash]) => value.files[name] === hash);
    return {value, same};
}

/** @param {Element|null} anchor */
export function prepareStudySetup(anchor) {
    if (!anchor) { return; }
    const setup = document.createElement('details');
    setup.className = 'study-setup';
    const heading = document.createElement('summary');
    heading.textContent = '开始学习前 · 保存笔记需要三步';
    const steps = document.createElement('ol');
    /**
     * @param {string} label
     * @param {string} href
     * @returns {HTMLSpanElement}
     */
    const step = (label, href) => {
        const row = document.createElement('li');
        const link = document.createElement('a');
        link.textContent = label;
        link.href = href;
        link.target = '_blank';
        link.rel = 'noopener';
        const state = document.createElement('span');
        row.append(link, ' · ', state);
        steps.append(row);
        return state;
    };
    const permission = step('允许本机通信', '/permissions.html');
    const bridge = step('检查本机桥与安装说明', '/settings.html#advanced');
    const vault = step('选择保存目标', '/settings.html#save');
    const refresh = document.createElement('button');
    refresh.type = 'button';
    refresh.textContent = '重新检查';
    setup.append(heading, steps, refresh);
    anchor.after(setup);
    const check = async () => {
        refresh.disabled = true;
        permission.textContent = '检查中';
        bridge.textContent = vault.textContent = '待检查';
        try {
            const allowed = await chrome.permissions.contains({permissions: ['nativeMessaging']});
            permission.textContent = allowed ? '已授权' : '未授权';
            if (!allowed) {
                setup.open = true;
                return;
            }
            const {value, same} = await readStudyHealth();
            bridge.textContent = same ? '本机桥已连接' : '本机桥版本不一致';
            vault.textContent = value.vault.ok ? '保存目标可用' : '保存目标不可用';
            if (!same || !value.vault.ok) { setup.open = true; }
        } catch {
            bridge.textContent = '本机桥未连接或版本过旧';
            setup.open = true;
        } finally { refresh.disabled = false; }
    };
    refresh.addEventListener('click', () => { void check(); });
    void check();
}
