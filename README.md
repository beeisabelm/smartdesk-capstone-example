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

## Run it (5 commands)
```bash
git clone <this repo> && cd smartdesk-capstone-example
npm ci
cp .env.example .env            # fill ANTHROPIC_API_KEY, TICKETS_REPO, GITHUB_TOKEN
npm run doctor                  # checks keys, token scopes, KB index
npm run chat                    # REPL; try "How many sick days do I get?" then "My monitor flickers"
```
Offline / no GitHub token: `TICKETS_BACKEND=memory npm run chat`.

## Repository map
| Path | What |
|---|---|
| `docs/SPEC.md` | Problem, users, scope, requirements (IDs → rubric lines), risks |
| `docs/ARCHITECTURE.md` | C4 context/containers, agent state graph, three sequence diagrams, trust boundaries, failure handling |
| `docs/adr/` | 0001 stack · 0002 retrieval · 0003 escalation policy · 0004 ticketing backend · 0005 scaling trade-offs |
| `docs/EVALUATION.md` | 25-item labelled eval set, metrics, results table |
| `docs/DEMO_SCRIPT.md` | Six-minute demo with the failure shown on purpose |
| `kb/` | Knowledge base articles (markdown + front matter) and the list of deliberate gaps |
| `mcp-server/` | MCP server: `search_kb`, `get_article`, `list_categories`, `create_ticket`, `list_tickets`, `get_ticket` |
| `app/` | LangGraph.js agent: classify → answer / escalate (HITL) / status; LLM factory (Anthropic default, Azure OpenAI alternative) |
| `eval/` | Eval runner |

## Configuration
| Variable | Required | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | yes (default provider) | Claude Sonnet via the Anthropic API |
| `ANTHROPIC_MODEL` | no | default `claude-sonnet-5-5` — check the models page before a demo |
| `LLM_PROVIDER` | no | `anthropic` (default) or `azure` |
| `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_DEPLOYMENT`, `AZURE_OPENAI_API_VERSION` | if `azure` | Azure OpenAI alternative |
| `TICKETS_BACKEND` | no | `github` (default) or `memory` |
| `TICKETS_REPO` | if github | `owner/name` of the repo that holds tickets |
| `GITHUB_TOKEN` | if github | Fine-grained PAT, Issues: read & write on that repo |
| `KB_DIR` | no | default `./kb` |
| `CONFIDENCE_THRESHOLD` | no | default `0.45` (ADR-0003) |
| `LANGSMITH_TRACING`, `LANGSMITH_API_KEY` | no | tracing (bonus) |

## Tests
```bash
npm test          # unit tests, offline: KB loader/scorer, confidence, memory ticket backend, routing table
npm run eval      # retrieval + routing metrics on docs/EVALUATION.md (no model needed)
```

## Status of this example
- Documents: complete.
- Code: skeleton that compiles, with the pure parts implemented and tested (KB indexing and scoring, confidence, ticket backends, MCP tool surface). The graph nodes that call the model are written but marked `// TODO(student)` where a student should make their own choices (prompts, structured output schema, retry policy). See `docs/SPEC.md` §9.

## License
MIT. Fictional company, fictional policies; do not reuse the HR content as real policy.
