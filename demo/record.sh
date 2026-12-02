#!/usr/bin/env bash
# Records demo/out/gaudi-demo.mp4: Pi Rune (headless, OpenCode Drive) with the Gaudi panel and
# extension, a scripted model and the fake add-in, beside the mock's AutoCAD window.
# DEMO_SETUP=1 starts everything and waits, for poking at the app (demo/README.md).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$here")
rune=${PI_RUNE_REPO:-$HOME/dev/pi-rune}
out=$here/out
# Outside the repository, so Pi Rune names the project after its folder, not the git root.
run=${TMPDIR:-/tmp}/gaudi-demo
rm -rf "$run"
mkdir -p "$run"/{rune,agent,reg} "$run/proj/vivienda-calle-mayor" "$out"
[ -f "$out/views/acad-zoom.png" ] || "$here/views.sh"

# An isolated Pi profile: the gaudi package and the scripted model only.
cat > "$run/agent/settings.json" <<EOF
{"packages":["$repo/extension"],"defaultProjectTrust":"always","quietStartup":true,
 "defaultProvider":"anthropic","defaultModel":"claude-opus-4-5","defaultThinkingLevel":"off"}
EOF
cat > "$run/agent/models.json" <<EOF
{"providers":{"anthropic":{"baseUrl":"http://127.0.0.1:47703/v1","api":"openai-completions","apiKey":"demo",
 "models":[{"id":"claude-opus-4-5","name":"Claude Opus 4.5","reasoning":false,"input":["text","image"],
 "contextWindow":200000,"maxTokens":32000,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0}}]}}}
EOF
# Drive's manifest: the Pi Rune window's content, 1266 by 1000 points at 1x.
echo '{"endpoints":{"ui":"ws://127.0.0.1:47700"},"viewport":{"cols":1266,"rows":1000},"display":{"scale":1,"theme":"dark"}}' \
  > "$run/reg/gaudi.json"

export RUNE_DIRS_ROOT=$run/rune PI_CODING_AGENT_DIR=$run/agent PI_OFFLINE=1
export GAUDI_ADDIN_URL=http://127.0.0.1:47702 GAUDI_ADDIN_TOKEN=gaudi-dev-token
pids=()
trap 'kill "${pids[@]}" 2>/dev/null || true' EXIT
bun run "$here/model.ts" > "$run/model.log" 2>&1 & pids+=($!)
(cd "$rune/bridge" && exec bun run src/index.ts serve --port 47704) > "$run/bridge.log" 2>&1 & pids+=($!)
bun run "$here/proxy.ts" > "$run/proxy.log" 2>&1 & pids+=($!)
sleep 2
session=$(cd "$rune/bridge" && PI_RUNE_URL=http://127.0.0.1:47701 bun run src/index.ts session new --no-open --parent none \
  --title "Vivienda calle Mayor · planta" --cwd "$run/proj/vivienda-calle-mayor" | jq -r .session.id)
(cd "$run/proj/vivienda-calle-mayor" && OPENCODE_DRIVE=gaudi DRIVE_REGISTRY_DIR=$run/reg \
  exec "$rune/target/dev-fast/opencode-desktop" --server http://127.0.0.1:47701 --plugin-dir "$repo/plugin" --language es) \
  > "$run/app.log" 2>&1 & pids+=($!)
sleep 4

if [ -n "${DEMO_SETUP:-}" ]; then
  echo "session $session; Drive on ws://127.0.0.1:47700; Ctrl-C to stop"
  wait
fi
bun run "$here/record.ts" "$session" "$run/frames"
bun run "$here/compose.ts" "$run/frames" "$out/gaudi-demo.mp4"
