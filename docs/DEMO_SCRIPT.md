# SmartDesk AI — Demo script (6 minutes)

Rehearse twice. Record a backup. Keep a terminal at 18-pt font and the architecture diagram open in a second window.

| Time | Beat | Say / do |
|---|---|---|
| 0:00 | Problem (one sentence) | "Nimbus Works employees file tickets for things the handbook already answers. SmartDesk answers from the handbook, files a ticket only when it can't, and tells you what happened to it." |
| 0:20 | Architecture (one slide) | Show `docs/diagrams/containers.svg`. "Pattern C: RAG plus read/write tools plus a human-in-the-loop gate. One agent, one MCP server that owns the knowledge base and the GitHub token." Name the two gates (retrieval, self-check). |
| 1:00 | Happy path | `npm run chat` → "How many sick days do I get?" → answer with *Source: HR › Leave policy*. Point at the log line: intent, top chunk, confidence 0.8, sufficient=true. |
| 1:45 | Paraphrase | "I'm locked out of my laptop" → password-reset article. "Sparse search found it through the tags; the eval set has four of these." |
| 2:15 | The hard thing: escalation + HITL | "My monitor flickers" → low confidence → "I can file an IT ticket — email?" → give email → **summary + 'Shall I go ahead?'** → pause. "The graph is paused on an interrupt; the ticket does not exist yet." Say **no** first: "Okay, nothing filed." Then ask again, say **yes** → issue #N with URL. Open the GitHub issue in the browser: labels, `Employee:` line, conversation summary. |
| 4:00 | Status read | "Any update on my ticket?" → no email asked (state remembers) → lists #N, open, latest comment (add a comment in GitHub beforehand so there is something to show). |
| 4:30 | The model gate | "How much paternity leave do I get?" → retrieval finds the leave article, self-check says insufficient → escalation offered. "Threshold alone would have answered with the sick-leave numbers." |
| 5:00 | Failure handled | Set `TICKETS_BACKEND=memory` with `MEMORY_FAIL=1` (or revoke the token) → create flow → "I couldn't reach the ticketing system; here is your summary to email." No crash. |
| 5:20 | Evidence | Show `docs/EVALUATION.md` results table: hit@3, escalation recall, false escalations. |
| 5:40 | What's next | ADR-0005 in one breath: persistent checkpointer, HTTP front-end, hybrid retrieval, semantic cache, ITSM with webhooks. "What I cut: web UI, dense retrieval, 30-entry KB — all listed in SPEC §9." |

## Failure modes during the demo
- Model 429: wait 20 s, retry once; otherwise switch to the recording.
- GitHub token rejected: `npm run doctor` before the demo; fallback is the memory backend (say so out loud).
- Terminal unreadable on Zoom: font 18 pt, dark background off.
