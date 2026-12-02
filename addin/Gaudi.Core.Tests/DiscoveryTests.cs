using System.Text.Json;

namespace Gaudi;

public class DiscoveryTests : Harness
{
    readonly string folder = Path.Combine(Path.GetTempPath(), "gaudi-" + Guid.NewGuid().ToString("N"));

    [Fact]
    public void Writes_port_token_pid_and_version_then_deletes_the_file()
    {
        Discovery.Write(folder, Server, "2026");
        var path = Path.Combine(folder, "addin.json");
        var json = JsonDocument.Parse(File.ReadAllText(path)).RootElement;
        Assert.Equal(1, json.GetProperty("protocol").GetInt32());
        Assert.Equal(Server.Port, json.GetProperty("port").GetInt32());
        Assert.Equal(Server.Token, json.GetProperty("token").GetString());
        Assert.Equal(Environment.ProcessId, json.GetProperty("pid").GetInt32());
        Assert.Equal("2026", json.GetProperty("autocad").GetString());

        Discovery.Delete(folder, Server);
        Assert.False(File.Exists(path));
    }

    [Fact]
    public void Leaves_the_file_of_another_AutoCAD()
    {
        using var other = new Server(new FakeCad());
        Discovery.Write(folder, other, "2026");
        Discovery.Delete(folder, Server);
        Assert.True(File.Exists(Path.Combine(folder, "addin.json")));
        Directory.Delete(folder, true);
    }
}
