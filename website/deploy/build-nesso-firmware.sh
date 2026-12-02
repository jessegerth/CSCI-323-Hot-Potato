#!/bin/sh
set -eu

repo=$(CDPATH='' cd "$(dirname "$0")/../.." && pwd)
workspace=$(mktemp -d)
trap 'rm -rf "$workspace"' EXIT

# Build from a clean project so local Wi-Fi settings stay out of the public image.
cp "$repo/nesso/platformio.ini" "$repo/nesso/partitions.csv" "$workspace/"
cp -R "$repo/nesso/src" "$workspace/"
PLATFORMIO_BUILD_DIR="$workspace/build" "${PLATFORMIO_BIN:-pio}" run \
    --project-dir "$workspace" --environment nesso_n1
install -m 0644 "$workspace/build/nesso_n1/firmware.factory.bin" \
    "$repo/website/nesso-files/hot-potato-nesso-n1.bin"
install -m 0644 "$workspace/build/nesso_n1/firmware.factory.bin" \
    "$repo/website/public/nesso-files/hot-potato-nesso-n1.bin"
