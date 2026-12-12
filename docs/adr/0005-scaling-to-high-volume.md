# ADR-0005: What changes if SmartDesk must handle 5,000 requests a day — trade-offs

**Status:** proposed (design note, not implemented) · **Date:** 2026-12-12

## Context
The MVP serves one employee at a time from a CLI, spawns its MCP server as a child process, keeps state in memory, scores 15 articles with BM25 and files tickets one at a time against GitHub. A 500-person company could generate ~500–5,000 agent turns a day with peaks after all-hands emails and on Mondays. This ADR records what would change, in which order, and what each step costs — so that MVP decisions don't block the path.

## Load model
- 5,000 turns/day ≈ 0.06 turns/s average; peaks ×20 → ~1.2 turns/s.
- Each turn: 1–2 model calls (classify + answer/self-check) ≈ 2–6 s; 0–1 ticket API calls.
- Concurrency at peak ≈ 1.2 turns/s × 5 s ≈ 6 in flight. Modest — the bottlenecks are rate limits and state, not CPU.

## Trade-off table

| Concern | MVP (now) | At 5,000/day | Trade-off |
|---|---|---|---|
| **Entry point** | CLI, one process per user | HTTP service (Express/Fastify) or chat platform (Slack/Teams) front-end; agent as a stateless worker | Multi-user needs an auth story (SSO email) the CLI skipped; +1 week |
| **Session state** | `MemorySaver` in-process | Persistent checkpointer (Postgres/Redis) keyed by thread id | Durable pauses (HITL can span hours); adds a database and PII retention policy |
| **MCP transport** | stdio child process per agent | One long-lived MCP server over streamable HTTP, shared by workers | Fewer processes; must add auth between agent and server (stdio had none because both were local) |
| **Retrieval** | BM25 over ~100 chunks in memory, rebuilt at start | Hybrid (BM25 + embeddings) in a vector store (pgvector/Qdrant); index rebuilt on KB commit | Better paraphrase recall; +embedding cost per chunk per rebuild; eval set must prove the gain (ADR-0002) |
| **Model calls** | 2 per turn, Sonnet | Route cheap intents (greeting, status) to a small model; cache the classify step; cap context to top-3 chunks | ~40–60% cost reduction; a routing bug now has two models to debug |
| **Rate limits** | SDK retries | Token-bucket per provider in the worker; queue with backpressure; fallback provider (Azure OpenAI) via the factory | Keeps p99 bounded; a second provider doubles prompt-compat testing |
| **Ticketing** | GitHub Issues, lookup by scanning `helpdesk` issues | Real ITSM (Jira/ServiceNow) with a local `email → ticket ids` index (SQLite/Postgres) updated on create and by webhook | Scan becomes O(1); must handle webhook delivery and duplicates |
| **Caching** | none | Semantic cache for exact/near-duplicate questions (password reset is asked 50×/day) | Big win on cost/latency; stale answers after a policy change unless cache keys include KB version |
| **Observability** | console log per turn | Structured logs + traces (LangSmith/OTel), dashboards for escalation rate, unanswered topics, p95 latency | The "unanswered topics" report is the product's growth loop: it tells HR what to document next |
| **Safety** | prompt rules, confirmation gate | Add PII scrubbing before logging, injection scan on employee input, per-user rate limit | Non-negotiable once logs are retained |
| **Deployment** | laptop | Container per worker on Cloud Run/ECS; MCP server as a separate service; secrets in a secret manager | Needs CI, health checks, and a rollback story |

## Order of operations if this were real
1. Persistent checkpointer + HTTP entry point (unblocks multi-user).
2. Observability (so every later change is measured).
3. Semantic cache + small-model routing (cost).
4. Hybrid retrieval (quality), proven on the eval set.
5. ITSM integration with webhook-maintained index (ops).

## What the MVP already did right for this path
- Tools behind MCP: moving the server to HTTP is a transport change.
- `TicketBackend` interface: ITSM is one new class.
- Confidence inputs are exported, not buried in a prompt: cache and routing decisions can use them.
- Eval set exists: every scaling change can be checked for quality regressions.

## What it did not do, on purpose
No auth, no persistence, no vector store, no web UI — each is a week of work and none is needed to prove the pattern.
