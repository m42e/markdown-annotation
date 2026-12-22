// Shared by the offline editor, VS Code and the Node CLI.
const AnnotationContract = (() => {
    'use strict';
    const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
    const string = x => typeof x === 'string';
    const nonempty = x => string(x) && x.length > 0;
    const uuid = x => string(x) && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(x);
    const author = x => object(x) && nonempty(x.name);
    const versions = ['2.0.0', '2.1.0'];
    const status = entry => entry.events.findLast(e => e.type !== 'replied')?.type;

    // Keep fractional seconds as digits so ordering survives sub-millisecond precision.
    function instant(value) {
        const m = string(value) && /^(\d{4})-(\d\d)-(\d\d)T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d+))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i.exec(value);
        if (!m) return null;
        const day = value.slice(0, 10);
        const ms = Date.parse(day + 'T00:00:00Z');
        if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== day) return null;
        const seconds = Date.parse(value.slice(0, 19).toUpperCase() + m[8].toUpperCase()) / 1000;
        return String(seconds + 1e11).padStart(12, '0') + '.' + (m[7] || '').replace(/0+$/, '');
    }

    function validatePayload(p) {
        if (!object(p)) return ['expected a payload object'];
        const errors = [];
        const modern = p.schemaVersion === '2.1.0';
        if (!versions.includes(p.schemaVersion)) errors.push('unsupported schemaVersion');
        if ('$schema' in p && !string(p.$schema)) errors.push('invalid $schema');
        const first = instant(p.createdAt), last = instant(p.updatedAt);
        if (!first || !last || first > last) errors.push('invalid payload timestamps');
        if ('editor' in p) {
            const e = p.editor;
            if (!author(e) || ('version' in e && !nonempty(e.version)) ||
                ('url' in e && (!string(e.url) || !/^[a-z][a-z0-9+.-]*:[^\s]*$/i.test(e.url))))
                errors.push('invalid editor metadata');
        }
        if (!Array.isArray(p.entries)) return [...errors, 'entries must be an array'];
        const ids = new Set(), events = new Set();
        function unique(set, id) {
            if (!uuid(id) || set.has(id.toLowerCase())) return false;
            set.add(id.toLowerCase());
            return true;
        }
        p.entries.forEach((e, i) => {
            const fail = msg => errors.push('entry ' + i + ': ' + msg);
            if (!object(e)) return fail('expected object');
            if (!unique(ids, e.id)) fail('invalid or duplicate id');
            const op = e.operation, sel = e.selection, created = instant(e.createdAt);
            if (!created || created < first || created > last) fail('invalid creation time');
            if (modern && 'author' in e && !author(e.author)) fail('invalid author');
            if (!['comment','add','delete','reword'].includes(op) ||
                e.kind !== (op === 'comment' ? 'comment' : 'text-edit')) fail('invalid operation/kind');
            if ((op === 'comment' || 'comment' in e) && !nonempty(e.comment)) fail('invalid comment');
            if (['add','reword'].includes(op) ? !(modern ? nonempty : string)(e.value) : 'value' in e)
                fail('invalid value');
            if (!object(e.section) || !string(e.section.heading) ||
                ('text' in e.section && !string(e.section.text))) fail('invalid section');
            if (!object(sel) || !string(sel.text)) fail('invalid selection');
            else {
                if (['prefix','suffix'].some(k => k in sel && !string(sel[k]))) fail('invalid context');
                if (!sel.text && (op !== 'add' || !string(sel.prefix) || !string(sel.suffix) ||
                    (sel.prefix && sel.suffix))) fail('invalid empty selection');
                if ('placement' in sel && (op !== 'add' || !['before','after'].includes(sel.placement)))
                    fail('invalid placement');
                if ('revision' in sel) {
                    const r = sel.revision;
                    if (!object(r) || !string(r.sha256) || !/^[a-f0-9]{64}$/.test(r.sha256) ||
                        !Number.isSafeInteger(r.start) || !Number.isSafeInteger(r.end) ||
                        r.start < 0 || r.end - r.start !== [...sel.text].length) fail('invalid revision');
                }
            }
            if (!Array.isArray(e.events) || !e.events.length) return fail('missing events');
            let previous = created, state;
            e.events.forEach((event, j) => {
                if (!object(event)) return fail('invalid event ' + j);
                const time = instant(event.timestamp), type = event.type;
                const active = ['created','submitted','unmatched'].includes(state);
                const allowed = j === 0 ? type === 'created' : state !== 'deleted' && (
                    type === 'deleted' || (type === 'submitted' && ['created','addressed'].includes(state)) ||
                    (type === 'unmatched' && active && state !== 'unmatched') ||
                    (type === 'addressed' && active) ||
                    (modern && type === 'replied' && nonempty(event.response)));
                if (!allowed || !unique(events, event.eventId) || !time || time < previous || time > last ||
                    (!j && time !== created) || ('response' in event && !string(event.response)) ||
                    (modern && 'author' in event && !author(event.author))) fail('invalid event ' + j);
                if (type !== 'replied') state = type;
                previous = time;
            });
        });
        return errors;
    }

    function checked(p) {
        const errors = validatePayload(p);
        if (errors.length) throw new Error(errors.join('; '));
        return p;
    }

    function decimal(token) {
        const [mantissa, power = '0'] = token.toLowerCase().split('e');
        const [whole, fraction = ''] = mantissa.replace(/^-/, '').split('.');
        const digits = (whole + fraction).replace(/^0+/, '');
        if (!digits) return '0';
        const significant = digits.replace(/0+$/, '');
        const exponent = Number(power) + digits.length - significant.length - fraction.length;
        return (token.startsWith('-') ? '-' : '') + significant + 'e' + exponent;
    }

    function parsePayload(text) {
        const p = JSON.parse(text);
        // JSON.parse checks grammar. Scan complete string tokens to catch duplicate
        // names (including escaped spellings) before accepting the decoded object.
        const scopes = [];
        for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]|-?\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?/g)) {
            if (token === '{') scopes.push(new Set());
            else if (token === '}') scopes.pop();
            else if (token.startsWith('"')) {
                const key = token.endsWith(':');
                const value = JSON.parse(key ? token.slice(0, -1) : token);
                if (/[\uD800-\uDFFF]/u.test(value)) throw new Error('Unpaired Unicode surrogate');
                if (!key) continue;
                const keys = scopes.at(-1);
                if (keys.has(value)) throw new Error('duplicate JSON key: ' + value);
                keys.add(value);
            } else {
                // Refuse to rewrite extension numbers that JS would silently round.
                const value = Number(token);
                if (!Number.isFinite(value) || decimal(token) !== decimal(String(value)))
                    throw new Error('Number cannot round-trip without loss: ' + token);
            }
        }
        return checked(p);
    }

    function equal(a, b) {
        if (a === b) return true;
        if (!a || !b || typeof a !== 'object' || typeof b !== 'object' ||
            Array.isArray(a) !== Array.isArray(b)) return false;
        return Object.keys(a).length === Object.keys(b).length &&
            Object.keys(a).every(k => Object.hasOwn(b, k) && equal(a[k], b[k]));
    }

    function merge(left, right, now = new Date().toISOString()) {
        checked(left); checked(right);
        const { entries, createdAt, updatedAt, editor, $schema, ...metadata } = left;
        const { entries: incoming, createdAt: start, updatedAt: end, editor: otherEditor,
            $schema: otherSchema, ...other } = right;
        if (!equal(metadata, other)) throw new Error('Conflicting versions or payload extensions');
        const result = entries.slice();
        const index = new Map(entries.map((e, i) => [e.id.toLowerCase(), i]));
        for (const entry of incoming) {
            const i = index.get(entry.id.toLowerCase());
            if (i === undefined) { result.push(entry); continue; }
            const { events: a, ...original } = entries[i];
            const { events: b, ...candidate } = entry;
            if (!equal(original, candidate) || a.slice(0, b.length).some((ev, j) => !equal(ev, b[j])))
                throw new Error('Conflicting request or event history: ' + entry.id);
            if (a.length < b.length) result[i] = entry;
        }
        if (instant(now) < instant(updatedAt) || instant(now) < instant(end))
            throw new Error('Review timestamp is ahead of local clock');
        return checked({ ...left, entries: result, createdAt: instant(start) < instant(createdAt) ? start : createdAt,
            updatedAt: now, editor: { name: 'Markdown Annotator merge' } });
    }
    // Recognize the final storage block without parsing its JSON first.
    function splitDocument(text) {
        const lines = text.match(/[^\n]*\n|[^\n]+$/g) || [];
        let offset = 0, fence = null, candidate = null, found = null;
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i], content = line.replace(/\r?\n$/, '');
            if (candidate) {
                if (/^[ \t]*```[ \t]*$/.test(content)) {
                    if (/^\p{White_Space}*$/u.test(text.slice(offset + line.length))) found = {
                        body: text.slice(0, candidate.start), raw: text.slice(candidate.payloadStart, offset)
                    };
                    candidate = null;
                }
            } else if (fence) {
                if (new RegExp('^ {0,3}' + fence.mark + '{' + fence.length + ',}[ \t]*$').test(content)) fence = null;
            } else {
                const preceding = text.slice(0, offset);
                const separator = /^[ \t]*---[ \t]*$/.test(content)
                    && /(?:\r?\n){2}$/.test(preceding);
                if (separator) {
                    let j = i + 1, opening = offset + line.length;
                    while (j < lines.length && /^[ \t]*$/.test(lines[j].replace(/\r?\n$/, ''))) {
                        opening += lines[j++].length;
                    }
                    if (j < lines.length && lines[j].replace(/\r?\n$/, '') === '```json:annotation'
                        && /\r?\n$/.test(lines[j])) {
                        candidate = {start: offset - preceding.match(/(?:\r?\n){2}$/)[0].length,
                            payloadStart: opening + lines[j].length};
                        i = j;
                        offset = candidate.payloadStart;
                        continue;
                    }
                }
                const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(content);
                if (match && (match[1][0] !== '`' || !match[2].includes('`')))
                    fence = {mark: match[1][0], length: match[1].length};
            }
            offset += line.length;
        }
        return found || {body: text, raw: null};
    }

    function buildDocument(body, payload) {
        // CRLF framing keeps a final bare CR in the body instead of absorbing it.
        const newline = body.includes('\r\n') || body.endsWith('\r') ? '\r\n' : '\n';
        const json = JSON.stringify(payload, null, 2).replace(/\n/g, newline);
        const markdown = body + newline + newline + '---' + newline + '```json:annotation' + newline
            + json + newline + '```' + newline;
        const roundTrip = splitDocument(markdown);
        if (roundTrip.body !== body || roundTrip.raw !== json + newline)
            throw new Error('Annotations cannot be embedded in this Markdown. Save a .annotations sidecar with the original file.');
        return markdown;
    }

    return { splitDocument, buildDocument, validatePayload, parsePayload, merge, equal, status, instant };
})();
if (typeof module !== 'undefined') module.exports = AnnotationContract;
