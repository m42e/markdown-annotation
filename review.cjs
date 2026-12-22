#!/usr/bin/env node
'use strict';
// All output goes to stdout. Never modify inputs or silently discover another review.
const fs = require('node:fs');
const { splitDocument, buildDocument, parsePayload, merge, status } = require('./simple-editor/contract.js');
const { resolve, applyBatch } = require('./lib/resolver.cjs');
const read = path => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(path));
const json = value => process.stdout.write(JSON.stringify(value, null, 2) + '\n');

function main([command, path, other, ...rest]) {
    const usage = 'Usage: node review.cjs validate REVIEW | merge LEFT RIGHT | resolve MARKDOWN [SIDECAR] | batch MARKDOWN [SIDECAR]';
    if (!path || rest.length || !['validate','merge','resolve','batch'].includes(command)) throw new Error(usage);
    if (command === 'merge') {
        if (!other) throw new Error(usage);
        return json(merge(parsePayload(read(path)), parsePayload(read(other))));
    }
    const input = read(path);
    const { body, raw } = splitDocument(input);
    if (command === 'validate') {
        if (other) throw new Error(usage);
        const payload = parsePayload(raw ?? input);
        return json({ valid: true, schemaVersion: payload.schemaVersion, entries: payload.entries.length });
    }
    if (raw !== null && other) throw new Error('Embedded annotations take precedence. Omit the sidecar.');
    if (raw === null && !other) throw new Error('No embedded review. Supply an explicit sidecar.');
    if (other && other !== path + '.annotations') throw new Error('Expected ' + path + '.annotations');
    const payload = parsePayload(raw ?? read(other));
    const active = payload.entries.filter(e => !['deleted','addressed'].includes(status(e)));
    if (command === 'resolve') return json(active.map(e => ({ id: e.id, ...resolve(body,e) })));
    const edits = active.filter(e => e.operation !== 'comment');
    if (!edits.length) throw new Error('No active edits.');
    const revised = applyBatch(body, edits);
    if (splitDocument(revised).raw !== null) throw new Error('Edit would introduce a new embedded review.');
    process.stdout.write(raw === null ? revised : buildDocument(revised, payload));
}
try { main(process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }
