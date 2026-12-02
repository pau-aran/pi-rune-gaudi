using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;
using Autodesk.AutoCAD.ApplicationServices;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.EditorInput;
using AcApp = Autodesk.AutoCAD.ApplicationServices.Application;
using Db = Autodesk.AutoCAD.DatabaseServices;

namespace Gaudi.AutoCad;

/// <summary>The real AutoCAD behind <see cref="IAutoCad"/>. Create it on AutoCAD's main thread.</summary>
sealed partial class AutoCad : IAutoCad
{
    /// <summary>A hidden window on AutoCAD's main thread, to post work to it from the server's threads.</summary>
    readonly Control mainThread = new();
    readonly Queue<(Action Work, bool Command)> queue = new();
    Server? server;

    // Main thread only.
    bool running;
    int modal;

    public AutoCad() => _ = mainThread.Handle;

    /// <summary>The AutoCAD release, as in "2026".</summary>
    public static string Year => (AcApp.Version.Major, AcApp.Version.Minor) switch
    {
        (25, 0) => "2025",
        (25, 1) => "2026",
        (26, 0) => "2027",
        var (major, minor) => $"R{major}.{minor}",
    };

    /// <summary>No command, no modal dialog: work may run.</summary>
    bool Quiet => AcApp.IsQuiescent && modal == 0;

    /// <summary>Starts reporting AutoCAD's events to <paramref name="server"/>.</summary>
    public void Watch(Server server)
    {
        this.server = server;
        AcApp.Idle += (_, _) =>
        {
            if (Quiet) server.Busy(false);
            Drain();
        };
        AcApp.EnterModal += (_, _) =>
        {
            modal++;
            server.Busy(true);
        };
        AcApp.LeaveModal += (_, _) => modal--;
        AcApp.SystemVariableChanged += (_, e) =>
        {
            if (e.Name.Equals("CTAB", StringComparison.OrdinalIgnoreCase)) server.StatusChanged();
        };
        var docs = AcApp.DocumentManager;
        docs.DocumentCreated += (_, e) =>
        {
            Watch(e.Document);
            server.StatusChanged();
        };
        docs.DocumentActivated += (_, e) =>
        {
            server.UserChanged(); // the undo stack of the other drawing does not hold the agent's batches
            server.StatusChanged();
            server.Selection(SelectionOf(e.Document));
        };
        docs.DocumentDestroyed += (_, _) => server.StatusChanged();
        foreach (Document doc in docs) Watch(doc);
        server.StatusChanged();
    }

    void Watch(Document doc)
    {
        doc.CommandWillStart += (_, _) =>
        {
            if (!running) server!.Busy(true);
        };
        doc.ImpliedSelectionChanged += (_, _) =>
        {
            if (doc.IsActive) server!.Selection(SelectionOf(doc));
        };
        doc.Database.ObjectAppended += (_, e) => Changed(e.DBObject);
        doc.Database.ObjectModified += (_, e) => Changed(e.DBObject);
        doc.Database.ObjectErased += (_, e) => Changed(e.DBObject);
    }

    /// <summary>
    /// A change the server did not make, including the user's own Ctrl+Z, ends the agent's undo. Viewport entities
    /// change when the user zooms inside a layout viewport, so they do not count.
    /// </summary>
    void Changed(DBObject o)
    {
        if (!running && o is LayerTableRecord or Db.Entity and not Db.Viewport) server!.UserChanged();
    }

    public void Post(Action work, bool command)
    {
        lock (queue) queue.Enqueue((work, command));
        mainThread.BeginInvoke(Drain);
    }

    /// <summary>Runs queued work while AutoCAD is quiet. Called on the main thread when work is posted, when AutoCAD goes idle, and after command work.</summary>
    void Drain()
    {
        while (!running && Quiet)
        {
            (Action Work, bool Command) next;
            lock (queue)
            {
                if (queue.Count == 0) return;
                next = queue.Dequeue();
            }
            if (next.Command && AcApp.DocumentManager.MdiActiveDocument != null)
            {
                InCommand(next.Work);
                return;
            }
            InApplication(next.Work);
        }
    }

    void InApplication(Action work)
    {
        running = true;
        try
        {
            using (AcApp.DocumentManager.MdiActiveDocument?.LockDocument()) work();
        }
        finally { running = false; }
    }

    /// <summary>Runs work as a command: AutoCAD locks the document, and undo commands work. Drains the rest afterwards.</summary>
    void InCommand(Action work)
    {
        running = true;
        try
        {
            AcApp.DocumentManager.ExecuteInCommandContextAsync(_ =>
            {
                try { work(); }
                finally
                {
                    running = false;
                    mainThread.BeginInvoke(Drain);
                }
                return Task.CompletedTask;
            }, null);
        }
        catch (Exception)
        {
            // AutoCAD refused: the request fails as busy when its time is up.
            running = false;
        }
    }

    static Document Doc() => AcApp.DocumentManager.MdiActiveDocument ?? throw new ApiError("no_document", "no drawing is open");

    public Status Status()
    {
        var docs = AcApp.DocumentManager.Cast<Document>()
            .Select(d => new DocumentInfo(Path.GetFileName(d.Name), d.IsNamedDrawing ? d.Name : null, d.IsActive, Modified(d)))
            .ToList();
        var active = AcApp.DocumentManager.MdiActiveDocument;
        return new(Year, docs, active == null ? null : Units(active.Database.Insunits), active == null ? null : (string)AcApp.GetSystemVariable("CTAB"), false);
    }

    /// <summary>DBMOD only covers the active drawing; the COM document knows for each one.</summary>
    static bool Modified(Document doc)
    {
        try { return !((dynamic)doc.GetAcadDocument()).Saved; }
        catch (Exception) { return false; }
    }

    static string Units(UnitsValue units) => units switch
    {
        UnitsValue.Undefined => "unitless",
        UnitsValue.Millimeters => "mm",
        UnitsValue.Centimeters => "cm",
        UnitsValue.Decimeters => "dm",
        UnitsValue.Meters => "m",
        UnitsValue.Kilometers => "km",
        UnitsValue.Inches => "in",
        UnitsValue.Feet => "ft",
        _ => units.ToString().ToLowerInvariant(),
    };

    public Info Info()
    {
        var db = Doc().Database;
        using var tr = db.TransactionManager.StartOpenCloseTransaction();
        var layers = Records<LayerTableRecord>(tr, db.LayerTableId)
            .Select(l => new Layer(l.Name, l.Color.ColorIndex, ((LinetypeTableRecord)tr.GetObject(l.LinetypeObjectId, OpenMode.ForRead)).Name, !l.IsOff, l.IsFrozen, l.IsLocked, 0))
            .ToList();
        var blocks = Records<BlockTableRecord>(tr, db.BlockTableId)
            .Where(b => !b.IsLayout && !b.IsAnonymous)
            .Select(b => new Block(b.Name, 0))
            .ToList();
        var layouts = ((DBDictionary)tr.GetObject(db.LayoutDictionaryId, OpenMode.ForRead)).Cast<DBDictionaryEntry>()
            .Select(e => (Db.Layout)tr.GetObject(e.Value, OpenMode.ForRead))
            .OrderBy(l => l.TabOrder)
            .Select(l => new Layout(l.LayoutName, l.CanonicalMediaName, l.CurrentStyleSheet))
            .ToList();
        var textStyles = Records<TextStyleTableRecord>(tr, db.TextStyleTableId).Where(s => !s.IsShapeFile && s.Name != "").Select(s => s.Name).ToList();
        var dimStyles = Records<DimStyleTableRecord>(tr, db.DimStyleTableId).Select(s => s.Name).ToList();
        tr.Commit();
        return new(layers, blocks, layouts, textStyles, dimStyles, null);
    }

    static IEnumerable<T> Records<T>(Transaction tr, ObjectId table) where T : SymbolTableRecord =>
        ((SymbolTable)tr.GetObject(table, OpenMode.ForRead)).Cast<ObjectId>().Select(id => (T)tr.GetObject(id, OpenMode.ForRead));

    public IEnumerable<Entity> Entities()
    {
        var db = Doc().Database;
        using var tr = db.TransactionManager.StartOpenCloseTransaction();
        var space = (BlockTableRecord)tr.GetObject(db.CurrentSpaceId, OpenMode.ForRead);
        foreach (ObjectId id in space)
            yield return Read(tr, (Db.Entity)tr.GetObject(id, OpenMode.ForRead));
    }

    public IReadOnlyList<string> Selection() => SelectionOf(Doc());

    static IReadOnlyList<string> SelectionOf(Document doc)
    {
        var result = doc.Editor.SelectImplied();
        return result.Status == PromptStatus.OK ? result.Value.GetObjectIds().Select(id => id.Handle.ToString()).ToList() : [];
    }
}
