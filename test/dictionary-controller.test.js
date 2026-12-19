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
// @vitest-environment jsdom

import {expect, test, vi} from 'vitest';
import {DictionaryController} from '../ext/js/pages/settings/dictionary-controller.js';
import {bundledDictionaryTitle, planStudyDictionary} from '../ext/js/pages/common/bundled-dictionary-core.js';

/**
 * @param {string} title
 * @returns {{refresh: () => Promise<void>, databaseUpdated: () => Promise<void>, create: import('vitest').MockInstance, settings: {modifyGlobalSettings: import('vitest').Mock, getDictionaryInfo: import('vitest').Mock}, dictionaries: import('settings').DictionaryOptions[]}}
 */
function controllerFor(title) {
    document.body.innerHTML = '<div id="dictionaries-modal-body"></div><div id="dictionary-list"></div><input id="all-dictionaries-enabled" type="checkbox">';
    const dictionaries = [DictionaryController.createDefaultDictionarySettings(title, true, '')];
    const settings = {
        getOptionsFull: async () => ({profiles: [{options: {dictionaries: structuredClone(dictionaries)}}]}),
        getOptions: async () => ({dictionaries}),
        getDictionaryInfo: vi.fn(async () => [{title, styles: ''}]),
        modifyGlobalSettings: vi.fn(),
        trigger: vi.fn(),
    };
    const controller = new DictionaryController(
        /** @type {import('../ext/js/pages/settings/settings-controller.js').SettingsController} */ (/** @type {unknown} */ (settings)),
        /** @type {import('../ext/js/pages/settings/modal-controller.js').ModalController} */ ({}),
        /** @type {import('../ext/js/pages/settings/status-footer.js').StatusFooter} */ ({}),
    );
    Object.assign(controller, {
        _noDictionariesInstalledWarnings: document.querySelectorAll('.no-dictionaries-installed-warning'),
        _noDictionariesEnabledWarnings: document.querySelectorAll('.no-dictionaries-enabled-warning'),
        _dictionaries: [],
    });
    const create = vi.spyOn(controller, '_createDictionaryEntry').mockImplementation(() => {});
    return {
        // eslint-disable-next-line no-underscore-dangle
        refresh: () => controller._updateEntries(),
        // eslint-disable-next-line no-underscore-dangle
        databaseUpdated: () => controller._onDatabaseUpdated(),
        create,
        settings,
        dictionaries,
    };
}

test.each([bundledDictionaryTitle, 'wty-en-en'])('an options refresh cannot remove the just-enabled %s before databaseUpdated', async (title) => {
    const {refresh, databaseUpdated, create, settings} = controllerFor(title);
    await refresh();
    expect(settings.modifyGlobalSettings).not.toHaveBeenCalled();
    await databaseUpdated();
    expect(settings.modifyGlobalSettings).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledOnce();
});

test('a confirmed deletion still removes its settings and an explicit disable survives a refresh', async () => {
    const {databaseUpdated, settings, dictionaries} = controllerFor(bundledDictionaryTitle);
    dictionaries[0].enabled = false;
    await databaseUpdated();
    expect(settings.modifyGlobalSettings).not.toHaveBeenCalled();
    settings.getDictionaryInfo.mockResolvedValueOnce([]);
    await databaseUpdated();
    expect(settings.modifyGlobalSettings).toHaveBeenCalledWith([{action: 'set', path: 'profiles[0].options.dictionaries', value: []}]);
});

test('upgrade follows only a known predecessor and preserves an existing user choice', () => {
    const old = DictionaryController.createDefaultDictionarySettings('ECDICT 英汉词典', true, '');
    const current = DictionaryController.createDefaultDictionarySettings(bundledDictionaryTitle, false, '');
    const installed = /** @type {import('dictionary-importer').Summary} */ ({title: old.name, revision: 'ECDICT-2026-10-07'});
    const next = /** @type {import('dictionary-importer').Summary} */ ({title: current.name});
    expect(planStudyDictionary([old], next, [installed]).map((d) => d.enabled)).toEqual([false, true]);
    expect(planStudyDictionary([{...old, enabled: false}], next, [installed]).map((d) => d.enabled)).toEqual([false, false]);
    expect(planStudyDictionary([old], next, [{...installed, revision: 'custom'}])[0]).toEqual(old);
    expect(planStudyDictionary([current], next, [installed])).toEqual([current]);
});
