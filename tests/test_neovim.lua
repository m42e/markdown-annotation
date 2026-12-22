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
  assert(selection.prefix == '😀 ' and selection.suffix == '\nsecond line\n')
  assert(selection.revision.start == 2 and selection.revision['end'] == 6)
  assert(selection.revision.sha256 == vim.fn.sha256((body:gsub('\r\n', '\n'))))
  assert(selection.revision.lineEndings == 'lf')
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

  choose = 2
  vim.cmd.MarkdownAnnotationList()
  assert(vim.deep_equal(vim.api.nvim_win_get_cursor(0), { 2, 0 }))

  -- A review written by a faster clock can still be extended.
  payload.updatedAt = '2999-01-01T01:00:00.5+01:00'
  write(path, vim.json.encode(payload))
  choose, input = 1, 'Later'
  vim.cmd('1MarkdownAnnotationAdd')
  local later = vim.json.decode(read(path))
  assert(#later.entries == 3 and later.updatedAt == payload.updatedAt)
  assert(later.entries[3].createdAt == payload.updatedAt)
  payload.updatedAt = payload.entries[2].createdAt
  write(path, vim.json.encode(payload))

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

  local contract = require('markdown_annotation.contract')
  local corpus = vim.json.decode(read('tests/fixtures/payloads.json'))
  for _, case in ipairs(corpus.cases) do
    for version, valid in pairs({ ['2.1.0'] = case.valid, ['2.0.0'] = case.valid20 }) do
      local candidate = vim.deepcopy(corpus.base)
      candidate.schemaVersion = version
      for _, edit in ipairs(case.edits) do
        local target = candidate
        for i, key in ipairs(edit.path) do
          key = type(key) == 'number' and key + 1 or key
          if i < #edit.path then target = target[key]
          elseif edit.remove then target[key] = nil
          else target[key] = edit.value end
        end
      end
      local problem = contract.validate(candidate)
      assert((problem == nil) == valid, version .. ' ' .. case.name .. ': ' .. tostring(problem))
    end
  end
  for _, case in ipairs(corpus.raw) do
    assert(pcall(contract.parse, case.text) == case.valid, case.text)
  end
  assert(not contract.valid_utf8('a\255') and not contract.valid_utf8('\237\160\128'))
  assert(contract.valid_utf8('é 🙂') and not contract.valid_utf8('\195'))
  for _, case in ipairs(vim.json.decode(read('tests/fixtures/sections.json'))) do
    local first, last, at = nil, nil, 0
    repeat
      at, last = case.body:find(case.select, at + 1, true)
      first = at or first
    until not at
    assert(contract.heading_for(case.body, first - 1, first - 1 + #case.select) == case.heading, case.body)
  end

  local review = root .. '/review.markdown'
  local choices_made = {}
  vim.ui.select = function(items, _, callback) callback(items[table.remove(choices_made, 1)]) end
  local function update(entry, action, text)
    choices_made, input = { entry, action }, text
    vim.cmd.MarkdownAnnotationUpdate()
    return vim.json.decode(read(review .. '.annotations'))
  end
  write(review, 'Title\n=====\n\nA red car.\n')
  vim.cmd.edit(review)
  choices_made, input = { 2 }, ''
  vim.cmd('4MarkdownAnnotationAdd')
  assert(not vim.uv.fs_stat(review .. '.annotations'))
  choices_made, input = { 2 }, 'A blue car.'
  vim.cmd('4MarkdownAnnotationAdd')
  local result = update(1, 1, 'Why?')
  assert(result.entries[1].section.heading == 'Title')
  assert(result.entries[1].events[2].response == 'Why?')
  result = update(1, 3, 'Keep it red')
  assert(contract.label(result.entries[1]) == 'declined' and result.entries[1].events[3].response == 'Keep it red')
  result = update(1, 2, '')
  assert(contract.status(result.entries[1]) == 'submitted')
  choices_made = { 1 }
  vim.cmd.MarkdownAnnotationList()
  assert(notices[#notices][1]:find('Location verified', 1, true), notices[#notices][1])
  vim.api.nvim_buf_set_lines(0, 3, 4, true, { 'A blue car.' })
  choices_made = { 1 }
  vim.cmd.MarkdownAnnotationList()
  assert(notices[#notices][1]:find('in place already', 1, true), notices[#notices][1])
  vim.cmd.write()

  vim.cmd.MarkdownAnnotationFinalize()
  assert(read(root .. '/review.clean.markdown') == 'Title\n=====\n\nA blue car.\n')
  assert(notices[#notices][1]:find('1 open', 1, true))
  local before = read(review)
  vim.cmd.MarkdownAnnotationFinalize(vim.fn.fnameescape(review))
  assert(notices[#notices][2] == vim.log.levels.ERROR and read(review) == before)

  -- A 2.0.0 review upgrades for a declined request only if its contents allow it.
  for _, complete in ipairs({ true, false }) do
    local old = vim.json.decode(read(review .. '.annotations'))
    old.schemaVersion, old['$schema'] = '2.0.0', contract.urn .. '2.0.0'
    old.entries[1].events = { old.entries[1].events[1] }
    if not complete then old.entries[1].selection.prefix = nil end
    write(review .. '.annotations', vim.json.encode(old))
    result = update(1, 3, '')
    assert(result.schemaVersion == (complete and '2.1.0' or '2.0.0'))
    assert(contract.label(result.entries[1]) == (complete and 'declined' or 'created'))
  end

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
