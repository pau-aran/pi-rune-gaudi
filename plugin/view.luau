--!strict
-- The Gaudi tab (`mock/index.html`, `panelHTML`): sections one under another, each a quiet
-- heading over its content, split by hairlines. Conexión shows the link to AutoCAD and the
-- active drawing, or how to connect while there is none; Cambios de este turno, the agent's
-- batches of the session's latest turn, each with AutoCAD's before and after images; Instantánea,
-- the latest image the agent asked AutoCAD for.

local ui = require("@opencode/ui")
local machine = require("./machine")
local turns = require("./turns")

local view = {}

export type Env = {
    I18n: I18nService,
    conn: machine.State,
    -- The pane's width, for the images' height.
    width: number,
    -- The session's latest turn, its batches, and the image each batch shows (`before` or `after`).
    turn: string?,
    batches: { turns.Batch },
    sides: { [number]: string },
    -- The decoded images, by URL.
    pictures: { [string]: ImageId },
    -- The session's latest snapshot.
    snapshot: turns.Image?,
    undoing: boolean,
    search: () -> (),
    show: (handles: { string }) -> (),
    undo: () -> (),
    side: (batch: number, side: string) -> (),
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

local CARD = table.freeze(
    { w = "full", px = 10, py = 8, gap = 2, radius = 8, fill = "surface-1", border = "border-weak" } :: UiBoxProps
)
local HANDLE = table.freeze(
    { size = 11.5, lineHeight = 19.5, mono = true, color = "text-interactive", noWrap = true } :: UiTextProps
)

local function section(key: string, title: string, children: { UiNode }, count: number?): UiNode
    local head = { ui.text(title, HEADING) }
    if count then
        table.insert(head, ui.badge({ text = tostring(count) }))
    end
    return ui.col({ key = key, w = "full", py = 14, gap = 10 }, {
        ui.row({ w = "full", gap = 6, align = "center" }, head),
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

-- One change: its entity type and handle, its layer and what happened, and Mostrar en AutoCAD
-- unless it was deleted. A dimension also shows its measurement before and after.
local function change(v: View, env: Env, c: turns.Change): UiNode
    local I18n = env.I18n
    local what = I18n:T(`kind.{c.kind}`)
    if c.type == "dimension" and c.before and c.after and c.before.measurement ~= c.after.measurement then
        what = `{I18n:Number(c.before.measurement)} → {I18n:Number(c.after.measurement)}`
    end
    local lines = {
        ui.row({ w = "full", gap = 8 }, {
            ui.text(I18n:T(`type.{c.type}`), {
                size = 13,
                lineHeight = 19.5,
                weight = "medium",
                color = "text-strong",
                grow = 1,
                truncate = true,
                minW = 0,
            }),
            ui.text(c.handle, HANDLE),
        }),
        ui.text(`{c.layer} · {what}`, QUIET),
    }
    if c.kind ~= "deleted" then
        table.insert(
            lines,
            ui.row({ w = "full", justify = "end" }, {
                ui.button({
                    text = I18n:T("action.show"),
                    variant = "ghost",
                    size = "small",
                    onPress = v:Handler(function()
                        env.show({ c.handle })
                    end),
                }),
            })
        )
    end
    return ui.col(CARD, { key = `change-{c.handle}` }, lines)
end

-- An image AutoCAD drew, as wide as the pane and at most 260 high; `show` makes it a button.
local function picture(env: Env, key: string, image: turns.Image, show: UiHandler?): UiNode
    local w = env.width - 28
    local h = math.min(260, math.floor(w * image.height / image.width))
    return ui.box({
        key = key,
        role = if show then "button" else nil,
        label = if show then env.I18n:T("action.show") else nil,
        w = w,
        h = h,
        radius = 8,
        clip = true,
        border = "border-weak",
        onPress = show,
    }, {
        ui.image({ image = env.pictures[image.url], w = w, h = h, fit = "contain", placeholder = "surface-1" }),
    })
end

-- One batch: its number and label, Antes / Después over AutoCAD's image (a press shows the batch in
-- AutoCAD), and its changes.
local function batch(v: View, env: Env, b: turns.Batch): UiNode
    local I18n = env.I18n
    local side = env.sides[b.batch] or "after"
    local handles: { string } = {}
    for _, c in b.changes do
        if c.kind ~= "deleted" then
            table.insert(handles, c.handle)
        end
    end
    local rows: { UiNode } = {}
    local head = {
        ui.text(
            I18n:T("batch", { batch = b.batch, label = b.label }),
            { size = 13, lineHeight = 19.5, color = "text-base", grow = 1, minW = 0, truncate = true }
        ),
    }
    if b.before or b.after then
        for _, s in { "before", "after" } do
            table.insert(
                head,
                ui.button({
                    text = I18n:T(`side.{s}`),
                    size = "small",
                    variant = if side == s then "neutral" else "ghost",
                    onPress = v:Handler(function()
                        env.side(b.batch, s)
                    end),
                })
            )
        end
    end
    table.insert(rows, ui.row({ w = "full", gap = 6, align = "center" }, head))
    local image: turns.Image? = if side == "before" then b.before else b.after
    if image then
        table.insert(
            rows,
            picture(
                env,
                `image-{b.batch}-{side}`,
                image,
                v:Handler(function()
                    env.show(handles)
                end)
            )
        )
    end
    for _, c in b.changes do
        table.insert(rows, change(v, env, c))
    end
    return ui.col({ key = `batch-{b.batch}`, w = "full", gap = 6 }, rows)
end

local function changes(v: View, env: Env): UiNode
    local I18n = env.I18n
    local rows: { UiNode } = {}
    local count = 0
    for _, b in env.batches do
        if not b.undone then
            count += #b.changes
            table.insert(rows, batch(v, env, b))
        end
    end
    if #env.batches == 0 then
        table.insert(rows, ui.text(I18n:T("changes.none"), QUIET))
    elseif #rows == 0 then
        table.insert(rows, ui.text(I18n:T("changes.undone"), QUIET))
    else
        table.insert(
            rows,
            ui.button({
                key = "gaudi-undo",
                text = I18n:T("action.undo"),
                w = "full",
                loading = env.undoing,
                onPress = v:Handler(env.undo),
            })
        )
    end
    return section("gaudi-changes", I18n:T("section.changes"), rows, if count > 0 then count else nil)
end

local function snapshot(env: Env): UiNode
    local I18n = env.I18n
    local image = env.snapshot
    local body = if image then picture(env, `snapshot-{image.id}`, image) else ui.text(I18n:T("snapshot.none"), QUIET)
    return section("gaudi-snapshot", I18n:T("section.snapshot"), { body })
end

function view.panel(v: View, env: Env): UiNode
    local rows = connection(v, env)
    if env.conn.kind == "connected" and env.turn then
        table.insert(rows, ui.divider())
        table.insert(rows, changes(v, env))
    end
    if env.conn.kind == "connected" then
        table.insert(rows, ui.divider())
        table.insert(rows, snapshot(env))
    end
    return ui.col({ key = "gaudi", w = "full", h = "full", scrollY = true, px = 14, pb = 16 }, rows)
end

return view
