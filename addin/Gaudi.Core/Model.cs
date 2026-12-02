using System.Text.Json;
using System.Text.Json.Serialization;

namespace Gaudi;

/// <summary>A failure with a protocol error code (docs/protocol.md).</summary>
public sealed class ApiError(string code, string message) : Exception(message)
{
    public string Code { get; } = code;

    public int Http => Code switch
    {
        "unauthorized" => 401,
        "invalid" => 400,
        "not_found" => 404,
        "no_document" or "busy" => 409,
        _ => 500,
    };

    public static ApiError Invalid(string field, string message) => new("invalid", $"{field}: {message}");
}

public static class Json
{
    public static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };
}

public sealed record Status(string Autocad, IReadOnlyList<DocumentInfo> Documents, string? Units, string? Layout, bool Busy);

public sealed record DocumentInfo(string Name, string? Path, bool Active, bool Modified);

public sealed record Info(
    IReadOnlyList<Layer> Layers,
    IReadOnlyList<Block> Blocks,
    IReadOnlyList<Layout> Layouts,
    IReadOnlyList<string> TextStyles,
    IReadOnlyList<string> DimStyles,
    double[]? Extents);

public sealed record Layer(string Name, int Color, string Linetype, bool On, bool Frozen, bool Locked, int Count);

public sealed record Block(string Name, int Count);

public sealed record Layout(string Name, string Paper, string PlotStyle);

/// <summary>An entity as in docs/protocol.md; fields that do not apply to <see cref="Type"/> stay null.</summary>
public sealed record Entity
{
    public string? Handle { get; init; }
    public string Type { get; init; } = "";
    public string? Layer { get; init; }
    public int? Color { get; init; }
    public string? Linetype { get; init; }
    public double[]? Bbox { get; init; }

    public double[]? Start { get; init; }
    public double[]? End { get; init; }
    public double? Length { get; init; }

    public double[][]? Points { get; init; }
    public double[]? Bulges { get; init; }
    public bool? Closed { get; init; }
    public double? Area { get; init; }

    public double[]? Center { get; init; }
    public double? Radius { get; init; }
    public double? StartAngle { get; init; }
    public double? EndAngle { get; init; }

    public double[]? Position { get; init; }
    public string? Text { get; init; }
    public double? Height { get; init; }
    public double? Rotation { get; init; }
    public string? Style { get; init; }

    public string? Name { get; init; }
    public double? Scale { get; init; }
    public Dictionary<string, string>? Attributes { get; init; }

    public string? Kind { get; init; }
    public double? Measurement { get; init; }
    public bool? Associative { get; init; }

    public string? Pattern { get; init; }
    public string[]? Boundary { get; init; }

    public string? ClassName { get; init; }
}

/// <summary>A body for operations that take no parameters: only <c>{}</c>.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record Empty;

/// <summary>The filters of <c>query</c> and <c>aggregate</c>, combined with AND.</summary>
public abstract record Filter
{
    public string[]? Types { get; init; }
    public string[]? Layers { get; init; }
    public string? Block { get; init; }
    public double[]? Within { get; init; }
    public string? Text { get; init; }
    public string[]? Handles { get; init; }
    public bool Selection { get; init; }
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record QueryBody : Filter
{
    public int Offset { get; init; }
    public int Limit { get; init; } = 100;
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record AggregateBody : Filter
{
    public string? GroupBy { get; init; }
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ShowBody
{
    public string[]? Handles { get; init; }
    public bool Zoom { get; init; } = true;
    public bool Highlight { get; init; } = true;
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record SnapshotBody
{
    public double[]? Window { get; init; }
    public int Width { get; init; } = 1024;
    public string? Turn { get; init; }
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record EditBody
{
    public string? Turn { get; init; }
    public string? Label { get; init; }
    public EditOp[]? Ops { get; init; }
}

/// <summary>One op of an <c>edit</c> batch; which fields apply depends on <see cref="Op"/> (docs/protocol.md).</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record EditOp
{
    public string? Op { get; init; }
    public Entity? Entity { get; init; }
    public string[]? Handles { get; init; }
    public double[]? Delta { get; init; }
    public double[]? Base { get; init; }
    public double? Angle { get; init; }
    public double? Factor { get; init; }
    public double[][]? Line { get; init; }
    public bool? Keep { get; init; }
    public string? Handle { get; init; }
    public double? Distance { get; init; }
    public double[]? Side { get; init; }
    public double[]? Window { get; init; }
    public Props? Props { get; init; }
    public string? Action { get; init; }
    public string? Name { get; init; }
}

/// <summary>Properties for the <c>set</c> and <c>layer</c> ops.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record Props
{
    public string? Layer { get; init; }
    public int? Color { get; init; }
    public string? Linetype { get; init; }
    public string? Text { get; init; }
    public double? Height { get; init; }
    public Dictionary<string, string>? Attributes { get; init; }
    public string? NewName { get; init; }
    public bool? On { get; init; }
    public bool? Frozen { get; init; }
    public bool? Locked { get; init; }
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record UndoBody
{
    public string? Scope { get; init; }
    public string? Turn { get; init; }
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PlotBody
{
    public string? Layout { get; init; }
    public string? PlotStyle { get; init; }
    public string? Paper { get; init; }
    public string? Path { get; init; }
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record SaveBody
{
    public string? CopyTo { get; init; }
    public string? Format { get; init; }
}

public sealed record Change(string Kind, string Handle, string Type, string? Layer, Entity? Before, Entity? After);

/// <summary>The <c>edit</c> result. The images are <c>null</c>, not left out, when AutoCAD could not draw them.</summary>
public sealed record EditResult(
    int Batch,
    IReadOnlyList<Change> Changes,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] Image? Before,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.Never)] Image? After);

public sealed record QueryResult(IReadOnlyList<Entity> Entities, int Total, int Offset);

public sealed record Group(string Key, int Count, double Length, double Area);
