# Setup, configuration and tests

Everything you need to run SmartDesk yourself. The [README](../README.md) is the tour; this page is the manual.

## Try it in two minutes (no keys)
```bash
git clone https://github.com/beeisabelm/smartdesk-capstone-example.git && cd smartdesk-capstone-example
npm ci
npm run web:demo        # → http://localhost:8080 — the whole stack with a keyword stand-in for the model
```
`web:demo` uses `app/test/fakeLlm.ts` instead of a model: good for rehearsing the UI, the ticket flow, `/pipeline`, `/ops` and `/studio` without spending a token.

## Before you run it for real (10 minutes, once)
1. **Node 20+** (`node -v`). Python only if you want the Streamlit UI or the notebooks.
2. **A model key.** Students: the program-provided `OPENAI_API_KEY` (already set system-wide from earlier modules? then leave it out of `.env`; the app reads the environment first). The default `OPENAI_CHAT_MODEL=gpt-4o-mini` is right for a key that allows only a few models; `text-embedding-3-small` drives vector and hybrid retrieval. Alternatives: `ANTHROPIC_API_KEY` or the Azure OpenAI variables. Test a key without pasting it anywhere: `npm run doctor`.
3. **Where tickets go.** Simplest: `TICKETS_BACKEND=file` (one JSON file per desk under `data/`, served as a board at `/tickets/`) or `sqlite`. For real GitHub Issues: create an empty repo (e.g. `smartdesk-tickets`) with Issues on — tickets never go into this code repo — and a **fine-grained** token with *only* that repo and **Issues: Read and write** in `GITHUB_TOKEN`.

## Run it
```bash
cp .env.example .env            # your model key; TICKETS_BACKEND=file to start
npm run doctor                  # checks the model, the embedding model, the ticket backend and each knowledge base
npm run chat                    # terminal REPL; try "How many sick days do I get?" then "Is there parking at the Austin office?"
npm run web                     # the web chat → http://localhost:8080 (also /tickets/, /pipeline, /ops, /studio)
```
Second terminal, for the Python front end on the same API:
```bash
pip install -r ui/requirements.txt
streamlit run ui/streamlit_app.py --server.port 8501      # talks to the backend on :8080
```

Other entry points: `npm run tickets-web` (the ticket board alone), `npm run demo:pipeline` (the durable-pipeline demo in the terminal), `npm run studio -- nimbus [ticketId]` (KB Studio in the terminal), `npm run build && npm start` (the compiled server, `PORT`/`HOST`).

## Desks (profiles)
`SMARTDESK_PROFILE` selects them: `auto` (default) loads every profile in `profiles/` and routes each question; one name pins it; a comma list (`nimbus,capstone`) routes among a subset. The `copilot` desk reads a sibling clone of [copilot-cli-knowledge-agents](https://github.com/beeisabelm/copilot-cli-knowledge-agents) — clone it next to this repo or leave `copilot` out of the list. Adding a desk is a JSON file plus a folder of markdown (front matter `title`, `category`, `tags`; Copilot-style `name`/`description` also works).

## Deploy to AWS
One EC2 instance, two systemd services, one user-data script: [`deploy/ec2/README.md`](../deploy/ec2/README.md). Shot list for a walkthrough video: [`docs/VIDEO_EC2.md`](VIDEO_EC2.md).

## Configuration
| Variable | Default | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | — | Model key (one of the three providers). Read from the system environment first. |
| `OPENAI_CHAT_MODEL` | `gpt-4o-mini` | Keep the model name in config, never in code. |
| `EMBEDDING_MODEL` / `OPENAI_EMBEDDING_MODEL` | `text-embedding-3-small` | Vector and hybrid retrieval; the sentiment exemplar layer. |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | — | Anthropic alternative. |
| `AZURE_OPENAI_API_KEY`, `_ENDPOINT`, `_DEPLOYMENT`, `_API_VERSION` | — | Azure OpenAI alternative. |
| `LLM_PROVIDER` | auto | `openai` / `anthropic` / `azure`; detected from the key present. |
| `SMARTDESK_PROFILE` | `auto` | Which desks to load and route between. |
| `KB_DIR` | `./kb` | Knowledge base for a single-desk run. |
| `KB_RETRIEVER` | `bm25` | `bm25` / `vector` / `hybrid` (reciprocal-rank fusion). Falls back to `bm25` if embeddings are unavailable. |
| `CONFIDENCE_THRESHOLD` | `0.45` | Gate 1 (ADR-0003; tuned on the eval set). `ROUTE_THRESHOLD`, `SEARCH_LIMIT` tune routing and retrieval. |
| `TICKETS_BACKEND` | `github` | `github` / `file` / `sqlite` / `memory`. |
| `TICKETS_REPO`, `GITHUB_TOKEN` | — | For `github`: `owner/name` and a fine-grained token (Issues read & write on that repo only). |
| `TICKETS_FILE`, `TICKETS_DB` | per desk | Paths for `file` and `sqlite`. |
| `CHECKPOINT_DB` | in memory | e.g. `./data/checkpoints.sqlite` — conversations survive a restart. |
| `TURN_LOG` | `data/turns.jsonl` | The `/ops` turn log. |
| `SENTIMENT_LAYERS` | `regex,exemplars` with a key | Add `comprehend` for Amazon Comprehend (needs an instance role, see the deploy README §4b). `SENTIMENT_TAU`, `SENTIMENT_NEGATIVE_TAU`, `AWS_REGION` tune it. |
| `API_TOKEN` | off | Bearer token on `/api/*` and `/invocations`. |
| `PORT`, `HOST`, `SESSION_TTL_MS` | `8080`, `0.0.0.0`, 1 h | Web server. |
| `LANGSMITH_TRACING`, `LANGSMITH_API_KEY` | off | Hosted per-node traces. |

## Tests and evaluation
```bash
npm test          # 37 offline tests with a scripted model: KB loader/scorer, vector index + RRF, confidence,
                  # ticket backends (memory/file/sqlite), routing, server routes, KB Studio, withdraw + temperature check, sentiment ladder
npm run eval      # retrieval + routing metrics for the desk in .env (no model needed); KB_RETRIEVER=vector|hybrid for the other modes
npm run eval:all  # every desk, one summary table (PowerShell and bash)
```

## Notebooks (Python)
```bash
pip install -r notebooks/requirements.txt && jupyter lab notebooks/
```
`01_retrieval_eval.ipynb` runs `npm run eval` for `bm25`, `vector` and `hybrid` on every desk, reads the result tables
back and charts them against the targets, with the per-question disagreements and the margin to the gate-1 threshold.
`02_ops_analysis.ipynb` reads the turn log (`SMARTDESK_URL=…` for a live box, or `app/data/turns.jsonl`) and shows cost
per outcome, where the time goes, why the prompt cache stays at zero, how the two gates ran, and one session end to end.
Both ship with outputs; see `notebooks/README.md`.
