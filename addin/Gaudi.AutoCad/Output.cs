using System;
using System.Linq;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.PlottingServices;
using AcApp = Autodesk.AutoCAD.ApplicationServices.Application;
using Db = Autodesk.AutoCAD.DatabaseServices;

namespace Gaudi.AutoCad;

/// <summary><c>plot</c> and <c>save</c>.</summary>
sealed partial class AutoCad
{
    const string PdfDevice = "DWG To PDF.pc3";

    /// <summary>
    /// Plots with the layout's own settings (area, scale, rotation), overriding the device, plot style and paper.
    /// Switches to the layout for the plot and back, and plots in the foreground.
    /// </summary>
    public void Plot(PlotBody p)
    {
        var doc = Doc();
        var db = doc.Database;
        if (PlotFactory.ProcessPlotState != ProcessPlotState.NotPlotting) throw new ApiError("busy", "AutoCAD is already plotting");
        var layouts = LayoutManager.Current;
        if (!layouts.LayoutExists(p.Layout!)) throw new ApiError("not_found", $"layout: no {p.Layout}");
        var current = layouts.CurrentLayout;
        var background = AcApp.GetSystemVariable("BACKGROUNDPLOT");
        try
        {
            layouts.CurrentLayout = p.Layout;
            AcApp.SetSystemVariable("BACKGROUNDPLOT", 0);
            using var tr = db.TransactionManager.StartTransaction();
            var layout = (Db.Layout)tr.GetObject(layouts.GetLayoutId(p.Layout), OpenMode.ForRead);
            var info = new PlotInfo { Layout = layout.ObjectId, OverrideSettings = PdfSettings(layout, p) };
            new PlotInfoValidator { MediaMatchingPolicy = MatchingPolicy.MatchEnabled }.Validate(info);
            using (var engine = PlotFactory.CreatePublishEngine())
            {
                engine.BeginPlot(null, null);
                engine.BeginDocument(info, doc.Name, null, 1, true, p.Path);
                engine.BeginPage(new PlotPageInfo(), info, true, null);
                engine.BeginGenerateGraphics(null);
                engine.EndGenerateGraphics(null);
                engine.EndPage(null);
                engine.EndDocument(null);
                engine.EndPlot(null);
            }
            tr.Commit();
        }
        finally
        {
            AcApp.SetSystemVariable("BACKGROUNDPLOT", background);
            layouts.CurrentLayout = current;
        }
    }

    /// <summary>
    /// In place through QSAVE, which also clears the drawing's modified state. Copies never rename the open drawing:
    /// DXF through <c>DxfOut</c>, DWG through a whole-drawing <c>Wblock</c>, which leaves out unused named objects.
    /// </summary>
    public string Save(string? copyTo, string? format)
    {
        var doc = Doc();
        var db = doc.Database;
        if (copyTo == null)
        {
            if (!doc.IsNamedDrawing) throw ApiError.Invalid("copyTo", "the drawing was never saved: give copyTo");
            if (doc.IsReadOnly) throw ApiError.Invalid("copyTo", "the drawing is read-only: give copyTo");
            doc.Editor.Command("_.QSAVE");
            return doc.Name;
        }
        if (format == "dxf")
            db.DxfOut(copyTo, 16, DwgVersion.Current);
        else
        {
            using var copy = db.Wblock();
            copy.SaveAs(copyTo, DwgVersion.Current);
        }
        return copyTo;
    }

    static PlotSettings PdfSettings(Db.Layout layout, PlotBody p)
    {
        var settings = new PlotSettings(layout.ModelType);
        settings.CopyFrom(layout);
        var validator = PlotSettingsValidator.Current;
        validator.SetPlotConfigurationName(settings, PdfDevice, null);
        validator.RefreshLists(settings);
        var papers = validator.GetCanonicalMediaNameList(settings).Cast<string>().ToList();
        var paper = p.Paper ?? layout.CanonicalMediaName;
        if (papers.Contains(paper)) validator.SetCanonicalMediaName(settings, paper);
        else if (p.Paper != null) throw new ApiError("not_found", $"paper: {PdfDevice} has no {p.Paper}");
        var style = validator.GetPlotStyleSheetList().Cast<string>().FirstOrDefault(s => s.Equals(p.PlotStyle, StringComparison.OrdinalIgnoreCase))
            ?? throw new ApiError("not_found", $"plotStyle: no {p.PlotStyle}");
        validator.SetCurrentStyleSheet(settings, style);
        return settings;
    }
}
