namespace Gaudi;

/// <summary>An AutoCAD with one open drawing held in memory. Work runs on a thread pool thread, one at a time.</summary>
sealed class FakeCad : IAutoCad
{
    readonly object mainThread = new();

    /// <summary>AutoCAD is in a command: posted work waits in <see cref="Queued"/>.</summary>
    public bool Stalled;
    public readonly List<Action> Queued = [];
    public readonly List<bool> Posted = [];

    public bool NoDocument;
    public Status StatusResult = new("2026", [new("plano.dwg", @"C:\obra\plano.dwg", true, false)], "mm", "Model", false);
    public List<Entity> Drawing = [];
    public List<string> Selected = [];

    public void Post(Action work, bool command)
    {
        lock (mainThread)
        {
            Posted.Add(command);
            if (Stalled) { Queued.Add(work); return; }
        }
        Task.Run(() => { lock (mainThread) work(); });
    }

    /// <summary>The command ends: AutoCAD runs what was queued.</summary>
    public void Resume()
    {
        lock (mainThread)
        {
            Stalled = false;
            foreach (var work in Queued) work();
            Queued.Clear();
        }
    }

    public Status Status() => StatusResult;

    void Document()
    {
        if (NoDocument) throw new ApiError("no_document", "no drawing is open");
    }

    public Info Info()
    {
        Document();
        return new(
            [new("0", 7, "Continuous", true, false, false, 0), new("TABIQUES", 1, "Continuous", true, false, false, 0)],
            [new("PUERTA_80", 0)],
            [new("A1-Planta", "ISO_A1_(841.00_x_594.00_MM)", "monocromo.ctb")],
            ["Standard"],
            ["ISO-25"],
            null);
    }

    public IEnumerable<Entity> Entities()
    {
        Document();
        return Drawing;
    }

    public IReadOnlyList<string> Selection()
    {
        Document();
        return Selected;
    }

    public (IReadOnlyList<string> Handles, bool Zoom, bool Highlight)? Shown;

    public void Show(IReadOnlyList<string> handles, bool zoom, bool highlight)
    {
        Document();
        var unknown = handles.FirstOrDefault(h => !Drawing.Any(e => e.Handle == h));
        if (unknown != null) throw new ApiError("not_found", $"no entity {unknown}");
        Shown = (handles, zoom, highlight);
    }

    public readonly List<IReadOnlyList<EditOp>> Edits = [];
    public ApiError? EditFails;

    /// <summary>Deletes for <c>delete</c>; reports every other op as a change to its first handle.</summary>
    public IReadOnlyList<Change> Edit(IReadOnlyList<EditOp> ops)
    {
        Document();
        if (EditFails != null) throw EditFails;
        Edits.Add(ops);
        return ops.Select(o => new Change(o.Op == "delete" ? "deleted" : "modified", o.Handles?[0] ?? "0", "line", "0", new Entity { Type = "line" }, o.Op == "delete" ? null : new Entity { Type = "line" })).ToList();
    }

    public (double[] Window, int Width, int Height)? Snapped;

    public byte[] Snapshot(double[] window, int width, int height)
    {
        Document();
        Snapped = (window, width, height);
        return [0x89, 0x50, 0x4E, 0x47];
    }
}
