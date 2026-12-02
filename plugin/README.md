# Gaudi Rune plugin

The Gaudi panel for Pi Rune (`docs/plan.md` section 5): a tab of the session's side panel, and a client of the Gaudi add-in inside AutoCAD ([`docs/protocol.md`](../docs/protocol.md)). The UI text is Spanish (`locales/es.json`), with English as the fallback.

## What it shows

- **Conexión**: `desconectado`, `conectando`, `conectado` (or `AutoCAD ocupado` while the add-in reports `busy`) and `error`, with the active drawing, its units, the current layout and the add-in's address. While there is no add-in it shows how to connect and a *Buscar AutoCAD* button.

## How it finds the add-in

1. `GAUDI_ADDIN_URL` and `GAUDI_ADDIN_TOKEN` in Pi Rune's environment, when both are set (fake add-in, WSL).
2. Otherwise, on Windows, `%LOCALAPPDATA%\Gaudi\addin.json`.

A plugin can read neither its environment nor a file outside its workspace, so the panel runs a small process that prints them: `env` elsewhere, `powershell.exe` on Windows (`discover.luau`). It then asks `status` over HTTP and follows the add-in's events on `/v1/events`. When nothing answers or the socket closes, it looks again every 5 seconds.

## Files

| File | What |
|---|---|
| `init.luau` | Window half: services, the panel, and the effects (process, HTTP, WebSocket, timers). |
| `machine.luau` | The connection state machine: `step(state, event) -> (state, effects)`. |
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

The modules that need no host (`json`, `discover`, `machine`) have tests under `test/`, run with the [Luau](https://luau.org) CLI. Pi Rune's own plugins have no tests, so this runner is ours.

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
