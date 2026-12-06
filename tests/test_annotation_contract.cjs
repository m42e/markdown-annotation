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

function editor() {
    const elements = new Map();
    const downloads = [];
    const context = vm.createContext({
        crypto: webcrypto, TextEncoder,
        setTimeout() {},
        window: { addEventListener() {} },
        document: {
            addEventListener() {},
            getElementById(id) {
                if (!elements.has(id)) elements.set(id, { addEventListener() {}, style: {} });
                return elements.get(id);
            }
        },
        downloads
    });
    vm.runInContext(script.replace(/\bbootstrap\(false\);\s*$/, ''), context);
    vm.runInContext(
        'persist = render = resolveAll = paintHighlights = renderList = () => {};' +
        'download = (...args) => downloads.push(args);', context);
    return { context, elements, downloads };
}

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

for (const fixture of resolutionCases.filter(fixture => fixture.editor)) {
    test(fixture.name, async () => {
        const { context } = editor();
        context.fixture = fixture;
        await vm.runInContext('setDocumentBody(fixture.body); state.bodyDigest;', context);
        const result = vm.runInContext(
            'state.headings = renderMarkdown(state.body).headings; resolveEntry(fixture.entry);', context);
        const { state, relocated, canApplyUnattended } = result;
        const toCodePoints = offset => [...fixture.body.slice(0, offset)].length;
        const candidates = result.candidates.map(candidate => ({
            purpose: candidate.purpose ?? result.purpose,
            start: toCodePoints(candidate.start),
            end: toCodePoints(candidate.end)
        }));
        assert.deepEqual(clone({ state, relocated, canApplyUnattended, candidates }), fixture.expected);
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
        revision: { sha256: createHash('sha256').update('🙂 red').digest('hex'), start: 2, end: 5 }
    });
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
            assert.equal(payload.schemaVersion, '2.0.0');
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
