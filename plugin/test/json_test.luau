local t = require("./t")
local json = require("../json")

t.test("json decodes an add-in event", function()
    t.eq(
        json.decode('{"type":"status","documents":[{"name":"a.dwg","active":true}],"busy":false,"units":"mm"}'),
        { type = "status", documents = { { name = "a.dwg", active = true } }, busy = false, units = "mm" }
    )
end)

t.test("json decodes numbers, escapes and null", function()
    t.eq(json.decode("[-1.5e2, 0, 12]"), { -150, 0, 12 })
    t.eq(json.decode('"a\\"b\\\\c\\n\\u00f1\\ud83d\\ude00"'), 'a"b\\c\nñ😀')
    t.eq(json.decode('{"before":null,"x":1}'), { x = 1 })
    t.eq(json.decode(" { } "), {})
end)

t.test("json gives nil for what is no JSON", function()
    t.eq(json.decode(""), nil)
    t.eq(json.decode("{"), nil)
    t.eq(json.decode('{"a":1} x'), nil)
    t.eq(json.decode("GAUDI_ADDIN_URL=http://x"), nil)
end)

return nil
