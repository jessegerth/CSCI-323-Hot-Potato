#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
base=/opt/hot-potato
config=/home/Jesse/conf/web/donkee.app/nginx.ssl.conf_hot-potato
state=/home/Jesse/tmp/hot-potato-state
service=/etc/systemd/system/hot-potato.service

if [ ! -s public/nesso-files/hot-potato-nesso-n1.bin ]; then
    echo "Build the public firmware first with sh deploy/build-nesso-firmware.sh." >&2
    exit 1
fi

install -d -o Jesse -g Jesse -m 0700 "$base/releases" "$state"
release=$(mktemp -d "$base/releases/release.XXXXXX")
chmod 0755 "$release"
tar --exclude='./node_modules' --exclude='./.next' --exclude='./state' -cf - . | tar -xf - -C "$release"
chown -R Jesse:Jesse "$release"
npm_path=$(su - Jesse -c 'command -v npm' 2>/dev/null || true)
if [ -z "$npm_path" ]; then
    echo "npm is not available in Jesse's login environment." >&2
    exit 1
fi
npm_bin=$(dirname "$npm_path")
su - Jesse -c "cd '$release' && '$npm_path' install --no-audit --no-fund && '$npm_path' run build"
su - Jesse -c "cd '$release' && '$npm_path' run test:smoke"

backup=$(mktemp -d)
previous=$(readlink "$base/current" || true)
if [ -f "$config" ]; then cp -p "$config" "$backup/nginx.conf"; fi
if [ -f "$service" ]; then cp -p "$service" "$backup/service"; fi

activate() {
    ln -s "$1" "$base/.current-$(basename "$release")"
    mv -Tf "$base/.current-$(basename "$release")" "$base/current"
}
rollback() {
    if [ -n "$previous" ]; then activate "$previous"; else rm -f "$base/current"; fi
    if [ -f "$backup/nginx.conf" ]; then install -m 0644 "$backup/nginx.conf" "$config"; else rm -f "$config"; fi
    if [ -f "$backup/service" ]; then install -m 0644 "$backup/service" "$service"; else rm -f "$service"; fi
    systemctl daemon-reload
    systemctl restart hot-potato.service || true
}
trap 'rm -rf "$backup"' EXIT

activate "$release"
cat > "$service" <<EOF
[Unit]
Description=Hot Potato Next.js website
After=network.target

[Service]
Type=simple
User=Jesse
Group=Jesse
WorkingDirectory=$base/current
Environment=NODE_ENV=production
Environment=HOT_POTATO_STATE_DIR=$state
Environment=PATH=$npm_bin:/usr/local/bin:/usr/bin:/bin
ExecStart=$npm_path run start -- --hostname 127.0.0.1 --port 3000
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
if ! systemctl enable hot-potato.service || ! systemctl restart hot-potato.service; then
    rollback
    exit 1
fi

if ! install -m 0644 deploy/nginx.hot-potato.conf "$config" || ! nginx -t || ! systemctl reload nginx; then
    rollback
    exit 1
fi
