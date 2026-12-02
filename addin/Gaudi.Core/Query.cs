namespace Gaudi;

public sealed partial class Server
{
    const int MaxLimit = 500;

    Task<QueryResult> Query(QueryBody q)
    {
        Check.Filter(q);
        if (q.Offset < 0) throw ApiError.Invalid("offset", "at least 0");
        if (q.Limit < 1 || q.Limit > MaxLimit) throw ApiError.Invalid("limit", $"1 to {MaxLimit}");
        return Run(() =>
        {
            var page = new List<Entity>();
            var total = 0;
            foreach (var e in Matching(q))
            {
                if (total >= q.Offset && page.Count < q.Limit) page.Add(e);
                total++;
            }
            return new QueryResult(page, total, q.Offset);
        });
    }

    Task<object> Aggregate(AggregateBody a)
    {
        Check.Filter(a);
        Check.Required(a.GroupBy, "groupBy");
        Check.OneOf(a.GroupBy, "groupBy", "layer", "type", "block");
        Func<Entity, string?> key = a.GroupBy switch
        {
            "layer" => e => e.Layer,
            "type" => e => e.Type,
            _ => e => e.Type == "insert" ? e.Name : null,
        };
        return Run<object>(() => new
        {
            groups = Matching(a)
                .Where(e => key(e) != null)
                .GroupBy(e => key(e)!, StringComparer.OrdinalIgnoreCase)
                .Select(g => new Group(g.Key, g.Count(), g.Sum(Length), g.Sum(Area)))
                .OrderBy(g => g.Key, StringComparer.OrdinalIgnoreCase)
                .ToList(),
        });
    }

    /// <summary>The entities of the current space that pass <paramref name="f"/>. Call on AutoCAD's thread.</summary>
    IEnumerable<Entity> Matching(Filter f)
    {
        var selection = f.Selection ? cad.Selection().ToHashSet(StringComparer.OrdinalIgnoreCase) : null;
        return cad.Entities().Where(e => Described(e, f) && Placed(e, f, selection));
    }

    static bool Described(Entity e, Filter f) =>
        (f.Types == null || f.Types.Contains(e.Type)) &&
        (f.Layers == null || f.Layers.Contains(e.Layer, StringComparer.OrdinalIgnoreCase)) &&
        (f.Block == null || (e.Type == "insert" && string.Equals(e.Name, f.Block, StringComparison.OrdinalIgnoreCase))) &&
        (f.Text == null || Texts(e).Any(t => t.Contains(f.Text, StringComparison.OrdinalIgnoreCase)));

    static bool Placed(Entity e, Filter f, HashSet<string>? selection) =>
        (f.Within == null || (e.Bbox != null && Overlaps(e.Bbox, f.Within))) &&
        (f.Handles == null || f.Handles.Contains(e.Handle, StringComparer.OrdinalIgnoreCase)) &&
        (selection == null || selection.Contains(e.Handle!));

    static bool Overlaps(double[] a, double[] b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

    /// <summary>Text, mtext and dimension text, and attribute values.</summary>
    static IEnumerable<string> Texts(Entity e) =>
        (e.Attributes?.Values ?? Enumerable.Empty<string>()).Append(e.Text ?? "");

    static double Length(Entity e) => e.Type switch
    {
        "line" or "polyline" => e.Length ?? 0,
        "circle" => 2 * Math.PI * (e.Radius ?? 0),
        "arc" => (e.Radius ?? 0) * Sweep(e.StartAngle ?? 0, e.EndAngle ?? 0) * Math.PI / 180,
        _ => 0,
    };

    static double Area(Entity e) => e.Type switch
    {
        "polyline" or "hatch" => e.Area ?? 0,
        "circle" => Math.PI * Math.Pow(e.Radius ?? 0, 2),
        _ => 0,
    };

    /// <summary>Degrees from <paramref name="start"/> to <paramref name="end"/>, counter-clockwise.</summary>
    static double Sweep(double start, double end) => ((end - start) % 360 + 360) % 360;
}
