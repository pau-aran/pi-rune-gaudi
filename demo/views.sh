#!/usr/bin/env bash
# Renders the mock's AutoCAD window (mock/index.html) in the states the demo shows, at 2x, into
# demo/out/views: acad-*.png for the AutoCAD window, plan-*/zone-*.png for the add-in's images.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$here/out/views
mkdir -p "$out"
# The mock with a query string that sets its state: ?{"undone":true}
sed 's#</body>#<script>{const q=decodeURIComponent(location.search.slice(1));if(q){Object.assign(S,JSON.parse(q));render();}}</script></body>#' \
  "$here/../mock/index.html" > "$out/mock.html"

shot() { # name, hash, state
  chromium --headless=new --no-sandbox --disable-gpu --hide-scrollbars --force-device-scale-factor=2 \
    --window-size=1920,1128 --screenshot="$out/full-$1.png" "file://$out/mock.html?${3:-}#$2" 2>/dev/null
}
shot desconectado 1-1
shot conectando 1-2
shot conectado 1-3
shot consulta 2-1
shot superficies 2-2
shot propuesta 3-1
shot aplicado 3-2
shot deshecho 3-2 '%7B%22undone%22%3Atrue%7D'

# The AutoCAD window below the mock's Windows title bar.
for f in "$out"/full-*.png; do
  name=$(basename "$f" .png); name=${name#full-}
  magick "$f" -crop 2020x1968+16+176 +repage "$out/acad-$name.png"
done
# "Mostrar en AutoCAD": model space zoomed to the tabique.
magick "$out/acad-aplicado.png" \( +clone -crop 1116x758+456+425 +repage -resize 2010x1364! \) \
  -geometry +4+340 -composite "$out/acad-zoom.png"

# The add-in's images: the plan, and the zone around the tabique.
magick "$out/full-conectado.png" -crop 1480x1290+190+540 +repage -resize 50% "$out/plan-before.png"
magick "$out/full-aplicado.png" -crop 1480x1290+190+540 +repage -resize 50% "$out/plan-after.png"
magick "$out/full-conectado.png" -crop 820x680+660+560 +repage -resize 50% "$out/zone-before.png"
magick "$out/full-aplicado.png" -crop 820x680+660+560 +repage -resize 50% "$out/zone-after.png"
rm "$out"/full-*.png
