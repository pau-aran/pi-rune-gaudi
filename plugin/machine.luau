--!strict
-- The panel's link to the add-in (`docs/plan.md` section 5): desconectado, conectando, conectado
-- (with AutoCAD ocupado while the add-in says busy) and error. Each try is an attempt: it finds
-- the endpoint, asks `status` over HTTP, then opens the event socket. Answers of an older attempt
-- settle nothing. Without an add-in, or when it stops answering, it tries again after RETRY_S.

local discover = require("./discover")

local machine = {}

machine.RETRY_S = 5

export type Endpoint = discover.Endpoint

export type Document = { name: string, path: string, active: boolean, modified: boolean }
export type Status = { autocad: string, documents: { Document }, units: string, layout: string, busy: boolean }

export type State =
    -- Nothing found, or nothing answered; looking again.
    { kind: "disconnected", attempt: number }
    | { kind: "connecting", attempt: number, endpoint: Endpoint }
    | { kind: "connected", attempt: number, endpoint: Endpoint, status: Status }
    -- The add-in answered, but refused or made no sense; `code` is the protocol's error code.
    | { kind: "error", attempt: number, code: string, message: string }

export type Event =
    { type: "search" }
    | { type: "retry", attempt: number }
    | { type: "discovered", attempt: number, endpoint: Endpoint? }
    -- `status` when the add-in answered, else `code` (`unreachable` when nothing answered).
    | { type: "probed", attempt: number, status: Status?, code: string?, message: string? }
    | { type: "status", attempt: number, status: Status }
    | { type: "closed", attempt: number }
    | { type: "disposed" }

export type Effect =
    { type: "discover", attempt: number }
    | { type: "probe", attempt: number, endpoint: Endpoint }
    | { type: "open", attempt: number, endpoint: Endpoint }
    | { type: "close" }
    -- Sends `retry` with the attempt after RETRY_S.
    | { type: "wait", attempt: number }

function machine.new(): (State, { Effect })
    return { kind = "disconnected", attempt = 1 }, { { type = "discover", attempt = 1 } }
end

-- The active drawing, nil when none is open.
function machine.document(status: Status): Document?
    for _, doc in status.documents do
        if doc.active then
            return doc
        end
    end
    return nil
end

local function lost(state: State, effects: { Effect }): (State, { Effect })
    table.insert(effects, { type = "close" })
    table.insert(effects, { type = "wait", attempt = state.attempt })
    return { kind = "disconnected", attempt = state.attempt }, effects
end

function machine.step(state: State, event: Event): (State, { Effect })
    local effects: { Effect } = {}
    if event.type == "disposed" then
        table.insert(effects, { type = "close" })
        return state, effects
    end
    if event.type == "search" then
        local attempt = state.attempt + 1
        table.insert(effects, { type = "close" })
        table.insert(effects, { type = "discover", attempt = attempt })
        return { kind = "disconnected", attempt = attempt }, effects
    end
    if event.attempt ~= state.attempt then
        return state, effects
    end
    if event.type == "retry" then
        if state.kind == "disconnected" or state.kind == "error" then
            return machine.step(state, { type = "search" })
        end
    elseif event.type == "discovered" then
        if state.kind == "disconnected" and event.endpoint == nil then
            table.insert(effects, { type = "wait", attempt = state.attempt })
        elseif state.kind == "disconnected" and event.endpoint then
            table.insert(effects, { type = "probe", attempt = state.attempt, endpoint = event.endpoint })
            return { kind = "connecting", attempt = state.attempt, endpoint = event.endpoint }, effects
        end
    elseif event.type == "probed" then
        if state.kind ~= "connecting" then
            return state, effects
        elseif event.status then
            table.insert(effects, { type = "open", attempt = state.attempt, endpoint = state.endpoint })
            return { kind = "connected", attempt = state.attempt, endpoint = state.endpoint, status = event.status },
                effects
        elseif event.code == "unreachable" then
            return lost(state, effects)
        end
        table.insert(effects, { type = "wait", attempt = state.attempt })
        return {
            kind = "error",
            attempt = state.attempt,
            code = event.code or "internal",
            message = event.message or "",
        },
            effects
    elseif event.type == "status" then
        if state.kind == "connected" then
            return { kind = "connected", attempt = state.attempt, endpoint = state.endpoint, status = event.status },
                effects
        end
    elseif event.type == "closed" then
        if state.kind == "connected" or state.kind == "connecting" then
            return lost(state, effects)
        end
    end
    return state, effects
end

return machine
