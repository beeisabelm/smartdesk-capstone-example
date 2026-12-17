#!/bin/bash
# Redeploy after a push: run on the instance as ec2-user →  bash /opt/smartdesk/deploy/ec2/update.sh
set -euo pipefail
cd /opt/smartdesk
git pull --ff-only
npm ci --no-audit --no-fund
npm run build
sudo systemctl restart smartdesk
sleep 2
curl -s localhost/ping && echo
sudo systemctl --no-pager status smartdesk | head -5
