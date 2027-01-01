#!/usr/bin/env bash
# Put the room server on Fly. The page is published by GitHub Pages.
# First time: fly apps create griddy-guessy && fly volumes create griddy_data --size 1 --region iad
set -euo pipefail
cd "$(dirname "$0")/.."
bun test core server
bun build server/main.ts --target=bun --outfile .data/server.js
fly deploy --ha=false "$@"
