using System.Text.Json;

namespace Gaudi;

public class QueryTests : Harness
{
    public QueryTests()
    {
        Cad.Drawing =
        [
            new() { Handle = "1A", Type = "line", Layer = "TABIQUES", Bbox = [0, 0, 3000, 0], Length = 3000 },
            new() { Handle = "1B", Type = "line", Layer = "tabiques", Bbox = [0, 0, 0, 4000], Length = 4000 },
            new() { Handle = "2A", Type = "polyline", Layer = "MUROS", Bbox = [0, 0, 10, 10], Length = 40, Closed = true, Area = 100 },
            new() { Handle = "2B", Type = "arc", Layer = "MUROS", Bbox = [-1, 0, 1, 1], Radius = 1, StartAngle = 0, EndAngle = 180 },
            new() { Handle = "2C", Type = "circle", Layer = "MUROS", Bbox = [9000, 9000, 9002, 9002], Radius = 1 },
            new() { Handle = "3A", Type = "text", Layer = "TEXTOS", Bbox = [100, 100, 900, 300], Text = "COCINA" },
            new() { Handle = "3B", Type = "insert", Layer = "PUERTAS", Bbox = [500, -50, 1300, 50], Name = "PUERTA_80", Attributes = new() { ["LOCAL"] = "Cocina-office" } },
            new() { Handle = "3C", Type = "insert", Layer = "PUERTAS", Bbox = [5000, -50, 5800, 50], Name = "PUERTA_90" },
        ];
    }

    async Task<string[]> Handles(string body)
    {
        var result = await Ok("query", body);
        return result.GetProperty("entities").EnumerateArray().Select(e => e.GetProperty("handle").GetString()!).ToArray();
    }

    [Theory]
    [InlineData("""{}""", "1A 1B 2A 2B 2C 3A 3B 3C")]
    [InlineData("""{"types": ["line", "arc"]}""", "1A 1B 2B")]
    [InlineData("""{"layers": ["Tabiques"]}""", "1A 1B")]
    [InlineData("""{"block": "puerta_80"}""", "3B")]
    [InlineData("""{"within": [400, -10, 1000, 200]}""", "1A 3A 3B")]
    [InlineData("""{"text": "cocina"}""", "3A 3B")]
    [InlineData("""{"handles": ["2c", "3A"]}""", "2C 3A")]
    [InlineData("""{"types": ["insert"], "within": [0, 0, 2000, 2000]}""", "3B")]
    public async Task Filters_combine_with_and(string body, string expected)
    {
        Assert.Equal(expected.Split(' '), await Handles(body));
    }

    [Fact]
    public async Task Selection_limits_to_what_the_user_selected()
    {
        Cad.Selected = ["2a", "3C"];
        Assert.Equal(["2A", "3C"], await Handles("""{"selection": true}"""));
    }

    [Fact]
    public async Task Pages_through_the_matches()
    {
        var result = await Ok("query", """{"offset": 2, "limit": 3}""");
        Assert.Equal(8, result.GetProperty("total").GetInt32());
        Assert.Equal(2, result.GetProperty("offset").GetInt32());
        Assert.Equal(["2A", "2B", "2C"], result.GetProperty("entities").EnumerateArray().Select(e => e.GetProperty("handle").GetString()));
    }

    [Fact]
    public async Task Entities_carry_only_the_fields_of_their_type()
    {
        var line = (await Ok("query", """{"handles": ["1A"]}""")).GetProperty("entities")[0];
        Assert.Equal(["handle", "type", "layer", "bbox", "length"], line.EnumerateObject().Select(p => p.Name));
    }

    [Theory]
    [InlineData("""{"limit": 501}""", "limit: 1 to 500")]
    [InlineData("""{"limit": 0}""", "limit: 1 to 500")]
    [InlineData("""{"offset": -1}""", "offset: at least 0")]
    [InlineData("""{"types": ["wall"]}""", "types: expected one of line, polyline, circle, arc, text, mtext, insert, dimension, hatch, other")]
    [InlineData("""{"within": [10, 0, 0, 10]}""", "within: expected [minX, minY, maxX, maxY]")]
    [InlineData("""{"within": "all"}""", "within: unknown field or wrong type")]
    [InlineData("""{"groupBy": "layer"}""", "groupBy: unknown field or wrong type")]
    public async Task Rejects_bad_filters(string body, string message)
    {
        Assert.Equal(message, await Fails("query", body, "invalid", 400));
    }

    [Fact]
    public async Task Aggregates_counts_lengths_and_areas_by_layer()
    {
        var groups = (await Ok("aggregate", """{"groupBy": "layer"}""")).GetProperty("groups");
        Assert.Equal(["MUROS", "PUERTAS", "TABIQUES", "TEXTOS"], groups.EnumerateArray().Select(g => g.GetProperty("key").GetString()));
        var muros = groups[0];
        Assert.Equal(3, muros.GetProperty("count").GetInt32());
        Assert.Equal(40 + Math.PI + 2 * Math.PI, muros.GetProperty("length").GetDouble(), 9);
        Assert.Equal(100 + Math.PI, muros.GetProperty("area").GetDouble(), 9);
        Assert.Equal(7000, groups[2].GetProperty("length").GetDouble());
    }

    [Fact]
    public async Task Aggregates_by_block_count_only_inserts_and_apply_filters()
    {
        var groups = (await Ok("aggregate", """{"groupBy": "block", "within": [0, -100, 2000, 100]}""")).GetProperty("groups");
        var only = Assert.Single(groups.EnumerateArray());
        Assert.Equal("PUERTA_80", only.GetProperty("key").GetString());
        Assert.Equal(1, only.GetProperty("count").GetInt32());
    }

    [Theory]
    [InlineData("""{}""", "groupBy: required")]
    [InlineData("""{"groupBy": "color"}""", "groupBy: expected one of layer, type, block")]
    public async Task Aggregate_needs_a_known_group(string body, string message)
    {
        Assert.Equal(message, await Fails("aggregate", body, "invalid", 400));
    }

    [Fact]
    public async Task Query_without_a_document_fails()
    {
        Cad.NoDocument = true;
        await Fails("query", "{}", "no_document", 409);
        await Fails("query", """{"selection": true}""", "no_document", 409);
    }
}
