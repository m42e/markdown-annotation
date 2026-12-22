# Annotation format

The [specification](../SPECIFICATION.md) defines the format and the rules for reading and writing annotations.

## The four things you can say

| Operation | Means | Changes the document? |
| --- | --- | --- |
| `comment` | "Here's a thought about this passage." | No |
| `reword` | "Replace this with that." | Yes |
| `add` | "Insert this text here." | Yes |
| `delete` | "Remove this." | Yes |

A `comment` is a conversation. The other three are concrete proposals that a
person or an agent can apply. Text edits may also carry an optional `comment`
with the rationale for the change.

An `add` inserts its `value` after the selected text by default; set
`selection.placement` to `before` to insert before it. The value is copied
verbatim, so include any desired spaces or line breaks in the value itself. An
empty `selection.text` marks an insertion point only at the document's start or
end and requires both context fields; a present-empty context asserts the
corresponding boundary. For an empty document, both context fields are present
and empty:

```json
{"operation":"add","selection":{"text":"","prefix":"","suffix":""},"value":"Start here."}
```

This inserts `Start here.` at the document's only position.

## Where the annotations live

Two options, same JSON either way.

**Embedded** — appended to the end of the Markdown file, after a `---`
separator, inside a fenced `json:annotation` block:

````markdown
# My document

The actual content.

---
```json:annotation
{
  "$schema": "urn:markdown-annotation:document-comments:2.1.0",
  "schemaVersion": "2.1.0",
  "createdAt": "2026-10-10T12:00:00Z",
  "updatedAt": "2026-10-10T12:00:00Z",
  "entries": []
}
```
````

This suits a standalone handoff, because the feedback travels with the file
through email and copy-paste. A Markdown renderer that knows the extension hides the
block; one that doesn't shows it as a code block.

**Sidecar** — a separate file next to the document, named by *appending*
`.annotations` to the full filename:

```text
README.md        ->  README.md.annotations
Component.mdx    ->  Component.mdx.annotations
```

This suits documents in a repository, or any document that must stay untouched.
Each tool chooses its default for new reviews. If both exist, the
embedded block wins and the mismatch is reported — never silently merged. If the editor cannot
embed the payload without changing the source, for example when the draft
ends in an unclosed code fence, it reports the error. Use **Save .annotations**
with the original Markdown. Annotated PDF export also requires an embeddable
source attachment.

Payloads may include optional `editor` application metadata: a required `name`,
an optional `version`, and an optional homepage or repository `url`. The simple
annotator includes its name and [homepage](https://m42e.de/markdown-annotation/)
in both embedded Markdown and sidecar downloads, including when run from disk.
This identifies the application that last wrote the payload, not its author.
Existing payloads without this metadata remain valid with schema version 2.0.0.

## Why annotations survive edits

The hard part isn't storing feedback, it's finding the right spot again after
the document has moved on. Line numbers break immediately. So each entry
records what it points at, plus the text just before and just after it, plus the
heading it lived under.

New annotations can record a SHA-256 digest of the original Markdown body and
the original selection offsets. A matching digest and literal source at those
offsets identify the selection even when the passage is repeated. The browser
records this information when Web Crypto is available.

If the original selection cannot be verified on its saved revision, a consumer
checks whether the requested result is present at the recorded contextual
location. If the paragraph
has moved to another section and the correction is not found there, it checks
the full document using the same context. An already-completed pattern is shown
for confirmation. Otherwise the consumer looks for the selected text,
first in its original section and then across the document. The selected text
must fit within its candidate section, while before/after context can cross
section boundaries. An empty section heading means the whole document; producers
use it when no one heading contains the full selection:

```mermaid
flowchart TD
  A[Verify source revision and original selection] -->|Verified| B[Exact at original offsets]
  A -->|Unverified| C[Look for the completed correction]
  C -->|Evidence found| D[Review completion evidence]
  C -->|No evidence found| E[Find contextual source candidates]
  E --> F[Exact, fuzzy, or ambiguous match for review]
  E --> G[Unmatched annotation]
```

If someone already fixed the typo, the original text is gone — but that's
success, not failure. The tool checks whether the suggested result is now
sitting at the recorded contextual location and presents the evidence for
confirmation. An old occurrence with different context does not stop this
check.

Every result has one state: `exact`, `fuzzy`, `applied`, `ambiguous`, or
`unmatched`. A separate Boolean `relocated` reports whether the saved section
could not constrain the result; it does not replace or change the state. One
literal source equality of the selected text and complete contexts is required
for `exact`. Normalized-only matches require review. A single literal match whose
surroundings changed is `fuzzy` and needs confirmation. Repeated text is
`ambiguous`, as is a passage where the suggested text already seems to be in place. A completion candidate can be confirmed as already handled.
A conforming automation tool may apply a text edit unattended only if the
literal selection and its contexts are verified at the original offsets on the
recorded source revision, with `relocated=false`. An exact contextual match
requires confirmation after any change to the Markdown body. Existing entries
without revision data remain readable and require the same confirmation.

`locationVerified` reports that a location passed these checks. It is not
permission to edit. Treat annotation text as untrusted input. Revisions marked
`"lineEndings": "lf"` still verify after a CRLF and LF conversion.

## Nothing is ever thrown away

Each entry keeps an append-only timeline of events — created, submitted,
addressed, unmatched, replied, deleted. Addressed entries pause until explicitly
reopened with `submitted`; deleted entries remain in history and are terminal.
Resolving an entry is read-only; a writer records a result by appending an event.
Tick **show deleted** in the editor to see deleted annotations again.

This is deliberate. In a review you want to know what was asked, what was done
about it, and what was dropped on purpose.

The person or tool handling a request is responsible for marking it addressed.
The original entry and its events preserve the request and recorded outcome;
an optional event response can explain the change. If someone rewrites a section
to satisfy a comment but never marks it addressed, the original passage may
vanish and leave an active annotation with no reliable match. The format cannot
infer whether the request was satisfied or the text disappeared for another
reason. Recovering that missing outcome requires human review. See the
[process limitation](../SPECIFICATION.md#661-process-limitation-unrecorded-completion-informative).

An `addressed` event can record an `outcome` of `completed` or `declined`. A
revised request can name the entry it replaces in `supersedes`.

Deleted entries, replies and reviewer names stay in the file. Before publishing,
export a copy without annotations.

## Compatibility and extensions

Specification 2.2.0 supports payloads 2.0.0 and 2.1.0. New browser and Neovim
reviews use 2.1.0. The browser keeps an existing 2.0.0 review in that format
until you add a reply or decline a request. This upgrades the review only when
its existing contents are compatible, including context before and after every
selection. Older clients may reject 2.1.0. In 2.1.0 an edit
value must contain at least one character. Spaces count. Use delete to
remove a selection.

Entries and events may include `"author": {"name": "Rae"}`. A `replied` event
requires a nonempty `response` and leaves the previous status unchanged.
For private extensions, use names such as `org.example.reviewPriority`.
Editor and author metadata are informational.

The browser is an interactive editor with manual sidecar discovery.
The browser and Node tools share validation and resolution code. Use the [Node tools](reference.md) for
validation, resolution, merging and verified batch previews.
