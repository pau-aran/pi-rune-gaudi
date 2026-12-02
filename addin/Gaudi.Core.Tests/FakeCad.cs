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
    public int DryRuns;
    public ApiError? EditFails;

    /// <summary>Reports each op as a change to its first handle: <c>delete</c> deletes, <c>move</c> moves the box, others keep it.</summary>
    public IReadOnlyList<Change> Edit(IReadOnlyList<EditOp> ops, bool commit)
    {
        Document();
        if (EditFails != null) throw EditFails;
        if (commit) Edits.Add(ops);
        else DryRuns++;
        return ops.Select(o =>
        {
            var before = Drawing.FirstOrDefault(e => e.Handle == o.Handles?[0]) ?? new Entity { Handle = "0", Type = "line" };
            var d = o.Delta ?? [0, 0];
            var after = before.Bbox is { } b ? before with { Bbox = [b[0] + d[0], b[1] + d[1], b[2] + d[0], b[3] + d[1]] } : before;
            return new Change(o.Op == "delete" ? "deleted" : "modified", before.Handle!, before.Type, before.Layer, before, o.Op == "delete" ? null : after);
        }).ToList();
    }

    public readonly List<int> Undone = [];

    public void Undo(int batches)
    {
        Document();
        Undone.Add(batches);
    }

    public PlotBody? Plotted;

    public void Plot(PlotBody plot)
    {
        Document();
        if (plot.Layout != "A1-Planta") throw new ApiError("not_found", $"layout: no {plot.Layout}");
        Plotted = plot;
    }

    public (string? CopyTo, string? Format)? Saved;

    public string Save(string? copyTo, string? format)
    {
        Document();
        Saved = (copyTo, format);
        StatusResult = StatusResult with { Documents = [StatusResult.Documents[0] with { Modified = false }] };
        return copyTo ?? StatusResult.Documents[0].Path!;
    }

    public bool SnapshotFails;
    public (double[] Window, int Width, int Height)? Snapped;

    public byte[] Snapshot(double[] window, int width, int height)
    {
        Document();
        if (SnapshotFails) throw new InvalidOperationException("no graphics");
        Snapped = (window, width, height);
        return [0x89, 0x50, 0x4E, 0x47];
    }
}
