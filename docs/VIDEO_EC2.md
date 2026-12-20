# Video: "SmartDesk on EC2 in ten minutes" — shot list (target 7–8 min final cut)

Record at 1080p, browser zoom 125 %, terminal font 18 pt. Two browser windows: AWS console (left), the chat (right).
Pre-record the five-minute `npm ci` wait and cut it to a 5-second time-lapse. Everything else is one take per shot.

| # | Clock | On screen | Say (one breath each) |
|---|---|---|---|
| 1 | 0:00 | Slide: the ASCII diagram from `deploy/ec2/README.md` | "SmartDesk is a LangGraph agent with its own MCP servers. Today it gets a web front and a public address: one EC2 instance, nothing else." |
| 2 | 0:25 | Repo: `app/src/server.ts` (first 12 comment lines), `app/public/index.html` scrolled once | "The REPL became an HTTP server — four routes. The chat page is one HTML file. Same graph, same MCP clients; only the front changed." |
| 3 | 0:55 | EC2 console → Launch instances; fill Name, AMI (default AL2023), type | "Amazon Linux 2023 — Node 22 and the browser SSH client come with it." |
| 4 | 1:20 | Key pair → *smartdesk* (created beforehand); Network: tick SSH-anywhere and HTTP | "A key pair, because sandbox accounts often block the browser SSH — the realistic case. Port 80 is the only thing the public sees." |
| 5 | 1:45 | Advanced details → User data: paste `deploy/ec2/user-data.sh`; hover the `REPO_URL` line | "User data runs once on first boot: Node, git, clone, build, systemd. Notice what is *not* in it — the model key." |
| 6 | 2:05 | Launch → instance row → Running | time-lapse |
| 7 | 2:15 | PowerShell: `ssh -i smartdesk.pem ec2-user@IP`; `sudo tail -n 30 /var/log/smartdesk-setup.log` | "SSH with the key pair. The build log is here… and it ends with the service up and `/ping` saying the model isn't configured." |
| 8 | 2:45 | Open `http://IP/` → red dot, *Model not configured* | "The page is already live — front, MCP servers, knowledge bases. Only the model call is missing. That's deliberate." |
| 9 | 3:00 | Terminal: `nano /opt/smartdesk/.env`, uncomment the key (blur it), save; `sudo systemctl restart smartdesk`; `curl localhost/ping` | "Secrets go on the box by hand, in a file only this user can read — never in user data, which any process can fetch from the metadata service." |
| 10 | 3:35 | Reload → green dot; ask *How many sick days do I get a year?*; tick *Show reasoning* | "Answer with its source. The reasoning panel is the audit trace: route, classify, retrieval score, the two gates." |
| 11 | 4:05 | *My monitor flickers* → email → review card → **No** → ask again → **Yes** | "No article — so a ticket, and it doesn't exist until I approve it. That pause is a LangGraph interrupt surfaced over HTTP." |
| 12 | 4:50 | `/tickets/` board in tab 2: ticket is there; add a comment | "The help desk's side." |
| 13 | 5:05 | Chat: *Any update on my ticket?* | "The comment comes back, and it didn't ask for my email again — that's state, not string matching." |
| 14 | 5:25 | *How much paternity leave do I get?* → escalation offered; open reasoning: `gate2: model says insufficient` | "Retrieval found the leave article; the model said it doesn't answer *this* question. Threshold alone would have answered wrongly." |
| 15 | 5:50 | Terminal: `journalctl -u smartdesk -f` while sending one more message | "Logs are journald; the service restarts itself; `update.sh` redeploys from git in thirty seconds." |
| 16 | 6:15 | Slide: the five-row table (EC2 vs App Runner vs AgentCore) from the deployment-patterns page | "This is the smallest shape. Same code moves to App Runner for always-on HTTP, or AgentCore Runtime for per-session isolation — the `/invocations` route is already there." |
| 17 | 6:45 | Console: Instance state → Terminate | "Terminate when you're done. On a sandbox account the lab panel's Stop button usually wipes everything — record first." |

## Do / don't
- Blur or cut the key paste (shot 9). Blur the account id in the console header, instance ids and IPs.
- Rehearsed once end to end on a t2.xlarge (key pair + ssh; some sandbox accounts deny CloudShell and Instance Connect). Four model turns are enough for shots 10–12 — keep it there if the key is rate-limited.
- Keep the URL bar visible in shots 8, 10, 12 — the public IP is the proof.
- If `npm ci` fails on camera (memory), say so and cut to the pre-recorded run; the README troubleshooting row covers it.
- Don't show the profile selector unless asked; auto-routing is a detail for the Q&A.

## Assets to prepare
- `deploy/ec2/README.md` ASCII diagram as a slide (or the Pattern C PNG from `aws-diagrams/`).
- Screenshots in `docs/img/ec2-*.png` after the first dry run: wizard network panel, user-data box, Instance Connect
  terminal with the setup log, chat with the review card, ticket board.
