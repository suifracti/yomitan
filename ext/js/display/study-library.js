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

import {CARD_CATALOG} from '../study/card-catalog.js';
import {AUTO_SYNC_STATE_KEY, LOCAL_SYNC_INCOMPLETE_TEXT, SAVE_TARGETS_KEY, canOfferUseCard, canSupplementAudio, cardReceipt, savedAudioAttachment} from '../study/study-data.js';
import {studyCall} from '../study/study-client.js';
import {CARD_KINDS, MASTERY_LABELS, STAGE_LABELS, cardDrafts, cardKind, deckKindFor, missingFor, recommendedKinds} from './study-card-kinds.js';
import {explainWordForm} from './study-word-forms.js';
import {mountStuckHint} from './study-stuck.js';

/** @typedef {Partial<import('study').LibraryEntry> & Record<string, unknown>} CardEntryExtras */
/** @typedef {Required<import('study').CardDraft> & {deck: string, selected: boolean, useDefaultDeck: boolean}} EditableCardDraft */
/** @typedef {{rows: EditableCardDraft[], open: boolean, mastery: import('./study-card-kinds.js').Mastery|'', draftedKinds: string[], entryExtras: CardEntryExtras}} CardEditorDraft */
/** @type {WeakMap<HTMLElement, {snapshot: () => CardEditorDraft|undefined, restore: (draft: CardEditorDraft) => void}>} */
export const studyCardEditors = new WeakMap();

/**
 * @param {unknown} value
 * @returns {value is string}
 */
const validLibraryId = (value) => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);

/**
 * One explicit save action; the background service and fixed native bridge own persistence; cards require a separate explicit choice.
 * @param {HTMLElement} container
 * @param {() => import('study').LibraryEntry} getEntry
 * @param {() => boolean} isCurrent
 * @param {{capture?: import('study').CaptureMedia, cancelCapture?: () => Promise<void>, range?: import('study').MediaRange, isSourceCurrent?: () => boolean, supplementAudio?: boolean}} [media]
 * @returns {() => void}
 */
export function mountStudyLibrary(container, getEntry, isCurrent, media = {}) {
    const d = container.ownerDocument;
    const supplementAudio = media.supplementAudio === true;
    /** @type {CardEntryExtras} Set by the "stuck" hint: a new sense or a phrase. */
    let entryExtras = {};
    /** @returns {import('study').LibraryEntry} */
    const entryOf = () => /** @type {import('study').LibraryEntry} */ ({...getEntry(), ...entryExtras});
    const initialEntry = entryOf();
    const language = initialEntry.language ?? 'en';
    let baseEntry = validLibraryId(initialEntry.recordId) ? initialEntry : null;
    let mediaOperation = 0;
    let disposed = false;
    let busy = false;
    const practiceReady = studyCall('settings').then((value) => /** @type {import('study').StudyConfig} */ (value)).catch(() => null);
    const actions = d.createElement('div');
    actions.className = 'study-learning-actions study-save-actions';
    const save = d.createElement('button');
    save.type = 'button';
    save.className = 'scan-disable';
    save.dataset.studySave = 'note';
    save.textContent = '记住它';
    save.title = '保存本次学习到 Obsidian；不会自动制卡。制卡请另点“选择制卡”。';
    const destination = d.createElement('p');
    destination.className = 'study-save-destination';
    destination.textContent = `Obsidian · ${language === 'ja' ? '日语 + Anki' : '英语笔记'}`;
    const openNote = d.createElement('a');
    openNote.textContent = '查看学习记录 ↗';
    openNote.hidden = true;
    openNote.className = 'scan-disable';
    const status = d.createElement('p');
    status.className = 'study-library-status';
    status.setAttribute('role', 'status');
    const initialRecordId = initialEntry.recordId;
    if (validLibraryId(initialRecordId)) { container.dataset.studyRecordId = initialRecordId; }
    const addCard = d.createElement('button');
    addCard.type = 'button';
    addCard.className = 'scan-disable study-card-add-toggle';
    addCard.dataset.studyAddCard = '';
    addCard.textContent = '制卡';
    const cardTitle = '选择单词意思或原句中的意思，预览确认后制卡；尚未保存时会同时保存笔记。';
    addCard.title = cardTitle;
    const openAudio = d.createElement('button');
    openAudio.type = 'button';
    openAudio.className = addCard.className;
    openAudio.dataset.studyOpenAudio = '';
    openAudio.textContent = '保存原声';
    openAudio.hidden = true;
    const cardPanel = d.createElement('section');
    cardPanel.className = 'study-card-add';
    cardPanel.hidden = true;
    cardPanel.setAttribute('aria-label', '选择学习内容并制卡');
    /** @type {[string, string][]} */
    const cardKinds = CARD_CATALOG.map(({kind, label}) => [kind, label]);
    const choices = d.createElement('div');
    choices.className = 'study-card-type-choices';
    const choiceHint = d.createElement('p');
    choiceHint.className = 'study-card-choice-hint';
    choiceHint.textContent = '先选掌握程度会自动勾上推荐的卡；也可以自己选，确认正反面后再制卡。';
    /** @type {import('study').SaveTargetSettings | undefined} */
    let cardSettings;
    const changedAudioText = '当前原句没有对应的已存原声。请回到原句重新采集，或选择文字卡。';
    /**
     * @param {import('study').LibraryEntry} entry
     * @returns {boolean}
     */
    const sameAudioContext = (entry) => {
        const saved = currentSaved?.entry;
        const time = typeof entry.videoTime === 'number' ? Math.trunc(entry.videoTime) : void 0;
        return saved?.sentence === entry.sentence.trim() && (saved.url ?? '') === (entry.url ?? '').trim() && saved.videoTime === time;
    };
    /** @returns {import('./study-card-kinds.js').CardFacts} */
    const cardFacts = () => {
        const entry = entryOf();
        const word = entry.word.trim();
        const rawSentence = entry.sentence?.trim() || '';
        const sentence = rawSentence.toLocaleLowerCase() === word.toLocaleLowerCase() ? '' : rawSentence;
        const shell = container.closest('.study-focus-shell') ?? container;
        const dictionary = [...shell.querySelectorAll('.sf-header-sense .sf-gloss-preview .sf-gloss-row')].map((row) => row.textContent?.trim()).filter(Boolean).join('\n');
        const meaning = dictionary || (/词典/.test(entry.explanationSource || '') ? entry.meaning.replace(/^词典简释[（(][^）)]*[）)][:：]\s*/, '') : '');
        const contextMeaning = /AI 辅助解释/.test(entry.explanationSource || '') ? entry.meaning : '';
        const forms = [...shell.querySelectorAll('.sf-form-piece[data-form]')].map((piece) => {
            const label = /** @type {HTMLElement} */ (piece).dataset.label || '';
            return {label, form: /** @type {HTMLElement} */ (piece).dataset.form || '', kind: explainWordForm(label, word, []).kind};
        }).filter((item) => item.form && item.form.toLocaleLowerCase() !== word.toLocaleLowerCase());
        const audio = Boolean(savedAudioAttachment(currentSaved)) && sameAudioContext(entry) && !currentSaved?.entry.subtitleSource;
        return {word, sentence, translation: entry.translation?.trim() || '', meaning, contextMeaning, audio, forms};
    };
    /** @type {Set<string>} Kinds already drafted in this panel, so recommendations never duplicate. */
    const draftedKinds = new Set();
    /**
     * @param {import('study').CardKind} kind
     * @returns {string}
     */
    const configuredDeck = (kind) => cardSettings?.deckByKind?.[kind] || cardSettings?.deckByKind?.[/** @type {import('study').CardKind} */ (deckKindFor(kind))] || cardSettings?.deck || '';
    /** @param {string} kind */
    const draftKind = (kind) => {
        const facts = cardFacts();
        if (cardKind(kind)?.needs === 'audio' && !facts.audio) {
            addStatus.textContent = changedAudioText;
            return;
        }
        const drafts = cardDrafts(kind, facts);
        if (drafts.length === 0) { return; }
        for (const draft of drafts) {
            addManualRow({kind: /** @type {import('study').CardKind} */ (kind), ...draft});
        }
        draftedKinds.add(kind);
        addStatus.textContent = kind === 'context' && !facts.contextMeaning ? '请在背面填写本句中这个词的意思；不会用词典全部意思冒充。' : '';
    };
    // Mastery: the learner's own judgment, saved with the cards and used for tags and
    // for delaying recognition cards they already know. It only pre-selects drafts.
    /** @type {import('./study-card-kinds.js').Mastery|''} */
    let mastery = '';
    const masteryRow = d.createElement('div');
    masteryRow.className = 'study-card-mastery';
    masteryRow.setAttribute('role', 'radiogroup');
    masteryRow.setAttribute('aria-label', '掌握程度');
    const masteryLabel = d.createElement('span');
    masteryLabel.textContent = '掌握程度';
    masteryRow.append(masteryLabel);
    const paintMastery = () => {
        for (const button of /** @type {NodeListOf<HTMLButtonElement>} */ (masteryRow.querySelectorAll('[data-study-mastery]'))) {
            button.setAttribute('aria-checked', String(button.dataset.studyMastery === mastery));
        }
        const recommended = mastery ? recommendedKinds(mastery, cardFacts()) : [];
        for (const [kind, choice] of choiceButtons) { choice.classList.toggle('is-recommended', recommended.includes(kind)); }
        return recommended;
    };
    for (const [value, label] of /** @type {[import('./study-card-kinds.js').Mastery, string][]} */ (Object.entries(MASTERY_LABELS))) {
        const option = d.createElement('button');
        option.type = 'button';
        option.className = 'scan-disable';
        option.dataset.studyMastery = value;
        option.setAttribute('role', 'radio');
        option.setAttribute('aria-checked', 'false');
        option.textContent = label;
        option.addEventListener('click', () => {
            mastery = value;
            for (const kind of paintMastery()) {
                if (!draftedKinds.has(kind)) { draftKind(kind); }
            }
        });
        masteryRow.append(option);
    }
    /** @type {Map<string, HTMLButtonElement>} */
    const choiceButtons = new Map();
    for (const [key, label] of Object.entries(STAGE_LABELS)) {
        const stage = Number(key);
        const group = d.createElement('div');
        group.className = 'study-card-stage';
        const heading = d.createElement('span');
        heading.className = 'study-card-stage-label';
        heading.textContent = label;
        const items = d.createElement('span');
        items.className = 'study-card-stage-items';
        group.append(heading, items);
        for (const info of CARD_KINDS.filter((item) => item.stage === stage)) {
            const choice = d.createElement('button');
            choice.type = 'button'; choice.className = 'scan-disable';
            choice.dataset.studyCardChoice = info.kind; choice.textContent = info.label;
            choice.addEventListener('click', () => draftKind(info.kind));
            items.append(choice); choiceButtons.set(info.kind, choice);
        }
        choices.append(group);
    }
    // A practice suggestion opens drafts; it is not the learner rating their mastery.
    const upgradeHint = d.createElement('p');
    upgradeHint.className = 'study-card-upgrade';
    upgradeHint.hidden = true;
    const showUpgrade = () => {
        const saved = currentSaved;
        upgradeHint.hidden = true;
        if (!saved || cardPanel.hidden || typeof chrome === 'undefined' || !chrome.storage?.local?.get) { return; }
        void chrome.storage.local.get(AUTO_SYNC_STATE_KEY).then((value) => {
            if (disposed || !isCurrent() || saved !== currentSaved || cardPanel.hidden || !canOfferUseCard(saved, /** @type {Parameters<typeof canOfferUseCard>[1]} */ (value[AUTO_SYNC_STATE_KEY])) ||
            [...draftedKinds].some((kind) => cardKind(kind)?.stage === 3)) { return; }
            const kinds = recommendedKinds('known', cardFacts());
            upgradeHint.textContent = '这条记录有一张卡，复习间隔已满 21 天。';
            upgradeHint.hidden = false;
            if (kinds.length === 0) {
                upgradeHint.append('这条原句还不能直接出填空或中译英。你可以在下面选「用词造句」。');
                return;
            }
            const accept = d.createElement('button');
            accept.type = 'button';
            accept.className = 'scan-disable';
            accept.textContent = '预览会用卡';
            accept.addEventListener('click', () => {
                if (disposed || !isCurrent() || saved !== currentSaved) { return; }
                for (const kind of recommendedKinds('known', cardFacts())) {
                    if (!draftedKinds.has(kind)) { draftKind(kind); }
                }
                upgradeHint.hidden = true;
            });
            upgradeHint.append(accept);
        }).catch(() => {});
    };
    const updateChoices = () => {
        showUpgrade();
        const facts = cardFacts();
        for (const [kind, choice] of choiceButtons) {
            const info = cardKind(kind);
            const missing = info?.needs === 'audio' && !facts.audio && captureAudio.hidden ?
                '这里没有可用于制卡的原声。可以选择文字卡。' :
                (info ? missingFor(info, facts) : '');
            choice.disabled = Boolean(missing);
            choice.title = missing || (kind === 'listening' ? '使用这条记录已附带的真实原声与原句，不采集整页截图。' : `${STAGE_LABELS[/** @type {import('./study-card-kinds.js').CardStage} */ (info?.stage ?? 1)]} · 可与其他卡一起选择。`);
        }
        if (!['capturing', 'saving'].includes(audioState.dataset.state ?? '')) {
            if (currentSaved?.audioContextChanged || (savedAudioAttachment(currentSaved) && !sameAudioContext(entryOf()))) {
                setAudioState('stale');
            } else if (savedAudioAttachment(currentSaved)) {
                setAudioState('ready');
            } else if (audioState.dataset.state === 'ready' || audioState.dataset.state === 'stale') {
                setAudioState('none');
            }
        }
    };
    const draftCards = d.createElement('div');
    draftCards.className = 'study-card-draft-list';
    const manualCards = d.createElement('div');
    manualCards.className = 'study-card-manual-list';
    /** @type {Map<HTMLFieldSetElement, () => EditableCardDraft>} */
    const manualRows = new Map();
    /** @param {HTMLTextAreaElement} field */
    const growCardField = (field) => {
        field.style.height = 'auto';
        if (field.scrollHeight > 0) { field.style.height = `${field.scrollHeight}px`; }
    };
    /**
     * @param {Partial<EditableCardDraft>} card
     * @param {boolean} focus
     */
    const addManualRow = (card = {}, focus = true) => {
        const row = d.createElement('fieldset');
        row.className = 'study-card-editor';
        const selectedLabel = d.createElement('label');
        selectedLabel.className = 'study-card-select-label';
        const selected = d.createElement('input');
        selected.type = 'checkbox';
        selected.checked = card.selected ?? true;
        selected.dataset.studyCardSelect = '';
        selected.className = 'scan-disable';
        selectedLabel.append(selected, d.createTextNode('加入'));
        const kindLabel = d.createElement('label');
        kindLabel.textContent = '学习点';
        const kind = d.createElement('select');
        kind.className = 'scan-disable';
        kind.dataset.studyCardKind = '';
        for (const [key, label] of cardKinds) {
            const option = d.createElement('option');
            option.value = key;
            option.textContent = label;
            kind.append(option);
        }
        kind.value = card.kind ?? 'meaning';
        kindLabel.append(kind);
        const frontLabel = d.createElement('label'); frontLabel.textContent = '正面';
        const front = d.createElement('textarea');
        front.className = 'scan-disable';
        front.dataset.studyCardFront = '';
        front.rows = 2;
        front.maxLength = 1000;
        front.value = typeof card.front === 'string' ? card.front : '';
        const backLabel = d.createElement('label'); backLabel.textContent = '背面';
        const back = d.createElement('textarea');
        back.className = 'scan-disable';
        back.dataset.studyCardBack = '';
        back.rows = 2;
        back.placeholder = '填写这个学习点的答案';
        back.maxLength = 2400;
        back.value = typeof card.back === 'string' ? card.back : '';
        const deckLabel = d.createElement('label'); deckLabel.textContent = '牌组（可留空）';
        const deck = d.createElement('input');
        deck.className = 'scan-disable';
        deck.dataset.studyCardDeck = '';
        deck.maxLength = 200;
        const selectedDeck = () => configuredDeck(/** @type {import('study').CardKind} */ (kind.value));
        let useDefaultDeck = card.useDefaultDeck ?? card.deck === void 0;
        deck.value = card.deck ?? selectedDeck();
        deck.addEventListener('input', () => { useDefaultDeck = !deck.value.trim(); });
        kind.addEventListener('change', () => {
            if (useDefaultDeck) { deck.value = selectedDeck(); }
        });
        deckLabel.append(deck);
        const remove = d.createElement('button');
        remove.type = 'button';
        remove.className = 'scan-disable';
        remove.textContent = '移除';
        remove.addEventListener('click', () => {
            row.remove();
            manualRows.delete(row);
            updateSubmitState();
        });
        frontLabel.append(front);
        backLabel.append(back);
        row.append(selectedLabel, kindLabel, frontLabel, backLabel, deckLabel, remove);
        manualCards.append(row);
        manualRows.set(row, () => ({front: front.value,
            back: back.value,
            kind: /** @type {import('study').CardKind} */ (kind.value),
            deck: deck.value,
            selected: selected.checked,
            useDefaultDeck}));
        void practiceReady.then((config) => {
            if (!config?.practiceEnabled || disposed || !isCurrent()) { return; }
            const practice = d.createElement('div');
            practice.className = 'study-practice scan-disable';
            const answer = d.createElement('textarea');
            answer.rows = 2;
            answer.maxLength = 2400;
            answer.placeholder = '写下你的英文回答';
            answer.setAttribute('aria-label', '练习回答');
            answer.dataset.studyPracticeAnswer = '';
            const grade = d.createElement('button');
            grade.type = 'button';
            grade.textContent = '批改';
            grade.disabled = true;
            grade.dataset.studyPracticeCheck = '';
            const result = d.createElement('div');
            result.setAttribute('role', 'status');
            result.hidden = true;
            const lines = [d.createElement('p'), d.createElement('p'), d.createElement('p')];
            result.append(...lines);
            practice.append(answer, grade, result);
            const place = () => {
                if (['make-sentence', 'produce'].includes(kind.value)) { row.append(practice); } else {
                    practice.remove();
                }
            };
            kind.addEventListener('change', place);
            place();
            answer.addEventListener('input', () => { grade.disabled = !answer.value.trim(); });
            grade.addEventListener('click', () => {
                const id = currentSaved?.id || container.dataset.studyRecordId;
                result.hidden = false;
                if (!validLibraryId(id)) {
                    lines[0].textContent = '请先点「记住它」保存这条记录，再批改。';
                    return;
                }
                grade.disabled = true;
                lines[0].textContent = '正在批改…';
                lines[1].textContent = lines[2].textContent = '';
                void studyCall('practiceCheck', {id, kind: kind.value, prompt: front.value, answer: answer.value.trim(), config: {model: config.model, effort: config.effort}}).then((value) => {
                    if (!isCurrent()) { return; }
                    const feedback = /** @type {{verdict: 'good'|'almost'|'wrong', corrected: string, reason: string, saved?: boolean, error?: string}} */ (value);
                    lines[0].textContent = `是否地道：${{good: '合适', almost: '需要调整', wrong: '不合适'}[feedback.verdict]}`;
                    lines[1].textContent = `改法：${feedback.corrected || '无需修改'}`;
                    lines[2].textContent = `理由：${feedback.reason}${feedback.saved === false ? `（${feedback.error}）` : ''}`;
                }).catch((error) => {
                    lines[0].textContent = '批改未完成';
                    lines[1].textContent = '改法：—';
                    lines[2].textContent = `理由：${error instanceof Error ? error.message : '本机桥暂不支持批改，请同步后再试。'}`;
                })
                    .finally(() => { grade.disabled = !answer.value.trim(); });
            });
        });

        for (const field of [front, back]) {
            growCardField(field);
            field.addEventListener('input', () => { growCardField(field); });
        }
        row.addEventListener('input', updateSubmitState);
        row.addEventListener('change', updateSubmitState);
        updateSubmitState();
        if (focus) { front.focus(); }
    };
    const addRow = d.createElement('button');
    addRow.type = 'button';
    addRow.className = 'scan-disable';
    addRow.dataset.studyAddRow = '';
    addRow.textContent = '再加一张';
    addRow.addEventListener('click', () => addManualRow());
    const addStatus = d.createElement('p');
    addStatus.className = 'study-card-add-status';
    addStatus.setAttribute('role', 'status');
    const submitCards = d.createElement('button');
    submitCards.type = 'button';
    submitCards.className = 'scan-disable';
    submitCards.dataset.studyCardsSubmit = '';
    submitCards.textContent = '添加已选卡片';
    submitCards.disabled = true;
    const captureAudio = d.createElement('button');
    captureAudio.type = 'button'; captureAudio.className = 'scan-disable';
    captureAudio.dataset.studyCapture = '';
    captureAudio.textContent = '采集并保存本句原声';
    captureAudio.title = '会定位并播放这句字幕，采集真实音轨；保存到笔记，不自动制卡。';
    captureAudio.hidden = !media.capture || !media.range;
    // What to keep with the audio: a frame by default, the sentence clip on request.
    const captureOptions = d.createElement('div');
    captureOptions.className = 'study-capture-options';
    captureOptions.hidden = captureAudio.hidden;
    /**
     * @param {string} label
     * @param {boolean} checked
     * @returns {HTMLInputElement}
     */
    const captureOption = (label, checked) => {
        const wrap = d.createElement('label');
        const box = d.createElement('input');
        box.type = 'checkbox';
        box.className = 'scan-disable';
        box.checked = checked;
        wrap.append(box, label);
        captureOptions.append(wrap);
        return box;
    };
    const keepFrame = captureOption('同时保存画面截图', !supplementAudio);
    const keepVideo = captureOption('附带原句视频片段（较大）', false);
    const cancelCapture = d.createElement('button');
    cancelCapture.type = 'button'; cancelCapture.className = 'scan-disable';
    cancelCapture.dataset.studyCaptureCancel = '';
    cancelCapture.textContent = '取消采集';
    cancelCapture.hidden = true;
    cancelCapture.addEventListener('click', () => {
        if (cancelCapture.hidden) { return; }
        mediaOperation++;
        void media.cancelCapture?.().catch(() => {});
        addStatus.textContent = '已取消；未附加原声，也未制卡。';
    });
    // The video card states its audio honestly before any card text.
    const audioState = d.createElement('p');
    audioState.className = 'study-card-audio-state';
    audioState.dataset.state = 'none';
    const audioLabels = {none: '未采集', capturing: '采集中…', saving: '正在保存…', failed: '采集失败', unconfirmed: '保存还没确认', ready: '已保存', stale: '原句或来源已改，旧录音保留'};
    /**
     * @param {number} value
     * @returns {string}
     */
    const clock = (value) => `${Math.floor(value / 60)}:${(value % 60).toFixed(1).padStart(4, '0')}`;
    /** @param {'none'|'capturing'|'saving'|'failed'|'unconfirmed'|'ready'|'stale'} state */
    const setAudioState = (state) => {
        audioState.dataset.state = state;
        const time = state === 'ready' || state === 'stale' ? currentSaved?.media?.audio : media.range;
        const range = typeof time?.start === 'number' && typeof time.end === 'number' ? ` · ${clock(time.start)}–${clock(time.end)}` : '';
        audioState.textContent = `原声 · ${audioLabels[state]}${range}`;
        audioState.hidden = state === 'none' && captureAudio.hidden;
    };
    setAudioState('none');
    const cardSetup = d.createElement('div');
    const cardSubmission = d.createElement('div');
    cardSetup.className = cardSubmission.className = 'study-card-controls';
    cardSetup.append(upgradeHint, masteryRow, choices, choiceHint);
    cardSubmission.append(draftCards, manualCards, addRow, submitCards);
    cardPanel.append(cardSetup, audioState, captureOptions, captureAudio, cancelCapture, cardSubmission, addStatus);
    /**
     *
     */
    /** @returns {void} */
    function updateSubmitState() {
        const draftsSelected = draftCards.querySelectorAll('input[data-study-review-card]:checked').length > 0;
        const manualSelected = [...manualRows.values()].some((read) => read().selected);
        submitCards.disabled = !draftsSelected && !manualSelected;
    }
    // Show the verified Anki result separately from the durable Obsidian note.
    const ankiRow = d.createElement('div');
    ankiRow.className = 'study-anki-status';
    ankiRow.hidden = true;
    const ankiLabel = d.createElement('span');
    const retryCurrent = d.createElement('button');
    retryCurrent.type = 'button';
    retryCurrent.className = 'scan-disable';
    retryCurrent.textContent = '重试本条卡片';
    retryCurrent.hidden = true;
    ankiRow.append(ankiLabel, retryCurrent);
    /** @type {?import('study').LibraryRecord} */
    let currentSaved = null;
    const ankiUnavailable = () => currentSaved?.ankiEnabled === false || cardSettings?.ankiEnabled === false;
    /** @param {boolean} open */
    const setPanelOpen = (open) => {
        cardPanel.hidden = !open;
        container.closest('.study-focus-shell')?.classList.toggle('sf-card-editor-open', open);
        addCard.textContent = open ? '收起制卡' : '制卡';
        openAudio.textContent = open ? '收起原声' : '保存原声';
    };
    const updatePanelControls = () => {
        const unavailable = ankiUnavailable();
        const audioOnly = (unavailable || supplementAudio) && !captureAudio.hidden;
        addCard.disabled = busy || unavailable || audioOnly;
        addCard.hidden = audioOnly;
        addCard.title = unavailable ? 'Anki 制卡尚未启用，请在学习设置的保存与复习中启用。' : cardTitle;
        openAudio.hidden = !audioOnly;
        openAudio.disabled = busy;
        cardSetup.hidden = cardSubmission.hidden = unavailable || audioOnly;
        cardPanel.setAttribute('aria-label', audioOnly ? '保存本句原声' : '选择学习内容并制卡');
        if (unavailable && !audioOnly) { setPanelOpen(false); }
        if (language !== 'ja') { destination.textContent = unavailable ? 'Obsidian · 英语 · Anki 未启用' : 'Obsidian · 英语笔记'; }
    };
    /** @param {(import('study').CardDraft & {deck?: string})[]} cards */
    const renderDraftCards = (cards = []) => {
        draftCards.replaceChildren();
        const suggestions = Array.isArray(cards) ? cards : [];
        if (suggestions.length === 0) { return; }
        const heading = d.createElement('h4');
        heading.textContent = '已有复习建议 · 可逐张选择';
        draftCards.append(heading);
        for (const card of suggestions) {
            const row = d.createElement('label');
            row.className = 'study-card-draft';
            const select = d.createElement('input');
            select.type = 'checkbox';
            select.className = 'scan-disable';
            select.dataset.studyReviewCard = '';
            select.addEventListener('change', updateSubmitState);
            const kind = cardKinds.find(([key]) => key === card?.kind)?.[1] || '学习点';
            const description = d.createElement('span');
            description.textContent = `${kind} · ${typeof card?.front === 'string' ? card.front : ''} → ${typeof card?.back === 'string' ? card.back : ''}`;
            row.dataset.front = typeof card?.front === 'string' ? card.front : '';
            row.dataset.back = typeof card?.back === 'string' ? card.back : '';
            row.dataset.kind = cardKinds.some(([key]) => key === card?.kind) ? card.kind : 'meaning';
            if (typeof card?.deck === 'string' && card.deck) { row.dataset.deck = card.deck; }
            Object.assign(select.dataset, row.dataset);
            row.append(select, description); draftCards.append(row);
        }
    };
    /** @param {import('study').LibraryRecord} row */
    const showAnkiStatus = (row) => {
        currentSaved = row;
        updateChoices();
        if (validLibraryId(row?.id)) { container.dataset.studyRecordId = row.id; }
        updatePanelControls();
        renderDraftCards(row?.reviewDraft?.cards);
        ankiRow.hidden = false;
        const receipt = cardReceipt(row);
        ankiRow.dataset.delivery = receipt.needsAttention ? 'pending' : 'normal';
        ankiLabel.textContent = `Anki · ${receipt.text}`;
        retryCurrent.hidden = !receipt.retry;
        retryCurrent.textContent = '重新确认';
        retryCurrent.title = '先打开 Anki，再点这里；只补交这条笔记已选的卡。';
        ankiRow.title = row.error || row.cards?.find((card) => card.error)?.error || row.reviewDraft?.reason || '';
    };
    container.addEventListener('study-record-current', (event) => {
        if (!isCurrent()) { return; }
        const row = /** @type {CustomEvent<import('study').LibraryRecord>} */ (event).detail;
        if (row && validLibraryId(row.id)) { showAnkiStatus(row); }
    });
    const recovery = d.createElement('p');
    recovery.className = 'study-pending-recovery';
    recovery.hidden = true;
    const pendingLabel = d.createElement('span');
    const retry = d.createElement('button');
    retry.type = 'button';
    retry.className = 'scan-disable';
    retry.textContent = '继续补齐';
    recovery.append(pendingLabel, retry);
    const refreshPending = async () => {
        const pending = /** @type {{count?: number}} */ (await studyCall('pendingPeek', {language}));
        if (!isCurrent()) { return; }
        const count = typeof pending?.count === 'number' ? pending.count : 0;
        recovery.hidden = count === 0 || (count === 1 && currentSaved?.ankiState === 'pending');
        pendingLabel.textContent = `还有 ${count} 条待处理学习 · `;
    };
    /** @param {() => Promise<void>} operation */
    const run = (operation) => {
        if (busy) { return; }
        busy = true;
        save.disabled = true;
        updatePanelControls();
        retry.disabled = true;
        retryCurrent.disabled = true;
        submitCards.disabled = true;
        // Do not open a modal permission prompt over the recovery link. Bound
        // only the permission check, never a write or a queued save.
        let granted = false;
        const request = async () => {
            /** @type {ReturnType<typeof setTimeout> | undefined} */
            let timer;
            try {
                /** @type {Promise<boolean>} */
                const expired = new Promise((resolve) => { timer = setTimeout(() => resolve(false), 3500); });
                granted = await Promise.race([
                    chrome.permissions.contains?.({permissions: ['nativeMessaging']}) ??
                    chrome.permissions.request({permissions: ['nativeMessaging']}),
                    expired,
                ]);
            } finally { clearTimeout(timer); }
            if (!granted) { throw new Error('尚未允许本机通信，请授权后重试。'); }
            await operation();
        };
        void request().catch((error) => {
            if (!isCurrent()) { return; }
            const message = error instanceof Error ? error.message : '暂未完成；可重试当前操作。';
            status.textContent = granted ? message : '尚未允许本机通信，请授权后重试。';
            if (!granted || /本机|连接|保存目标|已排队/.test(message)) {
                const link = d.createElement('a');
                link.href = granted ? '/settings.html#advanced' : '/permissions.html';
                link.target = '_blank';
                link.rel = 'noopener';
                link.textContent = granted ? '检查系统状态 ↗' : '管理权限 ↗';
                status.append(' ', link);
            }
        })
            .finally(() => {
                busy = false;
                if (isCurrent()) {
                    save.disabled = false;
                    updatePanelControls();
                    retry.disabled = false;
                    retryCurrent.disabled = false;
                    updateSubmitState();
                    void refreshPending().catch(() => {});
                }
            });
    };
    /**
     * @param {import('study').LibraryEntry} entry
     * @returns {Promise<import('study').LibraryRecord>}
     */
    const rememberNote = async (entry) => {
        const recordId = currentSaved?.id || container.dataset.studyRecordId || entry.recordId;
        const row = /** @type {import('study').LibraryRecord} */ (await studyCall('rememberEntry', {entry,
            ...(validLibraryId(recordId) ? {recordId} : {}),
            ...(baseEntry?.recordId === recordId && baseEntry ? {baseEntry} : {})}));
        if (row?.vaultSaved && row.syncState !== 'pending' && row.entry) {
            const {meaning, notes, translation, explanationSource} = row.entry;
            // Keep the original/context as entered on this card; the answer fields use the save receipt.
            baseEntry = {...entry, recordId: row.id, meaning, notes, translation, explanationSource};
        }
        return row;
    };
    const ensureNote = async () => {
        const entry = entryOf();
        const unchanged = currentSaved && ['word', 'sentence', 'context', 'meaning', 'translation', 'notes', 'url', 'title'].every((key) => currentSaved?.entry?.[/** @type {keyof import('study').LibraryEntry} */ (key)] === entry[/** @type {keyof import('study').LibraryEntry} */ (key)]);
        if (unchanged && currentSaved) { return currentSaved; }
        const row = await rememberNote(entry);
        if (!row || !validLibraryId(row.id)) { throw new Error('笔记保存未返回确认，未继续制卡或附加原声。'); }
        if (isCurrent() && !disposed) { showAnkiStatus(row); }
        return row;
    };
    /**
     * @param {string} id
     * @returns {Promise<import('study').LibraryRecord>}
     */
    const readMediaRecord = async (id) => {
        const read = /** @type {{items: {record: import('study').LibraryRecord}[]}} */ (await studyCall('libraryRead', {ids: [id], language}));
        const fresh = read.items?.[0]?.record;
        const entry = entryOf();
        if (!fresh || fresh.id !== id || fresh.entry.sentence !== entry.sentence) {
            throw new Error('这条笔记的原句或来源已改变，请从学习库重新打开。');
        }
        if (supplementAudio) {
            if (fresh.entry.url !== entry.url || fresh.entry.videoTime !== entry.videoTime || fresh.entry.word.toLowerCase() !== entry.word.toLowerCase()) {
                throw new Error('这条笔记的来源或单词已改变，请从学习库重新打开。');
            }
            if (!canSupplementAudio(fresh)) { throw new Error('这条笔记已有原声，或不能从网页补录；没有覆盖。'); }
        }
        return fresh;
    };
    captureAudio.addEventListener('click', () => {
        const range = media.range;
        const capture = media.capture;
        if (!range || !capture || busy || disposed) { return; }
        if (media.isSourceCurrent?.() === false) {
            addStatus.textContent = '原句已调整，请重新选择对应字幕再采集。';
            return;
        }
        if (range.end <= range.start || range.end - range.start > 30) {
            addStatus.textContent = '本句超过30秒，请选择更短的字幕；不会自动截断。';
            return;
        }
        const operation = ++mediaOperation;
        const owns = () => isCurrent() && !disposed && operation === mediaOperation;
        const live = () => owns() && media.isSourceCurrent?.() !== false;
        run(async () => {
            captureAudio.disabled = true; cancelCapture.hidden = false;
            setAudioState('capturing');
            try {
                const saved = supplementAudio ? await readMediaRecord(initialRecordId ?? '') : await ensureNote();
                if (!live()) { return; }
                if (saved.cards?.some((card) => !card.noteId)) { throw new Error('请先完成已有卡片的补交，再采集下一句原声。'); }
                addStatus.textContent = '正在定位并采集本句原声…';
                const recorded = await capture(range.start, range.end - range.start, {withFrame: keepFrame.checked, withVideo: keepVideo.checked});
                if (!live()) { return; }
                if (!recorded.assets.some((asset) => asset.kind === 'audio' && asset.data)) { throw new Error('没有取得真实音轨，未附加媒体。'); }
                // For a supplement keep the version from before capture. A later edit must not receive the recording.
                const fresh = supplementAudio ? saved : await readMediaRecord(saved.id);
                if (!live()) { return; }
                cancelCapture.hidden = true;
                setAudioState('saving');
                addStatus.textContent = '正在将原声保存到这条笔记…';
                const row = /** @type {import('study').LibraryRecord} */ (await studyCall('libraryMedia', {id: saved.id,
                    version: fresh.version,
                    assets: recorded.assets,
                    start: range.start,
                    end: range.end,
                    origin: 'capture'}));
                if (!owns()) { return; }
                const audio = savedAudioAttachment(row);
                const sameNote = row?.id === saved.id && row.entry?.sentence === fresh.entry.sentence;
                const attached = audio?.start === range.start && audio.end === range.end && audio.origin === 'capture';
                if (!live() || !sameNote || !attached) {
                    throw new Error('没有收到本句的原声回执。');
                }
                showAnkiStatus(row);
                setAudioState('ready');
                const extras = recorded.assets.filter(({kind}) => {
                    if (kind !== 'image' && kind !== 'video') { return false; }
                    const ref = row.media?.[kind];
                    return ref?.start === range.start && ref.end === range.end && ref.origin === 'capture';
                }).map(({kind}) => (kind === 'image' ? '截图' : '视频片段'));
                addStatus.textContent = [`原声${extras.length > 0 ? `和${extras.join('、')}` : ''}已保存到这条笔记，没有自动制卡。`, ...recorded.warnings].join(' ');
                if (d.defaultView) { container.dispatchEvent(new d.defaultView.CustomEvent('study-saved', {detail: row})); }
            } catch (error) {
                if (!owns()) { return; }
                if (audioState.dataset.state === 'saving') {
                    setAudioState('unconfirmed');
                    addStatus.textContent = '文字笔记已保存，原声保存还没确认。请先到学习库查看这条笔记，再决定要不要重新采集。';
                } else {
                    setAudioState(savedAudioAttachment(currentSaved) ? 'ready' : 'failed');
                    const detail = error instanceof Error ? error.message : '没有采集到本句原声。';
                    addStatus.textContent = `${detail} ${currentSaved ? '文字笔记保留；' : ''}这次没有附加新的原声。`;
                }
            } finally {
                if (isCurrent() && !disposed) {
                    captureAudio.disabled = false;
                    cancelCapture.hidden = true;
                    if (audioState.dataset.state === 'capturing') {
                        setAudioState(savedAudioAttachment(currentSaved) ? 'ready' : 'none');
                        if (owns()) { addStatus.textContent = '原句已改变，已停止采集；没有附加新的原声。'; }
                    }
                }
            }
        });
    });
    retry.addEventListener('click', () => run(async () => {
        pendingLabel.textContent = '正在继续上次未完成的学习…';
        const row = /** @type {?import('study').LibraryRecord} */ (await studyCall('retryPending', {language}));
        if (!row || !isCurrent()) { return; }
        showAnkiStatus(row);
        status.textContent = row.ankiEnabled === false ? '笔记已保存 · Anki 未启用；原待补齐内容已保留。' : `${row.entry.word} · ${row.ankiState === 'pending' ? '仍待补齐；记录已保留' : '已补齐'}${row.error ? `：${row.error}` : ''}`;
        if (row.openUrl?.startsWith('obsidian://open?')) {
            openNote.href = row.openUrl;
            openNote.textContent = `查看 ${row.entry.word} 的记录 ↗`;
            openNote.hidden = false;
        }
    }));
    retryCurrent.addEventListener('click', () => {
        if (!currentSaved || !cardReceipt(currentSaved).retry) { return; }
        const recordId = currentSaved.id;
        const currentLanguage = currentSaved.entry.language ?? language;
        run(async () => {
            status.textContent = '正在核对并继续本条学习的 Anki 复习…';
            // Reuses the existing guarded, idempotent save/Anki protocol.
            const result = /** @type {{items: import('study').LibraryRecord[]}} */ (await studyCall('librarySync', {ids: [recordId], language: currentLanguage}));
            const row = result.items[0];
            if (row?.id !== recordId) { throw new Error('没有收到这条笔记的制卡结果；笔记已保留。'); }
            if (!isCurrent()) { return; }
            showAnkiStatus(row);
            status.textContent = cardReceipt(row).retry ? '笔记已保存；请先打开 Anki，再点「重新确认」。' : '笔记已保存';
        });
    });
    // "I know this word, but not here": prepare the card panel for where the learner is stuck.
    /** @type {(kind: import('./study-stuck.js').MissKind, detail: {supported: boolean, phrase: string, gloss: string}) => void} */
    const prepareStuck = (kind, detail) => {
        entryExtras = {};
        if (kind === 'recall') { return; }
        if (kind === 'newSense' && detail.supported) { entryExtras = {sense: {key: 'new', gloss: detail.gloss}}; }
        if (kind === 'collocation' && detail.supported) { entryExtras = {word: detail.phrase, kind: 'expression', baseWord: getEntry().word}; }
        if (cardPanel.hidden) { addCard.click(); }
        if (kind === 'newSense') {
            /** @type {HTMLButtonElement|null} */ (masteryRow.querySelector('[data-study-mastery=none]'))?.click();
        } else if (kind === 'collocation') {
            if (!draftedKinds.has('expression')) { draftKind('expression'); }
            if (cardFacts().sentence && !draftedKinds.has('cloze')) { draftKind('cloze'); }
        } else if (!draftedKinds.has('sentence')) {
            draftKind('sentence');
        }
    };
    const stuck = mountStuckHint({doc: d, getEntry, call: studyCall, isCurrent, onChoice: prepareStuck});
    const togglePanel = () => {
        setPanelOpen(cardPanel.hidden);
        updateChoices();
        if (!cardPanel.hidden) {
            for (const field of manualCards.querySelectorAll('textarea[data-study-card-front], textarea[data-study-card-back]')) {
                growCardField(/** @type {HTMLTextAreaElement} */ (field));
            }
        }
        if (!cardPanel.hidden && typeof cardPanel.scrollIntoView === 'function') {
            d.defaultView?.requestAnimationFrame(() => {
                if (isCurrent()) { cardPanel.scrollIntoView({block: 'nearest'}); }
            });
        }
    };
    addCard.addEventListener('click', () => {
        if (!busy && !ankiUnavailable()) { togglePanel(); }
    });
    openAudio.addEventListener('click', () => {
        if (!busy && !openAudio.hidden) { togglePanel(); }
    });
    submitCards.addEventListener('click', () => {
        if (ankiUnavailable()) { return; }
        /** @type {{front: string; back: string; kind: string; deck?: string}[]} */
        const cards = [];
        for (const row of /** @type {NodeListOf<HTMLInputElement>} */ (draftCards.querySelectorAll('input[data-study-review-card]:checked'))) {
            cards.push({front: row.dataset.front || '', back: row.dataset.back || '', kind: row.dataset.kind || 'meaning', ...(row.dataset.deck ? {deck: row.dataset.deck} : {})});
        }
        for (const read of manualRows.values()) {
            const {front, back, kind, deck, selected} = read();
            if (selected) { cards.push({front: front.trim(), back: back.trim(), kind, ...(deck.trim() ? {deck: deck.trim()} : {})}); }
        }
        if (cards.length === 0 || cards.some((card) => !card.front || !card.back)) {
            addStatus.textContent = '请为每张已选卡片填写正面和背面。';
            return;
        }
        const needsAudio = cards.some(({kind}) => cardKind(kind)?.needs === 'audio');
        if (needsAudio && !cardFacts().audio) {
            addStatus.textContent = changedAudioText;
            return;
        }
        const seen = new Set();
        for (const card of cards) {
            const key = `${card.front.trim().toLocaleLowerCase()}\u0000${card.back.trim().toLocaleLowerCase()}`;
            if (seen.has(key)) {
                addStatus.textContent = '发现正反面相同的重复卡；请只保留一张或修改内容。';
                return;
            }
            seen.add(key);
        }
        run(async () => {
            const saved = await ensureNote();
            if (!isCurrent() || disposed) { return; }
            if (saved.ankiEnabled === false) { throw new Error('笔记已保存；Anki 制卡尚未启用。'); }
            if (needsAudio && !cardFacts().audio) { throw new Error(changedAudioText); }
            const currentLanguage = saved.entry?.language ?? entryOf().language ?? 'en';
            addStatus.textContent = '正在添加已选卡片…';
            const result = /** @type {import('study').LibraryRecord} */ (await studyCall('libraryCardsAdd', {
                id: saved.id,
                language: currentLanguage,
                cards,
                ...(mastery ? {mastery} : {}),
            }));
            if (!isCurrent()) { return; }
            if (result?.id !== saved.id || !cards.every((draft) => result.cards?.some((card) => card.front === draft.front && card.back === draft.back))) {
                throw new Error('还没收到这批卡的保存结果，草稿留在这里。请先到学习库核对。');
            }
            showAnkiStatus(result);
            const receipt = cardReceipt(result);
            status.textContent = receipt.retry ? '笔记和选好的卡已保存；请先打开 Anki，再点「重新确认」。' : '笔记已保存';
            addStatus.textContent = '';
            cardPanel.hidden = true;
            container.closest('.study-focus-shell')?.classList.remove('sf-card-editor-open');
            addCard.textContent = receipt.needsAttention ? '制卡' : '再加一张卡';
            manualRows.clear();
            draftedKinds.clear();
            manualCards.replaceChildren();
            for (const input of /** @type {NodeListOf<HTMLInputElement>} */ (draftCards.querySelectorAll('input[data-study-review-card]'))) { input.checked = false; }
            updateSubmitState();
            if (d.defaultView) { container.dispatchEvent(new d.defaultView.CustomEvent('study-saved', {detail: result})); }
        });
    });
    save.addEventListener('click', () => {
        const entry = entryOf();
        run(async () => {
            status.textContent = '正在保存本次学习…';
            // One background operation owns durable save intent; it outlives this document.
            const row = await rememberNote(entry);
            const saved = row;
            if (isCurrent()) {
                showAnkiStatus(row);
                destination.textContent = `已存：${saved.path}`;
                destination.title = saved.path;
                openNote.textContent = '查看学习记录 ↗';
                if (saved.openUrl?.startsWith('obsidian://open?')) {
                    openNote.href = saved.openUrl;
                    openNote.hidden = false;
                }
                if (d.defaultView) { container.dispatchEvent(new d.defaultView.CustomEvent('study-saved', {detail: row})); }
                status.textContent = '笔记已保存';
            }
            if (!isCurrent()) { return; }
            if (row.localSyncIncomplete) {
                status.textContent = LOCAL_SYNC_INCOMPLETE_TEXT;
                return;
            }
            if (row.ankiEnabled === false) {
                status.textContent = '笔记已保存 · Anki 未启用';
                return;
            }
            if (row.syncState === 'conflict') {
                status.textContent = '笔记已保留 · 有同步冲突，请在我的记录中选择。';
            } else if (row.syncState === 'pending' || row.ankiState === 'pending') {
                status.textContent = '笔记已保存；Anki 更新待同步，可在学习库继续。';
            } else if (row.ankiState === 'synced' && (row.cards?.length || row.noteId)) {
                status.textContent = `已记住 · Anki ${row.target?.deck ?? ''}`;
            } else {
                status.textContent = '笔记已保存';
            }
            const card = row.cards?.find((item) => item.state === 'synced');
            if (card) {
                status.textContent += ` · ${card.linkedExisting ? '关联已有卡' : '已有卡'}：${card.front}`;
            }
            status.title = row.error ?? row.reviewDraft?.reason ?? '';
        });
    });
    actions.append(save);
    const primary = container.querySelector('.study-translation-actions');
    if (primary) {
        primary.append(actions);
        primary.after(stuck, destination, openNote, status, ankiRow, recovery, addCard, openAudio, cardPanel);
    } else {
        container.append(stuck, actions, destination, openNote, status, ankiRow, recovery, addCard, openAudio, cardPanel);
    }
    if (supplementAudio && !captureAudio.hidden) {
        updatePanelControls();
        togglePanel();
    }
    studyCardEditors.set(container, {
        snapshot: () => {
            if (manualRows.size === 0) { return void 0; }
            return {rows: [...manualRows.values()].map((read) => read()), open: !cardPanel.hidden, mastery, draftedKinds: [...draftedKinds], entryExtras};
        },
        restore: (draft) => {
            entryExtras = draft.entryExtras;
            mastery = draft.mastery;
            for (const kind of draft.draftedKinds) { draftedKinds.add(kind); }
            setPanelOpen(draft.open && !ankiUnavailable());
            for (const row of draft.rows) { addManualRow(row, false); }
            paintMastery();
            updateChoices();
        },
    });
    if (typeof chrome !== 'undefined' && chrome.storage?.local?.get) {
        void chrome.storage.local.get(SAVE_TARGETS_KEY).then((value) => {
            if (!isCurrent() || disposed) { return; }
            cardSettings = /** @type {import('study').SaveTargetSettings | undefined} */ (value[SAVE_TARGETS_KEY]);
            updatePanelControls();
        });
    }
    void refreshPending().catch(() => {});
    return () => {
        studyCardEditors.delete(container);
        disposed = true;
        mediaOperation++;
        void media.cancelCapture?.().catch(() => {});
    };
}
