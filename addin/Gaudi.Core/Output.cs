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
}
