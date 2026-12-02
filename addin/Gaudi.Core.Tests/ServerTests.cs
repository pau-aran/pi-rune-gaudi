using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;

namespace Gaudi;

public class ServerTests : Harness
{
    [Fact]
    public async Task Rejects_a_missing_or_wrong_token()
    {
        var (status, json) = await Call("status", token: "wrong");
        Assert.Equal(401, status);
        Assert.Equal("unauthorized", json.GetProperty("error").GetProperty("code").GetString());

        using var tcp = new TcpClient();
        await tcp.ConnectAsync(IPAddress.Loopback, Server.Port);
        await tcp.GetStream().WriteAsync("POST /v1/status HTTP/1.1\r\nContent-Length: 2\r\n\r\n{}"u8.ToArray());
        var response = await new StreamReader(tcp.GetStream()).ReadToEndAsync();
        Assert.StartsWith("HTTP/1.1 401", response);
    }

    [Fact]
    public async Task Unknown_operations_are_not_found()
    {
        await Fails("nope", "{}", "not_found", 404);
    }

    [Fact]
    public async Task Status_returns_the_documents()
    {
        var result = await Ok("status");
        Assert.Equal("2026", result.GetProperty("autocad").GetString());
        Assert.Equal("plano.dwg", result.GetProperty("documents")[0].GetProperty("name").GetString());
        Assert.True(result.GetProperty("documents")[0].GetProperty("active").GetBoolean());
        Assert.Equal("Model", result.GetProperty("layout").GetString());
        Assert.False(result.GetProperty("busy").GetBoolean());
    }

    [Fact]
    public async Task Status_works_without_a_document()
    {
        Cad.StatusResult = new("2026", [], null, null, false);
        var result = await Ok("status");
        Assert.Equal(0, result.GetProperty("documents").GetArrayLength());
    }

    [Fact]
    public async Task Bodies_must_be_json_objects_without_unknown_fields()
    {
        Assert.Equal("body: unknown field or wrong type", await Fails("status", "", "invalid", 400));
        Assert.Equal("body: unknown field or wrong type", await Fails("status", "[]", "invalid", 400));
        Assert.Equal("body: expected a JSON object", await Fails("status", "null", "invalid", 400));
        Assert.StartsWith("extra:", await Fails("info", """{"extra": 1}""", "invalid", 400));
    }

    [Fact]
    public async Task Info_counts_entities_by_layer_and_block_and_measures_the_extents()
    {
        Cad.Drawing =
        [
            new() { Handle = "A", Type = "line", Layer = "tabiques", Bbox = [0, 0, 10, 0] },
            new() { Handle = "B", Type = "line", Layer = "TABIQUES", Bbox = [-5, 2, 3, 4] },
            new() { Handle = "C", Type = "insert", Layer = "0", Name = "PUERTA_80", Bbox = [1, 1, 2, 20] },
        ];
        var result = await Ok("info");
        Assert.Equal(1, result.GetProperty("layers")[0].GetProperty("count").GetInt32());
        Assert.Equal(2, result.GetProperty("layers")[1].GetProperty("count").GetInt32());
        Assert.Equal(1, result.GetProperty("blocks")[0].GetProperty("count").GetInt32());
        Assert.Equal("monocromo.ctb", result.GetProperty("layouts")[0].GetProperty("plotStyle").GetString());
        Assert.Equal("[-5,0,10,20]", result.GetProperty("extents").GetRawText());
    }

    [Fact]
    public async Task Info_without_a_document_fails()
    {
        Cad.NoDocument = true;
        await Fails("info", "{}", "no_document", 409);
    }

    [Fact]
    public async Task Unexpected_failures_are_internal()
    {
        Cad.Drawing = null!;
        await Fails("info", "{}", "internal", 500);
    }

    [Fact]
    public async Task A_stalled_AutoCAD_makes_the_request_busy_and_the_work_never_runs()
    {
        Server.BusyAfter = TimeSpan.FromMilliseconds(100);
        Cad.Stalled = true;
        await Fails("status", "{}", "busy", 409);

        Cad.StatusResult = null!; // would fail the work if it ran
        Cad.Resume();
        Assert.Empty(Cad.Queued);
    }

    [Fact]
    public async Task Reads_do_not_run_in_command_context()
    {
        await Ok("status");
        await Ok("info");
        Assert.All(Cad.Posted, Assert.False);
    }

    [Fact]
    public async Task Events_start_with_the_status()
    {
        using var socket = await Events();
        var message = await Receive(socket);
        Assert.Equal("status", message.GetProperty("type").GetString());
        Assert.Equal("2026", message.GetProperty("autocad").GetString());
    }

    [Fact]
    public async Task Events_need_the_token()
    {
        using var socket = new ClientWebSocket();
        var uri = new Uri($"ws://127.0.0.1:{Server.Port}/v1/events?token=wrong");
        await Assert.ThrowsAsync<WebSocketException>(() => socket.ConnectAsync(uri, CancellationToken.None));
    }

    [Fact]
    public async Task Status_events_follow_changes_and_busy()
    {
        using var socket = await Events();
        await Receive(socket);

        Server.StatusChanged(); // nothing changed: no event
        Cad.StatusResult = Cad.StatusResult with { Layout = "A1-Planta" };
        Server.StatusChanged();
        Assert.Equal("A1-Planta", (await Receive(socket)).GetProperty("layout").GetString());

        Server.Busy(true);
        var busy = await Receive(socket);
        Assert.True(busy.GetProperty("busy").GetBoolean());
        Assert.Equal("A1-Planta", busy.GetProperty("layout").GetString());
        Server.Busy(true); // no change: no event
        Server.Busy(false);
        Assert.False((await Receive(socket)).GetProperty("busy").GetBoolean());

        Cad.StatusResult = Cad.StatusResult with { Units = "cm" };
        await Ok("status"); // a request that sees a change tells the other clients too
        Assert.Equal("cm", (await Receive(socket)).GetProperty("units").GetString());
    }

    [Fact]
    public async Task Answers_curl_style_requests_that_expect_100_continue()
    {
        using var tcp = new TcpClient();
        await tcp.ConnectAsync(IPAddress.Loopback, Server.Port);
        var stream = tcp.GetStream();
        await stream.WriteAsync(Encoding.ASCII.GetBytes(
            $"POST /v1/status HTTP/1.1\r\nAuthorization: Bearer {Server.Token}\r\nExpect: 100-continue\r\nContent-Length: 2\r\n\r\n"));
        var buffer = new byte[25];
        await stream.ReadExactlyAsync(buffer);
        Assert.Equal("HTTP/1.1 100 Continue\r\n\r\n", Encoding.ASCII.GetString(buffer));
        await stream.WriteAsync("{}"u8.ToArray());
        var response = await new StreamReader(stream).ReadToEndAsync();
        Assert.StartsWith("HTTP/1.1 200 OK", response);
        Assert.Contains("\"ok\":true", response);
    }
}
