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
}
