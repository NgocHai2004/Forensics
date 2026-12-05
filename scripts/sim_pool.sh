#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

CMD="${1:-status}"
COMPOSE="docker compose -f docker-compose.simulators.yml"

ensure_binder() {
  if [ ! -e /dev/binder ] && [ ! -e /dev/binderfs/binder ]; then
    echo "CHUA CO /dev/binder. Hay chay 1 lan tren host:"
    echo '  sudo modprobe binder_linux devices="binder,hwbinder,vndbinder"'
    exit 1
  fi
}

case "$CMD" in
  up)
    ensure_binder
    $COMPOSE up -d
    sleep 3
    for p in $(seq 5555 5564); do
      adb connect "127.0.0.1:$p" || true
    done
    adb devices
    ;;
  down)
    for p in $(seq 5555 5564); do
      adb disconnect "127.0.0.1:$p" 2>/dev/null || true
    done
    $COMPOSE down
    ;;
  connect)
    for p in $(seq 5555 5564); do
      adb connect "127.0.0.1:$p" || true
    done
    adb devices
    ;;
  status)
    $COMPOSE ps
    echo "=== ADB ==="
    adb devices | grep "127.0.0.1:55" || echo "Chua co simulator nao ket noi ADB"
    ;;
  *)
    echo "Dung: $0 {up|down|connect|status}"
    exit 1
    ;;
esac
