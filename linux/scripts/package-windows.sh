#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
root=$PWD
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
app="$stage/Relay-Studio"
mkdir -p "$app"/{runtime,node_modules/@koromix,licenses,docs} "$stage/deps" "$root/release"
npm run build
version=v22.23.5
archive="node-$version-win-x64.zip"
curl -fLsS --retry 2 "https://nodejs.org/dist/$version/$archive" -o "$stage/node.zip"
printf '%s  %s\n' '4a191082e9706866830379d577d2cc8a50c776fcd9436a8d061b063ed0d9a0e3' "$stage/node.zip" | sha256sum --check --status
unzip -jq "$stage/node.zip" "${archive%.zip}/node.exe" "${archive%.zip}/LICENSE" -d "$app/runtime"
# Install the locked Windows binaries, never copy the build machine's native modules.
cp package{,-lock}.json "$stage/deps"
npm ci --prefix "$stage/deps" --os=win32 --cpu=x64 --omit=dev --include=optional --ignore-scripts --no-audit --no-fund
cp -R "$stage/deps/node_modules/koffi" "$app/node_modules/"
cp -R "$stage/deps/node_modules/@koromix/koffi-win32-x64" "$app/node_modules/@koromix/"
for pkg in react react-dom scheduler lucide-react; do cp "node_modules/$pkg/LICENSE" "$app/licenses/$pkg-LICENSE"; done
cp start.cmd start.mjs runtime.mjs server.mjs workspace.mjs windows-{paths,handles}.mjs api-memory.mjs memory-selection.mjs model-{assignment,stream}.mjs {file,web}-turns.mjs bridge.mjs README.md "$app"
cp docs/{legacy,ide,browser,workspace}.md "$app/docs/"
cp -R dist extension "$app/"
(cd "$stage" && zip -qr distribution.zip Relay-Studio)
mv "$stage/distribution.zip" "$root/release/Relay-Studio-Windows-x64.zip"
printf 'Windows x64: %s/release/Relay-Studio-Windows-x64.zip\n' "$root"
