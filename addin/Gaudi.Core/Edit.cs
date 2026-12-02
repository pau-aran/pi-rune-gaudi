using System.Text.Json;
using System.Text.Json.Nodes;

namespace Gaudi;

public sealed partial class Server
{
    /// <summary>The number of the last batch. Guarded by <see cref="gate"/>.</summary>
    int lastBatch;

    async Task<object> Edit(EditBody e)
    {
        var turn = Check.Required(e.Turn, "turn");
        if (turn.Length == 0) throw ApiError.Invalid("turn", "required");
        var ops = Check.Required(e.Ops, "ops");
        if (ops.Length == 0) throw ApiError.Invalid("ops", "at least one op");
        for (var i = 0; i < ops.Length; i++) Check.Op(Check.Required(ops[i], $"ops[{i}]"), $"ops[{i}]");

        var result = await Run(() =>
        {
            // A dry run finds the window before anything changes, so the before image shows the same window as the after one.
            var window = Touched(cad.Edit(ops, commit: false));
            var before = TryDraw(window);
            var changes = cad.Edit(ops, commit: true);
            var after = TryDraw(window);
            lock (gate) return new EditResult(++lastBatch, changes, before, after);
        }, command: true);

        var message = JsonSerializer.SerializeToNode(result, Json.Options)!.AsObject();
        message["turn"] = turn;
        message["label"] = e.Label ?? "";
        Broadcast("changes", message);
        return result;
    }

    /// <summary>The box of everything the changes touched, before and after, with a 10% margin; null when nothing has a box.</summary>
    static double[]? Touched(IEnumerable<Change> changes)
    {
        var box = Extents(changes.SelectMany(c => new[] { c.Before, c.After }).OfType<Entity>());
        return box == null ? null : Pad(box, 0.1);
    }
}
