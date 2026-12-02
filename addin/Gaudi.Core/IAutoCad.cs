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
}
