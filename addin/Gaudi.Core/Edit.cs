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

        var (batch, changes) = await Run(() =>
        {
            var changes = cad.Edit(ops);
            lock (gate) return (++lastBatch, changes);
        }, command: true);

        Broadcast("changes", new JsonObject
        {
            ["turn"] = turn,
            ["batch"] = batch,
            ["label"] = e.Label ?? "",
            ["changes"] = JsonSerializer.SerializeToNode(changes, Json.Options),
        });
        return new { batch, changes };
    }
}
