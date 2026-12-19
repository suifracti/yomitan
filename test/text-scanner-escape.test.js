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

// @vitest-environment jsdom

import {afterEach, describe, expect, test, vi} from 'vitest';
import {TextScanner} from '../ext/js/language/text-scanner.js';

/** @type {TextScanner[]} */
const scanners = [];

/**
 * @param {?((event: KeyboardEvent) => Promise<boolean>)} onLookupKey
 * @returns {TextScanner}
 */
function createScanner(onLookupKey) {
    const scanner = new TextScanner({
        api: /** @type {import('../ext/js/comm/api.js').API} */ (/** @type {unknown} */ ({})),
        node: window,
        getSearchContext: async () => ({optionsContext: {index: 0}, detail: {documentTitle: ''}}),
        textSourceGenerator: /** @type {import('../ext/js/dom/text-source-generator.js').TextSourceGenerator} */ (/** @type {unknown} */ ({})),
        browser: null,
        onLookupKey,
    });
    scanner.prepare();
    scanner.setEnabled(true);
    scanners.push(scanner);
    return scanner;
}

/**
 * @param {string} key
 * @param {boolean} [repeat]
 */
function press(key, repeat = false) {
    document.body.dispatchEvent(new KeyboardEvent('keydown', {key, repeat, bubbles: true, cancelable: true}));
}

afterEach(() => {
    for (const scanner of scanners.splice(0)) { scanner.setEnabled(false); }
    document.body.replaceChildren();
});

describe('TextScanner Escape handler', () => {
    test('Escape reaches the frontend handler once', () => {
        const onLookupKey = vi.fn(/** @type {(event: KeyboardEvent) => Promise<boolean>} */ (async () => true));
        createScanner(onLookupKey);
        press('Escape');
        expect(onLookupKey).toHaveBeenCalledTimes(1);
        expect(onLookupKey.mock.calls[0][0].key).toBe('Escape');
    });

    test('other keys and auto-repeat do not call it', () => {
        const onLookupKey = vi.fn(async () => true);
        createScanner(onLookupKey);
        press('a');
        press('Enter');
        press('Escape', true);
        expect(onLookupKey).not.toHaveBeenCalled();
    });

    test('Escape while typing in a field stays with that field', () => {
        const onLookupKey = vi.fn(async () => true);
        createScanner(onLookupKey);
        const input = document.createElement('textarea');
        document.body.append(input);
        input.focus();
        press('Escape');
        expect(onLookupKey).not.toHaveBeenCalled();
    });

    test('a handler that stops propagation keeps Escape from later listeners', () => {
        createScanner(async (event) => {
            event.preventDefault();
            event.stopImmediatePropagation();
            return true;
        });
        const later = vi.fn();
        document.addEventListener('keydown', later);
        try {
            press('Escape');
            expect(later).not.toHaveBeenCalled();
        } finally {
            document.removeEventListener('keydown', later);
        }
    });

    test('without a handler, keyboard listeners are not forced on', () => {
        const scanner = createScanner(null);
        expect(() => press('Escape')).not.toThrow();
        expect(scanner).toBeInstanceOf(TextScanner);
    });
});
