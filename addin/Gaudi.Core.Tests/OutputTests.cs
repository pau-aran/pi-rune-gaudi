namespace Gaudi;

public class OutputTests : Harness
{
    [Fact]
    public async Task Plot_hands_the_layout_to_AutoCAD_and_reports_the_file()
    {
        var result = await Ok("plot", """{"layout": "A1-Planta", "plotStyle": "monocromo.ctb", "path": "C:\\obra\\planta.pdf"}""");
        Assert.Equal(@"C:\obra\planta.pdf", result.GetProperty("path").GetString());
        Assert.Equal(1, result.GetProperty("pages").GetInt32());
        Assert.Equal("monocromo.ctb", Cad.Plotted!.PlotStyle);
        Assert.Null(Cad.Plotted.Paper);
        Assert.False(Cad.Posted.Last());
    }

    [Theory]
    [InlineData("""{"plotStyle": "a.ctb", "path": "x.pdf"}""", "invalid", "layout: required")]
    [InlineData("""{"layout": "A1-Planta", "path": "x.pdf"}""", "invalid", "plotStyle: required")]
    [InlineData("""{"layout": "A1-Planta", "plotStyle": "a.ctb", "path": "x.dwg"}""", "invalid", "path: expected a .pdf file")]
    [InlineData("""{"layout": "A3", "plotStyle": "a.ctb", "path": "x.pdf"}""", "not_found", "layout: no A3")]
    public async Task Plot_rejects_bad_requests(string body, string code, string message)
    {
        Assert.Equal(message, await Fails("plot", body, code, code == "invalid" ? 400 : 404));
    }

    [Fact]
    public async Task Save_in_place_runs_as_a_command_and_reports_the_status()
    {
        Cad.StatusResult = Cad.StatusResult with { Documents = [Cad.StatusResult.Documents[0] with { Modified = true }] };
        using var socket = await Events();
        Assert.True((await Receive(socket)).GetProperty("documents")[0].GetProperty("modified").GetBoolean());

        var posts = Cad.Posted.Count;
        Assert.Equal(@"C:\obra\plano.dwg", (await Ok("save")).GetProperty("path").GetString());
        Assert.True(Cad.Posted[posts]); // then a status read follows
        Assert.Equal((null, null), Cad.Saved);
        Assert.False((await Receive(socket)).GetProperty("documents")[0].GetProperty("modified").GetBoolean());
    }

    [Fact]
    public async Task Save_writes_a_copy()
    {
        Assert.Equal(@"C:\obra\copia.dxf", (await Ok("save", """{"copyTo": "C:\\obra\\copia.dxf", "format": "dxf"}""")).GetProperty("path").GetString());
        Assert.Equal((@"C:\obra\copia.dxf", "dxf"), Cad.Saved);
    }

    [Theory]
    [InlineData("""{"copyTo": "x.dwg"}""", "format: required")]
    [InlineData("""{"copyTo": "x.dwg", "format": "pdf"}""", "format: expected one of dwg, dxf")]
    [InlineData("""{"copyTo": "x.dwg", "format": "dxf"}""", "copyTo: expected a .dxf file")]
    [InlineData("""{"format": "dwg"}""", "format: only with copyTo")]
    public async Task Save_rejects_mismatched_copies(string body, string message)
    {
        Assert.Equal(message, await Fails("save", body, "invalid", 400));
        Assert.Null(Cad.Saved);
    }
}
