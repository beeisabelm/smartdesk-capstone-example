# ADR-0001: TypeScript + hand-built LangGraph.js graph + MCP for all external access

**Status:** accepted · **Date:** 2026-12-12

## Context
The SmartDesk brief is framework-agnostic and allows TypeScript (FAQ 9). The course's existing scaffold is an npm-workspaces repo with a stdio MCP server serving markdown knowledge and a LangGraph.js app. The brief's FAQ 12 explicitly allows an MCP server instead of direct API calls. Upstream, LangGraph's prebuilt `createReactAgent` is deprecated in favour of LangChain's `create_agent`, and `langgraph-supervisor` is unmaintained (checked Dec 2026).

## Decision
1. TypeScript, Node 20+, npm workspaces: `mcp-server/` and `app/`.
2. The agent is a **hand-built `StateGraph`** with explicit nodes (classify, answer, escalate, collect, confirm, create_ticket, status) rather than a prebuilt ReAct loop.
3. **All** external access (knowledge base files, GitHub Issues) goes through the MCP server. The agent process holds only the model key.
4. LLM via a small factory selected by `LLM_PROVIDER` or auto-detected from the key present: OpenAI (the program-provided key; `gpt-4o-mini` default), Anthropic Claude Sonnet (instructor demo), or Azure OpenAI. Model names live in `.env`, never in code — the course key serves an allowlist and the allowed models change.

## Alternatives considered
- **Python + LangGraph** — most course material is Python; rejected only because the instructor's scaffold is TypeScript and the brief allows it. A Python port is a one-day exercise; the architecture is identical.
- **Prebuilt ReAct agent with tools** — fewer lines, but the human-in-the-loop pause before ticket creation becomes a prompt instruction rather than a graph edge; reviewers can't see the gate. Also deprecated upstream.
- **Direct GitHub REST calls from the agent** — simpler, but the agent would hold the token and the ticketing choice would leak into the agent code.

## Consequences
- Routing is visible in code (edges), testable without an LLM for the pure parts.
- Two processes to start (the app spawns the server); one more thing to explain in the README.
- Swapping the ticketing platform or adding a vector store touches only `mcp-server/`.
