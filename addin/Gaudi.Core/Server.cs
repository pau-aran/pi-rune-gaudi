using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Gaudi;

/// <summary>
/// The loopback HTTP and WebSocket server of docs/protocol.md. Starts listening on a free port when constructed.
/// The add-in reports AutoCAD events through <see cref="StatusChanged"/>, <see cref="Busy"/>, <see cref="Selection"/> and <see cref="UserChanged"/>.
/// </summary>
public sealed partial class Server : IDisposable
{
    const int MaxHead = 64 * 1024;
    const int MaxBody = 64 * 1024 * 1024;

    readonly IAutoCad cad;
    readonly TcpListener listener = new(IPAddress.Loopback, 0);
    readonly List<Client> clients = [];
    readonly object gate = new();
    JsonObject? lastStatus;
    bool busy;
    readonly Timer selectionTimer;
    IReadOnlyList<string> selection = [];

    /// <summary>How long a request waits for AutoCAD before it fails with <c>busy</c>.</summary>
    internal TimeSpan BusyAfter = TimeSpan.FromSeconds(10);

    public string Token { get; } = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();

    public int Port => ((IPEndPoint)listener.LocalEndpoint).Port;

    public Server(IAutoCad cad)
    {
        this.cad = cad;
        selectionTimer = new Timer(_ => SendSelection());
        listener.Start();
        _ = Accept();
    }

    public void Dispose()
    {
        listener.Stop();
        selectionTimer.Dispose();
        lock (gate)
        {
            foreach (var client in clients) client.Socket.Abort();
            clients.Clear();
        }
    }

    /// <summary>The document or layout changed: send a <c>status</c> event if the status differs from the last one sent.</summary>
    public void StatusChanged() => _ = SendStatus();

    /// <summary>AutoCAD entered or left a command or modal dialog not started by the server.</summary>
    public void Busy(bool value)
    {
        JsonObject? status;
        lock (gate)
        {
            if (busy == value) return;
            busy = value;
            if (lastStatus != null) lastStatus["busy"] = value;
            status = lastStatus?.DeepClone().AsObject();
        }
        if (status != null) Broadcast("status", status);
    }

    /// <summary>The user's selection changed: send a <c>selection</c> event once it has been still for 200 ms.</summary>
    public void Selection(IReadOnlyList<string> handles)
    {
        lock (gate)
        {
            selection = handles;
            selectionTimer.Change(TimeSpan.FromMilliseconds(200), Timeout.InfiniteTimeSpan);
        }
    }

    void SendSelection()
    {
        IReadOnlyList<string> handles;
        lock (gate) handles = selection;
        Broadcast("selection", new JsonObject
        {
            ["handles"] = new JsonArray(handles.Take(100).Select(h => (JsonNode)h).ToArray()),
            ["count"] = handles.Count,
        });
    }

    /// <summary>
    /// Runs <paramref name="work"/> through <see cref="IAutoCad.Post"/>. Fails with <c>busy</c>, and never runs the work,
    /// when AutoCAD does not start it within <see cref="BusyAfter"/>. Once started, the work runs to the end.
    /// </summary>
    internal Task<T> Run<T>(Func<T> work, bool command = false)
    {
        var result = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        var state = 0; // 0 queued, 1 started, 2 timed out
        var timer = new Timer(_ =>
        {
            if (Interlocked.CompareExchange(ref state, 2, 0) == 0)
                result.TrySetException(new ApiError("busy", "AutoCAD is in a command or a modal dialog"));
        }, null, BusyAfter, Timeout.InfiniteTimeSpan);
        cad.Post(() =>
        {
            if (Interlocked.CompareExchange(ref state, 1, 0) != 0) return;
            timer.Dispose();
            try { result.SetResult(work()); }
            catch (Exception e) { result.SetException(e); }
        }, command);
        return result.Task;
    }

    async Task SendStatus()
    {
        try { await FreshStatus(); }
        catch (ApiError) { }
    }

    /// <summary>Asks AutoCAD for the status, and sends a <c>status</c> event when it differs from the last one.</summary>
    async Task<Status> FreshStatus()
    {
        var status = await Run(cad.Status);
        var json = JsonSerializer.SerializeToNode(status, Json.Options)!.AsObject();
        bool changed;
        lock (gate)
        {
            changed = lastStatus == null || !JsonNode.DeepEquals(lastStatus, json);
            lastStatus = json;
        }
        if (changed) Broadcast("status", json.DeepClone().AsObject());
        return status;
    }

    void Broadcast(string type, JsonObject message)
    {
        List<Client> targets;
        lock (gate) targets = [.. clients];
        var bytes = Event(type, message);
        foreach (var client in targets) _ = client.Send(bytes);
    }

    static byte[] Event(string type, JsonObject message)
    {
        var withType = new JsonObject { ["type"] = type };
        foreach (var (key, value) in message) withType[key] = value?.DeepClone();
        return Encoding.UTF8.GetBytes(withType.ToJsonString());
    }

    async Task Accept()
    {
        while (true)
        {
            TcpClient tcp;
            try { tcp = await listener.AcceptTcpClientAsync(); }
            catch (Exception) { return; }
            _ = Handle(tcp);
        }
    }

    async Task Handle(TcpClient tcp)
    {
        using var _ = tcp;
        var stream = tcp.GetStream();
        try
        {
            var request = await Request.Read(stream);
            if (request == null) return;
            if (request.Path == "/v1/events" && request.Method == "GET")
                await Events(stream, request);
            else if (request.Path.StartsWith("/v1/images/") && request.Method == "GET")
                await ImageResponse(stream, request);
            else
                await Respond(stream, await Operation(stream, request));
        }
        catch (Exception) { /* the client went away or sent garbage */ }
    }

    async Task<(int, string)> Operation(Stream stream, Request request)
    {
        try
        {
            if (!Authorized(request.Header("authorization"), "Bearer "))
                throw new ApiError("unauthorized", "missing or wrong token");
            if (request.Method != "POST" || !request.Path.StartsWith("/v1/"))
                throw new ApiError("not_found", $"unknown operation: {request.Method} {request.Path}");
            var body = await request.Body(stream, MaxBody);
            var result = await Call(request.Path["/v1/".Length..], body);
            return (200, JsonSerializer.Serialize(new { ok = true, result }, Json.Options));
        }
        catch (Exception e)
        {
            var error = e as ApiError ?? new ApiError("internal", e.Message);
            return (error.Http, JsonSerializer.Serialize(new { ok = false, error = new { code = error.Code, message = error.Message } }, Json.Options));
        }
    }

    async Task ImageResponse(Stream stream, Request request)
    {
        byte[] png;
        try { png = ImagePng(request.Path["/v1/images/".Length..], request.Query("exp"), request.Query("sig")); }
        catch (ApiError e)
        {
            await Respond(stream, (e.Http, JsonSerializer.Serialize(new { ok = false, error = new { code = e.Code, message = e.Message } }, Json.Options)));
            return;
        }
        await Respond(stream, 200, "image/png", png);
    }

    bool Authorized(string? value, string prefix) =>
        value != null && value.StartsWith(prefix, StringComparison.Ordinal) &&
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(value[prefix.Length..]), Encoding.UTF8.GetBytes(Token));

    async Task Events(NetworkStream stream, Request request)
    {
        if (!Authorized(request.Query("token"), ""))
        {
            await Respond(stream, (401, """{"ok":false,"error":{"code":"unauthorized","message":"missing or wrong token"}}"""));
            return;
        }
        var key = request.Header("sec-websocket-key");
        if (key == null || request.Header("upgrade")?.ToLowerInvariant() != "websocket")
        {
            await Respond(stream, (400, """{"ok":false,"error":{"code":"invalid","message":"upgrade: expected websocket"}}"""));
            return;
        }
        var accept = Convert.ToBase64String(SHA1.HashData(Encoding.ASCII.GetBytes(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
        await stream.WriteAsync(Encoding.ASCII.GetBytes(
            $"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n"));
        using var socket = WebSocket.CreateFromStream(stream, new WebSocketCreationOptions { IsServer = true, KeepAliveInterval = TimeSpan.FromSeconds(30) });
        var client = new Client(socket);
        var status = await CurrentStatus();
        lock (gate) clients.Add(client);
        try
        {
            await client.Send(Event("status", status));
            var buffer = new byte[1024];
            while ((await socket.ReceiveAsync(buffer, CancellationToken.None)).MessageType != WebSocketMessageType.Close) { }
        }
        finally
        {
            lock (gate) clients.Remove(client);
        }
    }

    /// <summary>A fresh status, or the last one marked busy when AutoCAD cannot answer.</summary>
    async Task<JsonObject> CurrentStatus()
    {
        try { return JsonSerializer.SerializeToNode(await FreshStatus(), Json.Options)!.AsObject(); }
        catch (ApiError)
        {
            lock (gate)
                return lastStatus?.DeepClone().AsObject() ?? new JsonObject { ["busy"] = true };
        }
    }

    static Task Respond(Stream stream, (int Code, string Json) response) =>
        Respond(stream, response.Code, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(response.Json));

    static async Task Respond(Stream stream, int code, string contentType, byte[] body)
    {
        var head = $"HTTP/1.1 {code} {Reason(code)}\r\nContent-Type: {contentType}\r\nContent-Length: {body.Length}\r\nConnection: close\r\n\r\n";
        await stream.WriteAsync(Encoding.ASCII.GetBytes(head));
        await stream.WriteAsync(body);
    }

    static string Reason(int code) => code switch
    {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        409 => "Conflict",
        _ => "Internal Server Error",
    };

    sealed class Client(WebSocket socket)
    {
        readonly SemaphoreSlim sending = new(1, 1);

        public WebSocket Socket { get; } = socket;

        public async Task Send(byte[] message)
        {
            await sending.WaitAsync();
            try { await Socket.SendAsync(message, WebSocketMessageType.Text, true, CancellationToken.None); }
            catch (Exception) { /* closed; the receive loop removes it */ }
            finally { sending.Release(); }
        }
    }

    /// <summary>An HTTP/1.1 request head; the body is read on demand.</summary>
    sealed class Request
    {
        public string Method { get; private init; } = "";
        public string Path { get; private init; } = "";
        string query = "";
        readonly Dictionary<string, string> headers = new(StringComparer.OrdinalIgnoreCase);
        byte[] rest = [];

        public string? Header(string name) => headers.GetValueOrDefault(name);

        public string? Query(string name) =>
            query.Split('&').Select(p => p.Split('=', 2)).Where(p => p.Length == 2 && p[0] == name)
                .Select(p => Uri.UnescapeDataString(p[1])).FirstOrDefault();

        public static async Task<Request?> Read(Stream stream)
        {
            var buffer = new byte[MaxHead];
            var length = 0;
            int end;
            while ((end = buffer.AsSpan(0, length).IndexOf("\r\n\r\n"u8)) < 0)
            {
                if (length == buffer.Length) return null;
                var read = await stream.ReadAsync(buffer.AsMemory(length));
                if (read == 0) return null;
                length += read;
            }
            var lines = Encoding.ASCII.GetString(buffer, 0, end).Split("\r\n");
            var start = lines[0].Split(' ');
            if (start.Length != 3) return null;
            var target = start[1].Split('?', 2);
            var request = new Request { Method = start[0], Path = target[0], query = target.ElementAtOrDefault(1) ?? "", rest = buffer[(end + 4)..length] };
            foreach (var line in lines.Skip(1))
            {
                var colon = line.IndexOf(':');
                if (colon > 0) request.headers[line[..colon].Trim()] = line[(colon + 1)..].Trim();
            }
            return request;
        }

        public async Task<string> Body(Stream stream, int max)
        {
            if (!int.TryParse(Header("content-length"), out var length) || length < 0 || length > max)
                throw ApiError.Invalid("body", "Content-Length required, at most 64 MB");
            if (Header("expect")?.ToLowerInvariant() == "100-continue")
                await stream.WriteAsync("HTTP/1.1 100 Continue\r\n\r\n"u8.ToArray());
            var body = new byte[length];
            var have = Math.Min(rest.Length, length);
            rest.AsSpan(0, have).CopyTo(body);
            await stream.ReadExactlyAsync(body.AsMemory(have));
            return Encoding.UTF8.GetString(body);
        }
    }
}
