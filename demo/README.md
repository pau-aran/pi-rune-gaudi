# Demo video

`record.sh` records `demo/out/gaudi-demo.mp4` (1920×1080, about 68 s, Spanish): the Gaudi panel connects to AutoCAD, the architect asks for the useful area of each room and gets a table, then asks to move the tabique between cocina and salón 20 cm, confirms, sees the changes with *Antes* / *Después*, presses *Mostrar en AutoCAD* and *Deshacer turno*.

Pi Rune (`~/dev/pi-rune`, unchanged, its `dev-fast` build) runs for real with `--plugin-dir plugin` and the gaudi extension, headless under OpenCode Drive (`OPENCODE_DRIVE`). It is driven with its own pointer and keyboard input and captured with `ui.captureImage`. Nothing touches the desktop, the mouse or the keyboard.

```sh
demo/record.sh               # records and writes demo/out/gaudi-demo.mp4
DEMO_SETUP=1 demo/record.sh  # starts everything and waits, to poke at the app on ws://127.0.0.1:47700
```

Needs Bun, ffmpeg, Chromium, rsvg-convert, ImageMagick and jq. It uses ports 47700 to 47704 and writes its scratch profile to `${TMPDIR:-/tmp}/gaudi-demo`. `PI_RUNE_REPO` points at another Pi Rune checkout.

## What is faked

- **The model**: `model.ts` streams scripted replies and tool calls (OpenAI chat-completions API) as "Anthropic / Claude Opus 4.5". The tool calls run for real: the gaudi extension calls the add-in, and the panel shows its events.
- **AutoCAD**: the fake add-in (`extension/fake-addin`) with a drawing that matches the mock (`seed.ts`: the handles, rooms and cotas of `mock/NOTES.md`). Its images are crops of the mock instead of its own wireframe render, and its batches start at 7 (`addin.ts`).
- **The AutoCAD window**: screenshots of `mock/index.html` (`views.sh`), switched when the add-in reports a query, show, edit or undo. The zoom for *Mostrar en AutoCAD* is a crop.
- **The Mac**: the wallpaper, menu bar, window frames and pointer are drawn by `compose.ts`.
- **The session**: made with `pi-rune session new`. `proxy.ts` acknowledges the agent and model switch that Pi Rune sends with its first prompt, which the bridge does not serve.

## Files

| File | What |
|---|---|
| `record.sh` | Isolated profile, services, session, then `record.ts` and `compose.ts`. |
| `record.ts` | The story: pointer, typing and clicks through Drive; frames and a timeline. |
| `compose.ts` | The Mac desktop, the AutoCAD window, the frames and the pointer into the mp4 (ffmpeg). |
| `model.ts` | The scripted model. |
| `addin.ts`, `seed.ts` | The fake add-in with the demo's drawing. |
| `views.sh` | The mock's AutoCAD states as images, in `demo/out/views`. |
| `proxy.ts` | Acknowledges the agent and model switch in front of the bridge. |
