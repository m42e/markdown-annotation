// Requires playwright-core and a VS Code desktop executable.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

async function suggest(editor, anchor, operation, value, placement) {
    await editor.locator('#view').evaluate((view, anchor) => {
        const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            const node = walker.currentNode;
            const start = node.data.indexOf(anchor);
            if (start < 0) continue;
            const range = document.createRange();
            range.setStart(node, start);
            range.setEnd(node, start + anchor.length);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            node.parentElement.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
            return;
        }
        throw new Error('Anchor not in rendered Markdown: ' + anchor);
    }, anchor);
    await editor.locator('#bubble').getByRole('button', { name: operation, exact: true }).click();
    if (value) await editor.locator('#fValue').fill(value);
    if (placement) await editor.locator('#fPlacement').selectOption(placement);
    await editor.getByRole('button', { name: 'Save annotation' }).click();
    await editor.locator('#form').waitFor({ state: 'hidden' });
}

async function run() {
    assert.ok(process.env.VSCODE_TEST_EXECUTABLE, 'Set VSCODE_TEST_EXECUTABLE to the VS Code desktop executable.');
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'markdown-annotation-test-'));
    const sourceFile = path.join(root, 'Review notes.md');
    const line = '🙂 Keep **original** and\r\nremove obsolete text.';
    const source = [
        '---', 'title: "Review *notes*"', '---', '',
        '# Review', '', line, '',
        '## Details', '', '| Item | Value |', '| --- | --- |', '| Status | Ready |', '',
        '```text', 'First line', 'Second line', '```', '',
        'Extra prose. '.repeat(15) + 'BODY_ONLY_SENTINEL', ''
    ].join('\r\n');
    let app, previousClipboard;
    try {
        const profile = path.join(root, 'profile');
        await fs.mkdir(path.join(profile, 'User'), { recursive: true });
        await fs.writeFile(path.join(profile, 'User', 'settings.json'), JSON.stringify({
            'security.workspace.trust.enabled': false,
            'workbench.startupEditor': 'none'
        }));
        await fs.writeFile(sourceFile, source);
        app = await _electron.launch({ executablePath: process.env.VSCODE_TEST_EXECUTABLE, args: [
            '--disable-gpu', '--disable-updates', '--user-data-dir', profile,
            '--extensions-dir', path.join(root, 'extensions'),
            `--extensionDevelopmentPath=${path.resolve(__dirname, '..')}`, sourceFile
        ] });
        const window = await app.firstWindow();
        await window.locator('.tab').filter({ hasText: 'Review notes.md' }).click();
        const command = window.locator('.quick-input-list .monaco-list-row').filter({ hasText: 'Open in Markdown Annotator' });
        // The palette only lists commands registered when it opens.
        for (let attempt = 0; ; attempt++) {
            await window.keyboard.press('F1');
            await window.locator('.quick-input-widget input').fill('>Open in Markdown Annotator');
            try {
                await command.click({ timeout: 2000 });
                break;
            } catch (error) {
                if (error.name !== 'TimeoutError' || attempt === 9) throw error;
                await window.keyboard.press('Escape');
            }
        }
        const editor = window.frameLocator('iframe.webview').frameLocator('#active-frame');
        const paragraph = editor.locator('#view p').first();
        await editor.locator('#view h1').waitFor();
        assert.equal(await editor.locator('#view h1').textContent(), 'Review');
        assert.equal(await editor.locator('#view h2').textContent(), 'Details');
        assert.equal(await editor.locator('#view pre code.lang-yaml').textContent(), '---\ntitle: "Review *notes*"\n---');
        assert.equal(await editor.locator('#view td').last().textContent(), 'Ready');
        assert.equal(await editor.locator('#view pre code.lang-text').textContent(), 'First line\nSecond line');
        const readClipboard = () => app.evaluate(({ clipboard }) => clipboard.readText());
        previousClipboard = await readClipboard();
        const copy = editor.getByRole('button', { name: 'Copy agent prompt' });
        await copy.click();
        await editor.getByText('There are no open annotations to copy.').waitFor();
        assert.equal(await readClipboard(), previousClipboard);

        const suggestion = '<strong>new</strong>';
        await suggest(editor, 'original', 'Reword', suggestion);
        await suggest(editor, 'Keep', 'Add', 'Before ', 'before');
        await suggest(editor, 'Keep', 'Add', ' after', 'after');
        await suggest(editor, 'obsolete', 'Delete');
        const additions = paragraph.locator('ins.inline-addition');
        const removals = paragraph.locator('mark.inline-removal');
        assert.deepEqual(await additions.evaluateAll(nodes => nodes.map(node => ({
            value: node.dataset.value,
            display: getComputedStyle(node, '::before').content,
            color: getComputedStyle(node).color,
            previous: node.previousSibling?.textContent,
            next: node.nextSibling?.textContent
        }))), [
            { value: 'Before ', display: '"Before "', color: 'rgb(17, 99, 41)', previous: '🙂 ', next: 'Keep' },
            { value: ' after', display: '" after"', color: 'rgb(17, 99, 41)', previous: 'Keep', next: ' ' },
            { value: suggestion, display: JSON.stringify(suggestion), color: 'rgb(17, 99, 41)', previous: 'original', next: undefined }
        ]);
        assert.deepEqual(await removals.evaluateAll(nodes => nodes.map(node => [
            node.textContent, getComputedStyle(node).color, getComputedStyle(node).textDecorationLine
        ])), [['original', 'rgb(164, 14, 38)', 'line-through'], ['obsolete', 'rgb(164, 14, 38)', 'line-through']]);
        assert.equal(await paragraph.textContent(), line.replaceAll('**', '').replace('\r\n', '\n'));

        await copy.click();
        await editor.getByText('Agent prompt copied.', { exact: true }).waitFor();
        const prompt = await readClipboard();
        assert.match(prompt, /changes in that file/);
        assert.ok(!prompt.includes('BODY_ONLY_SENTINEL'));
        const review = JSON.parse(prompt.split('\n\n')[1]);
        assert.deepEqual(Object.keys(review), ['file', 'annotations']);
        assert.equal(review.file, sourceFile);
        assert.deepEqual(review.annotations.map(({ operation, selection }) => [
            operation, selection.text, selection.placement, selection.revision.start
        ]), [
            ['reword', 'original', undefined], ['add', 'Keep', 'before'], ['add', 'Keep', 'after'], ['delete', 'obsolete', undefined]
        ].map(([operation, anchor, placement]) => [
            operation, anchor, placement, [...source.slice(0, source.indexOf(anchor))].length
        ]));

        await editor.locator('.card').filter({ hasText: 'original' }).getByRole('button', { name: 'Addressed', exact: true }).click();
        await editor.locator('.card').filter({ hasText: 'obsolete' }).getByRole('button', { name: 'Delete', exact: true }).click();
        assert.equal(await removals.count(), 0);
        assert.equal(await additions.count(), 2);
        assert.equal(await fs.readFile(sourceFile, 'utf8'), source);
        console.log('PASS: VS Code CRLF Markdown rendering, annotation offsets, clipboard, and inline previews');
    } finally {
        if (app) {
            try {
                if (previousClipboard !== undefined) await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), previousClipboard);
            } finally {
                await app.close();
            }
        }
        await fs.rm(root, { recursive: true, force: true });
    }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
