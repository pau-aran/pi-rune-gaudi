namespace Gaudi;

public class EventTests : Harness
{
    [Fact]
    public async Task Selection_events_wait_until_the_selection_is_still()
    {
        using var socket = await Events();
        await Receive(socket); // status

        Server.Selection(["1A"]);
        Server.Selection(["1A", "1B"]);
        Server.Selection(["2C"]);
        var message = await Receive(socket);
        Assert.Equal("selection", message.GetProperty("type").GetString());
        Assert.Equal("[\"2C\"]", message.GetProperty("handles").GetRawText());
        Assert.Equal(1, message.GetProperty("count").GetInt32());

        Server.Selection([]);
        Assert.Equal(0, (await Receive(socket)).GetProperty("count").GetInt32());
    }

    [Fact]
    public async Task Selection_events_cap_the_handles_at_100()
    {
        using var socket = await Events();
        await Receive(socket);

        Server.Selection(Enumerable.Range(1, 150).Select(i => i.ToString("X")).ToList());
        var message = await Receive(socket);
        Assert.Equal(100, message.GetProperty("handles").GetArrayLength());
        Assert.Equal(150, message.GetProperty("count").GetInt32());
    }
}
