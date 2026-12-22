-- Payload rules from SPECIFICATION.md. Keep in step with simple-editor/contract.js.
-- tests/fixtures/payloads.json and sections.json run against both.
local M = {}

M.urn = 'urn:markdown-annotation:document-comments:'
M.version = '2.1.0'

local function string(value) return type(value) == 'string' end
local function nonempty(value) return string(value) and value ~= '' end
local function object(value) return type(value) == 'table' and not vim.islist(value) end
local function array(value) return type(value) == 'table' and vim.islist(value) end
local function author(value) return object(value) and nonempty(value.name) end
local function one_of(value, ...) return vim.tbl_contains({ ... }, value) end
local function uuid(value)
  return string(value) and #value == 36
    and value:match('^%x+%-%x%x%x%x%-%x%x%x%x%-%x%x%x%x%-%x+$') ~= nil and value:sub(9, 9) == '-'
end

function M.valid_utf8(text)
  local i = text:find('[\128-\255]')
  while i do
    local lead, second = text:byte(i, i + 1)
    local size = lead >= 0xC2 and lead <= 0xDF and 2 or lead >= 0xE0 and lead <= 0xEF and 3
      or lead >= 0xF0 and lead <= 0xF4 and 4
    if not size or #text < i + size - 1
      or text:sub(i + 1, i + size - 1):find('[^\128-\191]')
      or (lead == 0xE0 and second < 0xA0) or (lead == 0xED and second > 0x9F)
      or (lead == 0xF0 and second < 0x90) or (lead == 0xF4 and second > 0x8F) then
      return false
    end
    i = text:find('[\128-\255]', i + size)
  end
  return true
end

-- A string key that sorts by time, including fractional digits. Nil if invalid.
function M.instant(value)
  if not string(value) then return end
  local year, month, day, hour, minute, second, rest =
    value:match('^(%d%d%d%d)%-(%d%d)%-(%d%d)[Tt](%d%d):(%d%d):(%d%d)(.*)$')
  if not year then return end
  local fraction, zone = rest:match('^%.(%d+)(.+)$')
  zone = zone or rest
  local y, m, d = tonumber(year), tonumber(month), tonumber(day)
  local leap = y % 4 == 0 and (y % 100 ~= 0 or y % 400 == 0)
  local lengths = { 31, leap and 29 or 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31 }
  hour, minute, second = tonumber(hour), tonumber(minute), tonumber(second)
  if not lengths[m] or d < 1 or d > lengths[m] or hour > 23 or minute > 59 or second > 59 then return end
  local offset = 0
  if not zone:match('^[Zz]$') then
    local sign, h, min = zone:match('^([+-])(%d%d):(%d%d)$')
    if not sign or tonumber(h) > 23 or tonumber(min) > 59 then return end
    offset = (h * 3600 + min * 60) * (sign == '+' and 1 or -1)
  end
  if m <= 2 then y, m = y - 1, m + 12 end
  local days = 365 * y + math.floor(y / 4) - math.floor(y / 100) + math.floor(y / 400)
    + math.floor((153 * (m - 3) + 2) / 5) + d
  local seconds = days * 86400 + hour * 3600 + minute * 60 + second - offset
  return ('%014.0f.%s'):format(seconds + 1e6, ((fraction or ''):gsub('0+$', '')))
end

local function last_status(entry)
  for i = #entry.events, 1, -1 do
    if entry.events[i].type ~= 'replied' then return entry.events[i] end
  end
end

function M.status(entry)
  return last_status(entry).type
end

function M.label(entry)
  local event = last_status(entry)
  return event.outcome == 'declined' and 'declined' or event.type
end

-- Return nil for a valid payload, otherwise the first problem.
function M.validate(p)
  if not object(p) then return 'expected a payload object' end
  if not one_of(p.schemaVersion, '2.0.0', '2.1.0') then return 'unsupported schemaVersion' end
  local modern = p.schemaVersion == '2.1.0'
  local schema = p['$schema']
  if schema ~= nil and (not string(schema)
    or (modern and vim.startswith(schema, M.urn) and schema ~= M.urn .. p.schemaVersion)) then
    return 'invalid $schema'
  end
  local first, last = M.instant(p.createdAt), M.instant(p.updatedAt)
  if not first or not last or first > last then return 'invalid payload timestamps' end
  local editor = p.editor
  if editor ~= nil and (not author(editor) or (editor.version ~= nil and not nonempty(editor.version))
    or (editor.url ~= nil and not (string(editor.url) and editor.url:match('^%a[%w+.-]*:%S*$')))) then
    return 'invalid editor metadata'
  end
  if not array(p.entries) then return 'entries must be an array' end

  local ids, event_ids = {}, {}
  local function unique(set, id)
    if not uuid(id) or set[id:lower()] then return false end
    set[id:lower()] = true
    return true
  end
  local function check_selection(entry)
    local selection, operation = entry.selection, entry.operation
    if not object(selection) or not string(selection.text) then return 'invalid selection' end
    for _, key in ipairs({ 'prefix', 'suffix' }) do
      if (modern or selection[key] ~= nil) and not string(selection[key]) then return 'invalid or missing context' end
    end
    if selection.text == '' and (operation ~= 'add' or not string(selection.prefix) or not string(selection.suffix)
      or (selection.prefix ~= '' and selection.suffix ~= '')) then
      return 'invalid empty selection'
    end
    if selection.placement ~= nil and (operation ~= 'add' or not one_of(selection.placement, 'before', 'after')) then
      return 'invalid placement'
    end
    local revision = selection.revision
    if revision == nil then return end
    local function offset(value)
      return type(value) == 'number' and value >= 0 and value <= 9007199254740991 and value % 1 == 0
    end
    if not object(revision) or not string(revision.sha256) or #revision.sha256 ~= 64
      or revision.sha256:find('[^0-9a-f]') or not offset(revision.start) or not offset(revision['end'])
      or revision['end'] - revision.start ~= vim.str_utfindex(selection.text, 'utf-32') then
      return 'invalid revision'
    end
    if modern and revision.lineEndings ~= nil and (revision.lineEndings ~= 'lf'
      or (selection.text .. '\0' .. selection.prefix .. '\0' .. selection.suffix):find('\r\n', 1, true)) then
      return 'invalid revision line endings'
    end
  end
  local function check_entry(entry)
    if not object(entry) then return 'expected object' end
    if not unique(ids, entry.id) then return 'invalid or duplicate id' end
    local created = M.instant(entry.createdAt)
    if not created or created < first or created > last then return 'invalid creation time' end
    if modern and entry.author ~= nil and not author(entry.author) then return 'invalid author' end
    local operation = entry.operation
    if not one_of(operation, 'comment', 'add', 'delete', 'reword')
      or entry.kind ~= (operation == 'comment' and 'comment' or 'text-edit') then
      return 'invalid operation/kind'
    end
    if (operation == 'comment' or entry.comment ~= nil) and not nonempty(entry.comment) then return 'invalid comment' end
    if operation == 'add' or operation == 'reword' then
      if not (modern and nonempty or string)(entry.value) then return 'invalid value' end
    elseif entry.value ~= nil then
      return 'invalid value'
    end
    local section = entry.section
    if not object(section) or not string(section.heading) or (section.text ~= nil and not string(section.text)) then
      return 'invalid section'
    end
    local problem = check_selection(entry)
    if problem then return problem end
    if not array(entry.events) or #entry.events == 0 then return 'missing events' end
    local previous, state = created, nil
    for i, event in ipairs(entry.events) do
      if not object(event) then return 'invalid event ' .. i end
      local kind, time = event.type, M.instant(event.timestamp)
      local active = one_of(state, 'created', 'submitted', 'unmatched')
      local allowed
      if i == 1 then
        allowed = kind == 'created' and time == created
      else
        allowed = state ~= 'deleted' and (kind == 'deleted'
          or (kind == 'submitted' and one_of(state, 'created', 'addressed'))
          or (kind == 'unmatched' and active and state ~= 'unmatched') or (kind == 'addressed' and active)
          or (modern and kind == 'replied' and nonempty(event.response)))
      end
      if not allowed or not unique(event_ids, event.eventId) or not time or time < previous or time > last
        or (event.response ~= nil and not string(event.response))
        or (modern and event.author ~= nil and not author(event.author))
        or (modern and event.outcome ~= nil
          and (kind ~= 'addressed' or not one_of(event.outcome, 'completed', 'declined'))) then
        return 'invalid event ' .. i
      end
      if kind ~= 'replied' then state = kind end
      previous = time
    end
  end
  for i, entry in ipairs(p.entries) do
    local problem = check_entry(entry)
    if problem then return ('entry %d: %s'):format(i, problem) end
  end
  if modern then
    for i, entry in ipairs(p.entries) do
      local target = entry.supersedes
      if target ~= nil and (not uuid(target) or not ids[target:lower()] or target:lower() == entry.id:lower()) then
        return ('entry %d: supersedes must identify another entry'):format(i)
      end
    end
  end
end

-- Digits and exponent of a number, so that equal spellings compare equal.
local function decimal(token)
  local mantissa, power = token:lower():match('^([^e]+)e?(.*)$')
  local whole, fraction = mantissa:match('^%-?(%d+)%.?(%d*)$')
  local digits = (whole .. fraction):gsub('^0+', '')
  if digits == '' then return '0' end
  local significant = digits:gsub('0+$', '')
  local exponent = (tonumber(power) or 0) + #digits - #significant - #fraction
  return (token:sub(1, 1) == '-' and '-' or '') .. significant .. 'e' .. exponent
end

-- vim.json.decode accepts more than JSON and keeps one of several duplicate names.
local function scan(text)
  local at = 1
  local function fail(message) error(message .. ' at byte ' .. at, 0) end
  local function space() at = text:find('[^ \t\r\n]', at) or #text + 1 end
  local function take(char)
    space()
    if text:sub(at, at) ~= char then return false end
    at = at + 1
    return true
  end
  local function read_string()
    local start = at
    at = at + 1
    while true do
      at = text:find('["\\%c]', at) or #text + 1
      local char = text:sub(at, at)
      if char == '"' then break end
      if char == '\127' then
        at = at + 1
      elseif char ~= '\\' then
        fail('Invalid string')
      elseif text:sub(at + 1, at + 1) == 'u' then
        local code = tonumber(text:match('^\\u(%x%x%x%x)', at) or fail('Invalid escape'), 16)
        at = at + 6
        if code >= 0xD800 and code <= 0xDFFF then
          if code > 0xDBFF or not text:match('^\\u[Dd][C-Fc-f]%x%x', at) then fail('Unpaired Unicode surrogate') end
          at = at + 6
        end
      elseif text:match('^\\["\\/bfnrt]', at) then
        at = at + 2
      else
        fail('Invalid escape')
      end
    end
    at = at + 1
    return vim.json.decode(text:sub(start, at - 1))
  end
  local function value()
    space()
    local char = text:sub(at, at)
    if char == '{' then
      at = at + 1
      local names = {}
      if take('}') then return end
      repeat
        space()
        if text:sub(at, at) ~= '"' then fail('Expected a member name') end
        local name = read_string()
        if names[name] then fail('Duplicate JSON key ' .. name) end
        names[name] = true
        if not take(':') then fail('Expected a colon') end
        value()
      until not take(',')
      if not take('}') then fail('Expected a closing brace') end
    elseif char == '[' then
      at = at + 1
      if take(']') then return end
      repeat value() until not take(',')
      if not take(']') then fail('Expected a closing bracket') end
    elseif char == '"' then
      read_string()
    else
      local token = text:match('^[%w+.-]+', at) or fail('Expected a value')
      if token ~= 'true' and token ~= 'false' and token ~= 'null' then
        local whole, rest = token:match('^%-?(%d+)(.*)$')
        if rest and rest:sub(1, 1) == '.' then rest = rest:match('^%.%d+(.*)$') end
        if not whole or whole:match('^0%d') or not rest or not (rest == '' or rest:match('^[eE][+-]?%d+$')) then
          fail('Invalid value')
        end
        local ok, written = pcall(vim.json.encode, tonumber(token))
        if not ok or decimal(token) ~= decimal(written) then
          fail('Number cannot be saved without loss')
        end
      end
      at = at + #token
    end
  end
  value()
  space()
  if at <= #text then fail('Unexpected text') end
end

function M.parse(text)
  if not M.valid_utf8(text) then error('Invalid UTF-8', 0) end
  scan(text)
  local payload = vim.json.decode(text)
  local problem = M.validate(payload)
  if problem then error(problem, 0) end
  return payload
end

-- Section 6.2.1 headings. Regions are half-open zero-based byte ranges.
function M.headings(body)
  local found, stack, lines = {}, {}, {}
  local offset = vim.startswith(body, '\239\187\191') and 3 or 0
  while offset <= #body do
    local ending = body:find('\n', offset + 1, true)
    local line = body:sub(offset + 1, ending and ending - 1 or #body)
    if ending then line = line:gsub('\r$', '') end
    lines[#lines + 1] = { start = offset, text = line }
    offset = ending or #body + 1
  end
  local fence
  local row = 1
  while row <= #lines do
    local line = lines[row].text
    local indent, content = line:match('^( *)(.*)$')
    local run = #indent <= 3 and (content:match('^(`+)') or content:match('^(~+)')) or nil
    if fence then
      if run and run:sub(1, 1) == fence:sub(1, 1) and #run >= #fence
        and content:sub(#run + 1):match('^[ \t]*$') then
        fence = nil
      end
    elseif run and #run >= 3 and (run:sub(1, 1) == '~' or not content:sub(#run + 1):find('`', 1, true)) then
      fence = run
    else
      local marks, rest = content:match('^(#+)(.*)$')
      local level, name
      local atx = #indent <= 3 and marks and #marks <= 6 and (rest == '' or rest:match('^[ \t]'))
      if atx then
        level, name = #marks, (rest:gsub('[ \t]+#+[ \t]*$', ''))
      elseif #indent <= 3 and line:find('[^ \t]') and lines[row + 1] then
        local below = lines[row + 1].text:gsub('\r$', '')
        local underline = below:match('^ ? ? ?(=+)[ \t]*$') or below:match('^ ? ? ?(%-+)[ \t]*$')
        if underline then
          level, name = underline:sub(1, 1) == '=' and 1 or 2, line
        end
      end
      name = name and name:gsub('^[ \t]+', ''):gsub('[ \t]+$', '') or ''
      if name ~= '' then found[#found + 1] = { start = lines[row].start, level = level, name = name } end
      if level and not atx then row = row + 1 end
    end
    row = row + 1
  end
  for _, heading in ipairs(found) do
    while #stack > 0 and stack[#stack].level >= heading.level do
      table.remove(stack).finish = heading.start
    end
    stack[#stack + 1] = heading
  end
  for _, heading in ipairs(stack) do heading.finish = #body end
  return found
end

-- The innermost heading region that holds the whole range, or an empty string.
function M.heading_for(body, first, last)
  local name = ''
  for _, heading in ipairs(M.headings(body)) do
    if heading.start <= first and heading.finish >= last then name = heading.name end
  end
  return name
end

return M
