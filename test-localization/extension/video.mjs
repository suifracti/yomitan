// SPDX-License-Identifier: GPL-3.0-or-later

// Route a local player and import cues through the real file chooser. A silent
// PCM track gives Chromium a real, seekable timeline without a hosted video.
export async function video({context}) {
    const page = await context.newPage();
    await page.route('https://www.youtube.com/**', (route) => route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="en"><title>Offline lesson</title>
            <style>body{display:grid;grid-template-columns:1fr 400px}video{width:100%;height:360px}#movie_player{position:relative}</style>
            <div id="movie_player"><video muted></video><div class="ytp-right-controls"></div></div>
            <div id="secondary-inner"></div>
            </html>`,
    }));
    await page.goto('https://www.youtube.com/watch?v=abcdefghijk');
    await page.locator('video').evaluate(async (player) => {
        const size = 8000 * 20;
        const bytes = new Uint8Array(44 + size).fill(128);
        const header = new DataView(bytes.buffer);
        bytes.set(new TextEncoder().encode('RIFF    WAVEfmt '));
        header.setUint32(4, 36 + size, true);
        header.setUint32(16, 16, true);
        header.setUint16(20, 1, true);
        header.setUint16(22, 1, true);
        header.setUint32(24, 8000, true);
        header.setUint32(28, 8000, true);
        header.setUint16(32, 1, true);
        header.setUint16(34, 8, true);
        bytes.set(new TextEncoder().encode('data'), 36);
        header.setUint32(40, size, true);
        player.src = URL.createObjectURL(new Blob([bytes], {type: 'audio/wav'}));
        await new Promise((resolve) => player.addEventListener('loadedmetadata', resolve, {once: true}));
        player.currentTime = 5;
    });
    await page.locator('.r-more').click({timeout: 8000});
    const choose = page.waitForEvent('filechooser');
    await page.getByText('导入字幕文件…', {exact: true}).click();
    await (await choose).setFiles({
        name: 'lesson.srt', mimeType: 'text/plain',
        buffer: Buffer.from(`1
00:00:00,100 --> 00:00:04,000
Every morning I study a new language.

2
00:00:04,200 --> 00:00:09,000
We study the magnificent landscape.

3
00:00:09,300 --> 00:00:14,000
She remembered to bring her telescope.
`),
    });
    await page.locator('.r-text').nth(1).waitFor();
    if (await page.locator('.r-menu').isVisible()) { await page.locator('.r-more').click(); }
    return page;
}
