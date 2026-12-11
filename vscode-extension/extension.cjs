const vscode = require('vscode');
const { randomBytes } = require('node:crypto');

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
                const storage = vscode.workspace.getConfiguration('markdownAnnotator', document.uri)
                    .get('annotationStorage') === 'embedded' ? 'embedded' : 'sidecar';
                let source;
                let lastText;
                let sidecar;
                let wroteSidecar = false;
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
                        source = lastText = document.getText();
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
                                if (message.source !== source || document.getText() !== lastText) {
                                    throw new Error('The Markdown file changed. Reopen the review editor before saving.');
                                }
                                const text = storage === 'embedded' ? message.markdown : message.body;
                                if (typeof text !== 'string') throw new Error('Annotations could not be embedded in the Markdown file.');
                                if (!lastText.startsWith(message.body) || !text.startsWith(message.body)) {
                                    throw new Error('The review is based on a different Markdown body.');
                                }
                                const sidecarIsDirty = () => vscode.workspace.textDocuments.some(open =>
                                    open.isDirty && open.uri.toString() === sidecarUri.toString());
                                if (storage === 'sidecar' || !message.embedded) {
                                    if (readError) throw new Error(readError);
                                    if (await readSidecar(sidecarUri) !== sidecar || sidecarIsDirty()) {
                                        throw new Error('The annotation sidecar changed. Reopen the review editor before saving.');
                                    }
                                }
                                if (storage === 'sidecar') {
                                    if (message.embedded && sidecar !== undefined && !wroteSidecar
                                        && sidecar !== message.sidecar) {
                                        throw new Error('Both embedded annotations and a sidecar exist. Keep the desired payload before switching storage.');
                                    }
                                    if (document.getText() !== lastText) throw new Error('The Markdown file changed while saving.');
                                    if (sidecar !== message.sidecar) {
                                        await vscode.workspace.fs.writeFile(sidecarUri, Buffer.from(message.sidecar, 'utf8'));
                                        sidecar = message.sidecar;
                                        wroteSidecar = true;
                                    }
                                }
                                if (document.getText() !== lastText) throw new Error('The Markdown file changed while saving.');
                                const saveMarkdown = storage === 'embedded' || message.embedded;
                                lastText = await updateMarkdown(document, text, message.body);
                                if (saveMarkdown && document.isDirty && !await document.save()) {
                                    throw new Error('VS Code could not save the Markdown file.');
                                }
                                if (document.getText() !== lastText) {
                                    throw new Error('The Markdown file changed while saving. Reopen the review editor.');
                                }
                                if (storage === 'embedded' && !message.embedded && sidecar !== undefined) {
                                    if (await readSidecar(sidecarUri) !== sidecar || sidecarIsDirty()) {
                                        throw new Error('The sidecar changed while saving and was retained.');
                                    }
                                    await vscode.workspace.fs.delete(sidecarUri);
                                    sidecar = undefined;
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

async function readSidecar(uri) {
    try {
        const bytes = await vscode.workspace.fs.readFile(uri);
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (error) {
        if (error.code !== 'FileNotFound') throw error;
    }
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

module.exports = { activate };
