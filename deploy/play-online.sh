#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
if [ -x .venv/bin/python ]; then
    python=.venv/bin/python
else
    python=python3
fi

# donkee.app uses the VPS host key already saved under its IP address.
vps=jesse@donkee.app
control_dir=$(mktemp -d /tmp/hot-potato.XXXXXX)
control_socket=$control_dir/ssh
cleanup() {
    if [ -S "$control_socket" ]; then
        ssh -S "$control_socket" -O exit "$vps" >/dev/null 2>&1 || true
    fi
    rmdir "$control_dir"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

ssh -fNM -S "$control_socket" \
    -o ControlPersist=no -o ExitOnForwardFailure=yes \
    -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
    -o StrictHostKeyChecking=yes -o HostKeyAlias=104.251.211.174 \
    -R 127.0.0.1:18766:127.0.0.1:8766 "$vps"

"$python" host/main.py "$@" --web-port 8766
