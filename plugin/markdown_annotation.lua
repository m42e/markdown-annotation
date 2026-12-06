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

vim.keymap.set('x', '<Plug>(MarkdownAnnotationAdd)', function()
  require('markdown_annotation').add_visual()
end, { desc = 'Create an annotation for the visual selection' })
