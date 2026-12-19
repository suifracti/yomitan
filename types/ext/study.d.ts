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

export type StudyConfig = {model: string, effort: string, autoDictionaryTranslate?: boolean, practiceEnabled?: boolean, cacheEnabled: boolean};

export type Lookup = {
    language?: string;
    dictionaryNotes?: string;
    sentence: string;
    word: string;
    context: string;
    mode?: string;
    question?: string;
};

export type Result = {translation: string, meaning: string, notes: string};

export type NativeResult = {
    usage?: Usage;
    usageStats?: UsageStats;
    ok?: boolean;
    error?: string;
    result?: Result | DictionaryResult | OrganizationResult | CardsResult;
    models?: Model[];
    library?: unknown;
};

export type OrganizationResult = {
    items: {id: string, text: string}[];
};

/** Frozen internal cue provenance, never a page-provided permission token. */
export type SubtitleSourceV1 = {
    version: 1;
    url: string;
    language: 'en' | 'ja';
    trackIndex: number;
    trackName: string;
    text: string;
    originalStartMs: number;
    originalEndMs: number;
    subtitleOffsetMs: number;
    selectionStart: number;
    selectionEnd: number;
    word: string;
    provenance: {queryId: string, sourceRevision: string, cueIndex: number, tabId: number, frameId: 0, documentId: string};
};

export type CueSaveIntent = {targetId?: string, key: string, entry: LibraryEntry, turns: LearningTurn[]};

export type LibraryEntry = {
    sense?: {key: string, gloss: string};
    kind?: 'expression' | 'sentence';
    baseWord?: string;
    recordId?: string;
    subtitleSource?: SubtitleSourceV1;
    language?: string;
    lemma?: string;
    groupByLemma?: boolean;
    reading?: string;
    dictionaryNotes?: string;
    dictionaryTranslation?: string;
    word: string;
    sentence: string;
    context: string;
    meaning: string;
    translation: string;
    notes: string;
    url: string;
    title: string;
    videoTime?: number;
    explanationSource?: string;
};

export type SavedVideoListening = Pick<LibraryEntry, 'word' | 'sentence'> & {id: string, videoTime: number | null, sense?: {gloss?: string}, supplementAudio?: boolean, translation?: string};

export type ReviewDraft = {
    id: string;
    reason: string;
    sourceHash?: string;
    cards: (CardDraft & {selected: boolean})[];
};

export type StudyTarget = {
    deck: string;
    model: string;
};

export type CardKind = typeof import('../../ext/js/study/card-catalog.js').CARD_CATALOG[number]['kind'];

export type SyncConflict = {key: string, local: unknown, remote: unknown};

export type SaveTargetSettings = {deckByKind?: Partial<Record<CardKind, string>>, ankiEnabled: boolean, targetId: string, vault: string, directory: string, deck: string, model: string};

export type SavedStudyAsset = {name: string, sha256?: string, start?: number, end?: number, origin?: 'capture' | 'import'};

export type LibraryRecord = {
    /** A bridge-confirmed save whose browser journal or sync link could not be updated. */
    localSyncIncomplete?: true;
    searchHit?: {label: string, text: string};
    articleHref?: string;
    /** Alternate saved answers to the same English sentence, only in translation practice. */
    translationAlternates?: {text: string, title: string}[];
    cardProgress?: {confirmed: number, waiting: number, stage?: number};
    turnIds?: string[];
    manualKnown?: boolean;
    candidates?: {noteId: number, front: string}[];
    repairCardId?: string;
    confirmRestoreTo?: {targetId: string, path: string};
    orphanAccount?: string;
    media?: Partial<Record<'audio' | 'image' | 'video', SavedStudyAsset>>;
    audioContextChanged?: true;
    favorite?: boolean;
    learningState?: string;
    syncState?: string;
    conflicts?: SyncConflict[];
    ankiEnabled?: boolean;
    targetId?: string;
    reviewDraft?: ReviewDraft;
    draftStale?: boolean;
    target?: StudyTarget;
    cards?: (CardDraft & {
        id: string;
        state: string;
        noteId: number | null;
        kind?: CardKind;
        target?: StudyTarget;
        deck?: string;
        syncState?: string;
        error?: string;
        linkedExisting?: boolean;
        linkedByPoint?: boolean;
        reviewOnly?: boolean;
    })[];
    id: string;
    entry: LibraryEntry;
    version: string;
    path: string;
    openUrl: string;
    vaultSaved: boolean;
    ankiState: string;
    noteId: number | null;
    error?: string;
};

export type Model = {model: string, displayName: string, efforts: string[], defaultEffort: string};

export type SavedWord = {sourceUrl?: string, language?: string, libraryId?: string, syncPending?: boolean, id: string, word: string, sentence: string, context: string, url: string, title: string, created: number, videoTime?: number};

export type CacheEntry = {key: string, sentenceKey: string, created: number, result: Result};

export type NativeCall = (payload: object) => {promise: Promise<NativeResult>, cancel: () => void};

export type Storage = {get: (key: string) => Promise<Record<string, unknown>>, set: (value: Record<string, unknown>) => Promise<void>};

export type DictionaryLookup = {
    language?: string;
    word: string;
    items: {id: string, text: string}[];
};

export type DictionaryResult = {items: {id: string, translation: string}[]};

export type DictionaryCacheEntry = {key: string, created: number, lookup: DictionaryLookup, result: DictionaryResult};

export type DetailSource = {
    language?: string;
    word: string;
    sentence: string;
    offset: number;
    context: string;
    url: string;
    title: string;
    videoTime?: number;
    profileIndex?: number;
};

export type DetailSnapshot = {id: string, source: DetailSource, created: number};

export type Usage = {
    requestId?: string;
    status: string;
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    cachedInputTokens?: number;
    reasoningOutputTokens?: number;
};

export type UsageStats = {
    since: string | null;
    requests: number;
    unknown: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
};

export type LearningTurn = Result & {
    usage?: Usage;
    saved?: boolean;
    kind?: 'feedback';
    mode?: 'translate' | 'explain';
    relatedTurnId?: string;
    id: string;
    at: string;
    question: string;
    feedback: 'unconfirmed' | 'understood' | 'unclear';
};

export type JournalRow = {
    saved?: boolean;
    key: string;
    turn: LearningTurn;
};

export type LearningMaterial = {
    savedTurns?: LearningTurn[];
    relatedMemory?: string;
    confirmedCards?: string;
    record?: LibraryRecord;
    language?: string;
    id: string;
    version: string;
    word: string;
    text: string;
    truncated: boolean;
};

export type CardDraft = {
    kind?: CardKind;
    front: string;
    back: string;
};

export type CardsResult = {
    items: {id: string, cards: CardDraft[], reason: string}[];
};

export type MediaAsset = {
    kind: string;
    mime: string;
    data: string;
};

export type MediaCapture = {
    assets: MediaAsset[];
    warnings: string[];
};

export type CaptureMedia = (start: number, duration: number, options?: {withFrame?: boolean, withVideo?: boolean}) => Promise<MediaCapture>;

export type MediaRange = {
    start: number;
    end: number;
};

export type ReviewView = {
    record: LibraryRecord;
    reason: string;
    cards: {
        front: HTMLTextAreaElement;
        back: HTMLTextAreaElement;
        check: HTMLInputElement;
    }[];
};

export type ReviewInput = {
    id: string;
    version: string;
    reason: string;
    cards: (CardDraft & {selected: boolean})[];
};

export type MiniLookup = {
    query: string;
    entries: import('dictionary').DictionaryEntry[];
    rect?: {
        left: number;
        top: number;
        right: number;
        bottom: number;
    };
};

export type RememberSaveIntent = {targetId?: string, key: string, entry: LibraryEntry, turns: LearningTurn[]};

export type SyncLink = {key: string, id: string, language: string, targetId?: string};

export type SyncTask = {remember?: boolean, key: string, action: string, language: string, id?: string, targetId?: string, entry?: Partial<LibraryEntry>, fillMissing?: Partial<Pick<LibraryEntry, 'meaning' | 'translation' | 'notes'>>, ifUnchanged?: Partial<Record<keyof LibraryEntry, string | number | null>>, turns?: LearningTurn[], favorite?: boolean, revision?: string, error?: string};

export type PendingSyncTask = SyncTask & {reviewOnly?: true};
