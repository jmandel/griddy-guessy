#!/usr/bin/env bash
# Put the room server on Fly. The page is published by GitHub Pages.
# First time: fly apps create griddy-guessy && fly volumes create griddy_data --size 1 --region iad
# Backup on:  fly storage create      (sets the bucket's name and keys as secrets)
# Backup off: fly secrets unset BUCKET_NAME
set -euo pipefail
cd "$(dirname "$0")/.."
bun test core server
bun run build
bun build server/main.ts --target=bun --outfile .data/server.js
# The games and records are on one disk. Keep a copy from just before every
# update (Fly also takes one a day), in case the update is what spoils them.
volume=$(fly volumes list --json | grep -m1 -oE 'vol_[a-z0-9]+')
fly volumes snapshots create "$volume"
fly deploy --ha=false "$@"
