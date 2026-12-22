# Changelog

## VS Code 1.3.0

- Support schema 2.1.0 alongside 2.0.0, with optional reviewer names,
  replies and nonempty edit values. See specification 2.2.0.
- Share validation and resolution between the browser, VS Code and Node.
  Add CLI commands to validate, resolve, merge and preview disjoint edits.
- Offer cancellation, explicit merging and replacement when importing a sidecar.
- Keep existing VS Code storage until explicitly migrated. Protect local
  VS Code and Neovim sidecar commits with locks and snapshot checks.
- Require context in 2.1.0 and keep revisions valid across line ending changes.
- Record declined requests and links to the requests they replace.
- Merge independent replies and ask for confirmation when nothing links two reviews.
- Show a single match with changed surroundings as fuzzy. Flag edits that already
  seem to be applied, and search long passages much faster.
- Save a copy without annotations. Open `.markdown` files in the browser.
- Add **Save Markdown Without Annotations** to VS Code. Keep a byte order mark in
  VS Code revisions so that other tools can verify them.
- Neovim: validate reviews in full, record section headings, label uncertain
  locations, and add commands to update annotations and save a clean copy.
- Record underlined headings and headings such as `C#` correctly in the browser.
- Rename the resolver result `canApplyUnattended` to `locationVerified`.
- Require revision verification and overlap checks in copied agent prompts.

## VS Code 1.2.0

- Follow the active VS Code theme, including custom colors and high-contrast themes.
- Edit replacements and preview deletions directly at the selected text.
- Load and save annotations automatically. Choose a separate `.annotations` file or a single Markdown file in the extension settings.
- Copy an agent prompt with full open annotations and instructions for applying edits and handling comments.

## VS Code 1.1.1

- Fix rendering of headings, tables, and code blocks in Markdown files with CRLF line endings.
- Display YAML front matter as a selectable block and preserve annotation offsets in the original source.

## VS Code 1.1.0

- Copy an agent prompt with the open file's path or URI and its open annotations.
- Preview additions in green and deletions in red strikethrough. Reword suggestions show both inline.

## 2.1.0

- Record optional SHA-256 source revisions and original selection offsets.
  Unattended application requires verification against that revision.
- Verify that embedded Markdown and PDF attachments round-trip before saving.
- Document review handoff for independent copies and add conformance fixtures.
- Keep the payload schema version at 2.0.0.

## 2.0.0 — 2026-10-10

This release makes breaking changes to the annotation payload contract.
Consumers must reject version 1.0.0 payloads unless the user explicitly
requests migration. Migration must preserve the original and write to a
separate destination.

- Require consistent operation, kind, selection, and event data in the schema.
- Define `add` placement (`before` or `after`), verbatim insertion, and document
  boundary anchors.
- Specify deterministic heading and anchor resolution, explicit ambiguous and
  fuzzy results, and separate relocation status. Normalized-only matches need
  review; unique literal matches can be applied automatically only when they
  remain in their original section.
- Make correction detection idempotent and define append-only event lifecycle,
  immutable anchors, and read-only resolution.
- Separate embedded-block recognition from payload selection, parsing, and
  schema validation. Define duplicate-payload diagnostics and prohibit
  implicit merging or fallback from a recognized invalid embedded payload.
- Define write preconditions, atomic replacement, partial-commit recovery, and
  handling for overlapping edits.
- Version the schema identifier for 2.0.0. The browser editor now reads and writes 2.0.0 payloads, with the limitations
  described in the README.
