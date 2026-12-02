# Gaudi AutoCAD add-in

The server side of [`docs/protocol.md`](../docs/protocol.md): a .NET add-in that runs inside AutoCAD 2025 or later, listens on `127.0.0.1`, and reads and changes the active drawing for the Pi extension and the Rune plugin.

## Layout

| Folder | What | Needs AutoCAD |
|---|---|---|
| `Gaudi.Core/` | HTTP and WebSocket server, token, routing, JSON, validation, discovery file. `net8.0`. | No |
| `Gaudi.Core.Tests/` | xUnit tests of `Gaudi.Core` against a fake AutoCAD. | No |
| `Gaudi.AutoCad/` | The add-in: `IExtensionApplication`, and `IAutoCad` on the AutoCAD .NET API. `net8.0-windows`. | Yes, to run |

The seam is `Gaudi.Core/IAutoCad.cs`. `Post` runs work on AutoCAD's main thread; the other members are small primitives (status, tables, entities, selection) that the core calls from that work. Everything protocol-shaped (parsing, checks, filters, paging, counts, sums, errors, events) is in the core, so the tests cover it.

Not built yet: the `command` operation (outside phases 0 to 3). It answers `not_found` like any unknown operation.

### Where the protocol leaves room

These are this add-in's readings of `docs/protocol.md`; they do not change it.

- All operations act on the current space of the active drawing: model space, or the paper space of the current layout.
- `insert.name` is the block's own name, also for dynamic blocks. `insert.scale` is the X scale factor.
- `query.block` matches inserts of that block. `aggregate` by `block` counts inserts only.
- `mtext.text` is the plain text, without formatting codes. `dimension.text` is the text override (`""` shows the measurement).
- `dimension.points`: `linear` and `aligned` `[ext1, ext2, dimLine]`; `angular` `[line1Start, line1End, line2Start, line2End, arc]` or `[center, ext1, ext2, arc]`; `radial` `[center, chord]`; `diameter` `[chord, farChord]`. Ordinate and arc-length dimensions are `other`.
- `aggregate` lengths: lines, polylines, arcs, circles. Areas: closed polylines, circles, hatches.
- `show`: `zoom` and `highlight` default to `true`. A highlight stays until the next `show` (or a regen). Handles outside the current space are `not_found`.
- `edit`: `label` is optional. An op with a field it does not use fails (`ops[0].angle: not used by move`). New entities take the drawing's defaults (current layer, text style, `TEXTSIZE`, dimension style) for what they leave out; `layer`, `linetype` and styles must exist (`not_found`), so create a layer in an earlier op of the same batch. A linear dimension is vertical when its dimension-line point lies beside the two points, else horizontal, as with DIMLINEAR. `hatch.pattern` defaults to `SOLID`. `mirror` mirrors text too (as with `MIRRTEXT` 1). `stretch` skips locked layers, as STRETCH does. Layer ops report no entity changes; a layer colour is 1 to 255.
- `snapshot` renders the current space in plan on a black background. Without `window` it shows the extents plus 5 %. The image is `width` pixels wide and at most 4096 high; the image's `window` is the requested one grown about its centre to the image's shape. The `snapshot` event carries `turn: null` when the body has no `turn`.
- `edit` images: to draw "before" over the same window as "after", the batch first runs dry (applied in a transaction, then aborted) to learn what it touches; then AutoCAD draws before, applies the batch and draws after, 1024 pixels wide. Both are `null` when nothing touched has a box (layer ops) or drawing fails.
- Images are kept in memory, newest 100; URLs are signed for one hour.
- `plot` keeps the layout's own plot area, scale and rotation, and overrides the device (`DWG To PDF.pc3`), the plot style and the paper. Without `paper` it keeps the layout's paper when the PDF device has it. `path` must end in `.pdf`; an existing file is overwritten. The plot runs in the foreground; AutoCAD shows the layout while it plots, then goes back.
- `save` with `{}` runs QSAVE; a drawing never saved, or read-only, needs `copyTo`. `copyTo` needs `format`, and its extension must match. A copy does not rename the open drawing; a DWG copy is a whole-drawing WBLOCK, so unused layers, blocks and styles are left out of it.
- `undo` steps back with `UNDO Back` to the mark each batch set, once per batch. It fails with `invalid` once anything else changed an entity or a layer of the active drawing (the user, including his Ctrl+Z), or after he switched drawings: the agent's batches are then no longer the end of the undo stack. `scope: turn` needs that turn's batches to be the last ones. With `scope: batch`, a `turn` makes sure the last batch is of that turn.
- Layer, block and style names compare case-insensitively, as in AutoCAD; so do handles.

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
Invoke-RestMethod -Method Post "$u/query"  -Headers $h -ContentType application/json -Body '{"selection": true}' | ConvertTo-Json -Depth 6
Invoke-RestMethod -Method Post "$u/aggregate" -Headers $h -ContentType application/json -Body '{"groupBy": "layer"}' | ConvertTo-Json -Depth 5
$s = Invoke-RestMethod -Method Post "$u/snapshot" -Headers $h -ContentType application/json -Body '{}'
[IO.File]::WriteAllBytes("$env:TEMP\gaudi.png", [Convert]::FromBase64String($s.result.data)); start "$env:TEMP\gaudi.png"
start $s.result.image.url   # the same PNG from GET /v1/images/<id>, no header needed
$l = (Invoke-RestMethod -Method Post "$u/info" -Headers $h -ContentType application/json -Body '{}').result.layouts[1].name
Invoke-RestMethod -Method Post "$u/plot" -Headers $h -ContentType application/json -Body (@{ layout = $l; plotStyle = 'monochrome.ctb'; path = "$env:TEMP\gaudi.pdf" } | ConvertTo-Json)
start "$env:TEMP\gaudi.pdf"
```

For `show`, take a handle from the `query` output: `-Body '{"handles": ["2F3"]}'` must zoom to and highlight that entity.

Expect `ok: true`, the open drawings, and the layers with entity counts. Then start a command (for example `LINE`), leave it waiting for a point, and call `status` again: after 10 s it fails with `busy` (HTTP 409); press Esc and it works again. Close AutoCAD: `addin.json` is gone.

From WSL, set `networkingMode=mirrored` in `%USERPROFILE%\.wslconfig` so `127.0.0.1` reaches Windows, and use the same port and token (`GAUDI_ADDIN_URL`, `GAUDI_ADDIN_TOKEN`).

## Verified and unverified

Verified on Linux, without AutoCAD: everything in `Gaudi.Core`, by `dotnet test` (HTTP, token, routing, errors, JSON shapes, the busy timeout, events, discovery file, signed image URLs); and that `Gaudi.AutoCad` compiles against the AutoCAD 2025 reference assemblies and produces the bundle.

Unverified, because it needs a real AutoCAD:

- That AutoCAD loads the bundle from `PackageContents.xml`, and whether it asks about trust first.
- The main-thread hand-off: a hidden WinForms control for `BeginInvoke`, `Application.IsQuiescent`, the `Idle`, `EnterModal` and `LeaveModal` events, and `ExecuteInCommandContextAsync`.
- `busy` while a command waits for input or a modal dialog is open; the `busy` flag in `status` events.
- `status`: the AutoCAD year from `Application.Version`, `modified` through the COM document's `Saved`, units from `INSUNITS`, layout from `CTAB`.
- `info`: the tables as read, entity types (dynamic blocks count under their own name), extents from entity bounds.
- `query` and `aggregate`: each entity type's fields as read from AutoCAD (angles, polyline bulges and areas, attributes, dimension points, `associative` through the `AcDbDimAssoc` reactor, hatch areas); `selection: true` through `Editor.SelectImplied` outside a command; speed on large drawings (every query reads the whole current space).
- `selection` events from `ImpliedSelectionChanged`, and on switching drawings.
- `edit`: every op against real geometry; that `ExecuteInCommandContextAsync` lets `Editor.Command("_.UNDO", ...)` run, that the batch is one Ctrl+Z, and that a failed batch leaves no change and no undo mark; deep-clone copies inside the transaction; that the dry run leaves the drawing and the undo stack as they were, and how long it adds to a batch; offset side choice; stretch points; hatch association; attributes on new inserts.
- `plot`: the whole plot engine path (`PlotInfoValidator`, the publish engine, `BACKGROUNDPLOT` 0, switching layouts for the plot), plotting model space, and the PDF it writes.
- `save`: QSAVE from command context; `Wblock` and `DxfOut` of the open drawing.
- `undo`: `UNDO Back` from inside `ExecuteInCommandContextAsync`; that it never asks "undo everything?"; that database events catch every user change (and nothing of the user's that leaves the stack intact counts falsely: if zooming or regens fire them, undo fails safe but needlessly).
- `show`: highlight and unhighlight from outside a command, the zoom maths for twisted or non-plan views.
- `snapshot`: the whole off-screen path (`KernelDescriptor`, `CreateAutoCADOffScreenDevice`, `View.GetSnapshot`): that it renders at all, line weights, colours, and that paper space renders; drawing inside command context, for the `edit` images.
- `Terminate` running at AutoCAD exit, so that `addin.json` is deleted.
