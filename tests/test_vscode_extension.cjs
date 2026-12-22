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
    if (operation === 'Delete' || operation === 'Reword') {
        const draft = editor.locator('.inline-removal:not([data-id])').last();
        assert.equal(await draft.textContent(), anchor);
        assert.equal(await draft.evaluate(node => node.nextElementSibling?.id), 'inlineForm');
    }
    if (value) await editor.locator(operation === 'Comment' ? '#fComment' : '#fValue').fill(value);
    if (placement) await editor.locator('#fPlacement').selectOption(placement);
    await editor.getByRole('button', { name: 'Save annotation' }).click();
    await editor.locator(operation === 'Comment' ? '#form' : '#inlineForm').waitFor({ state: 'hidden' });
}

async function openReview(app) {
    const window = await app.firstWindow();
    window.setDefaultTimeout(10000);
    const welcome = window.locator('.onboarding-a-overlay');
    await window.addLocatorHandler(welcome, overlay => overlay.locator('.onboarding-a-close-btn').click());
    await window.locator('.tab').filter({ hasText: 'Review notes.md' }).click();
    const command = window.locator('.quick-input-list .monaco-list-row').filter({ hasText: 'Open in Markdown Annotator' });
    // The palette only lists commands registered when it opens.
    for (let attempt = 0; ; attempt++) {
        await window.keyboard.press('F1');
        try {
            // Dismissing a late welcome overlay can also close the palette.
            await window.locator('.quick-input-widget input').fill('>Open in Markdown Annotator', { timeout: 2000 });
            await command.click({ timeout: 2000 });
            break;
        } catch (error) {
            if (error.name !== 'TimeoutError' || attempt === 9) throw error;
            await window.keyboard.press('Escape');
        }
    }
    const editor = window.frameLocator('iframe.webview').frameLocator('#active-frame');
    await editor.locator('#view h1').waitFor();
    return editor;
}

async function run() {
    assert.ok(process.env.VSCODE_TEST_EXECUTABLE, 'Set VSCODE_TEST_EXECUTABLE to the VS Code desktop executable.');
    // VS Code's Unix socket needs room for the profile and socket name.
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mda-'));
    const sourceFile = path.join(root, 'Review notes.md');
    const line = '🙂 Keep **original** and\r\nremove obsolete text.';
    const source = [
        '---', 'title: "Review *notes*"', '---', '',
        '# Review', '', line, '',
        '## Details', '', '| Item | Value |', '| --- | --- |', '| Status | Ready |', '',
        '```text', 'First line', 'Second line', '```', '',
        'Extra prose. '.repeat(180) + 'BODY_ONLY_SENTINEL', ''
    ].join('\r\n');
    let app, previousClipboard;
    try {
        const launch = async (label, storage) => {
            const profile = path.join(root, label);
            await fs.mkdir(path.join(profile, 'User'), { recursive: true });
            await fs.writeFile(path.join(profile, 'User', 'settings.json'), JSON.stringify({
                'security.workspace.trust.enabled': false,
                'workbench.startupEditor': 'none',
                'workbench.colorCustomizations': {
                    'editor.background': '#123456',
                    'editor.foreground': '#abcdef'
                },
                'markdownAnnotator.annotationStorage': storage
            }));
            return _electron.launch({ executablePath: process.env.VSCODE_TEST_EXECUTABLE, args: [
                '--disable-gpu', '--disable-updates', '--user-data-dir', profile,
                '--extensions-dir', path.join(root, 'extensions'),
                `--extensionDevelopmentPath=${path.resolve(__dirname, '..')}`, sourceFile
            ] });
        };
        await fs.writeFile(sourceFile, source);
        app = await launch('separate');
        const editor = await openReview(app);
        const paragraph = editor.locator('#view p').first();
        const theme = await editor.locator('body').evaluate(body => {
            const style = getComputedStyle(body);
            return [style.backgroundColor, style.color];
        });
        assert.deepEqual(theme, ['rgb(18, 52, 86)', 'rgb(171, 205, 239)']);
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
            { value: 'Before ', display: '"Before "', color: theme[1], previous: '🙂 ', next: 'Keep' },
            { value: ' after', display: '" after"', color: theme[1], previous: 'Keep', next: ' ' },
            { value: suggestion, display: JSON.stringify(suggestion), color: theme[1], previous: 'original', next: undefined }
        ]);
        assert.deepEqual(await removals.evaluateAll(nodes => nodes.map(node => [
            node.textContent, getComputedStyle(node).color, getComputedStyle(node).textDecorationLine
        ])), [['original', theme[1], 'line-through'], ['obsolete', theme[1], 'line-through']]);
        assert.equal(await paragraph.textContent(), line.replaceAll('**', '').replace('\r\n', '\n'));

        await copy.click();
        await editor.getByText('Agent prompt copied.', { exact: true }).waitFor();
        const prompt = await readClipboard();
        assert.match(prompt, /changes in that file/);
        assert.match(prompt, /For reword, replace the selection with value/);
        assert.match(prompt, /For delete, remove the selection/);
        assert.match(prompt, /Use comment entries as read-only feedback/);
        assert.ok(!prompt.includes('BODY_ONLY_SENTINEL'));
        const review = JSON.parse(prompt.split('\n\n')[1]);
        assert.deepEqual(Object.keys(review), ['file', 'annotations']);
        assert.equal(review.file, sourceFile);
        assert.deepEqual(review.annotations.map(({ operation, selection }) => [
            operation, selection.text, selection.placement, selection.revision.start
        ]), [
            ['reword', 'original', undefined], ['add', 'Keep', 'before'], ['add', 'Keep', 'after'], ['delete', 'obsolete', undefined]
        ].map(([operation, anchor, placement]) => [
            operation, anchor, placement, [...source.slice(0, source.indexOf(anchor)).replaceAll('\r\n', '\n')].length
        ]));
        assert.ok(review.annotations.every(({ section, selection }) =>
            section.heading === 'Review' && selection.revision.lineEndings === 'lf'));
        await editor.getByRole('button', { name: 'Save without annotations' }).waitFor();

        await editor.locator('.card').filter({ hasText: 'original' }).getByRole('button', { name: 'Addressed', exact: true }).click();
        await editor.locator('.card').filter({ hasText: 'obsolete' }).getByRole('button', { name: 'Delete', exact: true }).click();
        await editor.getByText('Annotations saved.', { exact: true }).waitFor();
        assert.equal(await removals.count(), 0);
        assert.equal(await additions.count(), 2);
        assert.equal(await fs.readFile(sourceFile, 'utf8'), source);
        const sidecar = sourceFile + '.annotations';
        const savedEntries = JSON.parse(await fs.readFile(sidecar, 'utf8')).entries;
        assert.equal(savedEntries.length, 4);
        assert.ok(savedEntries.find(entry => entry.operation === 'delete').events.some(event => event.type === 'deleted'));
        await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), previousClipboard);
        previousClipboard = undefined;
        await app.close();
        app = undefined;

        app = await launch('single', 'embedded');
        const single = await openReview(app);
        assert.equal(await single.locator('.card').count(), 3);
        await suggest(single, 'obsolete', 'Comment', 'Keep existing sidecar');
        await single.getByText('Annotations saved.', { exact: true }).waitFor();
        assert.equal(await fs.readFile(sourceFile, 'utf8'), source);
        const existing = JSON.parse(await fs.readFile(sidecar, 'utf8'));
        assert.equal(existing.entries.length, 5);
        await app.close();
        app = undefined;

        // Start with an embedded review despite the sidecar preference.
        const { buildDocument, splitDocument } = require('../simple-editor/contract.js');
        const marked = '\uFEFF' + source;
        await fs.writeFile(sourceFile, buildDocument(marked, existing));
        await fs.unlink(sidecar);
        app = await launch('separate-again', 'sidecar');
        const separate = await openReview(app);
        assert.equal(await separate.locator('.card').count(), 4);
        await suggest(separate, 'obsolete', 'Comment', 'Keep existing embedded review');
        await separate.getByText('Annotations saved.', { exact: true }).waitFor();
        await separate.locator('.card').filter({ hasText: 'Keep existing sidecar' }).getByRole('button', { name: 'Decline', exact: true }).click();
        await separate.locator('.state-declined').waitFor();
        // Saves are queued, so wait for the declined request to reach the file.
        for (let i = 0; i < 50 && !(await fs.readFile(sourceFile, 'utf8')).includes('"declined"'); i++)
            await new Promise(resolve => setTimeout(resolve, 100));
        const saved = splitDocument(await fs.readFile(sourceFile, 'utf8'));
        assert.equal(saved.body, marked);
        const entries = JSON.parse(saved.raw).entries;
        assert.equal(entries.length, 6);
        assert.ok(entries.some(entry => entry.events.at(-1).outcome === 'declined'));
        const { resolve } = require('../lib/resolver.cjs');
        assert.equal(resolve(marked, entries.at(-1)).locationVerified, true);
        await assert.rejects(fs.access(sidecar), { code: 'ENOENT' });
        console.log('PASS: VS Code theme, CRLF Markdown, inline annotations, clipboard, and both storage modes');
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
