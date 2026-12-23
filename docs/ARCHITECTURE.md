# SmartDesk AI — Architecture

Pattern **C: RAG + read/write tools + human-in-the-loop**. One agent, grounded in a knowledge base, that knows when it doesn't know, escalates to a real ticketing system only after a human confirms, and reads ticket status back. Everything external is reached through one MCP server so the agent never holds a credential or a file path.

Diagrams are Mermaid; rendered copies are in `docs/diagrams/`.

## 1. System context (C4 level 1)

```mermaid
C4Context
  title SmartDesk AI — system context
  Person(emp, "Employee", "Asks IT/HR questions, files and tracks tickets")
  Person(agent, "Help-desk agent", "Works tickets in GitHub Issues")
  System(sd, "SmartDesk AI", "Conversational help-desk agent (CLI)")
  System_Ext(llm, "Model API", "OpenAI gpt-4o-mini (program key) or Claude Sonnet: routing, answers, self-check, summaries")
  System_Ext(gh, "GitHub Issues", "Ticketing platform (one repo)")
  Rel(emp, sd, "chats with")
  Rel(sd, llm, "prompts with retrieved chunks", "HTTPS")
  Rel(sd, gh, "creates / lists issues", "REST, PAT")
  Rel(agent, gh, "resolves tickets, comments")
```

## 2. Containers (C4 level 2)

```mermaid
flowchart LR
  subgraph user[Employee's machine]
    CLI["CLI / REPL<br/>app/src/cli.ts"]
  end
  subgraph app["app — LangGraph.js agent process"]
    G["StateGraph<br/>classify → answer | escalate | status"]
    LLMF["LLM factory<br/>OpenAI (program key) · Anthropic · Azure"]
    CK["Checkpointer (MemorySaver)<br/>per-thread state: email, pending ticket"]
    MC["MCP client (stdio)"]
  end
  subgraph mcp["helpdesk-mcp-server — child process, stdio"]
    T1["search_kb · get_article · list_categories"]
    T2["create_ticket · list_tickets · get_ticket"]
    KB[("kb/*.md<br/>chunked + indexed at start")]
    TB["Ticket backend<br/>github | memory"]
  end
  LLM[("Model API")]
  GH[("GitHub Issues REST")]
  CLI --> G
  G --> LLMF --> LLM
  G --> CK
  G --> MC --> T1 --> KB
  MC --> T2 --> TB --> GH
  classDef ext fill:#f3f6fa,stroke:#5b6470
  class LLM,GH ext
```

Why two processes: the MCP server is the only component that holds the GitHub token and the KB path. The agent process holds only the model key. Swapping GitHub for Jira means changing one backend file in the server, not the agent (ADR-0004).

## 2b. Profiles and the route node (week 1 class)

A profile (`profiles/<name>.json`) is a domain: scope text, ticket categories, a knowledge-base folder and a ticket file. The app spawns one MCP server per loaded profile (`SMARTDESK_PROFILE=auto` loads all), so each knowledge base and ticket store stays isolated. The graph gained a `route` node ahead of `classify`: it runs `search_kb` on every profile (no model call) and takes the winner only when it clears the gate and is clearly ahead (runner-up below the gate, or under half the raw score); otherwise a small structured model call picks by scope, with the scores as a hint. Mid-flow turns (pending ticket, awaiting email, yes/no) stay on their profile; the caller can pin one. The chosen profile is state (`profile`), appears in the trace (`route: … (retrieval: …)` / `(model …)`) and is printed on every reply, so a reviewer can see which knowledge base an answer came from.

## 2c. The web front and the EC2 deployment (week 1 class)

`app/src/server.ts` is a second entry point beside the REPL: the same `buildGraph`, the same one-MCP-client-per-profile
set, keyed by an HTTP session id instead of a terminal. The browser (`app/public/index.html`) posts
`{sessionId, message}`; the server answers `{reply, sources, trace, interrupt?}`. A LangGraph interrupt is not hidden
behind the API: it is returned as `interrupt` (kind, question, the drafted ticket, the email) so the page can render a
review card, and the next message in that session resumes the graph with `Command({ resume })`. Turns are serialised
per session so two clicks cannot race the checkpoint. The trace the REPL printed as `[audit]` travels in the response
and is shown under **Show reasoning**.

Deployment for the demo is the smallest AWS unit: one EC2 instance, a systemd service on port 80, the file ticket
backend served at `/tickets/` from the same process (`deploy/ec2/`). The model key lives in `/opt/smartdesk/.env`
(mode 600), put there by hand over EC2 Instance Connect — never in user data, which is readable from the instance
metadata. The checkpointer is still in memory, so sessions die with the process; that, Secrets Manager and a
persistent ticket backend are the first three moves toward App Runner or AgentCore Runtime (ADR-0005; the
`/invocations` + `/ping` routes already follow the AgentCore contract).

## 2d. Week 2 class: durable execution, retrieval modes, observability, where data lives

**Durable execution** (`app/src/demo/pipeline.ts`). With a checkpointer, LangGraph saves the state after every step and,
when a node fails, the results of the nodes that finished in the same parallel step ("pending writes"). Resuming is
`graph.invoke(null, { configurable: { thread_id } })`: only the failed node and what follows it run. A `retryPolicy`
on a node handles transient errors inside one call. Both are configuration; the demo graph is four fake specialists
in the Creative-Studio shape so the point is visible without a model.

**Retrieval modes** (`mcp-server/src/vectorIndex.ts`). `KB_RETRIEVER=bm25|vector|hybrid`. Dense = cosine over
`text-embedding-3-small` vectors of the same chunks, cached in `<kb>/.index.json` by text hash; hybrid = reciprocal-rank
fusion (k=60) of the two rank lists. Gate 1 keeps using the BM25 signals in every mode — they were calibrated on the
eval set; the mode changes the ranking the model sees. If embeddings are unavailable the server logs it and runs BM25.

**Observability** (`app/src/ops.ts`). A `UsageCollector` callback rides along each `graph.invoke` and sums model calls,
input/output tokens, cached prompt tokens (OpenAI reports prefix-cache hits ≥ 1,024 tokens) and model latency; the
turn's trace lines (route, classify, search_kb top hit + score, retriever mode, confidence, gate 1, gate 2) become
columns. One JSON line per turn in `data/turns.jsonl`; `/ops` aggregates (escalation rate, p50/p95, cache hit ratio)
and tails. Ingestion quality = top hit and confidence per question; generation quality = gate-2 verdicts, errors,
tokens. `LANGSMITH_TRACING=true` gives the hosted, per-node version of the same.

**KB Studio** (`app/src/studio/kbStudio.ts`). Pattern B next to the Pattern A help desk: `load → writer → critic ⟲ →
approve → publish`. The gap finder is code (tickets with a team reply whose summary scores below τ in the KB); the
writer and the critic are structured-output model calls; the loop condition reads the critic's parsed `status`, never
its prose (the #6 rubric's quality-gate row); `approve` is the same `interrupt()` as filing a ticket; `publish` writes
`kb/<category>/<slug>.md` with front matter and calls the MCP server's new `reload_kb` tool, so the answer path sees
the article immediately. The MCP server gained `list_tickets` without an email (all tickets; emails stay server-side)
and `reload_kb`. Checkpointed like everything else, so a writer that fails on a rate limit resumes at the writer.

**Where data lives.**

| Layer | Survives restart | Survives terminate | Production move (same code, new config) |
|---|---|---|---|
| Process memory — `MemorySaver` (week 1 class default; still the REPL/test default) | no | no | — |
| Instance disk — `data/checkpoints.sqlite`, `data/tickets-*.json` or `data/tickets.sqlite`, `data/turns.jsonl`, `kb/.index.json` | yes | no | `backup.sh` → S3 with an instance role, or `data/` on its own EBS volume |
| Off-box — `PostgresSaver` on RDS, a DynamoDB saver, GitHub Issues for tickets | yes | yes | one line in `app/src/checkpointer.ts` / `TICKETS_BACKEND=github` |

The server also derives "is this thread parked on an interrupt?" from the checkpointer when it meets a session id it
has not seen, so a review card left open before a restart resumes correctly after it.

## 3. The agent graph

```mermaid
stateDiagram-v2
  [*] --> classify
  classify --> answer: intent = question
  classify --> status: intent = ticket_status
  classify --> smalltalk: intent = greeting / out_of_scope
  classify --> withdraw: "no" / "never mind" while an email is awaited → draft dropped, nothing filed (or one temperature check, §3b)
  classify --> temperature: the reply to "is everything alright?" → neutral: close · frustrated: hand off to a person
  answer --> respond: confidence ≥ τ and self-check OK
  answer --> escalate: low confidence or self-check says insufficient
  escalate --> respond: email missing → ask for it (draft checkpointed)
  escalate --> confirm: draft + email present
  confirm --> respond: interrupt() → human says no
  confirm --> create_ticket: interrupt() → human says yes
  create_ticket --> respond
  status --> collect_email: email unknown
  collect_email --> status
  status --> respond
  smalltalk --> respond
  respond --> [*]
```

State (`AgentState`): `messages`, `intent`, `email?`, `pendingTicket?` (summary, description, category, priority), `retrieved[]` (chunk ids + scores), `confidence`, `sufficient`, `trace[]`. The checkpointer persists state per `thread_id`, so `email` survives across turns (CNV-2) and `pendingTicket` survives the human-in-the-loop pause. `escalate` (drafts) and `confirm` (interrupts) are separate nodes on purpose: the checkpoint taken before `interrupt()` already contains the draft, so resuming never re-calls the model.

### 3b. Withdrawing, and the temperature check (week 2 class)

A help desk must let people *stop*. A "no" while the desk is waiting for an email drops the draft — the old graph
re-asked for the email forever. And when the "no" carries evidence that the person is unhappy, a smart desk does one
thing a sentiment classifier cannot: it **asks**, once.

```mermaid
flowchart TD
  Q[question the KB cannot answer] --> E["escalate: offer a ticket,<br/>ask for email (draft parked)"]
  E --> N{user says no}
  N -->|plain no| W["withdraw: 'No problem — I won't file it.'<br/>draft dropped"]
  N -->|"frustration cue (shouting, 'useless',<br/>'keep asking') OR 2nd unanswered question"| P{"probed already<br/>this conversation?"}
  P -->|yes| W
  P -->|no| T["probe, once: 'No problem, I'll drop it.<br/>Is everything alright — did I miss<br/>what you were after?'"]
  T --> R{reply}
  R -->|"'fine', 'all good', anything calm"| C["close: 'Glad to hear it.'<br/>draft dropped, nothing stored"]
  R -->|"'not really', 'this is useless'"| H["handoff: parked draft → priority HIGH,<br/>note 'asked for a person'"]
  H -->|email known| K["confirm card → human says yes → ticket"]
  H -->|email unknown| M["one question for the email,<br/>then the confirm card"]
  R -->|a new question| A[answer it; draft dropped]
```

Three rules keep this from becoming a creepy or needy bot — write them into your own design doc before coding:

| Rule | In the code |
|---|---|
| **Probe only on evidence, at most once per conversation.** Most "no"s are just "no". | `FRUSTRATION_RE` on the decline, or ≥2 `gate1/gate2` escalations in `trace`; `probed` flag in state — a second cue later just drops |
| **The probe is an exit ramp, not a retention tactic.** It routes to a person or closes; it never loops back to "shall I file a ticket?" | `temperature` node has two exits: `END` or `confirm`; the escalate node is not reachable from it |
| **Use the answer for this conversation only.** Priority, tone, handoff — not a per-person mood record. | `mood` lives in the thread state; `/ops` sees only the trace line, aggregated |

#### The sentiment ladder (`app/src/sentiment.ts`) — same shape as the retrieval gates

`analyze(text)` is one interface with three implementations, consulted cheapest-first and **only on two turns per
conversation**: the decline, and the reply to the temperature check. Never on every message.

| Layer | What | Cost | Status |
|---|---|---|---|
| 1 `regex` | `FRUSTRATION_RE`: shouting, `!!`, "useless", "keep asking", "same thing" | free, exact, no false positives on a plain "no" | built |
| 2 `exemplars` | nearest neighbour among ~30 labelled phrases (`EXEMPLARS`), embedded once with the retriever's embedder (`text-embedding-3-small`), cosine ≥ `SENTIMENT_TAU` (0.8) | one embedding call per analysed turn; bank cached in `data/sentiment-exemplars.json` | built; `SENTIMENT_LAYERS=regex,exemplars` |
| 3 `comprehend` | **Amazon Comprehend `DetectSentiment`** through the instance's IAM role (`ComprehendReadOnly`; no keys in `.env`): `Sentiment` POSITIVE/NEGATIVE/NEUTRAL/MIXED + `SentimentScore`; frustrated when the label is NEGATIVE or `Negative ≥ SENTIMENT_NEGATIVE_TAU` (0.6). `DetectTargetedSentiment` (sentiment per entity — "the bot", "the ticket") is the natural next step for the handoff note | a paid call (fractions of a cent); ~150 ms | built; `SENTIMENT_LAYERS=regex,exemplars,comprehend` |
| 3′ other vendor | Azure AI Language — sentiment + opinion mining: `POST {endpoint}/language/:analyze-text?api-version=2023-04-15-preview`, header `Ocp-Apim-Subscription-Key`, body `{kind:"SentimentAnalysis", parameters:{opinionMining:"True"}, analysisInput:{documents:[{id,language,text}]}}` → `documents[0].sentiment`, `confidenceScores`, `sentences[].targets[]` | free F0 tier to try | same interface, ~25 lines: an `azureAnalyzer()` returning `{ mood: negative ≥ 0.7 ? "frustrated" : "neutral", score, layer: "azure", nearest: <top negative target> }` — a good "own extension" if you have an Azure account |

The first layer that says *frustrated* wins; a layer that throws is skipped (the regex always answers). Every result is
one trace line — `sentiment: frustrated 0.86 (exemplars ≈ "you keep asking me the same thing")` — which `/ops` shows
as a column, so you can audit *why* a probe fired. Measure it like retrieval: a labelled set of two-turn exchanges,
precision of "probe fired" ≥ 0.8, zero probes on neutral declines; then tune `SENTIMENT_TAU` and the bank, not the code.

Layers 1–2 run anywhere with the model key; layer 3 is the production answer — on the EC2
box it needs one thing outside the repo: an instance role with `ComprehendReadOnly` (deploy/ec2/README.md §4b). The
SDK finds the role by itself, which is the lesson: credentials belong to the machine's identity, not to `.env`.

Why a ladder and not "just call the API on every message": cost and latency scale with turns, the regex catches the
loud cases for free, the exemplar bank is a model you can read and argue about in a code review, and the hosted API
is the right tool for the quiet, long, ambiguous messages — which are rare. Each layer only runs when the one before
was not sure. That is the same argument as BM25 → vectors → hybrid, and the rubric rewards making it explicitly.

## 4. Sequence: answer from the knowledge base (ANS-1)

```mermaid
sequenceDiagram
  actor E as Employee
  participant A as Agent (graph)
  participant M as MCP server
  participant L as Claude
  E->>A: "How do I reset my password?"
  A->>L: classify(intent)
  L-->>A: question
  A->>M: search_kb(query, limit=3)
  M-->>A: 3 chunks with scores
  A->>A: confidence = f(top score, gap to #2)
  A->>L: answer(question, chunks) + self-check {sufficient: bool}
  L-->>A: answer text, sufficient=true
  A-->>E: answer + "Source: IT › Password reset"
```

## 5. Sequence: escalation with a human-in-the-loop pause (ESC-1, ESC-2, TKT-1)

```mermaid
sequenceDiagram
  actor E as Employee
  participant A as Agent (graph)
  participant M as MCP server
  participant G as GitHub Issues
  E->>A: "My monitor flickers"
  A->>M: search_kb("monitor flickers")
  M-->>A: low scores (deliberate KB gap)
  A-->>E: "I don't have a guide for this. I can file an IT ticket — what's your email?"
  E->>A: "jane@nimbusworks.example"
  A->>A: pendingTicket = {summary, description, category=IT}
  A-->>E: "Here's the ticket I'll create: … Shall I go ahead?"
  Note over A: interrupt() — graph pauses, state checkpointed
  E->>A: "yes"
  Note over A: resume with Command(resume="yes")
  A->>M: create_ticket(pendingTicket, email)
  M->>G: POST /repos/{repo}/issues (labels helpdesk, it)
  G-->>M: #42, html_url
  M-->>A: {number: 42, url}
  A-->>E: "Done — ticket #42: <url>. Ask me for updates any time."
```

## 6. Sequence: status check (STS-1)

```mermaid
sequenceDiagram
  actor E as Employee
  participant A as Agent (graph)
  participant M as MCP server
  participant G as GitHub Issues
  E->>A: "Any update on my ticket?"
  A->>A: email known from state? yes
  A->>M: list_tickets(email)
  M->>G: GET /issues?labels=helpdesk&state=all
  G-->>M: issues, filtered by "Employee: email" line
  M-->>A: [{#42, open, last comment}]
  A-->>E: "One open ticket: #42 Monitor flickering — In progress. IT: 'replacement ordered, Thursday'."
```

## 7. Trust boundaries and data flow

```mermaid
flowchart TB
  subgraph tb1["Boundary 1: agent process (holds the model key only)"]
    graph1["graph + prompts"]
  end
  subgraph tb2["Boundary 2: MCP server (holds GITHUB_TOKEN, reads kb/)"]
    tools["tools with clamped inputs"]
  end
  subgraph ext["External"]
    claude["Anthropic API"]
    github["GitHub"]
  end
  graph1 -- "chunks + question (no secrets, no PII beyond what the employee typed)" --> claude
  graph1 -- "tool calls over stdio" --> tools
  tools -- "issue create/list" --> github
```

- The model never sees the GitHub token, the repo path or the KB directory.
- Tool inputs are validated and clamped server-side (`limit` ≤ 10, email syntax checked) — the agent is a client and clients are untrusted (base-repo lesson #3).
- The employee's email is stored in the issue body, nowhere else; no local user database.
- Prompt-injection surface: KB articles are trusted content (repo-controlled); employee utterances are untrusted and are never executed as instructions by tools.

## 8. Key design decisions (see `docs/adr/`)

| ADR | Decision | One-line why |
|---|---|---|
| 0001 | TypeScript, LangGraph.js StateGraph (hand-built, not `createReactAgent`), MCP for all external access | Reuses the course's MCP scaffold; prebuilt ReAct helpers are deprecated upstream; a hand-built graph makes the HITL pause explicit |
| 0002 | Sparse keyword scoring first; dense/hybrid as upgrade | Zero keys, deterministic tests; measured on the eval set before adding complexity |
| 0003 | Escalation = score threshold AND model self-check | Threshold alone misses paraphrases; self-check alone over-trusts the model |
| 0004 | GitHub Issues as the ticketing backend, behind an interface with a memory backend | Simplest auth of the allowed platforms; same place as the repo; memory backend keeps tests offline |
| 0005 | Scaling to 5,000 requests/day — what changes and what it costs | Trade-offs recorded now so the MVP doesn't paint us into a corner |

## 9. Failure handling (OPS-2)

| Failure | Behaviour |
|---|---|
| Model API 429 / 5xx (shared course key rate-limits) | SDK retries with backoff (max 6); then "I'm having trouble reaching my model, please try again in a minute" |
| GitHub 401/403 | Tool returns a typed error; agent says the ticket could not be filed and shows the summary so the employee can email it; `npm run doctor` catches this before the demo |
| GitHub 5xx / timeout | One retry; then same message as above |
| MCP server crashes | Agent process exits non-zero with the server's stderr; the CLI prints how to restart |
| Empty retrieval | Treated as confidence 0 → escalation path |

### 9b. Three layers of "what happens when an agent fails" (week 2 class)

Two loops and one guard, from the inside out. The inner loop is seconds and invisible to the user; the outer loop is the
durable one — the same mechanism `/studio`'s approve step uses on purpose, because an `interrupt` is a failure you asked for.

```mermaid
flowchart TD
  U[User sends message] --> S[server: enqueue per session]
  S --> G[graph.invoke on thread]
  G --> N{node runs}
  N -->|ok| C[checkpoint: save output]
  C --> M{more nodes?}
  M -->|yes| N
  M -->|no| R[reply to user]
  N -->|transient error| RP{retryPolicy<br/>attempt < max?}
  RP -->|yes: backoff, re-run| N
  RP -->|no| F[run stops, error to caller]
  F --> X[finished nodes stay<br/>in the checkpoint]
  X --> RS[later: invoke null, same thread]
  RS --> N
  N -->|interrupt: needs approval| H[human decides]
  H --> RS
  N -->|write tool| I[idempotency key:<br/>second call is a no-op]
```

| Layer | Handles | Time scale | What the user sees | Cost |
|---|---|---|---|---|
| `retryPolicy` on a node | transient errors (429, timeout) | seconds | a slightly longer wait | only the failed node's call is paid again |
| resume: `invoke(null, sameThread)` | durable failures (outage, quota, process restart) | minutes to days | an error, then "resumed" — finished agents are replayed from the checkpoint, not re-run | a second round-trip; nothing re-paid |
| idempotency key on writes | a retried or resumed `create_ticket` | — | one ticket, not two | — |

retryPolicy has no cache of its own: the node's input is the current state (held by the checkpointer) and its output is
written only on success, so every attempt starts from the same state. The "cached" labels on `/pipeline` belong to
resume: the *other* nodes' outputs were committed as pending writes before the failure. Put `retryPolicy` on model nodes;
never on a node that writes without an idempotency key. Try both on `/pipeline` (free, no model calls).

## 10. Observability — and how we would know it is wrong in production

Every turn logs: intent, top-3 chunk ids and scores, confidence, self-check verdict, tool calls with arguments (never with secrets), latency, token usage. `LANGSMITH_TRACING=true` enables LangSmith tracing with no code change (bonus item).

The eval set is a pre-launch check; it does not tell you the system is drifting after launch. The production signals this design is prepared for (not implemented in the MVP):

| Signal | Source | What it catches |
|---|---|---|
| Thumbs-down on an answer | one extra CLI/UI prompt after each answer | unfaithful or unhelpful answers (prompt / retrieval class) |
| Escalation rate per week | the trace log | KB gaps appearing (new policies, reorganisations) or τ drift |
| "Answered but then a ticket was filed anyway within 24 h" | join of trace log and ticket backend | confidently wrong answers — the costliest failure |
| Weekly sample of 20 conversations, human-graded against EVALUATION §6 classes | help-desk lead | everything the metrics miss |
| Re-run the eval set on every KB commit and model change | CI | regressions from content or model updates |
