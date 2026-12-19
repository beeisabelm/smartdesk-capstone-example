#!/bin/bash
# SmartDesk on one EC2 instance (Amazon Linux 2023). Paste this whole file into the launch wizard:
#   Launch an instance → Advanced details → User data.
# It runs once, as root, on first boot: installs Node 22 + git, clones the repo into /opt/smartdesk, builds it,
# and starts two systemd services: the agent on port 80 and the Streamlit front end on port 8501 (open 8501 in the
# security group as a custom TCP rule). The ONLY thing you do afterwards is put your model key in
# /opt/smartdesk/.env (see deploy/ec2/README.md step 5) — never paste a key here: user data is readable from the
# instance metadata by any process on the machine.
#
# Edit the two lines below before pasting.
REPO_URL="https://github.com/beeisabelm/smartdesk-capstone-example.git"   # a PUBLIC repo (private needs a token; see README)
BRANCH="main"
PROFILES="nimbus,capstone"       # which help desks to load (copilot needs a sibling clone, so it is left out here)

set -euxo pipefail
exec > >(tee -a /var/log/smartdesk-setup.log) 2>&1
echo "== SmartDesk setup starting $(date -u)"

# 1. Node 22 + git (AL2023 ships namespaced packages; `alternatives` makes them the default `node`/`npm`), and
#    Python for the Streamlit front end (python3.12 if the repo has it, else the system python3).
dnf install -y nodejs22 nodejs22-npm git
dnf install -y python3.12 python3.12-pip || dnf install -y python3 python3-pip
alternatives --set node /usr/bin/node-22 || true
alternatives --set npm /usr/bin/npm-22 || true
node -v && npm -v

# 2. Swap, so `npm ci` survives on a 1 GB micro (harmless on the t2.xlarge the lab prescribes).
if [ ! -f /swapfile ]; then
  fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# 3. Code → /opt/smartdesk, owned by ec2-user (the service runs as that user, not root).
if [ ! -d /opt/smartdesk/.git ]; then
  git clone --depth 1 --branch "$BRANCH" "$REPO_URL" /opt/smartdesk
fi
chown -R ec2-user:ec2-user /opt/smartdesk
cd /opt/smartdesk
sudo -u ec2-user npm ci --no-audit --no-fund
sudo -u ec2-user npm run build

# 3b. Streamlit front end in its own venv (ui/.venv) — a second UI process on :8501, talking to :80 over HTTP.
PY=$(command -v python3.12 || command -v python3)
sudo -u ec2-user "$PY" -m venv ui/.venv
sudo -u ec2-user ui/.venv/bin/pip install -q -r ui/requirements.txt

# 4. .env: start from the example, pin the profiles, file-backed tickets (the board is served at /tickets/),
#    conversations in data/checkpoints.sqlite so a restart keeps them, hybrid retrieval (falls back to bm25 if the
#    key has no embedding model). The model key is added by hand afterwards (README step 5).
if [ ! -f .env ]; then
  sudo -u ec2-user cp .env.example .env
  sed -i "s/^SMARTDESK_PROFILE=.*/SMARTDESK_PROFILE=${PROFILES}/" .env
  sed -i "s/^TICKETS_BACKEND=.*/TICKETS_BACKEND=file/" .env
  sed -i "s|^# CHECKPOINT_DB=.*|CHECKPOINT_DB=./data/checkpoints.sqlite|" .env
  sed -i "s|^# KB_RETRIEVER=.*|KB_RETRIEVER=hybrid|" .env
  chmod 600 .env
fi
mkdir -p data && chown ec2-user:ec2-user data
# Public URL for the Streamlit sidebar links: the instance's public IP from IMDSv2 (falls back to the private one).
TOK=$(curl -s -X PUT -H "X-aws-ec2-metadata-token-ttl-seconds: 60" http://169.254.169.254/latest/api/token || true)
PUB=$(curl -s -H "X-aws-ec2-metadata-token: $TOK" http://169.254.169.254/latest/meta-data/public-ipv4 || true)
echo "SMARTDESK_PUBLIC_URL=http://${PUB:-127.0.0.1}" > data/ui.env
chown ec2-user:ec2-user data/ui.env

# 5. systemd: the agent on port 80 (CAP_NET_BIND_SERVICE lets a non-root user bind a low port) and the Streamlit UI on 8501.
install -m 644 deploy/ec2/smartdesk.service /etc/systemd/system/smartdesk.service
install -m 644 deploy/ec2/smartdesk-ui.service /etc/systemd/system/smartdesk-ui.service
systemctl daemon-reload
systemctl enable --now smartdesk smartdesk-ui
sleep 3
systemctl --no-pager status smartdesk || true
curl -s localhost/ping || echo "(not up yet — it will fail to start until the model key is in .env; that is expected)"
echo "== SmartDesk setup finished $(date -u)"
