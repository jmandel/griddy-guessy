#!/usr/bin/env bash
# Put the game on one machine that serves both the page and the rooms.
#   scripts/deploy-vm.sh griddy-guessy.exe.xyz
# Backup on:  put the bucket's settings (see server/backup.ts) in ~/app/backup.env there
# Backup off: remove that file. Then run this again, or restart the service.
set -euo pipefail
cd "$(dirname "$0")/.."
HOST=$1
bun run build
bun build server/main.ts --target=bun --outfile .data/server.js
ssh "$HOST" 'mkdir -p app/new'
scp -qr .data/server.js dist scripts/get-litestream.sh "$HOST:app/new/"
ssh "$HOST" 'bash -s' <<'REMOTE'
set -euo pipefail
cd ~/app && mkdir -p rooms && rm -rf dist && mv new/dist dist && mv -f new/server.js server.js
[ -x ~/.bun/bin/bun ] || curl -fsSL https://bun.sh/install | bash >/dev/null
[ ! -f backup.env ] || [ -x litestream ] || bash new/get-litestream.sh .
sudo tee /etc/systemd/system/griddy-guessy.service >/dev/null <<UNIT
[Unit]
Description=Griddy Guessy
After=network.target
[Service]
User=$USER
WorkingDirectory=$HOME/app
Environment=PORT=8000 WEB_DIR=dist DATA_DIR=rooms LITESTREAM=$HOME/app/litestream
EnvironmentFile=-$HOME/app/backup.env
ExecStart=$HOME/.bun/bin/bun $HOME/app/server.js
Restart=always
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload && sudo systemctl enable -q griddy-guessy && sudo systemctl restart griddy-guessy
for i in $(seq 20); do curl -sf localhost:8000/healthz && exit 0; sleep .5; done; sudo journalctl -u griddy-guessy -n 20; exit 1
REMOTE
