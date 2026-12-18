#!/bin/sh
set -eu
DISCOVERY_DIR=/root/.android/avd/running
echo "Waiting for Android Emulator discovery file in $DISCOVERY_DIR ..."
i=0
while [ "$i" -lt 180 ]; do
  FILE="$(find "$DISCOVERY_DIR" -maxdepth 1 -type f -name 'pid_*.ini' 2>/dev/null | head -n 1 || true)"
  if [ -n "$FILE" ]; then
    echo "Using emulator discovery file: $FILE"
    exec videobridge-gateway --port=8080 --discovery_file="$FILE"
  fi
  i=$((i + 1))
  sleep 2
done
echo "Timed out waiting for emulator discovery file" >&2
exit 1
