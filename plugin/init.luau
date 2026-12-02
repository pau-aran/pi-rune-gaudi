--!strict
-- The Gaudi panel (`docs/plan.md` section 5): a client of the Gaudi add-in inside AutoCAD
-- (`docs/protocol.md`). It finds the add-in, asks its status over HTTP and follows its events
-- over a WebSocket; `machine` keeps where the link stands and this half runs its effects. The
-- Pi extension's `gaudi.turn` messages tie the add-in's batches to the session (`turns`).
-- Rune's image loader refuses loopback URLs, so AutoCAD's images come over `Http` instead and are
-- decoded here; the newest PICTURES stay.

local plugin = require("@opencode/plugin")
local discover = require("@self/discover")
local json = require("@self/json")
local machine = require("@self/machine")
local turns = require("@self/turns")
local view = require("@self/view")

local PICTURES = 24

return plugin.defineWindow(function(ctx)
    local App = ctx:GetService("App")
    local Http = ctx:GetService("Http")
    local I18n = ctx:GetService("I18n")
    local Images = ctx:GetService("Images")
    local Process = ctx:GetService("Process")
    local Server = ctx:GetService("Server")
    local Toast = ctx:GetService("Toast")
    local WebSocket = ctx:GetService("WebSocket")
    local changed = ctx:CreateSignal()
    local conn, start = machine.new()
    local socket: WebSocketHandle? = nil
    local log = turns.new()
    -- The image each batch shows, and the turn whose undo is running.
    local sides: { [number]: string } = {}
    local undoing: string? = nil
    -- Each image the add-in drew, decoded, by its URL; oldest first in `order`.
    local pictures: { [string]: ImageId } = {}
    local order: { string } = {}
    local dispatch: (event: machine.Event) -> ()

    -- One operation of the add-in: its result, or the protocol's error code and message
    -- (`unreachable` when nothing answered).
    local function request(
        endpoint: machine.Endpoint,
        op: string,
        body: { [string]: any }?,
        timeout: number?
    ): (any, string?, string?)
        local res = Http:FetchAsync({
            url = `{endpoint.url}/v1/{op}`,
            method = "POST",
            headers = { Authorization = `Bearer {endpoint.token}`, ["Content-Type"] = "application/json" },
            body = if body then nil else "{}",
            json = body,
            timeout = timeout or 15,
        })
        local answer = res.json
        if res.status == 0 then
            return nil, "unreachable", res.error
        elseif type(answer) == "table" and answer.ok == true and type(answer.result) == "table" then
            return answer.result, nil, nil
        elseif type(answer) == "table" and type(answer.error) == "table" then
            return nil, tostring(answer.error.code), tostring(answer.error.message)
        end
        return nil, "internal", res.error or res.text
    end

    local function fetchPicture(image: any)
        if type(image) ~= "table" or type(image.url) ~= "string" or pictures[image.url] then
            return
        end
        task.spawn(function()
            local res = Http:FetchAsync({ url = image.url, responseType = "bytes", timeout = 15 })
            local id = if res.ok and res.bytes then Images:FromEncoded(res.bytes) else nil
            if id == nil then
                return
            end
            pictures[image.url] = id
            table.insert(order, image.url)
            if #order > PICTURES then
                local oldest = table.remove(order, 1) :: string
                Images:Release(pictures[oldest])
                pictures[oldest] = nil
            end
            changed:Fire()
        end)
    end

    local function onEvent(attempt: number, event: any)
        if type(event) ~= "table" then
            return
        end
        if event.type == "status" and type(event.documents) == "table" then
            dispatch({ type = "status", attempt = attempt, status = event })
        elseif (event.type == "changes" or event.type == "undone") and type(event.turn) == "string" then
            turns.step(log, event)
            fetchPicture(event.before)
            fetchPicture(event.after)
            changed:Fire()
        elseif event.type == "snapshot" and type(event.image) == "table" then
            turns.step(log, event)
            fetchPicture(event.image)
            changed:Fire()
        end
    end

    Server:OnEvent("pi.message"):Connect(function(message)
        local data = message.data
        if type(data) ~= "table" or data.customType ~= "gaudi.turn" or type(data.details) ~= "table" then
            return
        end
        local details = data.details
        if type(data.sessionID) == "string" and type(details.turn) == "string" then
            turns.step(
                log,
                { type = "turn", session = data.sessionID, turn = details.turn, phase = tostring(details.phase) }
            )
            changed:Fire()
        end
    end)

    -- Runs an operation from a press; a failure shows as a toast titled `failed`.
    local function act(failed: string, op: string, body: { [string]: any }): any
        if conn.kind ~= "connected" then
            return nil
        end
        local result, code, message = request(conn.endpoint, op, body)
        if code then
            local why = if I18n:Has(`error.{code}`) then I18n:T(`error.{code}`) else message
            Toast:Error(I18n:T(failed), why)
        end
        return result
    end

    local function run(effect: machine.Effect)
        if effect.type == "discover" then
            task.spawn(function()
                local out = Process:RunAsync(discover.command(App.Platform))
                dispatch({ type = "discovered", attempt = effect.attempt, endpoint = discover.parse(out.stdout) })
            end)
        elseif effect.type == "probe" then
            task.spawn(function()
                local status, code, message = request(effect.endpoint, "status", nil, 5)
                if status and type(status.documents) ~= "table" then
                    status, code, message = nil, "internal", "status"
                end
                dispatch({ type = "probed", attempt = effect.attempt, status = status, code = code, message = message })
            end)
        elseif effect.type == "open" then
            local url = string.gsub(effect.endpoint.url, "^http", "ws")
            local ws = WebSocket:Connect(`{url}/v1/events?token={Server:EncodeUri(effect.endpoint.token)}`)
            socket = ws
            ws.Message:Connect(function(message)
                if message.text then
                    onEvent(effect.attempt, json.decode(message.text))
                end
            end)
            ws.Closed:Connect(function()
                dispatch({ type = "closed", attempt = effect.attempt })
            end)
            ws.Error:Connect(function()
                dispatch({ type = "closed", attempt = effect.attempt })
            end)
        elseif effect.type == "close" then
            local ws = socket
            socket = nil
            if ws then
                ws:Close()
            end
        elseif effect.type == "wait" then
            task.delay(machine.RETRY_S, function()
                dispatch({ type = "retry", attempt = effect.attempt })
            end)
        end
    end

    dispatch = function(event)
        local effects
        conn, effects = machine.step(conn, event)
        for _, effect in effects do
            run(effect)
        end
        changed:Fire()
    end

    ctx:AddPanel({
        id = "main",
        title = I18n:T("tab.title"),
        description = I18n:T("tab.description"),
        icon = "gaudi",
        first = true,
        render = function(v, props)
            local session = props.sessionId
            return v:Memo("gaudi-panel", `{changed:Version()}:{I18n:Locale().id}:{session}:{props.width}`, function()
                local turn, batches = turns.current(log, session)
                return view.panel(v, {
                    I18n = I18n,
                    conn = conn,
                    width = props.width,
                    turn = turn,
                    batches = batches,
                    sides = sides,
                    pictures = pictures,
                    snapshot = log.snapshots[session],
                    undoing = turn ~= nil and undoing == turn,
                    search = function()
                        dispatch({ type = "search" })
                    end,
                    show = function(handles)
                        act("failed.show", "show", { handles = handles, zoom = true, highlight = true })
                    end,
                    undo = function()
                        if turn == nil or undoing then
                            return
                        end
                        undoing = turn
                        changed:Fire()
                        act("failed.undo", "undo", { scope = "turn", turn = turn })
                        undoing = nil
                        changed:Fire()
                    end,
                    side = function(batch, side)
                        sides[batch] = side
                        changed:Fire()
                    end,
                })
            end)
        end,
    })

    ctx.Disposing:Connect(function()
        dispatch({ type = "disposed" })
    end)

    for _, effect in start do
        run(effect)
    end
end)
