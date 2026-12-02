--!strict
-- The agent's changes per session (`docs/plan.md` section 5, "Changes this turn"). The Pi
-- extension marks each turn with a `gaudi.turn` message (`pi.message`, `details` `{ phase, turn }`),
-- which ties the turn id to its session; the add-in's `changes` and `undone` events carry the same
-- turn id. Each session keeps only its latest turn's batches, and the latest snapshot the agent
-- took in any of its turns. The add-in's events and the extension's messages come on different
-- connections, so a turn's batches and snapshot can come before its mark: they wait for it, but
-- only the latest such turn's.

local turns = {}

export type Image = { id: string, url: string, window: { number }, width: number, height: number }
export type Change = { kind: string, handle: string, type: string, layer: string, before: any?, after: any? }
export type Batch =
    { batch: number, label: string, changes: { Change }, before: Image?, after: Image?, undone: boolean }

export type State = {
    -- Each session's latest turn.
    current: { [string]: string },
    -- The session of each turn the extension marked.
    sessions: { [string]: string },
    -- Each current turn's batches, and those of the latest turn not marked yet, oldest first.
    batches: { [string]: { Batch } },
    -- Each session's latest snapshot.
    snapshots: { [string]: Image },
    -- The latest snapshot of a turn not marked yet.
    early: { turn: string, image: Image }?,
}

export type Event =
    { type: "turn", session: string, turn: string, phase: string }
    | { type: "changes", turn: string, batch: number, label: string, changes: { Change }, before: Image?, after: Image? }
    | { type: "undone", turn: string, batches: { number } }
    -- `turn` is nil for a snapshot no agent turn asked for.
    | { type: "snapshot", turn: string?, image: Image }

function turns.new(): State
    return { current = {}, sessions = {}, batches = {}, snapshots = {} }
end

function turns.step(state: State, event: Event)
    if event.type == "turn" then
        local previous = state.current[event.session]
        state.sessions[event.turn] = event.session
        -- An end without its start (the panel came up mid-turn) still names the session's turn.
        if event.phase == "start" or previous == nil then
            if previous and previous ~= event.turn then
                state.sessions[previous] = nil
                state.batches[previous] = nil
            end
            state.current[event.session] = event.turn
            state.batches[event.turn] = state.batches[event.turn] or {}
        end
        local early = state.early
        if early and early.turn == event.turn then
            state.snapshots[event.session] = early.image
            state.early = nil
        end
    elseif event.type == "changes" then
        local list = state.batches[event.turn]
        if list == nil then
            for turn in state.batches do
                if state.sessions[turn] == nil then
                    state.batches[turn] = nil
                end
            end
            list = {}
            state.batches[event.turn] = list
        end
        table.insert(list, {
            batch = event.batch,
            label = event.label,
            changes = event.changes,
            before = event.before,
            after = event.after,
            undone = false,
        })
    elseif event.type == "snapshot" and event.turn then
        local session = state.sessions[event.turn]
        if session then
            state.snapshots[session] = event.image
        else
            state.early = { turn = event.turn, image = event.image }
        end
    elseif event.type == "undone" then
        local list: { Batch } = state.batches[event.turn] or {}
        for _, batch in list do
            if table.find(event.batches, batch.batch) then
                batch.undone = true
            end
        end
    end
end

-- The session's latest turn and its batches, nil before its first turn.
function turns.current(state: State, session: string): (string?, { Batch })
    local turn = state.current[session]
    return turn, if turn then state.batches[turn] else {}
end

return turns
