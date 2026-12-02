using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Linq;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.EditorInput;
using Autodesk.AutoCAD.Geometry;
using Autodesk.AutoCAD.GraphicsSystem;
using Db = Autodesk.AutoCAD.DatabaseServices;

namespace Gaudi.AutoCad;

/// <summary><c>show</c> and <c>snapshot</c>.</summary>
sealed partial class AutoCad
{
    /// <summary>What the last <c>show</c> highlighted. Main thread only.</summary>
    List<ObjectId> highlighted = [];

    /// <summary>The entity with <paramref name="handle"/> in the current space, or <c>not_found</c> naming <paramref name="field"/>.</summary>
    static Db.Entity Open(Transaction tr, Database db, string handle, string field, OpenMode mode = OpenMode.ForRead)
    {
        if (long.TryParse(handle, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var value)
            && db.TryGetObjectId(new Handle(value), out var id) && !id.IsErased
            && tr.GetObject(id, OpenMode.ForRead) is Db.Entity e && e.OwnerId == db.CurrentSpaceId)
        {
            if (mode == OpenMode.ForWrite) e.UpgradeOpen();
            return e;
        }
        throw new ApiError("not_found", $"{field}: no entity {handle} in the current space");
    }

    public void Show(IReadOnlyList<string> handles, bool zoom, bool highlight)
    {
        var doc = Doc();
        var db = doc.Database;
        using var tr = db.TransactionManager.StartOpenCloseTransaction();
        var entities = handles.Select((h, i) => Open(tr, db, h, $"handles[{i}]")).ToList();
        foreach (var id in highlighted.Where(id => id.Database == db && !id.IsErased))
            ((Db.Entity)tr.GetObject(id, OpenMode.ForRead)).Unhighlight();
        highlighted = highlight ? entities.Select(e => e.ObjectId).ToList() : [];
        if (highlight) entities.ForEach(e => e.Highlight());
        var bounds = entities.Select(e => e.Bounds).OfType<Extents3d>().ToList();
        if (zoom && bounds.Count > 0)
        {
            var box = bounds[0];
            foreach (var b in bounds) box.AddExtents(b);
            Zoom(doc.Editor, box);
        }
        tr.Commit();
    }

    /// <summary>Sets the view to <paramref name="box"/> (world coordinates) with a margin, keeping the view's shape.</summary>
    static void Zoom(Editor ed, Extents3d box)
    {
        using var view = ed.GetCurrentView();
        var worldToView = (Matrix3d.Rotation(-view.ViewTwist, view.ViewDirection, view.Target)
            * Matrix3d.Displacement(view.Target - Point3d.Origin)
            * Matrix3d.PlaneToWorld(view.ViewDirection)).Inverse();
        box.TransformBy(worldToView);
        var width = Math.Max((box.MaxPoint.X - box.MinPoint.X) * 1.2, 1);
        var height = Math.Max((box.MaxPoint.Y - box.MinPoint.Y) * 1.2, 1);
        var shape = view.Width / view.Height;
        if (width / height < shape) width = height * shape;
        else height = width / shape;
        view.CenterPoint = new Point2d((box.MinPoint.X + box.MaxPoint.X) / 2, (box.MinPoint.Y + box.MaxPoint.Y) / 2);
        view.Width = width;
        view.Height = height;
        ed.SetCurrentView(view);
    }

    /// <summary>Renders the current space off screen, in plan, on black as in AutoCAD's model space.</summary>
    public byte[] Snapshot(double[] window, int width, int height)
    {
        var doc = Doc();
        var db = doc.Database;
        var graphics = doc.GraphicsManager;
        using var descriptor = new KernelDescriptor();
        descriptor.addRequirement(KernelDescriptor.Drawing3D);
        var kernel = Manager.AcquireGraphicsKernel(descriptor);
        using var device = graphics.CreateAutoCADOffScreenDevice(kernel);
        using var model = graphics.CreateAutoCADModel(kernel);
        using var view = new View();
        device.OnSize(new Size(width, height));
        device.DeviceRenderType = RendererType.Default;
        device.BackgroundColor = Color.Black;
        device.Add(view);
        using var tr = db.TransactionManager.StartOpenCloseTransaction();
        view.Add((BlockTableRecord)tr.GetObject(db.CurrentSpaceId, OpenMode.ForRead), model);
        var center = new Point3d((window[0] + window[2]) / 2, (window[1] + window[3]) / 2, 0);
        view.SetView(center + Vector3d.ZAxis, center, Vector3d.YAxis, window[2] - window[0], window[3] - window[1]);
        device.Update();
        using var bitmap = view.GetSnapshot(new Rectangle(0, 0, width, height));
        view.EraseAll();
        device.EraseAll();
        tr.Commit();
        using var png = new MemoryStream();
        bitmap.Save(png, ImageFormat.Png);
        return png.ToArray();
    }
}
