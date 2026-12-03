#!/usr/bin/env bash
# Push local code to the server and restart.  Usage: bash deploy/update.sh ubuntu@1.2.3.4 ~/.ssh/key.pem
set -euo pipefail
TARGET=$1; KEY=${2:-}
SSH="ssh ${KEY:+-i $KEY}"
rsync -az --delete --exclude node_modules --exclude data --exclude .env -e "$SSH" ./ "$TARGET:~/secret-agents/"
$SSH "$TARGET" 'cd ~/secret-agents && sudo rsync -a --delete --exclude node_modules --exclude data --exclude .env ./ /opt/secret-agents/ && cd /opt/secret-agents && sudo npm ci --omit=dev && sudo chown -R secretagents:secretagents /opt/secret-agents && sudo systemctl restart secret-agents && echo restarted'
