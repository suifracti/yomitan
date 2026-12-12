/*
 * Copyright (C) 2023-2026  Yomitan Authors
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

import {visitTranslationTargets} from './vendor/kiss/translationTargets.js';
import {runTranslationTasks} from './vendor/kiss/translationTasks.js';
import {DEFAULT_SELECTOR, DEFAULT_IGNORE_SELECTOR, DEFAULT_KEEP_SELECTOR} from './vendor/kiss/default-selectors.js';
import {chromeTranslate, chromeTranslatorStatus} from './free-translators.js';
import {fillEngineSelect} from './translation-engines.js';
import {readSubtitlePrefs, writeSubtitlePrefs, onSubtitlePrefsChanged} from './subtitle-prefs.js';
import {studyCall} from './study-client.js';
import {TextToSpeechAudio} from '../media/text-to-speech-audio.js';
import {menuSelect} from './study-ui.js';
import {confirmTranslation} from './translation-confirm.js';
import {mountTranslationBall} from './translation-ball.js';
import {DEFAULT_PAGE_PREFS, PAGE_PREFS_KEY, readPagePrefs, writePagePrefs} from './page-prefs.js';
import {LOCAL_SYNC_INCOMPLETE_TEXT, WORD_MARKS_KEY, studySentenceEnds} from './study-data.js';

/** @typedef {import('./subtitle-prefs.js').SubtitleEngine} SubtitleEngine */
/** @typedef {Pick<import('study').StudyConfig, 'model'|'effort'>} TranslationModel */

/** @typedef {import('./page-prefs.js').PagePrefs} PagePrefs */
const TRANSLATION_CHUNK_SIZE = 2200;
const PAGE_CONCURRENCY = 3;
const SKIP = `${DEFAULT_IGNORE_SELECTOR},${DEFAULT_KEEP_SELECTOR},input,textarea,select,[contenteditable]:not([contenteditable=false]),.scan-disable,.study-page-translation,#study-yt-reader,#study-yt-overlay,#movie_player,#study-web-layer,#study-web-dock`;
const ORIGINAL_CONTROLS = 'a[href],button:not([disabled])';
const ORIGINAL_TOGGLE_STYLE = '.study-page-original-toggle{margin-inline-start:.5em;padding:0 .35em;font:inherit;font-size:.85em;line-height:1.4;background:var(--st-paper,#fbfaf7);color:var(--st-accent,#505ead);border:1px solid var(--st-line,#dce2eb);border-radius:4px;cursor:pointer}';
const STYLE = '.study-selection-trigger{position:fixed;z-index:2147483000;width:24px;height:24px;padding:0}.study-selection-trigger button{display:block;width:24px;height:24px;padding:0;border:0;border-radius:50%;background:var(--st-accent,#505ead);color:white;font:12px sans-serif;cursor:pointer}.study-selection-translation{border-left:2px solid var(--st-line,#dce2eb);padding-left:10px}.study-selection-actions{display:none;gap:2px;float:right}.study-selection-translation:hover .study-selection-actions,.study-selection-translation:focus-within .study-selection-actions,.study-selection-card .study-selection-actions{display:inline-flex}.study-selection-actions button,.study-selection-card header>button{all:unset;cursor:pointer;font:14px/1.4 sans-serif;padding:4px}.study-selection-card{width:360px;box-sizing:border-box;max-width:calc(100vw - 16px)}.study-selection-card header{display:flex;align-items:center;gap:4px}.study-selection-card header>button[hidden]{display:none}.study-selection-card .study-ui-select{flex:1;min-width:0}.study-selection-source{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;font-size:13px;color:var(--st-muted,#6b7280)}.study-selection-source.is-expanded{display:block}.study-selection-card .study-page-translation{font-size:15px;color:var(--st-ink,#263248)}.study-page-flash{animation:study-page-flash .9s ease-out}@keyframes study-page-flash{from{background:var(--st-accent-soft,#e8eaff)}to{background:transparent}}.study-original-hidden{display:none!important}.study-page-translation{color:var(--st-muted,#6b7280);font-size:.92em;line-height:1.6;margin:4px 0 10px;white-space:pre-wrap}.study-page-translation{position:relative}.study-page-translation[data-only=true]:hover:before{content:attr(data-original);position:absolute;bottom:100%;left:0;z-index:2147482999;max-width:90vw;width:max-content;box-sizing:border-box;padding:8px 12px;border:1px solid #dce2eb;border-radius:8px;background:var(--st-paper,#fbfaf7);color:var(--st-ink,#263248);font-size:14px;white-space:normal;box-shadow:0 3px 16px #0003;pointer-events:none}.study-page-error{cursor:pointer}.study-page-tools{position:fixed;z-index:2147483000;padding:10px;border:1px solid #dce2eb;border-radius:10px;background:var(--st-paper,#fbfaf7);color:var(--st-ink,#263248);box-shadow:0 4px 20px #0003;font:14px/1.6 sans-serif;max-width:min(420px,90vw)}.study-page-tools button{font:inherit;cursor:pointer;margin:3px}';

/**
 * The language declared for the text, not necessarily the site's interface language.
 * @param {Element} element
 * @returns {string}
 */
function pageLanguage(element) {
    const declared = element.closest('[lang]')?.getAttribute('lang') || document.documentElement.lang;
    const base = declared.split('-')[0].toLowerCase();
    return !base || ['zh', 'cmn', 'yue'].includes(base) ? 'en' : base;
}

/**
 * @param {string} text
 * @param {string} language
 * @returns {boolean}
 */
function translatableBlock(text, language) {
    return language === 'en' ? /[A-Za-z]{2,}/.test(text) && (text.match(/[\u3400-\u9fff]/g)?.length || 0) <= text.length / 5 : /\p{L}.*\p{L}/u.test(text);
}

/**
 * Keep whole sentences together, including long text pasted into the floating tool.
 * @param {string} text
 * @yields {string}
 */
function *translationChunks(text) {
    if (text.length <= TRANSLATION_CHUNK_SIZE) {
        if (text) { yield text; }
        return;
    }
    const ends = studySentenceEnds(text);
    let nextEnd = 0;
    for (let start = 0; start < text.length;) {
        const limit = Math.min(start + TRANSLATION_CHUNK_SIZE, text.length);
        while (nextEnd < ends.length && ends[nextEnd] <= limit) { ++nextEnd; }
        let end = ends[nextEnd - 1] ?? 0;
        if (end <= start) {
            const space = text.slice(start, limit).search(/\s+\S*$/u);
            end = space > 0 ? start + space : limit;
            if (/[\uD800-\uDBFF]/u.test(text[end - 1])) { --end; }
        }
        const part = text.slice(start, end).trim();
        if (part) { yield part; }
        start = end;
    }
}

/**
 * The same translation engine used by captions and sentence cards.
 * @param {string} text
 * @param {{language?:string,target?:string,engine?:SubtitleEngine,config?:TranslationModel}} [options]
 * @returns {Promise<string>}
 */
async function translateText(text, {language, target = 'zh', engine, config} = {}) {
    engine ??= (await readSubtitlePrefs()).engine;
    config ??= /** @type {TranslationModel} */ (await studyCall('subtitleSettings'));
    language ||= pageLanguage(document.documentElement);
    const result = [];
    for (const part of translationChunks(text)) {
        if (engine === 'chrome') {
            const status = await chromeTranslatorStatus(language, target);
            if (status !== 'available') {
                throw new Error(status === 'unavailable' ?
                    'Chrome 内置翻译现在翻不了这段，可以换用 Google 免费翻译或其他服务。' :
                    'Chrome 内置翻译还没下载语言包，请先到设置里点「测试所选服务」完成下载，或换用 Google 免费翻译。');
            }
            result.push((await chromeTranslate([part], {source: language, target}))[0]);
        } else {
            const reply = /** @type {{items:{translation:string}[]}} */ (await studyCall('subtitleTranslate', {requestId: crypto.randomUUID(), language, target, expectedEngine: engine, items: [{id: 'page', text: part}], config: {model: config.model, effort: config.effort}}));
            result.push(reply.items[0].translation);
        }
    }
    return result.join('\n');
}

/**
 * The learner needs to see why a service did not answer, not a generic failure.
 * @param {unknown} error
 * @returns {string}
 */
function reasonOf(error) {
    const message = error instanceof Error ? error.message : String(error);
    return message.replaceAll(/\s+/g, ' ').trim().slice(0, 160);
}

export class PageTranslate {
    /** @param {{translate?:typeof translateText}} [options] */
    constructor({translate = translateText} = {}) {
        /**
         *
         */
        this.translate = translate;
        /**
         *
         */
        this.active = false;
        /**
         *
         */
        this.prefs = {...DEFAULT_PAGE_PREFS};
        /** @type {Map<Element,{node:HTMLElement,text:string,snapshot:string,language:string,manual:boolean,originalToggle?:HTMLButtonElement,sourceIsCurrent?:()=>boolean}>} */
        this.rows = new Map();
        /** @type {Map<string,Promise<string>>} */
        this.cache = new Map();
        /** @type {WeakSet<Element>} */
        this.pending = new WeakSet();
        /** @type {Set<Element>} Visible paragraphs not yet started. */
        this.pageQueue = new Set();
        /** @type {number} Whole-page jobs in the current run; explicit sentence translations don't wait here. */
        this.pageRunning = 0;
        /** @type {IntersectionObserver|null} */
        this.io = null;
        /** @type {MutationObserver|null} */
        this.mo = null;
        /**
         *
         */
        this.version = 0;
        /**
         *
         */
        this.consent = '';
        /** @type {{abort: AbortController, result: Promise<boolean>}|null} */
        this.approval = null;
        /** @type {Element|null} */
        this.pointer = null;
        /** Mouse location for sentence-level hover translation. */
        this.point = {x: 0, y: 0};
        /** In-flight page requests, used by the floating ball. */
        this.busy = 0;
        /** @type {HTMLElement|null} */
        this.selectionUi = null;
        /** @type {HTMLElement|null} */
        this.selectionCard = null;
        /** @type {{url: string, text: string, element: Element, language: string, range: Range}|null} */
        this.selectionSource = null;
        /**
         *
         */
        this.hoverKeyOnly = false;
    }

    /** Connect only this document; no background page scanning. */
    async start() {
        const style = document.createElement('style');
        style.textContent = STYLE + ORIGINAL_TOGGLE_STYLE;
        document.head.append(style);
        this.prefs = await readPagePrefs();
        this.bindSelection();
        mountTranslationBall(this);
        onSubtitlePrefsChanged((prefs) => {
            const select = /** @type {HTMLSelectElement|null|undefined} */ (this.selectionCard?.querySelector('select'));
            if (select) { fillEngineSelect(select, prefs.engine); }
        });
        chrome.runtime.onMessage.addListener((message, _sender, reply) => {
            const action = (/** @type {Record<string,unknown>} */ (message)).studyPage;
            if (typeof action !== 'string') { return false; }
            if (action === 'toggle') {
                void this.toggle().then(() => reply({active: this.active}), (error) => reply({error: String(error)}));
                return true;
            }
            reply({active: this.active});
            return false;
        });
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== 'local' || !changes[PAGE_PREFS_KEY]) { return; }
            const prefs = /** @type {PagePrefs} */ (changes[PAGE_PREFS_KEY].newValue);
            const previousMode = this.prefs.mode;
            this.prefs = {...DEFAULT_PAGE_PREFS, ...prefs};
            if (this.prefs.mode !== previousMode) { this.paint(); }
            if (this.prefs.selection === 'off') {
                this.selectionUi?.remove();
                this.closeSelectionCard();
            }
            document.dispatchEvent(new Event('study-page-change'));
        });
        document.addEventListener('keydown', (event) => {
            if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyA' && !this.editing(event.target)) {
                event.preventDefault();
                void this.toggle();
            }
        });
        if (this.prefs.sites.includes(location.hostname) || (this.prefs.auto && /^en(?:-|$)/i.test(document.documentElement.lang))) {
            await this.toggle();
        }
    }

    /**
     * @param {EventTarget|null} target
     * @returns {boolean}
     */
    editing(target) {
        return target instanceof Element && Boolean(target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false])'));
    }

    /**
     * @param {SubtitleEngine} engine
     * @returns {Promise<boolean>}
     */
    async approve(engine) {
        if (engine !== 'model' || this.consent === location.origin) { return true; }
        if (!this.approval) {
            const abort = new AbortController();
            const result = this.confirmModel(abort.signal).finally(() => {
                if (this.approval?.abort === abort) { this.approval = null; }
            });
            this.approval = {abort, result};
        }
        return await this.approval.result;
    }

    /**
     * @param {AbortSignal} signal
     * @returns {Promise<boolean>}
     */
    async confirmModel(signal) {
        if (await studyCall('pageTranslationConsent') === true) {
            this.consent = location.origin;
            return true;
        }
        let text = '';
        this.scan(document.body, (node) => {
            const box = node.getBoundingClientRect();
            if (box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth) { text += this.source(node); }
        });
        const size = Math.ceil(text.length / 3);
        if (!await confirmTranslation(`当前屏幕待翻内容约 ${size.toLocaleString()} Token。往下滚动还会继续翻译新内容。是否继续？`, signal)) { return false; }
        await studyCall('pageTranslationConsent', {approve: true});
        this.consent = location.origin;
        return true;
    }

    /**
     * @param {Element} element
     * @returns {string}
     */
    source(element) {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        const parts = [];
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.parentElement?.closest(SKIP)) { parts.push(node.textContent || ''); }
        }
        return parts.join(' ').replaceAll(/\s+/g, ' ').trim();
    }

    /**
     * @param {Element} root
     * @param {(node:Element)=>void} [collect]
     */
    scan(root, collect) {
        visitTranslationTargets(root, {autoScan: 'true',
            selector: DEFAULT_SELECTOR,
            ignoreSelector: SKIP,
            isBlock: (/** @type {Element} */ node) => !['none', '', 'inline', 'inline-block', 'contents'].includes(getComputedStyle(node).display),
            hasText: (/** @type {Element} */ node) => [...node.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()),
            wrapperClass: 'study-page-translation'}, (/** @type {Element} */ leaf) => {
            let node = leaf;
            while (node.parentElement && ['', 'inline', 'inline-block', 'contents'].includes(getComputedStyle(node).display)) { node = node.parentElement; }
            if (node === document.body || [...node.children].some((child) => !child.matches(SKIP) && !['none', '', 'inline', 'inline-block', 'contents'].includes(getComputedStyle(child).display))) { return; }
            if (!this.rows.has(node) && (collect || !this.pending.has(node)) && translatableBlock(this.source(node), pageLanguage(node))) {
                if (collect) {
                    collect(node);
                } else {
                    this.io?.observe(node);
                }
            }
        });
    }

    /**
     * Switch presentation without replacing, moving or serializing original nodes.
     * @param {Element} [target] Only paint this row when rendering or expanding it.
     */
    paint(target) {
        for (const original of target ? [target] : this.rows.keys()) {
            const row = this.rows.get(original);
            if (!row) { continue; }
            const only = this.prefs.mode === 'translation' && !row.manual && !row.node.classList.contains('study-page-error');
            const hidden = only && row.originalToggle?.getAttribute('aria-expanded') !== 'true';
            original.classList.toggle('study-original-hidden', hidden);
            row.node.dataset.only = String(hidden);
            if (row.originalToggle) { row.originalToggle.hidden = !only; }
        }
    }

    /** @param {Element} original */
    restore(original) {
        this.rows.get(original)?.node.remove();
        this.rows.delete(original);
        original.classList.remove('study-original-hidden');
        if (!this.active && this.rows.size === 0) {
            this.mo?.disconnect();
            this.mo = null;
        }
    }

    /**
     * @param {Element} original
     * @param {string} text
     * @param {string} translation
     * @param {boolean} [manual]
     * @param {boolean} [failed]
     * @param {()=>boolean} [sourceIsCurrent] Applies to standalone inline sentence translations.
     * @returns {HTMLElement}
     */
    render(original, text, translation, manual = false, failed = false, sourceIsCurrent) {
        this.restore(original);
        const node = document.createElement('div');
        node.className = 'study-page-translation scan-disable';
        if (failed) { node.classList.add('study-page-error'); }
        node.lang = 'zh-CN';
        node.textContent = translation;
        node.dataset.original = text;
        original.after(node);
        let originalToggle;
        if (!manual && !failed && original.querySelector(ORIGINAL_CONTROLS)) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'study-page-original-toggle';
            button.textContent = '展开原文';
            button.setAttribute('aria-expanded', 'false');
            button.onclick = (event) => {
                const expand = button.getAttribute('aria-expanded') !== 'true';
                button.setAttribute('aria-expanded', String(expand));
                button.textContent = expand ? '收起原文' : '展开原文';
                this.paint(original);
                if (expand && event.detail === 0) { /** @type {?HTMLElement} */ (original.querySelector(ORIGINAL_CONTROLS))?.focus(); }
            };
            originalToggle = button;
            node.append(button);
        }
        this.rows.set(original, {node, text, snapshot: this.source(original), language: pageLanguage(original), manual, originalToggle, sourceIsCurrent});
        if (sourceIsCurrent) { this.watchChanges(); }
        this.paint(original);
        return node;
    }

    /**
     * @param {string} text
     * @param {string} language
     * @param {SubtitleEngine} engine
     * @param {()=>boolean} isCurrent
     * @returns {Promise<string>}
     */
    async requestText(text, language, engine, isCurrent) {
        const config = /** @type {TranslationModel} */ (await studyCall('subtitleSettings'));
        const chunks = [];
        for (const part of translationChunks(text)) {
            if (!isCurrent()) { throw new DOMException('已取消', 'AbortError'); }
            const key = JSON.stringify([part, language, engine, config.model, config.effort]);
            let task = this.cache.get(key);
            if (!task) {
                task = this.translate(part, {language, engine, config});
                this.cache.set(key, task);
                task.catch(() => this.cache.delete(key));
            }
            chunks.push((await runTranslationTasks([() => task]))[0]);
        }
        return chunks.join('\n');
    }

    /**
     * @param {Element} original
     * @param {boolean} [manual]
     */
    async translateNode(original, manual = false) {
        const text = this.source(original);
        const language = pageLanguage(original);
        const {version, pending} = this;
        if (!translatableBlock(text, language) || pending.has(original)) { return; }
        const sameSource = () => pageLanguage(original) === language && this.source(original) === text;
        const current = () => version === this.version && original.isConnected && sameSource();
        pending.add(original);
        ++this.busy;
        document.dispatchEvent(new Event('study-page-change'));
        try {
            const {engine} = await readSubtitlePrefs();
            if (!current()) { return; }
            if (!manual && !await this.approve(engine)) {
                if (this.active && version === this.version) { this.stop(); }
                return;
            }
            if (!current()) { return; }
            const result = await this.requestText(text, language, engine, current);
            if ((this.active || manual) && current()) { this.render(original, text, result, manual); }
        } catch (error) {
            if ((this.active || manual) && current()) {
                const node = this.render(original, text, `这段没翻译成功：${reasonOf(error)} · 点击重试`, manual, true);
                node.onclick = () => { void this.translateNode(original, manual); };
            }
        } finally {
            pending.delete(original);
            if (pending === this.pending) {
                --this.busy;
                document.dispatchEvent(new Event('study-page-change'));
                if (this.active && original.isConnected && !sameSource()) { this.scan(original); }
            }
        }
    }

    /** Selection and sentence hover share requests, rendering and original-node restoration. */
    bindSelection() {
        document.addEventListener('pointerdown', (event) => {
            const card = this.selectionCard;
            if (card && card.dataset.pinned !== 'true' && event.target instanceof Node && !card.contains(event.target)) { this.closeSelectionCard(); }
        });
        document.addEventListener('pointermove', (event) => {
            this.pointer = event.target instanceof Element ? event.target : null;
            this.point = {x: event.clientX, y: event.clientY};
        });
        document.addEventListener('selectionchange', () => this.showSelection());
        document.addEventListener('keydown', (event) => { this.hoverKeyOnly = event.key === this.prefs.hoverKey && !event.ctrlKey && !event.metaKey && (!event.altKey || event.key === 'Alt') && !this.editing(event.target); });
        document.addEventListener('keyup', (event) => {
            if (event.key !== this.prefs.hoverKey || !this.hoverKeyOnly || this.editing(event.target)) { return; }
            this.hoverKeyOnly = false;
            const original = this.pointer?.closest('p,li,h1,h2,h3,h4,h5,h6,blockquote,div');
            if (!original || original.closest(SKIP)) { return; }
            const caret = document.caretRangeFromPoint(this.point.x, this.point.y);
            if (!caret || !original.contains(caret.startContainer)) { return; }
            const prefix = document.createRange();
            prefix.selectNodeContents(original);
            prefix.setEnd(caret.startContainer, caret.startOffset);
            const offset = prefix.toString().length;
            const text = original.textContent || '';
            const ends = studySentenceEnds(text);
            const index = ends.findIndex((end) => end > offset);
            const sentence = index < 0 ? '' : text.slice(ends[index - 1] ?? 0, ends[index]).trim();
            if (!sentence) { return; }
            if (this.rows.get(original)?.text === sentence) {
                this.restore(original);
            } else if (this.selectionCard && this.selectionCard.querySelector('.study-selection-source')?.textContent === sentence) {
                this.closeSelectionCard();
            } else {
                const ui = document.createElement('div');
                ui.style.left = `${this.point.x}px`;
                ui.style.top = `${this.point.y + 20}px`;
                document.body.append(ui);
                void this.openSelection(sentence, ui, original);
            }
        });
    }

    /** Show nothing for a single word or an editable selection. */
    showSelection() {
        const selection = window.getSelection();
        const text = selection?.toString().trim() || '';
        if (this.editing(document.activeElement) || !selection?.rangeCount || this.prefs.selection === 'off' || (text.match(/\p{L}+/gu)?.length || 0) < 2) {
            this.selectionUi?.remove();
            return;
        }
        const range = selection.getRangeAt(0);
        const element = range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
        if (!element || element.closest(SKIP) || this.editing(selection.anchorNode?.parentElement || null) || this.editing(selection.focusNode?.parentElement || null)) { return; }
        const source = location.href;
        const language = pageLanguage(element);
        const previous = this.selectionSource;
        if (previous?.element === element && previous.url === source && previous.text === text && previous.language === language &&
        this.selectionUi?.isConnected && previous.range.compareBoundaryPoints(Range.START_TO_START, range) === 0 &&
        previous.range.compareBoundaryPoints(Range.END_TO_END, range) === 0) { return; }
        const selectionSource = {url: source, text, element, language, range: range.cloneRange()};
        this.selectionSource = selectionSource;
        this.selectionUi?.remove();
        const ui = document.createElement('div');
        ui.className = 'study-selection-trigger scan-disable';
        const box = [...range.getClientRects()].at(-1) || range.getBoundingClientRect();
        Object.assign(ui.style, {left: `${Math.max(4, Math.min(innerWidth - 32, box.right + 5))}px`, top: `${Math.max(4, Math.min(innerHeight - 32, box.bottom + 5))}px`});
        let original = selection.focusNode instanceof Element ? selection.focusNode : selection.focusNode?.parentElement || element;
        while (original.parentElement && ['', 'inline', 'inline-block', 'contents'].includes(getComputedStyle(original).display)) { original = original.parentElement; }
        ui.onmousedown = (event) => event.preventDefault();
        document.documentElement.append(ui);
        this.selectionUi = ui;
        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.textContent = '译';
        trigger.title = '翻译选中文字';
        trigger.setAttribute('aria-label', trigger.title);
        trigger.onclick = () => { void this.openSelection(text, ui, original, selectionSource); };
        ui.append(trigger);
        if (this.prefs.selection === 'auto') { trigger.click(); }
    }

    /** Close just the floating result, without changing any source paragraph. */
    closeSelectionCard() {
        for (const original of this.rows.keys()) {
            if (this.selectionCard?.contains(original)) { this.restore(original); }
        }
        this.selectionCard?.remove();
        this.selectionCard = null;
    }

    /**
     * @param {string} text
     * @param {HTMLElement} ui
     * @param {Element} original
     * @param {{url: string, element: Element, language: string, range: Range}} [selection]
     */
    async openSelection(text, ui, original, selection) {
        const sourceNode = original;
        const originalText = this.source(sourceNode);
        const sourceUrl = selection?.url ?? location.href;
        const languageElement = selection?.element ?? original;
        const language = selection?.language ?? pageLanguage(languageElement);
        const isCurrent = () => sourceUrl === location.href && sourceNode.isConnected && languageElement.isConnected &&
        pageLanguage(languageElement) === language && (!selection || selection.range.toString().trim() === text) &&
        this.source(sourceNode) === originalText;
        if (!isCurrent()) {
            ui.remove();
            return;
        }
        const existing = this.rows.get(original);
        if (existing && !existing.manual && !existing.node.classList.contains('study-page-error')) {
            existing.node.classList.remove('study-page-flash');
            void existing.node.offsetWidth;
            existing.node.classList.add('study-page-flash');
            ui.remove();
            return;
        }
        const inline = this.prefs.selectionDisplay !== 'card';
        /** @type {HTMLSelectElement|undefined} */
        let engineSelect;
        /** @type {HTMLButtonElement|undefined} */
        let retry;
        /** @type {SubtitleEngine|undefined} */
        let usedEngine;
        let failed = false;
        let settingsReady = Promise.resolve();
        const paintRetry = () => {
            if (retry && engineSelect) { retry.hidden = !failed && (!usedEngine || engineSelect.value === usedEngine); }
        };
        this.selectionUi = null;
        if (inline) {
            ui.remove();
        } else {
            this.closeSelectionCard();
            this.selectionCard = ui;
            ui.className = 'study-page-tools study-selection-card scan-disable';
            ui.dataset.studyUi = '';
            ui.style.maxHeight = '70vh';
            ui.style.overflow = 'auto';
            ui.style.left = `${Math.max(8, Math.min(innerWidth - 368, Number.parseFloat(ui.style.left)))}px`;
            ui.style.top = `${Math.max(8, Math.min(innerHeight - 300, Number.parseFloat(ui.style.top)))}px`;
            ui.replaceChildren();
            const header = document.createElement('header');
            const engine = document.createElement('select');
            engineSelect = engine;
            engine.setAttribute('aria-label', '翻译服务');
            fillEngineSelect(engine, (await readSubtitlePrefs()).engine);
            retry = Object.assign(document.createElement('button'), {type: 'button', textContent: '重译', title: '用当前服务重译这句', hidden: true});
            retry.dataset.selectionRetry = '';
            retry.onclick = () => { void attempt(/** @type {SubtitleEngine} */ (engine.value)); };
            engine.addEventListener('study-ui-sync', paintRetry);
            engine.onchange = () => {
                settingsReady = writeSubtitlePrefs({engine: /** @type {SubtitleEngine} */ (engine.value)}).then(() => {});
                void settingsReady.catch(() => {});
                paintRetry();
            };
            const pin = Object.assign(document.createElement('button'), {type: 'button', textContent: '📌', title: '固定'});
            pin.setAttribute('aria-pressed', 'false');
            pin.onclick = () => {
                ui.dataset.pinned = String(ui.dataset.pinned !== 'true');
                pin.setAttribute('aria-pressed', ui.dataset.pinned);
            };
            const close = Object.assign(document.createElement('button'), {type: 'button', textContent: '✕', title: '关闭'});
            close.onclick = () => this.closeSelectionCard();
            header.append(engine, retry, pin, close);
            ui.append(header);
            menuSelect(engine);
            const source = document.createElement('p');
            source.className = 'study-selection-source';
            source.textContent = text;
            const expand = Object.assign(document.createElement('button'), {type: 'button', textContent: '显示全部', hidden: true});
            expand.onclick = () => {
                source.classList.toggle('is-expanded');
                expand.textContent = source.classList.contains('is-expanded') ? '收起原文' : '显示全部';
            };
            ui.append(source, expand);
            requestAnimationFrame(() => { expand.hidden = source.scrollHeight <= source.clientHeight + 1; });
            original = source;
        }
        const dismiss = () => {
            if (inline) {
                this.restore(original);
            } else if (this.selectionCard === ui) {
                this.closeSelectionCard();
            }
        };
        const renderSelection = (/** @type {string} */ content) => {
            return this.render(original, text, content, true, false, inline ? isCurrent : void 0);
        };
        const attempt = async (/** @type {SubtitleEngine|undefined} */ expectedEngine = void 0) => {
            if (!original.isConnected || !isCurrent()) {
                dismiss();
                return;
            }
            const pending = renderSelection('翻译中…');
            const waiting = () => original.isConnected && this.rows.get(original)?.node === pending;
            try {
                await settingsReady;
                const {engine} = await readSubtitlePrefs();
                if (!waiting()) { return; }
                if (!isCurrent()) {
                    dismiss();
                    return;
                }
                if (expectedEngine && expectedEngine !== engine) { throw new Error('翻译服务刚换了，请按现在的选择重译。'); }
                usedEngine = engine;
                failed = false;
                paintRetry();
                const translation = await this.requestText(text, language, engine, () => waiting() && isCurrent());
                if (!waiting()) { return; }
                if (!isCurrent()) {
                    dismiss();
                    return;
                }
                const node = renderSelection(translation);
                if (inline) { node.classList.add('study-selection-translation'); }
                const tools = document.createElement('span');
                tools.className = 'study-selection-actions';
                for (const [icon, label] of [['🔊', '朗读'], ['⧉', '复制'], ['☆', '记住这句'], ['✕', '收起']]) {
                    if (label === '记住这句' && language !== 'en') { continue; }
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.textContent = icon;
                    button.title = label;
                    button.setAttribute('aria-label', label);
                    button.onclick = (event) => {
                        event.stopPropagation();
                        void (async () => {
                            if (label === '复制') {
                                await navigator.clipboard.writeText(translation);
                                button.textContent = '✓';
                            }
                            if (label === '朗读') {
                                const voice = speechSynthesis.getVoices().find((v) => v.lang.split('-')[0].toLowerCase() === language);
                                if (voice) {
                                    await new TextToSpeechAudio(text, voice).play();
                                } else {
                                    button.title = '这个语言的朗读声音还没准备好，请再点一次';
                                }
                            }
                            if (label === '记住这句') {
                                if (!isCurrent()) { throw new Error('页面或原句已经换了，请在当前文章重新选中这句。'); }
                                button.disabled = true;
                                const row = /** @type {import('study').LibraryRecord} */ (await studyCall('pageSentenceSave', {sentence: text, translation, source: sourceUrl}));
                                if (row?.vaultSaved !== true) { throw new Error('没有收到保存确认，请先到学习库核对。'); }
                                button.textContent = '★';
                                button.title = row?.localSyncIncomplete ? LOCAL_SYNC_INCOMPLETE_TEXT : '已记住';
                                button.setAttribute('aria-label', button.title);
                            }
                            if (label === '收起') {
                                if (inline) {
                                    this.restore(original);
                                } else {
                                    this.closeSelectionCard();
                                }
                            }
                        })().catch((error) => {
                            button.disabled = false;
                            button.title = `没完成：${String(error)}`;
                            button.setAttribute('aria-label', button.title);
                        });
                    };
                    tools.append(button);
                }
                node.append(tools);
            } catch (error) {
                if (!waiting()) { return; }
                if (!isCurrent()) {
                    dismiss();
                    return;
                }
                failed = true;
                paintRetry();
                pending.textContent = '没翻译成功：' + reasonOf(error);
                if (inline) {
                    const button = Object.assign(document.createElement('button'), {type: 'button', className: 'study-page-original-toggle', textContent: '重试'});
                    button.onclick = () => { void attempt(); };
                    pending.append(button);
                }
            }
        };
        await attempt(/** @type {SubtitleEngine|undefined} */ (engineSelect?.value));
    }

    /** @returns {Promise<void>} */
    async toggle() {
        if (this.active) {
            this.stop();
            return;
        }
        const version = this.version;
        if (!await this.approve((await readSubtitlePrefs()).engine) || this.active || version !== this.version) { return; }
        for (const [original, row] of this.rows) {
            if (row.manual && !original.closest('.study-selection-card')) { this.restore(original); }
        }
        this.active = true;
        const generation = ++this.version;
        this.io = new IntersectionObserver((entries) => {
            if (generation !== this.version) { return; }
            for (const entry of entries) {
                if (entry.isIntersecting) {
                    this.pageQueue.add(entry.target);
                } else {
                    this.pageQueue.delete(entry.target);
                }
            }
            this.drainPageQueue();
        });
        this.watchChanges();
        this.scan(document.body);
    }

    /** The observer keeps reporting visibility until a paragraph is ready to start. */
    drainPageQueue() {
        while (this.active && this.pageRunning < PAGE_CONCURRENCY) {
            const target = this.pageQueue.values().next().value;
            if (!target) { return; }
            this.pageQueue.delete(target);
            this.io?.unobserve(target);
            if (!target.isConnected) { continue; }
            const generation = this.version;
            ++this.pageRunning;
            void this.translateNode(target).finally(() => {
                if (generation !== this.version) { return; }
                --this.pageRunning;
                this.drainPageQueue();
            });
        }
    }

    /** Keep rendered translations attached to the original text in either mode. */
    watchChanges() {
        if (this.mo) { return; }
        this.mo = new MutationObserver((records) => {
            /** @type {Set<Element>} */
            const roots = new Set();
            for (const [original, row] of this.rows) {
                if (original.isConnected && row.node.previousElementSibling === original && row.sourceIsCurrent?.() !== false) { continue; }
                // A page can move a paragraph or remove its translation without replacing the original.
                this.restore(original);
                if (original.isConnected && !row.manual) { roots.add(original); }
            }
            if (!this.active) { return; }
            for (const record of records) {
                const root = record.target instanceof Element ? record.target : record.target.parentElement;
                if (!root || root.closest(SKIP)) { continue; }
                if (record.attributeName === 'lang') {
                    for (const [original, row] of this.rows) {
                        if (!row.manual && root.contains(original) && row.language !== pageLanguage(original)) {
                            this.restore(original);
                            roots.add(original);
                        }
                    }
                    roots.add(root === document.documentElement ? document.body : root);
                    continue;
                }
                const changed = [...record.addedNodes, ...record.removedNodes];
                if (record.type === 'childList' && changed.every((node) => node instanceof Element && node.matches('.study-page-translation'))) { continue; }
                let host = root;
                for (let parent = /** @type {?Element} */ (root); parent; parent = parent.parentElement) {
                    const row = this.rows.get(parent);
                    if (row && row.snapshot !== this.source(parent)) {
                        this.restore(parent);
                        host = parent;
                        break;
                    }
                }
                for (const node of record.addedNodes.length > 0 ? record.addedNodes : [host]) {
                    let block = node instanceof Element ? node : host;
                    if (block.closest(SKIP)) { continue; }
                    while (block.parentElement && ['', 'inline', 'inline-block', 'contents'].includes(getComputedStyle(block).display)) { block = block.parentElement; }
                    roots.add(block);
                }
            }
            for (const root of roots) { this.scan(root); }
        });
        this.mo.observe(document.body, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'open', 'lang']});
        this.mo.observe(document.documentElement, {attributes: true, attributeFilter: ['lang']});
    }

    /** Restore page markup; late translation replies cannot reinsert content. */
    stop() {
        this.active = false;
        this.approval?.abort.abort();
        this.approval = null;
        ++this.version;
        this.pageQueue.clear();
        this.pageRunning = 0;
        this.io?.disconnect();
        this.mo?.disconnect();
        this.mo = null;
        for (const original of this.rows.keys()) { this.restore(original); }
        this.pending = new WeakSet();
        this.busy = 0;
        this.selectionUi?.remove();
        this.closeSelectionCard();
        document.dispatchEvent(new Event('study-page-change'));
    }
}

/**
 * Shared popup/settings controls, backed by the same preferences.
 * @param {ParentNode} root
 * @param {chrome.tabs.Tab} [tab]
 */
export async function preparePageControls(root, tab) {
    const query = (/** @type {string} */ id) => /** @type {HTMLInputElement|null} */ (root.querySelector(`#${id}`));
    const mode = /** @type {HTMLSelectElement|null} */ (root.querySelector('#page-mode'));
    const engine = /** @type {HTMLSelectElement|null} */ (root.querySelector('#page-engine'));
    const auto = query('page-auto');
    const ball = query('page-ball');
    const ballRestore = /** @type {HTMLAnchorElement|null} */ (root.querySelector('#page-ball-restore'));
    const site = query('page-site');
    const sites = /** @type {HTMLTextAreaElement|null} */ (root.querySelector('#page-sites'));
    const marks = query('page-marks');
    const video = query('page-video');
    const selection = /** @type {HTMLSelectElement|null} */ (root.querySelector('#page-selection'));
    const hoverKey = query('page-hover-key');
    const display = /** @type {HTMLSelectElement|null} */ (root.querySelector('#page-selection-display'));
    const button = root.querySelector('#page-toggle');
    const host = tab?.url && /^https?:/.test(tab.url) ? new URL(tab.url).hostname : '';
    const paint = async () => {
        const prefs = await readPagePrefs();
        if (engine) {
            fillEngineSelect(engine, (await readSubtitlePrefs()).engine);
        }
        const hint = root.querySelector('#page-selection-hint');
        if (hint) { hint.textContent = `选中句子点「译」；鼠标停在句子上按 ${prefs.hoverKey} 翻译这一句`; }
        if (selection) {
            selection.value = prefs.selection;
            selection.dispatchEvent(new Event('study-ui-sync'));
        }
        if (hoverKey) { hoverKey.value = prefs.hoverKey; }
        if (display) {
            display.value = prefs.selectionDisplay;
            display.dispatchEvent(new Event('study-ui-sync'));
        }
        if (mode) {
            mode.value = prefs.mode;
            mode.dispatchEvent(new Event('study-ui-sync'));
        }
        if (auto) { auto.checked = prefs.auto; }
        if (ball) { ball.checked = prefs.ball; }
        if (ballRestore) {
            const hiddenHere = Boolean(host && prefs.ballSites[host]?.hidden);
            ballRestore.hidden = !host || (prefs.ball && !hiddenHere);
            ballRestore.dataset.restore = String(prefs.ball && hiddenHere);
            ballRestore.textContent = prefs.ball ? '恢复本站悬浮球' : '悬浮球已关闭 · 去设置开启';
            ballRestore.href = prefs.ball ? '#' : '/settings.html#page-ball';
        }
        if (site) {
            site.checked = prefs.sites.includes(host);
            site.disabled = !host;
        }
        if (sites) { sites.value = prefs.sites.join('\n'); }
        if (marks) {
            const setting = /** @type {{enabled?:boolean}|undefined} */ ((await chrome.storage.local.get(WORD_MARKS_KEY))[WORD_MARKS_KEY]);
            marks.checked = setting?.enabled !== false;
        }
        if (video) { video.checked = (await readSubtitlePrefs()).enabled; }
    };
    engine?.addEventListener('change', () => { void writeSubtitlePrefs({engine: /** @type {import('./subtitle-prefs.js').SubtitleEngine} */ (engine.value)}); });
    selection?.addEventListener('change', () => { void writePagePrefs({selection: /** @type {PagePrefs['selection']} */ (selection.value)}); });
    display?.addEventListener('change', () => { void writePagePrefs({selectionDisplay: /** @type {PagePrefs['selectionDisplay']} */ (display.value)}); });
    hoverKey?.addEventListener('keydown', (event) => {
        if (event.key !== 'Tab') {
            event.preventDefault();
            void writePagePrefs({hoverKey: event.key});
        }
    });
    mode?.addEventListener('change', () => { void writePagePrefs({mode: /** @type {PagePrefs['mode']} */ (mode.value)}); });
    ball?.addEventListener('change', () => { void writePagePrefs({ball: ball.checked}); });
    ballRestore?.addEventListener('click', (event) => {
        if (ballRestore.dataset.restore !== 'true') { return; }
        event.preventDefault();
        void writePagePrefs({ballSite: {host, hidden: false}});
    });
    auto?.addEventListener('change', () => { void writePagePrefs({auto: auto.checked}); });
    site?.addEventListener('change', () => { void writePagePrefs({alwaysSite: {host, enabled: site.checked}}); });
    sites?.addEventListener('change', () => { void writePagePrefs({sites: sites.value.split(/\s+/).filter(Boolean)}); });
    marks?.addEventListener('change', () => {
        void chrome.storage.local.get(WORD_MARKS_KEY).then((data) => {
            const prior = /** @type {Record<string,unknown>} */ (data[WORD_MARKS_KEY]);
            return chrome.storage.local.set({[WORD_MARKS_KEY]: {...prior, enabled: marks.checked}});
        });
    });
    video?.addEventListener('change', () => { void writeSubtitlePrefs({enabled: video.checked}); });
    button?.addEventListener('click', () => {
        if (tab?.id) {
            void chrome.tabs.sendMessage(tab.id, {studyPage: 'toggle'}, {frameId: 0}).then((/** @type {{error?:string,active:boolean}} */ r) => {
                button.textContent = r?.error || (r?.active ? '显示原文' : '翻译本页');
            }, () => {
                button.textContent = '请先刷新这个网页';
            });
        }
    });
    if (tab?.id && button) {
        void chrome.tabs.sendMessage(tab.id, {studyPage: 'state'}, {frameId: 0}).then((/** @type {{active:boolean}} */ r) => {
            button.textContent = r?.active ? '显示原文' : '翻译本页';
        }, () => {});
    }
    chrome.storage.onChanged.addListener(() => { void paint(); });
    await paint();
}

export {translateText};
