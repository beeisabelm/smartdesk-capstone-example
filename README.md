# SmartDesk — an agentic help desk, from question to ticket to new knowledge

![Node 20+](https://img.shields.io/badge/node-20%2B-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![LangGraph.js](https://img.shields.io/badge/LangGraph.js-StateGraph-1C3C3C)
![MCP](https://img.shields.io/badge/MCP-stdio%20server-6E56CF)
![AWS](https://img.shields.io/badge/AWS-EC2%20%C2%B7%20Comprehend-FF9900?logo=amazonaws&logoColor=white)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

**Ask it a question and it answers with the source. If it can't, it drafts a ticket and files it only after you say yes. Then it turns the answered ticket into a new article.**

<p align="center">
  <img src="docs/media/smartdesk-answer-escalate.gif" width="520" alt="SmartDesk answers a policy question with its source, offers a ticket for a question it can't answer, files it only after the user says yes, and lists the user's tickets">
</p>

An instructor-built example of a complete capstone for **Project #5, SmartDesk AI** in the *Applied Agentic AI* capstone
(Pattern C: RAG + tools + human-in-the-loop). A LangGraph.js agent answers employees' questions from a markdown knowledge
base with citations, routes each question to the right desk, and when it can't answer, drafts a ticket and **waits for
your yes** before filing it. It runs on one EC2 instance, and the repo carries what reviewers look for: a spec mapped to
the rubric, architecture with trust boundaries, decision records, an evaluation set and a demo script.

> Students: the marks are in what you add (see `docs/SPEC.md` §9). Copying this repo earns the floor, not the ceiling.

**[Setup & configuration](docs/SETUP.md)** · [Architecture](docs/ARCHITECTURE.md) · [Demo script](docs/DEMO_SCRIPT.md) · [Deploy on EC2](deploy/ec2/README.md) · [Evaluation](docs/EVALUATION.md) · [Self-assessment](docs/SELF_ASSESSMENT.md)

No key? `npm ci && npm run web:demo` runs the whole stack locally with a scripted stand-in for the model.

## What it does
- **Answers with sources.** Markdown knowledge bases, BM25, vector or hybrid retrieval, and two gates before it answers: retrieval confidence, then the model's own check that the passage really answers the question.
- **Routes between desks.** Three ship: an IT/HR help desk for the fictional Nimbus Works, a course desk, and a guide to a set of Copilot agents. Every reply says which desk answered and why.
- **Escalates with a human in the loop.** When it can't answer, it drafts a ticket and pauses (`interrupt()`) until you approve it. It also reports the status of your tickets.
- **Lets you say no and notices frustration.** A plain "no" drops the draft. A frustrated one gets a single "Is everything alright?", and "not really" hands you to a person at high priority. Sentiment comes from a cost ladder: regex, then exemplar embeddings, then **Amazon Comprehend**.
- **Learns from its tickets.** KB Studio turns answered tickets into new articles with a writer → critic loop and your approval, then reloads the knowledge base so the next person gets an answer instead of a ticket.
- **Survives failure.** Checkpointed conversations resume after a restart. A demo pipeline shows finished agents replaying from the checkpoint instead of re-running.
- **Shows its work.** A per-turn trace under every answer, and a live `/ops` page with hits, gate verdicts, tokens and latency.
- **Separates the UI from the agent.** The HTML chat and a Streamlit app are two thin clients of the same HTTP API, and they share one conversation.

## See it
<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/media/smartdesk-temperature-check.gif" width="100%" alt="A frustrated no gets one check-in, then a high-priority handoff"><br><b>Say no, get heard.</b> A frustrated “no” gets one check-in, then a high-priority handoff to a person. <i>(Recorded with <code>npm run web:demo</code>, desk pinned.)</i></td>
    <td width="50%" valign="top"><img src="docs/media/smartdesk-kb-studio.gif" width="100%" alt="KB Studio drafts, critiques and publishes an article, then the same question is answered"><br><b>KB Studio.</b> Answered tickets become articles: writer → critic → your approval → published. The same question is then answered.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src="docs/media/smartdesk-durable-pipeline.gif" width="100%" alt="A failed agent is resumed without re-running finished agents"><br><b>Durable execution.</b> One agent fails mid-run; resuming the thread replays finished agents from the checkpoint, and a <code>retryPolicy</code> fixes it in place. No model calls.</td>
    <td width="50%" valign="top"><img src="docs/media/smartdesk-streamlit-same-session.gif" width="100%" alt="Streamlit joins the same session and already knows the user's tickets"><br><b>Same brain, different UI.</b> Streamlit joins the chat's session through the same API and already knows your tickets.</td>
  </tr>
</table>

Clips from the live EC2 deployment (address bar cropped) except where marked. A 2-minute cut of all of them: [`docs/media/smartdesk-highlights.mp4`](docs/media/smartdesk-highlights.mp4).

## Architecture in one picture
![containers](docs/diagrams/containers.svg)

A LangGraph.js agent (`app/`) and one stdio MCP server per **desk** (`mcp-server/`), each owning a knowledge base and a
ticket backend. The MCP server exposes seven tools: `search_kb`, `get_article`, `list_categories`, `create_ticket`, `list_tickets`, `get_ticket` and `reload_kb`.
A `route` node in front of the graph picks the desk, then `classify → answer (2 gates) | escalate → confirm (HITL) |
withdraw | temperature check | status`. A node-only HTTP server (`app/src/server.ts`) puts it on the web. Full details,
with diagrams for every flow: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Desks and routing
A *desk* (profile) is a domain the assistant serves: a name, a scope, ticket categories, a knowledge-base folder and a
ticket store (`profiles/<name>.json`).

| Desk | Assistant | Knowledge base |
|---|---|---|
| `nimbus` | SmartDesk — the #5 brief's fictional IT/HR help desk | `kb/` (15 articles, deliberate gaps) |
| `capstone` | Capstone Desk — support for the Interview Kickstart capstone course | `kb-capstone/` (16 articles from the syllabus, deck and PDF) |
| `copilot` | Agent Desk — guide to the public [copilot-cli-knowledge-agents](https://github.com/beeisabelm/copilot-cli-knowledge-agents) repo | its `.github/agents/*.agent.md` (a sibling clone) |

**How routing works** (`route` node, `app/src/graph.ts`): the question is searched in every desk's knowledge base — no
model call — and the winner is taken when it clears the confidence gate and the runner-up either misses the gate or
scores under half as much. Anything closer is a tie the model breaks, given each desk's scope and the scores as a hint.
A conversation that is mid-ticket stays on its desk, and a bare ticket id ("LOCAL-16") is a follow-up, not a new
question. **Every reply says which desk answered**: a footer on the message and an audit line such as
`route: capstone (retrieval: capstone 0.92/15, copilot 0.70/12, nimbus 0.34/4)`.

One finding worth knowing before you tune anything: on a broad corpus like the 13 Copilot agents, keyword confidence
cannot tell "in the knowledge base" from "sounds like the knowledge base", so the model self-check (gate 2) carries
escalation there. And words you add to steer ("onboarding question: …") dilute a per-term confidence — pin the desk instead.

## On the web
`GET /` is the chat page (one file, no framework). `POST /api/chat` runs one graph turn per session and returns
`{reply, sources, trace, interrupt?}`; the human-in-the-loop pause comes back as `interrupt` (the review card with
**Yes, file it / No, don't**) and the next message resumes it. `/tickets/` is the ticket board, `/pipeline` the
durable-execution demo, `/ops` the live turn log, `/studio` KB Studio. `GET /ping` is the health check and
`POST /invocations` the same turn in the shape Bedrock AgentCore expects. `Show reasoning` reveals the per-turn trace.

**Deploy to one EC2 instance**: [`deploy/ec2/README.md`](deploy/ec2/README.md). It covers the launch-wizard settings, a user-data
script that installs Node and both services, the key by SSH, the optional instance role for Comprehend, `update.sh` to
redeploy after a push, and the demo scenarios.

## Week 2 class — seven lessons from the week 1 demos
Each one is a question students asked after the first round of demos. Each answer is a small addition you can show
from the public URL of the EC2 box.

| Question | Where | Show |
|---|---|---|
| "One agent failed mid-loop — how do I avoid redoing the others?" | `app/src/demo/pipeline.ts`, page **/pipeline**, `npm run demo:pipeline` | Run → designer fails. Run again on the same thread → strategist and copywriter are **replayed from the checkpoint**, only designer + critic execute. Then the `retryPolicy` variant. No model calls. |
| "Show me RAG with vectors" | `KB_RETRIEVER=bm25 \| vector \| hybrid` (`mcp-server/src/vectorIndex.ts`); `npm run eval` per mode | Three results files, one table: where dense ranking beats BM25 (paraphrases) and where it doesn't (exact terms). Hybrid = reciprocal-rank fusion, k=60, no tuning. Gate 1 stays on the BM25 signal (calibrated); calibrating a dense gate is the next exercise. |
| "Same brain, different UI — not Gradio" | `ui/streamlit_app.py` → **:8501** | HTML page and Streamlit side by side, same session id → same conversation. The Python file never imports LangGraph: it only calls `POST /api/chat`. |
| "How do we watch logs and the prompt cache while it runs, to judge ingestion and generation?" | `app/src/ops.ts`, page **/ops**, `data/turns.jsonl`; or `LANGSMITH_TRACING=true` | One row per turn: top hit + score + confidence (ingestion), gate 1/2 verdicts (generation), model calls, tokens, cached prompt tokens, sentiment, latency. Escalation rate and p50/p95 at the top. |
| "Can we deploy something like Creative Studio (#6)?" | **KB Studio** — `app/src/studio/kbStudio.ts`, page **/studio**, `npm run studio -- <desk> [ticketId]` | Gap finder (answered tickets the KB can't cover; code) → writer → critic with a *parsed* APPROVED/NEEDS_REVISION verdict and a revision loop → you approve (interrupt) → publish to `kb/` + reload. Ask the question before and after: ticket, then answer. 2–3 model calls per article. |
| "It kept asking for my email — how do I say no? And can it tell I'm annoyed?" | `withdraw` + `temperature` nodes in `app/src/graph.ts`; `app/src/sentiment.ts`; ARCHITECTURE §3b | *no* → draft dropped. *NO, stop asking!!* → one "Is everything alright?" → *not really* → high-priority handoff to a person; *fine* → closed. Never asks twice. Sentiment ladder: regex → exemplar embeddings → Amazon Comprehend through the instance role (no keys), each layer only when the cheaper one is unsure. |
| "What survives on AWS?" | `CHECKPOINT_DB` (SqliteSaver), `TICKETS_BACKEND=sqlite`, `deploy/ec2/backup.sh` | `sudo systemctl restart smartdesk` → conversation and tickets are still there; a parked review card resumes after the restart. Terminate the instance → gone. ARCHITECTURE §2d has the where-data-lives table. |

Production options, built in but off by default: `API_TOKEN` puts a bearer token on `/api/*`; a managed database is
one line in `app/src/checkpointer.ts` (`PostgresSaver` instead of `SqliteSaver`); token streaming is `graph.stream` per
node, deliberately not wired to HTTP.

<details>
<summary><b>Before you push — what stays local</b> (the repo is public; the box it runs on is not)</summary>

| Keep out | Why | How |
|---|---|---|
| `.env`, any key, token or `.pem` | credentials | `.gitignore` has `.env` and `*.pem`; put a key in a file name or a commit message and GitHub's secret scanning will email you — rotate it anyway |
| `data/checkpoints.sqlite*`, `data/turns.jsonl` (also `app/data/`) | real conversations: every message users typed, with emails | gitignored (`**/data/turns.jsonl`); `backup.sh` tars them to `backups/`, also gitignored |
| `data/tickets-*.json` beyond the seed set, `data/tickets.sqlite` | tickets carry user emails and free text | the seed JSON files are fictional and ship; anything the deployed box writes stays on the box |
| `kb*/.index.json` | embedding cache, 1 MB of floats; rebuilt in seconds | gitignored |
| `eval/results-*.md` | regenerated by `npm run eval`; the numbers that matter are copied into `docs/EVALUATION.md` | gitignored |
| Instance ids, public IPs, account ids, role/key-pair names you actually used, your machine's paths | they identify your environment, not the project | the deploy docs use `<public-ip>` / `<your-region>`; mask screenshots and recordings before `docs/img/` or `docs/media/` |
| What a shared training/lab account denies or allows (IAM specifics, panel names, quotas, key allowlists) | fingerprints someone else's environment and goes stale | write "some sandbox accounts block X" and how to check, not what yours does |

What *does* ship on purpose: the fictional knowledge bases and seed tickets, the eval question sets, the masked
screenshots and clips, and the self-assessment. A reviewer should be able to run `npm ci && npm test && npm run eval` cold.
</details>

<details>
<summary><b>Repository map</b></summary>

| Path | What |
|---|---|
| `docs/SETUP.md` | Install, run, configuration, tests, notebooks |
| `docs/SPEC.md` | Problem, users, scope, requirements (IDs → rubric lines), risks |
| `docs/ARCHITECTURE.md` | C4 context/containers, agent state graph, sequence diagrams, trust boundaries, failure handling, the sentiment ladder |
| `docs/adr/` | 0001 stack · 0002 retrieval · 0003 escalation policy · 0004 ticketing backend · 0005 scaling trade-offs |
| `docs/EVALUATION.md` | Labelled eval sets per desk, metrics, results table |
| `docs/DEMO_SCRIPT.md` | The demo with the failure shown on purpose, and the week 2 class scenarios |
| `docs/media/` | The clips on this page |
| `kb/`, `kb-capstone/` | Knowledge bases (markdown + front matter) and the list of deliberate gaps |
| `profiles/` | One JSON per desk: scope, ticket categories, knowledge-base folder, ticket store |
| `data/tickets-<desk>.json` | Seeded ticket stores for `TICKETS_BACKEND=file` |
| `mcp-server/` | MCP server: knowledge base, vector index, ticket backends (GitHub / file / sqlite / memory), ticket board |
| `app/` | LangGraph.js agent, web server and pages, KB Studio, sentiment ladder, ops log, durable-pipeline demo |
| `ui/` | Streamlit front end (Python) on the same HTTP API |
| `deploy/ec2/` | `user-data.sh`, two systemd units, `update.sh`, `backup.sh` and the deployment tutorial |
| `eval/` | Eval runner and one labelled question set per desk |
| `notebooks/` | Retrieval modes compared (`01`), the ops log analysed (`02`); outputs committed |
</details>

## Status of this example (be precise about this in your own README too)
- **Documents:** complete.
- **Code:** the whole flow is implemented. The `// TODO(student)` markers are *tuning points* (prompts, priority collection, full-article fetch), not missing logic.
- **Verified:** `npm ci`, build, typecheck, `npm test` (37 offline tests with a scripted model) and `npm run eval` pass in a clean environment. The live path ran on an OpenAI key, deployed on EC2: demo scenarios 1–7, including KB Studio with the real writer and critic. Amazon Comprehend was called from the box through an instance role (CLI check). Scenario 8 (withdraw and temperature check) is covered by tests and by a `web:demo` run, not yet on the live box.
- **Not exercised end to end:** a real GitHub-Issues ticket (the deployment uses the file and sqlite backends). `docs/SELF_ASSESSMENT.md` scores the example against the marking scheme and lists what a full-marks submission adds.

## License
MIT. Fictional company, fictional policies; do not reuse the HR content as real policy.
