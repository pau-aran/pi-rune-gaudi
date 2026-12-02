namespace Gaudi;

public class UndoTests : Harness
{
    public UndoTests()
    {
        Cad.Drawing = [new() { Handle = "1A", Type = "line", Layer = "0", Bbox = [0, 0, 10, 0] }];
    }

    Task Batch(string turn) => Ok("edit", $$"""{"turn": "{{turn}}", "ops": [{"op": "move", "handles": ["1A"], "delta": [1, 0]}]}""");

    [Fact]
    public async Task Undoes_the_last_batch()
    {
        await Batch("t1");
        await Batch("t1");
        Assert.Equal("[2]", (await Ok("undo", """{"scope": "batch"}""")).GetProperty("undone").GetRawText());
        Assert.Equal("[1]", (await Ok("undo", """{"scope": "batch", "turn": "t1"}""")).GetProperty("undone").GetRawText());
        Assert.Equal([1, 1], Cad.Undone);
        Assert.True(Cad.Posted.Last());
        await Fails("undo", """{"scope": "batch"}""", "invalid", 400);
    }

    [Fact]
    public async Task Undoes_every_batch_of_a_turn_newest_first_and_says_so()
    {
        using var socket = await Events();
        await Receive(socket);
        await Batch("t1");
        await Batch("t2");
        await Batch("t2");
        for (var i = 0; i < 3; i++) await Receive(socket); // changes

        Assert.Equal("[3,2]", (await Ok("undo", """{"scope": "turn", "turn": "t2"}""")).GetProperty("undone").GetRawText());
        Assert.Equal([2], Cad.Undone);
        var message = await Receive(socket);
        Assert.Equal("undone", message.GetProperty("type").GetString());
        Assert.Equal("t2", message.GetProperty("turn").GetString());
        Assert.Equal("[3,2]", message.GetProperty("batches").GetRawText());

        Assert.Equal("[1]", (await Ok("undo", """{"scope": "turn", "turn": "t1"}""")).GetProperty("undone").GetRawText());
    }

    [Fact]
    public async Task Fails_once_the_user_changed_the_drawing()
    {
        await Batch("t1");
        Server.UserChanged();
        Assert.StartsWith("scope: nothing to undo", await Fails("undo", """{"scope": "turn", "turn": "t1"}""", "invalid", 400));
        Assert.Empty(Cad.Undone);

        await Batch("t1"); // later batches can be undone again
        await Ok("undo", """{"scope": "turn", "turn": "t1"}""");
    }

    [Theory]
    [InlineData("""{}""", "scope: required")]
    [InlineData("""{"scope": "all"}""", "scope: expected one of batch, turn")]
    [InlineData("""{"scope": "turn"}""", "turn: required")]
    [InlineData("""{"scope": "turn", "turn": "t9"}""", "turn: no batch of this turn can be undone")]
    [InlineData("""{"scope": "turn", "turn": "t1"}""", "turn: a batch of another turn came after it")]
    [InlineData("""{"scope": "batch", "turn": "t1"}""", "turn: the last batch belongs to turn t2")]
    public async Task Refuses_what_would_undo_something_else(string body, string message)
    {
        await Batch("t1");
        await Batch("t2");
        Assert.Equal(message, await Fails("undo", body, "invalid", 400));
        Assert.Empty(Cad.Undone);
    }
}
