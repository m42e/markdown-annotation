const assert = require('node:assert/strict');
const { createHash, webcrypto } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const resolutionCases = require('./fixtures/resolution.json');
const embeddedCases = require('./fixtures/embedded.json');

const html = fs.readFileSync(path.join(__dirname, '../simple-editor/index.html'), 'utf8');
const script = html.slice(html.lastIndexOf('<script>') + '<script>'.length, html.lastIndexOf('</script>'));

function editor(vscode) {
    const messages = new Map();
    const elements = new Map();
    const downloads = [];
    const context = vm.createContext({
        crypto: webcrypto, TextEncoder,
        setTimeout() {},
        window: { addEventListener(type, handler) { messages.set(type, handler); } },
        acquireVsCodeApi: vscode && (() => vscode),
        document: {
            addEventListener() {},
            getElementById(id) {
                if (!elements.has(id)) elements.set(id, { addEventListener() {}, style: {} });
                return elements.get(id);
            }
        },
        downloads
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../simple-editor/contract.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../simple-editor/resolver.js'), 'utf8'), context);
    vm.runInContext(script.replace(/\bbootstrap\(false\);\s*$/, ''), context);
    vm.runInContext(
        'render = resolveAll = paintHighlights = renderList = () => {};' +
        'download = (...args) => downloads.push(args);', context);
    if (!vscode) vm.runInContext('persist = () => {};', context);
    return { context, elements, downloads, messages };
}

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

for (const fixture of resolutionCases) {
    test(fixture.name, async () => {
        const { context } = editor();
        context.fixture = fixture;
        await vm.runInContext('setDocumentBody(fixture.body); state.bodyDigest;', context);
        const result = vm.runInContext(
            'resolveEntry(fixture.entry);', context);
        const { state, relocated, locationVerified } = result;
        const toCodePoints = offset => [...fixture.body.slice(0, offset)].length;
        const candidates = result.candidates.map(candidate => ({
            purpose: candidate.purpose ?? result.purpose,
            start: toCodePoints(candidate.start),
            end: toCodePoints(candidate.end)
        }));
        assert.deepEqual(clone({ state, relocated, locationVerified, candidates }), fixture.expected);
    });
}

test('annotations created in the editor store revision and Unicode offsets', async () => {
    const { context } = editor();
    await vm.runInContext(
        'setDocumentBody("🙂 red"); state.payload = emptyPayload(); state.bodyDigest;', context);
    const selection = vm.runInContext(
        'addEntry({operation: "reword", start: 3, end: 6, value: "blue"}); state.payload.entries[0].selection;', context);
    assert.deepEqual(clone(selection), {
        text: 'red', prefix: '🙂 ', suffix: '',
        revision: { sha256: createHash('sha256').update('🙂 red').digest('hex'), start: 2, end: 5, lineEndings: 'lf' }
    });
});

test('copy agent prompt includes the source and open annotations without changing the draft', async () => {
    const { context, elements } = editor();
    const source = '# Review\n\n🙂 red\n';
    const selection = { text: 'red', prefix: '🙂 ', suffix: '\n' };
    const open = {
        id: 'open', operation: 'reword', selection, value: 'blue\n```',
        events: [{ type: 'created' }]
    };
    const addressed = { ...open, id: 'addressed', events: [{ type: 'addressed' }] };
    const deleted = { ...open, id: 'deleted', events: [{ type: 'deleted' }] };
    const reopened = { ...open, id: 'reopened', events: [{ type: 'addressed' }, { type: 'submitted' }] };
    context.source = source;
    context.entries = [open, addressed, deleted, reopened];
    let copied;
    context.navigator = { clipboard: { async writeText(text) { copied = text; } } };
    const original = vm.runInContext(
        'state.docName = "review.md"; state.body = source; state.payload = emptyPayload();' +
        'state.payload.entries = entries; JSON.stringify(state.payload);', context);

    await elements.get('btnCopyPrompt').onclick();
    assert.match(copied, /return the revised Markdown/);
    assert.deepEqual(JSON.parse(copied.split('\n\n')[1]), {
        filename: 'review.md', markdown: source, annotations: [open, reopened]
    });
    assert.equal(elements.get('status').textContent, 'Agent prompt copied.');
    assert.equal(vm.runInContext('JSON.stringify(state.payload)', context), original);

    const dialog = context.document.getElementById('promptDialog');
    const textarea = context.document.getElementById('promptText');
    dialog.showModal = () => { dialog.open = true; };
    textarea.focus = () => {};
    textarea.select = () => { textarea.selected = true; };
    context.navigator.clipboard.writeText = async () => { throw new Error('Permission denied'); };
    await elements.get('btnCopyPrompt').onclick();
    assert.equal(dialog.open, true);
    assert.equal(textarea.value, copied);
    assert.equal(textarea.selected, true);

    vm.runInContext('state.payload.entries = [];', context);
    context.navigator.clipboard.writeText = () => assert.fail('Unexpected clipboard write');
    await elements.get('btnCopyPrompt').onclick();
    assert.match(elements.get('status').textContent, /no open annotations/);
});

test('VS Code loads annotations without writing and sends the configured storage and complete prompt', async () => {
    const posted = [];
    const { context, elements, messages } = editor({
        postMessage(message) { posted.push(clone(message)); }
    });
    vm.runInContext(
        'initTheme = closeForm = () => {}; render = () => {};' +
        'bootstrap(false);', context);
    const receive = data => messages.get('message')({ data });
    const text = '# Review\n\nKeep this.';
    const doc = { type: 'document', name: 'review.md', reference: '/project/review.md', text };
    const sidecar = vm.runInContext('JSON.stringify(emptyPayload())', context);
    receive({ ...doc, storage: 'sidecar', sidecar });
    assert.deepEqual(posted, [{ type: 'ready' }]);
    assert.equal(elements.get('btnSaveSidecar').hidden, true);

    await vm.runInContext('state.bodyDigest', context);
    const addComment = 'addEntry({operation: "comment", start: 10, end: 14, comment: "Retain the heading."});';
    vm.runInContext(addComment, context);
    const separate = posted.at(-1);
    assert.equal(separate.type, 'saveAnnotations');
    assert.equal(separate.source, text);
    assert.equal(separate.body, text);
    assert.equal(separate.markdown, undefined);
    const [annotation] = JSON.parse(separate.sidecar).entries;
    assert.equal(annotation.selection.text, 'Keep');
    assert.equal(annotation.section.heading, 'Review');

    await elements.get('btnCopyPrompt').onclick();
    const { type, text: prompt } = posted.at(-1);
    assert.equal(type, 'copyPrompt');
    assert.match(prompt, /skip and report ambiguous/i);
    assert.match(prompt, /Preserve the embedded annotation block/);
    assert.deepEqual(JSON.parse(prompt.split('\n\n')[1]), {
        file: doc.reference, annotations: [annotation]
    });

    const beforeLoad = posted.length;
    receive({ ...doc, storage: 'embedded', sidecar: separate.sidecar });
    assert.equal(posted.length, beforeLoad);
    await vm.runInContext('state.bodyDigest', context);
    vm.runInContext(addComment, context);
    const embedded = posted.at(-1);
    context.savedMarkdown = embedded.markdown;
    const { body, raw } = vm.runInContext('splitDocument(savedMarkdown)', context);
    assert.equal(body, text);
    assert.deepEqual(JSON.parse(raw), JSON.parse(embedded.sidecar));
    assert.equal(JSON.parse(raw).entries.length, 2);

    receive({ ...doc, text: embedded.markdown, storage: 'embedded', sidecarError: 'Unreadable sidecar' });
    assert.equal(elements.get('status').textContent, 'Loaded embedded payload. Unreadable sidecar');
    assert.equal(vm.runInContext('state.payload.entries.length', context), 2);
    assert.equal(posted.at(-1), embedded);
});

for (const fixture of embeddedCases) {
    test('embedded write: ' + fixture.name, async () => {
        const { context, elements, downloads } = editor();
        context.fixture = fixture;
        const original = vm.runInContext(
            'state.body = fixture.body; state.payload = emptyPayload(); JSON.stringify(state.payload);', context);
        elements.get('btnSaveMd').onclick();
        assert.equal(vm.runInContext('state.body', context), fixture.body);
        assert.equal(vm.runInContext('JSON.stringify(state.payload)', context), original);
        if (fixture.canEmbed) {
            assert.equal(downloads.length, 1);
            context.savedMarkdown = downloads[0][1];
            const { body, raw } = vm.runInContext('splitDocument(savedMarkdown)', context);
            assert.equal(body, fixture.body);
            const payload = JSON.parse(raw);
            assert.equal(payload.schemaVersion, '2.1.0');
            assert.deepEqual(payload.entries, []);
        } else {
            assert.equal(downloads.length, 0);
            assert.match(elements.get('status').textContent, /Save a \.annotations sidecar/);
            const button = elements.get('btnSavePdf');
            await button.onclick({ currentTarget: button });
            assert.equal(button.disabled, false);
            assert.equal(downloads.length, 0);
            assert.match(elements.get('status').textContent, /Save a \.annotations sidecar/);
            elements.get('btnSaveSidecar').onclick();
            assert.match(downloads[0][0], /\.md\.annotations$/);
            assert.deepEqual(JSON.parse(downloads[0][1]).entries, []);
        }
    });
}

test('CRLF documents store LF anchors in 2.1 and original anchors in 2.0', async () => {
    const { context } = editor();
    await vm.runInContext(
        'setDocumentBody("one\\r\\ntwo\\r\\n"); state.payload = emptyPayload(); state.bodyDigest;', context);
    const add = 'addEntry({operation: "reword", start: 5, end: 8, value: "2"}); state.payload.entries.at(-1);';
    const digest = text => createHash('sha256').update(text).digest('hex');
    const entry = clone(vm.runInContext(add, context));
    assert.deepEqual(entry.selection, { text: 'two', prefix: 'one\n', suffix: '\n',
        revision: { sha256: digest('one\ntwo\n'), start: 4, end: 7, lineEndings: 'lf' } });
    assert.equal('text' in entry.section, false);
    const resolved = clone(vm.runInContext('resolveEntry(state.payload.entries[0])', context));
    assert.deepEqual([resolved.locationVerified, resolved.start, resolved.end], [true, 5, 8]);
    vm.runInContext('state.payload = {...emptyPayload(), schemaVersion:"2.0.0"};', context);
    assert.deepEqual(clone(vm.runInContext(add, context)).selection.revision,
        { sha256: digest('one\r\ntwo\r\n'), start: 5, end: 8 });
});

test('declining upgrades a compatible 2.0 review and a clean copy omits it', async () => {
    const { context, elements, downloads } = editor();
    await vm.runInContext('setDocumentBody("red"); state.payload = {...emptyPayload(), schemaVersion:"2.0.0"}; state.bodyDigest;', context);
    vm.runInContext(`addEntry({operation:"comment",start:0,end:3,comment:"Check"});
        appendEvent(state.payload.entries[0],"addressed",undefined,"completed");`, context);
    assert.equal(vm.runInContext('state.payload.schemaVersion', context), '2.0.0');
    assert.equal(vm.runInContext('"outcome" in state.payload.entries[0].events[1]', context), false);
    vm.runInContext('appendEvent(state.payload.entries[0],"submitted");', context);
    elements.get('btnSaveClean').onclick();
    assert.deepEqual(clone(downloads[0].slice(0, 2)), ['sample.clean.md', 'red']);
    assert.match(elements.get('status').textContent, /1 open/);
    vm.runInContext('appendEvent(state.payload.entries[0],"addressed",undefined,"declined");', context);
    assert.equal(vm.runInContext('state.payload.schemaVersion', context), '2.1.0');
    assert.equal(vm.runInContext('state.payload.entries[0].events.at(-1).outcome', context), 'declined');
});

test('replies preserve addressed status, require explicit reopen and keep reviewer identity', async () => {
    const { context, elements } = editor();
    elements.set('reviewer', { value: 'Rae' });
    await vm.runInContext('setDocumentBody("red"); state.payload = emptyPayload(); state.bodyDigest;', context);
    vm.runInContext(`
        addEntry({operation:"comment",start:0,end:3,comment:"Check"});
        appendEvent(state.payload.entries[0],"addressed");
        appendEvent(state.payload.entries[0],"replied","Thanks");
    `, context);
    assert.equal(vm.runInContext('isAddressed(state.payload.entries[0])',context),true);
    const entry = clone(vm.runInContext('state.payload.entries[0]',context));
    assert.equal(entry.author.name,'Rae');
    assert.equal(entry.events.at(-1).author.name,'Rae');
    vm.runInContext('appendEvent(state.payload.entries[0],"submitted")',context);
    assert.equal(vm.runInContext('isAddressed(state.payload.entries[0])',context),false);
});

test('sidecar import retains current review until a choice, supports cancellation and explicit merge', async () => {
    const { context, elements } = editor();
    const dialog = { showModal() { this.shown = true; } };
    elements.set('sidecarDialog',dialog);
    await vm.runInContext('closeForm = () => {}; setDocumentBody("red"); state.payload = emptyPayload(); state.bodyDigest;',context);
    vm.runInContext(`
        addEntry({operation:"comment",start:0,end:3,comment:"First"});
        const incoming = JSON.stringify(state.payload);
        state.payload = emptyPayload();
        addEntry({operation:"comment",start:0,end:3,comment:"Second"});
        loadSidecar(incoming);
    `,context);
    assert.ok(dialog.shown);
    dialog.onclose();
    assert.equal(vm.runInContext('state.payload.entries[0].comment',context),'Second');
    vm.runInContext('loadSidecar(incoming)',context);
    dialog.returnValue = 'merge';
    dialog.onclose();
    assert.deepEqual(clone(vm.runInContext('state.payload.entries.map(e=>e.comment)',context)),['Second','First']);
    vm.runInContext('loadSidecar(incoming)',context);
    dialog.returnValue = 'replace';
    dialog.onclose();
    assert.equal(vm.runInContext('state.payload.entries.length',context),1);
});
