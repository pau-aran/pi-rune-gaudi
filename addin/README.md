# Gaudi AutoCAD add-in

The server side of [`docs/protocol.md`](../docs/protocol.md): a .NET add-in that runs inside AutoCAD 2025 or later, listens on `127.0.0.1`, and reads and changes the active drawing for the Pi extension and the Rune plugin.

## Layout

| Folder | What | Needs AutoCAD |
|---|---|---|
| `Gaudi.Core/` | HTTP and WebSocket server, token, routing, JSON, validation, discovery file. `net8.0`. | No |
| `Gaudi.Core.Tests/` | xUnit tests of `Gaudi.Core` against a fake AutoCAD. | No |
| `Gaudi.AutoCad/` | The add-in: `IExtensionApplication`, and `IAutoCad` on the AutoCAD .NET API. `net8.0-windows`. | Yes, to run |

The seam is `Gaudi.Core/IAutoCad.cs`. `Post` runs work on AutoCAD's main thread; the other members are small primitives (status, tables, entities) that the core calls from that work. Everything protocol-shaped (parsing, checks, counts, errors, events) is in the core, so the tests cover it.

### Threading

The server threads never touch AutoCAD. `Server.Run` posts the work through `IAutoCad.Post`; the add-in queues it and runs it on the main thread when AutoCAD is quiescent (no command, no modal dialog), with the document locked. If AutoCAD does not start the work within 10 s, the request fails with `busy` and the work is dropped, never run late. Once started, work runs to the end.

## Build and test

Needs the .NET 8 SDK. Builds on Linux too (`EnableWindowsTargeting`), against the `AutoCAD.NET` 25.0.1 reference assemblies from NuGet.

```sh
cd addin
dotnet test           # core tests, on any OS
dotnet build -c Release
```

The build writes the bundle to `addin/bin/Gaudi.bundle/`:

```
Gaudi.bundle/
  PackageContents.xml        AutoCAD R25.0 (2025) and later, Win64, loads at start
  Contents/Gaudi.AutoCad.dll
  Contents/Gaudi.Core.dll
```

## Load in AutoCAD (Windows)

1. Close AutoCAD.
2. Copy `bin/Gaudi.bundle` to `%APPDATA%\Autodesk\ApplicationPlugins\Gaudi.bundle`.
3. Start AutoCAD. If it asks whether to load `Gaudi.AutoCad.dll`, choose *Always load*.

For a quick try without the bundle: `NETLOAD` and pick `Contents\Gaudi.AutoCad.dll`.

## Smoke test (PowerShell, same machine)

```powershell
$a = Get-Content "$env:LOCALAPPDATA\Gaudi\addin.json" | ConvertFrom-Json
$h = @{ Authorization = "Bearer $($a.token)" }
$u = "http://127.0.0.1:$($a.port)/v1"
Invoke-RestMethod -Method Post "$u/status" -Headers $h -ContentType application/json -Body '{}'
Invoke-RestMethod -Method Post "$u/info"   -Headers $h -ContentType application/json -Body '{}' | ConvertTo-Json -Depth 5
```

Expect `ok: true`, the open drawings, and the layers with entity counts. Then start a command (for example `LINE`), leave it waiting for a point, and call `status` again: after 10 s it fails with `busy` (HTTP 409); press Esc and it works again. Close AutoCAD: `addin.json` is gone.

From WSL, set `networkingMode=mirrored` in `%USERPROFILE%\.wslconfig` so `127.0.0.1` reaches Windows, and use the same port and token (`GAUDI_ADDIN_URL`, `GAUDI_ADDIN_TOKEN`).

## Verified and unverified

Verified on Linux, without AutoCAD: everything in `Gaudi.Core`, by `dotnet test` (HTTP, token, routing, errors, JSON shapes, the busy timeout, events, discovery file); and that `Gaudi.AutoCad` compiles against the AutoCAD 2025 reference assemblies and produces the bundle.

Unverified, because it needs a real AutoCAD:

- That AutoCAD loads the bundle from `PackageContents.xml`, and whether it asks about trust first.
- The main-thread hand-off: a hidden WinForms control for `BeginInvoke`, `Application.IsQuiescent`, the `Idle`, `EnterModal` and `LeaveModal` events, and `ExecuteInCommandContextAsync`.
- `busy` while a command waits for input or a modal dialog is open; the `busy` flag in `status` events.
- `status`: the AutoCAD year from `Application.Version`, `modified` through the COM document's `Saved`, units from `INSUNITS`, layout from `CTAB`.
- `info`: the tables as read, entity types (dynamic blocks count under their own name), extents from entity bounds.
- `Terminate` running at AutoCAD exit, so that `addin.json` is deleted.
