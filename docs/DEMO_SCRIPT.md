# SmartDesk AI — Demo script (6 minutes)

Rehearse twice. Record a backup. Keep a terminal at 18-pt font and the architecture diagram open in a second window.

| Time | Beat | Say / do |
|---|---|---|
| 0:00 | Problem (one sentence) + the one number | "Nimbus Works employees file tickets for things the handbook already answers. SmartDesk answers from the handbook, files a ticket only when it can't, and tells you what happened to it. On the 25-item eval it finds the right article 16/16 times and escalates 3/3 true gaps — and I'll show you the bug that number caught." |
| 0:20 | Architecture (one slide) | Show `docs/diagrams/containers.svg`. "Pattern C: RAG plus read/write tools plus a human-in-the-loop gate. One agent, one MCP server that owns the knowledge base and the GitHub token." Name the two gates (retrieval, self-check). |
| 1:00 | Happy path | `npm run chat` → "How many sick days do I get?" → answer with *Source: HR › Leave policy*. Point at the log line: intent, top chunk, confidence 0.8, sufficient=true. |
| 1:45 | Paraphrase | "I'm locked out of my laptop" → password-reset article. "Sparse search found it through the tags; the eval set has four of these." |
| 2:15 | The hard thing: escalation + HITL | "My monitor flickers" → low confidence → "I can file an IT ticket — email?" → give email → **summary + 'Shall I go ahead?'** → pause. "The graph is paused on an interrupt; the ticket does not exist yet." Say **no** first: "Okay, nothing filed." Then ask again, say **yes** → issue #N with URL. Open the GitHub issue in the browser: labels, `Employee:` line, conversation summary. |
| 4:00 | Status read | "Any update on my ticket?" → no email asked (state remembers) → lists #N, open, latest comment (add a comment in GitHub beforehand so there is something to show). |
| 4:30 | The model gate | "How much paternity leave do I get?" → retrieval finds the leave article, self-check says insufficient → escalation offered. "Threshold alone would have answered with the sick-leave numbers." |
| 5:00 | A real failure, handled | Revoke the PAT (or set `GITHUB_TOKEN=bad`) before the demo → create flow → "I couldn't reach the ticketing system; here is your summary to email." No crash. Not a staged flag: a real 401. |
| 5:20 | Evidence, interrogated | `docs/EVALUATION.md` §4: the baseline row escalated "When is payday?" because `when` matched a `## When` heading — found by the eval, fixed in the tokeniser, re-measured. Then the caveat: τ was tuned on this set; the held-out set is next. |
| 5:40 | What's next | ADR-0005 in one breath: persistent checkpointer, HTTP front-end, hybrid retrieval, semantic cache, ITSM with webhooks. "What I cut: web UI, dense retrieval, 30-entry KB — all listed in SPEC §9." |

## Week 2 class scenarios on the EC2 box — each one answers a student question
1. **Restart first** (cheapest opener): in the chat, ask for a ticket up to the review card, then `sudo systemctl restart smartdesk` over SSH, reload, click **Yes, file it** → it files. "State is in `data/checkpoints.sqlite`, not in the process."
2. **/pipeline**: A → first call fails at the designer; second call: strategist/copywriter *cached*, designer re-runs, critic runs. B → retryPolicy, one call. "You pay for the finished agents once."
3. **Two UIs, one brain**: open `:8501`, paste the HTML page's session id in the sidebar, ask *Any update on my ticket?* → the same conversation continues in Streamlit. "The Python file never imports LangGraph."
4. **Retrieval modes** (own key): `KB_RETRIEVER=vector npm run eval` and `=hybrid` on the box or locally → compare the three results files; read one row where they differ. "Hybrid is RRF, no tuning; the gate still uses BM25 — calibrating a dense gate is your exercise."
5. **/ops while you demo**: keep it open in a second tab. After the sick-days answer: one row, `g2: sufficient`, tokens and ms. After the monitor flicker: `g1: escalate`, no model call for the answer. "Ingestion quality is the top-hit column; generation quality is the gate-2 column; cost is tokens. Same numbers as `npm run eval`, live. Cached tokens stay 0 — our prompts are under 1,024 tokens; make the system prompt long and watch it move."
6. **KB Studio** (`/studio`): ask *Is there a corporate gym discount?* in the chat → ticket offered (no article). Open `/studio` → **Find gaps** → the gym ticket is there with HR's reply → **Draft article** → critic sends the thin draft back once, approves the revision → **Publish it** → back in the chat, same question → answered, source chip is the new article. "The six-agent shape from #6 — gap finder, writer, critic, you, publisher — and the verdict is parsed, not trusted."
7. **Backup**: `bash deploy/ec2/backup.sh` → one tarball of `data/`. "Terminate kills it; S3 or RDS is the production answer — same code."
8. **Withdraw and the temperature check** (the "it insisted on a ticket" bug, fixed): ask *Can I bring my dog to the office?* → ticket offered. Reply **no** → "No problem — I won't file it." Then in a new chat ask the same, reply **NO. Stop asking me the same thing!!** → "Is everything alright — did I miss what you were after?" → reply **not really, this is useless** → "I'll hand this straight to a person… high priority" → email → confirm card → ticket with priority **high** on `/tickets/`. Then the quiet version in a new chat: *no, I already told you no* (no shouting, no keyword) → still probed — `/ops` sentiment column reads `frustrated 0.8x exemplars` (layer 2, the embedding bank) instead of `regex`. With the instance role attached (deploy README §4b) and `comprehend` in `SENTIMENT_LAYERS`, a phrase neither cheap layer knows shows `frustrated 0.67 comprehend`. Point at the trace line and the ladder in ARCHITECTURE §3b: three implementations of one function, chosen by cost. Say the three rules (ARCHITECTURE §3b): once per conversation, exit ramp not retention, this conversation only.

## What a hiring manager will ask — have the answer ready
- *What does a turn cost?* EVALUATION §5 (fill it from a live run; target ≤ $0.02).
- *How would you know it's wrong in production?* ARCHITECTURE §10 — thumbs-down, escalation rate, "answered-then-ticketed" join, weekly sample.
- *Where does the employee's email go?* SPEC §5 Privacy: into the ticket body and the drafting prompt, nowhere else.
- *What did you cut?* SPEC §9, in order of marks.

## Failure modes during the demo
- Model 429: wait 20 s, retry once; otherwise switch to the recording.
- GitHub token rejected: `npm run doctor` before the demo; fallback is the memory backend (say so out loud).
- Terminal unreadable on Zoom: font 18 pt, dark background off.
