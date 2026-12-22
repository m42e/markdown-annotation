// Callers pass the digest of comparable(body, entry), the text its revision describes.
const AnnotationResolver = (() => {
    'use strict';
    const { status, toLf } = typeof module === 'undefined' ? AnnotationContract : require('./contract.js');
    const length = text => [...text].length;
    const MAX_SIMILARITY_QUERY = 512;
    const usesLf = entry => entry.selection.revision?.lineEndings === 'lf';
    const comparable = (body, entry) => usesLf(entry) ? toLf(body) : body;
    const normalize = text => text.replace(/\r\n/g, '\n').normalize().replace(/\p{White_Space}+/gu, ' ');

    // Section 6.2.1 grammar. Offsets count code points and an open end reaches the end of the body.
    function headings(body) {
        let fence, offset = body.startsWith('\uFEFF') ? 1 : 0, skip = false;
        const lines = body.slice(offset).split('\n'), found = [], stack = [];
        for (const [i, raw] of lines.entries()) {
            const start = offset, line = i + 1 < lines.length ? raw.replace(/\r$/, '') : raw;
            offset += length(raw) + 1;
            if (skip) { skip = false; continue; }
            if (fence) {
                if (fence.test(line)) fence = null;
                continue;
            }
            const opener = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
            if (opener && (opener[1][0] === '~' || !opener[2].includes('`'))) {
                fence = new RegExp('^ {0,3}' + opener[1][0] + '{' + opener[1].length + ',}[ \\t]*$');
                continue;
            }
            const atx = /^ {0,3}(#{1,6})(?=[ \t]|$)(.*)$/.exec(line);
            const underline = /^ {0,3}(=+|-+)[ \t]*\r?$/.exec(lines[i + 1] || '');
            let level, name;
            if (atx) {
                level = atx[1].length;
                name = atx[2].replace(/[ \t]+#+[ \t]*$/, '');
            } else if (underline && /^(?!    ).*[^ \t]/.test(line)) {
                level = underline[1][0] === '=' ? 1 : 2;
                name = line;
                skip = true;
            } else continue;
            name = name.replace(/^[ \t]+|[ \t]+$/g, '');
            if (name) found.push({ start, level, name });
        }
        for (const h of found) {
            while (stack.length && stack.at(-1).level >= h.level) stack.pop().end = h.start;
            stack.push(h);
        }
        return found;
    }

    const contains = (region, start, end) => region.start <= start && (region.end ?? Infinity) >= end;

    function sections(body, label) {
        return label ? headings(body).filter(h => normalize(h.name) === normalize(label)) : [];
    }

    // Later regions are nested in or follow earlier ones, so the last match is the innermost.
    function headingFor(body, start, end) {
        return headings(body).findLast(h => contains(h, start, end))?.name ?? '';
    }

    // Decompose each scalar and track its origin. Canonical reordering preserves
    // the order of identical scalars. Consume their queues in NFC output order.
    function mapped(text) {
        const origins = new Map(), chars = [], spans = [];
        let index = 0;
        for (const ch of text) {
            for (const part of ch.normalize('NFD')) {
                if (!origins.has(part)) origins.set(part, { indices: [], next: 0 });
                origins.get(part).indices.push(index);
            }
            index++;
        }
        for (const ch of text.normalize()) {
            const indices = [...ch.normalize('NFD')].map(part => {
                const q = origins.get(part);
                return q.indices[q.next++];
            });
            const start = Math.min(...indices), end = Math.max(...indices) + 1;
            const c = /\p{White_Space}/u.test(ch) ? ' ' : ch;
            if (c === ' ' && chars.at(-1) === ' ') spans.at(-1).end = end;
            else { chars.push(c); spans.push({ start, end }); }
        }
        const left = [0], right = [];
        for (const span of spans) left.push(Math.max(left.at(-1), span.end));
        right[spans.length] = index;
        for (let i = spans.length - 1; i >= 0; i--) right[i] = Math.min(right[i + 1], spans[i].start);
        function range(a, b) {
            return { start: right[a], end: left[b], uncertain: left[a] !== right[a] || left[b] !== right[b] };
        }
        function split(n) {
            const i = left.findIndex(end => end >= n);
            return { index: left[i] > n ? i - 1 : i, uncertain: left[i] !== n || right[i] !== n };
        }
        return { chars, range, split };
    }

    // Find where any close match could end, then mark the starts that could reach it.
    // This takes one pass over the text and never discards a qualifying span.
    function promising(chars, query, shortest, longest) {
        const n = chars.length, m = query.length, starts = new Uint8Array(n + 1);
        const row = Uint32Array.from({ length: m + 1 }, (_, k) => k);
        let marked = 0;
        for (let end = 1; end <= n; end++) {
            let diagonal = 0;
            for (let k = 1; k <= m; k++) {
                const above = row[k];
                row[k] = Math.min(above + 1, row[k - 1] + 1, diagonal + (query[k - 1] !== chars[end - 1]));
                diagonal = above;
            }
            if (4 * row[m] > m) continue;
            for (let i = Math.max(marked, end - longest, 0); i <= end - shortest; i++) starts[i] = 1;
            marked = Math.max(marked, end - shortest + 1);
        }
        return starts;
    }

    // Search LF text for entries marked that way, then report offsets in the original body.
    function resolve(body, entry, digest) {
        if (!usesLf(entry)) return locate(body, entry, digest);
        const converted = typeof entry.value === 'string' ? { ...entry, value: toLf(entry.value) } : entry;
        const result = locate(toLf(body), converted, digest);
        if (!body.includes('\r\n')) return result;
        const offsets = [], source = [...body];
        for (let i = 0; i < source.length; i++) {
            offsets.push(i);
            if (source[i] === '\r' && source[i + 1] === '\n') i++;
        }
        offsets.push(source.length);
        return { ...result, candidates: result.candidates.map(c =>
            ({ ...c, start: offsets[c.start], end: offsets[c.end] })) };
    }

    function locate(body, entry, digest) {
        const { text, prefix, suffix, revision, placement } = entry.selection;
        const label = entry.section?.heading || '', regions = sections(body, label);
        const missing = !!label && !regions.length;
        const local = c => !regions.length || regions.some(r => contains(r, c.start, c.end));
        const source = [...body], n = source.length;
        const complete = prefix !== undefined && suffix !== undefined;
        const active = !entry.events || ['created','submitted','unmatched'].includes(status(entry));
        const finish = (state, matches = [], verified = false, extra = {}) => {
            const unique = new Map();
            for (const m of matches) unique.set([m.start,m.end,m.purpose].join(), m);
            const candidates = [...unique.values()];
            const relocated = missing || candidates.some(c => !local(c));
            if (candidates.length > 1 || candidates.some(c => c.uncertain)) state = 'ambiguous';
            if (candidates.length > 1) {
                const before = [...normalize(prefix || '')].reverse(), after = [...normalize(suffix || '')];
                const common = (a,b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
                for (const c of candidates) c.score =
                    (before.length ? common(before, [...normalize(source.slice(0,c.start).join(''))].reverse()) : 0)
                    + (after.length ? common(after, [...normalize(source.slice(c.end).join(''))]) : 0);
                candidates.sort((a,b) => local(b) - local(a) || b.score - a.score || a.start - b.start);
            }
            return { state, relocated, locationVerified: verified && !relocated, ...extra,
                candidates: candidates.map(({ start, end, purpose }) => ({ start, end, purpose })) };
        };
        if (!active) return finish('unmatched');
        if (complete && revision && digest && revision.sha256 === digest) {
            const { start, end } = revision;
            const a = start - length(prefix), b = end + length(suffix);
            if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && end - start === length(text) &&
                a >= 0 && b <= n && (prefix || a === 0) && (suffix || b === n) &&
                source.slice(a,b).join('') === prefix + text + suffix)
                return finish('exact', [{ start, end, purpose: 'source' }], true);
        }
        let normalized;
        function search(before, target, after, purpose, fold, partial = false) {
            const pattern = before + target + after;
            const haystack = fold ? (normalized ??= mapped(body)).chars : source;
            const needle = fold ? mapped(pattern) : { chars: [...pattern] };
            const a = length(before), b = a + length(target);
            const from = fold ? needle.split(a) : { index: a };
            const to = fold ? needle.split(b) : { index: b };
            const found = [];
            for (let i = 0; i + needle.chars.length <= haystack.length; i++) {
                if (!partial && ((prefix === '' && i) || (suffix === '' && i + needle.chars.length !== haystack.length))) continue;
                if (!needle.chars.every((ch,j) => ch === haystack[i+j])) continue;
                const span = fold ? normalized.range(i + from.index, i + to.index + (to.uncertain && to.index < needle.chars.length ? 1 : 0))
                    : { start: i+a, end: i+b };
                found.push({ ...span, purpose, uncertain: span.uncertain || from.uncertain || to.uncertain });
            }
            return found;
        }
        const original = fold => complete ? search(prefix, text, suffix, 'source', fold) : [];
        const literal = original(false);
        if (entry.operation !== 'comment' && (prefix !== undefined || suffix !== undefined)) {
            const add = entry.operation === 'add', first = placement === 'before';
            const before = (prefix ?? '') + (add && !first ? text : '');
            const after = (add && first ? text : '') + (suffix ?? '');
            const value = entry.operation === 'delete' ? '' : entry.value;
            for (const fold of [false,true]) {
                const matches = search(before,value,after,'completion',fold);
                if (matches.length) return finish(!complete ? 'ambiguous' : fold ? 'fuzzy' : 'applied', [...matches,...literal]);
            }
            if (complete && (prefix === '' || suffix === '') && (prefix || suffix)) {
                const evidence = search(before,value,after,'completion',true,true);
                if (evidence.length) return finish('ambiguous', evidence);
            }
        }
        // An earlier edit may have damaged the context after this one was applied.
        // Its value beside or around the candidate is evidence unless it was there originally.
        function completed(c) {
            const value = [...(entry.value ?? '')], size = value.length;
            const at = (chars, start) => start >= 0 && value.every((ch, i) => ch === chars[start + i]);
            if (!size || c.uncertain || !['add','reword'].includes(entry.operation)) return c;
            const recorded = [...(prefix ?? ''), ...text, ...(suffix ?? '')], origin = length(prefix ?? '');
            if (entry.operation === 'add') {
                const shift = placement === 'before' ? -size : length(text);
                const start = placement === 'before' ? c.start - size : c.end;
                if (!at(source, start) || at(recorded, origin + shift)) return c;
                return { start, end: start + size, purpose: 'completion' };
            }
            for (let start = Math.max(0, c.end - size); start <= c.start; start++)
                if (at(source, start) && !at(recorded, origin + start - c.start))
                    return { start, end: start + size, purpose: 'completion' };
            return c;
        }
        function review(matches) {
            const checked = matches.map(completed);
            return finish(checked.some(c => c.purpose === 'completion') ? 'ambiguous' : 'fuzzy', checked);
        }
        const exact = text ? literal : literal.filter(local);
        if (exact.length) return finish('exact', exact);
        const folded = original(true).filter(c => text || local(c));
        if (folded.length) return finish('fuzzy', folded);
        if (!text) return finish('unmatched');
        const partial = search('',text,'','source',true,true);
        if (partial.length) return review(partial);
        const query = [...normalize(text)], m = query.length;
        const chars = normalized.chars;
        if (m > MAX_SIMILARITY_QUERY) return finish('unmatched', [], false, { similaritySkipped: true });
        const shortest = Math.ceil(4*m/5), longest = Math.floor(5*m/4);
        const starts = promising(chars, query, shortest, longest);
        // Each row scores every eligible span starting at i in a single pass.
        for (const inRegion of regions.length ? [true, false] : [false]) {
            let best = [], distance = 1, denominator = 1;
            for (let i = 0; i + shortest <= chars.length; i++) {
                if (!starts[i]) continue;
                let row = Array.from({length:m+1}, (_,k) => k);
                for (let j = 1; j <= Math.min(chars.length-i, longest); j++) {
                    const next = [j];
                    for (let k = 1; k <= m; k++) next.push(Math.min(row[k]+1,next[k-1]+1,row[k-1]+(query[k-1] !== chars[i+j-1])));
                    row = next;
                    if (row.every(d => 4*d > m)) break;
                    const d = row[m], den = Math.max(j,m), cmp = d*denominator - distance*den;
                    if (d*5 > den || cmp > 0) continue;
                    const span = normalized.range(i,i+j);
                    if (inRegion && !local(span)) continue;
                    if (cmp < 0) best = [];
                    distance = d; denominator = den;
                    best.push({ ...span, purpose:'source' });
                }
            }
            if (best.length) return review(best);
        }
        return finish('unmatched');
    }

    return { resolve, comparable, headingFor };
})();
if (typeof module !== 'undefined') module.exports = AnnotationResolver;
