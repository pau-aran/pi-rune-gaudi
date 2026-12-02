local t = require("./t")
local turns = require("../turns")

local IMAGE = {
    id = "img-1",
    url = "http://127.0.0.1:1/v1/images/img-1?exp=1&sig=a",
    window = { 0, 0, 1, 1 },
    width = 1024,
    height = 768,
}
local MOVE = { kind = "modified", handle = "1F4C", type = "polyline", layer = "TABIQUES" }

local function changes(turn: string, batch: number): any
    return {
        type = "changes",
        turn = turn,
        batch = batch,
        label = "Mover tabique",
        changes = { MOVE },
        before = IMAGE,
        after = IMAGE,
    }
end

t.test("turns knows no turn before the extension marks one", function()
    local s = turns.new()
    local turn, batches = turns.current(s, "ses_a")
    t.eq(turn, nil)
    t.eq(batches, {})
end)

t.test("turns keeps the batches of the session's turn", function()
    local s = turns.new()
    turns.step(s, { type = "turn", session = "ses_a", turn = "t1", phase = "start" })
    turns.step(s, changes("t1", 7))
    turns.step(s, { type = "turn", session = "ses_a", turn = "t1", phase = "end" })
    local turn, batches = turns.current(s, "ses_a")
    t.eq(turn, "t1")
    t.eq(batches, {
        { batch = 7, label = "Mover tabique", changes = { MOVE }, before = IMAGE, after = IMAGE, undone = false },
    })
end)

t.test("turns shows a read-only turn as a turn without batches", function()
    local s = turns.new()
    turns.step(s, { type = "turn", session = "ses_a", turn = "t1", phase = "start" })
    turns.step(s, { type = "turn", session = "ses_a", turn = "t1", phase = "end" })
    local turn, batches = turns.current(s, "ses_a")
    t.eq(turn, "t1")
    t.eq(batches, {})
end)

t.test("turns forgets the previous turn when the next starts", function()
    local s = turns.new()
    turns.step(s, { type = "turn", session = "ses_a", turn = "t1", phase = "start" })
    turns.step(s, changes("t1", 7))
    turns.step(s, { type = "turn", session = "ses_a", turn = "t2", phase = "start" })
    local turn, batches = turns.current(s, "ses_a")
    t.eq(turn, "t2")
    t.eq(batches, {})
    t.eq(s.batches.t1, nil)
end)

t.test("turns keeps sessions apart", function()
    local s = turns.new()
    turns.step(s, { type = "turn", session = "ses_a", turn = "t1", phase = "start" })
    turns.step(s, { type = "turn", session = "ses_b", turn = "t2", phase = "start" })
    turns.step(s, changes("t2", 3))
    t.eq(#select(2, turns.current(s, "ses_a")), 0)
    t.eq(#select(2, turns.current(s, "ses_b")), 1)
end)

t.test("turns keeps changes that come before their turn's mark", function()
    local s = turns.new()
    turns.step(s, changes("t1", 7))
    turns.step(s, { type = "turn", session = "ses_a", turn = "t1", phase = "start" })
    local _, batches = turns.current(s, "ses_a")
    t.eq(#batches, 1)
end)

t.test("turns keeps only the latest unmarked turn", function()
    local s = turns.new()
    turns.step(s, { type = "turn", session = "ses_a", turn = "t1", phase = "start" })
    turns.step(s, changes("t1", 1))
    turns.step(s, changes("t8", 2))
    turns.step(s, changes("t9", 3))
    t.eq(s.batches.t8, nil)
    t.eq(#s.batches.t9, 1)
    t.eq(#s.batches.t1, 1)
end)

t.test("turns takes an end without its start as the session's turn", function()
    local s = turns.new()
    turns.step(s, { type = "turn", session = "ses_a", turn = "t1", phase = "end" })
    t.eq(turns.current(s, "ses_a"), "t1")
end)

t.test("turns marks undone batches of the turn", function()
    local s = turns.new()
    turns.step(s, { type = "turn", session = "ses_a", turn = "t1", phase = "start" })
    turns.step(s, changes("t1", 6))
    turns.step(s, changes("t1", 7))
    turns.step(s, { type = "undone", turn = "t1", batches = { 7 } })
    local _, batches = turns.current(s, "ses_a")
    t.eq({ batches[1].undone, batches[2].undone }, { false, true })
    turns.step(s, { type = "undone", turn = "t2", batches = { 6 } })
    t.eq(batches[1].undone, false)
end)

t.test("turns keeps each session's latest snapshot across turns", function()
    local s = turns.new()
    local other = table.clone(IMAGE)
    other.id = "img-2"
    turns.step(s, { type = "turn", session = "ses_a", turn = "t1", phase = "start" })
    turns.step(s, { type = "snapshot", turn = "t1", image = IMAGE })
    t.eq(s.snapshots.ses_a, IMAGE)
    turns.step(s, { type = "turn", session = "ses_a", turn = "t2", phase = "start" })
    t.eq(s.snapshots.ses_a, IMAGE)
    turns.step(s, { type = "snapshot", turn = "t2", image = other })
    t.eq(s.snapshots.ses_a, other)
end)

t.test("turns ignores a snapshot no turn asked for", function()
    local s = turns.new()
    turns.step(s, { type = "turn", session = "ses_a", turn = "t1", phase = "start" })
    turns.step(s, { type = "snapshot", image = IMAGE })
    t.eq(s.snapshots, {})
end)

t.test("turns keeps a snapshot that comes before its turn's mark", function()
    local s = turns.new()
    turns.step(s, { type = "snapshot", turn = "t1", image = IMAGE })
    t.eq(s.snapshots, {})
    turns.step(s, { type = "turn", session = "ses_a", turn = "t1", phase = "start" })
    t.eq(s.snapshots.ses_a, IMAGE)
    t.eq(s.early, nil)
end)

return nil
