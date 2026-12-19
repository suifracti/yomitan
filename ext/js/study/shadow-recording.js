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

/**
 * Keep one take off the page DOM and discard it when leaving this pause.
 * @param {HTMLElement} row
 * @param {HTMLVideoElement} video
 * @param {() => boolean} current
 * @param {() => void} original
 * @returns {() => void}
 */
export function attachShadowRecording(row, video, current, original) {
    const bar = document.createElement('div');
    bar.dataset.shadowTake = '';
    bar.className = 'r-listen-actions scan-disable';
    bar.style.gridColumn = '2 / -1';
    const action = Object.assign(document.createElement('button'), {type: 'button', className: 'r-btn', textContent: '录我的'});
    const discard = Object.assign(document.createElement('button'), {type: 'button', className: 'r-btn', textContent: '丢弃', hidden: true});
    const status = document.createElement('small');
    status.setAttribute('role', 'status');
    bar.append(action, discard, status);
    row.append(bar);
    /** @type {MediaRecorder|undefined} */
    let recorder;
    /** @type {HTMLAudioElement|undefined} */
    let take;
    let timeout = 0;
    const live = () => bar.isConnected && !document.hidden && current();
    const release = () => {
        clearTimeout(timeout);
        if (recorder?.state === 'recording') { recorder.stop(); }
        for (const track of recorder?.stream.getTracks() ?? []) { track.stop(); }
    };
    const dispose = () => {
        bar.remove();
        video.removeEventListener('play', dispose);
        video.removeEventListener('seeking', dispose);
        window.removeEventListener('pagehide', dispose);
        document.removeEventListener('visibilitychange', dispose);
        release();
        if (take) {
            take.pause();
            URL.revokeObjectURL(take.src);
            take = void 0;
        }
    };
    const fail = () => {
        release();
        if (!live()) {
            dispose();
            return;
        }
        action.disabled = false;
        action.textContent = '录我的';
        status.textContent = '录音不可用，请检查麦克风权限或设备。';
    };
    video.addEventListener('play', dispose);
    video.addEventListener('seeking', dispose);
    window.addEventListener('pagehide', dispose);
    document.addEventListener('visibilitychange', dispose);
    discard.onclick = dispose;
    action.onclick = async (event) => {
        if (!event.isTrusted || !live()) { return; }
        if (take) {
            action.disabled = true;
            status.textContent = '正在播放我的录音';
            take.onended = () => {
                if (!live()) {
                    dispose();
                    return;
                }
                dispose();
                original();
            };
            try { await take.play(); } catch {
                action.disabled = false;
                status.textContent = '录音播放失败，请丢弃后重试。';
            }
            return;
        }
        if (recorder?.state === 'recording') {
            action.disabled = true;
            release();
            return;
        }
        // Ask outside the host DOM before requesting site-level microphone access.
        // eslint-disable-next-line no-alert
        if (!window.confirm('将请求当前网站的麦克风权限。仅在信任的网站上录音，建议仅允许本次。录音最长 15 秒，对听后丢弃。')) { return; }
        action.disabled = true;
        discard.hidden = false;
        status.textContent = '等待麦克风权限…';
        /** @type {MediaStream|undefined} */
        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({audio: true});
            if (!live()) {
                for (const track of stream.getTracks()) { track.stop(); }
                dispose();
                return;
            }
            recorder = new MediaRecorder(stream);
            recorder.onerror = fail;
            recorder.ondataavailable = ({data}) => {
                release();
                if (!live()) {
                    dispose();
                    return;
                }
                if (data.size === 0) {
                    fail();
                    return;
                }
                take = new Audio(URL.createObjectURL(data));
                action.disabled = false;
                action.textContent = '我的 → 原声';
                status.textContent = '仅本次对听，不保存';
            };
            recorder.start();
            status.textContent = '正在录音，最长 15 秒';
            action.textContent = '停止录音';
            action.disabled = false;
            timeout = window.setTimeout(release, 15000);
        } catch {
            for (const track of stream?.getTracks() ?? []) { track.stop(); }
            fail();
        }
    };
    return dispose;
}
