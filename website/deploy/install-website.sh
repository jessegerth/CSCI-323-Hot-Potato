#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
base=/opt/hot-potato
config=/home/Jesse/conf/web/donkee.app/nginx.ssl.conf_hot-potato
state=/home/Jesse/tmp/hot-potato-state
if [ ! -s nesso-files/hot-potato-nesso-n1.bin ]; then
    echo "Build the public firmware first with sh website/deploy/build-nesso-firmware.sh." >&2
    exit 1
fi
install -d -m 0755 "$base/releases"
install -d -o Jesse -g Jesse -m 0700 "$state"
release=$(mktemp -d "$base/releases/release.XXXXXX")
chmod 0755 "$release"
install -m 0644 ./*.php ./game.js ./game.css ./website.css ./questions.json ./favicon.svg \
    ../bridge/nesso_bridge.py "$release/"
install -d -m 0755 "$release/nesso-files"
install -m 0644 nesso-files/installer.css nesso-files/manifest.json nesso-files/wifi-setup.js \
    nesso-files/hot-potato-nesso-n1.bin "$release/nesso-files/"
for source in "$release"/*.php; do php -l "$source"; done

backup=$(mktemp -d)
previous=$(readlink "$base/current" || true)
if [ -f "$config" ]; then
    cp -p "$config" "$backup/nginx.conf"
fi
activate() {
    ln -s "$1" "$base/.current-$(basename "$release")"
    mv -Tf "$base/.current-$(basename "$release")" "$base/current"
}
rollback() {
    if [ -n "$previous" ]; then activate "$previous"; else unlink "$base/current"; fi
    if [ -f "$backup/nginx.conf" ]; then
        install -m 0644 "$backup/nginx.conf" "$config"
    else
        unlink "$config"
    fi
}
trap 'rm -rf "$backup"' EXIT

activate "$release"
if ! install -m 0644 deploy/nginx.hot-potato.conf "$config" || ! nginx -t || ! systemctl reload nginx; then
    rollback
    exit 1
fi
