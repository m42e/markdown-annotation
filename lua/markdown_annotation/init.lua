local M = {}
local api = vim.api
local storage = require('markdown_annotation.storage')

local function report(action)
  local ok, err = pcall(action)
  if not ok then
    vim.notify(tostring(err), vim.log.levels.ERROR, { title = 'Markdown Annotation' })
  end
end

local function snapshot()
  local buffer = api.nvim_get_current_buf()
  local path = api.nvim_buf_get_name(buffer)
  local options = vim.bo[buffer]
  local extension = path:lower():match('%.([^.]+)$')
  if options.buftype ~= '' or not vim.tbl_contains({ 'md', 'mdx', 'markdown' }, extension) then
    error('Open a named Markdown, MDX, or .markdown file first.', 0)
  end
  if (options.fileencoding ~= '' and options.fileencoding ~= 'utf-8')
    or options.fileformat == 'mac' then
    error('Markdown Annotation requires UTF-8 with LF or CRLF line endings.', 0)
  end

  local newline = options.fileformat == 'dos' and '\r\n' or '\n'
  local lines = api.nvim_buf_get_lines(buffer, 0, -1, false)
  local bom = options.bomb and '\239\187\191' or ''
  local offsets, offset = {}, #bom
  for row, line in ipairs(lines) do
    if line:find('\n', 1, true) then
      error('Markdown Annotation cannot read a buffer containing NUL bytes.', 0)
    end
    offsets[row] = offset
    offset = offset + #line + #newline
  end
  local source = bom .. table.concat(lines, newline)
  if options.endofline and not (#lines == 1 and lines[1] == '' and vim.fn.line2byte(1) == -1) then
    source = source .. newline
  end
  return {
    buffer = buffer,
    window = api.nvim_get_current_win(),
    tick = api.nvim_buf_get_changedtick(buffer),
    path = path .. '.annotations',
    source = source,
    offsets = offsets,
    lines = lines,
    newline = newline,
  }
end

local function check_snapshot(doc)
  if not api.nvim_buf_is_loaded(doc.buffer) or api.nvim_buf_get_changedtick(doc.buffer) ~= doc.tick
    or api.nvim_buf_get_name(doc.buffer) .. '.annotations' ~= doc.path then
    error('The Markdown buffer changed. Run the annotation command again.', 0)
  end
end

local function uuid()
  local bytes = { assert(vim.uv.random(16)):byte(1, 16) }
  bytes[7] = 0x40 + bytes[7] % 16
  bytes[9] = 0x80 + bytes[9] % 64
  local format = '%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x'
  return format:format(unpack(bytes))
end

local function codepoints(text, byte)
  return vim.str_utfindex(text, 'utf-32', byte)
end

local function byte_offset(text, index)
  return vim.str_byteindex(text, 'utf-32', index)
end

local function make_selection(body, first, last)
  local start = codepoints(body, first)
  local finish = codepoints(body, last)
  local prefix = byte_offset(body, math.max(0, start - 64))
  local suffix = byte_offset(body, math.min(codepoints(body), finish + 64))
  return {
    text = body:sub(first + 1, last),
    prefix = body:sub(prefix + 1, first),
    suffix = body:sub(last + 1, suffix),
    revision = { sha256 = vim.fn.sha256(body), start = start, ['end'] = finish },
  }
end

local function save(doc, first, last, choice, input)
  check_snapshot(doc)
  local body, payload, embedded, original = storage.load(doc.source, doc.path)
  if first >= last or last > #body then
    error('Select nonempty text in the Markdown body.', 0)
  end
  local now = os.date('!%Y-%m-%dT%H:%M:%SZ')
  payload = payload or {
    ['$schema'] = 'urn:markdown-annotation:document-comments:2.1.0',
    schemaVersion = '2.1.0',
    createdAt = now,
    entries = {},
  }
  local entry = {
    id = uuid(),
    kind = choice.operation == 'comment' and 'comment' or 'text-edit',
    operation = choice.operation,
    createdAt = now,
    section = { heading = '' },
    selection = make_selection(body, first, last),
    events = { { eventId = uuid(), type = 'created', timestamp = now } },
  }
  entry.selection.placement = choice.placement
  if choice.operation == 'add' or choice.operation == 'reword' then
    entry.value = input
  elseif input ~= '' then
    entry.comment = input
  end
  table.insert(payload.entries, entry)
  payload.updatedAt = now
  payload.editor = { name = 'Markdown Annotation for Neovim' }

  local json = vim.json.encode(payload)
  if embedded then
    local start = doc.offsets[embedded.open + 1]
    local ending = doc.offsets[embedded.close]
    local raw = json .. doc.newline
    local proposed = doc.source:sub(1, start) .. raw .. doc.source:sub(ending + 1)
    local actual_body, actual = storage.split(proposed)
    if actual_body ~= body or not actual or actual.raw ~= raw then
      error('Could not update the embedded annotations while preserving the Markdown body.', 0)
    end
    api.nvim_buf_set_lines(doc.buffer, embedded.open, embedded.close - 1, true, { json })
    vim.notify('Added an embedded annotation. Write the Markdown buffer to save it.')
  else
    storage.write_sidecar(doc.path, json, original)
    vim.notify('Saved annotation to ' .. vim.fn.fnamemodify(doc.path, ':t') .. '.')
  end
end

local choices = {
  { label = 'Comment', operation = 'comment', prompt = 'Comment: ' },
  { label = 'Reword', operation = 'reword', prompt = 'Replacement text: ' },
  { label = 'Add after', operation = 'add', placement = 'after', prompt = 'Insert after selection: ' },
  { label = 'Add before', operation = 'add', placement = 'before', prompt = 'Insert before selection: ' },
  { label = 'Delete', operation = 'delete', prompt = 'Deletion rationale (optional): ' },
}

local function add(doc, first, last)
  local body = storage.split(doc.source)
  if first >= last or last > #body then
    error('Select nonempty text in the Markdown body.', 0)
  end
  vim.ui.select(choices, {
    prompt = 'Annotation operation',
    format_item = function(choice) return choice.label end,
  }, function(choice)
    if not choice then
      return
    end
    vim.ui.input({ prompt = choice.prompt }, function(input)
      if input == nil then
        return
      end
      report(function()
        if (choice.operation == 'comment' or choice.operation == 'add') and input == '' then
          error('Enter text for the annotation.', 0)
        end
        save(doc, first, last, choice, input)
      end)
    end)
  end)
end

function M.add_lines(first, last)
  report(function()
    local doc = snapshot()
    add(doc, doc.offsets[first], doc.offsets[last] + #doc.lines[last])
  end)
end

function M.add_visual()
  report(function()
    local mode = vim.fn.mode()
    if mode ~= 'v' and mode ~= 'V' then
      error('Use a characterwise or linewise visual selection.', 0)
    end
    local doc = snapshot()
    local anchor, cursor = vim.fn.getpos('v'), vim.fn.getpos('.')
    local opts = { type = mode, exclusive = vim.o.selection == 'exclusive' }
    local positions = vim.fn.getregionpos(anchor, cursor, opts)
    local selected = vim.fn.getregion(anchor, cursor, opts)
    local first, last = positions[1][1], positions[#positions][1]
    local start_column = mode == 'V' and 0 or first[3] - 1
    local end_column = mode == 'V' and #doc.lines[last[2]] or last[3] - 1 + #selected[#selected]
    local start = doc.offsets[first[2]] + start_column
    local finish = doc.offsets[last[2]] + end_column
    if mode == 'v' and doc.source:sub(start + 1, finish) ~= table.concat(selected, doc.newline) then
      error('Select actual Markdown characters outside virtual space.', 0)
    end
    api.nvim_feedkeys(api.nvim_replace_termcodes('<Esc>', true, false, true), 'nx', false)
    add(doc, start, finish)
  end)
end

local function locate(body, selection)
  local revision = selection.revision
  if type(revision) == 'table' and revision.sha256 == vim.fn.sha256(body) then
    local ok, first, last = pcall(function()
      return byte_offset(body, revision.start), byte_offset(body, revision['end'])
    end)
    if ok and first <= last and body:sub(first + 1, last) == selection.text then
      return first + 1
    end
  end
  local prefix = type(selection.prefix) == 'string' and selection.prefix or nil
  local suffix = type(selection.suffix) == 'string' and selection.suffix or nil
  local text = (prefix or '') .. selection.text .. (suffix or '')
  if text == '' then
    if body == '' and prefix == '' and suffix == '' then
      return 1
    end
    return
  end
  local result
  local first, last = body:find(text, 1, true)
  while first do
    if (prefix ~= '' or first == 1) and (suffix ~= '' or last == #body) then
      if result then
        return
      end
      result = first + #(prefix or '')
    end
    first, last = body:find(text, first + 1, true)
  end
  return result
end

function M.list()
  report(function()
    local doc = snapshot()
    local body, payload = storage.load(doc.source, doc.path)
    if not payload or #payload.entries == 0 then
      vim.notify('No Markdown annotations.')
      return
    end
    vim.ui.select(payload.entries, {
      prompt = 'Markdown annotations',
      format_item = function(entry)
        local status
        for _, event in ipairs(entry.events) do
          if event.type ~= 'replied' then status = event.type end
        end
        local label = entry.selection.text:gsub('%s+', ' ')
        return ('[%s] %s: %s'):format(tostring(status), entry.operation, vim.fn.strcharpart(label, 0, 80))
      end,
    }, function(entry)
      if not entry then
        return
      end
      report(function()
        check_snapshot(doc)
        local position = locate(body, entry.selection)
        local details = { entry.operation }
        for _, field in ipairs({ 'comment', 'value' }) do
          if type(entry[field]) == 'string' then
            details[#details + 1] = field .. ': ' .. entry[field]
          end
        end
        for _, event in ipairs(entry.events) do
          if type(event.response) == 'string' then
            details[#details + 1] = 'Response: ' .. event.response
          end
        end
        if position and api.nvim_win_is_valid(doc.window) and api.nvim_win_get_buf(doc.window) == doc.buffer then
          for row = #doc.offsets, 1, -1 do
            if position > doc.offsets[row] or row == 1 then
              local column = math.max(0, position - doc.offsets[row] - 1)
              api.nvim_win_set_cursor(doc.window, { row, math.min(column, #doc.lines[row]) })
              break
            end
          end
        elseif not position then
          details[#details + 1] = 'No unique literal source match.'
        end
        vim.notify(table.concat(details, '\n'), vim.log.levels.INFO, { title = 'Markdown Annotation' })
      end)
    end)
  end)
end

return M
