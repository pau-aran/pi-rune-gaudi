namespace Gaudi;

public class EditTests : Harness
{
    const string Move = """{"turn": "t1", "label": "Mover tabique", "ops": [{"op": "move", "handles": ["2F3"], "delta": [200, 0]}]}""";

    public EditTests()
    {
        Cad.Drawing = [new() { Handle = "2F3", Type = "line", Layer = "TABIQUES", Bbox = [0, 0, 3000, 0] }];
    }

    [Fact]
    public async Task Edit_runs_the_batch_in_command_context_and_numbers_it()
    {
        var result = await Ok("edit", Move);
        Assert.Equal(1, result.GetProperty("batch").GetInt32());
        var change = result.GetProperty("changes")[0];
        Assert.Equal("modified", change.GetProperty("kind").GetString());
        Assert.Equal("2F3", change.GetProperty("handle").GetString());
        Assert.Equal([200.0, 0], Cad.Edits[0][0].Delta!);
        Assert.True(Cad.Posted.Last());

        Assert.Equal(2, (await Ok("edit", Move)).GetProperty("batch").GetInt32());
    }

    [Fact]
    public async Task Edit_sends_a_changes_event()
    {
        using var socket = await Events();
        await Receive(socket);
        await Ok("edit", Move);
        var message = await Receive(socket);
        Assert.Equal("changes", message.GetProperty("type").GetString());
        Assert.Equal("t1", message.GetProperty("turn").GetString());
        Assert.Equal(1, message.GetProperty("batch").GetInt32());
        Assert.Equal("Mover tabique", message.GetProperty("label").GetString());
        Assert.Equal("2F3", message.GetProperty("changes")[0].GetProperty("handle").GetString());
    }

    [Fact]
    public async Task A_failed_batch_sends_nothing_and_takes_no_number()
    {
        Cad.EditFails = new ApiError("not_found", "ops[0].handles[0]: no entity 2F3 in the current space");
        Assert.Equal("ops[0].handles[0]: no entity 2F3 in the current space", await Fails("edit", Move, "not_found", 404));
        Cad.EditFails = null;
        Assert.Equal(1, (await Ok("edit", Move)).GetProperty("batch").GetInt32());
    }

    [Theory]
    [InlineData("""{"ops": []}""", "turn: required")]
    [InlineData("""{"turn": "t1", "ops": []}""", "ops: at least one op")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "explode", "handles": ["1"]}]}""", "ops[0].op: expected one of add, move, copy, rotate, scale, mirror, offset, stretch, delete, set, layer")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "move", "handles": ["1"], "delta": [1, 1], "angle": 90}]}""", "ops[0].angle: not used by move")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "move", "handles": ["1", "X"], "delta": [1, 1]}]}""", "ops[0].handles[1]: expected a hex handle")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "delete", "handles": ["1"]}, {"op": "move", "handles": ["1"]}]}""", "ops[1].delta: required")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "move", "handles": [], "delta": [1, 1]}]}""", "ops[0].handles: at least one handle")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "move", "handles": ["1"], "delta": [1, 1, 0]}]}""", "ops[0].delta: expected [x, y]")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "rotate", "handles": ["1"], "base": [0, 0]}]}""", "ops[0].angle: required")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "scale", "handles": ["1"], "base": [0, 0], "factor": 0}]}""", "ops[0].factor: must be more than 0")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "mirror", "handles": ["1"], "line": [[0, 0], [0, 0]]}]}""", "ops[0].line: the points must differ")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "offset", "handle": "1", "distance": -5, "side": [0, 1]}]}""", "ops[0].distance: must be more than 0")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "stretch", "window": [5, 5, 0, 0], "delta": [1, 0]}]}""", "ops[0].window: expected [minX, minY, maxX, maxY]")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "set", "handles": ["1"], "props": {}}]}""", "ops[0].props: at least one property")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "set", "handles": ["1"], "props": {"on": false}}]}""", "ops[0].props.on: not used by set")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "set", "handles": ["1"], "props": {"color": 300}}]}""", "ops[0].props.color: 0 (ByBlock) to 256 (ByLayer)")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "set", "handles": ["1"], "props": {"colour": 1}}]}""", "ops[0].props.colour: unknown field or wrong type")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "layer", "action": "rename", "name": "A"}]}""", "ops[0].props.newName: required")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "layer", "action": "create", "name": "A", "props": {"newName": "B"}}]}""", "ops[0].props.newName: not used by layer create")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "layer", "action": "purge", "name": "A"}]}""", "ops[0].action: expected one of create, rename, delete, set")]
    [InlineData("""{"turn": "t1", "ops": [{"op": "layer", "action": "set", "name": "A", "props": {"color": 256}}]}""", "ops[0].props.color: 1 to 255")]
    public async Task Edit_rejects_bad_ops_naming_the_field(string body, string message)
    {
        Assert.Equal(message, await Fails("edit", body, "invalid", 400));
        Assert.Empty(Cad.Edits);
    }

    [Theory]
    [InlineData("""{"type": "spline"}""", "ops[0].entity.type: expected one of line, polyline, circle, arc, text, mtext, insert, dimension, hatch")]
    [InlineData("""{"type": "line", "start": [0, 0]}""", "ops[0].entity.end: required")]
    [InlineData("""{"type": "polyline", "points": [[0, 0]]}""", "ops[0].entity.points: at least two points")]
    [InlineData("""{"type": "polyline", "points": [[0, 0], [1, 0]], "bulges": [0]}""", "ops[0].entity.bulges: one per point")]
    [InlineData("""{"type": "circle", "center": [0, 0], "radius": 0}""", "ops[0].entity.radius: must be more than 0")]
    [InlineData("""{"type": "arc", "center": [0, 0], "radius": 1, "startAngle": 0}""", "ops[0].entity.endAngle: required")]
    [InlineData("""{"type": "text", "position": [0, 0]}""", "ops[0].entity.text: required")]
    [InlineData("""{"type": "insert", "name": "PUERTA_80", "position": [0, 0], "scale": 0}""", "ops[0].entity.scale: must not be 0")]
    [InlineData("""{"type": "dimension", "kind": "angular", "points": [[0, 0], [1, 0], [0, 1]]}""", "ops[0].entity.kind: expected one of linear, aligned")]
    [InlineData("""{"type": "dimension", "kind": "linear", "points": [[0, 0], [1, 0]]}""", "ops[0].entity.points: expected [ext1, ext2, dimLine]")]
    [InlineData("""{"type": "hatch", "boundary": []}""", "ops[0].entity.boundary: at least one handle")]
    [InlineData("""{"type": "line", "start": [0, 0], "end": [1, 0], "color": -1}""", "ops[0].entity.color: 0 (ByBlock) to 256 (ByLayer)")]
    public async Task Edit_rejects_incomplete_new_entities(string entity, string message)
    {
        Assert.Equal(message, await Fails("edit", $$"""{"turn": "t1", "ops": [{"op": "add", "entity": {{entity}}}]}""", "invalid", 400));
    }

    [Fact]
    public async Task Add_accepts_an_entity_as_query_returns_it()
    {
        await Ok("edit", """{"turn": "t1", "ops": [{"op": "add", "entity": {"handle": "2F3", "type": "line", "layer": "TABIQUES", "color": 256, "linetype": "ByLayer", "bbox": [0, 0, 10, 0], "start": [0, 0], "end": [10, 0], "length": 10}}]}""");
        Assert.Equal("TABIQUES", Cad.Edits[0][0].Entity!.Layer);
    }
}
