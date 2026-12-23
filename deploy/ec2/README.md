# SmartDesk on one EC2 instance — tutorial (and the storyboard for the video)

**What you end up with:** `http://<public-ip>/` — the SmartDesk web chat, answering from the knowledge base and filing
tickets you approve first; `http://<public-ip>/tickets/` — the help-desk board; `http://<public-ip>/ping` — health.
One instance, one Node process, no containers, no load balancer. The point is to show the shape — a web front talking
to a LangGraph agent that owns its MCP servers — on the simplest AWS unit there is. (Pattern C in
`Capstone2027_AWS_Deployment_Patterns.html`; the AgentCore / App Runner paths are the production story.)

Time: ~12 minutes end to end, of which ~5 is waiting for `npm ci`.

```
browser ──HTTP :80──▶ EC2 instance (Amazon Linux 2023)
                       └─ systemd: smartdesk.service → node app/dist/server.js
                            ├─ GET /            web chat (app/public/index.html)
                            ├─ POST /api/chat   LangGraph graph (route → classify → answer | escalate → confirm | status)
                            ├─ /tickets/        ticket board (file backend, data/tickets-*.json)
                            └─ stdio MCP servers, one per profile (knowledge base + tickets)
                       ──HTTPS──▶ model API (OpenAI / Anthropic key in /opt/smartdesk/.env)
```

## 0. Before you open the console

1. **The code must be reachable from the instance.** Push this repo to a public GitHub repo (see README → Before you push)
   and put its URL in `deploy/ec2/user-data.sh` (`REPO_URL=`). A private repo works too if you put a fine-grained
   read-only token in the URL (`https://<token>@github.com/<you>/<repo>.git`) — but then the token is visible in
   the instance metadata, so only for a throwaway sandbox account.
2. Have your model key ready to paste (the program OpenAI key, or an Anthropic key). It goes on the instance by hand
   in step 5, **never** in user data.
3. On a training or sandbox account, check its policies first for the allowed region and instance types; the
   examples below use `us-east-1` — substitute your region everywhere. Some sandboxes block CloudShell
   on that account, which is why we connect with EC2 Instance Connect instead.

## 1. Launch the instance (EC2 console)

EC2 → **Instances** → **Launch instances**. Fill the wizard top to bottom:

| Section | Set | Why |
|---|---|---|
| Name and tags | `smartdesk-demo` | shows in the instance list and the video |
| Application and OS Images | **Quick Start → Amazon Linux**, AMI = *Amazon Linux 2023* (the default), 64-bit x86 | has `dnf`, Node 22 packages and EC2 Instance Connect preinstalled |
| Instance type | `t2.xlarge` (4 vCPU, 16 GB — `npm ci` takes ~1 min), or whatever your account allows. Anything down to a micro works; user data adds swap | LangChain + LangGraph install is the heavy part |
| Key pair (login) | **Create new key pair** → `smartdesk`, RSA, .pem (downloads once; keep it) — or pick it if it exists | SSH from your own machine. (EC2 Instance Connect — the browser SSH — is denied on the IK lab account: `SendSSHPublicKey`. Personal accounts can use it instead and skip the key pair.) |
| Network settings | keep the default VPC/subnet, **Auto-assign public IP: Enable** | the browser-based connect and your users need a public IPv4 |
| Firewall (security groups) | *Create security group*: ✔ **Allow SSH traffic from Anywhere**, ✔ **Allow HTTP traffic from the internet**; after launch add **Custom TCP 8501 from 0.0.0.0/0** (EC2 → Security Groups → the group → Edit inbound rules) for the Streamlit UI | SSH for you, 80 for the chat, 8501 for the second UI. (Lock SSH to your IP for anything that lives longer than a demo.) |
| Configure storage | 8 GiB gp3 (default) | plenty |
| **Advanced details → User data** | paste the whole of `deploy/ec2/user-data.sh` (edited `REPO_URL`) | installs, builds, starts the service on first boot |

**Launch instance.** Note the instance id, then open it and copy the **Public IPv4 address**.

📸 _screenshot checkpoints for the video:_ the filled Network settings panel (two checkboxes), the User data box with
the script pasted, the green "Successfully initiated launch" banner, the instance row turning **Running / 2/2 checks**.

## 2. SSH in and watch it build (optional, good on camera)

```powershell
# Windows PowerShell (Mac/Linux: chmod 400 smartdesk.pem instead of icacls)
cd <folder with smartdesk.pem>
icacls .\smartdesk.pem /inheritance:r /grant:r "$env:USERNAME:R"
ssh -i .\smartdesk.pem ec2-user@<public-ip>
```
(On an account where EC2 Instance Connect is allowed: select the instance → **Connect** → *EC2 Instance Connect* →
**Connect** opens the same shell in a browser tab, no key pair needed.) Then:

```bash
sudo tail -f /var/log/smartdesk-setup.log      # Ctrl-C when you see "== SmartDesk setup finished"
```

About two minutes on a t2.xlarge. The last lines show the service running and `/ping` answering `Unhealthy … Model not
configured` — expected: the key is not there yet.

If `ssh` says "Permission denied (publickey)": wrong .pem for this instance's key pair (a key pair can only be attached at
launch). "UNPROTECTED PRIVATE KEY FILE": run the `icacls`/`chmod` line. Full checklist: the AWS page
[Connect to your Linux instance](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/connect-to-linux-instance.html)
and [EC2 Instance Connect prerequisites](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-instance-connect-prerequisites.html).

## 3. Open the page before the key is in — it already loads

`http://<public-ip>/` shows the chat with a red dot and *"Model not configured"* in the header. Two things to say on
camera: the web front, the MCP servers and the knowledge bases are up; only the model call is missing. (If the page
does not load at all, the HTTP checkbox in step 1 was missed — add an inbound rule for port 80 in the security group;
no restart needed.)

## 4. Put the key on the instance

In the SSH session:

```bash
nano /opt/smartdesk/.env
```

Find the `# OPENAI_API_KEY=` line, remove the `#`, paste the key after `=` (or do the same for `ANTHROPIC_API_KEY`).
Ctrl-O, Enter, Ctrl-X. Then:

```bash
sudo systemctl restart smartdesk
curl -s localhost/ping ; echo            # {"status":"Healthy", ...}
```

Why not user data? Anything in user data can be read by any process on the box with one HTTP call to the metadata
service (`169.254.169.254`). `.env` is `chmod 600`, owned by `ec2-user`, and never leaves the machine. (Production
answer: AWS Secrets Manager + an instance role — one slide, not this demo.)

## 4b. Optional: let the box call Amazon Comprehend (sentiment layer 3)

No keys — give the *instance* an identity (needs `iam:CreateRole` and `iam:PassRole`; some sandboxes deny them, in
which case layers 1–2 are what you demo). IAM → Roles → **Create role** → trusted entity *AWS service* → use case
**EC2** → policy **ComprehendReadOnly** → give it a name. Then
EC2 → the instance → Actions → Security → **Modify IAM role** → pick it → Update. No restart. Check from the SSH session:

```bash
aws comprehend detect-sentiment --region <your-region> --language-code en --text "you keep asking me the same thing"
```

A `Sentiment`/`SentimentScore` block means the role works. Turn the layer on in `/opt/smartdesk/.env`:
`SENTIMENT_LAYERS=regex,exemplars,comprehend` and `AWS_REGION=<your-region>`, then `sudo systemctl restart smartdesk`.
The server logs `sentiment layers: regex, exemplars, comprehend` on start; `/ops` shows which layer decided each turn.

## 5. Demo it

Reload `http://<public-ip>/` — green dot. Run the DEMO_SCRIPT scenarios in the web UI (the program key is shared and
small: scenarios 1–3 are four model calls; the confirm click and the status check are cheap):

1. *How many sick days do I get a year?* → answer with the **Leave policy** source chip. Tick **Show reasoning**:
   route → classify → search_kb → confidence → gate2.
2. *My monitor flickers every few minutes* → "I can file an IT ticket — what's your work email?" → type an email →
   the **Review before I file it** card. Click **No, don't** first ("nothing was filed"), ask again, click **Yes, file it**.
3. Open `http://<public-ip>/tickets/` in a second tab: the ticket is on the board. Type a reply as the team, **Comment**.
4. Back in the chat: *Any update on my ticket?* → the comment comes back. No email asked twice — state, not text.
5. *How much paternity leave do I get?* → the model gate (retrieval finds the leave article, the model says
   insufficient) → escalation offered.

Logs while you do it (second terminal tab): `journalctl -u smartdesk -f`.

## 5b. Week 2 class scenarios

`http://<public-ip>/pipeline` (durable pipeline), `http://<public-ip>/ops` (live turn log), `http://<public-ip>/studio` (KB Studio), `http://<public-ip>:8501` (Streamlit on the same API), and the restart:
file a ticket up to the review card, `sudo systemctl restart smartdesk`, click **Yes** — it resumes. `docs/DEMO_SCRIPT.md`
has the scenarios in order. Logs for the second UI: `journalctl -u smartdesk-ui -f`. Backup: `bash deploy/ec2/backup.sh`.

## 6. Change something and redeploy

Push a commit, then on the instance: `bash /opt/smartdesk/deploy/ec2/update.sh` (pull, `npm ci`, build, restart,
`/ping`). Thirty seconds.

## 7. Clean up

EC2 → Instances → select → **Instance state → Terminate**. On a sandbox account the lab panel's own **Stop** button
Panel tears the whole environment down — record first, stop after. Stopping (not terminating) an instance without
an Elastic IP changes its public IP on the next start.

## What's on the instance, for the curious

| Path | What |
|---|---|
| `/opt/smartdesk` | the repo, built (`app/dist`, `mcp-server/dist`) |
| `/opt/smartdesk/.env` | your key and settings (`SMARTDESK_PROFILE=nimbus,capstone`, `TICKETS_BACKEND=file`) |
| `/opt/smartdesk/data/tickets-*.json` | the tickets — survive restarts, die with the instance |
| `/etc/systemd/system/smartdesk.service` | runs `node app/dist/server.js` as `ec2-user` on port 80 (`CAP_NET_BIND_SERVICE`), restarts on failure |
| `/etc/systemd/system/smartdesk-ui.service` | Streamlit on 8501 (`ui/.venv`), talks to 127.0.0.1:80 |
| `/opt/smartdesk/data/ui.env` | `SMARTDESK_PUBLIC_URL=http://<public-ip>` — written from the instance metadata by user-data and `update.sh`; the Streamlit sidebar links use it |
| `/opt/smartdesk/data/checkpoints.sqlite` | conversations (SqliteSaver) — survive restarts, die with the instance; `backup.sh` tars `data/` |
| `/var/log/smartdesk-setup.log` | the user-data run |
| `journalctl -u smartdesk` | the app's logs (one `[audit]`-style trace per turn is in the API response; errors here) |

## Troubleshooting

| Symptom | Cause → fix |
|---|---|
| Page never loads, `/ping` times out | Security group has no inbound 80 → add the rule. Or the service is down: `systemctl status smartdesk`. |
| Header says *Model not configured* after you added the key | Service not restarted, or the key line still starts with `#`. `grep -n API_KEY /opt/smartdesk/.env` then `sudo systemctl restart smartdesk`. |
| `npm ci` killed / setup log stops | Out of memory on a micro: `free -m`; swap missing → rerun the swap lines from user-data, then `sudo -u ec2-user npm ci` in `/opt/smartdesk`. |
| Model 429 / quota in the chat | A shared or low-quota key rate-limits — wait a minute; the UI shows the error and keeps the session. |
| Instance Connect: "SendSSHPublicKey" failed | the account's IAM policy denies it → key pair + `ssh` (steps 1–2). Personal accounts: needs a public IP and SSH open to the Instance Connect range. |
| Launch wizard says "Unable to load content" | Only the page's text fallback; the wizard renders in a frame below it. Scroll; hard-refresh if truly blank. |
| `git clone` failed in the setup log | Repo private or URL wrong → fix `REPO_URL`; rerun: `sudo bash -c 'cd /opt && rm -rf smartdesk && …'` or simply terminate and launch again (it is a 10-minute instance). |
