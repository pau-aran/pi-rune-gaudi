using Autodesk.AutoCAD.Runtime;

[assembly: ExtensionApplication(typeof(Gaudi.AutoCad.Plugin))]

namespace Gaudi.AutoCad;

/// <summary>Loaded by AutoCAD at start (PackageContents.xml): starts the server and writes the discovery file.</summary>
public sealed class Plugin : IExtensionApplication
{
    Server? server;

    public void Initialize()
    {
        var cad = new AutoCad();
        server = new Server(cad);
        cad.Watch(server);
        Discovery.Write(Discovery.Folder, server, AutoCad.Year);
    }

    public void Terminate()
    {
        if (server == null) return;
        Discovery.Delete(Discovery.Folder, server);
        server.Dispose();
    }
}
