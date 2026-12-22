# Markdown Annotation for Neovim

The plugin requires Neovim 0.11 or newer.

## Install

### lazy.nvim

Add this entry to your plugin specs and run `:Lazy sync`.

```lua
{ 'm42e/markdown-annotation' }
```

### vim.pack

On Neovim 0.12 or newer, add this to `init.lua`.

```lua
vim.pack.add({ 'https://github.com/m42e/markdown-annotation' })
```

### vim-plug

Add this between `plug#begin()` and `plug#end()` in your plugin configuration,
then run `:PlugInstall`.

```vim
Plug 'm42e/markdown-annotation'
```

### packer.nvim

Add this to your `packer.startup` configuration and run `:PackerSync`.

```lua
use 'm42e/markdown-annotation'
```

### Local checkout

Add the checkout to your runtime path in `init.lua`.

```lua
vim.opt.runtimepath:prepend('/path/to/markdown-annotation')
```

## Create and browse annotations

- Run `:MarkdownAnnotationAdd` on a line, or pass an Ex range such as
  `:10,12MarkdownAnnotationAdd`. Choose **Comment**, **Reword**, **Add after**,
  **Add before**, or **Delete** and enter the requested text.
- For characterwise selections, add an optional Visual mode mapping to
  `init.lua`. This mapping also accepts linewise selections.

  ```lua
  vim.keymap.set('x', '<leader>ma', '<Plug>(MarkdownAnnotationAdd)')
  ```

- Run `:MarkdownAnnotationList` to browse annotations and their latest status.
  Selecting an annotation shows its details and jumps to the anchor when the
  plugin finds it at the recorded revision or can uniquely match the literal
  text and available context. The message says whether the location is verified,
  needs review, or already seems to contain the suggested change.
- Run `:MarkdownAnnotationUpdate` to reply to an annotation, mark it as
  addressed, decline it, reopen it or delete it.
- Run `:MarkdownAnnotationFinalize [file]` to save a copy without annotations.
  The default name is `notes.clean.md`. An existing file is never replaced.

Open a named UTF-8 `.md`, `.mdx`, or `.markdown` buffer. New reviews are saved
immediately as a [version 2 sidecar](annotation-format.md#where-the-annotations-live)
beside the Markdown file. If the buffer already contains an embedded payload,
new annotations update that block. Use `:write` to save the buffer. When both
forms exist, the embedded payload takes precedence and conflicts are reported.
Replying to or declining a request in a 2.0.0 review upgrades it to 2.1.0 if
its contents allow it.

Suggestions are stored as review requests for use in Neovim or the other
editors. Use the browser editor for fuzzy matching and merging reviews.
