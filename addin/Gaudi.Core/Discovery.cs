using System.Text.Json;

namespace Gaudi;

/// <summary>The discovery file <c>addin.json</c> that tells clients the port and token (docs/protocol.md).</summary>
public static class Discovery
{
    /// <summary><c>%LOCALAPPDATA%\Gaudi</c>.</summary>
    public static string Folder => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Gaudi");

    public static void Write(string folder, Server server, string autocad)
    {
        Directory.CreateDirectory(folder);
        var json = JsonSerializer.Serialize(new { protocol = 1, port = server.Port, token = server.Token, pid = Environment.ProcessId, autocad }, Json.Options);
        File.WriteAllText(Path.Combine(folder, "addin.json"), json);
    }

    /// <summary>Deletes the file if it is still this server's: another AutoCAD may have replaced it since.</summary>
    public static void Delete(string folder, Server server)
    {
        var path = Path.Combine(folder, "addin.json");
        try
        {
            using (var doc = JsonDocument.Parse(File.ReadAllText(path)))
                if (doc.RootElement.GetProperty("token").GetString() != server.Token) return;
            File.Delete(path);
        }
        catch (Exception e) when (e is IOException or JsonException or KeyNotFoundException) { }
    }
}
