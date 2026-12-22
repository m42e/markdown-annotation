'use strict';
const { createHash } = require('node:crypto');
const resolver = require('../simple-editor/resolver.js');

function resolve(body, entry) {
    return resolver.resolve(body, entry, createHash('sha256').update(body).digest('hex'));
}

function applyBatch(body, entries) {
    const edits = entries.map(entry => {
        const result = resolve(body,entry);
        if (!result.canApplyUnattended || !['delete','add','reword'].includes(entry.operation) ||
            (entry.operation !== 'delete' && (typeof entry.value !== 'string' || !entry.value)))
            throw new Error('Edit is not eligible for unattended application: ' + entry.id);
        let { start, end } = result.candidates[0];
        if (entry.operation === 'add') start = end = entry.selection.placement === 'before' ? start : end;
        return { start, end, value: entry.operation === 'delete' ? '' : entry.value };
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
