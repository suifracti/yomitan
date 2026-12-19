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
import {Frontend} from '../ext/js/app/frontend.js';
import {prepareStudyMini} from '../ext/js/display/study-mini.js';
import {TextSourceGenerator} from '../ext/js/dom/text-source-generator.js';
import {TextSourceRange} from '../ext/js/dom/text-source-range.js';
import {HotkeyHandler} from '../ext/js/input/hotkey-handler.js';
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
    return enableScanner(scanner);
}

/**
 * @param {TextScanner} scanner
 * @returns {TextScanner}
 */
function enableScanner(scanner) {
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
    document.body.dispatchEvent(new KeyboardEvent('keydown', {key, code: key, repeat, bubbles: true, cancelable: true}));
}

/** @returns {TextScanner} */
function createPopupScanner() {
    const frontend = new Frontend(/** @type {import('frontend').ConstructorDetails} */ (/** @type {unknown} */ ({
        application: {api: {termsFind: async () => ({dictionaryEntries: [], originalTextLength: 0}), kanjiFind: async () => []}},
        hotkeyHandler: {registerActions() {}},
        pageType: 'popup',
        browser: null,
    })));
    // Exercise the actual callback registered by the popup frontend.
    // eslint-disable-next-line no-underscore-dangle
    return enableScanner(frontend._textScanner);
}

afterEach(() => {
    vi.restoreAllMocks();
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

describe('Escape during a lookup', () => {
    test('a visible mini lookup follows a smaller viewport', () => {
        const close = prepareStudyMini(/** @type {import('../ext/js/display/display.js').Display} */ (/** @type {unknown} */ ({})));
        try {
            document.dispatchEvent(new CustomEvent('study-mini-lookup', {detail: {query: 'first', entries: [], rect: {left: 500, bottom: 420, top: 400}}}));
            const mini = /** @type {HTMLElement} */ (document.querySelector('.study-mini'));
            expect(mini.style.left).toBe('500px');
            vi.stubGlobal('innerWidth', 360);
            vi.stubGlobal('innerHeight', 250);
            window.dispatchEvent(new Event('resize'));
            expect(Number.parseFloat(mini.style.left) + Number.parseFloat(mini.style.width)).toBeLessThanOrEqual(352);
            expect(Number.parseFloat(mini.style.top)).toBeLessThanOrEqual(242);
        } finally {
            vi.unstubAllGlobals();
            close();
        }
    });

    test('closing the mini panel discards a pending lookup but permits the next one', async () => {
        const scanner = createPopupScanner();
        const close = prepareStudyMini(/** @type {import('../ext/js/display/display.js').Display} */ (/** @type {unknown} */ ({})));
        document.dispatchEvent(new CustomEvent('study-mini-lookup', {detail: {query: 'first', entries: []}}));
        expect(document.querySelector('.study-mini')).not.toBeNull();

        const text = document.createTextNode('next');
        document.body.append(text);
        const range = document.createRange();
        range.selectNodeContents(text);
        const source = TextSourceRange.createLazy(range);
        const pending = scanner.search(source, null, true);
        press('Escape');
        await pending;
        expect(document.querySelector('.study-mini')).toBeNull();
        expect(scanner.hasSelection()).toBe(false);

        await scanner.search(source, null, true);
        expect(scanner.getCurrentTextSource()).toBe(source);
        press('Escape');
        expect(scanner.hasSelection()).toBe(false);
        close();
    });

    test('the popup close hotkey respects typing and key repeat after the scanner declines Escape', () => {
        createPopupScanner();
        const hotkeys = new HotkeyHandler();
        hotkeys.prepare(/** @type {import('../ext/js/comm/cross-frame-api.js').CrossFrameAPI} */ (/** @type {unknown} */ ({registerHandlers() {}})));
        const input = document.createElement('textarea');
        document.body.append(input);
        hotkeys.registerActions([['close', () => { input.remove(); }]]);
        hotkeys.setHotkeys('popup', [{action: 'close', argument: '', key: 'Escape', modifiers: [], scopes: ['popup'], enabled: true}]);
        try {
            input.focus();
            press('Escape');
            expect(input.isConnected).toBe(true);
            input.blur();
            press('Escape', true);
            expect(input.isConnected).toBe(true);
            press('Escape');
            expect(input.isConnected).toBe(false);
        } finally {
            hotkeys.clearHotkeys('popup');
        }
    });

    test('closing the lookup cancels a delayed hover before hit testing', async () => {
        const scanner = createPopupScanner();
        vi.spyOn(TextSourceGenerator.prototype, 'getRangeFromPoint').mockReturnValue(null);
        const empty = vi.fn();
        scanner.on('searchEmpty', empty);
        // eslint-disable-next-line no-underscore-dangle
        const hover = scanner._searchAtFromMouseMove(5, 10, {
            input: null,
            pointerType: 'mouse',
            eventType: 'mouseMove',
            passive: true,
            modifiers: [],
            modifierKeys: [],
            detail: null,
        });
        press('Escape');
        await hover;
        expect(empty).not.toHaveBeenCalled();
    });
});
