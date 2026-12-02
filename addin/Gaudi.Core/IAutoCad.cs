namespace Gaudi;

/// <summary>
/// The seam between the server and AutoCAD. The add-in implements it; tests fake it.
/// Every member except <see cref="Post"/> is called only from inside work given to <see cref="Post"/>,
/// that is on AutoCAD's main thread. Members that need a drawing throw <c>no_document</c> when none is open.
/// </summary>
public interface IAutoCad
{
    /// <summary>Queues work to run once on AutoCAD's main thread when AutoCAD is idle; in command context when <paramref name="command"/>.</summary>
    void Post(Action work, bool command);

    Status Status();

    /// <summary>Tables of the active drawing. The server fills in counts and extents.</summary>
    Info Info();

    /// <summary>The entities of the current space of the active drawing.</summary>
    IEnumerable<Entity> Entities();

    /// <summary>Handles of the user's current selection in the active drawing.</summary>
    IReadOnlyList<string> Selection();

    /// <summary>Highlights the entities, in place of the last ones, and zooms to them. Fails with <c>not_found</c> naming the unknown handle.</summary>
    void Show(IReadOnlyList<string> handles, bool zoom, bool highlight);

    /// <summary>A PNG image, <paramref name="width"/> by <paramref name="height"/> pixels, of <paramref name="window"/>, which has the same aspect ratio.</summary>
    byte[] Snapshot(double[] window, int width, int height);

    /// <summary>
    /// Applies checked ops as one undo group, in command context. All or nothing: on failure nothing changes and
    /// the error names the op, as in <c>ops[2].handles[0]</c>. Without <paramref name="commit"/>, a dry run: the same
    /// changes are reported, then rolled back, and the undo stack is left alone.
    /// </summary>
    IReadOnlyList<Change> Edit(IReadOnlyList<EditOp> ops, bool commit);

    /// <summary>Undoes the last <paramref name="batches"/> batches of <see cref="Edit"/>, in command context.</summary>
    void Undo(int batches);

    /// <summary>
    /// Plots one layout to a one-page PDF with <c>DWG To PDF.pc3</c>, overwriting <c>path</c>. Fails with <c>not_found</c>
    /// for an unknown layout, plot style or paper.
    /// </summary>
    void Plot(PlotBody plot);

    /// <summary>
    /// Saves the drawing in place (in command context), or writes a copy to <paramref name="copyTo"/> in
    /// <paramref name="format"/> without renaming the open drawing. Returns the path written.
    /// </summary>
    string Save(string? copyTo, string? format);
}
