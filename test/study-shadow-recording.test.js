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

import {afterEach, expect, test, vi} from 'vitest';
import {attachShadowRecording} from '../ext/js/study/shadow-recording.js';

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

test('mounting and synthetic page clicks never request the microphone', () => {
    const capture = vi.fn();
    vi.stubGlobal('navigator', {mediaDevices: {getUserMedia: capture}});
    const host = document.createElement('div');
    const player = document.createElement('video');
    document.body.append(host, player);
    const dispose = attachShadowRecording(host, player, () => true, vi.fn());
    host.querySelector('button')?.click();
    expect(capture).not.toHaveBeenCalled();
    expect(host.textContent).toContain('录我的');
    player.dispatchEvent(new Event('seeking'));
    expect(host.childElementCount).toBe(0);
    dispose();
});
