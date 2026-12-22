const vscode = require('vscode');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { splitDocument, buildDocument, finalizeDocument, parsePayload, equal, status } = require('../simple-editor/contract.js');

const viewType = 'markdownAnnotator.review';
const markdownPath = /\.(md|mdx|markdown)$/i;

function activate(context) {
    const editorRoot = vscode.Uri.joinPath(context.extensionUri, 'simple-editor');
    const pendingSaves = new Map();
    context.subscriptions.push(
        vscode.window.registerCustomEditorProvider(viewType, {
            async resolveCustomTextEditor(document, panel) {
                const { webview } = panel;
                webview.options = { enableScripts: true, localResourceRoots: [editorRoot] };
                const template = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(editorRoot, 'index.html'));
                const html = renderEditor(template, webview, editorRoot);
                const name = document.uri.path.split('/').pop();
                const uriKey = document.uri.toString();
                const reference = document.uri.scheme === 'file' ? document.uri.fsPath : uriKey;
                const sidecarUri = document.uri.with({ path: document.uri.path + '.annotations' });
                const preferredStorage = vscode.workspace.getConfiguration('markdownAnnotator', document.uri)
                    .get('annotationStorage') === 'embedded' ? 'embedded' : 'sidecar';
                let source;
                let lastText;
                // VS Code hides the byte order mark, which belongs to the reviewed text.
                let bom = '';
                const documentText = () => bom + document.getText();
                let sidecar;
                let storage = preferredStorage;
                let readError;
                let loaded = false;
                let exporting = false;
                let disposed = false;
                const listener = webview.onDidReceiveMessage(async message => {
                    if (message?.type === 'ready') {
                        if (loaded) return;
                        await pendingSaves.get(uriKey);
                        try {
                            sidecar = await readSidecar(sidecarUri);
                        } catch (error) {
                            readError = error.message;
                        }
                        bom = await readBom(document.uri);
                        source = lastText = documentText();
                        storage = detectStorage(source, sidecar, preferredStorage);
                        loaded = true;
                        await webview.postMessage({ type: 'document', name, reference, text: source, sidecar, storage,
                            sidecarError: readError && 'Could not load annotations: ' + readError });
                        return;
                    }
                    if (!loaded) return;
                    if (message?.type === 'saveAnnotations' && typeof message.body === 'string'
                        && typeof message.sidecar === 'string') {
                        const previous = pendingSaves.get(uriKey) ?? Promise.resolve();
                        const save = previous.then(async () => {
                            let status = 'Annotations saved.';
                            let failed = false;
                            try {
                                if (message.source !== source || documentText() !== lastText) {
                                    throw new Error('The Markdown file changed. Reopen the review editor before saving.');
                                }
                                const text = storage === 'embedded' ? message.markdown : message.body;
                                if (typeof text !== 'string') throw new Error('Annotations could not be embedded in the Markdown file.');
                                if (!lastText.startsWith(message.body) || !text.startsWith(message.body)) {
                                    throw new Error('The review is based on a different Markdown body.');
                                }
                                const sidecarIsDirty = () => vscode.workspace.textDocuments.some(open =>
                                    open.isDirty && open.uri.toString() === sidecarUri.toString());
                                parsePayload(message.sidecar);
                                const unchanged = () => documentText() === lastText && !sidecarIsDirty();
                                if (storage === 'sidecar') {
                                    if (readError) throw new Error(readError);
                                    if (message.embedded || message.body !== lastText) throw new Error('Storage conflict.');
                                    if (sidecar !== message.sidecar) {
                                        await atomicSidecarWrite(sidecarUri, sidecar, message.sidecar, () => !unchanged());
                                        sidecar = message.sidecar;
                                    }
                                } else {
                                    if (!message.embedded && (readError || await readSidecar(sidecarUri) !== sidecar || !unchanged()))
                                        throw new Error('The sidecar changed. Reopen the review editor.');
                                    const roundTrip = splitDocument(text);
                                    if (roundTrip.body !== message.body || !equal(parsePayload(roundTrip.raw), parsePayload(message.sidecar)))
                                        throw new Error('Embedded annotation round trip failed.');
                                    lastText = bom + await updateMarkdown(document, text.slice(bom.length), message.body.slice(bom.length));
                                    if (document.isDirty && !await document.save()) throw new Error('Could not save Markdown.');
                                    if (documentText() !== lastText) throw new Error('The Markdown file changed while saving.');
                                }
                            } catch (error) {
                                failed = true;
                                status = 'Could not save annotations: ' + error.message;
                            }
                            if (!disposed) {
                                try {
                                    await webview.postMessage({ type: 'saveAnnotationsResult', status, error: failed });
                                } catch (error) {
                                    if (!disposed) console.error(error);
                                }
                            }
                        });
                        pendingSaves.set(uriKey, save);
                        await save;
                        if (pendingSaves.get(uriKey) === save) pendingSaves.delete(uriKey);
                        return;
                    }
                    if (message?.type === 'saveClean') {
                        await pendingSaves.get(uriKey);
                        await saveClean(document.uri);
                        return;
                    }
                    if (message?.type === 'copyPrompt' && typeof message.text === 'string') {
                        let manualCopy;
                        try {
                            await vscode.env.clipboard.writeText(message.text);
                        } catch {
                            manualCopy = message.text;
                        }
                        await webview.postMessage({ type: 'copyPromptResult', manualCopy });
                        return;
                    }
                    if (message?.type !== 'export' || message.kind !== 'pdf' || exporting
                        || !(message.data instanceof ArrayBuffer)) return;
                    exporting = true;
                    try {
                        const target = await vscode.window.showSaveDialog({
                            defaultUri: vscode.Uri.joinPath(document.uri, '..', name.replace(markdownPath, '') + '.annotated.pdf'),
                            filters: { PDF: ['pdf'] }
                        });
                        if (target) await vscode.workspace.fs.writeFile(target, new Uint8Array(message.data));
                        await webview.postMessage({ type: 'exportResult', status: target ? 'Export saved.' : 'Export cancelled.' });
                    } catch (error) {
                        await webview.postMessage({ type: 'exportResult', status: 'Export failed: ' + error.message, error: true });
                    } finally {
                        exporting = false;
                    }
                });
                panel.onDidDispose(() => {
                    disposed = true;
                    listener.dispose();
                });
                webview.html = html;
            }
        }, { webviewOptions: { retainContextWhenHidden: true } }),
        vscode.commands.registerCommand('markdownAnnotator.migrateStorage', async resource => {
            const uri = resource ?? vscode.window.activeTextEditor?.document.uri;
            try {
                if (!uri || uri.scheme !== 'file' || !markdownPath.test(uri.path))
                    throw new Error('Select a local Markdown file in the Explorer.');
                await pendingSaves.get(uri.toString());
                await migrateStorage(uri);
            } catch (error) {
                vscode.window.showErrorMessage('Annotation migration stopped. ' + error.message);
            }
        }),
        vscode.commands.registerCommand('markdownAnnotator.saveClean', async resource => {
            const uri = resource ?? vscode.window.activeTextEditor?.document.uri;
            if (!uri || !markdownPath.test(uri.path)) {
                await vscode.window.showInformationMessage('Select a Markdown file to save without annotations.');
                return;
            }
            await pendingSaves.get(uri.toString());
            await saveClean(uri);
        }),
        vscode.commands.registerCommand('markdownAnnotator.open', async (resource, selected) => {
            const uris = selected?.length ? selected : [resource ?? vscode.window.activeTextEditor?.document.uri];
            const markdown = uris.filter(uri => uri && markdownPath.test(uri.path));
            if (!markdown.length) {
                await vscode.window.showInformationMessage('Select a Markdown file to open in Markdown Annotator.');
                return;
            }
            for (const uri of markdown) {
                await vscode.commands.executeCommand('vscode.openWith', uri, viewType);
            }
        })
    );
}

async function readBom(uri) {
    try {
        const bytes = await vscode.workspace.fs.readFile(uri);
        return bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF ? '\uFEFF' : '';
    } catch { return ''; }
}

// Export the exact body on disk. The review and its sidecar stay unchanged.
async function saveClean(uri) {
    try {
        if (vscode.workspace.textDocuments.some(d => d.isDirty && d.uri.toString() === uri.toString()))
            throw new Error('Save the Markdown file first.');
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await vscode.workspace.fs.readFile(uri));
        const clean = finalizeDocument(text);
        const review = splitDocument(text).raw ?? await readSidecar(uri.with({ path: uri.path + '.annotations' }));
        const open = review === undefined ? 0
            : parsePayload(review).entries.filter(e => !['deleted', 'addressed'].includes(status(e))).length;
        const target = await vscode.window.showSaveDialog({
            defaultUri: uri.with({ path: uri.path.replace(/(\.[^.]+)$/, '.clean$1') }),
            filters: { Markdown: ['md', 'mdx', 'markdown'] }
        });
        if (!target) return;
        if ([uri.path, uri.path + '.annotations'].includes(target.path))
            throw new Error('Choose a new file so that the original review is kept.');
        await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(clean));
        if (open) vscode.window.showWarningMessage('Saved a copy without annotations. It leaves out ' + open + ' open request(s).');
        else vscode.window.showInformationMessage('Saved a copy without annotations.');
    } catch (error) {
        vscode.window.showErrorMessage('Could not save a copy without annotations: ' + error.message);
    }
}

async function readSidecar(uri) {
    try {
        if (uri.scheme === 'file' && !(await fs.lstat(uri.fsPath)).isFile())
            throw new Error('Expected a regular annotation file.');
        const bytes = await vscode.workspace.fs.readFile(uri);
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch (error) {
        if (error.code !== 'FileNotFound' && error.code !== 'ENOENT') throw error;
    }
}

function detectStorage(markdown, sidecar, preferred) {
    if (splitDocument(markdown).raw !== null) return 'embedded';
    return sidecar !== undefined ? 'sidecar' : preferred;
}

async function withLock(uri, action) {
    if (uri.scheme !== 'file') throw new Error('Safe annotation writes require a local file.');
    const lock = uri.fsPath + '.lock';
    const handle = await fs.open(lock, 'wx', 0o600);
    try { return await action(); }
    finally {
        try { await handle.close(); } finally { await fs.unlink(lock); }
    }
}

async function replaceLocal(target, value, check) {
    const stat = await fs.lstat(target).catch(error => {
        if (error.code !== 'ENOENT') throw error;
    });
    if (stat && !stat.isFile()) throw new Error('Expected a regular file.');
    const temporary = path.join(path.dirname(target), '.' + randomBytes(16).toString('hex') + '.tmp');
    const output = await fs.open(temporary, 'wx', 0o600);
    try {
        try {
            await output.writeFile(value, 'utf8');
            if (stat) await output.chmod(stat.mode & 0o777);
            await output.sync();
        } finally { await output.close(); }
        await check();
        await fs.rename(temporary, target);
    } finally { await fs.rm(temporary, { force: true }); }
}

async function atomicSidecarWrite(uri, snapshot, value, isDirty) {
    const check = async () => {
        if (await readSidecar(uri) !== snapshot || isDirty()) throw new Error('The annotation sidecar changed before commit.');
    };
    return withLock(uri, async () => {
        await check();
        await replaceLocal(uri.fsPath, value, check);
    });
}

// Copy first. A failed cleanup leaves two equal payloads, so either direction
// can be retried without guessing which review should win.
async function migrateStorage(uri) {
    const side = uri.with({ path: uri.path + '.annotations' });
    const read = async () => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await fs.readFile(uri.fsPath));
    const original = await read();
    const { body, raw } = splitDocument(original);
    const external = await readSidecar(side);
    if (raw === null && external === undefined) throw new Error('No review found.');
    const payload = parsePayload(raw ?? external);
    if (external !== undefined && !equal(payload, parsePayload(external))) throw new Error('The two reviews differ. Resolve the conflict first.');
    const choices = [];
    if (raw !== null) choices.push('Move to sidecar');
    if (external !== undefined) choices.push('Embed in Markdown');
    const answer = await vscode.window.showWarningMessage(
        'Move annotations for ' + path.basename(uri.fsPath) + '? The old representation will be removed. Reopen the review after migration.',
        { modal: true }, ...choices);
    if (!choices.includes(answer)) return;
    await withLock(side, async () => {
        let expected = original, expectedSide = external;
        const check = async () => {
            const dirty = vscode.workspace.textDocuments.some(d => d.isDirty && [uri.fsPath, side.fsPath].includes(d.uri.fsPath));
            if (dirty || await read() !== expected || await readSidecar(side) !== expectedSide)
                throw new Error('Save any open changes and retry. Existing copies have been retained.');
        };
        await check();
        if (answer === 'Move to sidecar') {
            if (splitDocument(body).raw !== null) throw new Error('Moving this review would expose an earlier embedded block.');
            if (external === undefined) {
                await replaceLocal(side.fsPath, raw, check);
                expectedSide = raw;
            }
            await replaceLocal(uri.fsPath, body, check);
        } else {
            if (raw === null) {
                const markdown = buildDocument(body, payload);
                await replaceLocal(uri.fsPath, markdown, check);
                expected = markdown;
            }
            await check();
            await fs.unlink(side.fsPath);
        }
    });
    vscode.window.showInformationMessage('Annotations moved. Reopen the review editor.');
}

async function updateMarkdown(document, text, body) {
    const currentText = document.getText();
    if (text !== currentText) {
        const edit = new vscode.WorkspaceEdit();
        const suffix = new vscode.Range(document.positionAt(body.length), document.positionAt(currentText.length));
        edit.replace(document.uri, suffix, text.slice(body.length));
        if (!await vscode.workspace.applyEdit(edit)) throw new Error('VS Code could not update the Markdown file.');
    }
    return document.getText();
}

function renderEditor(template, webview, editorRoot) {
    const nonce = randomBytes(18).toString('base64');
    const logoUri = webview.asWebviewUri(vscode.Uri.joinPath(editorRoot, 'logo.svg'));
    const policy = [
        "default-src 'none'",
        `script-src 'nonce-${nonce}'`,
        "style-src 'unsafe-inline'",
        `img-src ${webview.cspSource} data: blob:`,
        'font-src data:'
    ].join('; ');
    return Buffer.from(template).toString('utf8')
        .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`)
        .replace(/<div class="github-ribbon-corner">[\s\S]*?<\/div>/, '')
        .replace(/(href|src)="logo\.svg"/g, `$1="${logoUri}"`)
        .replace(/<script src="([^"?]+)(\?[^"]*)?"><\/script>/g, (_, path, query = '') => {
            const uri = webview.asWebviewUri(vscode.Uri.joinPath(editorRoot, path));
            return `<script nonce="${nonce}" src="${uri}${query}"></script>`;
        })
        .replace('<script>', `<script nonce="${nonce}">`);
}

module.exports = { activate, atomicSidecarWrite, detectStorage, migrateStorage, saveClean };
