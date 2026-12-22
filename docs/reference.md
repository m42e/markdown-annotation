# Review tools

Run these commands from the repository root with Node.js 20 or newer. No
package installation is required. Each command writes its result to standard
output and exits with a nonzero status on error. Keep outputs separate from
the inputs. Shell redirection can truncate an input before Node reads it.

## Validate a review

```sh
node review.cjs validate example/sample.md
node review.cjs validate notes.md.annotations
```

Validation accepts an embedded Markdown review or a JSON payload. It checks
structure, duplicate keys, operation requirements, revision lengths, UUIDs,
event transitions and timestamp ordering. It cannot verify an anchor against
a document from a sidecar alone. The JavaScript tools reject extension
numbers that cannot round-trip through JavaScript without decimal precision
loss. Timestamps with leap seconds are unsupported.

## Locate feedback and preview a batch

```sh
node review.cjs resolve example/sample.md
node review.cjs resolve notes.md notes.md.annotations
node review.cjs batch notes.md notes.md.annotations > notes.preview.md
```

For embedded reviews omit the sidecar argument. The CLI uses only explicit
inputs. It rejects a supplied sidecar beside an embedded review. Results
contain entry IDs, states, relocation and unattended eligibility flags, plus
candidate purposes and half-open Unicode code point offsets.

Batch output is a Markdown preview. Every active edit must pass the original
revision, literal source, context and section checks. An overlap, coincident
insertions, an insertion touching a replacement, or a stale edit stops the
entire batch before any output. Comments are skipped. Existing annotations
and their status remain unchanged. Review the output before committing it
and record accepted outcomes separately.

## Combine reviews

```sh
node review.cjs merge alice/notes.md.annotations bob/notes.md.annotations > combined.annotations
```

Choose two JSON reviews of the same document. Their document identity is
your responsibility because the payload has no document identifier. They
must use the same schema version. The command keeps new entries and the
longer history when one history extends another. Conflicting histories,
different immutable fields or incompatible payload extensions stop the merge.
The browser offers the same merge when importing a sidecar over an existing
separate review.

## Integration

Use `parsePayload` and `merge` from [contract.js](../simple-editor/contract.js)
and `resolve(body, entry)` or `applyBatch(body, entries)` from
[resolver.cjs](../lib/resolver.cjs). Pass validated entries and a body with
embedded framing removed using `splitDocument`. The library is synchronous.
Similarity searches can be expensive on long unmatched passages. NFC uses
the runtime Unicode tables. These tools operate on snapshots and do not
provide filesystem discovery, write locking or event persistence for callers.
