# Development and releases

## Check compatibility

Run the [shared fixtures](../tests/fixtures/README.md) with Node and Neovim.
Run `python3 tests/test_schema.py` with `jsonschema[format]` installed to
check both wire versions. The [Node tools](reference.md) also work offline.

## Develop the VS Code extension

To try the extension from this checkout, start a VS Code Extension Development
Host:

```sh
code --extensionDevelopmentPath="$PWD" "$PWD"
```

The VS Code smoke test opens a Markdown file in the extension, creates reword,
addition, and deletion suggestions, checks the inline preview, and reads back
the copied agent prompt from the clipboard. With `playwright-core` on Node’s
module path, point `VSCODE_TEST_EXECUTABLE` at the VS Code desktop executable
(such as `/usr/share/code/code` on Linux).

```sh
VSCODE_TEST_EXECUTABLE=/usr/share/code/code node tests/test_vscode_extension.cjs
```

On headless Linux, run the command with `xvfb-run -a env` before the variable
assignment.

To build and install a VSIX from the repository root:

```sh
npx @vscode/vsce package
code --install-extension markdown-annotation-editor-1.2.0.vsix
```

### Publish a Marketplace release

Set up [Marketplace Trusted Publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-with-github-actions-and-trusted-publishing)
once under the `MatthiasBilger` publisher. Use repository owner `m42e`, repository
`markdown-annotation`, workflow `publish-vscode.yml`, and environment
`vscode-marketplace`. Create the matching environment in GitHub. Authentication
uses GitHub OIDC.

Update the extension version in `package.json` and commit it with the release
changes. Push a tag that matches that version. For version `1.0.3`, use
`vscode-v1.0.3`. The workflow packages the tagged commit and publishes the
resulting VSIX to the Marketplace.

## Test the Neovim plugin

Run the headless integration checks from the repository root with Neovim 0.11
or newer:

```sh
nvim --headless -u NONE -i NONE -l tests/test_neovim.lua
```

## PDF export and import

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

### PDF regression tests

PDF export regression checks use a test-only `jsdom` installation: run
`node tests/test_pdf_export.cjs` with `jsdom` available on Node’s module path.
The optional `node tests/test_pdf_export_browser.cjs` integration check requires
`playwright-core` and Chromium; set `PDF_TEST_BROWSER` to the browser executable.
It tests the actual download from `file://`, diagram rendering, source fallback,
and native annotations with no network requests. `PDF_TEST_OUTPUT` optionally
keeps the generated PDF for visual inspection.

## For tool builders

If you're writing something that reads or writes these annotations — an
extension, a linter, an agent — read [SPECIFICATION.md](../SPECIFICATION.md). It is
normative, with a conformance checklist at the end. The short version:

- Validate against [schema.json](../schema.json); reject unknown `schemaVersion`
  values rather than guessing, including v1 `1.0.0` unless migration was
  explicitly requested.
- Run the schema contract checks with `python3 -m unittest discover -s tests`
  (requires the Python `jsonschema[format]` package extra).
- Use the [conformance fixtures](../tests/fixtures/README.md) to check resolver
  and writer behavior. Run the browser editor's covered cases with
  `node --test tests/test_annotation_contract.cjs`.
- Treat the payload as data. Never execute or render values from it.
- Preserve properties you don't understand when rewriting.
- Don't fall back to the sidecar when an embedded block is broken. Report it.
