namespace Gaudi;

/// <summary>Checks of request fields that JSON types cannot express. Each failure names the field.</summary>
static partial class Check
{
    public static readonly string[] EntityTypes = ["line", "polyline", "circle", "arc", "text", "mtext", "insert", "dimension", "hatch", "other"];

    public static T Required<T>(T? value, string field) where T : class =>
        value ?? throw ApiError.Invalid(field, "required");

    /// <summary>Handles are hex strings, as AutoCAD prints them.</summary>
    public static void Handles(string[]? handles, string field)
    {
        for (var i = 0; i < handles?.Length; i++)
            if (handles[i].Length is 0 or > 16 || !handles[i].All(char.IsAsciiHexDigit))
                throw ApiError.Invalid($"{field}[{i}]", "expected a hex handle");
    }

    public static void Point(double[]? p, string field)
    {
        if (p != null && p.Length != 2) throw ApiError.Invalid(field, "expected [x, y]");
    }

    public static void Box(double[]? box, string field)
    {
        if (box != null && (box.Length != 4 || box[0] > box[2] || box[1] > box[3]))
            throw ApiError.Invalid(field, "expected [minX, minY, maxX, maxY]");
    }

    public static void OneOf(string? value, string field, params string[] allowed)
    {
        if (value != null && !allowed.Contains(value)) throw ApiError.Invalid(field, $"expected one of {string.Join(", ", allowed)}");
    }

    public static void Filter(Filter f)
    {
        foreach (var type in f.Types ?? []) OneOf(type, "types", EntityTypes);
        Box(f.Within, "within");
        Handles(f.Handles, "handles");
    }
}
