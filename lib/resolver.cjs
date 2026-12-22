'use strict';
const { createHash } = require('node:crypto');
const resolver = require('../simple-editor/resolver.js');
const { toLf } = require('../simple-editor/contract.js');

function resolve(body, entry) {
    return resolver.resolve(body, entry, createHash('sha256').update(resolver.comparable(body, entry)).digest('hex'));
}

// LF entries follow the document's line endings. Older entries stay verbatim.
function insertion(body, entry) {
    if (entry.operation === 'delete') return '';
    if (entry.selection.revision.lineEndings !== 'lf') return entry.value;
    const crlf = body.includes('\r\n') && !/(^|[^\r])\n/.test(body);
    return crlf ? toLf(entry.value).replace(/\n/g, '\r\n') : toLf(entry.value);
}

// The caller decides whether these edits are authorized. This checks only their locations.
function applyBatch(body, entries) {
    const edits = entries.map(entry => {
        const result = resolve(body,entry);
        if (!result.locationVerified || !['delete','add','reword'].includes(entry.operation) ||
            (entry.operation !== 'delete' && (typeof entry.value !== 'string' || !entry.value)))
            throw new Error('Edit is not eligible for a verified batch: ' + entry.id);
        let { start, end } = result.candidates[0];
        if (entry.operation === 'add') start = end = entry.selection.placement === 'before' ? start : end;
        return { start, end, value: insertion(body, entry) };
    }).sort((a,b) => a.start-b.start || a.end-b.end);
    const source = [...body], chunks = [];
    let previous;
    for (const edit of edits) {
        if (previous && (edit.start < previous.end || (edit.start === previous.end &&
            (previous.start === previous.end || edit.start === edit.end)))) throw new Error('overlapping edits');
        chunks.push(source.slice(previous?.end ?? 0,edit.start).join(''),edit.value);
        previous = edit;
    }
    return chunks.join('') + source.slice(previous?.end ?? 0).join('');
}
module.exports = { resolve, applyBatch };
