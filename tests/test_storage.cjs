const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const messages = [];
let pickTarget;
const vscode = {
    workspace: { textDocuments: [], fs: { writeFile: (uri, data) => fs.writeFile(uri.fsPath, data), readFile: uri => fs.readFile(uri.fsPath).catch(error => {
        if (error.code === 'ENOENT') error.code = 'FileNotFound';
        throw error;
    }) } },
    window: { showWarningMessage: async (message, options, choice) => { messages.push(message); return choice; },
        showInformationMessage: message => { messages.push(message); }, showErrorMessage: message => { messages.push(message); },
        showSaveDialog: async options => pickTarget(options.defaultUri) }
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === 'vscode') return vscode;
    return originalLoad.call(this, request, parent, isMain);
};
let extension;
try { extension = require('../vscode-extension/extension.cjs'); }
finally { Module._load = originalLoad; }
const { atomicSidecarWrite, detectStorage } = extension;

async function run() {
    assert.equal(typeof atomicSidecarWrite, 'function', 'extension must export atomicSidecarWrite');
    assert.equal(typeof detectStorage, 'function', 'extension must export detectStorage');
    assert.equal(detectStorage('# plain\n', undefined, 'embedded'), 'embedded');
    assert.equal(detectStorage('# plain\n', '{}', 'embedded'), 'sidecar');
    assert.equal(detectStorage('# plain\n\n---\n```json:annotation\n{}\n```\n', '{}', 'sidecar'), 'embedded');

    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mda-storage-'));
    try {
        const target = path.join(root, 'doc.md.annotations');
        const uri = { fsPath: target, scheme: 'file' };
        await fs.writeFile(target, 'old');
        await atomicSidecarWrite(uri, 'old', 'new', () => false);
        assert.equal(await fs.readFile(target, 'utf8'), 'new');
        await assert.rejects(fs.access(target + '.lock'), { code: 'ENOENT' });
        assert.deepEqual((await fs.readdir(root)).sort(), ['doc.md.annotations']);

        await assert.rejects(atomicSidecarWrite(uri, 'stale', 'bad', () => false), /changed/);
        assert.equal(await fs.readFile(target, 'utf8'), 'new');
        await assert.rejects(fs.access(target + '.lock'), { code: 'ENOENT' });

        const lock = await fs.open(target + '.lock', 'wx');
        await lock.close();
        await assert.rejects(atomicSidecarWrite(uri, 'new', 'contended', () => false));
        assert.equal(await fs.readFile(target, 'utf8'), 'new');
        await fs.rm(target + '.lock');
        await atomicSidecarWrite(uri, 'new', 'after-lock', () => false);
        assert.equal(await fs.readFile(target, 'utf8'), 'after-lock');
        assert.deepEqual((await fs.readdir(root)).sort(), ['doc.md.annotations']);
        const doc = { path: path.join(root, 'doc.md'), scheme: 'file',
            get fsPath() { return this.path; }, with({path}) { return { ...this, fsPath: path, path }; } };
        const date = '2026-01-01T00:00:00Z';
        const raw = JSON.stringify({schemaVersion:'2.0.0',createdAt:date,updatedAt:date,entries:[]});
        await fs.writeFile(target,raw);
        await fs.writeFile(doc.path,'Draft');
        await extension.migrateStorage(doc);
        await assert.rejects(fs.access(target), { code: 'ENOENT' });
        const embedded = await fs.readFile(doc.path,'utf8');
        assert.equal(detectStorage(embedded, undefined, 'sidecar'),'embedded');
        await fs.writeFile(target, raw.replace('2.0.0','2.1.0'));
        await assert.rejects(extension.migrateStorage(doc), /differ/);
        assert.equal(await fs.readFile(doc.path,'utf8'),embedded);
        await fs.writeFile(target,raw);
        await extension.migrateStorage(doc);
        assert.equal(await fs.readFile(doc.path,'utf8'),'Draft');
        assert.equal(await fs.readFile(target,'utf8'),raw);

        // A clean copy keeps the exact body and leaves the review alone.
        const { buildDocument } = require('../simple-editor/contract.js');
        const body = '\uFEFF# Notes\r\n\r\nDraft\n';
        const reviewed = buildDocument(body, JSON.parse(raw));
        await fs.rm(target);
        await fs.writeFile(doc.path, reviewed);
        doc.toString = () => doc.path;
        const clean = path.join(root,'doc.clean.md');
        pickTarget = uri => uri;
        await extension.saveClean(doc);
        assert.match(messages.at(-1),/Saved a copy/);
        assert.equal(await fs.readFile(clean,'utf8'),body);
        pickTarget = () => doc;
        await extension.saveClean(doc);
        assert.match(messages.at(-1),/Choose a new file/);
        assert.equal(await fs.readFile(doc.path,'utf8'),reviewed);
        await fs.writeFile(doc.path, buildDocument(reviewed, JSON.parse(raw)));
        await extension.saveClean(doc);
        assert.match(messages.at(-1),/earlier embedded/);
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
    console.log('PASS: storage detection, atomic sidecar replacement, stale snapshot, and lock cleanup');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
