local M = {}
local uv = vim.uv
local contract = require('markdown_annotation.contract')

local whitespace = {}
for _, codepoint in ipairs({ 9, 10, 11, 12, 13, 32, 0x85, 0xa0, 0x1680,
  0x2028, 0x2029, 0x202f, 0x205f, 0x3000 }) do
  whitespace[codepoint] = true
end
for codepoint = 0x2000, 0x200a do
  whitespace[codepoint] = true
end

local function blank_tail(text)
  for _, codepoint in ipairs(vim.fn.str2list(text)) do
    if not whitespace[codepoint] then
      return false
    end
  end
  return true
end

function M.split(source)
  local lines, offsets = {}, {}
  local offset = 1
  while offset <= #source do
    local ending = source:find('\n', offset, true)
    offsets[#lines + 1] = offset
    lines[#lines + 1] = ending and source:sub(offset, ending - 1):gsub('\r$', '')
      or source:sub(offset)
    offset = ending and ending + 1 or #source + 1
  end
  offsets[#lines + 1] = offset

  local fence, candidate
  local row = 1
  while row <= #lines do
    local line = lines[row]
    if candidate then
      if line:match('^[ \t]*```[ \t]*$') then
        if blank_tail(source:sub(offsets[row + 1])) then
          candidate.raw = source:sub(offsets[candidate.open + 1], offsets[row] - 1)
          candidate.close = row
          return source:sub(1, candidate.body_end), candidate
        end
        candidate = nil
      end
    else
      local indent, content = line:match('^( *)(.*)$')
      local run = content:match('^(`+)') or content:match('^(~+)')
      if fence then
        if #indent <= 3 and run and run:sub(1, 1) == fence:sub(1, 1)
          and #run >= #fence and content:sub(#run + 1):match('^[ \t]*$') then
          fence = nil
        end
      else
        if line:match('^[ \t]*%-%-%-[ \t]*$') then
          local start = offsets[row]
          local framing = source:sub(math.max(1, start - 4), start - 1):match('(\r?\n\r?\n)$')
          local open = row + 1
          while lines[open] and lines[open]:match('^[ \t]*$') do
            open = open + 1
          end
          if framing and lines[open] == '```json:annotation' then
            candidate = { open = open, body_end = start - #framing - 1 }
            row = open
          end
        end
        if #indent <= 3 and run and #run >= 3
          and (run:sub(1, 1) == '~' or not content:sub(#run + 1):find('`', 1, true)) then
          fence = run
        end
      end
    end
    row = row + 1
  end
  return source
end

local function decode(raw, label)
  local ok, payload = pcall(contract.parse, raw)
  if not ok then
    error(('Invalid annotation payload in %s: %s'):format(label, payload), 0)
  end
  return payload
end

function M.load(source, path)
  local body, embedded = M.split(source)
  local file, err, errno = io.open(path, 'rb')
  local sidecar
  if file then
    sidecar, err = file:read('*a')
    file:close()
  end
  if embedded then
    local payload = decode(embedded.raw, 'the Markdown buffer')
    if sidecar then
      local ok, secondary = pcall(decode, sidecar, path)
      if not ok or not vim.deep_equal(payload, secondary) then
        vim.notify('Using embedded annotations. The sidecar differs or is invalid.', vim.log.levels.WARN)
      end
    elseif errno ~= 2 and err then
      vim.notify('Using embedded annotations. Could not read the sidecar: ' .. err, vim.log.levels.WARN)
    end
    return body, payload, embedded, sidecar
  end
  if sidecar then
    return body, decode(sidecar, path), nil, sidecar
  end
  if errno ~= 2 and err then
    error(err, 0)
  end
  return body
end

local function check_sidecar(path, expected)
  local stat, err, code = uv.fs_lstat(path)
  if not stat and code ~= 'ENOENT' then error(err, 0) end
  local bytes
  if stat then
    if stat.type ~= 'file' then error('Expected a regular annotation file at ' .. path, 0) end
    local file = assert(io.open(path, 'rb'))
    local read_err
    bytes, read_err = file:read('*a')
    file:close()
    if not bytes then error(read_err, 0) end
  end
  if bytes ~= expected then error('Annotation sidecar changed since it was loaded', 0) end
  return stat
end

function M.write_sidecar(path, json, expected)
  local lock = path .. '.lock'
  local lockfd, lockerr = uv.fs_open(lock, 'wx', 384)
  if not lockfd then error('Could not acquire annotation lock: ' .. tostring(lockerr), 0) end
  local fd, temporary
  local ok, err = pcall(function()
    local stat = check_sidecar(path, expected)
    local handle, name = uv.fs_mkstemp(path .. '.XXXXXX')
    if not handle then error(name, 0) end
    fd, temporary = handle, name
    local data = json .. '\n'
    assert(uv.fs_write(fd, data, 0) == #data, 'Incomplete annotation write')
    if stat then assert(uv.fs_fchmod(fd, stat.mode % 512)) end
    assert(uv.fs_fsync(fd))
    assert(uv.fs_close(fd))
    fd = nil
    check_sidecar(path, expected)
    assert(uv.fs_rename(temporary, path))
    temporary = nil
  end)
  if fd then uv.fs_close(fd) end
  if temporary then uv.fs_unlink(temporary) end
  uv.fs_close(lockfd)
  uv.fs_unlink(lock)
  if not ok then error(err, 0) end
end

return M
