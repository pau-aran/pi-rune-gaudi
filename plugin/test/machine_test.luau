local t = require("./t")
local machine = require("../machine")

local ENDPOINT = { url = "http://127.0.0.1:51234", token = "k" }
local STATUS = {
    autocad = "2026",
    documents = { { name = "a.dwg", path = "C:\\a.dwg", active = true, modified = false } },
    units = "mm",
    layout = "Model",
    busy = false,
}

local function connected()
    local s = machine.new()
    s = machine.step(s, { type = "discovered", attempt = 1, endpoint = ENDPOINT })
    return (machine.step(s, { type = "probed", attempt = 1, status = STATUS }))
end

t.test("machine starts disconnected and looks for the add-in", function()
    local s, fx = machine.new()
    t.eq(s, { kind = "disconnected", attempt = 1 })
    t.eq(fx, { { type = "discover", attempt = 1 } })
end)

t.test("machine waits and looks again when no add-in is found", function()
    local s, fx = machine.step(machine.new(), { type = "discovered", attempt = 1 })
    t.eq(s, { kind = "disconnected", attempt = 1 })
    t.eq(fx, { { type = "wait", attempt = 1 } })
    s, fx = machine.step(s, { type = "retry", attempt = 1 })
    t.eq(s, { kind = "disconnected", attempt = 2 })
    t.eq(fx, { { type = "close" }, { type = "discover", attempt = 2 } })
end)

t.test("machine connects: discover, probe status, open the socket", function()
    local s, fx = machine.step(machine.new(), { type = "discovered", attempt = 1, endpoint = ENDPOINT })
    t.eq(s, { kind = "connecting", attempt = 1, endpoint = ENDPOINT })
    t.eq(fx, { { type = "probe", attempt = 1, endpoint = ENDPOINT } })
    s, fx = machine.step(s, { type = "probed", attempt = 1, status = STATUS })
    t.eq(s, { kind = "connected", attempt = 1, endpoint = ENDPOINT, status = STATUS })
    t.eq(fx, { { type = "open", attempt = 1, endpoint = ENDPOINT } })
end)

t.test("machine follows status events, busy included", function()
    local busy = table.clone(STATUS)
    busy.busy = true
    local s = machine.step(connected(), { type = "status", attempt = 1, status = busy })
    t.eq(s.kind, "connected")
    t.eq((s :: any).status.busy, true)
end)

t.test("machine shows an error when the add-in refuses, and tries again", function()
    local s = machine.step(machine.new(), { type = "discovered", attempt = 1, endpoint = ENDPOINT })
    local fx
    s, fx = machine.step(s, { type = "probed", attempt = 1, code = "unauthorized", message = "bad token" })
    t.eq(s, { kind = "error", attempt = 1, code = "unauthorized", message = "bad token" })
    t.eq(fx, { { type = "wait", attempt = 1 } })
    s, fx = machine.step(s, { type = "retry", attempt = 1 })
    t.eq(s, { kind = "disconnected", attempt = 2 })
end)

t.test("machine is disconnected when nothing answers the probe", function()
    local s = machine.step(machine.new(), { type = "discovered", attempt = 1, endpoint = ENDPOINT })
    local fx
    s, fx = machine.step(s, { type = "probed", attempt = 1, code = "unreachable" })
    t.eq(s, { kind = "disconnected", attempt = 1 })
    t.eq(fx, { { type = "close" }, { type = "wait", attempt = 1 } })
end)

t.test("machine goes back to disconnected when the socket closes, once", function()
    local s, fx = machine.step(connected(), { type = "closed", attempt = 1 })
    t.eq(s, { kind = "disconnected", attempt = 1 })
    t.eq(fx, { { type = "close" }, { type = "wait", attempt = 1 } })
    s, fx = machine.step(s, { type = "closed", attempt = 1 })
    t.eq(fx, {})
end)

t.test("machine ignores answers of an older attempt", function()
    local s = machine.step(connected(), { type = "search" })
    t.eq(s, { kind = "disconnected", attempt = 2 })
    local fx
    s, fx = machine.step(s, { type = "closed", attempt = 1 })
    t.eq(s, { kind = "disconnected", attempt = 2 })
    t.eq(fx, {})
    s = machine.step(s, { type = "discovered", attempt = 1, endpoint = ENDPOINT })
    t.eq(s.kind, "disconnected")
    s = machine.step(s, { type = "retry", attempt = 1 })
    t.eq(s.attempt, 2)
end)

t.test("machine names the active drawing", function()
    t.eq(machine.document(STATUS), STATUS.documents[1])
    t.eq(machine.document({ autocad = "2026", documents = {}, units = "", layout = "", busy = false }), nil)
end)

return nil
