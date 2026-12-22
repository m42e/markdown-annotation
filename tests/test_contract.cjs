const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const { randomUUID, createHash } = require('node:crypto');
const { parsePayload, validatePayload, merge, splitDocument } = require('../simple-editor/contract.js');
const stamp = '2026-01-01T00:00:00Z';
const event = type => ({type, eventId:randomUUID(), timestamp:stamp});
function sample() {
    return {schemaVersion:'2.1.0', createdAt:stamp, updatedAt:stamp, entries:[
        {id:randomUUID(), kind:'text-edit', operation:'delete', section:{heading:''},
            selection:{text:'x'}, createdAt:stamp, events:[event('created')]}]};
}

test('invalid histories and timestamps are rejected without throwing in validation', () => {
    for (const history of [['deleted','addressed'],['addressed','unmatched'],['submitted','submitted'],
        ['addressed','addressed'],['unmatched','unmatched'],['unmatched','submitted'],['replied']]) {
        const p = sample();
        p.entries[0].events.push(...history.map(event));
        assert.ok(validatePayload(p).length,history.join(','));
    }
    for (const change of [
        (p,e) => e.events.push(null),
        (p,e) => e.events[0].response = false,
        (p,e) => e.selection.prefix = 3,
        (p,e) => e.section.text = [],
        (p,e) => e.events[0].timestamp = '2026-01-01T00:00:00.0001Z',
        p => p.updatedAt = '2025-12-31T23:59:59Z',
        p => p.updatedAt = '2026-02-29T00:00:00Z',
        (p,e) => e.selection.revision = {sha256:'a'.repeat(64),start:1,end:3}
    ]) {
        const p = sample();
        change(p,p.entries[0]);
        assert.ok(validatePayload(p).length);
    }
    assert.throws(() => parsePayload('{"entries":[{"id":1,"\\u0069d":2}]}'),/duplicate/);
    const p = sample();
    p.entries[0].events[0].timestamp = '2025-12-31T23:00:00-01:00';
    assert.deepEqual(parsePayload(JSON.stringify(p)),p);
});

test('merge accepts shared prefixes, preserves extensions and rejects divergent edits and ID collisions', () => {
    const a = sample(), b = structuredClone(a);
    b.entries[0].events.push(event('addressed'));
    b.entries.push(sample().entries[0]);
    b.entries[1]['org.example.note'] = 'kept';
    const merged = merge(a,b);
    assert.deepEqual(merged.entries,b.entries);
    assert.deepEqual(merge(b,a).entries,b.entries);
    assert.equal(a.entries[0].events.length,1);
    a.entries[0].events.push(event('deleted'));
    assert.throws(() => merge(a,b),/Conflicting/);
    a.entries[0].events.pop();
    a.entries[0].selection.text = 'y';
    assert.throws(() => merge(a,b),/Conflicting/);
    b.entries[1].events[0].eventId = b.entries[0].events[0].eventId;
    assert.ok(validatePayload(b).length);
});

test('CLI validates and previews verified edits without changing embedded input', t => {
    const { execFileSync } = require('node:child_process');
    const { buildDocument } = require('../simple-editor/contract.js');
    const root = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'review-'));
    t.after(() => fs.rmSync(root,{recursive:true,force:true}));
    const file = root + '/sample.md', p = sample();
    p.entries[0].selection = {text:'x',prefix:'',suffix:'',revision:{
        sha256:createHash('sha256').update('x').digest('hex'),start:0,end:1}};
    const original = buildDocument('x',p);
    fs.writeFileSync(file,original);
    const run = cmd => execFileSync(process.execPath,[require.resolve('../review.cjs'),cmd,file],{encoding:'utf8'});
    assert.equal(JSON.parse(run('validate')).valid,true);
    assert.equal(JSON.parse(run('resolve'))[0].canApplyUnattended,true);
    const output = splitDocument(run('batch'));
    assert.equal(output.body,'');
    assert.deepEqual(JSON.parse(output.raw),p);
    assert.equal(fs.readFileSync(file,'utf8'),original);
});

test('shared event history corpus', () => {
    for (const {types,valid} of require('./fixtures/history.json')) {
        const p = sample();
        p.entries[0].events = types.map(type => ({...event(type), response:'Message'}));
        assert.equal(validatePayload(p).length === 0,valid,types.join(','));
    }
});

test('reject lossy JSON extension values and accept equivalent decimal spellings', () => {
    const input = JSON.stringify(sample());
    const extended = value => input.slice(0,-1) + ',"custom":' + value + '}';
    assert.throws(() => parsePayload(extended('9007199254740993')), /loss/);
    assert.throws(() => parsePayload(extended('"\\ud800"')), /surrogate/);
    assert.equal(parsePayload(extended('10.00e-1')).custom,1);
});
