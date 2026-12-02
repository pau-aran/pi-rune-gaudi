using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Gaudi;

public class ImageTests : Harness
{
    readonly HttpClient browser = new(); // like Rune's image loader: no Authorization header

    public ImageTests()
    {
        Cad.Drawing =
        [
            new() { Handle = "1A", Type = "line", Layer = "0", Bbox = [0, 0, 1000, 0] },
            new() { Handle = "1B", Type = "line", Layer = "0", Bbox = [5000, 5000, 5000, 6000] },
        ];
    }

    string Sig(string id, long exp) =>
        Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(Server.Token), Encoding.UTF8.GetBytes($"{id}:{exp}"))).ToLowerInvariant();

    [Fact]
    public async Task Snapshot_urls_are_signed_for_an_hour_and_serve_the_png()
    {
        var image = (await Ok("snapshot")).GetProperty("image");
        var url = new Uri(image.GetProperty("url").GetString()!);
        Assert.Equal($"/v1/images/{image.GetProperty("id").GetString()}", url.AbsolutePath);
        var query = url.Query.TrimStart('?').Split('&').Select(p => p.Split('=')).ToDictionary(p => p[0], p => p[1]);
        var exp = long.Parse(query["exp"]);
        Assert.InRange(exp - DateTimeOffset.UtcNow.ToUnixTimeSeconds(), 3590, 3600);
        Assert.Equal(Sig(image.GetProperty("id").GetString()!, exp), query["sig"]);

        using var response = await browser.GetAsync(url);
        Assert.Equal(200, (int)response.StatusCode);
        Assert.Equal("image/png", response.Content.Headers.ContentType!.MediaType);
        Assert.Equal([0x89, 0x50, 0x4E, 0x47], await response.Content.ReadAsByteArrayAsync());
    }

    [Fact]
    public async Task Bad_or_expired_signatures_are_unauthorized()
    {
        var id = (await Ok("snapshot")).GetProperty("image").GetProperty("id").GetString()!;
        var past = DateTimeOffset.UtcNow.AddMinutes(-1).ToUnixTimeSeconds();
        var future = DateTimeOffset.UtcNow.AddHours(1).ToUnixTimeSeconds();
        foreach (var query in new[] { $"exp={past}&sig={Sig(id, past)}", $"exp={future}&sig={Sig(id, future + 1)}", $"exp={future}", "" })
        {
            using var response = await browser.GetAsync($"http://127.0.0.1:{Server.Port}/v1/images/{id}?{query}");
            Assert.Equal(401, (int)response.StatusCode);
            var error = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("error");
            Assert.Equal("unauthorized", error.GetProperty("code").GetString());
        }
    }

    [Fact]
    public async Task Only_the_newest_100_images_are_kept()
    {
        var first = (await Ok("snapshot")).GetProperty("image").GetProperty("url").GetString()!;
        for (var i = 0; i < 100; i++) await Ok("snapshot");
        using var response = await browser.GetAsync(first);
        Assert.Equal(404, (int)response.StatusCode);
    }

    [Fact]
    public async Task Snapshot_sends_an_event_with_the_turn()
    {
        using var socket = await Events();
        await Receive(socket);
        var image = (await Ok("snapshot", """{"turn": "t1"}""")).GetProperty("image");
        var message = await Receive(socket);
        Assert.Equal("snapshot", message.GetProperty("type").GetString());
        Assert.Equal("t1", message.GetProperty("turn").GetString());
        Assert.Equal(image.GetProperty("id").GetString(), message.GetProperty("image").GetProperty("id").GetString());
    }

    [Fact]
    public async Task Edit_draws_the_touched_box_before_and_after()
    {
        using var socket = await Events();
        await Receive(socket);
        var result = await Ok("edit", """{"turn": "t1", "ops": [{"op": "move", "handles": ["1A"], "delta": [0, 500]}]}""");
        Assert.Equal(1, Cad.DryRuns);
        Assert.Single(Cad.Edits);

        // before [0, 0, 1000, 0], after [0, 500, 1000, 500]; plus 10% of 1000 on each side, grown to the image's shape
        var before = result.GetProperty("before");
        var after = result.GetProperty("after");
        Assert.Equal(JsonSerializer.Serialize(Server.Fit([-100, -100, 1100, 600], 1024).Window), before.GetProperty("window").GetRawText());
        Assert.Equal(before.GetProperty("window").GetRawText(), after.GetProperty("window").GetRawText());
        Assert.NotEqual(before.GetProperty("id").GetString(), after.GetProperty("id").GetString());

        var message = await Receive(socket);
        Assert.Equal("changes", message.GetProperty("type").GetString());
        Assert.Equal(after.GetProperty("id").GetString(), message.GetProperty("after").GetProperty("id").GetString());
    }

    [Fact]
    public async Task Edit_succeeds_with_null_images_when_AutoCAD_cannot_draw()
    {
        Cad.SnapshotFails = true;
        var result = await Ok("edit", """{"turn": "t1", "ops": [{"op": "delete", "handles": ["1B"]}]}""");
        Assert.Equal(JsonValueKind.Null, result.GetProperty("before").ValueKind);
        Assert.Equal(JsonValueKind.Null, result.GetProperty("after").ValueKind);
        Assert.Single(Cad.Edits);
    }
}
