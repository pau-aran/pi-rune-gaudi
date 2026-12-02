local t = require("./t")
local discover = require("../discover")

t.test("discover reads both variables from env output", function()
    local out = "PATH=/usr/bin\nGAUDI_ADDIN_URL=http://127.0.0.1:51234/\nGAUDI_ADDIN_TOKEN=gaudi-dev-token\n"
    t.eq(discover.parse(out), { url = "http://127.0.0.1:51234", token = "gaudi-dev-token" })
end)

t.test("discover reads PowerShell's CRLF lines", function()
    local out = "GAUDI_ADDIN_URL=http://127.0.0.1:9\r\nGAUDI_ADDIN_TOKEN=k\r\n"
    t.eq(discover.parse(out), { url = "http://127.0.0.1:9", token = "k" })
end)

t.test("discover needs both variables", function()
    t.eq(discover.parse("GAUDI_ADDIN_URL=http://127.0.0.1:9\n"), nil)
    t.eq(discover.parse("MY_GAUDI_ADDIN_URL=x\nGAUDI_ADDIN_TOKEN=k\n"), nil)
end)

t.test("discover reads the discovery file", function()
    local file = '{ "protocol": 1, "port": 51234, "token": "abc", "pid": 4242, "autocad": "2026" }\r\n'
    t.eq(discover.parse(file), { url = "http://127.0.0.1:51234", token = "abc" })
end)

t.test("discover refuses another protocol or a broken file", function()
    t.eq(discover.parse('{ "protocol": 2, "port": 51234, "token": "abc" }'), nil)
    t.eq(discover.parse('{ "protocol": 1, "token": "abc" }'), nil)
    t.eq(discover.parse(""), nil)
end)

return nil
