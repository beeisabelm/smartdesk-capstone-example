# SmartDesk AI — example capstone (Pattern C: RAG + tools + human-in-the-loop)

An instructor-built example of what a complete capstone submission looks like for **Project #5, SmartDesk AI** in the *Applied Agentic AI* capstone. It is deliberately small (15 knowledge-base articles, one retrieval strategy, a CLI) and deliberately complete in the places reviewers look: a spec with requirement IDs mapped to the rubric, an architecture document with diagrams and trust boundaries, decision records with trade-offs, an evaluation set, and a demo script.

> Students: the marks are in what you add (see `docs/SPEC.md` §9). Copying this repo earns the floor, not the ceiling.

## What it does
1. Answers IT/HR/onboarding/payroll questions for the fictional **Nimbus Works** from a markdown knowledge base, with citations.
2. When it can't answer (two gates: retrieval confidence and a model self-check), it offers to file a ticket, collects email + summary, **asks for confirmation**, then creates a **GitHub Issue** and returns the number.
3. Reports ticket status by employee email.

## Architecture in one picture
![containers](docs/diagrams/containers.svg)

A LangGraph.js agent (`app/`) and one stdio MCP server per **profile** (`mcp-server/`), each owning a knowledge base, a ticket backend and the GitHub token. A `route` node in front of the graph decides which profile answers each question (see "Profiles and routing" below). Full details: `docs/ARCHITECTURE.md`.

## Before you run it (10 minutes, once)
1. **Node 20+** (`node -v`). No Python needed.
2. **A model key.** Students: the program-provided `OPENAI_API_KEY` (already set system-wide from earlier modules? then leave it out of `.env`; the app reads the environment first). It serves `gpt-4o-mini` / `gpt-4o` and the embedding models — no image models — so the default `OPENAI_CHAT_MODEL=gpt-4o-mini` is right. Alternatives: `ANTHROPIC_API_KEY` (Claude Sonnet) or the Azure OpenAI variables. Test a key without pasting it anywhere: `npm run doctor`.
3. **A repo to receive tickets.** Create an empty GitHub repo (e.g. `smartdesk-tickets`) with Issues enabled. Tickets must not go into this code repo.
4. **A fine-grained personal access token:** GitHub → Settings → Developer settings → Personal access tokens → Fine-grained → Repository access: *only* the tickets repo → Permissions → **Issues: Read and write**. Copy it into `GITHUB_TOKEN`. (A classic token with `repo` scope also works but is broader than needed.)

## Run it (5 commands)
```bash
git clone <this repo> && cd smartdesk-capstone-example
npm ci
cp .env.example .env            # fill OPENAI_API_KEY (or ANTHROPIC_API_KEY), TICKETS_REPO=<you>/smartdesk-tickets, GITHUB_TOKEN
npm run doctor                  # checks the model, the token's scopes on TICKETS_REPO, and the KB index
npm run chat                    # REPL; try "How many sick days do I get?" then "Is there parking at the Austin office?"
npm run web                     # the same agent behind a web chat → http://localhost:8080 (ticket board at /tickets/)
```
No GitHub repo or token yet: `TICKETS_BACKEND=file npm run chat` keeps tickets in `./data/tickets.json` (survives restarts; `status` works across runs). `TICKETS_BACKEND=memory` is the in-process variant the tests use. Both count as a mock for grading — the GitHub backend is the real integration. Your own documents: point `KB_DIR` at any folder of markdown files with the same front matter (see `kb/README.md`).

## Profiles and routing

A *profile* is a domain the assistant serves: a name, a scope, ticket categories, a knowledge-base folder and a ticket file (`profiles/<name>.json`). Three ship with the example:

| Profile | Assistant | Knowledge base | Tickets |
|---|---|---|---|
| `nimbus` | SmartDesk — the #5 brief's fictional IT/HR help desk | `kb/` (15 articles, deliberate gaps) | `data/tickets-nimbus.json` or GitHub Issues |
| `capstone` | Capstone Desk — support for the Interview Kickstart capstone course | `kb-capstone/` (16 articles from the syllabus, deck and PDF) | `data/tickets-capstone.json` |
| `copilot` | Agent Desk — guide to the public [copilot-cli-knowledge-agents](https://github.com/beeisabelm/copilot-cli-knowledge-agents) repo | `../copilot-cli-knowledge-agents/.github/agents/*.agent.md` (clone it next to this repo) | `data/tickets-copilot.json` |

`SMARTDESK_PROFILE` in `.env` selects them: `auto` (default) loads every profile and **routes each question**; a single name (`capstone`) pins one; a comma list (`nimbus,capstone`) routes among a subset.

**How routing works** (`route` node, `app/src/graph.ts`): the question is searched in every profile's knowledge base — no model call — and the winner is taken when it clears the confidence gate and the runner-up either misses the gate or scores under half as much. Anything closer is a tie the model breaks, given each profile's scope and the search scores as a hint. A conversation that is mid-ticket (waiting for an email or a yes/no) stays on its profile, and `/use <profile>` in the REPL pins one. **Every reply says which profile answered**: the REPL label (`Capstone Desk [capstone]>`), a footer on the message (`— Capstone Desk · profile: capstone`) and the audit line (`route: capstone (retrieval: capstone 0.92/15, copilot 0.70/12, nimbus 0.34/4)`).

```bash
# .env: SMARTDESK_PROFILE=auto  TICKETS_BACKEND=file   (plus your model key)
npm run doctor          # lists every loaded profile with its article count
npm run chat            # "Which Python version should I use?" → capstone · "How do I reset my VPN password?" → nimbus · "Draft a cold outreach email" → copilot
npm run tickets-web     # local ticket board — one section per loaded profile, each over its own data/tickets-<profile>.json (seeded)
```

Adding a profile is a JSON file plus a folder of markdown (front matter `title`, `category`, `tags`; Copilot-style `name`/`description` also works). Per-profile evaluation: `npm run eval:all` runs every profile and prints a summary table (works in PowerShell and bash); `npm run eval` runs the profile from `.env`, or `npm --prefix app run eval -- --profile capstone` for one. One finding worth knowing before you tune anything: on a broad corpus like the 13 Copilot agents, keyword confidence cannot tell "in the knowledge base" from "sounds like the knowledge base" — questions the repo does not answer still clear the retrieval gate — so the model self-check (gate 2) carries escalation there; the `copilot` eval labels those items as model-gate cases, and a profile can set its own `threshold` in its JSON to experiment.

## Web chat and deployment
`npm run web` starts `app/src/server.ts`: `GET /` serves the chat page (`app/public/index.html`, one file, no framework),
`POST /api/chat` runs one graph turn per session (`{sessionId, message}` → `{reply, sources, trace, interrupt?}`),
`GET /ping` is the health check, `POST /invocations` is the same turn in the shape Bedrock AgentCore expects, and
`/tickets/` serves the ticket board in the same process when `TICKETS_BACKEND=file`. The human-in-the-loop pause is
returned to the browser as `interrupt` (the review card with **Yes, file it / No, don't**) and resumed by the next
message in that session. `Show reasoning` in the header reveals the per-turn audit trace — the same lines the REPL prints.

No key handy? `npm run web:demo` runs the whole stack with a keyword stand-in for the model (`app/test/fakeLlm.ts`) —
good for rehearsing the UI. `npm run build && npm start` runs the compiled server (`app/dist/server.js`, `PORT`/`HOST`).

**Deploy to one EC2 instance** (the capstone demo): `deploy/ec2/README.md` — launch wizard settings, the user-data
script that installs Node 22 and the service, EC2 Instance Connect for the key, then the demo scenarios. Video shot list in
`docs/VIDEO_EC2.md`. Production paths (App Runner, AgentCore Runtime) are compared in the course's AWS deployment-patterns page.

## v2 — seven lessons from the first demo week
Each one is a question students asked after the first round of demos, answered by a small addition you can show from the
public URL of the EC2 box. Nothing in the graph changed.

| Question | Where | Show |
|---|---|---|
| "One agent failed mid-loop — how do I avoid redoing the others?" | `app/src/demo/pipeline.ts`, page **/pipeline**, `npm run demo:pipeline` | Run → designer fails. Run again on the same thread → strategist and copywriter are **replayed from the checkpoint**, only designer + critic execute. Then the `retryPolicy` variant. No model calls. |
| "Show me RAG with vectors" | `KB_RETRIEVER=bm25 \| vector \| hybrid` (`mcp-server/src/vectorIndex.ts`); `npm run eval` per mode | Three results files, one table: where dense ranking beats BM25 (paraphrases) and where it doesn't (exact terms). Hybrid = reciprocal-rank fusion, k=60, no tuning. Gate 1 stays on the BM25 signal (calibrated); calibrating a dense gate is the next exercise. |
| "Same brain, different UI — not Gradio" | `ui/streamlit_app.py` → **:8501** on the box; locally: terminal 1 `npm run web`, terminal 2 `pip install -r ui/requirements.txt` then `streamlit run ui/streamlit_app.py --server.port 8501` (defaults to the backend on 8080) | HTML page and Streamlit side by side, same session id → same conversation. The Python file never imports LangGraph: it only calls `POST /api/chat`. |
| "How do we watch logs and the prompt cache while it runs, to judge ingestion and generation?" | `app/src/ops.ts`, page **/ops**, `data/turns.jsonl`; or `LANGSMITH_TRACING=true` for hosted per-node traces | One row per turn: top hit + score + confidence (ingestion), gate 1/2 verdicts (generation), model calls, tokens, cached prompt tokens, latency. Escalation rate and p50/p95 at the top. The same `npm run eval` numbers, live. |
| "Can we deploy something like Creative Studio (#6)?" | **KB Studio** — `app/src/studio/kbStudio.ts`, page **/studio**, `npm run studio -- <profile> [ticketId]` | The #6 shape inside SmartDesk: gap finder (answered tickets the KB can't cover; code) → writer → critic with a *parsed* APPROVED/NEEDS_REVISION verdict and a revision loop → you approve (interrupt) → publish to `kb/` + reload. Ask the question before and after: ticket, then answer. 2–3 model calls per article. |
| "It kept asking for my email — how do I say no? And can it tell I'm annoyed?" | `withdraw` + `temperature` nodes in `app/src/graph.ts`; `app/src/sentiment.ts` = regex → exemplar embeddings → (Azure Language, proposed); ARCHITECTURE §3b (flow + three rules + the ladder) | *no* → draft dropped. *NO, stop asking!!* → one "Is everything alright?" → *not really* → high-priority handoff to a person; *fine* → closed. Never asks twice. |
| "What survives on AWS?" | `CHECKPOINT_DB` (SqliteSaver), `TICKETS_BACKEND=sqlite` (node:sqlite), `deploy/ec2/backup.sh` | `sudo systemctl restart smartdesk` → conversation and tickets are still there; a parked review card resumes after the restart. Terminate the instance → gone. ARCHITECTURE §2d has the where-data-lives table. |

Fallbacks when a learner drills in: `API_TOKEN` (bearer on `/api/*`, off by default); RDS = `PostgresSaver` in
`app/src/checkpointer.ts`, same one line; streaming = `graph.stream` per node, not wired to HTTP on purpose.

## Before you push (what stays local)

The repo is public; the box it runs on is not. Keep these out of git — the `.gitignore` already does, this is why:

| Keep out | Why | How |
|---|---|---|
| `.env`, any key, token or `.pem` | credentials | `.gitignore` has `.env` and `*.pem`; put a key in a file name or a commit message and GitHub's secret scanning will email you — rotate it anyway |
| `data/checkpoints.sqlite*`, `data/turns.jsonl` (also `app/data/`) | real conversations: every message users typed, with emails | gitignored (`**/data/turns.jsonl`); `backup.sh` tars them to `backups/`, also gitignored |
| `data/tickets-*.json` beyond the seed set, `data/tickets.sqlite` | tickets carry user emails and free text | the seed JSON files are fictional and ship; anything the deployed box writes stays on the box |
| `kb*/.index.json` | embedding cache, 1 MB of floats; rebuilt in seconds | gitignored |
| `eval/results-*.md` | regenerated by `npm run eval`; the numbers that matter are copied into `docs/EVALUATION.md` | gitignored |
| Instance ids, public IPs, account ids, role/key-pair names you actually used, your machine's paths | they identify your environment, not the project | the deploy docs use `<public-ip>` / `<your-region>`; mask screenshots before `docs/img/` (see `docs/VIDEO_EC2.md`) |
| What a shared training/lab account denies or allows (IAM specifics, panel names, quotas, key allowlists) | fingerprints someone else's environment and goes stale | write "some sandbox accounts block X" and how to check, not what yours does |

What *does* ship on purpose: the fictional knowledge bases and seed tickets, the eval question sets, the masked
screenshots, and the self-assessment — a reviewer should be able to run `npm ci && npm test && npm run eval` cold.


## Repository map
| Path | What |
|---|---|
| `docs/SPEC.md` | Problem, users, scope, requirements (IDs → rubric lines), risks |
| `docs/ARCHITECTURE.md` | C4 context/containers, agent state graph, three sequence diagrams, trust boundaries, failure handling |
| `docs/adr/` | 0001 stack · 0002 retrieval · 0003 escalation policy · 0004 ticketing backend · 0005 scaling trade-offs |
| `docs/EVALUATION.md` | 25-item labelled eval set, metrics, results table |
| `docs/DEMO_SCRIPT.md` | Six-minute demo with the failure shown on purpose |
| `kb/` | Knowledge base articles (markdown + front matter) and the list of deliberate gaps |
| `profiles/` | One JSON per profile: scope, ticket categories, knowledge-base folder, ticket file |
| `kb-capstone/` | Second knowledge base (the Capstone course); the `copilot` profile reads a sibling clone of copilot-cli-knowledge-agents |
| `data/tickets-<profile>.json` | Local ticket stores for `TICKETS_BACKEND=file` and the ticket board (`npm run tickets-web`); each seeded with sample tickets |
| `mcp-server/` | MCP server: `search_kb`, `get_article`, `list_categories`, `create_ticket`, `list_tickets`, `get_ticket` |
| `app/` | LangGraph.js agent: classify → answer / escalate (HITL) / status; LLM factory (Anthropic default, Azure OpenAI alternative); `src/server.ts` + `public/index.html` = the web chat |
| `deploy/ec2/` | EC2 deployment: `user-data.sh` (first-boot install), `smartdesk.service` + `smartdesk-ui.service` (systemd), `update.sh`, `backup.sh`, and the tutorial README |
| `ui/` | Streamlit front end (Python) on the same HTTP API — proof the UI is a thin client |
| `eval/` | Eval runner and one labelled question set per profile (`questions-<profile>.jsonl`) |
| `notebooks/` | Two Jupyter notebooks: retrieval modes compared (`01`), the ops log analysed (`02`); outputs committed |

## Configuration
| Variable | Required | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | one of the three | Program-provided key (students). Read from the system environment first. |
| `OPENAI_CHAT_MODEL` | no | default `gpt-4o-mini`; a program-provided key may allow only a few models — keep the name in config, never in code |
| `OPENAI_EMBEDDING_MODEL` | no | `text-embedding-3-small`; used only after you add dense/hybrid retrieval |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | one of the three | Claude Sonnet alternative (default model `claude-sonnet-5-5`) |
| `LLM_PROVIDER` | no | `openai` / `anthropic` / `azure`; auto-detected from the key present |
| `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_DEPLOYMENT`, `AZURE_OPENAI_API_VERSION` | if `azure` | Azure OpenAI alternative |
| `TICKETS_BACKEND` | no | `github` (default) or `memory` |
| `TICKETS_REPO` | if github | `owner/name` of the repo that holds tickets |
| `GITHUB_TOKEN` | if github | Fine-grained PAT, Issues: read & write on that repo |
| `KB_DIR` | no | default `./kb` |
| `CONFIDENCE_THRESHOLD` | no | default `0.45` (ADR-0003; tuned on the eval set) |
| `LANGSMITH_TRACING`, `LANGSMITH_API_KEY` | no | tracing (bonus) |

## Tests
```bash
npm test          # 30 offline tests: KB loader/scorer, vector index + RRF, confidence, ticket backends (memory/file/sqlite), routing, server routes, KB Studio loop
npm run eval      # retrieval + routing metrics on docs/EVALUATION.md (no model needed)
```

## Notebooks (Python)
```bash
pip install -r notebooks/requirements.txt && jupyter lab notebooks/
```
`01_retrieval_eval.ipynb` runs `npm run eval` for `bm25`, `vector` and `hybrid` on every profile, reads the result tables
back and charts them against the targets, with the per-question disagreements and the margin to the gate-1 threshold.
`02_ops_analysis.ipynb` reads the turn log (`SMARTDESK_URL=…` for a live box, or `app/data/turns.jsonl`) and shows cost
per outcome, where the time goes, why the prompt cache stays at zero, how the two gates ran, and one session end to end.
Both ship with outputs; see `notebooks/README.md`.

## Status of this example (be precise about this in your own README too)
- **Documents:** complete.
- **Code:** the whole flow is implemented — KB indexing and BM25 scoring, confidence, the MCP server with six tools, both ticket backends, and the LangGraph.js graph (classify → answer / escalate → confirm with `interrupt()` / status). The `// TODO(student)` markers are *tuning points* (prompts, priority collection, full-article fetch), not missing logic.
- **Verified:** `npm ci`, `npm run build`, typecheck, `npm test` (30 offline tests with a scripted model — graph, server, KB Studio loop, sqlite backends, vector index) and `npm run eval` pass in a clean environment; the live model path (`npm run doctor`, `npm run chat`, the web chat) runs on an OpenAI key; v1 was deployed and exercised on EC2 (`docs/img/`).
- **Not exercised end to end:** a real GitHub-Issues ticket (the file and sqlite backends are what the deployment uses). `docs/SELF_ASSESSMENT.md` scores the example against the marking scheme and lists what a full-marks submission adds.

## License
MIT. Fictional company, fictional policies; do not reuse the HR content as real policy.
