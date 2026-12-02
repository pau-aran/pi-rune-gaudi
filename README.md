# Pi Rune Gaudi

An extension for [Pi Rune](https://github.com/pau-aran/pi-rune) for architects: open an AutoCAD drawing, see it rendered, ask the agent to change it, and watch the changes land live. Export the result to PDF or back to AutoCAD.

Status: planning. See [`docs/plan.md`](docs/plan.md) and [`docs/research.md`](docs/research.md).

## Parts

| Folder | What |
|---|---|
| `plugin/` | Rune Luau plugin: the Gaudi panel beside the session ([`plugin/README.md`](plugin/README.md)) |
| `extension/` | Pi package (TypeScript): the agent's drawing tools and skill |
| `demo/` | Records the demo video of Pi Rune with the Gaudi panel ([`demo/README.md`](demo/README.md)) |
| `engine/` | `gaudi-engine` (Rust): open drawings, edits, undo, rendering, export |

## License

MIT
