---
title: Deploy your capstone on the course AWS lab (EC2)
category: project
tags: [deploy, deployment, aws, ec2, lab, cloudlabs, instance, t2.xlarge, amazon linux, user data, keypair, pem, ssh key, instance connect, security group, port 80, public ip, systemd, redeploy, update.sh, terminate, stop]
updated: 2026-12-17
---
# Deploy your capstone on the course AWS lab (EC2)

The course gives you an AWS sandbox (CloudLabs). The simplest shape that works there is one EC2 instance running your agent behind a small web front. The full handout with screenshots is `Capstone2027_EC2_Deploy_Tutorial.html`; the scripts are in the SmartDesk example under `deploy/ec2/`.

## What the lab account allows and blocks
Region us-east-1, a default VPC, instance type t2.xlarge (what the instructor was told to use). SSH keys (EC2 keypairs) are allowed. Blocked by the lab's IAM policy: CloudShell and EC2 Instance Connect (the browser SSH fails with `SendSSHPublicKey`). So you connect with an SSH key and your own `ssh`. The lab's Stop button destroys the whole environment: demo first, stop after.

## Steps in order
1. SSH key once: EC2 → Network & Security → Key Pairs → Create, name `smartdesk`, RSA, .pem. Keep the downloaded file.
2. Launch instance: name `smartdesk-demo`, Amazon Linux 2023 (default AMI), t2.xlarge, SSH key `smartdesk`, security group with "Allow SSH from Anywhere" and "Allow HTTP from the internet", 8 GiB storage.
3. Advanced details → User data: paste `deploy/ec2/user-data.sh` with your public repo URL in `REPO_URL`. It installs Node 22 and git, clones, builds, and starts a systemd service on port 80 — about two minutes.
4. Open `http://<public-ip>/`. The page loads with "Model not configured" until the key is on the box; that is expected.
5. SSH in: `ssh -i smartdesk.pem ec2-user@<public-ip>` (Windows: run `icacls smartdesk.pem /inheritance:r /grant:r "$env:USERNAME:R"` first; Mac/Linux: `chmod 400`).
6. Put the key in `/opt/smartdesk/.env` with nano, then `sudo systemctl restart smartdesk` and `curl -s localhost/ping` should say Healthy.

## Why not put the model key in user data?
User data is readable from the instance metadata service by any process on the machine. `.env` on the box is mode 600, owned by ec2-user, and never leaves the machine. In production you would use Secrets Manager with an instance role.

## How do I redeploy after a change?
Push the commit to GitHub, then on the instance run `bash /opt/smartdesk/deploy/ec2/update.sh`. It pulls, runs `npm ci`, builds, restarts the service and prints `/ping`. About thirty seconds. Knowledge-base changes count too: the MCP server re-indexes at start, so a new article is answerable right after the restart.

## Where are the logs?
First boot: `/var/log/smartdesk-setup.log`. The running service: `journalctl -u smartdesk -f`. Service state: `systemctl status smartdesk`.

## Common problems
Page never loads: the security group has no inbound port 80 rule, add it (no restart needed). Header still says "Model not configured" after adding the key: the line still starts with `#`, or the service was not restarted. `ssh` says "Permission denied (publickey)": wrong .pem for this instance; an SSH key can only be attached at launch, so relaunch. `git clone` failed in the setup log: the repo is private or the URL is wrong; make it public or fix `REPO_URL` and relaunch.

## Cleaning up
EC2 → Instances → select → Instance state → Terminate. A stopped (not terminated) instance gets a new public IP when it starts again unless it has an Elastic IP.
