namespace Gaudi;

public sealed partial class Server
{
    Task<object> Plot(PlotBody p)
    {
        Check.Required(p.Layout, "layout");
        Check.Required(p.PlotStyle, "plotStyle");
        if (!Check.Required(p.Path, "path").EndsWith(".pdf", StringComparison.OrdinalIgnoreCase))
            throw ApiError.Invalid("path", "expected a .pdf file");
        return Run<object>(() =>
        {
            cad.Plot(p);
            return new { path = p.Path, pages = 1 };
        });
    }

    async Task<object> Save(SaveBody s)
    {
        if (s.CopyTo != null)
        {
            Check.OneOf(Check.Required(s.Format, "format"), "format", "dwg", "dxf");
            if (!s.CopyTo.EndsWith($".{s.Format}", StringComparison.OrdinalIgnoreCase)) throw ApiError.Invalid("copyTo", $"expected a .{s.Format} file");
        }
        else if (s.Format != null) throw ApiError.Invalid("format", "only with copyTo");
        var path = await Run(() => cad.Save(s.CopyTo, s.Format), command: true);
        StatusChanged(); // the drawing is no longer modified
        return new { path };
    }
}
