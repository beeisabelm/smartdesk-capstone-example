#!/bin/bash
# SmartDesk on one EC2 instance (Amazon Linux 2023). Paste this whole file into the launch wizard:
#   Launch an instance → Advanced details → User data.
# It runs once, as root, on first boot: installs Node 22 + git, clones the repo into /opt/smartdesk, builds it,
# and starts it as a systemd service on port 80. The ONLY thing you do afterwards is put your model key in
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

# 1. Node 22 + git. AL2023 ships namespaced packages (node-22/npm-22); `alternatives` makes them the default `node`/`npm`.
dnf install -y nodejs22 nodejs22-npm git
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

# 4. .env: start from the example, pin the profiles, file-backed tickets (the board is served at /tickets/).
#    The model key is added by hand afterwards (README step 5). The app reads this file itself; systemd does not.
if [ ! -f .env ]; then
  sudo -u ec2-user cp .env.example .env
  sed -i "s/^SMARTDESK_PROFILE=.*/SMARTDESK_PROFILE=${PROFILES}/" .env
  sed -i "s/^TICKETS_BACKEND=.*/TICKETS_BACKEND=file/" .env
  chmod 600 .env
fi

# 5. systemd service on port 80 (CAP_NET_BIND_SERVICE lets a non-root user bind a low port).
install -m 644 deploy/ec2/smartdesk.service /etc/systemd/system/smartdesk.service
systemctl daemon-reload
systemctl enable --now smartdesk
sleep 3
systemctl --no-pager status smartdesk || true
curl -s localhost/ping || echo "(not up yet — it will fail to start until the model key is in .env; that is expected)"
echo "== SmartDesk setup finished $(date -u)"
