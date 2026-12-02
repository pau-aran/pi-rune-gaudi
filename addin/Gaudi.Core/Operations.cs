using System.Text.Json;

namespace Gaudi;

public sealed partial class Server
{
    /// <summary>Runs operation <paramref name="name"/> with the JSON <paramref name="body"/>; returns the <c>result</c>.</summary>
    async Task<object> Call(string name, string body) => name switch
    {
        "status" => await Status(Parse<Empty>(body)),
        "info" => await Info(Parse<Empty>(body)),
        "query" => await Query(Parse<QueryBody>(body)),
        "aggregate" => await Aggregate(Parse<AggregateBody>(body)),
        "show" => await Show(Parse<ShowBody>(body)),
        "snapshot" => await Snapshot(Parse<SnapshotBody>(body)),
        "edit" => await Edit(Parse<EditBody>(body)),
        "undo" => await Undo(Parse<UndoBody>(body)),
        "plot" => await Plot(Parse<PlotBody>(body)),
        "save" => await Save(Parse<SaveBody>(body)),
        _ => throw new ApiError("not_found", $"unknown operation: {name}"),
    };

    static T Parse<T>(string body)
    {
        try
        {
            return JsonSerializer.Deserialize<T>(body, Json.Options) ?? throw ApiError.Invalid("body", "expected a JSON object");
        }
        catch (JsonException e)
        {
            var field = e.Path is null or "$" ? "body" : e.Path.TrimStart('$', '.');
            throw ApiError.Invalid(field, "unknown field or wrong type");
        }
    }

    Task<Status> Status(Empty _) => FreshStatus();

    Task<Info> Info(Empty _) => Run(() =>
    {
        var info = cad.Info();
        var entities = cad.Entities().ToList();
        var layers = Counts(entities.Select(e => e.Layer));
        var blocks = Counts(entities.Where(e => e.Type == "insert").Select(e => e.Name));
        return info with
        {
            Layers = info.Layers.Select(l => l with { Count = layers.GetValueOrDefault(l.Name) }).ToList(),
            Blocks = info.Blocks.Select(b => b with { Count = blocks.GetValueOrDefault(b.Name) }).ToList(),
            Extents = Extents(entities),
        };
    });

    /// <summary>Counts by symbol name; AutoCAD compares symbol names (layers, blocks, styles) case-insensitively.</summary>
    static Dictionary<string, int> Counts(IEnumerable<string?> names) =>
        names.OfType<string>().GroupBy(n => n, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.Count(), StringComparer.OrdinalIgnoreCase);

    static double[]? Extents(IEnumerable<Entity> entities)
    {
        double[]? box = null;
        foreach (var b in entities.Select(e => e.Bbox).OfType<double[]>())
            box = box == null ? [.. b] : [Math.Min(box[0], b[0]), Math.Min(box[1], b[1]), Math.Max(box[2], b[2]), Math.Max(box[3], b[3])];
        return box;
    }
}
