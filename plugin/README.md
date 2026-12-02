# Gaudi Rune plugin

The Gaudi panel for Pi Rune (`docs/plan.md` section 5): a tab of the session's side panel, and a client of the Gaudi add-in inside AutoCAD ([`docs/protocol.md`](../docs/protocol.md)). The UI text is Spanish (`locales/es.json`), with English as the fallback.

## What it shows

- **Conexión**: `desconectado`, `conectando`, `conectado` (or `AutoCAD ocupado` while the add-in reports `busy`) and `error`, with the active drawing, its units, the current layout and the add-in's address. While there is no add-in it shows how to connect and a *Buscar AutoCAD* button.
- **Cambios de este turno**: the agent's batches in the session's latest turn, each with its label, AutoCAD's *Antes* / *Después* image (a press zooms AutoCAD to the batch) and its changes (entity type, handle, layer, what happened; a dimension's measurement before and after), each with *Mostrar en AutoCAD*. *Deshacer turno* undoes every batch of the turn (`undo` with `scope: turn`).
- **Instantánea**: the latest image the agent asked AutoCAD for (`gaudi_snapshot`, the add-in's `snapshot` event) in any turn of the session.

## Turns

The Pi extension sends a `gaudi.turn` custom message at the start and end of each agent run (`pi.message`, `details: { phase, turn }`); the panel listens with `Server:OnEvent("pi.message")`. That ties the turn id to the session; the add-in's `changes`, `undone` and `snapshot` events carry the same id. A new turn of a session replaces the previous one. Both streams arrive on different connections, so batches that come before their turn's mark wait for it (`turns.luau`).

## Images

Rune's image loader (`Images:Load`, `ui.image { src }`) refuses loopback URLs (`refused non-public destination`, `crates/opencode-platform/src/web_fetch.rs`), so the panel fetches each image's signed URL with `Http:FetchAsync` and decodes it with `Images:FromEncoded`. It keeps the newest 24.

## How it finds the add-in

1. `GAUDI_ADDIN_URL` and `GAUDI_ADDIN_TOKEN` in Pi Rune's environment, when both are set (fake add-in, WSL).
2. Otherwise, on Windows, `%LOCALAPPDATA%\Gaudi\addin.json`.

A plugin can read neither its environment nor a file outside its workspace, so the panel runs a small process that prints them: `env` elsewhere, `powershell.exe` on Windows (`discover.luau`). It then asks `status` over HTTP and follows the add-in's events on `/v1/events`. When nothing answers or the socket closes, it looks again every 5 seconds.

## Files

| File | What |
|---|---|
| `init.luau` | Window half: services, the panel, and the effects (process, HTTP, WebSocket, timers). |
| `machine.luau` | The connection state machine: `step(state, event) -> (state, effects)`. |
| `turns.luau` | The changes and snapshots per session and turn: `step(state, event)` for turn marks, `changes`, `undone` and `snapshot`. |
| `discover.luau` | The discovery process and its output. |
| `json.luau` | JSON decoding for WebSocket frames and the discovery file. |
| `view.luau` | The panel's `ui.*` tree. |

## Run it against the fake add-in

```sh
cd extension && bun run fake-addin        # prints GAUDI_ADDIN_URL and GAUDI_ADDIN_TOKEN
GAUDI_ADDIN_URL=http://127.0.0.1:51234 GAUDI_ADDIN_TOKEN=gaudi-dev-token \
  pi-rune --plugin-dir "$PWD/plugin" --language es
```

Open the side panel and pick **Gaudi** in a new tab.

## Tests and checks

The modules that need no host (`json`, `discover`, `machine`, `turns`) have tests under `test/`, run with the [Luau](https://luau.org) CLI. Pi Rune's own plugins have no tests, so this runner is ours.

```sh
luau plugin/test/run.luau
```

Type checks and formatting use Pi Rune's definitions and style (`~/dev/pi-rune`):

```sh
echo '{ "languageMode": "strict", "aliases": { "opencode": "'$HOME'/dev/pi-rune/plugins/types" } }' > /tmp/gaudi-luaurc
luau-lsp analyze --platform=standard --base-luaurc=/tmp/gaudi-luaurc \
  --definitions=@opencode=$HOME/dev/pi-rune/plugins/opencode.d.luau plugin
stylua --config-path ~/dev/pi-rune/stylua.toml --check plugin
```
