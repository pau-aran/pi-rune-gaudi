using System.Text.Json;
using System.Text.Json.Nodes;

namespace Gaudi;

public sealed partial class Server
{
    /// <summary>The number of the last batch. Guarded by <see cref="gate"/>.</summary>
    int lastBatch;

    /// <summary>The agent's batches that AutoCAD can still undo, oldest first. Guarded by <see cref="gate"/>.</summary>
    readonly List<(int Batch, string Turn)> undoable = [];

    /// <summary>
    /// The user changed the active drawing, or switched to another one: AutoCAD's undo stack no longer ends with the
    /// agent's batches, so none of them can be undone through <c>undo</c>.
    /// </summary>
    public void UserChanged()
    {
        lock (gate) undoable.Clear();
    }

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
            lock (gate)
            {
                undoable.Add((++lastBatch, turn));
                return new EditResult(lastBatch, changes, before, after);
            }
        }, command: true);

        var message = JsonSerializer.SerializeToNode(result, Json.Options)!.AsObject();
        message["turn"] = turn;
        message["label"] = e.Label ?? "";
        Broadcast("changes", message);
        return result;
    }

    async Task<object> Undo(UndoBody u)
    {
        Check.OneOf(Check.Required(u.Scope, "scope"), "scope", "batch", "turn");
        if (u.Scope == "turn") Check.Required(u.Turn, "turn");
        var (turn, batches) = await Run(() =>
        {
            var plan = UndoPlan(u.Scope!, u.Turn);
            cad.Undo(plan.Count);
            lock (gate) undoable.RemoveRange(undoable.Count - plan.Count, plan.Count);
            return (plan[0].Turn, plan.Select(p => p.Batch).Reverse().ToList());
        }, command: true);
        Broadcast("undone", new JsonObject { ["turn"] = turn, ["batches"] = JsonSerializer.SerializeToNode(batches) });
        return new { undone = batches };
    }

    /// <summary>The batches to undo, oldest first: the last one, or every batch of <paramref name="turn"/>, which must be the last ones.</summary>
    List<(int Batch, string Turn)> UndoPlan(string scope, string? turn)
    {
        lock (gate)
        {
            if (undoable.Count == 0) throw ApiError.Invalid("scope", "nothing to undo: the drawing changed since the agent's last batch, or there is none");
            if (scope == "batch")
            {
                var last = undoable[^1];
                if (turn != null && last.Turn != turn) throw ApiError.Invalid("turn", $"the last batch belongs to turn {last.Turn}");
                return [last];
            }
            var first = undoable.FindIndex(b => b.Turn == turn);
            if (first < 0) throw ApiError.Invalid("turn", "no batch of this turn can be undone");
            var plan = undoable[first..];
            if (plan.Any(b => b.Turn != turn)) throw ApiError.Invalid("turn", "a batch of another turn came after it");
            return plan;
        }
    }

    /// <summary>The box of everything the changes touched, before and after, with a 10% margin; null when nothing has a box.</summary>
    static double[]? Touched(IEnumerable<Change> changes)
    {
        var box = Extents(changes.SelectMany(c => new[] { c.Before, c.After }).OfType<Entity>());
        return box == null ? null : Pad(box, 0.1);
    }
}
