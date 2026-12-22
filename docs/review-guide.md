# Review guide

## Reviewer names, replies and combining reviews

Enter an optional **Reviewer** name before adding feedback. **Reply** adds
a message without reopening an addressed request. **Decline** closes a request
that will not be carried out. The first reply or declined request upgrades a
compatible legacy review to 2.1. Deleted requests stay in history.

When opening a different sidecar over an existing separate review, choose
**Cancel**, **Merge reviews** or **Replace review**. Merge keeps both sets
of entries, combines replies and stops on conflicting status changes. The dialog
warns you when nothing shows that both reviews belong to the same document. Export the current review
before replacing it if you want to keep a copy. Embedded feedback takes
precedence. To merge two exported reviews, see the [Node tools](reference.md).

## Use the browser editor

Open the [online editor](https://m42e.de/markdown-annotation/) or open a local copy as described below.

1. Open [simple-editor/index.html](../simple-editor/index.html) in a browser
   (double-click it, or drag it onto a browser window).
2. On first use, the bundled [example/sample.md](../example/sample.md) loads with
   example comments and suggested edits. Select any text in the rendered view.
3. Choose **Comment**, **Reword**, **Add**, or **Delete** from the selection menu.
   Comments open in the sidebar. Edit replacements and preview deletions in the
   document. Save the suggestion to see additions and struck-through removals
   at the selected passage.
4. Click **Save .md (embedded)** to download the document with your annotations
   appended, or **Save .annotations** for a separate file.

To review your own file, use **Open .md / PDF** or drag a `.md`, `.markdown`, `.mdx`, or
previously exported `.pdf` onto the page. Drag a
`.annotations` file on top of it to load existing feedback. Your work is kept in
browser local storage, so a reload won't lose it; **Reset storage** clears it and
brings back the sample.

## Send a review to an AI agent

In the browser editor, choose **Copy agent prompt** and paste it into your AI
chat. The prompt includes the full Markdown source and open annotations, with
instructions to apply clear edits, respond to comments, and flag uncertain
matches. If automatic copying is unavailable, the editor opens a dialog with
the prompt selected for manual copying.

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

The review view follows your active VS Code color theme. It automatically
loads embedded annotations or the matching `.annotations` file and saves
each annotation change alongside the document. An embedded block takes
precedence when both formats exist.

Set **Markdown Annotator: Annotation Storage** in VS Code settings to
**sidecar** (the default, such as `notes.md.annotations`) or **embedded**
(a single Markdown file). This preference applies to new reviews. To change an existing local review,
save your edits, then right-click the file in Explorer and choose **Migrate
Markdown Annotation Storage**. Confirm the destination and reopen the review.
If interrupted, retry with both identical copies present. Differing copies
require manual reconciliation. Local sidecar writes use an exclusive lock.
Remote sidecar writes are unavailable when atomic replacement cannot be guaranteed.

Choose **Copy agent prompt** to copy the file path or URI, the open
annotations, and instructions for applying edits, handling comments, and
reporting uncertain matches. Paste the prompt into an agent that can access
the file. Reopen the view to pick up source edits made elsewhere.

## Publish without annotations

Annotated files and PDFs keep deleted requests, replies and reviewer names.
Choose **Save without annotations** to download a clean copy. The editor tells
you if open requests are left out. In VS Code, use the same button or right-click
the file and choose **Save Markdown Without Annotations**. In Neovim, run
`:MarkdownAnnotationFinalize`. For scripts, use
[`node review.cjs finalize`](reference.md#save-a-clean-copy).

## Export an annotated PDF

Click **Download annotated PDF** to save a PDF with selectable text and native
highlight annotations containing comments and proposed edits. Open the PDF in a
reader with annotation support to inspect the comments. Open entries are included;
addressed and deleted entries are excluded. Unmatched, ambiguous, and otherwise
unrendered selections are listed in an appendix. Fuzzy anchors are labeled for review.

The PDF also contains one editable `.md`, `.markdown` or `.mdx` attachment: the Markdown
source followed by the embedded `json:annotation` block. This attachment keeps
the complete payload, including addressed and deleted entries and their event
history, even though those entries are excluded from visible PDF comments.
See [the PDF packaging specification](../SPECIFICATION.md#43-pdf-package-optional)
for the attachment contract.

### Open an annotated PDF

Use **Open .md / PDF** and select the PDF, or drop it onto the editor. The editor
extracts its attached Markdown and loads it just like any other Markdown file:
the source becomes the document, the embedded payload restores the annotations,
and the attachment filename becomes the document name for later saves. You can
continue reviewing and download updated Markdown, a sidecar, or a new PDF.
Loading and extraction happen locally and work offline.

This loads the source attachment; it does not convert PDF page text into
Markdown or import changes made to native PDF comments in another reader.
PDFs without an attached Markdown file cannot be reopened as Markdown.
Unreadable PDFs, invalid UTF-8 attachments, and invalid embedded payloads report
an error instead of replacing the current document. A Markdown attachment with
no embedded payload opens without annotations.

## Hand off a review

Pass one current annotated file between reviewers. For sidecar reviews, hand
off the Markdown and its sidecar together. If reviewers worked on independent
copies, [merge their sidecars](reference.md#combine-reviews). If the merge
reports a conflict, keep both copies and enter the requests you want to carry
forward against the current text.
