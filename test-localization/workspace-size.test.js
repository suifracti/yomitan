// @vitest-environment jsdom
import {expect, test, vi} from 'vitest';
import {prepareStudyWorkspace} from '../ext/js/display/study-workspace.js';

test('panes fit the card container even when the viewport is wider', () => {
    vi.stubGlobal('ResizeObserver', class {observe() {} disconnect() {}});
    const shell = document.createElement('div');
    const dictionary = document.createElement('div');
    const tabs = document.createElement('div');
    tabs.innerHTML = '<button>学习</button><button>词典</button>';
    shell.append(tabs, dictionary);
    document.body.append(shell);
    const display = {on() {}, query: 'study', history: {state: {}}};
    const view = prepareStudyWorkspace(display, {shell, dictionary, tabs, word: 'study'});
    const workspace = document.querySelector('.sf-workspace');
    let width = 680;
    Object.defineProperty(workspace, 'clientWidth', {get: () => width});
    try {
        tabs.lastChild.click();
        expect(workspace.style.gridTemplateColumns).toBe('334px 334px');
        width = 571;
        window.dispatchEvent(new Event('resize'));
        expect(workspace.dataset.layout).toBe('overlay');
        width = 572;
        window.dispatchEvent(new Event('resize'));
        expect(workspace.style.gridTemplateColumns).toBe('280px 280px');
    } finally {
        view.dispose();
        shell.remove();
        vi.unstubAllGlobals();
    }
});
