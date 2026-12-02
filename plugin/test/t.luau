-- A small test runner for the plugin's modules that need no host: `luau plugin/test/run.luau`.

local t = {}

local failures = 0
local count = 0

local function show(v: any): string
    if type(v) ~= "table" then
        return if type(v) == "string" then string.format("%q", v) else tostring(v)
    end
    local keys = {}
    for k in v do
        table.insert(keys, k)
    end
    table.sort(keys, function(a, b)
        return tostring(a) < tostring(b)
    end)
    local parts = {}
    for _, k in keys do
        table.insert(parts, `{k}={show(v[k])}`)
    end
    return "{" .. table.concat(parts, ", ") .. "}"
end

function t.test(name: string, fn: () -> ())
    count += 1
    local ok, err = pcall(fn :: any)
    if not ok then
        failures += 1
        print(`FAIL {name}\n  {err}`)
    end
end

-- Deep equality, shown as sorted text.
function t.eq(actual: any, expected: any)
    local a, e = show(actual), show(expected)
    if a ~= e then
        error(`\n  expected {e}\n  actual   {a}`, 2)
    end
end

function t.finish()
    print(`{count - failures}/{count} passed`)
    if failures > 0 then
        error("tests failed", 0)
    end
end

return t
