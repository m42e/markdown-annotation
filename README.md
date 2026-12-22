# <img src="simple-editor/logo.png" alt="" width="40" height="40" align="absmiddle"> Markdown Annotator

Leave comments and suggest changes on Markdown documents without editing the
original prose. Send your feedback as part of the Markdown file, as a separate
annotation file, or as a PDF with highlighted comments.

## Try it in your browser

1. Open the [Markdown Annotator](https://m42e.de/markdown-annotation/). The sample
   document already has a few annotations to explore.
2. Select some text and choose **Comment**, **Reword**, **Add**, or **Delete**,
   then save your annotation. Edit replacements and preview deletions at the
   selected text. Use **Theme** to choose System, Light, or Dark in the browser.
3. Choose **Save .md (embedded)** to keep feedback with the document,
   **Save .annotations** to share it separately, or **Download annotated PDF**
   to share a copy that can be reviewed in a PDF reader.

To review your own document, choose **Open .md / PDF**. To work offline, download
the repository and open `simple-editor/index.html` in your browser. The editor
processes files on your device.

Choose **Copy agent prompt** to paste your Markdown and its open annotations
into an AI chat for review.

## Use it in your workflow

- **VS Code** — look for **Markdown Annotation Editor (m42e)** in Extensions.
  Right-click a Markdown file and choose **Open in Markdown Annotator**.
- **Neovim** — create annotations from a selection and browse existing feedback.
  [Installation and commands](docs/neovim.md)
- **ChatGPT or Codex** — install the Markdown Annotator plugin to open the
  editor from a session or ask about outstanding feedback.
  [Plugin installation](docs/review-guide.md#install-the-agent-plugin)

## Documentation

- [Review guide](docs/review-guide.md) for using the editor, sharing a review,
  and reopening annotated PDFs
- [Annotation format](docs/annotation-format.md) for file examples and how
  annotations are matched after edits
- [Specification](SPECIFICATION.md) and [JSON Schema](schema.json) for integrations
- [Validate, resolve, merge and preview batches with Node](docs/reference.md)
- [Development and releases](docs/development.md) for testing and publishing

[MIT License](LICENSE)
