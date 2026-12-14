#!/bin/sh
# Start the server as the unprivileged `node` user (#27).
#
# Volumes created before this image ran as root hold root-owned files
# (virtual-tv.db, its WAL files, pre-migration snapshots). When started as
# root, hand anything in /app/data that `node` doesn't own to node:node, then
# drop privileges and exec node so it stays PID 1 and gets SIGTERM directly.
# The check looks at every file, not just the folder: a fresh volume's folder
# is already node-owned (see the Dockerfile) while files in it may not be.
set -eu

DATA_DIR=/app/data

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"
  if [ -n "$(find "$DATA_DIR" ! -user node -print -quit)" ]; then
    echo "[entrypoint] giving $DATA_DIR to node:node"
    chown -R node:node "$DATA_DIR"
  fi
  export HOME=/home/node
  exec setpriv --reuid=node --regid=node --init-groups node dist/server/index.js
fi

exec node dist/server/index.js
