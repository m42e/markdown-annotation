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
a document from a sidecar alone. `warnings` lists unknown property names that
may be misspelled. The JavaScript tools reject extension
numbers that cannot round-trip through JavaScript without decimal precision
loss. Timestamps with leap seconds are unsupported.

## Locate feedback and preview a batch

```sh
node review.cjs resolve example/sample.md
node review.cjs resolve notes.md notes.md.annotations
node review.cjs batch notes.md notes.md.annotations > notes.preview.md
```

For embedded reviews omit the sidecar argument. The CLI uses only explicit
inputs. It rejects a supplied sidecar beside an embedded review, and warns when
a sidecar on disk differs from the embedded review or cannot be read. Results
contain entry IDs, states, `relocated` and `locationVerified` flags, plus
candidate purposes and half-open Unicode code point offsets.

Batch output is a Markdown preview. Every active edit must pass the original
revision, literal source, context and section checks. An overlap, coincident
insertions, an insertion touching a replacement, or a stale edit stops the
entire batch before any output. Comments are skipped. Existing annotations
and their status remain unchanged. Review the output before committing it
and record accepted outcomes separately.

## Save a clean copy

```sh
node review.cjs finalize notes.md > notes.clean.md
```

The output is the document without its embedded review. A warning on standard
error reports requests that are still open. The input stays unchanged.

## Combine reviews

```sh
node review.cjs merge alice/notes.md.annotations bob/notes.md.annotations > combined.annotations
```

Choose two JSON reviews of the same document. The command looks for a shared
request or source revision. If it finds neither, check the files yourself and
add `--same-document`. Both reviews must use the same schema version. The
command keeps new entries, combines replies and keeps the longer status
history when one extends the other. Conflicting status changes,
different immutable fields or incompatible payload extensions stop the merge.
The browser offers the same merge when importing a sidecar over an existing
separate review.

## Conformance

| Tool | Profile | Deviations and limits |
| --- | --- | --- |
| Browser editor | Interactive editor | Does not look for sidecars. Open them by hand. A PDF with several Markdown attachments opens the first. |
| VS Code | Interactive editor | Sidecar writes need a local file. Embedded reviews are saved through VS Code. |
| Neovim | Interactive editor | Finds literal text only. Embedded reviews are saved when you write the buffer. |
| `review.cjs` | Reader, resolver and preview | Does not select a sidecar unless you name it. Writes only to standard output. |

None of these tools is an automated writer. The JavaScript and Neovim
validators share the fixtures in `tests/fixtures`.

## Integration

Use `parsePayload` and `merge` from [contract.js](../simple-editor/contract.js)
and `resolve(body, entry)` or `applyBatch(body, entries)` from
[resolver.cjs](../lib/resolver.cjs). Pass validated entries and a body with
embedded framing removed using `splitDocument`. The library is synchronous.
Similarity search is skipped above 512 characters and reported as
`similaritySkipped`. A verified location is not permission to edit, so check
authorization before you call `applyBatch`. NFC uses
the runtime Unicode tables. These tools operate on snapshots and do not
provide filesystem discovery, write locking or event persistence for callers.
