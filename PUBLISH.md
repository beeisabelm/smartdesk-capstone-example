# Publishing this example (instructor notes — delete before making the repo public if you like)

1. Create an empty public repo on GitHub, e.g. `smartdesk-capstone-example`.
2. Create a second, empty repo to receive tickets, e.g. `smartdesk-tickets`, with Issues enabled.
3. Create a fine-grained PAT: Settings → Developer settings → Fine-grained tokens → repository access = `smartdesk-tickets` only → Permissions → Issues: **Read and write**. Expiry 30 days is fine for the course.
4. In this folder:
   ```bash
   git commit --amend --reset-author --no-edit     # sets the author to your own git identity
   git remote add origin git@github.com:<you>/smartdesk-capstone-example.git
   git push -u origin main
   ```
5. Locally: `cp .env.example .env`, fill `ANTHROPIC_API_KEY`, `TICKETS_REPO=<you>/smartdesk-tickets`, `GITHUB_TOKEN`, then `npm ci && npm run doctor && npm run chat`.
6. Before the Dec 20 demo: add one comment to a test issue so the status flow has something to show; re-run `npm run eval` and paste the table into `docs/EVALUATION.md` §4.

What was verified before publishing (Dec 12, 2026): `npm ci`, `npm run build`, `npm --prefix app run typecheck`, `npm test` (16 tests, offline) and `npm run eval` all pass in a clean environment. The live model path (`npm run chat`, `npm run doctor`) was **not** executed — it needs your Anthropic key; run it once before class.

Nothing in this repo comes from a private repository: the structure follows the public patterns of the course's `langgraph-mcp-simple` scaffold (npm workspaces, stdio MCP server, clamped tool inputs, env-overridable config, fail-fast on missing keys, auditable tool calls), rewritten for this domain.
