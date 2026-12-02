using System;
using System.Collections.Generic;
using System.Linq;
using Autodesk.AutoCAD.Colors;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.Geometry;
using Db = Autodesk.AutoCAD.DatabaseServices;

namespace Gaudi.AutoCad;

/// <summary><c>edit</c>: ops already checked by the core, applied in one transaction and one undo group.</summary>
sealed partial class AutoCad
{
    /// <summary>One batch in progress: its transaction, drawing and changes so far.</summary>
    sealed record Batch(Transaction Tr, Database Db, List<Change> Changes);

    /// <summary>
    /// Runs in command context. An UNDO mark before the group lets undo step back exactly to the start of
    /// the batch; the group makes the batch one Ctrl+Z. A dry run aborts its transaction and leaves the undo stack alone.
    /// </summary>
    public IReadOnlyList<Change> Edit(IReadOnlyList<EditOp> ops, bool commit)
    {
        var doc = Doc();
        var changes = new List<Change>();
        if (!commit)
        {
            using var dry = doc.Database.TransactionManager.StartTransaction();
            var trial = new Batch(dry, doc.Database, changes);
            for (var i = 0; i < ops.Count; i++) Apply(trial, ops[i], $"ops[{i}]");
            dry.Abort();
            return changes;
        }
        var ed = doc.Editor;
        ed.Command("_.UNDO", "_Mark");
        ed.Command("_.UNDO", "_BEgin");
        var done = false;
        try
        {
            using (var tr = doc.Database.TransactionManager.StartTransaction())
            {
                var batch = new Batch(tr, doc.Database, changes);
                for (var i = 0; i < ops.Count; i++) Apply(batch, ops[i], $"ops[{i}]");
                tr.Commit();
            }
            done = true;
        }
        finally
        {
            ed.Command("_.UNDO", "_End");
            if (!done) ed.Command("_.UNDO", "_Back"); // nothing changed: take the mark away again
        }
        return changes;
    }

    /// <summary>Each batch began with an UNDO mark: stepping back to it once per batch undoes exactly the batches.</summary>
    public void Undo(int batches)
    {
        var ed = Doc().Editor;
        for (var i = 0; i < batches; i++) ed.Command("_.UNDO", "_Back");
    }

    static void Apply(Batch b, EditOp o, string f)
    {
        try
        {
            switch (o.Op)
            {
                case "add": Add(b, o.Entity!, $"{f}.entity"); break;
                case "move": Transform(b, o.Handles!, f, Matrix3d.Displacement(V(o.Delta!)), copy: false); break;
                case "copy": Transform(b, o.Handles!, f, Matrix3d.Displacement(V(o.Delta!)), copy: true); break;
                case "rotate": Transform(b, o.Handles!, f, Matrix3d.Rotation(Rad(o.Angle!.Value), Vector3d.ZAxis, P3(o.Base!)), copy: false); break;
                case "scale": Transform(b, o.Handles!, f, Matrix3d.Scaling(o.Factor!.Value, P3(o.Base!)), copy: false); break;
                case "mirror": Transform(b, o.Handles!, f, Matrix3d.Mirroring(new Line3d(P3(o.Line![0]), P3(o.Line[1]))), copy: o.Keep == true); break;
                case "offset": Offset(b, o, f); break;
                case "stretch": Stretch(b, o.Window!, V(o.Delta!)); break;
                case "delete": Delete(b, o.Handles!, f); break;
                case "set": Set(b, o.Handles!, o.Props!, f); break;
                default: LayerOp(b, o, f); break;
            }
        }
        catch (Autodesk.AutoCAD.Runtime.Exception e)
        {
            throw new ApiError("invalid", $"{f}: AutoCAD refused it ({e.ErrorStatus})");
        }
    }

    static Point3d P3(double[] p) => new(p[0], p[1], 0);

    static Vector3d V(double[] p) => new(p[0], p[1], 0);

    static double Rad(double degrees) => degrees * Math.PI / 180;

    static void Write(DBObject o)
    {
        if (!o.IsWriteEnabled) o.UpgradeOpen();
    }

    static List<Db.Entity> OpenAll(Batch b, string[] handles, string f) =>
        handles.Select((h, i) => Open(b.Tr, b.Db, h, $"{f}.handles[{i}]")).DistinctBy(e => e.ObjectId).ToList();

    static void Added(Batch b, Db.Entity e)
    {
        var after = Read(b.Tr, e);
        b.Changes.Add(new("added", after.Handle!, after.Type, after.Layer, null, after));
    }

    static void Modified(Batch b, Entity before, Db.Entity e)
    {
        var after = Read(b.Tr, e);
        b.Changes.Add(new("modified", after.Handle!, after.Type, after.Layer, before, after));
    }

    static void Append(Batch b, Db.Entity e)
    {
        var space = (BlockTableRecord)b.Tr.GetObject(b.Db.CurrentSpaceId, OpenMode.ForWrite);
        space.AppendEntity(e);
        b.Tr.AddNewlyCreatedDBObject(e, true);
    }

    static void Transform(Batch b, string[] handles, string f, Matrix3d m, bool copy)
    {
        var entities = OpenAll(b, handles, f);
        if (!copy)
        {
            foreach (var e in entities)
            {
                var before = Read(b.Tr, e);
                Write(e);
                e.TransformBy(m);
                Modified(b, before, e);
            }
            return;
        }
        // A deep clone also copies block attributes, which GetTransformedCopy leaves behind.
        var map = new IdMapping();
        b.Db.DeepCloneObjects(new ObjectIdCollection(entities.Select(e => e.ObjectId).ToArray()), b.Db.CurrentSpaceId, map, false);
        foreach (var e in entities)
        {
            var clone = (Db.Entity)b.Tr.GetObject(map[e.ObjectId].Value, OpenMode.ForWrite);
            clone.TransformBy(m);
            Added(b, clone);
        }
    }

    /// <summary>Of the offsets to either side, keeps the one nearest the <c>side</c> point.</summary>
    static void Offset(Batch b, EditOp o, string f)
    {
        var curve = Open(b.Tr, b.Db, o.Handle!, $"{f}.handle") as Curve ?? throw ApiError.Invalid($"{f}.handle", "not a line, polyline, arc or circle");
        var side = P3(o.Side!);
        var candidates = new List<Curve>();
        foreach (var distance in new[] { o.Distance!.Value, -o.Distance.Value })
        {
            try { candidates.AddRange(curve.GetOffsetCurves(distance).Cast<Curve>()); }
            catch (Autodesk.AutoCAD.Runtime.Exception) { /* no offset to that side, as inside a small circle */ }
        }
        var best = candidates.MinBy(c => c.GetClosestPointTo(side, false).DistanceTo(side))
            ?? throw ApiError.Invalid($"{f}.distance", "AutoCAD cannot offset this curve by that distance");
        foreach (var other in candidates.Where(c => c != best)) other.Dispose();
        Append(b, best);
        Added(b, best);
    }

    /// <summary>Like STRETCH with a crossing window: moves what lies inside, stretches what crosses, skips locked layers.</summary>
    static void Stretch(Batch b, double[] w, Vector3d delta)
    {
        bool Inside(Point3d p) => p.X >= w[0] && p.X <= w[2] && p.Y >= w[1] && p.Y <= w[3];
        var space = (BlockTableRecord)b.Tr.GetObject(b.Db.CurrentSpaceId, OpenMode.ForRead);
        foreach (ObjectId id in space)
        {
            var e = (Db.Entity)b.Tr.GetObject(id, OpenMode.ForRead);
            if (e.Bounds is not { } box || box.MinPoint.X > w[2] || box.MaxPoint.X < w[0] || box.MinPoint.Y > w[3] || box.MaxPoint.Y < w[1]) continue;
            if (((LayerTableRecord)b.Tr.GetObject(e.LayerId, OpenMode.ForRead)).IsLocked) continue;
            var points = new Point3dCollection();
            e.GetStretchPoints(points);
            var moving = Enumerable.Range(0, points.Count).Where(i => Inside(points[i])).ToArray();
            var whole = Inside(box.MinPoint) && Inside(box.MaxPoint);
            if (!whole && moving.Length == 0) continue;
            var before = Read(b.Tr, e);
            Write(e);
            if (whole) e.TransformBy(Matrix3d.Displacement(delta));
            else e.MoveStretchPointsAt(new IntegerCollection(moving), delta);
            Modified(b, before, e);
        }
    }

    static void Delete(Batch b, string[] handles, string f)
    {
        foreach (var e in OpenAll(b, handles, f))
        {
            var before = Read(b.Tr, e);
            Write(e);
            e.Erase();
            b.Changes.Add(new("deleted", before.Handle!, before.Type, before.Layer, before, null));
        }
    }

    static void Set(Batch b, string[] handles, Props p, string f)
    {
        foreach (var e in OpenAll(b, handles, f))
        {
            var before = Read(b.Tr, e);
            Write(e);
            if (p.Layer != null) e.LayerId = Symbol(b, b.Db.LayerTableId, p.Layer, $"{f}.props.layer");
            if (p.Color is { } color) e.ColorIndex = color;
            if (p.Linetype != null) e.LinetypeId = Symbol(b, b.Db.LinetypeTableId, p.Linetype, $"{f}.props.linetype");
            if (p.Text != null) SetText(e, p.Text, $"{f}.props.text");
            if (p.Height is { } height) SetHeight(e, height, $"{f}.props.height");
            if (p.Attributes != null) SetAttributes(b, e, p.Attributes, $"{f}.props.attributes");
            Modified(b, before, e);
        }
    }

    static void SetText(Db.Entity e, string text, string field)
    {
        switch (e)
        {
            case DBText t: t.TextString = text; break;
            case MText m: m.Contents = text; break;
            case Dimension d: d.DimensionText = text; break;
            default: throw ApiError.Invalid(field, $"{e.Handle} has no text");
        }
    }

    static void SetHeight(Db.Entity e, double height, string field)
    {
        switch (e)
        {
            case DBText t: t.Height = height; break;
            case MText m: m.TextHeight = height; break;
            default: throw ApiError.Invalid(field, $"{e.Handle} has no text height");
        }
    }

    static void SetAttributes(Batch b, Db.Entity e, Dictionary<string, string> values, string field)
    {
        if (e is not BlockReference r) throw ApiError.Invalid(field, $"{e.Handle} is not a block insert");
        var attributes = r.AttributeCollection.Cast<ObjectId>()
            .Select(id => (AttributeReference)b.Tr.GetObject(id, OpenMode.ForRead))
            .ToDictionary(a => a.Tag, StringComparer.OrdinalIgnoreCase);
        foreach (var (tag, value) in values)
        {
            var a = attributes.GetValueOrDefault(tag) ?? throw new ApiError("not_found", $"{field}.{tag}: {e.Handle} has no such attribute");
            Write(a);
            a.TextString = value;
        }
    }

    /// <summary>The record named <paramref name="name"/> in a symbol table (layers, linetypes, styles, blocks).</summary>
    static ObjectId Symbol(Batch b, ObjectId table, string name, string field)
    {
        var t = (SymbolTable)b.Tr.GetObject(table, OpenMode.ForRead);
        return t.Has(name) ? t[name] : throw new ApiError("not_found", $"{field}: no {name}");
    }

    static void LayerOp(Batch b, EditOp o, string f)
    {
        var table = (LayerTable)b.Tr.GetObject(b.Db.LayerTableId, OpenMode.ForRead);
        var p = o.Props ?? new Props();
        var name = o.Name!;
        if (o.Action == "create")
        {
            if (table.Has(name)) throw ApiError.Invalid($"{f}.name", $"layer {name} exists");
            SymbolUtilityServices.ValidateSymbolName(name, false);
            var created = new LayerTableRecord { Name = name };
            Write(table);
            table.Add(created);
            b.Tr.AddNewlyCreatedDBObject(created, true);
            SetLayer(b, created, p, f);
            return;
        }
        var layer = (LayerTableRecord)b.Tr.GetObject(Symbol(b, b.Db.LayerTableId, name, $"{f}.name"), OpenMode.ForWrite);
        switch (o.Action)
        {
            case "rename":
                if (table.Has(p.NewName!)) throw ApiError.Invalid($"{f}.props.newName", $"layer {p.NewName} exists");
                SymbolUtilityServices.ValidateSymbolName(p.NewName, false);
                layer.Name = p.NewName;
                break;
            case "delete":
                DeleteLayer(b, layer, f);
                break;
            default:
                SetLayer(b, layer, p, f);
                break;
        }
    }

    static void DeleteLayer(Batch b, LayerTableRecord layer, string f)
    {
        if (layer.ObjectId == b.Db.Clayer) throw ApiError.Invalid($"{f}.name", "the current layer cannot be deleted");
        var ids = new ObjectIdCollection { layer.ObjectId };
        b.Db.Purge(ids); // keeps only what nothing uses: not layer 0, Defpoints or a layer with entities
        if (ids.Count == 0) throw ApiError.Invalid($"{f}.name", $"layer {layer.Name} is in use");
        layer.Erase();
    }

    static void SetLayer(Batch b, LayerTableRecord layer, Props p, string f)
    {
        if (p.Color is { } color) layer.Color = Color.FromColorIndex(ColorMethod.ByAci, (short)color);
        if (p.Linetype != null) layer.LinetypeObjectId = Symbol(b, b.Db.LinetypeTableId, p.Linetype, $"{f}.props.linetype");
        if (p.On is { } on) layer.IsOff = !on;
        if (p.Frozen is { } frozen)
        {
            if (frozen && layer.ObjectId == b.Db.Clayer) throw ApiError.Invalid($"{f}.props.frozen", "the current layer cannot be frozen");
            layer.IsFrozen = frozen;
        }
        if (p.Locked is { } locked) layer.IsLocked = locked;
    }
}
