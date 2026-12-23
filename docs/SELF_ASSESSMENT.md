# Self-assessment against the SmartDesk AI marking scheme (v3 brief, §6 + §11)

_A worked example of the self-assessment every learner should run **during** development, not after: score your own
repo against the course rubric, write down the evidence for each row, and keep the gap list as your backlog. The scores
below are a strict grader's view of what is in this repo and shown in its demo (nimbus profile, file ticket backend on
EC2). Scored after the week 1 class, updated for the week 2 class. If you would like the same kind of review of your own capstone, add
`beeisabelm` as a collaborator on your repo and I will push a short report._

| # | Sub-criterion (marks) | Evidence today | Score | What closes the gap |
|---|---|---|---|---|
| A1 | KB quality & breadth (5) | 15 articles / 43 chunks, IT + HR + onboarding + payroll, deliberate gaps (`kb/README.md`) | 3 | Brief minimum is **30 entries** (§10 FAQ): add 15+ articles (HR datasets in the brief §3 are fine) |
| A2 | Chunking strategy & justification (5) | `## `-heading chunks, intro chunk, front matter; ADR-0002 | 5 | — |
| A3 | Retrieval quality (5) | hit@1 1.00 / hit@3 1.00 on 16 answerable items (`docs/EVALUATION.md` §4) — tuned on the same set; the week 2 class adds vector + hybrid modes with per-mode eval files | 4 | 10–15 held-out questions written after tuning; fill the vector/hybrid rows |
| A4 | LLM grounding — no hallucination (5) | answer-only-from-context prompt, source line on every answer, model self-check gate; **no live measurement** | 3 | `npm run eval -- --live`, fill the Routing/p50 columns and a grounding column |
| A5 | Confidence / escalation logic (5) | two gates (τ on normalised BM25 + model "sufficient"), measured; ADR-0003 | 5 | — |
| B1 | External API integration (5) | GitHub Issues backend implemented + unit-tested; **demo and EC2 use the file backend = mock** (brief FAQ: partial marks) | 2.5 | Run the demo with `TICKETS_BACKEND=github` once; show the issue in GitHub in the video |
| B2 | Mandatory fields collected (5) | email, summary, description, category, priority (review card) | 5 | — |
| B3 | HITL confirmation (5) | LangGraph `interrupt()`; Yes/No card in the web UI; "No" leaves nothing filed | 5 | — |
| B4 | Post-creation feedback with id/link (5) | `Ticket LOCAL-14 has been created` + link to the board / issue URL | 5 | — |
| C1 | Status retrieval via API (5) | `list_tickets` / `get_ticket` MCP tools; same mock caveat as B1 | 3 | Same fix as B1 (+2) |
| C2 | Multiple-ticket handling (5) | lists all open tickets with ids; disambiguation = "say the ticket id" (SPEC §9 item 3) | 3 | Numbered choices or match by title ("the monitor one") |
| C3 | Graceful "no tickets" (5) | "I couldn't find any tickets for … Want me to file one?" | 5 | — |
| D1 | Intent detection & routing (5) | classify node + profile router; routing tests; trace visible in the UI | 5 | — |
| D2 | Multi-turn (5) | email remembered, pending-ticket state, status after creation without re-asking | 5 | — |
| D3 | Out-of-scope / ambiguous (5) | canned refusal listing categories; **no clarifying questions** for ambiguous asks | 3 | One clarifying-question path ("Do you mean the VPN or the Wi-Fi?") |
| E1 | Clean, modular code (5) | TS workspaces, MCP server / graph / server split, 22 offline tests | 5 | — |
| E2 | README (5) | setup, env table, KB how-to, run, web, deploy | 5 | — |
| E3 | Architecture diagram (5) | 7 Mermaid diagrams + SVGs, ARCHITECTURE.md | 5 | — |
| F1 | Graceful API failure (3) | `TicketError` surfaced, server and other sessions keep going, UI error + retry | 3 | — |
| F2 | Retry / LLM fallback (3) | `maxRetries: 6` on the model, 5xx retry on GitHub; **no second-provider fallback** | 2 | Optional: fall back to a second model when the first throws |
| F3 | No hard-coded secrets (2) | `.env` only, `.env.example`, key never in user data | 2 | — |
| F4 | Edge cases (2) | empty message 400, body limit, bad email re-ask | 1.5 | Fuzz a few more inputs in tests |
| | **Total** | | **≈ 85 / 100** | **≈ 94** with B1/C1 on a real tracker and the live eval filled in |
| + | Bonus (≤10, capped) | web UI ✔ (two of them), cloud deployment ✔ (EC2, persistent state), own evaluation pipeline ✔ (offline), hybrid search ✔ (week 2 class, gain to be measured), multi-agent KB Studio with critic loop ✔ | ~9 | measure the hybrid gain; IT/HR sub-agents; semantic cache |

Section 11 self-grid: RAG grounding **Good** · Escalation **Excellent** · Ticket creation **Excellent** (Good if graded on the mock) ·
Ticket status **Good** · Multi-turn **Excellent** · Knowledge base **Good** (15 < 30) · Code & docs **Excellent**.

## Deliverables (§7) — the reporting gap

| # | Deliverable | Status |
|---|---|---|
| 1 | Repo with code, KB, config | ✔ public, `beeisabelm/smartdesk-capstone-example` |
| 2 | README | ✔ |
| 3 | Architecture diagram | ✔ |
| 4 | **Demo video / screenshots, all three flows** | **✘ not recorded.** Screenshots exist for flows A and B (`docs/img/ec2-web-0*.png`); **flow C (status) has no screenshot** |
| 5 | KB files in the repo | ✔ |

What would close the remaining gap, in order of marks per hour:
1. **Record the 3–5 min video** (`docs/VIDEO_EC2.md` shots 10–15) — deliverable 4 is worth more than any single rubric row, and B1/C1 are graded off it. Run shots 11–13 once with `TICKETS_BACKEND=github` so the tracker is real on camera.
2. **Fill `docs/EVALUATION.md` §4 live columns and §5 cost/latency** from one `npm run eval -- --live` (≈25 model calls).
3. **One-pager** (the submission format: system design, E2E workflow diagram, highlights with screenshots, planned enhancements not completed) — most of it is already in ARCHITECTURE.md + this file; assemble, don't rewrite.
4. KB to 30 (+2 marks, an hour). The capstone KB already gained `project/deploy-on-aws-ec2.md` — pushing it and running `update.sh` on the instance is the redeploy scenario for the video: ask "How do I redeploy after I push a change?" before and after.
