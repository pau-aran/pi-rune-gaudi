using System;
using System.Collections.Generic;
using System.Linq;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.Geometry;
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
        return entity.Type == "other" ? entity with { ClassName = e.GetRXClass().Name } : e switch
        {
            Line l => entity with { Start = P(l.StartPoint), End = P(l.EndPoint), Length = l.Length },
            Polyline p => ReadPolyline(entity, p),
            Circle c => entity with { Center = P(c.Center), Radius = c.Radius },
            Arc a => entity with { Center = P(a.Center), Radius = a.Radius, StartAngle = Deg(a.StartAngle), EndAngle = Deg(a.EndAngle) },
            DBText t => entity with { Position = P(t.Position), Text = t.TextString, Height = t.Height, Rotation = Deg(t.Rotation), Style = t.TextStyleName },
            MText m => entity with { Position = P(m.Location), Text = m.Text, Height = m.TextHeight, Rotation = Deg(m.Rotation), Style = m.TextStyleName },
            BlockReference r => ReadInsert(tr, entity, r),
            Dimension d => ReadDimension(entity, d),
            Hatch h => entity with { Pattern = h.PatternName, Area = HatchArea(h) },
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
        RotatedDimension or AlignedDimension or LineAngularDimension2 or Point3AngularDimension or RadialDimension or DiametricDimension => "dimension",
        Hatch => "hatch",
        _ => "other",
    };

    static double[] P(Point3d p) => [p.X, p.Y];

    static double[] P(Point2d p) => [p.X, p.Y];

    static double Deg(double radians) => radians * 180 / Math.PI;

    static Entity ReadPolyline(Entity entity, Polyline p)
    {
        var points = Enumerable.Range(0, p.NumberOfVertices).Select(i => P(p.GetPoint2dAt(i))).ToArray();
        var bulges = Enumerable.Range(0, p.NumberOfVertices).Select(p.GetBulgeAt).ToArray();
        return entity with
        {
            Points = points,
            Bulges = bulges.All(b => b == 0) ? null : bulges,
            Closed = p.Closed,
            Length = p.Length,
            Area = p.Closed ? p.Area : null,
        };
    }

    static Entity ReadInsert(Transaction tr, Entity entity, BlockReference r)
    {
        var attributes = new Dictionary<string, string>();
        foreach (ObjectId id in r.AttributeCollection)
        {
            var a = (AttributeReference)tr.GetObject(id, OpenMode.ForRead);
            attributes[a.Tag] = a.TextString;
        }
        return entity with
        {
            Name = BlockName(tr, r),
            Position = P(r.Position),
            Rotation = Deg(r.Rotation),
            Scale = r.ScaleFactors.X,
            Attributes = attributes.Count == 0 ? null : attributes,
        };
    }

    /// <summary>The block's own name, also for dynamic blocks, whose references point to an anonymous copy.</summary>
    static string BlockName(Transaction tr, BlockReference r) =>
        ((BlockTableRecord)tr.GetObject(r.DynamicBlockTableRecord, OpenMode.ForRead)).Name;

    static Entity ReadDimension(Entity entity, Dimension d)
    {
        var (kind, points) = d switch
        {
            RotatedDimension r => ("linear", new[] { r.XLine1Point, r.XLine2Point, r.DimLinePoint }),
            AlignedDimension a => ("aligned", new[] { a.XLine1Point, a.XLine2Point, a.DimLinePoint }),
            LineAngularDimension2 l => ("angular", new[] { l.XLine1Start, l.XLine1End, l.XLine2Start, l.XLine2End, l.ArcPoint }),
            Point3AngularDimension p => ("angular", new[] { p.CenterPoint, p.XLine1Point, p.XLine2Point, p.ArcPoint }),
            RadialDimension r => ("radial", new[] { r.Center, r.ChordPoint }),
            DiametricDimension m => ("diameter", new[] { m.ChordPoint, m.FarChordPoint }),
            _ => throw new InvalidOperationException(d.GetRXClass().Name),
        };
        return entity with
        {
            Kind = kind,
            Points = points.Select(P).ToArray(),
            Measurement = d.Measurement,
            Text = d.DimensionText,
            Style = d.DimensionStyleName,
            Associative = d.GetPersistentReactorIds().Cast<ObjectId>().Any(id => id.ObjectClass.Name == "AcDbDimAssoc"),
        };
    }

    /// <summary>AutoCAD throws for hatches with open or self-crossing loops.</summary>
    static double? HatchArea(Hatch h)
    {
        try { return h.Area; }
        catch (Autodesk.AutoCAD.Runtime.Exception) { return null; }
    }
}
