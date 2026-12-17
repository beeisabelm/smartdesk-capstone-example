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
script that installs Node 22 and the service, EC2 Instance Connect for the key, then the demo beats. Video shot list in
`docs/VIDEO_EC2.md`. Production paths (App Runner, AgentCore Runtime) are compared in the course's AWS deployment-patterns page.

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
| `deploy/ec2/` | EC2 deployment: `user-data.sh` (first-boot install), `smartdesk.service` (systemd), `update.sh`, and the tutorial README |
| `eval/` | Eval runner and one labelled question set per profile (`questions-<profile>.jsonl`) |

## Configuration
| Variable | Required | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | one of the three | Program-provided key (students). Read from the system environment first. |
| `OPENAI_CHAT_MODEL` | no | default `gpt-4o-mini`; the IK key's allowlist is gpt-4o-mini / gpt-4o (retiring Jan 14, 2027 — keep it in config) |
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
npm test          # unit tests, offline: KB loader/scorer, confidence, memory ticket backend, routing table
npm run eval      # retrieval + routing metrics on docs/EVALUATION.md (no model needed)
```

## Status of this example (be precise about this in your own README too)
- **Documents:** complete.
- **Code:** the whole flow is implemented — KB indexing and BM25 scoring, confidence, the MCP server with six tools, both ticket backends, and the LangGraph.js graph (classify → answer / escalate → confirm with `interrupt()` / status). The `// TODO(student)` markers are *tuning points* (prompts, priority collection, full-article fetch), not missing logic.
- **Verified:** `npm ci`, `npm run build`, typecheck, `npm test` (17 offline tests with a scripted model and the memory backend) and `npm run eval` pass in a clean environment.
- **Not verified by the author:** the live model path (`npm run chat`, `npm run doctor`) and a real GitHub ticket — run `npm run doctor` first. A strict grading of this example against the marking scheme is about 65–70/100; `docs/SPEC.md` §9 lists exactly what a full-marks submission adds.

## License
MIT. Fictional company, fictional policies; do not reuse the HR content as real policy.
