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

import {CARD_CATALOG} from '../study/card-catalog.js';
import {timedUrl} from '../study/media-key.js';
import {studyCall} from '../study/study-client.js';
import {prepareStudyWorkspace} from './study-workspace.js';
import {updateStudySourcePreview, prepareParallelSentence} from './study-translation.js';
import {explainWordForm, findFormExample} from './study-word-forms.js';
import {chromeTranslate} from '../study/free-translators.js';
import {readSubtitlePrefs} from '../study/subtitle-prefs.js';
import {WORD_STATUS_KEY, createResumeUrl, createSourceLibraryUrl, createWordLibraryUrl, librarySource, savedStudyLanguage, savedStudyRecordId} from '../study/study-data.js';
import {timeLabel} from '../study/subtitle-session.js';
import {markWordKnown, wordInfo} from '../study/word-marks.js';

/**
 * @param {unknown} value
 * @returns {string}
 */
const cleanText = (value) => (typeof value === 'string' ? value : '');
/**
 * @param {unknown} value
 * @returns {unknown[]}
 */
const asArray = (value) => (Array.isArray(value) ? value : []);
/**
 * @param {unknown} value
 * @returns {value is string}
 */
const validId = (value) => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const LIBRARY_PATH = '/study-library.html';

/**
 * A reading-first view over the existing lookup, journal and save controls.
 * No new model, save pipeline, collection, or learning identity is created here.
 * @param {import('./display.js').Display} display
 * @param {{call?: typeof studyCall}} options
 */
export function prepareStudyFocus(display, {call = studyCall} = {}) {
    const d = document;
    if (d.documentElement.dataset.studyFocusReady === 'true') { return; }
    d.documentElement.dataset.studyFocusReady = 'true';
    const style = d.createElement('link');
    style.rel = 'stylesheet';
    style.href = new URL('../../css/study-focus.css', import.meta.url).href;
    d.head.append(style);
    let dispose = () => {};
    let revision = 0;
    let searchWasOpen = false;
    const clear = () => {
        // The Search controller may send more than one clear event per query.
        // Do not read the temporary CSS class after dispose() has removed it.
        // Only the learner's explicit "换词" click changes this preference.
        ++revision;
        dispose();
        dispose = () => {};
    };
    display.on('contentUpdateStart', clear);
    display.on('contentClear', clear);
    display.on('contentUpdateComplete', () => {
        dispose();
        dispose = () => {};
        const token = ++revision;
        const inner = d.querySelector('.content-body-inner');
        const anchor = d.querySelector('.study-reading-anchor');
        const context = /** @type {HTMLElement|null} */ (d.querySelector('#study-context'));
        if (!inner || !anchor || !context || context.hidden) { return; }
        const source = /** @type {HTMLElement|null} */ (anchor.querySelector('.study-source'));
        if (!source) { return; }
        const entry = context.closest('.study-entry');
        const word = cleanText(display.query);
        const profileLanguage = display.getOptions?.()?.general?.language ?? 'en';
        const language = savedStudyLanguage(display.history?.state, word) ?? (profileLanguage === 'ja' ? 'ja' : 'en');
        const sentenceState = display.history?.state?.sentence;
        const original = cleanText(sentenceState?.text) || word;
        const subtitleSource = Boolean(sentenceState?.studySubtitle);
        const savedRecordId = savedStudyRecordId(display.history?.state, word);
        const savedEntry = savedRecordId ? display.history?.state?.savedRecordEntry : null;
        const savedWithoutDictionary = savedEntry && display.dictionaryEntries?.length === 0;
        const savedMeaning = savedWithoutDictionary ? savedEntry.meaning?.trim() || savedEntry.sense?.gloss?.trim() || '' : '';
        const savedNotes = savedWithoutDictionary ? savedEntry.notes?.trim() || '' : '';
        const sourceUrlCurrent = cleanText(display.history?.state?.url);
        const sourceTitleCurrent = cleanText(display.history?.state?.documentTitle);
        const sourceTimeCurrent = display.history?.state?.videoTime;
        const mediaToken = cleanText(display.history?.state?.studyMediaToken);
        const sourceLabel = source.querySelector('.study-source-label')?.textContent || '';
        // A dictionary gloss or a bare headword is not the page or subtitle the user is reading.
        const dictionarySource = sentenceState?.sourceKind === 'dictionary' || sourceLabel.includes('来自词典解释') || sourceLabel.includes('暂无完整原句');
        const hasSentence = !dictionarySource && original.trim().toLowerCase() !== word.trim().toLowerCase();
        const dictionaryEntry = display.dictionaryEntries?.[0];
        const lemma = savedEntry?.lemma || (dictionaryEntry?.type === 'term' ? cleanText(dictionaryEntry.headwords?.[0]?.term) : '');
        const owner = {word, language, sentence: original, ...(lemma ? {lemma} : {})};
        if (validId(savedRecordId)) { context.dataset.studyRecordId = savedRecordId; }
        const current = () => token === revision && shell.isConnected;
        /** @type {[Element, Comment][]} */
        const homes = [];
        /** @type {{disconnect: () => void}[]} */
        const observers = [];
        /** @type {Element[]} */
        const owned = [];
        let resizeFollowup = () => {};
        /**
         * @template {keyof HTMLElementTagNameMap} K
         * @param {K} tag
         * @param {string} cls
         * @param {string} [text]
         * @returns {HTMLElementTagNameMap[K]}
         */
        const make = (tag, cls, text = '') => {
            const el = d.createElement(tag);
            el.className = cls;
            el.textContent = text;
            return el;
        };
        /**
         * @param {string} text
         * @param {string} [label]
         * @returns {HTMLButtonElement}
         */
        const button = (text, label = text) => {
            const el = d.createElement('button');
            el.className = 'sf-button scan-disable';
            el.textContent = text;
            el.type = 'button';
            el.setAttribute('aria-label', label);
            return el;
        };
        /**
         * @param {Element|null|undefined} node
         * @param {Element} parent
         */
        const move = (node, parent) => {
            if (!node || !node.parentNode) { return; }
            const mark = d.createComment('study-focus-home');
            node.before(mark);
            homes.push([node, mark]);
            parent.append(node);
        };
        const shell = make('section', 'study-focus-shell');
        shell.setAttribute('aria-label', hasSentence ? '当前语境学习' : '单词查询');
        shell.classList.toggle('sf-no-source', !hasSentence);
        // Keep the actual display entry and all upstream event handlers intact.
        (entry || inner).prepend(shell); owned.push(shell);
        d.documentElement.classList.add('study-focus-active');
        const heading = make('header', 'sf-heading');
        const title = make('div', 'sf-word');
        const wordNode = make('strong', '', word);
        const ipa = make('span', 'sf-ipa', anchor.querySelector('.study-reading-phonetic')?.textContent || '');
        title.append(wordNode, ipa);
        const known = button('✓ 认识了', '只标记这个词，不改 Anki 复习'); known.hidden = true;
        title.append(known);
        /** @param {{words?: Record<string, unknown>}|undefined} stored */
        const paintKnown = (stored) => {
            if (!current()) { return; }
            const info = wordInfo(owner.lemma || word, stored?.words || {}) || wordInfo(word, stored?.words || {});
            known.hidden = !info; known.disabled = info?.manualKnown === true;
            known.textContent = info?.manualKnown ? '✓ 已认识' : '✓ 认识了';
        };
        void chrome.storage.local.get(WORD_STATUS_KEY).then((stored) => paintKnown(/** @type {{words?: Record<string, unknown>}|undefined} */ (stored[WORD_STATUS_KEY])));
        /**
         * @param {Record<string, chrome.storage.StorageChange>} changes
         * @param {string} area
         */
        const knownChanged = (changes, area) => {
            if (area === 'local' && changes[WORD_STATUS_KEY]) { paintKnown(/** @type {{words?: Record<string, unknown>}|undefined} */ (changes[WORD_STATUS_KEY].newValue)); }
        };
        chrome.storage.onChanged.addListener(knownChanged);
        known.onclick = () => {
            known.disabled = true;
            void markWordKnown(owner.lemma || word).catch(() => {
                if (current()) {
                    known.disabled = false;
                }
            });
        };
        const sound = button('发音', '播放当前词的发音');
        const play = /** @type {HTMLElement|null|undefined} */ (entry?.querySelector('[data-action="play-audio"]'));
        sound.disabled = !play;
        sound.addEventListener('click', () => {
            if (current()) {
                play?.click();
            }
        });
        // One visible play control. The original button stays for hotkeys and the source menu.
        if (play) { play.classList.add('sf-audio-primary-hidden'); }
        const audioTools = make('div', 'sf-audio-tools');
        audioTools.append(sound);
        const sourceMenu = entry?.querySelector('.study-audio-sources');
        if (sourceMenu) {
            sourceMenu.textContent = '发音来源 ▾';
            move(sourceMenu, audioTools);
        }
        const navigation = make('nav', 'sf-navigation');
        navigation.setAttribute('aria-label', '学习导航');
        const libraryLink = make('a', 'sf-link scan-disable', '学习库');
        libraryLink.href = LIBRARY_PATH;
        libraryLink.target = '_blank';
        libraryLink.rel = 'noopener noreferrer';
        navigation.append(libraryLink);
        // A full word card can be opened in Yomitan's old Search page at
        // ~400x250. Keep the original search controls available on demand,
        // instead of letting its intro and search form obscure the first sense.
        if (d.documentElement.dataset.pageType === 'search') {
            const searchBox = /** @type {?HTMLTextAreaElement} */ (d.querySelector('#search-textbox'));
            const searchHeader = d.querySelector('#sticky-search-header');
            if (searchBox && searchHeader) {
                const searchToggle = button('换词', '展开搜索其他单词');
                searchToggle.classList.add('sf-search-toggle');
                searchToggle.setAttribute('aria-controls', 'sticky-search-header');
                d.documentElement.classList.toggle('sf-search-open', searchWasOpen);
                searchToggle.setAttribute('aria-expanded', String(searchWasOpen));
                searchToggle.textContent = searchWasOpen ? '收起搜索' : '换词';
                searchToggle.addEventListener('click', () => {
                    if (!current()) { return; }
                    const expanded = !d.documentElement.classList.contains('sf-search-open');
                    searchWasOpen = expanded;
                    d.documentElement.classList.toggle('sf-search-open', expanded);
                    searchToggle.setAttribute('aria-expanded', String(expanded));
                    searchToggle.textContent = expanded ? '收起搜索' : '换词';
                    if (expanded) {
                        searchBox.focus();
                    } else if (d.activeElement === searchBox) {
                        searchToggle.focus();
                    }
                });
                audioTools.prepend(searchToggle);
                if (!searchWasOpen && d.activeElement === searchBox) { searchToggle.focus({preventScroll: true}); }
            }
        }
        const headerSense = make('div', hasSentence ? 'sf-header-sense' : 'sf-header-sense sf-standalone-sense');
        heading.append(title, audioTools, navigation, headerSense);
        const sourcePane = make('section', 'sf-source-pane');
        sourcePane.setAttribute('aria-label', '原句与译文');
        sourcePane.hidden = !hasSentence;
        const sourceReading = make('div', 'sf-source-reading');
        sourcePane.append(sourceReading);
        move(source, sourceReading);
        const tabs = make('nav', 'sf-tabs'); tabs.setAttribute('role', 'tablist');
        tabs.setAttribute('aria-label', '学习内容');
        const body = make('div', 'sf-body');
        const learn = make('section', 'sf-learn');
        const dictionary = make('section', 'sf-dictionary');
        const dictionaryHeading = make('div', 'sf-dictionary-heading-dock');
        const dictionaryScroll = make('div', 'sf-dictionary-scroll');
        dictionaryScroll.setAttribute('aria-label', '英文释义、例句与词形资料');
        const dictionaryPager = make('div', 'sf-dictionary-pager');
        dictionary.append(dictionaryHeading, dictionaryScroll, dictionaryPager);
        const records = make('section', 'sf-records');
        const panels = [learn, dictionary, records];
        const labels = ['词义与原句', '详细词典', '我的记录'];
        const tabButtons = labels.map((label, index) => {
            const tab = button(label); tab.className = 'sf-tab scan-disable';
            tab.setAttribute('role', 'tab');
            tab.id = `study-focus-${token}-tab-${index}`;
            panels[index].id = `study-focus-${token}-panel-${index}`;
            panels[index].setAttribute('role', 'tabpanel');
            panels[index].setAttribute('aria-labelledby', tab.id);
            tab.setAttribute('aria-controls', panels[index].id);
            tab.addEventListener('click', () => select(index));
            tab.addEventListener('keydown', (e) => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) { return; }
                e.preventDefault();
                const next = e.key === 'Home' ? 0 : (e.key === 'End' ? 2 : (index + (e.key === 'ArrowRight' ? 1 : 2)) % 3);
                select(next); tabButtons[next].focus();
            });
            tabs.append(tab); return tab;
        });
        // A standalone lookup still starts with its Chinese meaning, not a blank AI panel.
        let activeTab = 0;
        /** @param {number} index */
        const select = (index) => {
            activeTab = index;
            for (const [i, panel] of panels.entries()) { panel.hidden = i !== index; }
            for (const [i, tab] of tabButtons.entries()) {
                tab.setAttribute('aria-selected', String(i === index)); tab.tabIndex = i === index ? 0 : -1;
            }
            shell.dataset.panel = String(index);
            // The original sentence belongs to the first learning page only.
            sourcePane.hidden = !hasSentence || index !== 0;
            headerSense.hidden = index === 2;
            if (index !== 0) { readingGloss.hidden = true; }
            requestAnimationFrame(resizeFollowup);
        };
        body.append(...panels);
        shell.append(heading, tabs, body);

        // Keep the original meaning/preview data for the shared header and saving,
        // but show only the full English dictionary as the main second-page content.
        const dictionaryReference = make('div', 'sf-dictionary-reference');
        dictionaryReference.hidden = true;
        const dictionaryInfo = make('section', 'sf-dictionary-info');
        const dictionaryForms = make('section', 'sf-dictionary-forms');
        dictionaryForms.hidden = true;
        const dictionaryEtymology = make('section', 'sf-dictionary-etymology');
        const entryHeader = entry?.querySelector('.entry-header');
        move(entryHeader, dictionaryInfo);
        move(anchor.querySelector('.study-reading-meaning'), dictionaryReference);
        move(anchor.querySelector('.study-reading-english'), dictionaryReference);
        const wordFacts = make('div', 'sf-word-facts');
        const factNodes = entryHeader?.querySelectorAll('[data-study-meta-role="tags"], [data-sc-study-role="tags"], [data-study-meta-role="frequency"], [data-sc-study-role="frequency"]') || [];
        for (const node of factNodes) { move(node, wordFacts); }
        const readingInfo = anchor.querySelector('.study-reading-info');
        move(readingInfo, factNodes.length > 0 ? dictionaryReference : wordFacts);
        if (wordFacts.textContent?.trim()) {
            wordFacts.title = wordFacts.textContent.trim();
            headerSense.before(wordFacts); owned.push(wordFacts);
        }
        move(entry?.querySelector('.study-dictionary-details'), dictionaryScroll);
        const dictDisclosure = /** @type {HTMLDetailsElement|null} */ (dictionary.querySelector('.study-dictionary-details'));
        if (dictDisclosure) { dictDisclosure.open = true; }
        const originalDictionary = /** @type {HTMLDetailsElement|null} */ (dictionary.querySelector('.study-original-dictionary'));
        if (originalDictionary) { originalDictionary.open = true; }
        // Keep one dictionary content scroller; its two toolbars never scroll away.
        move(dictionary.querySelector('.study-dictionary-heading'), dictionaryHeading);
        move(dictionary.querySelector('.study-dictionary-status'), dictionaryHeading);
        move(dictionary.querySelector('.study-dictionary-pagination'), dictionaryPager);
        dictionaryHeading.hidden = !dictionaryHeading.childElementCount;
        dictionaryPager.hidden = !dictionaryPager.childElementCount;
        /** @type {Map<HTMLDetailsElement, {open: boolean, hidden: boolean}>} */
        const referenceStates = new Map();
        const seenReferences = new Set();
        for (const label of /** @type {NodeListOf<HTMLElement>} */ (dictionaryScroll.querySelectorAll('[data-sc-content=summary-entry]'))) {
            if (!['词形与语法', '词源', 'Grammar', 'Etymology'].includes(label.textContent?.trim() || '')) { continue; }
            const details = label.closest('details');
            if (!details || referenceStates.has(details)) { continue; }
            const dict = details.closest('[data-dictionary]')?.getAttribute('data-dictionary') || '';
            const signature = dict ? `${dict}:${details.textContent?.replace(/\s+/g, ' ').trim()}` : '';
            const duplicate = Boolean(signature && seenReferences.has(signature));
            if (signature) { seenReferences.add(signature); }
            const grammar = ['词形与语法', 'Grammar'].includes(label.textContent?.trim() || '');
            const sourceScope = details.closest('.definition-item');
            move(details, grammar ? dictionaryForms : dictionaryEtymology);
            referenceStates.set(details, {open: details.open, hidden: details.hidden});
            details.open = true;
            if (!grammar) { details.classList.add('sf-etymology'); }
            if (grammar) {
                const countability = details.textContent?.match(/\b(countable and uncountable|uncountable|countable)\b/i)?.[0].toLowerCase();
                const caption = new Map([['countable and uncountable', '可数 / 不可数'], ['uncountable', '不可数'], ['countable', '可数']]).get(countability || '') || '';
                const pos = sourceScope?.querySelector('[data-category=partOfSpeech], [data-sc-category=partOfSpeech]') || sourceScope?.querySelector('.definition-tag-list');
                if (pos && caption && !sourceScope?.querySelector('.sf-grammar-tag')) {
                    const badge = d.createElement('span');
                    badge.className = 'sf-grammar-tag';
                    badge.textContent = caption;
                    pos.after(badge);
                    owned.push(badge);
                }
            }
            details.hidden = duplicate;
            if (dict) {
                const origin = make('span', 'sf-reference-source', ` · ${dict}`);
                label.insertBefore(origin, label.querySelector('.sf-reference-summary')); owned.push(origin);
            }
        }
        dictionaryScroll.append(dictionaryForms, dictionaryInfo, dictionaryReference, dictionaryEtymology);
        const noDictionary = display.dictionaryEntries?.length === 0 && !display.getOptions?.()?.dictionaries?.some(({enabled}) => enabled);
        const dictionaryHint = () => {
            const hint = d.createElement('p');
            hint.className = 'sf-gloss-unavailable scan-disable';
            const settings = d.createElement('a');
            settings.href = '/settings.html#dictionaries';
            settings.textContent = '词典管理 ↗';
            settings.target = '_blank';
            settings.rel = 'noopener noreferrer';
            const missing = language === profileLanguage ? '词典没找到这个词。' : '当前词典和这条笔记的语言不同。';
            hint.append(noDictionary ? '暂无中文释义，当前没有启用的词典。' : missing, settings);
            return hint;
        };
        if (savedWithoutDictionary && !noDictionary) {
            dictionaryScroll.prepend(dictionaryHint());
        }
        const formNodes = entryHeader?.querySelectorAll('[data-study-meta-role="forms"], [data-sc-study-role="forms"]') || [];
        const formText = [...formNodes].map((node) => {
            const items = [...node.querySelectorAll('.study-form-item')];
            return (items.length > 0 ? items.map((item) => item.textContent?.trim()).join(' · ') : node.textContent?.trim()) || '';
        }).filter(Boolean).join(' · ');
        let disposeForms = () => {};
        if (formText) {
            const formOrigins = [...dictionaryForms.querySelectorAll('.sf-reference-source')].map((node) => node.textContent?.trim() || '');
            // Each form is its own control: hover or focus explains it, a click pins the note.
            const formsPreview = make('div', 'sf-forms-preview scan-disable');
            formsPreview.setAttribute('role', 'group');
            formsPreview.setAttribute('aria-label', '常见词形');
            const explain = make('div', 'sf-form-explain scan-disable');
            explain.id = `sf-form-explain-${revision}`;
            explain.setAttribute('role', 'tooltip');
            explain.hidden = true;
            /** @type {?HTMLButtonElement} */
            let shownPiece = null;
            let pinned = false;
            let quietFocus = false;
            let hideTimer = 0;
            const senses = () => {
                const seen = new Set();
                const list = [];
                for (const row of shell.querySelectorAll('.sf-gloss-row')) {
                    const pos = row.querySelector('.sf-gloss-pos')?.textContent?.trim() || '';
                    const text = row.querySelector('.sf-gloss-text')?.textContent?.trim() || '';
                    if (text && !seen.has(pos + text)) {
                        seen.add(pos + text);
                        list.push({pos, text});
                    }
                }
                return list;
            };
            const exampleTexts = function *exampleTexts() {
                for (const node of dictionaryScroll.querySelectorAll('li, p, div, span')) {
                    if (node.closest('.sf-dictionary-forms, .sf-dictionary-info') || node.querySelector('li, p, div')) { continue; }
                    yield node.textContent || '';
                }
            };
            // Example translation runs only on an explicit click, through the same
            // sentence translation service the caption reader uses; results stay in memory.
            /** @type {Map<string, string>} */
            const exampleTranslations = new Map();
            let translateRun = '';
            const cancelExampleTranslation = () => {
                if (!translateRun) { return; }
                void call('subtitleCancel', {requestId: translateRun}).catch(() => {});
                translateRun = '';
            };
            /**
             * @param {string} example
             * @param {string} form
             * @returns {HTMLDivElement}
             */
            const exampleTranslation = (example, form) => {
                const holder = make('div', 'sf-form-explain-translation');
                const cached = exampleTranslations.get(example);
                if (cached) {
                    holder.append(make('p', '', cached));
                    return holder;
                }
                const action = button('翻译例句', `翻译 ${form} 的例句`);
                const status = make('span', 'sf-form-explain-status');
                status.setAttribute('role', 'status');
                action.addEventListener('click', () => {
                    if (!current() || translateRun) { return; }
                    const run = `form-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
                    translateRun = run;
                    pinned = true;
                    shownPiece?.setAttribute('aria-expanded', 'true');
                    action.disabled = true;
                    status.textContent = '正在翻译…';
                    void (async () => {
                        try {
                            // Chrome's on-device translator runs in this page; other services go through the background.
                            const local = (await readSubtitlePrefs()).engine === 'chrome' ? (await chromeTranslate([example]))[0] : '';
                            /** @type {{items?: {id: string, translation?: string, error?: string}[]}} */
                            let result = {items: [{id: 'example', translation: local}]};
                            if (!local) {
                                const config = /** @type {{model?: string, effort?: string}} */ (await call('subtitleSettings'));
                                if (translateRun !== run) { return; }
                                result = /** @type {{items?: {id: string, translation?: string, error?: string}[]}} */ (await call('subtitleTranslate', {requestId: run,
                                    items: [{id: 'example', text: example, context: `${word}：${form}`}],
                                    config: {model: config?.model, effort: config?.effort},
                                    language: 'en',
                                    title: `${word} 词形例句`}));
                            }
                            if (translateRun !== run || !current()) { return; }
                            const translation = result?.items?.[0]?.translation?.trim();
                            if (!translation) { throw new Error(result?.items?.[0]?.error || '没有取得译文'); }
                            exampleTranslations.set(example, translation);
                            holder.replaceChildren(make('p', '', translation));
                        } catch (error) {
                            if (translateRun !== run || !current()) { return; }
                            action.disabled = false;
                            action.textContent = '重试';
                            status.textContent = `翻译未完成：${error instanceof Error ? error.message : String(error)}`;
                        } finally {
                            if (translateRun === run) { translateRun = ''; }
                        }
                    })();
                });
                holder.append(action, status);
                return holder;
            };
            const hideExplain = () => {
                cancelExampleTranslation();
                clearTimeout(hideTimer);
                explain.hidden = true;
                pinned = false;
                shownPiece?.setAttribute('aria-expanded', 'false');
                shownPiece?.removeAttribute('aria-describedby');
                shownPiece = null;
            };
            /**
             * @param {HTMLButtonElement} piece
             * @param {boolean} pin
             */
            const showExplain = (piece, pin) => {
                if (!current()) { return; }
                clearTimeout(hideTimer);
                if (explain.dataset.form !== piece.dataset.form) { cancelExampleTranslation(); }
                if (shownPiece && shownPiece !== piece) {
                    shownPiece.setAttribute('aria-expanded', 'false');
                    shownPiece.removeAttribute('aria-describedby');
                }
                shownPiece = piece;
                pinned = pin || (pinned && explain.dataset.form === piece.dataset.form);
                piece.setAttribute('aria-expanded', String(pinned));
                piece.setAttribute('aria-describedby', explain.id);
                const form = piece.dataset.form || '';
                const info = explainWordForm(piece.dataset.label || '', word, senses());
                const head = make('div', 'sf-form-explain-title');
                head.append(make('strong', '', form), make('span', '', ` · ${word} 的${info.kind}`));
                const parts = [head];
                for (const line of info.usage) { parts.push(make('p', 'sf-form-explain-usage', line)); }
                if (info.sense) {
                    const sense = make('p', 'sf-form-explain-sense');
                    sense.append(make('span', 'sf-gloss-pos', info.sense.pos), ` ${info.sense.text}`);
                    parts.push(sense);
                } else if (info.missing) {
                    parts.push(make('p', 'sf-form-explain-note', info.missing));
                }
                const example = findFormExample(exampleTexts(), form);
                if (example) {
                    const line = make('p', 'sf-form-explain-example');
                    const at = example.toLocaleLowerCase().indexOf(form.toLocaleLowerCase());
                    if (at >= 0) {
                        line.append(example.slice(0, at), make('mark', '', example.slice(at, at + form.length)), example.slice(at + form.length));
                    } else { line.textContent = example; }
                    parts.push(line, exampleTranslation(example, form));
                }
                explain.replaceChildren(...parts);
                explain.dataset.form = form;
                explain.hidden = false;
                const box = formsPreview.getBoundingClientRect();
                const at = piece.getBoundingClientRect();
                explain.style.left = `${Math.max(0, Math.min(at.left - box.left, box.width - explain.offsetWidth))}px`;
            };
            const scheduleHide = () => {
                if (pinned) { return; }
                clearTimeout(hideTimer);
                hideTimer = window.setTimeout(hideExplain, 160);
            };
            for (const part of formText.split(' · ')) {
                const split = part.indexOf('：');
                const piece = /** @type {HTMLButtonElement} */ (make('button', 'sf-form-piece scan-disable'));
                piece.type = 'button';
                piece.setAttribute('aria-expanded', 'false');
                if (split > 0) {
                    const rawLabel = part.slice(0, split);
                    let label = rawLabel;
                    if (/\p{Script=Han}/u.test(label)) {
                        label = label.replace(/\b(?:pl\.|3sg\.|past\.|p\.p\.|V-ing|comp\.|superl\.)\s*/gi, '').replace(/过去式/g, '过去').replace(/过去分词/g, '分词')
                            .replace(/现在分词/g, '进行')
                            .replace(/第三人称/g, '三单')
                            .replace(/\s*\/\s*/g, '/')
                            .trim();
                    }
                    const form = part.slice(split + 1).trim();
                    piece.dataset.label = rawLabel;
                    piece.dataset.form = form;
                    piece.setAttribute('aria-label', `${label} ${form}，查看这个词形的用法`);
                    piece.append(make('span', 'sf-form-name', label), make('strong', '', form));
                } else {
                    piece.textContent = part;
                    piece.dataset.label = '';
                    piece.dataset.form = part.trim();
                }
                piece.addEventListener('mouseenter', () => showExplain(piece, false));
                piece.addEventListener('mouseleave', scheduleHide);
                piece.addEventListener('focus', () => {
                    if (!quietFocus) { showExplain(piece, false); }
                });
                piece.addEventListener('blur', () => {
                    if (!explain.contains(d.activeElement)) { scheduleHide(); }
                });
                piece.addEventListener('click', () => {
                    if (pinned && shownPiece === piece) {
                        hideExplain();
                        return;
                    }
                    showExplain(piece, true);
                });
                formsPreview.append(piece);
            }
            explain.addEventListener('mouseenter', () => clearTimeout(hideTimer));
            explain.addEventListener('mouseleave', scheduleHide);
            formsPreview.append(explain);
            /** @param {KeyboardEvent} e */
            const onFormsKey = (e) => {
                if (e.key !== 'Escape' || explain.hidden) { return; }
                const piece = shownPiece;
                hideExplain();
                quietFocus = true;
                piece?.focus();
                quietFocus = false;
            };
            /** @param {PointerEvent} e */
            const onFormsPointer = (e) => {
                if (!explain.hidden && !formsPreview.contains(/** @type {Node} */ (e.target))) { hideExplain(); }
            };
            d.addEventListener('keydown', onFormsKey);
            d.addEventListener('pointerdown', onFormsPointer);
            disposeForms = () => {
                cancelExampleTranslation();
                clearTimeout(hideTimer);
                d.removeEventListener('keydown', onFormsKey);
                d.removeEventListener('pointerdown', onFormsPointer);
            };
            for (const node of formNodes) { node.classList.add('sf-forms-original'); }
            if (formOrigins.length > 0) { formsPreview.title = formOrigins.join('\n'); }
            headerSense.before(formsPreview); owned.push(formsPreview);
        }
        const resetDictionaryScroll = () => {
            if (current()) {
                dictionaryScroll.scrollTop = 0;
            }
        };
        entry?.addEventListener('study-dictionary-pagechange', resetDictionaryScroll);
        owned.push(dictionaryForms, dictionaryInfo, dictionaryReference, dictionaryEtymology);
        /** @type {Map<Element, string|null>} */
        const quickLabels = new Map();
        const syncQuickLabels = () => {
            for (const label of dictionaryInfo.querySelectorAll('.note-actions-container [data-action="save-note"] .study-action-label')) {
                if (!quickLabels.has(label)) { quickLabels.set(label, label.textContent); }
                if (label.textContent !== '快速词典卡') { label.textContent = '快速词典卡'; }
            }
        };
        const quickObserver = new MutationObserver(syncQuickLabels);
        quickObserver.observe(dictionaryInfo, {childList: true, subtree: true});
        observers.push(quickObserver);
        syncQuickLabels();
        const direct = /** @type {HTMLElement|null} */ (dictionaryInfo.querySelector('.note-actions-container'));
        if (direct) { direct.dataset.studyQuickCard = 'true'; }

        // Reuse the existing input, save intent, feedback and request controls.
        move(context, learn);
        const focusAnswer = make('section', 'sf-answer');
        focusAnswer.setAttribute('aria-live', 'polite');
        const answerHeading = make('div', 'sf-section-label', '在这句话里');
        answerHeading.hidden = true;
        const asked = make('p', 'sf-asked'); asked.hidden = true;
        const meaning = make('div', 'sf-meaning');
        meaning.hidden = true;
        const notes = make('div', 'sf-notes'); notes.hidden = true;
        const shortGloss = make('div', 'sf-short-gloss');
        shortGloss.hidden = true;
        const noSource = make('p', 'sf-no-source-note', '暂无原句');
        noSource.hidden = hasSentence;
        const feedback = make('div', 'sf-feedback');
        focusAnswer.append(shortGloss, noSource, answerHeading, asked, meaning, notes, feedback);
        // The lexical hint is outside the content scroller for both source and word-only lookups.
        headerSense.append(shortGloss, noSource);
        context.prepend(focusAnswer);
        owned.push(focusAnswer);
        const history = /** @type {HTMLDetailsElement|null} */ (context.querySelector('.study-conversation-history'));
        const output = context.querySelector('.study-translation-output');
        const input = /** @type {HTMLTextAreaElement|null} */ (context.querySelector('.study-followup'));
        const actions = context.querySelector('.study-translation-actions');
        const inputOriginal = input ? {rows: input.getAttribute('rows'), height: input.style.height} : null;
        if (input) {
            input.placeholder = '哪一部分还不明白？可以直接用中文问。';
            input.rows = 1;
        }
        const compose = make('div', 'sf-compose');
        context.append(compose); owned.push(compose);
        // Usage and source editing are real secondary tools, never deleted.
        const usage = context.querySelector('.study-token-summary');
        if (usage) {
            move(usage, dictionaryInfo);
            usage.classList.add('sf-usage-reference');
        }
        const editSource = /** @type {HTMLDetailsElement|null} */ (context.querySelector('.study-more-actions'));
        // Correct a captured sentence beside that sentence. A word-only lookup keeps the same editor on the dictionary page.
        if (editSource) { move(editSource, hasSentence ? sourcePane : dictionaryInfo); }
        const neighborAction = editSource?.querySelector('[data-study-use-context]');
        const sourceTools = make('div', 'sf-source-tools');
        const openContextEditor = () => {
            if (current() && editSource) {
                editSource.open = true;
                resizeEditors();
            }
        };
        const translateSentence = source.querySelector('[data-study-translate-sentence]');
        if (hasSentence && (translateSentence || neighborAction)) {
            (source.querySelector('.study-source-heading') || source).append(sourceTools); owned.push(sourceTools);
            if (translateSentence) { move(translateSentence, sourceTools); }
            if (neighborAction) {
                move(neighborAction, sourceTools);
                neighborAction.classList.add('sf-button');
                neighborAction.addEventListener('click', openContextEditor);
            }
        }
        const editor = /** @type {HTMLTextAreaElement|null|undefined} */ (editSource?.querySelector('.study-source-editor'));
        const onSourceEdit = () => {
            const paragraph = source.querySelector('p');
            if (current() && paragraph && editor) {
                updateStudySourcePreview(paragraph, editor.value);
            }
        };
        const editorHeights = new Map([...editSource?.querySelectorAll('textarea') || []].map((field) => [field, field.style.height]));
        const resizeEditors = () => {
            if (!current() || !hasSentence || !editSource?.open) { return; }
            for (const field of editorHeights.keys()) {
                field.style.height = '0px';
                field.style.height = `${field.scrollHeight + 2}px`;
            }
        };
        sourcePane.addEventListener('input', resizeEditors);
        editSource?.addEventListener('toggle', resizeEditors);
        editor?.addEventListener('change', onSourceEdit);
        const allContextChildren = [...context.children];
        for (const node of allContextChildren) {
            if (node === focusAnswer || node === history || node === compose || node.matches('.study-more-actions, .study-stuck')) { continue; }
            move(node, compose);
        }
        if (input && actions) {
            compose.prepend(input);
            input.after(actions);
        }
        const save = /** @type {HTMLElement|null} */ (context.querySelector('[data-study-save="note"]'));
        const saveBar = make('div', 'sf-save-bar');
        shell.append(saveBar); owned.push(saveBar);
        if (save) {
            save.title = '保存这次学习到 Obsidian，不自动制卡；可另选单词意思或原句中的意思制卡。';
            move(save, saveBar);
        }
        const summary = make('div', 'sf-saved-summary');
        summary.setAttribute('role', 'status'); summary.hidden = true;
        saveBar.append(summary); owned.push(summary);
        for (const selector of ['.study-library-status', '.study-anki-status', '.study-pending-recovery', '.study-request-status', '.openNote']) {
            const node = context.querySelector(selector);
            if (node) { move(node, saveBar); }
        }
        const cardControls = [...context.querySelectorAll('.study-card-add-toggle')];
        for (const control of cardControls) { move(control, saveBar); }
        save?.after(...cardControls);
        const learningScroll = make('div', 'sf-learning-scroll');
        learningScroll.setAttribute('aria-label', '原句与问答内容');
        context.prepend(learningScroll); owned.push(learningScroll);
        learningScroll.append(sourcePane);
        move(context.querySelector('.study-stuck'), learningScroll);
        learningScroll.append(focusAnswer);
        move(history, learningScroll);
        const cardPanel = context.querySelector('.study-card-add');
        if (cardPanel) { move(cardPanel, learningScroll); }
        resizeFollowup = () => {
            if (!current() || !input || input.getClientRects().length === 0) { return; }
            const inputStyle = getComputedStyle(input);
            const line = Number.parseFloat(inputStyle.lineHeight) || 18;
            const padding = Number.parseFloat(inputStyle.paddingTop) + Number.parseFloat(inputStyle.paddingBottom);
            const border = Number.parseFloat(inputStyle.borderTopWidth) + Number.parseFloat(inputStyle.borderBottomWidth);
            input.style.height = '0px';
            const dock = getComputedStyle(compose);
            const available = Math.max(line + padding + border, context.clientHeight - Number.parseFloat(dock.paddingTop) - Number.parseFloat(dock.paddingBottom) - 16);
            input.style.height = `${Math.min(input.scrollHeight + border, line * 3 + padding + border, available)}px`;
        };
        const dockSizeObserver = new ResizeObserver(() => {
            shell.style.setProperty('--sf-save-height', `${saveBar.getBoundingClientRect().height}px`);
            shell.style.setProperty('--sf-input-height', `${compose.getBoundingClientRect().height}px`);
        });
        dockSizeObserver.observe(saveBar);
        dockSizeObserver.observe(compose);
        observers.push(dockSizeObserver);
        const disposeParallel = prepareParallelSentence(source, {
            call,
            isCurrent: current,
            language,
            ...(mediaToken ? {captionTranslation: (sentence) => display.invokeContentOrigin('frontendReadCaptionTranslation', {token: mediaToken, sentence})} : {}),
        });
        const readingGloss = make('div', 'sf-reading-gloss'); readingGloss.hidden = true;
        const readingWord = make('strong', '', word);
        const readingMeanings = make('span', 'sf-reading-meanings');
        readingGloss.append(readingWord, readingMeanings);
        shell.prepend(readingGloss);
        owned.push(readingGloss);
        const onReadingScroll = () => {
            readingGloss.hidden = activeTab !== 0 || headerSense.getBoundingClientRect().bottom > shell.getBoundingClientRect().top;
        };
        shell.addEventListener('scroll', onReadingScroll);
        const inputSizeObserver = new ResizeObserver(() => { resizeFollowup(); });
        inputSizeObserver.observe(context); observers.push(inputSizeObserver);
        input?.addEventListener('input', resizeFollowup);
        window.addEventListener('resize', resizeFollowup);
        window.addEventListener('resize', resizeEditors);
        const syncSave = () => {
            if (!current()) { return; }
            const note = saveBar.querySelector('.study-library-status');
            const anki = /** @type {HTMLElement|null} */ (saveBar.querySelector('.study-anki-status'));
            const failed = anki?.getAttribute('data-delivery') === 'pending' || /失败|未完成|待|错误|异常|拒绝|重试|未确认/.test(note?.textContent || '');
            summary.dataset.state = failed ? 'pending' : 'normal';
            const text = [note?.textContent, !anki?.hidden ? anki?.querySelector('span')?.textContent : ''].filter(Boolean).join(' · ');
            summary.textContent = text;
            summary.hidden = !text;
            // Keep actionable retries, open-note links and error messages visible.
            if (note) { note.classList.add('sf-visually-covered'); }
        };
        for (const node of [saveBar.querySelector('.study-library-status'), saveBar.querySelector('.study-anki-status')]) {
            if (!node) { continue; }
            const observer = new MutationObserver(syncSave);
            observer.observe(node, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden']});
            observers.push(observer);
        }

        let glossSignature = '';
        /** @param {HTMLElement} host */
        const paintDictionaryHint = (host) => {
            /**
             * @param {Iterable<Element>} rows
             * @returns {{pos: Element|null, text: string}[]}
             */
            const collect = (rows) => [...rows].map((sense) => {
                const plain = /** @type {Element} */ (sense.cloneNode(true));
                for (const node of plain.querySelectorAll('.study-pos, [data-sc-study-role="label"]')) { node.remove(); }
                const text = sense.querySelector('.study-meaning-text')?.textContent?.trim() || plain.textContent?.trim() || '';
                return {pos: sense.querySelector('.study-pos'), text};
            }).filter(({text}) => /\p{Script=Han}/u.test(text));
            let senses = collect(dictionaryReference.querySelectorAll('.study-reading-sense'));
            if (senses.length === 0) { senses = collect(entry?.querySelectorAll('.study-primary-meaning > div:not([data-sc-study-role="label"])') || []); }
            const signature = JSON.stringify(senses.map(({pos, text}) => [pos?.textContent || '', text]));
            if (signature === glossSignature) { return; }
            glossSignature = signature;
            host.replaceChildren();
            if (senses.length === 0) {
                if (noDictionary) {
                    host.append(dictionaryHint());
                } else if (!savedWithoutDictionary) {
                    host.append(make('p', 'sf-gloss-unavailable', '暂无中文释义'));
                }
                return;
            }
            /**
             * @param {Element} parent
             * @param {{pos: Element|null, text: string}} row
             */
            const appendRow = (parent, {pos, text}) => {
                const row = make('div', 'sf-gloss-row');
                if (pos) {
                    const copy = /** @type {Element} */ (pos.cloneNode(true));
                    copy.classList.add('sf-gloss-pos');
                    row.append(copy);
                }
                row.append(make('strong', 'sf-gloss-text', text)); parent.append(row);
            };
            const preview = make('div', 'sf-gloss-preview');
            for (const sense of senses) { appendRow(preview, sense); }
            host.append(preview);
            readingMeanings.replaceChildren();
            readingMeanings.style.setProperty('--sf-meaning-columns', String(Math.ceil(senses.length / 2)));
            for (const {pos, text} of senses) {
                const item = make('span', 'sf-reading-meaning');
                item.append(make('span', 'sf-reading-pos', pos?.textContent || ''), make('span', 'sf-reading-text', text));
                item.title = `${pos?.textContent || ''} ${text}`;
                readingMeanings.append(item);
            }
            readingGloss.title = `${word} ${readingMeanings.textContent}`;
        };
        const updateAnswer = () => {
            if (!current()) { return; }
            const turns = /** @type {HTMLElement[]} */ ([...(output?.querySelectorAll('.study-conversation-turn') || [])]);
            /**
             * @param {HTMLElement} node
             * @returns {boolean}
             */
            const isTranslationTurn = (node) => node.dataset.studyMode === 'translate';
            const questionTurns = turns.filter((node) => !isTranslationTurn(node) && typeof node.dataset.studyArchived === 'undefined' && (!savedWithoutDictionary || typeof node.dataset.studyRestored === 'undefined'));
            const turn = [...questionTurns].reverse().find((node) => node.querySelector('.study-turn-answer')) || questionTurns.at(-1);
            const prior = turns.filter((node) => node !== turn);
            const answer = turn?.querySelector('.study-turn-answer');
            const meaningText = answer?.querySelector('.study-ai-meaning')?.textContent?.trim() || '';
            const noteText = answer?.querySelector('.study-ai-notes')?.textContent?.trim() || '';
            const mine = turn?.querySelector('.study-user-question')?.textContent || '';
            const showSaved = !turn && Boolean(savedMeaning || savedNotes);
            answerHeading.hidden = !turn && !showSaved;
            answerHeading.textContent = showSaved ? '已保存的解释' : '在这句话里';
            paintDictionaryHint(shortGloss);
            // The lexical meaning stays visible whether or not an AI answer exists.
            // It is labeled separately from the contextual interpretation.
            shortGloss.hidden = shortGloss.childElementCount === 0;
            resizeFollowup();
            // The question reads as a heading over the full-width answer.
            asked.textContent = mine.replace(/^\s*我[:：]\s*/, '你问：');
            asked.hidden = !mine || mine === '我：请解释这句话和这个词的用法';
            meaning.textContent = showSaved ? savedMeaning : meaningText;
            meaning.hidden = !meaning.textContent;
            notes.textContent = showSaved ? savedNotes : noteText;
            notes.hidden = !notes.textContent || notes.textContent === meaning.textContent;
            feedback.replaceChildren();
            for (const originalButton of /** @type {Iterable<HTMLButtonElement>} */ (turn?.querySelectorAll('.study-feedback button') || [])) {
                const proxy = button(originalButton.textContent || '反馈');
                proxy.setAttribute('aria-pressed', originalButton.getAttribute('aria-pressed') || 'false');
                proxy.disabled = originalButton.disabled;
                proxy.addEventListener('click', () => {
                    if (current() && originalButton.isConnected) {
                        originalButton.click();
                    }
                });
                feedback.append(proxy);
            }
            for (const panel of turns) { panel.classList.toggle('sf-current-history', panel === turn); }
            if (history) {
                history.hidden = prior.length === 0;
                const label = history.querySelector(':scope > summary');
                const priorQuestionCount = prior.filter((node) => !isTranslationTurn(node)).length;
                const priorTranslationCount = prior.filter(isTranslationTurn).length;
                if (label) { label.textContent = `之前的历史 · 问答 ${priorQuestionCount} 轮 · 原句翻译 ${priorTranslationCount} 次`; }
            }
            // The original full journal DOM remains authoritative, including the
            // latest turn, but the latest answer is displayed only once.
        };
        if (output) {
            const observer = new MutationObserver(() => {
                updateAnswer();
                syncSave();
            });
            observer.observe(output, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-pressed', 'disabled']});
            observers.push(observer);
        }
        const sourceObserver = new MutationObserver(() => { updateAnswer(); });
        sourceObserver.observe(source, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden']});
        observers.push(sourceObserver);

        // Explicit two-way readback: Obsidian stays authoritative for edited prose,
        // Anki for cards and scheduling. The view never overwrites either one.
        const recordsHead = make('div', 'sf-records-head');
        recordsHead.append(make('h3', '', '我的记录'));
        const refresh = button('刷新', '刷新笔记与卡片'); recordsHead.append(refresh);
        const readStatus = make('p', 'sf-description', '正在读取记录…');
        const memoryBody = make('div', 'sf-memory-body');
        records.append(recordsHead, readStatus, memoryBody);
        memoryBody.append(make('p', 'sf-record-destination', 'Obsidian · 未核实'), make('p', 'sf-record-destination', 'Anki · 未核实'));
        let reading = false;
        /** @param {boolean} interactive */
        const readRecords = async (interactive) => {
            if (reading || !current()) { return; }
            reading = true; refresh.disabled = true;
            try {
                const permitted = interactive ?
await chrome.permissions.request({permissions: ['nativeMessaging']}) :
                    await chrome.permissions.contains?.({permissions: ['nativeMessaging']});
                if (!permitted) {
                    readStatus.textContent = '点「刷新笔记与卡片」后读取你自己的学习记录。';
                    return;
                }
                readStatus.textContent = '正在读取笔记…';
                const currentSentence = () => (hasSentence ? (cleanText(editor?.value).trim() || original.trim()) : '');
                const sentence = currentSentence();
                const scope = {scope: 'word',
                    word: owner.lemma || word,
                    language,
                    url: librarySource(sourceUrlCurrent),
                    title: sourceTitleCurrent.slice(0, 300)};
                const focus = {word,
                    sentence: sentence.length <= 2400 ? sentence : '',
                    ...(savedRecordId ? {id: savedRecordId} : {}),
                    ...(typeof sourceTimeCurrent === 'number' ? {videoTime: sourceTimeCurrent} : {})};
                /** @typedef {{items: import('study').LibraryRecord[], total: number, focusIds?: string[], focusTotal?: number, focusComplete?: boolean, ankiNoteIds?: number[]}} LibraryPage */
                /** @type {LibraryPage} */
                let page;
                try {
                    page = /** @type {LibraryPage} */ (await call('libraryList', {...scope, focus}));
                } catch (error) {
                    if (!current() || !(error instanceof Error) || error.message !== '不支持的学习库操作或字段。') { throw error; }
                    page = /** @type {LibraryPage} */ (await call('libraryList', scope));
                }
                if (!current()) { return; }
                const exactRecords = page.items.filter((row) => row.vaultSaved && validId(row.id));
                const thisSentence = new Set(sentence === currentSentence() ? page.focusIds : []);
                // An uncertain or edited context never claims another saved note.
                const matchingId = savedRecordId || (!subtitleSource && page.focusComplete && page.focusTotal === 1 ? [...thisSentence][0] : '');
                const matchingRecord = exactRecords.find((row) => row.id === matchingId);
                if (matchingRecord) {
                    context.dataset.studyRecordId = matchingRecord.id;
                    context.dispatchEvent(new (d.defaultView ?? window).CustomEvent('study-record-current', {detail: matchingRecord}));
                }
                /** @typedef {{status: string, total?: number, items: {noteId: number, fields: Record<string, string>}[]}} AnkiRead */
                /** @type {AnkiRead} */
                let anki = {status: 'unavailable', items: []};
                if (interactive) {
                    readStatus.textContent = '正在核对 Anki…';
                    try {
                        const result = /** @type {{anki?: AnkiRead}} */ (await call('libraryMemory', {word, language, ...(owner.lemma ? {lemma: owner.lemma} : {}), fresh: true, ankiOnly: true}));
                        anki = result.anki ?? anki;
                    } catch { /* The note list remains available when Anki cannot be read. */ }
                }
                if (!current()) { return; }
                memoryBody.replaceChildren();
                const knownNoteIds = new Set(page.ankiNoteIds);
                const cardItems = anki.items.filter((item) => {
                    return knownNoteIds.has(item.noteId) || [item.fields.Word, item.fields.Expression].some(
                        (field) => cleanText(field).trim().toLocaleLowerCase() === scope.word.toLocaleLowerCase(),
                    );
                });
                const noteIds = [...new Set([...knownNoteIds, ...cardItems.map((item) => item.noteId)])];
                const hasCards = noteIds.length > 0;
                const noCardsVerified = anki.status === 'complete' && anki.total === 0;
                tabButtons[2].textContent = '我的记录';
                readStatus.textContent = page.focusComplete === false ? '有些笔记暂时读不到，以下是已读到的记录。' : '';
                const noteRow = make('div', 'sf-record-destination');
                if (exactRecords.length === 0) {
                    noteRow.append(make('span', '', `Obsidian · ${word} · ${page.focusComplete === false ? '未核实' : '暂无笔记'}`));
                } else {
                    noteRow.append(make('h4', 'sf-record-note-heading', 'Obsidian · 已读到的笔记'));
                }
                for (const record of exactRecords) {
                    const saved = record.entry;
                    const gist = cleanText(saved.sense?.gloss).trim() || cleanText(saved.meaning).trim().replace(/\s+/g, ' ');
                    const label = `${saved.word} · ${gist ? gist.slice(0, 68) + (gist.length > 68 ? '…' : '') : '未记简释'}`;
                    const row = make('article', 'sf-record-note');
                    row.append(make('strong', '', label), make('p', 'sf-record-note-sentence', saved.sentence));
                    const details = [record.id === savedRecordId ? '当前笔记' : (thisSentence.has(record.id) ? '本句' : ''), saved.title || saved.url];
                    if (typeof saved.videoTime === 'number') { details.push(timeLabel(saved.videoTime * 1000)); }
                    const meta = details.filter(Boolean).join(' · ');
                    if (meta) { row.append(make('small', 'sf-record-note-source', meta)); }
                    const noteActions = make('div', 'sf-record-note-actions');
                    const resume = d.createElement('a');
                    resume.className = 'sf-link scan-disable';
                    resume.textContent = '继续学习 ↗';
                    resume.setAttribute('aria-label', `继续学习：${label}`);
                    resume.href = createResumeUrl({id: record.id, entry: {language: saved.language ?? language}}, chrome.runtime.getURL('/search.html'));
                    resume.target = '_blank'; resume.rel = 'noopener noreferrer';
                    noteActions.append(resume);
                    if (/^obsidian:\/\/open\?/.test(cleanText(record.openUrl))) {
                        const originalNote = d.createElement('a');
                        originalNote.className = 'sf-link scan-disable';
                        originalNote.textContent = '打开原笔记 ↗';
                        originalNote.href = record.openUrl;
                        noteActions.append(originalNote);
                    }
                    row.append(noteActions); noteRow.append(row);
                }
                if (language === 'en' && page.total > 0) {
                    const more = d.createElement('a');
                    more.href = createWordLibraryUrl(owner.lemma || word, chrome.runtime.getURL(LIBRARY_PATH));
                    more.target = '_blank'; more.rel = 'noopener noreferrer';
                    more.className = 'sf-link sf-record-sync scan-disable';
                    more.textContent = '看这个词的原句 ↗';
                    noteRow.append(more);
                }
                const cardRow = make('div', 'sf-record-destination');
                if (hasCards && display.application?.api?.viewNotes) {
                    for (const noteId of noteIds) {
                        const linked = exactRecords.flatMap((record) => (record.cards ?? []).filter((card) => card.noteId === noteId).map((card) => ({card, word: record.entry.word})))[0];
                        const remote = cardItems.find((item) => item.noteId === noteId);
                        const front = cleanText(linked?.card?.front || remote?.fields?.Question || remote?.fields?.Word || remote?.fields?.Front).replace(/<[^>]*>/g, ' ').trim();
                        const kind = CARD_CATALOG.find((item) => item.kind === linked?.card?.kind)?.label ?? '既有卡片';
                        const cardWord = linked?.word || word;
                        const cardSummary = front.length > 56 ? `${front.slice(0, 56)}…` : front;
                        const cardStatus = remote ? kind : `${kind}（已关联，未核实）`;
                        const open = button(`Anki · ${cardWord} · ${cardStatus}\n${cardSummary || '查看卡片'} ↗`, noteIds.length === 1 ? '在 Anki 查看' : `在 Anki 查看卡片 ${noteId}`);
                        open.classList.add('sf-record-jump'); open.title = front || '打开这张卡片';
                        open.addEventListener('click', () => {
                            if (!current()) { return; }
                            void display.application.api.viewNotes([noteId], 'browse', false).catch(() => {
                                if (current()) { readStatus.textContent = '未能打开 Anki，请连接后重试。'; }
                            });
                        });
                        cardRow.append(open);
                    }
                } else {
                    let status = '未核实 · 点刷新检查';
                    if (hasCards) {
                        status = '有已关联卡片';
                    } else if (anki.status === 'paused') {
                        status = '已暂停';
                    } else if (noCardsVerified) {
                        status = '暂无卡片';
                    }
                    cardRow.append(make('span', '', `Anki · ${word} · ${status}`));
                }
                memoryBody.append(noteRow, cardRow);
                const conflict = exactRecords.some((item) => asArray(item.conflicts).length > 0 || item.syncState === 'conflict');
                const pending = exactRecords.some((item) => item.syncState === 'pending' || item.ankiState === 'pending');
                const missing = exactRecords.some((item) => ['missing', 'ambiguous', 'error'].includes(item.syncState ?? ''));
                if (conflict || pending || missing) {
                    const link = make('a', 'sf-link sf-record-sync scan-disable', conflict ? '同步有冲突 · 去学习库处理 ↗' : (pending ? '同步待处理 · 去学习库查看 ↗' : '同步未完成 · 去学习库重试 ↗'));
                    link.href = libraryLink.href;
                    link.target = '_blank'; memoryBody.append(link);
                }
            } catch (error) {
                if (current()) {
                    const reason = error instanceof Error ? error.message : '请稍后重试';
                    readStatus.textContent = ['不支持的学习库操作或字段。', '学习列表范围无效。'].includes(reason) ?
                        '本机桥还不能按词读取笔记，更新后再点「刷新」。' :
                        `暂未读回：${reason}`;
                }
            } finally {
                reading = false;
                if (current()) {
                    refresh.disabled = false;
                }
            }
        };
        refresh.addEventListener('click', () => { void readRecords(true); });
        const sourceFooter = make('div', 'sf-source-footer');
        const sourceUrl = cleanText(display.history?.state?.url);
        const sourceTitle = cleanText(display.history?.state?.documentTitle);
        const videoTime = display.history?.state?.videoTime;
        const sourceMeta = make('dl', 'sf-source-meta');
        /**
         * @param {string} label
         * @param {string} value
         * @param {string} [href]
         */
        const addSourceMeta = (label, value, href = '') => {
            if (!value) { return; }
            const row = make('div', 'sf-source-meta-row');
            row.append(make('dt', '', label));
            const description = make('dd', '');
            if (href) {
                const link = make('a', 'sf-link scan-disable', value);
                link.href = href;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                description.append(link);
            } else {
                description.textContent = value;
            }
            row.append(description);
            sourceMeta.append(row);
        };
        addSourceMeta('标题', sourceTitle);
        if (/^https?:\/\//.test(sourceUrl)) { addSourceMeta('链接', sourceUrl, sourceUrl); }
        if (sourceMeta.childElementCount) {
            const details = make('details', 'sf-source-details');
            details.append(make('summary', '', '学习来源详情'), sourceMeta);
            sourceFooter.append(details);
        }
        if (typeof videoTime === 'number' && Number.isFinite(videoTime) && videoTime >= 0) {
            const wholeSeconds = Math.floor(videoTime);
            const hours = Math.floor(wholeSeconds / 3600);
            const minutes = Math.floor((wholeSeconds % 3600) / 60);
            const seconds = wholeSeconds % 60;
            sourceFooter.append(make('span', 'sf-source-time', `时间点 · ${hours ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}` : `${minutes}:${String(seconds).padStart(2, '0')}`}`));
        }
        if (/^https?:\/\//.test(sourceUrl)) {
            let href = sourceUrl;
            let label = '打开来源';
            if (typeof videoTime === 'number' && Number.isFinite(videoTime) && videoTime >= 0) {
                const timed = timedUrl(sourceUrl, videoTime);
                if (timed.timed) {
                    href = timed.url;
                    label = '打开来源 · 含时间';
                }
            }
            const link = make('a', 'sf-link scan-disable', label); link.href = href;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            sourceFooter.append(link);
        }
        const relatedSource = librarySource(savedEntry?.url ?? '');
        if (relatedSource) {
            const related = d.createElement('a');
            related.className = 'sf-link scan-disable';
            related.textContent = '同来源原句 ↗';
            related.href = createSourceLibraryUrl(relatedSource, chrome.runtime.getURL(LIBRARY_PATH));
            related.target = '_blank';
            related.rel = 'noopener noreferrer';
            sourceFooter.append(related);
        }
        sourcePane.append(sourceFooter); owned.push(sourceFooter);
        // A lookup from our video captions is a different learning object: say so, and
        // offer the clip itself. Ordinary web lookups show none of this.
        const mediaRange = /** @type {{start?: unknown, end?: unknown}|undefined} */ (display.history?.state?.studyMediaRange);
        const fromVideo = typeof videoTime === 'number' && Number.isFinite(videoTime) && videoTime >= 0 && /^https?:\/\//.test(sourceUrl);
        if (fromVideo) {
            /**
             * @param {number} value
             * @returns {string}
             */
            const clock = (value) => {
                const whole = Math.max(0, Math.floor(value));
                const hours = Math.floor(whole / 3600);
                const rest = `${Math.floor((whole % 3600) / 60)}:${String(whole % 60).padStart(2, '0')}`;
                return hours ? `${hours}:${rest.padStart(5, '0')}` : rest;
            };
            const start = typeof mediaRange?.start === 'number' ? mediaRange.start : /** @type {number} */ (videoTime);
            const end = typeof mediaRange?.end === 'number' ? mediaRange.end : null;
            const strip = make('div', 'sf-video-strip scan-disable');
            strip.append(make('span', 'sf-video-badge', '视频语境'), make('span', 'sf-video-range', end === null ? clock(start) : `${clock(start)}–${clock(end)}`));
            const stripStatus = make('span', 'sf-video-status');
            stripStatus.setAttribute('role', 'status');
            if (mediaToken && end !== null) {
                const replay = button('▶ 回听本句', '在视频里回放这一句');
                replay.addEventListener('click', () => {
                    if (!current()) { return; }
                    stripStatus.textContent = '';
                    void Promise.resolve(display.invokeContentOrigin('frontendPlayStudyClip', {token: mediaToken})).catch((error) => {
                        if (current()) { stripStatus.textContent = error instanceof Error ? error.message : '视频已改变，请回到视频里重新选词。'; }
                    });
                });
                strip.append(replay);
            }
            try {
                const back = new URL(sourceUrl);
                back.searchParams.set('t', `${Math.floor(start)}s`);
                const link = make('a', 'sf-link', '回到视频 ↗');
                link.href = back.href;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                strip.append(link);
            } catch { /* Without a valid URL the strip still states the clip. */ }
            strip.append(stripStatus);
            sourceReading.after(strip); owned.push(strip);
            const tag = make('span', 'sf-video-tag scan-disable', '视频');
            tag.title = '这张词卡来自视频字幕，可回听原句、采集原声和画面';
            title.append(tag); owned.push(tag);
        }
        select(activeTab);
        updateAnswer();
        syncSave();
        const workspace = prepareStudyWorkspace(display, {shell, dictionary, tabs, word});
        void readRecords(false);
        if (display.history?.state?.studyAddCard) {
            delete display.history.state.studyAddCard;
            /** @type {HTMLElement|null} */ (context.querySelector('[data-study-add-card]'))?.click();
        }
        dispose = () => {
            chrome.storage.onChanged.removeListener(knownChanged);
            disposeParallel();
            shell.removeEventListener('scroll', onReadingScroll);
            workspace.dispose();
            for (const observer of observers) { observer.disconnect(); }
            for (const node of formNodes) { node.classList.remove('sf-forms-original'); }
            entry?.removeEventListener('study-dictionary-pagechange', resetDictionaryScroll);
            disposeForms();
            for (const [node, state] of referenceStates) {
                node.open = state.open; node.hidden = state.hidden;
                node.classList.remove('sf-reference-fold', 'sf-etymology');
            }
            editor?.removeEventListener('change', onSourceEdit);
            sourcePane.removeEventListener('input', resizeEditors);
            editSource?.removeEventListener('toggle', resizeEditors);
            for (const [field, height] of editorHeights) { field.style.height = height; }
            input?.removeEventListener('input', resizeFollowup);
            window.removeEventListener('resize', resizeFollowup);
            window.removeEventListener('resize', resizeEditors);
            if (input && inputOriginal) {
                if (inputOriginal.rows === null) {
                    input.removeAttribute('rows');
                } else {
                    input.setAttribute('rows', inputOriginal.rows);
                }
                input.style.height = inputOriginal.height;
            }
            neighborAction?.removeEventListener('click', openContextEditor);
            neighborAction?.classList.remove('sf-button');
            // Original display nodes return to their own entry before the next
            // lookup. Do not resurrect an anchor already cleared by its owner.
            for (const [node, mark] of homes.reverse()) {
                if (node.isConnected && mark.isConnected) { mark.before(node); }
                mark.remove();
            }
            for (const node of owned.reverse()) { node.remove(); }
            context.querySelector('.sf-visually-covered')?.classList.remove('sf-visually-covered');
            for (const panel of output?.querySelectorAll('.sf-current-history') || []) { panel.classList.remove('sf-current-history'); }
            usage?.classList.remove('sf-usage-reference');
            for (const [label, text] of quickLabels) { label.textContent = text; }
            d.documentElement.classList.remove('study-focus-active', 'sf-search-open');
        };
    });
}
