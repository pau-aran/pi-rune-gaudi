using Autodesk.AutoCAD.DatabaseServices;
using Db = Autodesk.AutoCAD.DatabaseServices;

namespace Gaudi.AutoCad;

/// <summary>Reads AutoCAD entities into protocol entities.</summary>
sealed partial class AutoCad
{
    static Entity Read(Transaction tr, Db.Entity e)
    {
        var entity = new Entity
        {
            Handle = e.Handle.ToString(),
            Type = TypeOf(e),
            Layer = e.Layer,
            Color = e.ColorIndex,
            Linetype = e.Linetype,
            Bbox = e.Bounds is { } b ? [b.MinPoint.X, b.MinPoint.Y, b.MaxPoint.X, b.MaxPoint.Y] : null,
        };
        return e switch
        {
            BlockReference r when entity.Type == "insert" => entity with { Name = BlockName(tr, r) },
            _ when entity.Type == "other" => entity with { ClassName = e.GetRXClass().Name },
            _ => entity,
        };
    }

    static string TypeOf(Db.Entity e) => e switch
    {
        Line => "line",
        Polyline => "polyline",
        Circle => "circle",
        Arc => "arc",
        AttributeDefinition => "other",
        DBText => "text",
        MText => "mtext",
        Table or MInsertBlock => "other",
        BlockReference => "insert",
        Dimension => "dimension",
        Hatch => "hatch",
        _ => "other",
    };

    /// <summary>The block's own name, also for dynamic blocks, whose references point to an anonymous copy.</summary>
    static string BlockName(Transaction tr, BlockReference r) =>
        ((BlockTableRecord)tr.GetObject(r.DynamicBlockTableRecord, OpenMode.ForRead)).Name;
}
