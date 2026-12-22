const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const test = require('node:test');
const fixtures = require('./fixtures/resolution.json');
const { resolve, applyBatch } = require('../lib/resolver.cjs');

for (const f of fixtures) test('resolver: ' + f.name, () => {
    assert.deepEqual(resolve(f.body, f.entry), f.expected);
});

function edit(body, text, value, placement) {
    const start = [...body.slice(0, body.indexOf(text))].length;
    const end = start + [...text].length;
    const selection = {
        text, prefix: [...body].slice(0,start).join(''), suffix: [...body].slice(end).join(''),
        revision: { sha256: createHash('sha256').update(body).digest('hex'), start, end }
    };
    if (placement) selection.placement = placement;
    return { operation: placement ? 'add' : 'reword', value, selection, events:[{type:'created'}] };
}

test('batch uses one immutable snapshot with Unicode code point offsets', () => {
    const body = '🙂 red and blue';
    const edits = [edit(body,'blue','gold'), edit(body,'red','green')];
    assert.equal(applyBatch(body,edits),'🙂 green and gold');
    assert.equal(applyBatch('ab',[edit('ab','a','A'),edit('ab','b','B')]),'AB');
    assert.equal(applyBatch('ab',[edit('ab','a','X','before'),edit('ab','b','Y','after')]),'XabY');
    assert.equal(applyBatch('',[edit('','','Start','after')]),'Start');
});

test('reject overlap, duplicate insertion points and insertions touching a replacement', () => {
    const left = edit('ab','a','x','after'), right = edit('ab','b','z','before');
    assert.throws(() => applyBatch('ab',[left,right]),/overlap/);
    assert.throws(() => applyBatch('ab',[edit('ab','a','new'),right]),/overlap/);
    assert.throws(() => applyBatch('ab',[edit('ab','ab','new'),edit('ab','b','y')]),/overlap/);
});

test('reject stale, relocated, inactive and incomplete edits while respecting replies', () => {
    const item = edit('old','old','new');
    item.events.push({type:'replied',response:'Yes'});
    assert.equal(applyBatch('old',[item]),'new');
    assert.throws(() => applyBatch('changed',[item]),/eligible/);
    assert.throws(() => applyBatch('old',[{...item, section:{heading:'missing'}}]),/eligible/);
    for (const type of ['deleted','addressed']) {
        assert.throws(() => applyBatch('old',[{...item,events:[{type:'created'},{type}]}]),/eligible/);
    }
    const invalid = edit('a old','old','new');
    invalid.selection.prefix = '';
    assert.throws(() => applyBatch('a old',[invalid]),/eligible/);
});

test('LF revisions survive line ending changes and keep the style of the document', () => {
    const lf = '# A\n\n🙂 red\nend\n', crlf = lf.replace(/\n/g,'\r\n');
    const item = edit(lf,'red','one\ntwo');
    item.selection.revision.lineEndings = 'lf';
    assert.equal(resolve(lf,item).locationVerified,true);
    const result = resolve(crlf,item);
    assert.equal(result.locationVerified,true);
    const [{start,end}] = result.candidates;
    assert.equal([...crlf].slice(start,end).join(''),'red');
    assert.equal(applyBatch(crlf,[item]),crlf.replace('red','one\r\ntwo'));
    assert.equal(applyBatch(lf,[item]),lf.replace('red','one\ntwo'));
    assert.equal(resolve(crlf.replace('red','one\r\ntwo'),item).state,'applied');
    const span = edit(lf,'red\nend','x');
    span.selection.revision.lineEndings = 'lf';
    assert.equal(applyBatch(crlf,[span]),'# A\r\n\r\n🙂 x\r\n');
    delete item.selection.revision.lineEndings;
    assert.equal(resolve(crlf,item).locationVerified,false);
});

test('long similarity searches are skipped with a diagnostic', () => {
    const selection = {text:'a'.repeat(513),prefix:'',suffix:''};
    const result = resolve('b'.repeat(600),{operation:'comment',selection});
    assert.equal(result.state,'unmatched');
    assert.equal(result.similaritySkipped,true);
});

test('Setext heading, fenced example, normalized split and fuzzy similarity', () => {
    const body = 'Title\n=====\nold\n~~~\n# Ignored\n~~~';
    const item = edit(body,'old','new');
    item.section = {heading:'Title'};
    assert.equal(resolve(body,item).locationVerified,true);
    item.section.heading = 'Ignored';
    assert.equal(resolve(body,item).relocated,true);
    const deletion = {operation:'delete',selection:{text:'red',prefix:'A ',suffix:' car'}};
    assert.equal(resolve('A  car',deletion).state,'applied');
    assert.equal(resolve('A car',deletion).state,'ambiguous');
    assert.equal(resolve('abcde',{operation:'comment',selection:{text:'abxde'}}).state,'fuzzy');
});
