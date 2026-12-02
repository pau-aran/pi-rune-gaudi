using System;
using System.Collections.Generic;
using System.Linq;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.Geometry;
using Db = Autodesk.AutoCAD.DatabaseServices;

namespace Gaudi.AutoCad;

/// <summary>The <c>add</c> op: new entities from protocol entities, checked by the core.</summary>
sealed partial class AutoCad
{
    static void Add(Batch b, Entity n, string f)
    {
        var e = New(b, n, f);
        if (n.Layer != null) e.LayerId = Symbol(b, b.Db.LayerTableId, n.Layer, $"{f}.layer");
        if (n.Color is { } color) e.ColorIndex = color;
        if (n.Linetype != null) e.LinetypeId = Symbol(b, b.Db.LinetypeTableId, n.Linetype, $"{f}.linetype");
        Append(b, e);
        // Attributes and hatch loops need the entity in the drawing first.
        if (e is BlockReference r) AddAttributes(b, r, n.Attributes ?? [], $"{f}.attributes");
        if (e is Hatch h) Fill(b, h, n, f);
        Added(b, e);
    }

    /// <summary>Sets the drawing's defaults (layer, style, ...) before the given values, so the defaults do not override them.</summary>
    static T Fresh<T>(T e, Database db) where T : Db.Entity
    {
        e.SetDatabaseDefaults(db);
        return e;
    }

    static Db.Entity New(Batch b, Entity n, string f) => n.Type switch
    {
        "line" => Fresh(new Line(P3(n.Start!), P3(n.End!)), b.Db),
        "polyline" => NewPolyline(b, n),
        "circle" => Fresh(new Circle(P3(n.Center!), Vector3d.ZAxis, n.Radius!.Value), b.Db),
        "arc" => Fresh(new Arc(P3(n.Center!), n.Radius!.Value, Rad(n.StartAngle!.Value), Rad(n.EndAngle!.Value)), b.Db),
        "text" => NewText(b, n, f),
        "mtext" => NewMText(b, n, f),
        "insert" => NewInsert(b, n, f),
        "dimension" => NewDimension(b, n, f),
        _ => Fresh(new Hatch(), b.Db),
    };

    static Polyline NewPolyline(Batch b, Entity n)
    {
        var p = Fresh(new Polyline(), b.Db);
        for (var i = 0; i < n.Points!.Length; i++)
            p.AddVertexAt(i, new Point2d(n.Points[i][0], n.Points[i][1]), n.Bulges?[i] ?? 0, 0, 0);
        p.Closed = n.Closed == true;
        return p;
    }

    static DBText NewText(Batch b, Entity n, string f)
    {
        var t = Fresh(new DBText(), b.Db);
        t.Position = P3(n.Position!);
        t.TextString = n.Text;
        t.Height = n.Height ?? b.Db.Textsize;
        t.Rotation = Rad(n.Rotation ?? 0);
        if (n.Style != null) t.TextStyleId = Symbol(b, b.Db.TextStyleTableId, n.Style, $"{f}.style");
        return t;
    }

    static MText NewMText(Batch b, Entity n, string f)
    {
        var m = Fresh(new MText(), b.Db);
        m.Location = P3(n.Position!);
        m.Contents = n.Text;
        m.TextHeight = n.Height ?? b.Db.Textsize;
        m.Rotation = Rad(n.Rotation ?? 0);
        if (n.Style != null) m.TextStyleId = Symbol(b, b.Db.TextStyleTableId, n.Style, $"{f}.style");
        return m;
    }

    static BlockReference NewInsert(Batch b, Entity n, string f)
    {
        var r = Fresh(new BlockReference(P3(n.Position!), Symbol(b, b.Db.BlockTableId, n.Name!, $"{f}.name")), b.Db);
        r.Rotation = Rad(n.Rotation ?? 0);
        r.ScaleFactors = new Scale3d(n.Scale ?? 1);
        return r;
    }

    /// <summary>Like DIMLINEAR: vertical when the dimension line lies beside the points, else horizontal.</summary>
    static Dimension NewDimension(Batch b, Entity n, string f)
    {
        Point3d p1 = P3(n.Points![0]), p2 = P3(n.Points[1]), at = P3(n.Points[2]);
        Dimension d;
        if (n.Kind == "aligned")
            d = Fresh(new AlignedDimension { XLine1Point = p1, XLine2Point = p2, DimLinePoint = at }, b.Db);
        else
        {
            var beside = at.Y >= Math.Min(p1.Y, p2.Y) && at.Y <= Math.Max(p1.Y, p2.Y) && (at.X < Math.Min(p1.X, p2.X) || at.X > Math.Max(p1.X, p2.X));
            d = Fresh(new RotatedDimension { XLine1Point = p1, XLine2Point = p2, DimLinePoint = at, Rotation = beside ? Math.PI / 2 : 0 }, b.Db);
        }
        d.DimensionText = n.Text ?? "";
        if (n.Style != null) d.DimensionStyle = Symbol(b, b.Db.DimStyleTableId, n.Style, $"{f}.style");
        return d;
    }

    static void AddAttributes(Batch b, BlockReference r, Dictionary<string, string> values, string field)
    {
        var definitions = ((BlockTableRecord)b.Tr.GetObject(r.BlockTableRecord, OpenMode.ForRead)).Cast<ObjectId>()
            .Select(id => b.Tr.GetObject(id, OpenMode.ForRead)).OfType<AttributeDefinition>().Where(a => !a.Constant).ToList();
        var unknown = values.Keys.FirstOrDefault(tag => !definitions.Any(a => a.Tag.Equals(tag, StringComparison.OrdinalIgnoreCase)));
        if (unknown != null) throw new ApiError("not_found", $"{field}.{unknown}: the block has no such attribute");
        foreach (var definition in definitions)
        {
            var a = new AttributeReference();
            a.SetAttributeFromBlock(definition, r.BlockTransform);
            var given = values.FirstOrDefault(v => v.Key.Equals(definition.Tag, StringComparison.OrdinalIgnoreCase));
            if (given.Key != null) a.TextString = given.Value;
            r.AttributeCollection.AppendAttribute(a);
            b.Tr.AddNewlyCreatedDBObject(a, true);
        }
    }

    /// <summary>An associative hatch bounded by closed entities; the first is the outer loop.</summary>
    static void Fill(Batch b, Hatch h, Entity n, string f)
    {
        h.SetHatchPattern(HatchPatternType.PreDefined, n.Pattern ?? "SOLID");
        h.Associative = true;
        for (var i = 0; i < n.Boundary!.Length; i++)
        {
            var field = $"{f}.boundary[{i}]";
            if (Open(b.Tr, b.Db, n.Boundary[i], field) is not Curve { Closed: true } c) throw ApiError.Invalid(field, "not a closed curve");
            h.AppendLoop(i == 0 ? HatchLoopTypes.Outermost : HatchLoopTypes.Default, new ObjectIdCollection { c.ObjectId });
        }
        h.EvaluateHatch(true);
    }
}
