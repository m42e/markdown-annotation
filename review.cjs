#!/usr/bin/env node
'use strict';
// All output goes to stdout. Never modify inputs or silently discover another review.
const fs = require('node:fs');
const { splitDocument, buildDocument, finalizeDocument, parsePayload, lint, clockAhead, merge, equal, status } = require('./simple-editor/contract.js');
const { resolve, applyBatch } = require('./lib/resolver.cjs');
const read = path => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(path));
const json = value => process.stdout.write(JSON.stringify(value, null, 2) + '\n');

const warn = message => console.error('Warning: ' + message);
const active = payload => payload.entries.filter(e => !['deleted','addressed'].includes(status(e)));
const skew = payload => { if (clockAhead(payload)) warn('Review timestamps are ahead of this clock.'); };

// A valid embedded review wins. Report a second copy without using it.
function checkSidecar(markdown, embedded) {
    const path = markdown + '.annotations';
    let text;
    try {
        if (!fs.lstatSync(path).isFile()) throw new Error('not a regular file');
        text = fs.readFileSync(path);
    } catch (error) {
        if (error.code !== 'ENOENT') warn('sidecar-unavailable: ' + path);
        return;
    }
    try {
        const sidecar = parsePayload(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(text));
        if (!equal(embedded, sidecar)) warn('duplicate-payload: ' + path + ' differs from the embedded review.');
    } catch { warn('sidecar-invalid: ' + path); }
}

function main(args) {
    const sameDocument = args.includes('--same-document');
    const [command, path, other, ...rest] = args.filter(arg => arg !== '--same-document');
    const usage = 'Usage: node review.cjs validate REVIEW | merge [--same-document] LEFT RIGHT | resolve MARKDOWN [SIDECAR]'
        + ' | batch MARKDOWN [SIDECAR] | finalize MARKDOWN [SIDECAR]';
    if (!path || rest.length || !['validate','merge','resolve','batch','finalize'].includes(command)
        || (sameDocument && command !== 'merge')) throw new Error(usage);
    if (command === 'merge') {
        if (!other) throw new Error(usage);
        const inputs = [parsePayload(read(path)), parsePayload(read(other))];
        inputs.forEach(skew);
        return json(merge(...inputs, { sameDocument }));
    }
    const input = read(path);
    const { body, raw } = splitDocument(input);
    if (command === 'validate') {
        if (other) throw new Error(usage);
        const payload = parsePayload(raw ?? input);
        if (raw !== null) checkSidecar(path, payload);
        skew(payload);
        return json({ valid: true, schemaVersion: payload.schemaVersion, entries: payload.entries.length, warnings: lint(payload) });
    }
    if (raw !== null && other) throw new Error('Embedded annotations take precedence. Omit the sidecar.');
    if (raw === null && !other) throw new Error('No embedded review. Supply an explicit sidecar.');
    if (other && other !== path + '.annotations') throw new Error('Expected ' + path + '.annotations');
    const payload = parsePayload(raw ?? read(other));
    if (raw !== null) checkSidecar(path, payload);
    skew(payload);
    const open = active(payload);
    if (command === 'finalize') {
        const clean = finalizeDocument(input);
        if (open.length) warn(open.length + ' open request(s) are not included in this copy.');
        return process.stdout.write(clean);
    }
    if (command === 'resolve') return json(open.map(e => ({ id: e.id, ...resolve(body,e) })));
    const edits = open.filter(e => e.operation !== 'comment');
    if (!edits.length) throw new Error('No active edits.');
    const revised = applyBatch(body, edits);
    if (splitDocument(revised).raw !== null) throw new Error('Edit would introduce a new embedded review.');
    process.stdout.write(raw === null ? revised : buildDocument(revised, payload));
}
try { main(process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }
