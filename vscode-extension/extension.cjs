const vscode = require('vscode');
const { randomBytes } = require('node:crypto');

const viewType = 'markdownAnnotator.review';
const markdownPath = /\.(md|mdx|markdown)$/i;

function activate(context) {
    const editorRoot = vscode.Uri.joinPath(context.extensionUri, 'simple-editor');
    context.subscriptions.push(
        vscode.window.registerCustomEditorProvider(viewType, {
            async resolveCustomTextEditor(document, panel) {
                const { webview } = panel;
                webview.options = { enableScripts: true, localResourceRoots: [editorRoot] };
                const template = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(editorRoot, 'index.html'));
                const html = renderEditor(template, webview, editorRoot);
                const name = document.uri.path.split('/').pop();
                const reference = document.uri.scheme === 'file' ? document.uri.fsPath : document.uri.toString();
                let loaded = false;
                let exporting = false;
                const listener = webview.onDidReceiveMessage(async message => {
                    if (message?.type === 'ready') {
                        loaded = true;
                        await webview.postMessage({ type: 'document', name, reference, text: document.getText() });
                        return;
                    }
                    if (!loaded) return;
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
                    if (message?.type !== 'export' || exporting) return;
                    const options = exportOptions(name, message.kind);
                    if (!options) return;
                    const data = message.kind === 'pdf'
                        ? (message.data instanceof ArrayBuffer ? new Uint8Array(message.data) : null)
                        : (typeof message.data === 'string' ? Buffer.from(message.data, 'utf8') : null);
                    if (!data) return;
                    exporting = true;
                    try {
                        const target = await vscode.window.showSaveDialog({
                            defaultUri: vscode.Uri.joinPath(document.uri, '..', options.name),
                            filters: options.filters
                        });
                        if (target) await vscode.workspace.fs.writeFile(target, data);
                        await webview.postMessage({ type: 'exportResult', status: target ? 'Export saved.' : 'Export cancelled.' });
                    } catch (error) {
                        await webview.postMessage({ type: 'exportResult', status: 'Export failed: ' + error.message, error: true });
                    } finally {
                        exporting = false;
                    }
                });
                panel.onDidDispose(() => listener.dispose());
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

function exportOptions(name, kind) {
    const stem = name.replace(markdownPath, '');
    switch (kind) {
        case 'markdown':
            return { name: stem + '.annotated' + name.slice(stem.length), filters: { Markdown: ['md', 'mdx', 'markdown'] } };
        case 'sidecar':
            return { name: name + '.annotations', filters: { Annotations: ['annotations'] } };
        case 'pdf':
            return { name: stem + '.annotated.pdf', filters: { PDF: ['pdf'] } };
    }
}

module.exports = { activate };
