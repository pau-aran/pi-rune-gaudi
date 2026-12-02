--!strict
-- The Gaudi tab (`mock/index.html`, `panelHTML`): sections one under another, each a quiet
-- heading over its content, split by hairlines. Conexión shows the link to AutoCAD and the
-- active drawing, or how to connect while there is none.

local ui = require("@opencode/ui")
local machine = require("./machine")

local view = {}

export type Env = {
    I18n: I18nService,
    conn: machine.State,
    search: () -> (),
}

local HEADING = table.freeze({ size = 13, lineHeight = 19.5, color = "text-weak" } :: UiTextProps)
local STRONG = table.freeze(
    { size = 13, lineHeight = 19.5, weight = "medium" :: FontWeight, color = "text-strong", wrap = true } :: UiTextProps
)
local QUIET = table.freeze({ size = 12.5, lineHeight = 18, color = "text-weaker", wrap = true } :: UiTextProps)
local KEY = table.freeze({ size = 13, lineHeight = 19.5, color = "text-weaker", w = 104, noWrap = true } :: UiTextProps)
local VALUE = table.freeze({
    size = 13,
    lineHeight = 19.5,
    weight = "medium" :: FontWeight,
    color = "text-strong",
    truncate = true,
    shrink = true,
    minW = 0,
    selectable = true,
} :: UiTextProps)

local DOT: { [string]: Color } = {
    connected = "status-success",
    connecting = "status-warning",
    busy = "status-warning",
    error = "status-danger",
    disconnected = "text-weaker",
}

local function section(key: string, title: string, children: { UiNode }): UiNode
    return ui.col({ key = key, w = "full", py = 14, gap = 10 }, {
        ui.text(title, HEADING),
        ui.col({ w = "full", gap = 10 }, children),
    })
end

local function pair(key: string, name: string, value: string): UiNode
    return ui.row({ key = key, w = "full", gap = 12 }, { ui.text(name, KEY), ui.text(value, VALUE) })
end

-- The state dot and its line: what is connected, and how it stands.
local function headline(env: Env, kind: string, title: string, hint: string?): UiNode
    local lines = {
        ui.row({ w = "full", gap = 6, wrap = true }, {
            ui.text(title, STRONG),
            ui.text(env.I18n:T(`state.{kind}`), { size = 13, lineHeight = 19.5, color = DOT[kind] }),
        }),
    }
    if hint then
        table.insert(lines, ui.text(hint, QUIET))
    end
    return ui.row({ key = "gaudi-conn", w = "full", gap = 9, align = "start" }, {
        ui.box({ w = 8, h = 8, mt = 6, radius = 4, fill = DOT[kind] }),
        ui.col({ grow = 1, minW = 0, gap = 2 }, lines),
    })
end

local function howTo(v: View, env: Env): UiNode
    local I18n = env.I18n
    local steps: { UiNode } = {}
    for i = 1, 3 do
        table.insert(
            steps,
            ui.row({ key = `step-{i}`, w = "full", gap = 10, align = "start" }, {
                ui.box({ w = 20, h = 20, radius = 10, fill = "surface-2", center = true }, {
                    ui.text(tostring(i), { size = 11.5, weight = "semibold", color = "text-strong" }),
                }),
                ui.text(
                    I18n:T(`howto.{i}`),
                    { size = 13, lineHeight = 19.5, color = "text-weak", wrap = true, grow = 1, minW = 0 }
                ),
            })
        )
    end
    return section("gaudi-howto", I18n:T("section.howto"), {
        ui.col({ w = "full", gap = 10 }, steps),
        ui.button({
            key = "gaudi-search",
            text = I18n:T("action.search"),
            variant = "primary",
            w = "full",
            onPress = v:Handler(env.search),
        }),
        ui.text(I18n:T("howto.lt"), QUIET),
    })
end

local function connection(v: View, env: Env): { UiNode }
    local I18n = env.I18n
    local conn = env.conn
    local title = I18n:T("autocad")
    if conn.kind == "connected" then
        local status = conn.status
        local doc = machine.document(status)
        local kind = if status.busy then "busy" else "connected"
        local name = `AutoCAD {status.autocad}` .. (if doc then ` · {doc.name}` else "")
        local hint = if status.busy then I18n:T("hint.busy") elseif not doc then I18n:T("hint.noDocument") else nil
        local rows: { UiNode } = { headline(env, kind, name, hint) }
        if doc then
            local layout = if status.layout == "Model" then I18n:T("layout.model") else status.layout
            table.insert(
                rows,
                ui.col({ key = "gaudi-drawing", w = "full", gap = 4 }, {
                    pair("units", I18n:T("drawing.units"), status.units),
                    pair("layout", I18n:T("drawing.layout"), layout),
                    pair("addin", I18n:T("drawing.addin"), (string.gsub(conn.endpoint.url, "^%a+://", ""))),
                })
            )
        end
        return { section("gaudi-connection", I18n:T("section.connection"), rows) }
    elseif conn.kind == "connecting" then
        local hint = I18n:T("hint.connecting", { address = (string.gsub(conn.endpoint.url, "^%a+://", "")) })
        return {
            section("gaudi-connection", I18n:T("section.connection"), { headline(env, "connecting", title, hint) }),
        }
    elseif conn.kind == "error" then
        local hint = if I18n:Has(`error.{conn.code}`) then I18n:T(`error.{conn.code}`) else conn.message
        return {
            section("gaudi-connection", I18n:T("section.connection"), { headline(env, "error", title, hint) }),
            ui.divider(),
            howTo(v, env),
        }
    end
    return {
        section(
            "gaudi-connection",
            I18n:T("section.connection"),
            { headline(env, "disconnected", title, I18n:T("hint.disconnected")) }
        ),
        ui.divider(),
        howTo(v, env),
    }
end

function view.panel(v: View, env: Env): UiNode
    return ui.col({ key = "gaudi", w = "full", h = "full", scrollY = true, px = 14, pb = 16 }, connection(v, env))
end

return view
