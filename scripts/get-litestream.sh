#!/usr/bin/env bash
# Fetch Litestream, which keeps the backup, for a machine without it:
#   scripts/get-litestream.sh [folder]
set -euo pipefail
VERSION=0.5.22
case $(uname -m) in x86_64) arch=x86_64 ;; aarch64 | arm64) arch=arm64 ;; *) echo "no build for $(uname -m)" >&2; exit 1 ;; esac
mkdir -p "${1:-.}"
curl -fsSL "https://github.com/benbjohnson/litestream/releases/download/v$VERSION/litestream-$VERSION-$(uname -s | tr A-Z a-z)-$arch.tar.gz" | tar -xz -C "${1:-.}" litestream
