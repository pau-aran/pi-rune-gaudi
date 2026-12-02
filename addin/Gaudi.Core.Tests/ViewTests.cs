namespace Gaudi;

public class ViewTests : Harness
{
    public ViewTests()
    {
        Cad.Drawing =
        [
            new() { Handle = "1A", Type = "line", Layer = "0", Bbox = [0, 0, 1000, 0] },
            new() { Handle = "1B", Type = "line", Layer = "0", Bbox = [0, 0, 0, 500] },
        ];
    }

    [Fact]
    public async Task Show_zooms_and_highlights_by_default()
    {
        Assert.Equal("{}", (await Ok("show", """{"handles": ["1A"]}""")).GetRawText());
        Assert.Equal(["1A"], Cad.Shown!.Value.Handles);
        Assert.True(Cad.Shown.Value.Zoom);
        Assert.True(Cad.Shown.Value.Highlight);
    }

    [Fact]
    public async Task Show_with_no_handles_clears_the_highlight()
    {
        await Ok("show", """{"handles": [], "zoom": false}""");
        Assert.Empty(Cad.Shown!.Value.Handles);
        Assert.False(Cad.Shown.Value.Zoom);
    }

    [Theory]
    [InlineData("""{}""", "invalid", "handles: required")]
    [InlineData("""{"handles": ["2G"]}""", "invalid", "handles[0]: expected a hex handle")]
    [InlineData("""{"handles": ["1A", "FF"]}""", "not_found", "no entity FF")]
    public async Task Show_rejects_missing_and_unknown_handles(string body, string code, string message)
    {
        Assert.Equal(message, await Fails("show", body, code, code == "invalid" ? 400 : 404));
    }

    [Fact]
    public async Task Snapshot_defaults_to_the_extents_with_a_margin()
    {
        var result = await Ok("snapshot");
        Assert.Equal(Convert.ToBase64String([0x89, 0x50, 0x4E, 0x47]), result.GetProperty("data").GetString());
        var image = result.GetProperty("image");
        // extents [0, 0, 1000, 500] plus 5%: 1100 x 600, so 1024 x 559 pixels, and the window grows to that shape
        Assert.Equal("[-50,-50.244140625,1050,550.244140625]", image.GetProperty("window").GetRawText());
        Assert.Equal(1024, image.GetProperty("width").GetInt32());
        Assert.Equal(559, image.GetProperty("height").GetInt32());
        Assert.Equal(1024, Cad.Snapped!.Value.Width);
        Assert.Equal(559, Cad.Snapped.Value.Height);
    }

    [Fact]
    public async Task Snapshot_grows_the_window_to_the_image_shape()
    {
        var result = await Ok("snapshot", """{"window": [0, 0, 100, 100], "width": 200}""");
        Assert.Equal(200, Cad.Snapped!.Value.Height);
        Assert.Equal("[0,0,100,100]", result.GetProperty("image").GetProperty("window").GetRawText());

        var (window, height) = Server.Fit([0, 0, 10, 1000], 100);
        Assert.Equal(4096, height);
        Assert.Equal([-7.20703125, 0, 17.20703125, 1000], window);

        (window, height) = Server.Fit([0, 0, 1000, 1], 100);
        Assert.Equal(1, height);
        Assert.Equal([0, -4.5, 1000, 5.5], window);
    }

    [Theory]
    [InlineData("""{"width": 0}""", "width: 1 to 4096")]
    [InlineData("""{"width": 5000}""", "width: 1 to 4096")]
    [InlineData("""{"window": [0, 0, 10, 0]}""", "window: must have an area")]
    [InlineData("""{"window": [0, 0, 10]}""", "window: expected [minX, minY, maxX, maxY]")]
    public async Task Snapshot_rejects_bad_sizes(string body, string message)
    {
        Assert.Equal(message, await Fails("snapshot", body, "invalid", 400));
    }

    [Fact]
    public async Task Snapshot_of_an_empty_drawing_needs_a_window()
    {
        Cad.Drawing = [];
        Assert.Equal("window: the drawing is empty: give a window", await Fails("snapshot", "{}", "invalid", 400));
    }
}
