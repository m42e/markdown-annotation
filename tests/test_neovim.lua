-- Run from the repository root with Neovim 0.11 or newer.
vim.opt.runtimepath:prepend(vim.fn.getcwd())
vim.cmd.runtime('plugin/markdown_annotation.lua')

local root = vim.fn.tempname()
vim.fn.mkdir(root, 'p')
local notices = {}
vim.notify = function(message, level)
  notices[#notices + 1] = { message, level }
end
local choose, input
vim.ui.select = function(items, _, callback) callback(items[choose]) end
vim.ui.input = function(_, callback) callback(input) end

local function write(path, content)
  local file = assert(io.open(path, 'wb'))
  assert(file:write(content))
  assert(file:close())
end

local function read(path)
  local file = assert(io.open(path, 'rb'))
  local content = assert(file:read('*a'))
  assert(file:close())
  return content
end

local function test()
  local document = root .. '/example.mdx'
  local body = '😀 café\r\nsecond line\r\n'
  write(document, body)
  vim.cmd.edit(document)

  choose, input = 1, 'Check this'
  vim.api.nvim_win_set_cursor(0, { 1, 5 })
  vim.cmd.normal({ args = { 'v3l' }, bang = true })
  require('markdown_annotation').add_visual()
  local path = document .. '.annotations'
  local payload = vim.json.decode(read(path))
  local selection = payload.entries[1].selection
  assert(selection.text == 'café', vim.inspect(selection))
  assert(selection.prefix == '😀 ' and selection.suffix == '\r\nsecond line\r\n')
  assert(selection.revision.start == 2 and selection.revision['end'] == 6)
  assert(selection.revision.sha256 == vim.fn.sha256(body))
  assert(read(document) == body and not vim.bo.modified)

  choose, input = 4, 'Before '
  vim.cmd('2MarkdownAnnotationAdd')
  payload = vim.json.decode(read(path))
  assert(#payload.entries == 2 and payload.entries[1].comment == 'Check this')
  assert(payload.entries[2].selection.placement == 'before' and payload.entries[2].value == 'Before ')
  choose = 1
  vim.api.nvim_win_set_cursor(0, { 2, 0 })
  vim.cmd.MarkdownAnnotationList()
  assert(vim.deep_equal(vim.api.nvim_win_get_cursor(0), { 1, 5 }))

  local sidecar = read(path)
  local embedded = body .. '\r\n\r\n---\r\n```json:annotation\r\n'
    .. vim.json.encode(payload) .. '\r\n```\r\n'
  write(document, embedded)
  vim.cmd('edit!')
  choose, input = 2, 'New wording'
  vim.cmd('1MarkdownAnnotationAdd')
  assert(vim.bo.modified and read(path) == sidecar)
  vim.cmd.write()
  local storage = require('markdown_annotation.storage')
  local actual, block = storage.split(read(document))
  assert(actual == body)
  local entries = vim.json.decode(block.raw).entries
  assert(#entries == 3 and entries[3].value == 'New wording')

  write(document, body .. '\r\n\r\n---\r\n```json:annotation\r\ninvalid\r\n```\r\n')
  vim.cmd('edit!')
  vim.cmd('1MarkdownAnnotationAdd')
  assert(not vim.bo.modified and read(path) == sidecar)
  assert(notices[#notices][2] == vim.log.levels.ERROR)

  local fixtures = vim.json.decode(read('tests/fixtures/embedded.json'))
  for _, fixture in ipairs(fixtures) do
    local newline = (fixture.body:find('\r\n', 1, true) or fixture.body:sub(-1) == '\r')
      and '\r\n' or '\n'
    local raw = '{}' .. newline
    local candidate = fixture.body .. newline .. newline .. '---' .. newline
      .. '```json:annotation' .. newline .. raw .. '```' .. newline
    local parsed_body, parsed_block = storage.split(candidate)
    local round_trip = parsed_body == fixture.body and parsed_block and parsed_block.raw == raw
    assert(not not round_trip == fixture.canEmbed, fixture.name)
  end

  local fenced = '~~~~md\n\n---\n```json:annotation\n{}\n```\n'
  assert(storage.split(fenced) == fenced)
  local example = '\n\n---\n```json:annotation\n{}\n```\n'
  assert(storage.split(example .. 'continued') == example .. 'continued')
  local empty, final = storage.split(example .. '　\n')
  assert(empty == '' and final.raw == '{}\n')

  local valid21 = vim.deepcopy(payload)
  valid21.schemaVersion = '2.1.0'
  local reply = { type = 'replied', response = 'thanks', author = { name = 'B' },
    timestamp = payload.updatedAt, eventId = 'c0d0e000-1111-4444-8111-111111111111' }
  table.insert(valid21.entries[1].events, reply)
  local sidecar21 = path .. '.validation'
  write(sidecar21, vim.json.encode(valid21))
  local _, loaded, _, original = storage.load('', sidecar21)
  assert(loaded.entries[1].events[2].response == 'thanks')
  valid21.entries[2].value = ''
  write(sidecar21, vim.json.encode(valid21))
  assert(not pcall(storage.load, '', sidecar21))
  assert(not pcall(storage.write_sidecar, sidecar21, '{}', original))
  assert(read(sidecar21) == vim.json.encode(valid21))
  assert(not vim.uv.fs_lstat(sidecar21 .. '.lock'))
  for _, case in ipairs(vim.json.decode(read('tests/fixtures/history.json'))) do
    local candidate = vim.deepcopy(payload)
    candidate.schemaVersion = '2.1.0'
    candidate.entries[1].events = {}
    for i, kind in ipairs(case.types) do
      table.insert(candidate.entries[1].events, {
        eventId = ('c0d0e000-1111-4444-8111-%012d'):format(i),
        type = kind, response = 'Message', timestamp = candidate.entries[1].createdAt,
      })
    end
    write(sidecar21, vim.json.encode(candidate))
    assert(pcall(storage.load, '', sidecar21) == case.valid, vim.inspect(case))
  end
  local lockfd = assert(vim.uv.fs_open(path .. '.lock', 'wx', 384))
  assert(not pcall(storage.write_sidecar, path, '{}'))
  vim.uv.fs_close(lockfd); vim.uv.fs_unlink(path .. '.lock')
end

local ok, failure = xpcall(test, debug.traceback)
vim.fn.delete(root, 'rf')
if not ok then
  io.stderr:write(failure .. '\n' .. vim.inspect(notices) .. '\n')
  vim.cmd.cquit()
end
print('Neovim annotation integration checks passed')
vim.cmd('qa!')
