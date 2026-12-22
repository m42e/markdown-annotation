const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const { randomUUID, createHash } = require('node:crypto');
const { parsePayload, validatePayload, merge, splitDocument, lint, clockAhead, status, outcome } = require('../simple-editor/contract.js');
const stamp = '2026-01-01T00:00:00Z';
const event = type => ({type, eventId:randomUUID(), timestamp:stamp});
function sample() {
    return {schemaVersion:'2.1.0', createdAt:stamp, updatedAt:stamp, entries:[
        {id:randomUUID(), kind:'text-edit', operation:'delete', section:{heading:''},
            selection:{text:'x',prefix:'',suffix:''}, createdAt:stamp, events:[event('created')]}]};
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

test('merge combines replies in either order and stops on conflicting status', () => {
    const a = sample(), b = structuredClone(a);
    const at = (type, second, extra) => ({...event(type), timestamp:`2026-01-01T00:00:0${second}Z`, ...extra});
    a.updatedAt = b.updatedAt = '2026-01-01T00:00:09Z';
    a.entries[0].events.push(at('replied',1,{response:'A1'}), at('addressed',3,{outcome:'declined'}), at('replied',5,{response:'A2'}));
    b.entries[0].events.push(at('replied',2,{response:'B1'}), at('replied',4,{response:'B2'}));
    const merged = merge(a,b);
    assert.deepEqual(merged.entries[0].events.map(e => e.response ?? e.type),['created','A1','B1','addressed','B2','A2']);
    assert.deepEqual(merge(b,a).entries,merged.entries);
    assert.deepEqual(merge(merged,b).entries,merged.entries);
    assert.equal(status(merged.entries[0]),'addressed');
    assert.equal(outcome(merged.entries[0]),'declined');
    b.entries[0].events.push(at('addressed',6));
    assert.throws(() => merge(a,b),/Conflicting/);
    b.entries[0].events.pop();
    a.entries[0].events = [a.entries[0].events[0], at('deleted',1)];
    assert.throws(() => merge(a,b),/Conflicting/);
});

test('merge needs evidence or confirmation of association and tolerates a fast clock', () => {
    const a = sample(), b = sample();
    assert.throws(() => merge(a,b),/same document/);
    assert.equal(merge(a,b,{sameDocument:true}).entries.length,2);
    const revision = {sha256:'a'.repeat(64),start:0,end:1};
    a.entries[0].selection.revision = {...revision, lineEndings:'lf'};
    b.entries[0].selection.revision = revision;
    assert.throws(() => merge(a,b),/same document/);
    b.entries[0].selection.revision = {...revision, lineEndings:'lf'};
    b.updatedAt = '2026-01-01T01:00:00Z';
    const now = '2026-01-01T00:30:00Z';
    assert.equal(merge(a,b,{now}).updatedAt,b.updatedAt);
    assert.equal(clockAhead(b,now),true);
    assert.equal(clockAhead(b,'2026-01-01T00:56:00Z'),false);
});

test('2.1 context, outcomes, links and schema names are checked without changing 2.0', () => {
    for (const change of [
        (p,e) => { delete e.selection.prefix; },
        (p,e) => { e.selection.revision = {sha256:'a'.repeat(64),start:0,end:1,lineEndings:'crlf'}; },
        (p,e) => { e.selection.suffix = '\r\n'; e.selection.revision = {sha256:'a'.repeat(64),start:0,end:1,lineEndings:'lf'}; },
        (p,e) => { e.events.push({...event('addressed'),outcome:'maybe'}); },
        (p,e) => { e.events[0].outcome = 'completed'; },
        (p,e) => { e.supersedes = e.id; },
        (p,e) => { e.supersedes = randomUUID(); },
        p => { p.$schema = 'urn:markdown-annotation:document-comments:2.0.0'; }
    ]) {
        const p = sample();
        change(p,p.entries[0]);
        assert.ok(validatePayload(p).length,String(change));
        if (String(change).includes('$schema')) continue;
        p.schemaVersion = '2.0.0';
        assert.deepEqual(validatePayload(p),[],String(change));
    }
    const p = sample();
    p.entries.push(sample().entries[0]);
    p.entries[1].supersedes = p.entries[0].id;
    p.entries[0].events.push({...event('addressed'),outcome:'declined'});
    assert.deepEqual(validatePayload(p),[]);
    assert.deepEqual(lint(p),[]);
    p.entries[0].selection.prefx = p.entries[0]['org.example.note'] = 'x';
    assert.deepEqual(lint(p),['entry 0 selection: unknown property "prefx"']);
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
    assert.equal(JSON.parse(run('resolve'))[0].locationVerified,true);
    const output = splitDocument(run('batch'));
    assert.equal(output.body,'');
    assert.deepEqual(JSON.parse(output.raw),p);
    assert.equal(run('finalize'),'x');
    assert.equal(fs.readFileSync(file,'utf8'),original);
});

test('shared payload corpus', () => {
    const { base, cases, raw } = require('./fixtures/payloads.json');
    for (const { name, edits, ...expected } of cases) for (const version of ['2.1.0','2.0.0']) {
        const p = structuredClone(base);
        p.schemaVersion = version;
        for (const { path, value, remove } of edits) {
            const target = path.slice(0,-1).reduce((node,key) => node[key],p);
            if (remove) delete target[path.at(-1)]; else target[path.at(-1)] = value;
        }
        assert.equal(validatePayload(p).length === 0,version === '2.1.0' ? expected.valid : expected.valid20,version + ' ' + name);
    }
    for (const { text, valid } of raw) {
        let ok = true;
        try { parsePayload(text); } catch { ok = false; }
        assert.equal(ok,valid,text);
    }
});

test('shared section corpus', () => {
    const { headingFor } = require('../simple-editor/resolver.js');
    for (const { body, select, heading } of require('./fixtures/sections.json')) {
        const start = [...body.slice(0,body.lastIndexOf(select))].length;
        assert.equal(headingFor(body,start,start + [...select].length),heading,body);
    }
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
