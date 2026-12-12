/*
 * Copyright (C) 2026  Yomitan Authors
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

import {studyCall} from '../study/study-client.js';

/**
 * @param {import('./display.js').Display} display
 * @param {HTMLElement} container
 * @param {?{text: string, adjacent?: unknown, sourceKind?: string}} sentence
 */
export function mountStudyCompanion(display, container, sentence) {
    if (!sentence || ['studySubtitle', 'subtitle', 'subtitleSource'].some((key) => key in sentence) ||
    (typeof sentence.sourceKind !== 'undefined' && sentence.sourceKind !== 'web') || !/[A-Za-z]/.test(display.query) || /\p{Cc}/u.test(display.query)) { return; }
    // One explicit selection keeps its identity across a lost reply and retry.
    const captureID = crypto.randomUUID();
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'scan-disable';
    action.textContent = '在伴学 App 学习';
    const status = document.createElement('p'); status.setAttribute('role', 'status');
    action.addEventListener('click', () => {
        const card = document.querySelector('.entry-current') ?? document.querySelector('.study-entry');
        /**
         * @param {string} selector
         * @returns {string}
         */
        const text = (selector) => card?.querySelector(selector)?.textContent?.trim() ?? '';
        const meanings = text('[data-sc-study-role=meaning]');
        const english = text('.study-primary-english') || text('[data-sc-study-role=english]');
        const dictionary = {
            phonetic: text('.study-quick-phonetic'),
            meanings: [meanings, english].filter(Boolean).join('\n'),
            details: (card?.textContent ?? '').slice(0, 20000),
        };
        const entry = {
            language: 'en',
            word: display.query,
            sentence: sentence.text,
            context: typeof sentence.adjacent === 'string' ? sentence.adjacent : '',
            meaning: meanings,
            translation: '',
            notes: '',
            dictionaryNotes: [meanings, english].filter(Boolean).join('\n').slice(0, 4000),
            url: display.history.state?.url ?? '',
            title: display.history.state?.documentTitle ?? '',
        };
        action.disabled = true;
        void studyCall('companionOpen', {captureID, entry, dictionary, optionsContext: display.getOptionsContext()})
            .then(() => { status.textContent = '已发送到伴学 App；尚未保存或调用 AI。当前文章和词典保持不变。'; })
            .catch((/** @type {unknown} */ error) => { status.textContent = error instanceof Error ? error.message : String(error); })
            .finally(() => { action.disabled = false; });
    });
    (container.querySelector('.study-translation-actions') ?? container).append(action);
    container.append(status);
}
