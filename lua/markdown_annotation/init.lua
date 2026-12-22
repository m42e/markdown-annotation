local M = {}
local api = vim.api
local storage = require('markdown_annotation.storage')
local contract = require('markdown_annotation.contract')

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

local function to_lf(text)
  return (text:gsub('\r\n', '\n'))
end

-- Payloads before 2.1.0 describe the original line endings.
local function make_selection(body, first, last, use_lf)
  if use_lf then
    first, last, body = #to_lf(body:sub(1, first)), #to_lf(body:sub(1, last)), to_lf(body)
  end
  local start = codepoints(body, first)
  local finish = codepoints(body, last)
  local prefix = byte_offset(body, math.max(0, start - 64))
  local suffix = byte_offset(body, math.min(codepoints(body), finish + 64))
  return {
    text = body:sub(first + 1, last),
    prefix = body:sub(prefix + 1, first),
    suffix = body:sub(last + 1, suffix),
    revision = { sha256 = vim.fn.sha256(body), start = start, ['end'] = finish,
      lineEndings = use_lf and 'lf' or nil },
  }
end

-- Another writer's clock may be ahead. Never move review time backward.
local function review_time(payload)
  local now = os.date('!%Y-%m-%dT%H:%M:%SZ')
  if not payload then return now end
  local latest = contract.instant(payload.updatedAt)
  if latest > contract.instant(os.date('!%Y-%m-%dT%H:%M:%SZ', os.time() + 300)) then
    vim.notify('Review timestamps are ahead of this clock.', vim.log.levels.WARN)
  end
  return latest > contract.instant(now) and payload.updatedAt or now
end

-- Validate the whole review before it replaces the stored one.
local function commit(doc, body, payload, embedded, original, action)
  payload.editor = { name = 'Markdown Annotation for Neovim' }
  local problem = contract.validate(payload)
  if problem then error('Could not save the review: ' .. problem, 0) end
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
    vim.notify(action .. ' Write the Markdown buffer to save the embedded review.')
  else
    storage.write_sidecar(doc.path, json, original)
    vim.notify(action .. ' Saved to ' .. vim.fn.fnamemodify(doc.path, ':t') .. '.')
  end
end

local function save(doc, first, last, choice, input)
  check_snapshot(doc)
  local body, payload, embedded, original = storage.load(doc.source, doc.path)
  if first >= last or last > #body then
    error('Select nonempty text in the Markdown body.', 0)
  end
  local now = review_time(payload)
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
    section = { heading = contract.heading_for(body, first, last) },
    selection = make_selection(body, first, last, payload.schemaVersion == '2.1.0'),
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
  commit(doc, body, payload, embedded, original, 'Added an annotation.')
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
        if choice.operation ~= 'delete' and input == '' then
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

local function in_section(body, section, first, last)
  if section.heading == '' then return true end
  local function normalize(text) return (text:gsub('%s+', ' ')) end
  for _, heading in ipairs(contract.headings(body)) do
    if normalize(heading.name) == normalize(section.heading)
      and heading.start <= first and heading.finish >= last then
      return true
    end
  end
  return false
end

-- Find the only place where text sits between its recorded contexts.
local function find_unique(body, prefix, text, suffix)
  local pattern = (prefix or '') .. text .. (suffix or '')
  if pattern == '' then
    return body == '' and prefix == '' and suffix == '' and 1 or nil
  end
  local result
  local first, last = body:find(pattern, 1, true)
  while first do
    if (prefix ~= '' or first == 1) and (suffix ~= '' or last == #body) then
      if result then return end
      result = first + #(prefix or '')
    end
    first, last = body:find(pattern, first + 1, true)
  end
  return result
end

-- Return a one-based position and how certain it is. This plugin finds literal
-- text only. Use the browser editor or review.cjs for approximate matches.
local function find_selection(body, entry)
  local selection = entry.selection
  local text, prefix, suffix, revision = selection.text, selection.prefix, selection.suffix, selection.revision
  if revision and prefix and suffix and revision.sha256 == vim.fn.sha256(body)
    and revision['end'] <= codepoints(body) then
    local first, last = byte_offset(body, revision.start), byte_offset(body, revision['end'])
    if body:sub(first + 1, last) == text and first >= #prefix
      and body:sub(first - #prefix + 1, first) == prefix and body:sub(last + 1, last + #suffix) == suffix
      and (prefix ~= '' or first == 0) and (suffix ~= '' or last == #body) then
      if in_section(body, entry.section, first, last) then
        return first + 1, 'Location verified.'
      end
      return first + 1, 'Found outside its recorded section. Review the location before editing.'
    end
  end
  local source = find_unique(body, prefix, text, suffix)
  if entry.operation ~= 'comment' and prefix and suffix then
    local value = entry.operation == 'delete' and '' or entry.value
    local before = selection.placement == 'before'
    local add = entry.operation == 'add'
    local done = find_unique(body, prefix .. (add and not before and text or ''), value,
      (add and before and text or '') .. suffix)
    if done and source then return nil, 'Both the original and the suggested text are present. Review them by hand.' end
    if done then return done, 'The suggested change seems to be in place already. Do not apply it again.' end
  end
  if source then
    return source, 'Matched by its text. Review the location before editing.'
  end
  return nil, 'No unique literal source match.'
end

local function locate(source, entry)
  local use_lf = entry.selection.revision and entry.selection.revision.lineEndings == 'lf'
  local body = use_lf and to_lf(source) or source
  if use_lf and type(entry.value) == 'string' then
    entry = vim.tbl_extend('force', entry, { value = to_lf(entry.value) })
  end
  local position, note = find_selection(body, entry)
  if not position or body == source then
    return position, note
  end
  -- Each LF before the match was CRLF or LF in the source. Walk both together.
  local original = 1
  for i = 1, position - 1 do
    original = original + (body:sub(i, i) == '\n' and source:sub(original, original) == '\r' and 2 or 1)
  end
  return original, note
end

local function describe(entry)
  local label = entry.selection.text:gsub('%s+', ' ')
  return ('[%s] %s: %s'):format(contract.label(entry), entry.operation, vim.fn.strcharpart(label, 0, 80))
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
      format_item = describe,
    }, function(entry)
      if not entry then
        return
      end
      report(function()
        check_snapshot(doc)
        local position, note = locate(body, entry)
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
        end
        local status = contract.status(entry)
        if not position or (status ~= 'addressed' and status ~= 'deleted') then
          details[#details + 1] = note
        end
        vim.notify(table.concat(details, '\n'), vim.log.levels.INFO, { title = 'Markdown Annotation' })
      end)
    end)
  end)
end

local actions = {
  { label = 'Reply', type = 'replied', prompt = 'Reply: ' },
  { label = 'Addressed', type = 'addressed', outcome = 'completed', prompt = 'Response (optional): ' },
  { label = 'Decline', type = 'addressed', outcome = 'declined', prompt = 'Reason (optional): ' },
  { label = 'Reopen', type = 'submitted', prompt = 'Response (optional): ' },
  { label = 'Delete', type = 'deleted', prompt = 'Reason (optional): ' },
}

local function append_event(doc, id, action, response)
  check_snapshot(doc)
  local body, payload, embedded, original = storage.load(doc.source, doc.path)
  local entry
  for _, candidate in ipairs(payload and payload.entries or {}) do
    if candidate.id == id then entry = candidate end
  end
  if not entry then error('The annotation is no longer in the review.', 0) end
  -- Replies and declined requests need 2.1.0. Commit rejects an incompatible review.
  if action.type == 'replied' or action.outcome == 'declined' then
    payload.schemaVersion = contract.version
    payload['$schema'] = contract.urn .. contract.version
  end
  local now = review_time(payload)
  local event = { eventId = uuid(), type = action.type, timestamp = now }
  if payload.schemaVersion == contract.version then event.outcome = action.outcome end
  if response ~= '' then event.response = response end
  table.insert(entry.events, event)
  payload.updatedAt = now
  commit(doc, body, payload, embedded, original, 'Updated the annotation.')
end

function M.update()
  report(function()
    local doc = snapshot()
    local _, payload = storage.load(doc.source, doc.path)
    local entries = vim.tbl_filter(function(entry)
      return contract.status(entry) ~= 'deleted'
    end, payload and payload.entries or {})
    if #entries == 0 then
      vim.notify('No Markdown annotations to update.')
      return
    end
    vim.ui.select(entries, { prompt = 'Update annotation', format_item = describe }, function(entry)
      if not entry then return end
      local addressed = contract.status(entry) == 'addressed'
      local available = vim.tbl_filter(function(action)
        if action.type == 'addressed' then return not addressed end
        return action.type ~= 'submitted' or addressed
      end, actions)
      vim.ui.select(available, {
        prompt = 'Action',
        format_item = function(action) return action.label end,
      }, function(action)
        if not action then return end
        vim.ui.input({ prompt = action.prompt }, function(input)
          if input == nil then return end
          report(function()
            if action.type == 'replied' and input == '' then error('Enter a reply.', 0) end
            append_event(doc, entry.id, action, input)
          end)
        end)
      end)
    end)
  end)
end

function M.finalize(target)
  report(function()
    local doc = snapshot()
    local body, payload = storage.load(doc.source, doc.path)
    if select(2, storage.split(body)) then
      error('Removing this review would expose an earlier embedded block.', 0)
    end
    local name = api.nvim_buf_get_name(doc.buffer)
    local path = target ~= '' and vim.fn.fnamemodify(target, ':p')
      or vim.fn.fnamemodify(name, ':r') .. '.clean.' .. vim.fn.fnamemodify(name, ':e')
    -- 'wx' never replaces an existing file, including the review itself.
    local fd, err = vim.uv.fs_open(path, 'wx', 420)
    if not fd then error('Could not create the copy: ' .. err, 0) end
    local written, write_err = vim.uv.fs_write(fd, body, 0)
    vim.uv.fs_close(fd)
    if written ~= #body then
      vim.uv.fs_unlink(path)
      error('Could not write the copy: ' .. tostring(write_err), 0)
    end
    local open = 0
    for _, entry in ipairs(payload and payload.entries or {}) do
      local status = contract.status(entry)
      if status ~= 'addressed' and status ~= 'deleted' then open = open + 1 end
    end
    vim.notify('Saved a copy without annotations to ' .. path .. '.'
      .. (open > 0 and (' It leaves out %d open request(s).'):format(open) or ''),
      open > 0 and vim.log.levels.WARN or vim.log.levels.INFO)
  end)
end

return M
