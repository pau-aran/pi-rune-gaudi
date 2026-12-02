using System.Net.Http.Headers;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;

namespace Gaudi;

/// <summary>A server on a free port with a <see cref="FakeCad"/> behind it, and helpers to call it as a client would.</summary>
public abstract class Harness : IDisposable
{
    internal readonly FakeCad Cad = new();
    internal readonly Server Server;
    readonly HttpClient http = new();

    protected Harness()
    {
        Server = new Server(Cad);
        http.BaseAddress = new Uri($"http://127.0.0.1:{Server.Port}/");
    }

    public void Dispose()
    {
        Server.Dispose();
        http.Dispose();
    }

    /// <summary>POSTs <paramref name="body"/> to <c>/v1/{op}</c>; returns the HTTP status and the parsed response.</summary>
    protected async Task<(int Status, JsonElement Json)> Call(string op, string body = "{}", string? token = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, $"v1/{op}") { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token ?? Server.Token);
        using var response = await http.SendAsync(request);
        return ((int)response.StatusCode, JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone());
    }

    /// <summary>The <c>result</c> of a call that must succeed.</summary>
    protected async Task<JsonElement> Ok(string op, string body = "{}")
    {
        var (status, json) = await Call(op, body);
        Assert.True(status == 200, json.ToString());
        Assert.True(json.GetProperty("ok").GetBoolean());
        return json.GetProperty("result");
    }

    /// <summary>The error message of a call that must fail with <paramref name="code"/> and <paramref name="http"/>.</summary>
    protected async Task<string> Fails(string op, string body, string code, int http)
    {
        var (status, json) = await Call(op, body);
        Assert.False(json.GetProperty("ok").GetBoolean());
        Assert.Equal(code, json.GetProperty("error").GetProperty("code").GetString());
        Assert.Equal(http, status);
        return json.GetProperty("error").GetProperty("message").GetString()!;
    }

    protected async Task<ClientWebSocket> Events()
    {
        var socket = new ClientWebSocket();
        await socket.ConnectAsync(new Uri($"ws://127.0.0.1:{Server.Port}/v1/events?token={Server.Token}"), CancellationToken.None);
        return socket;
    }

    protected static async Task<JsonElement> Receive(ClientWebSocket socket)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        var buffer = new byte[1 << 20];
        var result = await socket.ReceiveAsync(buffer, timeout.Token);
        Assert.True(result.EndOfMessage);
        return JsonDocument.Parse(buffer.AsMemory(0, result.Count)).RootElement.Clone();
    }
}
