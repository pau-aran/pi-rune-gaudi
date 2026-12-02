--!strict
-- JSON text to Luau values, for what the host does not decode: the add-in's WebSocket frames and
-- its discovery file. `null` reads as nil, as the host's own decoder reads it.

local json = {}

local ESCAPES = { ['"'] = '"', ["\\"] = "\\", ["/"] = "/", b = "\b", f = "\f", n = "\n", r = "\r", t = "\t" }

local function skip(s: string, i: number): number
    return (string.find(s, "[^ \t\r\n]", i) or #s + 1)
end

local value: (s: string, i: number) -> (any, number)

local function str(s: string, i: number): (string, number)
    local parts = {}
    i += 1
    while true do
        local stop = string.find(s, '["\\]', i)
        assert(stop, "unterminated string")
        table.insert(parts, string.sub(s, i, stop - 1))
        if string.sub(s, stop, stop) == '"' then
            return table.concat(parts), stop + 1
        end
        local c = string.sub(s, stop + 1, stop + 1)
        if c == "u" then
            local code = tonumber(string.sub(s, stop + 2, stop + 5), 16)
            assert(code, "bad \\u escape")
            i = stop + 6
            -- A surrogate pair: the low half follows as its own escape.
            if code >= 0xD800 and code <= 0xDBFF and string.sub(s, i, i + 1) == "\\u" then
                local low = tonumber(string.sub(s, i + 2, i + 5), 16) or 0
                code = 0x10000 + (code - 0xD800) * 0x400 + (low - 0xDC00)
                i += 6
            end
            table.insert(parts, utf8.char(code))
        else
            local e = ESCAPES[c]
            assert(e, "bad escape")
            table.insert(parts, e)
            i = stop + 2
        end
    end
end

local function list(s: string, i: number): ({ any }, number)
    local out = {}
    i = skip(s, i + 1)
    if string.sub(s, i, i) == "]" then
        return out, i + 1
    end
    while true do
        local v
        v, i = value(s, i)
        out[#out + 1] = v
        i = skip(s, i)
        local c = string.sub(s, i, i)
        if c == "]" then
            return out, i + 1
        end
        assert(c == ",", "expected , or ]")
        i = skip(s, i + 1)
    end
end

local function object(s: string, i: number): ({ [string]: any }, number)
    local out = {}
    i = skip(s, i + 1)
    if string.sub(s, i, i) == "}" then
        return out, i + 1
    end
    while true do
        assert(string.sub(s, i, i) == '"', "expected a key")
        local k, v
        k, i = str(s, i)
        i = skip(s, i)
        assert(string.sub(s, i, i) == ":", "expected :")
        v, i = value(s, skip(s, i + 1))
        out[k] = v
        i = skip(s, i)
        local c = string.sub(s, i, i)
        if c == "}" then
            return out, i + 1
        end
        assert(c == ",", "expected , or }")
        i = skip(s, i + 1)
    end
end

value = function(s: string, i: number): (any, number)
    local c = string.sub(s, i, i)
    if c == "{" then
        return object(s, i)
    elseif c == "[" then
        return list(s, i)
    elseif c == '"' then
        return str(s, i)
    elseif string.sub(s, i, i + 3) == "true" then
        return true, i + 4
    elseif string.sub(s, i, i + 4) == "false" then
        return false, i + 5
    elseif string.sub(s, i, i + 3) == "null" then
        return nil, i + 4
    end
    local num = string.match(s, "^-?%d+%.?%d*[eE]?[-+]?%d*", i)
    assert(num and #num > 0, "unexpected character")
    return assert(tonumber(num), "bad number"), i + #num
end

-- The value in `text`, or nil when it is no JSON.
function json.decode(text: string): any
    local ok, result = pcall(function()
        local v, i = value(text, skip(text, 1))
        assert(skip(text, i) > #text, "trailing characters")
        return v
    end)
    return if ok then result else nil
end

return json
