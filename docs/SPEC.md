# SmartDesk AI — Product & Engineering Spec

**Project:** Capstone #5, "SmartDesk AI: An Intelligent IT & HR Operations Agent"
**Author:** Isabel (instructor example) · **Status:** v0.1, example for the Dec 13 cohort · **Pattern:** C — RAG + read/write tools + human-in-the-loop

> This document is the first artifact a reviewer should read. It says what the system is for, what it must do, what it deliberately does not do, and which rubric line each requirement earns. Every requirement has an ID; the architecture, tests and demo script refer to those IDs.

## 1. Problem

Employees at **Nimbus Works** (a fictional 500-person SaaS company) raise IT and HR tickets for questions that are already answered in the employee handbook and IT wiki: password resets, VPN setup, leave balances, reimbursement steps. Finding the right page is harder than asking a human, so the help desk spends its time pasting links while real problems wait.

## 2. Users and jobs to be done

| User | Job | Success looks like |
|---|---|---|
| Employee | Get an answer to a policy or how-to question now | Correct, cited answer in one turn; no ticket needed |
| Employee | Get help with something the handbook doesn't cover | A ticket is filed with the right context, after I confirm it, and I get an ID I can track |
| Employee | Find out what happened to my ticket | Status and the support team's latest comment, by email, without logging in anywhere |
| Help-desk agent (indirect) | Receive only tickets that need a human, with enough context to act | Ticket title, category, summary of the conversation, employee email |

## 3. Scope

### In scope (this capstone)
- Conversational agent, CLI first (web UI is a bonus item, see §9).
- Knowledge base of IT, HR, onboarding and payroll articles for Nimbus Works, with **deliberate gaps** so escalation is testable.
- Grounded answers with citations to the article used.
- Escalation to **ticket creation in GitHub Issues** after collecting the mandatory fields and an explicit confirmation.
- Ticket status lookup by employee email.
- Session memory: the agent does not re-ask for an email it already has.

### Out of scope (explicitly)
- Authentication / SSO — employees are identified by the email they give (brief FAQ 19).
- Editing or closing tickets from the agent.
- Multi-language support.
- Admin UI for the knowledge base; articles are markdown files in the repo.

## 4. Functional requirements

IDs: **KB** knowledge base & retrieval · **ANS** answering · **ESC** escalation · **TKT** ticket write · **STS** ticket read · **CNV** conversation · **OPS** operations. The last column is the marking-scheme line the requirement earns (A–F, bonus).

| ID | Requirement | Acceptance test | Rubric |
|---|---|---|---|
| KB-1 | The KB contains ≥30 entries across IT, HR, onboarding and payroll for Nimbus Works (this example ships 15 and lists the remaining topics in `kb/README.md`). | `kb/` file count; categories present | A.1 |
| KB-2 | Articles are chunked by heading; each chunk carries `title`, `category`, `path`, `heading`. | Unit test on the loader | A.2 |
| KB-3 | At least one retrieval strategy (sparse keyword scoring in this example; dense/hybrid is the upgrade path in ADR-0002). | `search_kb` returns the expected article for 20 labelled queries (EVALUATION.md) | A.3 |
| KB-4 | The KB has ≥4 deliberately missing topics (parking, monitor hardware faults, gym membership, visa sponsorship). | Those queries must escalate in the eval set | A.1 (KB quality: "deliberate gaps", brief §3.4) |
| ANS-1 | Answers use only retrieved chunks and cite the article title. | Eval set: 0 hallucinated facts on the "answerable" subset | A.4 |
| ANS-2 | If retrieval confidence is below threshold **or** the model's self-check says the context is insufficient, the agent says it doesn't know and offers a ticket. | Eval set: ≥90% of "unanswerable" queries escalate | A.5 |
| ESC-1 | Before creating a ticket the agent collects: employee email (mandatory), issue summary (mandatory), description (mandatory, summarised from the conversation), category IT/HR (inferred), priority (optional). | Scripted conversation test | B.2 |
| ESC-2 | The agent shows a summary and asks for explicit confirmation; nothing is created on "no". | Scripted test: "no" → no issue created | B.3 |
| TKT-1 | On "yes", a GitHub Issue is created with labels `helpdesk`, `it`/`hr`, the email in the body, and the agent returns the issue number and URL. | **A real issue created in a real repo, shown in the demo video.** Unit tests use the in-memory backend, which the brief's FAQ 7 says earns *partial* marks only — the memory backend is a test double, not a submission. | B.1 (full marks need the live integration), B.4 |
| STS-1 | "What's the status of my ticket?" asks for the email if unknown, lists that employee's tickets with state and latest comment, and lets them pick one by id (`#42` / `MEM-1`) for details. | Scripted test with 0, 1 and 3 tickets, plus selection by id | C.1–C.3 |
| CNV-1 | Intent routing: answer / escalate / status / small-talk / out-of-scope, with graceful handling of each. | Routing eval: ≥95% on 25 labelled utterances | D.1, D.3 |
| CNV-2 | Multi-turn: the email given in turn 2 is reused in turn 6. | Scripted test | D.2 |
| OPS-1 | All secrets via environment variables; `.env.example` lists them; none in the repo. | `git grep` in CI | F.3 |
| OPS-2 | External failures (GitHub API down, model 429/5xx after SDK retries) produce a polite message and a safe fallback (keyword routing, best-article link, summary-to-email); the process never crashes. | Fault-injection tests: memory backend throwing; model stub throwing on classify/answer | F.1, F.2 |
| OPS-3 | README runs from a clean clone in ≤5 commands; architecture diagram included. | Fresh-clone check | E.2, E.3 |

## 5. Non-functional requirements

| Area | Target | Why |
|---|---|---|
| Latency | p50 ≤ 4 s for an answer; ≤ 8 s for ticket creation | One LLM call + one tool call per turn |
| Cost | ≤ $0.02 per conversation turn on Claude Sonnet | Short context: top-3 chunks, not the whole KB |
| Grounding | 0 fabricated policy facts in the eval set | A wrong leave balance is worse than "I don't know" |
| Privacy | The model never sees secrets or the KB path. The employee email is sent to the model only inside the ticket-drafting prompt (recent messages), stored in the GitHub issue body, and nowhere else; no local user database. Retention = the ticketing system's retention. | Minimum data principle; say this out loud in the demo |
| Reproducibility | `npm ci && npm test` passes offline (memory ticket backend, no LLM in unit tests) | Reviewers must be able to run it |

## 6. Interfaces

- **CLI** `npm run chat` — REPL; `/new` resets the session.
- **MCP server** `helpdesk-mcp-server` (stdio) — tools: `search_kb`, `get_article`, `list_categories`, `create_ticket`, `list_tickets`, `get_ticket`. The agent talks to the knowledge base and the ticketing system only through these tools (ADR-0001).
- **GitHub Issues** — the ticketing platform (ADR-0004). Repo configured by `TICKETS_REPO=owner/name`, auth by `GITHUB_TOKEN` (fine-grained PAT, Issues: read/write).

## 7. Data

- `kb/<category>/<slug>.md` with YAML front matter (`title`, `category`, `tags`, `updated`).
- Ticket ↔ employee mapping lives in the issue body (`Employee: <email>`) and in a `helpdesk` label; lookups filter issues by that line (brief FAQ 13 allows a local mapping instead).

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Escalation never fires in the demo because the KB answers everything | KB-4 deliberate gaps; eval set includes 8 unanswerable queries |
| GitHub token scope wrong on demo day | `npm run doctor` checks the token can read and write issues on `TICKETS_REPO` |
| Model rate limits during the demo | Retries with backoff; backup recording |
| Students copy this example | It ships 15 articles, one retrieval strategy and no UI; marks come from what a student adds (see §9) |

## 9. What a student must add to turn this example into a full submission

A strict grading of this example against the marking scheme lands around **65–70/100** — a fair floor, not a ceiling. The gap is concrete:

1. **KB to 30–50 entries** (A.1 — the brief's minimum is 30; this ships 15). Keep the gaps.
2. **A live ticket in a real tracker, shown in the demo video** (B.1). The memory backend is a test double; mocks earn partial marks (brief FAQ 7).
3. **Multi-ticket disambiguation beyond "say the id"** (C.2): e.g. numbered choices, or disambiguate by title.
4. **Run the live eval** (`npm run eval -- --live`) and fill routing accuracy, the model-gate cases and grounding (A.4, A.5, D.1) — the offline eval only covers retrieval and gate 1. Add a **held-out set** written after tuning.
5. **Measure cost and latency per path** (SPEC §5 targets) — token usage from the model callbacks; put the table in EVALUATION.md.
6. **Richer out-of-scope / ambiguous handling** (D.3): clarifying questions, not only a canned refusal.
7. **A 3–5 minute demo video** covering all three flows (deliverable 4 in the brief).
8. Bonus items: hybrid retrieval with a measured gain, a web UI, LangSmith/Ragas evaluation, caching, cross-session memory.

## 10. Traceability

`docs/ARCHITECTURE.md` implements §4–§7 · `docs/adr/` records the decisions behind §6 · `docs/EVALUATION.md` tests ANS-1, ANS-2, KB-3, KB-4, CNV-1 · `docs/DEMO_SCRIPT.md` shows ESC-1, ESC-2, TKT-1, STS-1 live.
