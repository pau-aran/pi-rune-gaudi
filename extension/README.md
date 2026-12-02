# Gaudi Pi Extension

Pi package exposing the `gaudi_*` AutoCAD tools as a client of [`docs/protocol.md`](../docs/protocol.md), plus a TypeScript fake add-in server for development and testing on Linux without AutoCAD.

## Discovery & Configuration

The extension connects to the Gaudi add-in using:

1. `GAUDI_ADDIN_URL` and `GAUDI_ADDIN_TOKEN` when both environment variables are set (fake server or WSL).
2. `%LOCALAPPDATA%\Gaudi\addin.json` on Windows otherwise.

## Fake Add-in Server

Start the in-memory Spanish dwelling floor plan server (`vivienda-tipo.dwg`):

```bash
cd extension
bun run fake-addin
```

Then export the printed `GAUDI_ADDIN_URL` and `GAUDI_ADDIN_TOKEN` before running `pi -e ./extension`.

## Development

```bash
cd extension
bun install
bun run typecheck
bun test
```
