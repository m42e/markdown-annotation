# Markdown Annotator

Leave comments and suggested edits on a Markdown file without touching the
prose, and keep them with the file.

If you have ever reviewed a document by pasting quotes into chat ("in the third
paragraph of *Known issues*, change 'adressed' to 'addressed'"), you know the
problem. The feedback lives somewhere else than the text, it goes stale the
moment someone edits the file, and nobody can tell which notes were already
handled. This project puts the feedback *in* the document, in a form that both
people and tools can read.

## What's in here

| Path | What it is |
| --- | --- |
| [simple-editor/index.html](simple-editor/index.html) | A single-file editor you can open in a browser. No install, no build. |
| [SPECIFICATION.md](SPECIFICATION.md) | The rules: where annotations are stored and how they are found again after edits. |
| [schema.json](schema.json) | The JSON Schema the annotation payload must satisfy. |

## Install the Agent Plugin

This repository is also an Agent Plugins package. In the ChatGPT desktop app,
open the repository, choose **Markdown Annotation** in the Plugins Directory,
and install **markdown-annotator**. From the repository root in Codex CLI, run:

```sh
codex plugin marketplace add .
codex plugin add markdown-annotator@markdown-annotation
```

In a new session, ask “Open the Markdown Annotator editor for `example/sample.md`”
or “Summarize the open requests in this annotated Markdown file.” The skill
opens the bundled editor in your browser. Select the document there, then
download the annotated Markdown or sidecar and give its path back to Codex.
The editor runs locally with its bundled assets and needs no server or account.

## Open Markdown in VS Code

Right-click a `.md`, `.mdx`, or `.markdown` file in the Explorer and select
**Open in Markdown Annotator**. You can also run the command on the active
Markdown file or choose **Reopen Editor With → Markdown Annotator**. To use
the annotation view for every matching file, select it under **Configure
Default Editor** in the same picker.

The view opens a snapshot of the current text buffer. Annotation drafts live
in the editor tab, so export them before closing it. The Markdown, sidecar,
and PDF export buttons open a VS Code save dialog. Reopen the view to pick up
source edits made elsewhere.

To try the extension from this checkout, start a VS Code Extension Development
Host:

```sh
code --extensionDevelopmentPath="$PWD" "$PWD"
```

To build and install a VSIX from the repository root:

```sh
npx @vscode/vsce package
code --install-extension markdown-annotation-editor-1.0.2.vsix
```

### Publish a Marketplace release

Set up [Marketplace Trusted Publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-with-github-actions-and-trusted-publishing)
once under the `MatthiasBilger` publisher. Use repository owner `m42e`, repository
`markdown-annotation`, workflow `publish-vscode.yml`, and environment
`vscode-marketplace`. Create the matching environment in GitHub. Authentication
uses GitHub OIDC.

Update the extension version in `package.json` and commit it with the release
changes. Push a tag that matches that version. For version `1.0.2`, use
`vscode-v1.0.2`. The workflow packages the tagged commit and publishes the
resulting VSIX to the Marketplace.

## Try it in two minutes

The browser editor reads and writes version 2.0.0 payloads. It rejects version
1 payloads rather than migrating them. Its browser-only resolver is intended for
review, not unattended application of text edits.

1. Open [simple-editor/index.html](simple-editor/index.html) in a browser
   (double-click it, or drag it onto a browser window).
2. On first use, the bundled [example/sample.md](example/sample.md) loads with
   example comments and suggested edits. Select any text in the rendered view.
3. A small popup appears: **Comment**, **Reword**, **Add**, **Delete**. Pick one,
   fill in the form on the right, save the annotation.
4. Click **Save .md (embedded)** to download the document with your annotations
   appended, or **Save .annotations** for a separate file.

To review your own file, use **Open .md / PDF** or drag a `.md`, `.mdx`, or
previously exported `.pdf` onto the page. Drag a
`.annotations` file on top of it to load existing feedback. Your work is kept in
browser local storage, so a reload won't lose it; **Reset storage** clears it and
brings back the sample.

## Export an annotated PDF

Click **Download annotated PDF** to save a PDF with selectable text and native
highlight annotations containing comments and proposed edits. Open the PDF in a
reader with annotation support to inspect the comments. Open entries are included;
addressed and deleted entries are excluded. Unmatched, ambiguous, and otherwise
unrendered selections are listed in an appendix. Fuzzy anchors are labeled for review.

The PDF also contains one editable `.md` or `.mdx` attachment: the Markdown
source followed by the embedded `json:annotation` block. This attachment keeps
the complete payload, including addressed and deleted entries and their event
history, even though those entries are excluded from visible PDF comments.
See [the PDF packaging specification](SPECIFICATION.md#43-pdf-package-optional)
for the attachment contract.

### Open an annotated PDF

Use **Open .md / PDF** and select the PDF, or drop it onto the editor. The editor
extracts its attached Markdown and loads it just like a `.md` or `.mdx` file:
the source becomes the document, the embedded payload restores the annotations,
and the attachment filename becomes the document name for later saves. You can
continue reviewing and download updated Markdown, a sidecar, or a new PDF.
Loading and extraction happen locally and work offline.

This loads the source attachment; it does not convert PDF page text into
Markdown or import changes made to native PDF comments in another reader.
PDFs without an attached `.md` or `.mdx` file cannot be reopened as Markdown.
Unreadable PDFs, invalid UTF-8 attachments, and invalid embedded payloads report
an error instead of replacing the current document. A Markdown attachment with
no embedded payload opens without annotations.

The current editor searches the PDF's `EmbeddedFiles` name tree, including
nested trees, and uses the first readable Markdown attachment it encounters.
For reliable round trips, keep exactly one Markdown attachment in the PDF.

Export works offline, including when opening the editor directly from disk. PDF-lib
1.17.1, fontkit 1.1.1, and Noto Sans are bundled locally in `simple-editor/lib/`;
no CDN or upload is used. The locally bundled Noto Sans and Noto Sans Mono fonts
preserve bold, italic, and code formatting. The export includes bordered tables
with wrapped cells, column alignment, and repeated headers across pages; oversized
rows split across pages. Lists, blockquotes, rules, and clickable links are preserved.
Mermaid diagrams export as images, with source included when it has annotations
or when image rendering fails. Native highlights stay attached to laid-out text,
including table cells and repeated headers.

The PDF uses its own page layout rather than copying browser CSS. Images in Markdown
remain alt text, matching the editor. Noto fonts cover common Latin, Greek, and
Cyrillic text; unsupported glyphs appear as `?` in page text (native comment contents
retain Unicode).

PDF export regression checks use a test-only `jsdom` installation: run
`node tests/test_pdf_export.cjs` with `jsdom` available on Node’s module path.
The optional `node tests/test_pdf_export_browser.cjs` integration check requires
`playwright-core` and Chromium; set `PDF_TEST_BROWSER` to the browser executable.
It tests the actual download from `file://`, diagram rendering, source fallback,
and native annotations with no network requests. `PDF_TEST_OUTPUT` optionally
keeps the generated PDF for visual inspection.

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
  "$schema": "urn:markdown-annotation:document-comments:2.0.0",
  "schemaVersion": "2.0.0",
  "createdAt": "2026-10-10T12:00:00Z",
  "updatedAt": "2026-10-10T12:00:00Z",
  "entries": []
}
```
````

This is the default, because the feedback travels with the file through email,
Git, and copy-paste. A Markdown renderer that knows the extension hides the
block; one that doesn't shows it as a code block.

**Sidecar** — a separate file next to the document, named by *appending*
`.annotations` to the full filename:

```text
README.md        ->  README.md.annotations
Component.mdx    ->  Component.mdx.annotations
```

Use this when the document itself must stay untouched. If both exist, the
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
for `exact`. Normalized-only matches require review. Repeated or partial-context
candidates are `ambiguous` and need human review; `fuzzy` candidates also need
confirmation. A completion candidate can be confirmed as already handled.
A conforming automation tool may apply a text edit unattended only if the
literal selection and its contexts are verified at the original offsets on the
recorded source revision, with `relocated=false`. An exact contextual match
requires confirmation after any change to the Markdown body. Existing entries
without revision data remain readable and require the same confirmation.

## Nothing is ever thrown away

Each entry keeps an append-only timeline of events — created, submitted,
addressed, unmatched, deleted. Addressed entries pause until explicitly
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
[process limitation](SPECIFICATION.md#661-process-limitation-unrecorded-completion-informative).

## Hand off a review

Pass one current annotated file between reviewers. For sidecar reviews, hand
off the Markdown and its sidecar together. If reviewers worked on independent
copies, keep those copies as separate records. A coordinator can choose a
working copy, review the requests from the others, and enter the ones they
want to carry forward against the current text. Each original keeps its event
history.

## For tool builders

If you're writing something that reads or writes these annotations — an
extension, a linter, an agent — read [SPECIFICATION.md](SPECIFICATION.md). It is
normative, with a conformance checklist at the end. The short version:

- Validate against [schema.json](schema.json); reject unknown `schemaVersion`
  values rather than guessing, including v1 `1.0.0` unless migration was
  explicitly requested.
- Run the schema contract checks with `python3 -m unittest discover -s tests`
  (requires the Python `jsonschema[format]` package extra).
- Use the [conformance fixtures](tests/fixtures/README.md) to check resolver
  and writer behavior. Run the browser editor's covered cases with
  `node --test tests/test_annotation_contract.cjs`.
- Treat the payload as data. Never execute or render values from it.
- Preserve properties you don't understand when rewriting.
- Don't fall back to the sidecar when an embedded block is broken. Report it.

## Status

Specification version 2.1.0, schema version 2.0.0. The editor in
[simple-editor/](simple-editor/index.html) creates and loads v2 payloads and
keeps everything on your machine. It is a review playground, not a fully
conforming v2 consumer: it does not implement the complete normalization and
heading-resolution algorithm, duplicate JSON-key detection, or automatic
sidecar discovery. Use a consumer that implements the 2.1 revision check for
unattended edits.
