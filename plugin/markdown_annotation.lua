if vim.g.loaded_markdown_annotation then
  return
end
vim.g.loaded_markdown_annotation = true

vim.api.nvim_create_user_command('MarkdownAnnotationAdd', function(opts)
  require('markdown_annotation').add_lines(opts.line1, opts.line2)
end, { range = true, desc = 'Create an annotation for the selected Markdown lines' })

vim.api.nvim_create_user_command('MarkdownAnnotationList', function()
  require('markdown_annotation').list()
end, { desc = 'Browse Markdown annotations and jump to their source' })

vim.api.nvim_create_user_command('MarkdownAnnotationUpdate', function()
  require('markdown_annotation').update()
end, { desc = 'Reply to, address, decline, reopen or delete a Markdown annotation' })

vim.api.nvim_create_user_command('MarkdownAnnotationFinalize', function(opts)
  require('markdown_annotation').finalize(opts.args)
end, { nargs = '?', complete = 'file', desc = 'Save a copy of the Markdown without annotations' })

vim.keymap.set('x', '<Plug>(MarkdownAnnotationAdd)', function()
  require('markdown_annotation').add_visual()
end, { desc = 'Create an annotation for the visual selection' })
