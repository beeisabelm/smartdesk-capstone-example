#!/bin/bash
# Redeploy after a push: run on the instance as ec2-user →  bash /opt/smartdesk/deploy/ec2/update.sh
set -euo pipefail
cd /opt/smartdesk
git pull --ff-only
npm ci --no-audit --no-fund
npm run build
# Streamlit venv (created by user-data; created here too if this box predates the week 2 class)
PY=$(command -v python3.12 || command -v python3)
[ -x ui/.venv/bin/pip ] || "$PY" -m venv ui/.venv
ui/.venv/bin/pip install -q -r ui/requirements.txt
sudo install -m 644 deploy/ec2/smartdesk-ui.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable smartdesk-ui
mkdir -p data
# Public URL for the Streamlit sidebar links: the instance's public IP from IMDSv2 (falls back to the private one).
TOK=$(curl -s -X PUT -H "X-aws-ec2-metadata-token-ttl-seconds: 60" http://169.254.169.254/latest/api/token || true)
PUB=$(curl -s -H "X-aws-ec2-metadata-token: $TOK" http://169.254.169.254/latest/meta-data/public-ipv4 || true)
echo "SMARTDESK_PUBLIC_URL=http://${PUB:-127.0.0.1}" > data/ui.env
# Week 2 class settings for a box whose .env predates them (idempotent)
grep -q '^CHECKPOINT_DB=' .env || echo 'CHECKPOINT_DB=./data/checkpoints.sqlite' >> .env
grep -q '^KB_RETRIEVER=' .env || echo 'KB_RETRIEVER=hybrid' >> .env
sudo systemctl restart smartdesk smartdesk-ui
sleep 2
curl -s localhost/ping && echo
sudo systemctl --no-pager status smartdesk smartdesk-ui | grep -E "service|Active"
