# ADR-0004: GitHub Issues as the ticketing platform, behind a backend interface with an in-memory implementation

**Status:** accepted · **Date:** 2026-12-12

## Context
The brief allows Jira, Asana, Notion, Linear, Trello, ClickUp, GitHub Issues or any tool with a public API. Verified Dec 12 2026: Jira API tokens now expire (max 365 days) and the previous cohort lost sessions to Atlassian auth; Notion's hosted MCP server uses OAuth, awkward for a CLI demo; Trello now requires creating a Power-Up first; GitHub, ClickUp and Linear are low-friction.

## Decision
- **GitHub Issues** in a dedicated repo (`TICKETS_REPO=owner/name`), authenticated with a fine-grained PAT scoped to that repo with **Issues: read & write**.
- Tickets carry labels `helpdesk` + `it`/`hr`, and the body starts with `Employee: <email>`; status lookup lists `helpdesk` issues and filters by that line (brief FAQ 13 permits a local mapping instead).
- `TicketBackend` interface in `mcp-server/src/tickets.ts` with two implementations: `GitHubBackend` and `MemoryBackend`. `TICKETS_BACKEND=memory` is used by tests and by the offline demo fallback.

## Alternatives considered
- **Jira Cloud** — most "enterprise"; token expiry and project-key setup cost a session; keep as a documented swap.
- **Notion database** — good for non-engineering teams; OAuth for the hosted MCP server, or an integration token for the REST API; the MCP route would let the agent use Notion's server directly instead of ours.
- **Local SQLite only** — zero setup, but the rubric gives full marks only for a real external integration (B.1).

## Consequences
- Students need a GitHub account and a PAT; `npm run doctor` verifies the token can read and write issues before the demo.
- Lookup by email is O(n) over helpdesk issues; fine for a demo, see ADR-0005 for scale.
- Swapping platforms = one new class implementing `TicketBackend`; the agent and the MCP tool names stay the same.
