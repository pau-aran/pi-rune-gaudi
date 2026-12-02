using System.Text.Json;

namespace Gaudi;

/// <summary>Checks of <c>edit</c> ops. Each failure names the field from the body's root, as in <c>ops[2].delta</c>.</summary>
static partial class Check
{
    static readonly Dictionary<string, (string[] Fields, Action<EditOp, string> Check)> Ops = new()
    {
        ["add"] = (["entity"], (o, f) => NewEntity(Required(o.Entity, $"{f}.entity"), $"{f}.entity")),
        ["move"] = (["handles", "delta"], (o, f) => { Some(o.Handles, f); Point(o.Delta, $"{f}.delta", true); }),
        ["copy"] = (["handles", "delta"], (o, f) => { Some(o.Handles, f); Point(o.Delta, $"{f}.delta", true); }),
        ["rotate"] = (["handles", "base", "angle"], (o, f) => { Some(o.Handles, f); Point(o.Base, $"{f}.base", true); Value(o.Angle, $"{f}.angle"); }),
        ["scale"] = (["handles", "base", "factor"], (o, f) => { Some(o.Handles, f); Point(o.Base, $"{f}.base", true); Positive(o.Factor, $"{f}.factor", true); }),
        ["mirror"] = (["handles", "line", "keep"], (o, f) => { Some(o.Handles, f); MirrorLine(o.Line, $"{f}.line"); }),
        ["offset"] = (["handle", "distance", "side"], (o, f) => { Handles([Required(o.Handle, $"{f}.handle")], $"{f}.handle"); Positive(o.Distance, $"{f}.distance", true); Point(o.Side, $"{f}.side", true); }),
        ["stretch"] = (["window", "delta"], (o, f) => { Box(Required(o.Window, $"{f}.window"), $"{f}.window"); Point(o.Delta, $"{f}.delta", true); }),
        ["delete"] = (["handles"], (o, f) => Some(o.Handles, f)),
        ["set"] = (["handles", "props"], (o, f) => { Some(o.Handles, f); SetProps(Required(o.Props, $"{f}.props"), $"{f}.props"); }),
        ["layer"] = (["action", "name", "props"], (o, f) => LayerOp(o, f)),
    };

    static readonly Dictionary<string, Action<Entity, string>> NewEntities = new()
    {
        ["line"] = (e, f) => { Point(e.Start, $"{f}.start", true); Point(e.End, $"{f}.end", true); },
        ["polyline"] = Polyline,
        ["circle"] = (e, f) => { Point(e.Center, $"{f}.center", true); Positive(e.Radius, $"{f}.radius", true); },
        ["arc"] = (e, f) => { Point(e.Center, $"{f}.center", true); Positive(e.Radius, $"{f}.radius", true); Value(e.StartAngle, $"{f}.startAngle"); Value(e.EndAngle, $"{f}.endAngle"); },
        ["text"] = Text,
        ["mtext"] = Text,
        ["insert"] = (e, f) => { Required(e.Name, $"{f}.name"); Point(e.Position, $"{f}.position", true); if (e.Scale == 0) throw ApiError.Invalid($"{f}.scale", "must not be 0"); },
        ["dimension"] = Dimension,
        ["hatch"] = (e, f) => { if (Required(e.Boundary, $"{f}.boundary").Length == 0) throw ApiError.Invalid($"{f}.boundary", "at least one handle"); Handles(e.Boundary, $"{f}.boundary"); },
    };

    static readonly Dictionary<string, string[]> LayerProps = new()
    {
        ["create"] = ["color", "linetype", "on", "frozen", "locked"],
        ["rename"] = ["newName"],
        ["delete"] = [],
        ["set"] = ["color", "linetype", "on", "frozen", "locked"],
    };

    public static void Op(EditOp op, string f)
    {
        var name = Required(op.Op, $"{f}.op");
        if (!Ops.TryGetValue(name, out var rule)) throw ApiError.Invalid($"{f}.op", $"expected one of {string.Join(", ", Ops.Keys)}");
        Only(op, rule.Fields.Append("op"), f, name);
        rule.Check(op, f);
    }

    /// <summary>Fails on any field of <paramref name="value"/> that is set but not in <paramref name="allowed"/>.</summary>
    static void Only(object value, IEnumerable<string> allowed, string f, string what)
    {
        var set = JsonSerializer.SerializeToNode(value, value.GetType(), Json.Options)!.AsObject().Select(p => p.Key);
        if (set.Except(allowed).FirstOrDefault() is { } extra) throw ApiError.Invalid($"{f}.{extra}", $"not used by {what}");
    }

    static double Value(double? value, string field) => value ?? throw ApiError.Invalid(field, "required");

    static void Point(double[]? p, string field, bool required)
    {
        if (required) Required(p, field);
        Point(p, field);
    }

    static void Positive(double? value, string field, bool required)
    {
        if (required) Value(value, field);
        if (value <= 0) throw ApiError.Invalid(field, "must be more than 0");
    }

    static void Some(string[]? handles, string f)
    {
        if (Required(handles, $"{f}.handles").Length == 0) throw ApiError.Invalid($"{f}.handles", "at least one handle");
        Handles(handles, $"{f}.handles");
    }

    static void Color(int? color, string field)
    {
        if (color is < 0 or > 256) throw ApiError.Invalid(field, "0 (ByBlock) to 256 (ByLayer)");
    }

    static void MirrorLine(double[][]? line, string field)
    {
        line = Required(line, field);
        if (line.Length != 2) throw ApiError.Invalid(field, "expected [p1, p2]");
        Point(line[0], $"{field}[0]", true);
        Point(line[1], $"{field}[1]", true);
        if (line[0].SequenceEqual(line[1])) throw ApiError.Invalid(field, "the points must differ");
    }

    static void NewEntity(Entity e, string f)
    {
        if (!NewEntities.TryGetValue(e.Type, out var check)) throw ApiError.Invalid($"{f}.type", $"expected one of {string.Join(", ", NewEntities.Keys)}");
        check(e, f);
        Color(e.Color, $"{f}.color");
    }

    static void Polyline(Entity e, string f)
    {
        var points = Required(e.Points, $"{f}.points");
        if (points.Length < 2) throw ApiError.Invalid($"{f}.points", "at least two points");
        for (var i = 0; i < points.Length; i++) Point(points[i], $"{f}.points[{i}]", true);
        if (e.Bulges != null && e.Bulges.Length != points.Length) throw ApiError.Invalid($"{f}.bulges", "one per point");
    }

    static void Text(Entity e, string f)
    {
        Point(e.Position, $"{f}.position", true);
        Required(e.Text, $"{f}.text");
        Positive(e.Height, $"{f}.height", false);
    }

    static void Dimension(Entity e, string f)
    {
        OneOf(Required(e.Kind, $"{f}.kind"), $"{f}.kind", "linear", "aligned");
        var points = Required(e.Points, $"{f}.points");
        if (points.Length != 3) throw ApiError.Invalid($"{f}.points", "expected [ext1, ext2, dimLine]");
        for (var i = 0; i < 3; i++) Point(points[i], $"{f}.points[{i}]", true);
    }

    static void SetProps(Props p, string f)
    {
        Only(p, ["layer", "color", "linetype", "text", "height", "attributes"], f, "set");
        if (p == new Props()) throw ApiError.Invalid(f, "at least one property");
        Color(p.Color, $"{f}.color");
        Positive(p.Height, $"{f}.height", false);
    }

    static void LayerOp(EditOp o, string f)
    {
        var action = Required(o.Action, $"{f}.action");
        OneOf(action, $"{f}.action", [.. LayerProps.Keys]);
        if (Required(o.Name, $"{f}.name").Length == 0) throw ApiError.Invalid($"{f}.name", "required");
        var props = o.Props ?? new Props();
        Only(props, LayerProps[action], $"{f}.props", $"layer {action}");
        if (action == "rename" && string.IsNullOrEmpty(props.NewName)) throw ApiError.Invalid($"{f}.props.newName", "required");
        if (action == "set" && props == new Props()) throw ApiError.Invalid($"{f}.props", "at least one property");
        if (props.Color is < 1 or > 255) throw ApiError.Invalid($"{f}.props.color", "1 to 255");
    }
}
