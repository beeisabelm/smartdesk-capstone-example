# SmartDesk AI — example capstone (Pattern C: RAG + tools + human-in-the-loop)

An instructor-built example of what a complete capstone submission looks like for **Project #5, SmartDesk AI** in the *Applied Agentic AI* capstone. It is deliberately small (15 knowledge-base articles, one retrieval strategy, a CLI) and deliberately complete in the places reviewers look: a spec with requirement IDs mapped to the rubric, an architecture document with diagrams and trust boundaries, decision records with trade-offs, an evaluation set, and a demo script.

> Students: the marks are in what you add (see `docs/SPEC.md` §9). Copying this repo earns the floor, not the ceiling.

## What it does
1. Answers IT/HR/onboarding/payroll questions for the fictional **Nimbus Works** from a markdown knowledge base, with citations.
2. When it can't answer (two gates: retrieval confidence and a model self-check), it offers to file a ticket, collects email + summary, **asks for confirmation**, then creates a **GitHub Issue** and returns the number.
3. Reports ticket status by employee email.

## Architecture in one picture
![containers](docs/diagrams/containers.svg)

Two processes: a LangGraph.js agent (`app/`) and a stdio MCP server (`mcp-server/`) that owns the knowledge base and the GitHub token. Full details: `docs/ARCHITECTURE.md`.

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
```
No GitHub repo or token yet: `TICKETS_BACKEND=file npm run chat` keeps tickets in `./data/tickets.json` (survives restarts; `status` works across runs). `TICKETS_BACKEND=memory` is the in-process variant the tests use. Both count as a mock for grading — the GitHub backend is the real integration. Your own documents: point `KB_DIR` at any folder of markdown files with the same front matter (see `kb/README.md`).

## Course-support mode (the same agent over the Capstone course materials)

The example ships with a second knowledge base, `kb-capstone/` — 16 articles written from the course syllabus, the Dec 13 deck, the Instructor Reference and the Capstone Notes PDF — and a `capstone` profile that renames the assistant, widens its scope and uses the ticket categories `course` and `project`. Questions it cannot answer (the submission deadline date, pairs, the pass mark…) become a "question for the instructor" ticket after confirmation.

```bash
# .env: SMARTDESK_PROFILE=capstone  TICKETS_BACKEND=file   (plus your model key)
npm run tickets-web     # local ticket board at http://localhost:3344 — seeded with one open question in data/tickets.json
npm run chat            # in a second terminal: "Which Python version should I use?"  "Can I work in a pair?"  "Any update on my question?"
```

The board and the agent share `data/tickets.json`: a ticket the agent files appears on the board; a reply you type on the board shows up when the learner asks for an update. Profiles live in `profiles/*.json`; add one to point the agent at any other folder of markdown articles.

## Repository map
| Path | What |
|---|---|
| `docs/SPEC.md` | Problem, users, scope, requirements (IDs → rubric lines), risks |
| `docs/ARCHITECTURE.md` | C4 context/containers, agent state graph, three sequence diagrams, trust boundaries, failure handling |
| `docs/adr/` | 0001 stack · 0002 retrieval · 0003 escalation policy · 0004 ticketing backend · 0005 scaling trade-offs |
| `docs/EVALUATION.md` | 25-item labelled eval set, metrics, results table |
| `docs/DEMO_SCRIPT.md` | Six-minute demo with the failure shown on purpose |
| `kb/` | Knowledge base articles (markdown + front matter) and the list of deliberate gaps |
| `kb-capstone/`, `profiles/` | Second knowledge base (the Capstone course) and the profile files that switch the assistant's domain |
| `data/tickets.json` | Local ticket store for `TICKETS_BACKEND=file` and the ticket board (`npm run tickets-web`); seeded with one question |
| `mcp-server/` | MCP server: `search_kb`, `get_article`, `list_categories`, `create_ticket`, `list_tickets`, `get_ticket` |
| `app/` | LangGraph.js agent: classify → answer / escalate (HITL) / status; LLM factory (Anthropic default, Azure OpenAI alternative) |
| `eval/` | Eval runner |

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
